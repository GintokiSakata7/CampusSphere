import {
  batches,
  branches,
  companies,
  departments,
  drives,
  fileAccessLogs,
  fileMetadata,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  AtsAnalyzeRequestSchema,
  CsvStudentImportSchema,
  ERROR_CODES,
  PaginationQuerySchema,
  StudentContactUpdateSchema,
  StudentCreateSchema,
  StudentSelfProfileUpdateSchema,
  UpdateStudentAcademicsSchema,
  analyzeResumeAts,
  hasPermission,
} from "@campusbridge/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { generateInitialPassword, hashPassword } from "../../lib/crypto.js";
import { findGlobalEmailConflict } from "../../lib/email-uniqueness.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { createStorageFromEnv } from "../files/storage.js";
import { extractTextFromPdfBytes } from "./pdf-text.js";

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
  const { page, limit } = queryParsed.success ? queryParsed.data : { page: 1, limit: 50 };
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
        primaryResumeFileId: studentProfiles.primaryResumeFileId,
        currentCgpa: studentAcademicRecords.currentCgpa,
        activeBacklogs: studentAcademicRecords.activeBacklogs,
        fullName: users.fullName,
        email: users.email,
        passwordHash: users.passwordHash,
        departmentCode: departments.code,
        departmentName: departments.name,
        batchLabel: batches.label,
        batchGraduationYear: batches.graduationYear,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
      .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
      .where(eq(studentProfiles.tenantId, actor.tenantId!))
      .orderBy(desc(studentProfiles.createdAt))
      .limit(limit)
      .offset(offset)
  );

  const scopes = c.get("coordinatorScopes") ?? [];
  const filtered = (canReadAll ? rows : rows.filter((r) => isStudentInCoordinatorScopes(r, scopes))).map(
    ({ passwordHash, ...rest }) => ({
      ...rest,
      isActivated: Boolean(passwordHash),
    })
  );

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
  const db = c.get("db");
  const initialPassword = input.initial_password?.trim() || generateInitialPassword();
  const passwordHash = await hashPassword(initialPassword);
  const resolvedRollInput = input.roll_number?.trim() || `STU-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const conflict = await findGlobalEmailConflict(tx, input.email);
    if (conflict) {
      return { error: "email_exists" as const, message: conflict.message };
    }

    const [existingRoll] = await tx
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.rollNumber, resolvedRollInput)))
      .limit(1);
    if (existingRoll) {
      return { error: "duplicate_roll" as const };
    }

    let resolvedDeptId = input.department_id?.trim() || "";
    if (!resolvedDeptId) {
      const [defaultDept] = await tx
        .select({ id: departments.id })
        .from(departments)
        .where(eq(departments.tenantId, actor.tenantId!))
        .limit(1);
      if (!defaultDept) {
        return { error: "org_incomplete" as const, message: "Create or select a Department before adding students." };
      }
      resolvedDeptId = defaultDept.id;
    }

    let resolvedBatchId = input.batch_id?.trim() || "";
    if (!resolvedBatchId) {
      const [defaultBatch] = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(eq(batches.tenantId, actor.tenantId!))
        .orderBy(desc(batches.graduationYear))
        .limit(1);
      if (!defaultBatch) {
        return {
          error: "org_incomplete" as const,
          message: "Create or select a Graduation Batch before adding students.",
        };
      }
      resolvedBatchId = defaultBatch.id;
    }

    const [batchRow] = await tx
      .select({ id: batches.id })
      .from(batches)
      .where(and(eq(batches.tenantId, actor.tenantId!), eq(batches.id, resolvedBatchId)))
      .limit(1);
    if (!batchRow) {
      return { error: "batch_not_found" as const };
    }

    let resolvedBranchId = input.branch_id;
    if (!resolvedBranchId) {
      const [existingBranch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, actor.tenantId!), eq(branches.departmentId, resolvedDeptId)))
        .limit(1);

      if (existingBranch) {
        resolvedBranchId = existingBranch.id;
      } else {
        const [deptRow] = await tx
          .select()
          .from(departments)
          .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, resolvedDeptId)))
          .limit(1);

        if (!deptRow) {
          return { error: "org_incomplete" as const, message: "Selected department does not belong to this institution." };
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

    if (!canWriteAll) {
      const scopes = c.get("coordinatorScopes") ?? [];
      const inScope = isStudentInCoordinatorScopes(
        {
          departmentId: resolvedDeptId,
          branchId: resolvedBranchId,
          batchId: resolvedBatchId,
          classSection: input.class_section ?? null,
        },
        scopes
      );
      if (!inScope) {
        return { error: "out_of_scope" as const };
      }
    }

    const userId = (
      await tx
        .insert(users)
        .values({
          email: input.email,
          passwordHash,
          fullName: input.full_name,
          phone: input.phone ?? null,
          status: "active",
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

    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        tenantId: actor.tenantId!,
        userId,
        rollNumber: resolvedRollInput,
        departmentId: resolvedDeptId,
        branchId: resolvedBranchId,
        batchId: resolvedBatchId,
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

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "student.created",
      resourceType: "student_profile",
      resourceId: profile!.id,
      newState: { rollNumber: resolvedRollInput, email: input.email },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      profile,
    };
  });

  if (created.error === "out_of_scope") {
    return jsonError(
      c,
      403,
      ERROR_CODES.OUT_OF_SCOPE,
      "Coordinators can only add students within their assigned department or batch scope."
    );
  }
  if (created.error === "org_incomplete") {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, created.message);
  }
  if (created.error === "email_exists") {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, created.message);
  }
  if (created.error === "duplicate_roll") {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "A student with this roll number already exists.");
  }
  if (created.error === "batch_not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Graduation batch not found in this institution.");
  }

  return c.json(
    {
      data: {
        profile: created.profile,
        initial_credentials: {
          roll_number: created.profile!.rollNumber,
          full_name: input.full_name,
          email: input.email,
          initial_password: initialPassword,
        },
        activation_path: null,
        email_delivery: null,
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

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [fileRow] = await tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, parsed.data.file_id)))
      .limit(1);

    if (!fileRow) {
      return { error: "file_not_found" as const };
    }
    if (fileRow.ownerUserId !== actor.userId) {
      return { error: "forbidden_file" as const };
    }
    if (fileRow.category !== "resume" || fileRow.uploadStatus !== "active") {
      return { error: "invalid_file_state" as const };
    }

    const [updated] = await tx
      .update(studentProfiles)
      .set({ primaryResumeFileId: parsed.data.file_id, updatedAt: new Date() })
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .returning();

    if (!updated) {
      return { error: "student_not_found" as const };
    }

    return { error: null, updated };
  });

  if (outcome.error === "file_not_found" || outcome.error === "student_not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Resume file or student profile not found.");
  }
  if (outcome.error === "forbidden_file") {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "You can only attach your own uploaded resume.");
  }
  if (outcome.error === "invalid_file_state") {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Resume upload must be confirmed and active before attaching.");
  }

  return c.json({ data: outcome.updated });
});

studentsRouter.post("/me/photo", requirePermission("students:passport_own"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = AttachResumeSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid file_id.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [fileRow] = await tx
      .select()
      .from(fileMetadata)
      .where(and(eq(fileMetadata.tenantId, actor.tenantId!), eq(fileMetadata.id, parsed.data.file_id)))
      .limit(1);

    if (!fileRow) return { error: "file_not_found" as const };
    if (fileRow.ownerUserId !== actor.userId) return { error: "forbidden_file" as const };
    if (fileRow.category !== "photo" || fileRow.uploadStatus !== "active") {
      return { error: "invalid_file_state" as const };
    }

    const [profile] = await tx
      .select()
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);
    if (!profile) return { error: "student_not_found" as const };

    const existingAttrs =
      profile.customAttributes && typeof profile.customAttributes === "object"
        ? (profile.customAttributes as Record<string, unknown>)
        : {};

    const [updated] = await tx
      .update(studentProfiles)
      .set({
        customAttributes: { ...existingAttrs, photo_file_id: parsed.data.file_id },
        updatedAt: new Date(),
      })
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, profile.id)))
      .returning();

    return { error: null, updated };
  });

  if (outcome.error === "file_not_found" || outcome.error === "student_not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Photo file or student profile not found.");
  }
  if (outcome.error === "forbidden_file") {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "You can only attach your own uploaded photo.");
  }
  if (outcome.error === "invalid_file_state") {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Photo upload must be confirmed and active first.");
  }

  return c.json({ data: outcome.updated });
});

studentsRouter.patch("/me/contact", requirePermission("students:passport_own"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = StudentContactUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid contact details.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const nextPhone = parsed.data.phone?.trim() || null;

  await withTenantTx(db, actor.tenantId!, (tx) =>
    tx.update(users).set({ phone: nextPhone, updatedAt: new Date() }).where(eq(users.id, actor.userId))
  );

  return c.json({ data: { phone: nextPhone } });
});

studentsRouter.patch("/me/profile", requirePermission("students:passport_own"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = StudentSelfProfileUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid profile details.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const input = parsed.data;
  const db = c.get("db");

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select({
        profile: studentProfiles,
        academics: studentAcademicRecords,
        fullName: users.fullName,
        phone: users.phone,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);

    if (!existing) return { error: "not_found" as const };

    if (input.roll_number !== undefined && input.roll_number !== existing.profile.rollNumber) {
      const [dupRoll] = await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.rollNumber, input.roll_number)))
        .limit(1);
      if (dupRoll && dupRoll.id !== existing.profile.id) {
        return { error: "duplicate_roll" as const };
      }
    }

    let nextDeptId = existing.profile.departmentId;
    let nextBranchId = existing.profile.branchId;
    if (input.department_id && input.department_id !== existing.profile.departmentId) {
      const [deptRow] = await tx
        .select()
        .from(departments)
        .where(and(eq(departments.tenantId, actor.tenantId!), eq(departments.id, input.department_id)))
        .limit(1);
      if (!deptRow) {
        return { error: "invalid_dept" as const };
      }
      nextDeptId = deptRow.id;
      const [branchRow] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, actor.tenantId!), eq(branches.departmentId, deptRow.id)))
        .limit(1);
      if (branchRow) {
        nextBranchId = branchRow.id;
      } else {
        const [newBranch] = await tx
          .insert(branches)
          .values({
            tenantId: actor.tenantId!,
            departmentId: deptRow.id,
            code: deptRow.code,
            name: deptRow.name,
            degreeType: "BTech",
          })
          .returning({ id: branches.id });
        nextBranchId = newBranch!.id;
      }
    }

    let nextBatchId = existing.profile.batchId;
    if (input.batch_id && input.batch_id !== existing.profile.batchId) {
      const [batchRow] = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(and(eq(batches.tenantId, actor.tenantId!), eq(batches.id, input.batch_id)))
        .limit(1);
      if (!batchRow) {
        return { error: "invalid_batch" as const };
      }
      nextBatchId = batchRow.id;
    }

    const nextPhone = input.phone !== undefined ? input.phone.trim() || null : existing.phone;
    const nextName = input.full_name?.trim() || existing.fullName;
    if (input.full_name !== undefined || input.phone !== undefined) {
      await tx
        .update(users)
        .set({
          ...(input.full_name !== undefined ? { fullName: nextName } : {}),
          ...(input.phone !== undefined ? { phone: nextPhone } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, actor.userId));
    }

    const nextRoll = input.roll_number?.trim() || existing.profile.rollNumber;
    const nextSection = input.class_section !== undefined ? input.class_section.trim() || null : existing.profile.classSection;
    const nextLinkedin = input.linkedin_url !== undefined ? input.linkedin_url.trim() || null : existing.profile.linkedinUrl;
    const nextGithub = input.github_url !== undefined ? input.github_url.trim() || null : existing.profile.githubUrl;
    const nextPortfolio =
      input.portfolio_url !== undefined ? input.portfolio_url.trim() || null : existing.profile.portfolioUrl;

    const nextTenth =
      input.tenth_pct !== undefined
        ? input.tenth_pct === null
          ? null
          : input.tenth_pct.toFixed(2)
        : existing.academics?.tenthPct ?? null;
    const nextTwelfth =
      input.twelfth_pct !== undefined
        ? input.twelfth_pct === null
          ? null
          : input.twelfth_pct.toFixed(2)
        : existing.academics?.twelfthPct ?? null;
    const nextDiploma =
      input.diploma_pct !== undefined
        ? input.diploma_pct === null
          ? null
          : input.diploma_pct.toFixed(2)
        : existing.academics?.diplomaPct ?? null;

    if (
      input.tenth_pct !== undefined ||
      input.twelfth_pct !== undefined ||
      input.diploma_pct !== undefined
    ) {
      await tx
        .update(studentAcademicRecords)
        .set({
          tenthPct: nextTenth,
          twelfthPct: nextTwelfth,
          diplomaPct: nextDiploma,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(studentAcademicRecords.tenantId, actor.tenantId!),
            eq(studentAcademicRecords.studentId, existing.profile.id)
          )
        );
    }

    const attrs =
      existing.profile.customAttributes && typeof existing.profile.customAttributes === "object"
        ? (existing.profile.customAttributes as Record<string, unknown>)
        : {};
    const checkpoints = [
      Boolean(nextRoll && !nextRoll.startsWith("STU-")),
      Boolean(nextPhone),
      Boolean(nextSection),
      Boolean(nextTenth),
      Boolean(nextTwelfth || nextDiploma),
      Boolean(nextLinkedin || nextGithub || nextPortfolio),
      Boolean(existing.profile.primaryResumeFileId),
      Boolean(typeof attrs.photo_file_id === "string" && attrs.photo_file_id),
    ];
    const completenessPct = Math.round((checkpoints.filter(Boolean).length / checkpoints.length) * 100);

    const [updated] = await tx
      .update(studentProfiles)
      .set({
        rollNumber: nextRoll,
        departmentId: nextDeptId,
        branchId: nextBranchId,
        batchId: nextBatchId,
        classSection: nextSection,
        linkedinUrl: nextLinkedin,
        githubUrl: nextGithub,
        portfolioUrl: nextPortfolio,
        profileCompletenessPct: completenessPct,
        updatedAt: new Date(),
      })
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, existing.profile.id)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "student.self_profile_updated",
      resourceType: "student_profile",
      resourceId: existing.profile.id,
      newState: { rollNumber: nextRoll, profileCompletenessPct: completenessPct },
      requestId: c.get("requestId"),
    });

    return { error: null, updated };
  });

  if (outcome.error === "not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student profile not found.");
  }
  if (outcome.error === "duplicate_roll") {
    return jsonError(c, 409, ERROR_CODES.CONFLICT, "This roll number is already registered by another student.");
  }
  if (outcome.error === "invalid_dept") {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Selected department was not found.");
  }
  if (outcome.error === "invalid_batch") {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Selected batch was not found.");
  }

  return c.json({ data: outcome.updated });
});

studentsRouter.patch("/:id/academics", async (c) => {
  const actor = c.get("actor")!;
  const canWriteAll = hasPermission(actor, "students:write_all");
  const canWriteScoped = hasPermission(actor, "students:write_scoped");
  if (!canWriteAll && !canWriteScoped) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to update student academic records.");
  }

  const studentId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = UpdateStudentAcademicsSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid academic update payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [student] = await tx
      .select()
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, studentId)))
      .limit(1);

    if (!student) return { error: "not_found" as const };

    if (!canWriteAll) {
      const scopes = c.get("coordinatorScopes") ?? [];
      if (!isStudentInCoordinatorScopes(student, scopes)) {
        return { error: "out_of_scope" as const };
      }
    }

    await tx
      .update(studentAcademicRecords)
      .set({
        currentCgpa: parsed.data.current_cgpa.toFixed(2),
        activeBacklogs: parsed.data.active_backlogs,
        ...(parsed.data.total_backlogs !== undefined ? { totalBacklogs: parsed.data.total_backlogs } : {}),
        verifiedBy: actor.userId,
        updatedAt: new Date(),
      })
      .where(and(eq(studentAcademicRecords.tenantId, actor.tenantId!), eq(studentAcademicRecords.studentId, studentId)));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "student.academics_updated",
      resourceType: "student_academic_record",
      resourceId: studentId,
      newState: parsed.data,
      requestId: c.get("requestId"),
    });

    return { error: null };
  });

  if (result.error === "not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student not found.");
  }
  if (result.error === "out_of_scope") {
    return jsonError(c, 403, ERROR_CODES.OUT_OF_SCOPE, "Student is outside your assigned scope.");
  }

  return c.json({ data: { updated: true } });
});

studentsRouter.post("/me/ats-analyze", requirePermission("students:passport_own"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = AtsAnalyzeRequestSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid ATS analysis request.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const prep = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [profileRow] = await tx
      .select({
        profile: studentProfiles,
        academics: studentAcademicRecords,
        phone: users.phone,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);

    if (!profileRow) {
      return { error: "student_not_found" as const };
    }

    let driveInfo: {
      id: string;
      title: string;
      companyName: string;
      jdMarkdown: string | null;
      compensationDetails: string | null;
      requiredSkills: string[];
    } | null = null;

    if (input.drive_id) {
      const [driveRow] = await tx
        .select({
          id: drives.id,
          title: drives.title,
          companyName: companies.name,
          jdMarkdown: drives.jdMarkdown,
          compensationDetails: drives.compensationDetails,
          requiredSkills: drives.requiredSkills,
        })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(
          and(
            eq(drives.tenantId, actor.tenantId!),
            eq(drives.id, input.drive_id),
            inArray(drives.status, ["published", "registration_open", "in_progress", "completed"])
          )
        )
        .limit(1);

      if (!driveRow) {
        return { error: "drive_not_found" as const };
      }
      driveInfo = driveRow;
    }

    let resumeMeta: { id: string; r2ObjectKey: string; originalFilename: string } | null = null;
    if (input.source === "primary_resume") {
      if (!profileRow.profile.primaryResumeFileId) {
        return { error: "no_primary_resume" as const };
      }
      const [meta] = await tx
        .select({
          id: fileMetadata.id,
          r2ObjectKey: fileMetadata.r2ObjectKey,
          originalFilename: fileMetadata.originalFilename,
        })
        .from(fileMetadata)
        .where(
          and(
            eq(fileMetadata.tenantId, actor.tenantId!),
            eq(fileMetadata.id, profileRow.profile.primaryResumeFileId)
          )
        )
        .limit(1);

      if (!meta) {
        return { error: "no_primary_resume" as const };
      }
      resumeMeta = meta;

      await tx.insert(fileAccessLogs).values({
        tenantId: actor.tenantId!,
        fileId: meta.id,
        actorUserId: actor.userId,
        action: "ats_analyze",
      });
    }

    return { error: null, profileRow, driveInfo, resumeMeta };
  });

  if (prep.error === "student_not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student profile not found.");
  }
  if (prep.error === "drive_not_found") {
    return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Selected drive was not found.");
  }
  if (prep.error === "no_primary_resume") {
    return jsonError(
      c,
      422,
      ERROR_CODES.VALIDATION_ERROR,
      "Upload a Primary Resume (PDF) in Document Vault or select a PDF file to run ATS analysis."
    );
  }

  let resumeText = (input.resume_text ?? "").trim();
  let extractionWarning: string | null = null;
  let sourceFilename: string | null = prep.resumeMeta?.originalFilename ?? null;

  if (input.source === "primary_resume" && prep.resumeMeta) {
    try {
      const bytes = await createStorageFromEnv(c.env).getObjectBytes(prep.resumeMeta.r2ObjectKey);
      if (!bytes) {
        return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Uploaded resume PDF could not be read from storage.");
      }
      resumeText = extractTextFromPdfBytes(bytes);
      if (resumeText.replace(/\s+/g, "").length < 30) {
        extractionWarning =
          "This PDF appears to be scanned/image-based or uses custom font encoding. Upload a text-selectable PDF exported from Google Docs, Word, or LaTeX for full ATS analysis.";
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to read PDF from storage.";
      return jsonError(c, 400, ERROR_CODES.VALIDATION_ERROR, msg);
    }
  } else if (input.source === "uploaded_pdf") {
    if (!input.pdf_base64) {
      return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Select a PDF resume file to analyze.");
    }
    try {
      const cleaned = input.pdf_base64.includes(",")
        ? input.pdf_base64.slice(input.pdf_base64.indexOf(",") + 1)
        : input.pdf_base64;
      const bin = atob(cleaned);
      if (bin.length > 5 * 1024 * 1024) {
        return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Resume PDF must be 5 MB or smaller.");
      }
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      if (bytes.byteLength < 4 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
        return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Selected file is not a valid PDF.");
      }
      sourceFilename = input.pdf_filename || "uploaded-resume.pdf";
      resumeText = extractTextFromPdfBytes(bytes);
      if (resumeText.replace(/\s+/g, "").length < 30) {
        extractionWarning =
          "This PDF appears to be scanned/image-based or uses custom font encoding. Upload a text-selectable PDF exported from Google Docs, Word, or LaTeX for full ATS analysis.";
      }
    } catch {
      return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Unable to decode the selected PDF file.");
    }
  } else if (resumeText.length < 20) {
    return jsonError(
      c,
      422,
      ERROR_CODES.VALIDATION_ERROR,
      "Upload a PDF resume (or provide at least 20 characters) to run ATS analysis."
    );
  }

  const combinedJd = prep.driveInfo
    ? [prep.driveInfo.jdMarkdown ?? "", prep.driveInfo.compensationDetails ?? "", input.job_description ?? ""]
        .filter(Boolean)
        .join("\n\n")
    : input.job_description;

  const requiredSkills = prep.driveInfo
    ? Array.from(new Set([...(prep.driveInfo.requiredSkills ?? []), ...(input.required_skills ?? [])]))
    : input.required_skills;

  const targetRole = prep.driveInfo
    ? `${prep.driveInfo.companyName} — ${prep.driveInfo.title}`
    : input.target_role;

  const analysis =
    extractionWarning && resumeText.replace(/\s+/g, "").length < 30
      ? null
      : analyzeResumeAts({
          resumeText,
          jobDescription: combinedJd,
          targetRole,
          requiredSkills,
          profileHints: {
            hasEmail: true,
            hasPhone: Boolean(prep.profileRow.phone),
            hasLinkedin: Boolean(prep.profileRow.profile.linkedinUrl),
            hasGithub: Boolean(prep.profileRow.profile.githubUrl),
            hasPortfolio: Boolean(prep.profileRow.profile.portfolioUrl),
            cgpa: prep.profileRow.academics?.currentCgpa ?? null,
          },
        });

  return c.json({
    data: {
      source_filename: sourceFilename,
      extracted_text: resumeText,
      extraction_warning: extractionWarning,
      drive_summary: prep.driveInfo
        ? {
            id: prep.driveInfo.id,
            label: `${prep.driveInfo.companyName} — ${prep.driveInfo.title}`,
            required_skills: prep.driveInfo.requiredSkills ?? [],
          }
        : null,
      analysis,
    },
  });
});

studentsRouter.post("/:id/reset-initial-password", async (c) => {
  const actor = c.get("actor")!;
  const canWriteAll = hasPermission(actor, "students:write_all");
  const canWriteScoped = hasPermission(actor, "students:write_scoped");
  if (!canWriteAll && !canWriteScoped) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to reset student credentials.");
  }

  const studentId = c.req.param("id");
  const db = c.get("db");
  const nextPassword = generateInitialPassword();
  const nextHash = await hashPassword(nextPassword);

  const res = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .select({
        profile: studentProfiles,
        email: users.email,
        fullName: users.fullName,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.id, studentId)))
      .limit(1);

    if (!row) return { error: "not_found" as const };
    if (!canWriteAll) {
      const scopes = c.get("coordinatorScopes") ?? [];
      if (!isStudentInCoordinatorScopes(row.profile, scopes)) {
        return { error: "out_of_scope" as const };
      }
    }

    await tx
      .update(users)
      .set({ passwordHash: nextHash, updatedAt: new Date() })
      .where(eq(users.id, row.profile.userId));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "student.initial_password_regenerated",
      resourceType: "student_profile",
      resourceId: studentId,
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      roll_number: row.profile.rollNumber,
      full_name: row.fullName,
      email: row.email,
      initial_password: nextPassword,
    };
  });

  if (res.error === "not_found") return jsonError(c, 404, ERROR_CODES.NOT_FOUND, "Student not found.");
  if (res.error === "out_of_scope") return jsonError(c, 403, ERROR_CODES.OUT_OF_SCOPE, "Student is outside your scope.");

  return c.json({ data: res });
});

studentsRouter.post("/import-csv", async (c) => {
  const actor = c.get("actor")!;
  const canWriteAll = hasPermission(actor, "students:write_all");
  const canWriteScoped = hasPermission(actor, "students:write_scoped");
  if (!canWriteAll && !canWriteScoped) {
    return jsonError(c, 403, ERROR_CODES.FORBIDDEN, "Not authorized to import students.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = CsvStudentImportSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, ERROR_CODES.VALIDATION_ERROR, "Invalid CSV import payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];
  const results: Array<{
    roll_number: string;
    full_name?: string;
    email: string;
    initial_password?: string;
    status: "created" | "skipped";
    reason?: string;
  }> = [];

  await withTenantTx(db, actor.tenantId!, async (tx) => {
    const deptRows = await tx.select().from(departments).where(eq(departments.tenantId, actor.tenantId!));
    const branchRows = await tx.select().from(branches).where(eq(branches.tenantId, actor.tenantId!));
    const batchRows = await tx.select().from(batches).where(eq(batches.tenantId, actor.tenantId!));

    const deptByCode = new Map(deptRows.map((d) => [d.code.toUpperCase(), d]));
    const branchByDept = new Map(branchRows.map((b) => [b.departmentId, b.id]));
    const batchByYear = new Map(batchRows.map((b) => [b.graduationYear, b.id]));

    const seenEmails = new Set<string>();

    for (const row of parsed.data.rows) {
      const dept = deptByCode.get(row.department_code.toUpperCase());
      const batchId = batchByYear.get(row.graduation_year);
      if (!dept || !batchId) {
        results.push({
          roll_number: row.roll_number,
          email: row.email,
          status: "skipped",
          reason: !dept ? `Unknown department code '${row.department_code}'` : `Unknown batch year ${row.graduation_year}`,
        });
        continue;
      }

      let branchId = branchByDept.get(dept.id);
      if (!branchId) {
        const [newBranch] = await tx
          .insert(branches)
          .values({
            tenantId: actor.tenantId!,
            departmentId: dept.id,
            code: dept.code,
            name: dept.name,
            degreeType: "BTech",
          })
          .returning({ id: branches.id });
        branchId = newBranch!.id;
        branchByDept.set(dept.id, branchId);
      }

      if (!canWriteAll && !isStudentInCoordinatorScopes({ departmentId: dept.id, branchId, batchId, classSection: null }, scopes)) {
        results.push({ roll_number: row.roll_number, email: row.email, status: "skipped", reason: "Outside coordinator scope" });
        continue;
      }

      const [existingRoll] = await tx
        .select({ id: studentProfiles.id })
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.rollNumber, row.roll_number)))
        .limit(1);
      if (existingRoll) {
        results.push({ roll_number: row.roll_number, email: row.email, status: "skipped", reason: "Duplicate roll number" });
        continue;
      }

      const normalizedEmail = row.email.trim().toLowerCase();
      if (seenEmails.has(normalizedEmail)) {
        results.push({ roll_number: row.roll_number, email: row.email, status: "skipped", reason: "Duplicate email in CSV batch" });
        continue;
      }

      const emailConflict = await findGlobalEmailConflict(tx, normalizedEmail);
      if (emailConflict) {
        results.push({
          roll_number: row.roll_number,
          email: row.email,
          status: "skipped",
          reason: emailConflict.message,
        });
        continue;
      }
      seenEmails.add(normalizedEmail);

      const rowInitialPassword = row.initial_password?.trim() || generateInitialPassword();
      const rowPasswordHash = await hashPassword(rowInitialPassword);

      const userId = (
        await tx
          .insert(users)
          .values({
            email: normalizedEmail,
            passwordHash: rowPasswordHash,
            fullName: row.full_name,
            status: "active",
          })
          .returning({ id: users.id })
      )[0]!.id;

      await tx
        .insert(tenantMemberships)
        .values({ tenantId: actor.tenantId!, userId, role: "student", isPrimaryOwner: false })
        .onConflictDoNothing();

      const [profile] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: actor.tenantId!,
          userId,
          rollNumber: row.roll_number,
          departmentId: dept.id,
          branchId,
          batchId,
        })
        .returning();

      await tx.insert(studentAcademicRecords).values({
        studentId: profile!.id,
        tenantId: actor.tenantId!,
        currentCgpa: row.current_cgpa.toFixed(2),
        activeBacklogs: row.active_backlogs,
        verifiedBy: actor.userId,
      });

      results.push({
        roll_number: row.roll_number,
        full_name: row.full_name,
        email: normalizedEmail,
        initial_password: rowInitialPassword,
        status: "created",
      });
    }

    const createdCount = results.filter((r) => r.status === "created").length;
    if (createdCount > 0) {
      await recordTenantAudit(tx, {
        tenantId: actor.tenantId!,
        actor,
        action: "student.bulk_imported",
        resourceType: "student_profile",
        newState: { createdCount, totalSubmitted: results.length },
        requestId: c.get("requestId"),
      });
    }
  });

  return c.json({
    data: {
      created_count: results.filter((r) => r.status === "created").length,
      skipped_count: results.filter((r) => r.status === "skipped").length,
      results,
    },
  });
});
