import {
  branches,
  departments,
  invitations,
  platformUsers,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import { ERROR_CODES, PaginationQuerySchema, StudentCreateSchema, hasPermission } from "@campusbridge/shared";
import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { generateOpaqueToken, sha256Hex } from "../../lib/crypto.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildStudentInviteEmail } from "../notifications/templates.js";

export const studentsRouter = new Hono<AppEnv>();

studentsRouter.use("/*", requireAuth);

studentsRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  const canReadAll = hasPermission(actor, "students:read_all");
  const canReadScoped = hasPermission(actor, "students:read_scoped");

  if (!canReadAll && !canReadScoped) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to list students.");
  }

  const queryParsed = PaginationQuerySchema.safeParse(c.req.query());
  const { page, limit } = queryParsed.success ? queryParsed.data : { page: 1, limit: 25 };
  const offset = (page - 1) * limit;

  const db = c.get("db");
  const rows = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select({
        id: studentProfiles.id,
        rollNumber: studentProfiles.rollNumber,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
        placementStatus: studentProfiles.placementStatus,
        currentCgpa: studentAcademicRecords.currentCgpa,
        activeBacklogs: studentAcademicRecords.activeBacklogs,
        fullName: users.fullName,
        email: users.email,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .where(eq(studentProfiles.tenantId, actor.tenantId!))
      .limit(limit)
      .offset(offset)
  );

  const scopes = c.get("coordinatorScopes") ?? [];
  const filtered = canReadAll ? rows : rows.filter((r) => isStudentInCoordinatorScopes(r, scopes));

  return c.json({ data: filtered, meta: { page, limit } });
});

studentsRouter.get("/:id", async (c) => {
  const actor = c.get("actor")!;
  const targetStudentId = c.req.param("id");
  const db = c.get("db");

  const [student] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .select()
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, targetStudentId)))
      .limit(1)
  );

  if (!student) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student record not found.");
  }

  if (actor.role === "student" && student.userId !== actor.userId) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Students can only access their own records.");
  }

  if (actor.role === "coordinator") {
    const scopes = c.get("coordinatorScopes") ?? [];
    if (!isStudentInCoordinatorScopes(student, scopes)) {
      return jsonError(c, 403, ERROR_CODES.OUT_OF_SCOPE, "Student is outside your assigned coordinator scope.");
    }
  } else if (actor.role !== "tpo" && actor.role !== "student") {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to inspect student profile.");
  }

  return c.json({ data: student });
});

studentsRouter.post("/", async (c) => {
  const actor = c.get("actor")!;
  const canWriteAll = hasPermission(actor, "students:write_all");
  const canWriteScoped = hasPermission(actor, "students:write_scoped");

  if (!canWriteAll && !canWriteScoped) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to add students.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = StudentCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid student payload.", parsed.error.flatten());
  }

  const input = parsed.data;
  if (!canWriteAll) {
    const scopes = c.get("coordinatorScopes") ?? [];
    const inScope = isStudentInCoordinatorScopes(
      {
        departmentId: input.department_id,
        branchId: input.branch_id ?? "",
        batchId: input.batch_id,
        classSection: input.class_section ?? null,
      },
      scopes
    );
    if (!inScope) {
      return jsonError(
        c,
        403,
        ERROR_CODES.OUT_OF_SCOPE,
        "Coordinators can only add students within their assigned department or batch scope."
      );
    }
  }

  const db = c.get("db");
  const rawToken = generateOpaqueToken();
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [inviterRow] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.userId)).limit(1);

    const [existingUser] = await tx.select().from(users).where(eq(users.email, input.email)).limit(1);
    if (existingUser) {
      const [plat] = await tx
        .select({ userId: platformUsers.userId })
        .from(platformUsers)
        .where(eq(platformUsers.userId, existingUser.id))
        .limit(1);
      if (plat) {
        return { error: "role_conflict" as const, existingRole: "platform administrator" };
      }

      const [staffRole] = await tx
        .select({ role: tenantMemberships.role })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, actor.tenantId!),
            eq(tenantMemberships.userId, existingUser.id),
            inArray(tenantMemberships.role, ["tpo", "coordinator", "recruiter"])
          )
        )
        .limit(1);
      if (staffRole) {
        return { error: "role_conflict" as const, existingRole: staffRole.role };
      }

      const [existingStudent] = await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, existingUser.id)))
        .limit(1);
      if (existingStudent) {
        return { error: "duplicate_email" as const };
      }

      if (!existingUser.passwordHash && existingUser.fullName !== input.full_name) {
        await tx.update(users).set({ fullName: input.full_name }).where(eq(users.id, existingUser.id));
      }
    }

    const [existingRoll] = await tx
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.rollNumber, input.roll_number)))
      .limit(1);
    if (existingRoll) {
      return { error: "duplicate_roll" as const };
    }

    const userId =
      existingUser?.id ??
      (
        await tx
          .insert(users)
          .values({
            email: input.email,
            fullName: input.full_name,
            phone: input.phone ?? null,
          })
          .returning({ id: users.id })
      )[0]!.id;

    await tx
      .insert(tenantMemberships)
      .values({
        tenantId: actor.tenantId!,
        userId,
        role: "student",
        isPrimaryOwner: false,
      })
      .onConflictDoNothing();

    let resolvedBranchId = input.branch_id;
    if (!resolvedBranchId) {
      const [existingBranch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, actor.tenantId!), eq(branches.departmentId, input.department_id)))
        .limit(1);

      if (existingBranch) {
        resolvedBranchId = existingBranch.id;
      } else {
        const [deptRow] = await tx
          .select()
          .from(departments)
          .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, input.department_id)))
          .limit(1);

        if (!deptRow) {
          throw new Error("Selected department does not belong to this institution.");
        }

        const [createdBranch] = await tx
          .insert(branches)
          .values({
            tenantId: actor.tenantId!,
            departmentId: deptRow.id,
            code: deptRow.code,
            name: deptRow.name,
            degreeType: "BTech",
          })
          .returning({ id: branches.id });

        resolvedBranchId = createdBranch!.id;
      }
    }

    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        tenantId: actor.tenantId!,
        userId,
        rollNumber: input.roll_number,
        departmentId: input.department_id,
        branchId: resolvedBranchId,
        batchId: input.batch_id,
        classSection: input.class_section ?? null,
        customAttributes: input.custom_attributes,
      })
      .returning();

    await tx.insert(studentAcademicRecords).values({
      studentId: profile!.id,
      tenantId: actor.tenantId!,
      currentCgpa: input.current_cgpa.toFixed(2),
      activeBacklogs: input.active_backlogs,
      totalBacklogs: input.total_backlogs,
      verifiedBy: actor.userId,
    });

    const needsActivation = !existingUser?.passwordHash;
    if (needsActivation) {
      await tx.insert(invitations).values({
        tenantId: actor.tenantId!,
        email: input.email,
        role: "student",
        tokenHash,
        metadata: { full_name: input.full_name },
        expiresAt,
        invitedBy: actor.userId,
      });
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "student.created",
      resourceType: "student_profile",
      resourceId: profile!.id,
      newState: { rollNumber: input.roll_number, email: input.email },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      profile,
      needsActivation,
      collegeName: tenantRow?.name ?? "Your Institution",
      inviterName: inviterRow?.fullName ?? actor.email,
    };
  });

  if (created.error === "role_conflict") {
    return jsonError(
      c,
      409,
      ERROR_CODES.CONFLICT,
      `This email is already registered as a ${created.existingRole}. Use a different email address for the student (e.g. name+student1@gmail.com).`
    );
  }
  if (created.error === "duplicate_email") {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "A student with this email already exists.");
  }
  if (created.error === "duplicate_roll") {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "A student with this roll number already exists.");
  }

  let activationPath: string | null = null;
  let emailDelivery = null;

  if (created.needsActivation) {
    activationPath = `/activate?token=${rawToken}`;
    const emailPayload = buildStudentInviteEmail({
      collegeName: created.collegeName,
      studentName: input.full_name,
      rollNumber: input.roll_number,
      inviterName: created.inviterName,
      activationUrl: buildPublicAppUrl(c.env, activationPath),
    });
    emailDelivery = await sendTrackedEmail(db, c.env, {
      tenantId: actor.tenantId!,
      to: input.email,
      templateKey: "student.account_invited",
      ...emailPayload,
    });
  }

  return c.json(
    {
      data: {
        profile: created.profile,
        activation_path: activationPath,
        email_delivery: emailDelivery,
      },
    },
    201
  );
});

const AttachResumeSchema = z.object({
  file_id: z.string().uuid(),
});

studentsRouter.post("/me/primary-resume", requirePermission("students:passport_own"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = AttachResumeSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid file_id.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const [updated] = await withTenantTx(db, actor.tenantId!, (tx) =>
    tx
      .update(studentProfiles)
      .set({ primaryResumeFileId: parsed.data.file_id, updatedAt: new Date() })
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .returning()
  );

  if (!updated) {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student profile not found.");
  }

  return c.json({ data: updated });
});
