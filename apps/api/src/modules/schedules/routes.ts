import {
  applications,
  companies,
  driveSchedules,
  driveStages,
  drives,
  recruiterDriveAssignments,
  recruiters,
  studentProfiles,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  DriveScheduleCreateSchema,
  DriveScheduleUpdateSchema,
  hasPermission,
} from "@campusbridge/shared";
import { and, asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildScheduleAssignedEmail } from "../notifications/templates.js";

export const schedulesRouter = new Hono<AppEnv>();

schedulesRouter.use("/*", requireAuth);

schedulesRouter.get("/me", async (c) => {
  const actor = c.get("actor")!;
  if (actor.role !== "student") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Student access required.");
  }
  const db = c.get("db");

  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [stu] = await tx
      .select({ id: studentProfiles.id })
      .from(studentProfiles)
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);
    if (!stu) return [];

    return tx
      .select({
        schedule: driveSchedules,
        driveTitle: drives.title,
        companyName: companies.name,
        stageName: driveStages.stageName,
      })
      .from(driveSchedules)
      .innerJoin(applications, eq(driveSchedules.applicationId, applications.id))
      .innerJoin(drives, eq(driveSchedules.driveId, drives.id))
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .leftJoin(driveStages, eq(driveSchedules.driveStageId, driveStages.id))
      .where(and(eq(driveSchedules.tenantId, actor.tenantId!), eq(applications.studentId, stu.id)))
      .orderBy(asc(driveSchedules.scheduledStart));
  });

  return c.json({ data: rows });
});

schedulesRouter.get("/drives/:driveId", async (c) => {
  const driveId = c.req.param("driveId");
  const actor = c.get("actor")!;
  if (actor.role === "student") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Use /schedules/me for student schedules.");
  }
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    if (actor.role === "recruiter") {
      const [rec] = await tx
        .select()
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
        .limit(1);
      if (!rec) return { error: "forbidden" as const };
      const [assign] = await tx
        .select()
        .from(recruiterDriveAssignments)
        .where(
          and(
            eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
            eq(recruiterDriveAssignments.recruiterId, rec.id),
            eq(recruiterDriveAssignments.driveId, driveId)
          )
        )
        .limit(1);
      if (!assign) return { error: "forbidden" as const };
    }

    const rows = await tx
      .select({
        schedule: driveSchedules,
        rollNumber: studentProfiles.rollNumber,
        departmentId: studentProfiles.departmentId,
        branchId: studentProfiles.branchId,
        batchId: studentProfiles.batchId,
        classSection: studentProfiles.classSection,
        studentName: users.fullName,
        studentEmail: users.email,
        stageName: driveStages.stageName,
      })
      .from(driveSchedules)
      .innerJoin(applications, eq(driveSchedules.applicationId, applications.id))
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(driveStages, eq(driveSchedules.driveStageId, driveStages.id))
      .where(and(eq(driveSchedules.tenantId, actor.tenantId!), eq(driveSchedules.driveId, driveId)))
      .orderBy(asc(driveSchedules.scheduledStart));

    const scopes = c.get("coordinatorScopes") ?? [];
    const filtered = actor.role === "coordinator" ? rows.filter((r) => isStudentInCoordinatorScopes(r, scopes)) : rows;

    return {
      error: null,
      items: filtered.map((r) => ({
        ...r.schedule,
        rollNumber: r.rollNumber,
        studentName: r.studentName,
        studentEmail: r.studentEmail,
        stageName: r.stageName,
      })),
    };
  });

  if (result.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not assigned to this drive.");
  }

  return c.json({ data: result.items });
});

schedulesRouter.post("/drives/:driveId", async (c) => {
  const driveId = c.req.param("driveId");
  const actor = c.get("actor")!;

  if (!hasPermission(actor, "drives:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to schedule interviews or assessments.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = DriveScheduleCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid schedule payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const input = parsed.data;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    if (actor.role === "recruiter") {
      const [rec] = await tx
        .select()
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
        .limit(1);
      if (!rec) return { error: "forbidden" as const };
      const [assign] = await tx
        .select()
        .from(recruiterDriveAssignments)
        .where(
          and(
            eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
            eq(recruiterDriveAssignments.recruiterId, rec.id),
            eq(recruiterDriveAssignments.driveId, driveId)
          )
        )
        .limit(1);
      if (!assign || !assign.canScheduleInterviews) {
        return { error: "forbidden" as const };
      }
    }

    const [appRow] = await tx
      .select({
        app: applications,
        driveTitle: drives.title,
        companyName: companies.name,
        studentName: users.fullName,
        studentEmail: users.email,
      })
      .from(applications)
      .innerJoin(drives, eq(applications.driveId, drives.id))
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .where(
        and(
          eq(applications.tenantId, actor.tenantId!),
          eq(applications.driveId, driveId),
          eq(applications.id, input.application_id)
        )
      )
      .limit(1);

    if (!appRow) return { error: "not_found" as const };

    if (input.drive_stage_id) {
      const [stageRow] = await tx
        .select({ id: driveStages.id })
        .from(driveStages)
        .where(
          and(
            eq(driveStages.tenantId, actor.tenantId!),
            eq(driveStages.driveId, driveId),
            eq(driveStages.id, input.drive_stage_id)
          )
        )
        .limit(1);
      if (!stageRow) return { error: "stage_not_found" as const };
    }

    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);

    const [row] = await tx
      .insert(driveSchedules)
      .values({
        tenantId: actor.tenantId!,
        driveId,
        driveStageId: input.drive_stage_id ?? null,
        applicationId: input.application_id,
        slotType: input.slot_type,
        title: input.title,
        scheduledStart: new Date(input.scheduled_start),
        scheduledEnd: new Date(input.scheduled_end),
        mode: input.mode,
        locationOrLink: input.location_or_link || null,
        interviewerName: input.interviewer_name || null,
        createdBy: actor.userId,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "schedule.created",
      resourceType: "drive_schedule",
      resourceId: row!.id,
      newState: { driveId, applicationId: input.application_id, slotType: input.slot_type, title: input.title },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      row: row!,
      collegeName: tenantRow?.name ?? "CampusSphere",
      companyName: appRow.companyName,
      driveTitle: appRow.driveTitle,
      studentName: appRow.studentName,
      studentEmail: appRow.studentEmail,
    };
  });

  if (created.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "You do not have interview scheduling permission for this drive.");
  }
  if (created.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Application not found for this drive.");
  }
  if (created.error === "stage_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive stage not found for this drive.");
  }

  const mail = buildScheduleAssignedEmail({
    collegeName: created.collegeName,
    studentName: created.studentName,
    companyName: created.companyName,
    driveTitle: created.driveTitle,
    slotType: input.slot_type,
    title: input.title,
    whenText: `${new Date(input.scheduled_start).toLocaleString()} — ${new Date(input.scheduled_end).toLocaleTimeString()}`,
    modeText: `${input.mode.replace("_", " ")}${input.location_or_link ? ` (${input.location_or_link})` : ""}`,
    portalUrl: buildPublicAppUrl(c.env, "/student"),
  });
  await sendTrackedEmail(db, c.env, {
    tenantId: actor.tenantId!,
    to: created.studentEmail,
    templateKey: "schedule.assigned",
    ...mail,
  });

  return c.json({ data: created.row }, 201);
});

schedulesRouter.patch("/:id", async (c) => {
  const scheduleId = c.req.param("id");
  const actor = c.get("actor")!;

  if (!hasPermission(actor, "drives:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to update schedules.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = DriveScheduleUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid schedule update.", parsed.error.flatten());
  }

  const db = c.get("db");
  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select()
      .from(driveSchedules)
      .where(and(eq(driveSchedules.tenantId, actor.tenantId!), eq(driveSchedules.id, scheduleId)))
      .limit(1);

    if (!existing) return { error: "not_found" as const };

    if (actor.role === "recruiter") {
      const [rec] = await tx
        .select()
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
        .limit(1);
      if (!rec) return { error: "forbidden" as const };
      const [assign] = await tx
        .select()
        .from(recruiterDriveAssignments)
        .where(
          and(
            eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
            eq(recruiterDriveAssignments.recruiterId, rec.id),
            eq(recruiterDriveAssignments.driveId, existing.driveId)
          )
        )
        .limit(1);
      if (!assign || !assign.canScheduleInterviews) return { error: "forbidden" as const };
    }

    const [updated] = await tx
      .update(driveSchedules)
      .set({
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.feedback !== undefined ? { feedback: parsed.data.feedback } : {}),
        ...(parsed.data.rating !== undefined ? { rating: parsed.data.rating } : {}),
      })
      .where(and(eq(driveSchedules.tenantId, actor.tenantId!), eq(driveSchedules.id, scheduleId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "schedule.updated",
      resourceType: "drive_schedule",
      resourceId: scheduleId,
      prevState: { status: existing.status },
      newState: parsed.data,
      requestId: c.get("requestId"),
    });

    return { error: null, updated: updated! };
  });

  if (result.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Schedule not found.");
  if (result.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized for this drive.");

  return c.json({ data: result.updated });
});
