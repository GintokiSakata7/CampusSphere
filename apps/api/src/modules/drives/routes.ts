import {
  academicYears,
  applications,
  batches,
  branches,
  companies,
  driveEligibilityRules,
  driveStages,
  driveStudentEligibility,
  drives,
  eligibilityOverrides,
  recruiterDriveAssignments,
  recruiters,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AssignRecruiterDriveSchema,
  DriveCreateSchema,
  EligibilityOverrideSchema,
  hasPermission,
} from "@campusbridge/shared";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildDrivePublishedEmail } from "../notifications/templates.js";
import { evaluateDriveCohort, materializeDriveEligibility } from "./service.js";

const DEFAULT_STAGES = [
  { stage_name: "Application Verified", stage_category: "registered", is_mandatory: true },
  { stage_name: "Aptitude / Online Assessment", stage_category: "aptitude_assessment", is_mandatory: true },
  { stage_name: "Technical Interview", stage_category: "technical_interview", is_mandatory: true },
  { stage_name: "HR Interview", stage_category: "hr_interview", is_mandatory: true },
  { stage_name: "Final Selection", stage_category: "selected", is_mandatory: true },
] as const;

export const drivesRouter = new Hono<AppEnv>();

drivesRouter.use("/*", requireAuth);

drivesRouter.get("/", async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  if (actor.role === "recruiter") {
    const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
      const [rec] = await tx
        .select()
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
        .limit(1);
      if (!rec) return [];

      return tx
        .select({
          drive: drives,
          companyName: companies.name,
          assignment: recruiterDriveAssignments,
        })
        .from(recruiterDriveAssignments)
        .innerJoin(drives, eq(recruiterDriveAssignments.driveId, drives.id))
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(
          and(
            eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
            eq(recruiterDriveAssignments.recruiterId, rec.id)
          )
        )
        .orderBy(desc(drives.createdAt));
    });
    return c.json({ data: rows });
  }

  if (!hasPermission(actor, "drives:manage") && actor.role !== "coordinator") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Students should view opportunities via Opportunity Radar.");
  }

  const rows = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const driveList = await tx
      .select({
        drive: drives,
        companyName: companies.name,
        rules: driveEligibilityRules,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
      .where(eq(drives.tenantId, actor.tenantId!))
      .orderBy(desc(drives.createdAt));

    const appCounts = await tx
      .select({ driveId: applications.driveId, value: count() })
      .from(applications)
      .where(eq(applications.tenantId, actor.tenantId!))
      .groupBy(applications.driveId);

    const eligCounts = await tx
      .select({ driveId: driveStudentEligibility.driveId, value: count() })
      .from(driveStudentEligibility)
      .where(and(eq(driveStudentEligibility.tenantId, actor.tenantId!), eq(driveStudentEligibility.isEligible, true)))
      .groupBy(driveStudentEligibility.driveId);

    const stageList = await tx
      .select()
      .from(driveStages)
      .where(eq(driveStages.tenantId, actor.tenantId!))
      .orderBy(driveStages.sequenceOrder);

    const assignments = await tx
      .select({
        driveId: recruiterDriveAssignments.driveId,
        recruiterId: recruiters.id,
        fullName: users.fullName,
        email: users.email,
      })
      .from(recruiterDriveAssignments)
      .innerJoin(recruiters, eq(recruiterDriveAssignments.recruiterId, recruiters.id))
      .innerJoin(tenantMemberships, eq(recruiters.membershipId, tenantMemberships.id))
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(eq(recruiterDriveAssignments.tenantId, actor.tenantId!));

    const appMap = new Map(appCounts.map((a) => [a.driveId, a.value]));
    const eligMap = new Map(eligCounts.map((e) => [e.driveId, e.value]));

    return driveList.map((d) => ({
      ...d.drive,
      company_name: d.companyName,
      rules: d.rules,
      applicants_count: appMap.get(d.drive.id) ?? 0,
      eligible_count: eligMap.get(d.drive.id) ?? 0,
      stages: stageList.filter((s) => s.driveId === d.drive.id),
      assigned_recruiters: assignments.filter((a) => a.driveId === d.drive.id),
    }));
  });

  return c.json({ data: rows });
});

drivesRouter.post("/", requirePermission("drives:manage"), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const parsed = DriveCreateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid drive payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;
  if (input.ctc_min !== undefined && input.ctc_max !== undefined && input.ctc_min > input.ctc_max) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Maximum CTC must be greater than or equal to minimum CTC.");
  }

  const stageInputs = input.stages && input.stages.length > 0 ? input.stages : DEFAULT_STAGES;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [comp] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.tenantId, actor.tenantId!), eq(companies.id, input.company_id)))
      .limit(1);

    const [acadYear] = await tx
      .select({ id: academicYears.id })
      .from(academicYears)
      .where(and(eq(academicYears.tenantId, actor.tenantId!), eq(academicYears.id, input.academic_year_id)))
      .limit(1);

    if (!comp || !acadYear) {
      return { error: "not_found" as const };
    }

    const uniqueBranchIds = [...new Set(input.allowed_branch_ids)];
    if (uniqueBranchIds.length > 0) {
      const validBranches = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.tenantId, actor.tenantId!), inArray(branches.id, uniqueBranchIds)));
      if (validBranches.length !== uniqueBranchIds.length) {
        return { error: "invalid_cohort" as const };
      }
    }

    const uniqueBatchIds = [...new Set(input.allowed_batch_ids)];
    if (uniqueBatchIds.length > 0) {
      const validBatches = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(and(eq(batches.tenantId, actor.tenantId!), inArray(batches.id, uniqueBatchIds)));
      if (validBatches.length !== uniqueBatchIds.length) {
        return { error: "invalid_cohort" as const };
      }
    }

    const regEnd = input.registration_end_at ? new Date(input.registration_end_at) : null;

    const [drive] = await tx
      .insert(drives)
      .values({
        tenantId: actor.tenantId!,
        companyId: input.company_id,
        academicYearId: input.academic_year_id,
        title: input.title,
        jobType: input.job_type,
        ctcMin: input.ctc_min !== undefined ? input.ctc_min.toFixed(2) : null,
        ctcMax: input.ctc_max !== undefined ? input.ctc_max.toFixed(2) : null,
        stipendMonthly: input.stipend_monthly !== undefined ? input.stipend_monthly.toFixed(2) : null,
        workMode: input.work_mode,
        location: input.location ?? null,
        vacancyCount: input.vacancy_count ?? null,
        jdMarkdown: input.jd_markdown ?? null,
        status: "draft",
        registrationEndAt: regEnd,
        allowWithdrawal: input.allow_withdrawal,
        createdBy: actor.userId,
      })
      .returning();

    await tx.insert(driveEligibilityRules).values({
      driveId: drive!.id,
      tenantId: actor.tenantId!,
      allowedBranchIds: uniqueBranchIds.length > 0 ? uniqueBranchIds : null,
      allowedBatchIds: uniqueBatchIds.length > 0 ? uniqueBatchIds : null,
      minCgpa: input.min_cgpa.toFixed(2),
      maxActiveBacklogs: input.max_active_backlogs,
      placedStudentPolicy: input.placed_student_policy,
      requireResume: input.require_resume,
    });

    const stages = await tx
      .insert(driveStages)
      .values(
        stageInputs.map((s, idx) => ({
          tenantId: actor.tenantId!,
          driveId: drive!.id,
          sequenceOrder: idx + 1,
          stageName: s.stage_name,
          stageCategory: s.stage_category,
          isMandatory: s.is_mandatory,
        }))
      )
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.created",
      resourceType: "drive",
      resourceId: drive!.id,
      newState: { title: input.title, minCgpa: input.min_cgpa, stageCount: stages.length },
      requestId: c.get("requestId"),
    });

    return { error: null, drive: drive!, stages };
  });

  if (created.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Company or Academic Year not found in this institution.");
  }
  if (created.error === "invalid_cohort") {
    return jsonError(
      c,
      422,
      API_ERROR_CODES.VALIDATION_ERROR,
      "One or more allowed departments or graduation batches do not belong to this institution."
    );
  }

  return c.json({ data: { drive: created.drive, stages: created.stages } }, 201);
});

drivesRouter.post("/:id/recruiters", requirePermission("recruiters:authorize"), async (c) => {
  const driveId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = AssignRecruiterDriveSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid assignment payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const assignment = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [drive] = await tx
      .select({ id: drives.id })
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);
    const [rec] = await tx
      .select({ id: recruiters.id })
      .from(recruiters)
      .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.id, input.recruiter_id)))
      .limit(1);

    if (!drive || !rec) return null;

    const [row] = await tx
      .insert(recruiterDriveAssignments)
      .values({
        tenantId: actor.tenantId!,
        recruiterId: input.recruiter_id,
        driveId,
        canUpdateStages: input.can_update_stages,
        canScheduleInterviews: input.can_schedule_interviews,
        canExportApplicants: input.can_export_applicants,
      })
      .onConflictDoUpdate({
        target: [
          recruiterDriveAssignments.tenantId,
          recruiterDriveAssignments.recruiterId,
          recruiterDriveAssignments.driveId,
        ],
        set: {
          canUpdateStages: input.can_update_stages,
          canScheduleInterviews: input.can_schedule_interviews,
          canExportApplicants: input.can_export_applicants,
        },
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "recruiter.drive_assigned",
      resourceType: "recruiter_drive_assignment",
      resourceId: row!.id,
      newState: { driveId, recruiterId: input.recruiter_id },
      requestId: c.get("requestId"),
    });

    return row!;
  });

  if (!assignment) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive or recruiter not found.");
  }

  return c.json({ data: assignment }, 201);
});

drivesRouter.post("/:id/eligibility/preview", requirePermission("eligibility:preview"), async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [drive] = await tx
      .select({ id: drives.id })
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);
    if (!drive) return null;

    const evaluated = await evaluateDriveCohort(tx, actor.tenantId!, driveId);
    const eligible = evaluated.filter((e) => e.evaluation.isEligible);
    const ineligible = evaluated.filter((e) => !e.evaluation.isEligible);

    const failureCounts: Record<string, number> = {};
    for (const row of ineligible) {
      for (const reason of row.evaluation.unmetReasons) {
        failureCounts[reason] = (failureCounts[reason] ?? 0) + 1;
      }
    }

    return {
      total_students: evaluated.length,
      eligible_count: eligible.length,
      ineligible_count: ineligible.length,
      failure_breakdown: Object.entries(failureCounts).map(([reason, countVal]) => ({
        reason,
        count: countVal,
      })),
      students: evaluated.slice(0, 100),
    };
  });

  if (!result) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }

  return c.json({ data: result });
});

drivesRouter.post("/:id/eligibility/overrides", requirePermission("eligibility:override"), async (c) => {
  const driveId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = EligibilityOverrideSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Override reason is required.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [drive] = await tx
      .select({ id: drives.id })
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);
    if (!drive) return null;

    const [overrideRow] = await tx
      .insert(eligibilityOverrides)
      .values({
        tenantId: actor.tenantId!,
        driveId,
        studentId: input.student_id,
        overrideType: input.override_type,
        reason: input.reason,
        actorUserId: actor.userId,
      })
      .onConflictDoUpdate({
        target: [
          eligibilityOverrides.tenantId,
          eligibilityOverrides.driveId,
          eligibilityOverrides.studentId,
        ],
        set: {
          overrideType: input.override_type,
          reason: input.reason,
          actorUserId: actor.userId,
          createdAt: new Date(),
        },
      })
      .returning();

    await materializeDriveEligibility(tx, actor.tenantId!, driveId);

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "eligibility.override_granted",
      resourceType: "eligibility_override",
      resourceId: overrideRow!.id,
      newState: { driveId, studentId: input.student_id, overrideType: input.override_type },
      reason: input.reason,
      requestId: c.get("requestId"),
    });

    return overrideRow!;
  });

  if (!outcome) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }

  return c.json({ data: outcome }, 201);
});

drivesRouter.post("/:id/publish", requirePermission("drive:publish"), async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const published = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [drive] = await tx
      .select({ drive: drives, companyName: companies.name })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!drive) return { error: "not_found" as const };
    if (drive.drive.status !== "draft" && drive.drive.status !== "pending_publication") {
      return { error: "invalid_state" as const };
    }

    const [tenantRow] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);

    const [updatedDrive] = await tx
      .update(drives)
      .set({
        status: "registration_open",
        registrationStartAt: drive.drive.registrationStartAt ?? new Date(),
      })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .returning();

    const evaluated = await materializeDriveEligibility(tx, actor.tenantId!, driveId);
    const eligibleStudents = evaluated.filter((e) => e.evaluation.isEligible);

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.published",
      resourceType: "drive",
      resourceId: driveId,
      prevState: { status: drive.drive.status },
      newState: { status: "registration_open", eligibleCount: eligibleStudents.length },
      requestId: c.get("requestId"),
    });

    return {
      error: null,
      drive: updatedDrive!,
      companyName: drive.companyName,
      collegeName: tenantRow?.name ?? "CampusBridge",
      eligibleStudents,
    };
  });

  if (published.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }
  if (published.error === "invalid_state") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Only draft drives can be published.");
  }

  // Non-blocking Opportunity Radar notifications to eligible students
  const deadlineText = published.drive.registrationEndAt
    ? new Date(published.drive.registrationEndAt).toLocaleString()
    : "Open until closed by TPO";
  const portalUrl = buildPublicAppUrl(c.env, "/student");

  let emailsSent = 0;
  const targets = published.eligibleStudents.slice(0, 50);
  const results = await Promise.allSettled(
    targets.map((stu) => {
      const mail = buildDrivePublishedEmail({
        collegeName: published.collegeName,
        studentName: stu.fullName,
        companyName: published.companyName,
        driveTitle: published.drive.title,
        deadlineText,
        portalUrl,
      });
      return sendTrackedEmail(db, c.env, {
        tenantId: actor.tenantId!,
        to: stu.email,
        templateKey: "drive.eligible_published",
        ...mail,
      });
    })
  );
  for (const r of results) {
    if (r.status === "fulfilled" && r.value.status === "sent") emailsSent++;
  }

  return c.json({
    data: {
      drive: published.drive,
      eligible_count: published.eligibleStudents.length,
      emails_sent: emailsSent,
    },
  });
});

drivesRouter.post("/:id/close-registration", requirePermission("drives:manage"), async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .update(drives)
      .set({ status: "in_progress" })
      .where(
        and(
          eq(drives.tenantId, actor.tenantId!),
          eq(drives.id, driveId),
          eq(drives.status, "registration_open")
        )
      )
      .returning();

    if (!row) return null;

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.registration_closed",
      resourceType: "drive",
      resourceId: driveId,
      newState: { status: "in_progress" },
      requestId: c.get("requestId"),
    });
    return row;
  });

  if (!updated) {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Drive is not currently open for registration.");
  }

  return c.json({ data: updated });
});

const CancelDriveSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

drivesRouter.post("/:id/cancel", requirePermission("drives:manage"), async (c) => {
  const driveId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = CancelDriveSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Cancellation reason is required.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .update(drives)
      .set({ status: "cancelled" })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .returning();
    if (!row) return null;

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.cancelled",
      resourceType: "drive",
      resourceId: driveId,
      reason: parsed.data.reason,
      requestId: c.get("requestId"),
    });
    return row;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }

  return c.json({ data: updated });
});
