import {
  applications,
  applicationStageHistory,
  batches,
  branches,
  companies,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveNudges,
  driveStages,
  driveStudentEligibility,
  drives,
  eligibilityOverrides,
  offers,
  recruiterDriveAssignments,
  recruiters,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  tenantSettings,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  AssignRecruiterDriveSchema,
  DriveCreateSchema,
  DriveFormConfigUpdateSchema,
  DriveNudgeSchema,
  DriveStageInputSchema,
  DriveStageReorderSchema,
  DriveUpdateSchema,
  EligibilityOverrideSchema,
  evaluateStudentEligibility,
  hasPermission,
} from "@campusbridge/shared";
import { and, asc, count, desc, eq, gte, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { resolveTenantAcademicYearId } from "../../lib/academic-year.js";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { dispatchRecruiterInviteEmail, prepareRecruiterInvitation, resolveOrCreateCompany } from "../companies/service.js";
import { ensureDriveGoogleForm } from "../integrations/form-generator.js";
import { buildPublicAppUrl, sendTrackedEmail } from "../notifications/email.js";
import { buildDrivePublishedEmail, buildDriveTargetedNudgeEmail } from "../notifications/templates.js";
import { buildDriveOutcomePdf } from "../reports/pdf.js";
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
    const [driveList, appCounts, eligCounts, stageList, assignments, formLinks] = await Promise.all([
      tx
        .select({
          drive: drives,
          companyName: companies.name,
          rules: driveEligibilityRules,
        })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
        .where(eq(drives.tenantId, actor.tenantId!))
        .orderBy(desc(drives.createdAt)),
      tx
        .select({ driveId: applications.driveId, value: count() })
        .from(applications)
        .where(eq(applications.tenantId, actor.tenantId!))
        .groupBy(applications.driveId),
      tx
        .select({ driveId: driveStudentEligibility.driveId, value: count() })
        .from(driveStudentEligibility)
        .where(and(eq(driveStudentEligibility.tenantId, actor.tenantId!), eq(driveStudentEligibility.isEligible, true)))
        .groupBy(driveStudentEligibility.driveId),
      tx
        .select()
        .from(driveStages)
        .where(eq(driveStages.tenantId, actor.tenantId!))
        .orderBy(driveStages.sequenceOrder),
      tx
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
        .where(eq(recruiterDriveAssignments.tenantId, actor.tenantId!)),
      tx
        .select({
          driveId: driveGoogleFormLinks.driveId,
          formId: driveGoogleFormLinks.formId,
          responderUri: driveGoogleFormLinks.responderUri,
        })
        .from(driveGoogleFormLinks)
        .where(and(eq(driveGoogleFormLinks.tenantId, actor.tenantId!), eq(driveGoogleFormLinks.syncStatus, "active")))
        .orderBy(desc(driveGoogleFormLinks.updatedAt)),
    ]);

    const appMap = new Map(appCounts.map((a) => [a.driveId, a.value]));
    const eligMap = new Map(eligCounts.map((e) => [e.driveId, e.value]));
    const formLinkMap = new Map<string, { formId: string; responderUri: string | null }>();
    for (const fl of formLinks) {
      if (!formLinkMap.has(fl.driveId)) {
        formLinkMap.set(fl.driveId, { formId: fl.formId, responderUri: fl.responderUri });
      }
    }

    return driveList.map((d) => {
      const formLink = formLinkMap.get(d.drive.id);
      return {
        ...d.drive,
        company_name: d.companyName,
        rules: d.rules,
        applicants_count: appMap.get(d.drive.id) ?? 0,
        eligible_count: eligMap.get(d.drive.id) ?? 0,
        google_form_url: formLink?.responderUri ?? null,
        google_form_id: formLink?.formId ?? null,
        stages: stageList.filter((s) => s.driveId === d.drive.id),
        assigned_recruiters: assignments.filter((a) => a.driveId === d.drive.id),
      };
    });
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

  if ((input.recruiter_id || input.recruiter_invite) && !hasPermission(actor, "recruiters:authorize")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted to authorize or assign recruiters.");
  }
  if (!input.company_id && input.company_name && !hasPermission(actor, "companies:manage")) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted to register a new company.");
  }

  const stageInputs = input.stages && input.stages.length > 0 ? input.stages : DEFAULT_STAGES;

  const created = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const comp = await resolveOrCreateCompany(tx, {
      tenantId: actor.tenantId!,
      actor,
      companyId: input.company_id,
      companyName: input.company_name,
      companySector: input.company_sector,
      companyTier: input.company_tier,
      requestId: c.get("requestId"),
    });

    const resolvedAcadYearId = await resolveTenantAcademicYearId(tx, actor.tenantId!, {
      explicitYearId: input.academic_year_id,
      preferredBatchIds: input.allowed_batch_ids,
    });

    if (!comp || !resolvedAcadYearId) {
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
    const parsedDriveDate = input.drive_date ? new Date(input.drive_date) : null;

    const [drive] = await tx
      .insert(drives)
      .values({
        tenantId: actor.tenantId!,
        companyId: comp.id,
        academicYearId: resolvedAcadYearId,
        title: input.title,
        jobType: input.job_type,
        ctcMin: input.ctc_min !== undefined ? input.ctc_min.toFixed(2) : null,
        ctcMax: input.ctc_max !== undefined ? input.ctc_max.toFixed(2) : null,
        stipendMonthly: input.stipend_monthly !== undefined ? input.stipend_monthly.toFixed(2) : null,
        workMode: input.work_mode,
        location: input.location ?? null,
        vacancyCount: input.vacancy_count ?? null,
        jdMarkdown: input.jd_markdown ?? null,
        requiredSkills: input.required_skills,
        compensationDetails: input.compensation_details ?? null,
        formSchema: input.form_schema,
        externalFormUrl: input.external_form_url || null,
        requiresExternalConfirmation: input.requires_external_confirmation,
        driveDate: parsedDriveDate && !Number.isNaN(parsedDriveDate.getTime()) ? parsedDriveDate : null,
        status: "draft",
        registrationEndAt: regEnd && !Number.isNaN(regEnd.getTime()) ? regEnd : null,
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
      newState: { title: input.title, companyId: comp.id, minCgpa: input.min_cgpa, stageCount: stages.length },
      requestId: c.get("requestId"),
    });

    if (input.recruiter_id) {
      const [rec] = await tx
        .select({ id: recruiters.id })
        .from(recruiters)
        .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.id, input.recruiter_id)))
        .limit(1);
      if (rec) {
        await tx
          .insert(recruiterDriveAssignments)
          .values({
            tenantId: actor.tenantId!,
            recruiterId: rec.id,
            driveId: drive!.id,
            canUpdateStages: true,
            canScheduleInterviews: true,
            canExportApplicants: false,
          })
          .onConflictDoNothing();
      }
    }

    let preparedInvite: Awaited<ReturnType<typeof prepareRecruiterInvitation>> | null = null;
    if (input.recruiter_invite) {
      preparedInvite = await prepareRecruiterInvitation(tx, {
        tenantId: actor.tenantId!,
        actor,
        companyId: comp.id,
        companyName: comp.name,
        email: input.recruiter_invite.email,
        fullName: input.recruiter_invite.full_name,
        designation: input.recruiter_invite.designation,
        autoAssignDriveIds: [drive!.id],
        requestId: c.get("requestId"),
      });
      if (preparedInvite.error === "email_exists") {
        throw new Error(`EMAIL_CONFLICT:${preparedInvite.message}`);
      }
    }

    return { error: null, company: comp, drive: drive!, stages, preparedInvite };
  }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("EMAIL_CONFLICT:")) {
      return { error: "email_exists" as const, message: msg.slice("EMAIL_CONFLICT:".length) };
    }
    throw err;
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
  if (created.error === "email_exists") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, created.message);
  }

  let inviteResult: { activation_path: string; email_delivery: unknown } | null = null;
  if (created.preparedInvite && !created.preparedInvite.error && input.recruiter_invite) {
    const dispatched = await dispatchRecruiterInviteEmail(db, c.env, {
      tenantId: actor.tenantId!,
      email: input.recruiter_invite.email,
      recruiterName: input.recruiter_invite.full_name,
      companyName: created.preparedInvite.companyName,
      collegeName: created.preparedInvite.collegeName,
      inviterName: created.preparedInvite.inviterName,
      rawToken: created.preparedInvite.rawToken,
    });
    inviteResult = {
      activation_path: dispatched.activationPath,
      email_delivery: dispatched.emailDelivery,
    };
  }

  const googleFormStatus = await ensureDriveGoogleForm(db, {
    env: c.env,
    tenantId: actor.tenantId!,
    actor,
    driveId: created.drive.id,
    requestId: c.get("requestId"),
  }).catch((err: unknown) => ({
    generated: false as const,
    reason: "google_api_error" as const,
    message: err instanceof Error ? err.message : "Failed to generate Google Form.",
    responder_uri: null,
  }));

  return c.json(
    {
      data: {
        company: created.company,
        drive: {
          ...created.drive,
          google_form_url: googleFormStatus.responder_uri ?? null,
        },
        stages: created.stages,
        recruiter_invite: inviteResult,
        google_form: googleFormStatus,
      },
    },
    201
  );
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

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [driveRow] = await tx
      .select({ id: drives.id, companyId: drives.companyId, companyName: companies.name })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!driveRow) return { error: "not_found" as const };

    if (input.recruiter_invite) {
      const prepared = await prepareRecruiterInvitation(tx, {
        tenantId: actor.tenantId!,
        actor,
        companyId: driveRow.companyId,
        companyName: driveRow.companyName,
        email: input.recruiter_invite.email,
        fullName: input.recruiter_invite.full_name,
        designation: input.recruiter_invite.designation,
        autoAssignDriveIds: [driveId],
        requestId: c.get("requestId"),
      });
      if (prepared.error === "email_exists") {
        return { error: "email_exists" as const, message: prepared.message };
      }
      return { error: null, kind: "invited" as const, prepared, inviteEmail: input.recruiter_invite.email, inviteName: input.recruiter_invite.full_name };
    }

    const [rec] = await tx
      .select({ id: recruiters.id })
      .from(recruiters)
      .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.id, input.recruiter_id!)))
      .limit(1);

    if (!rec) return { error: "not_found" as const };

    const [row] = await tx
      .insert(recruiterDriveAssignments)
      .values({
        tenantId: actor.tenantId!,
        recruiterId: rec.id,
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
      newState: { driveId, recruiterId: rec.id },
      requestId: c.get("requestId"),
    });

    return { error: null, kind: "assigned" as const, assignment: row! };
  });

  if (outcome.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive or recruiter not found.");
  }
  if (outcome.error === "email_exists") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, outcome.message);
  }

  if (outcome.kind === "invited" && !outcome.prepared.error) {
    const dispatched = await dispatchRecruiterInviteEmail(db, c.env, {
      tenantId: actor.tenantId!,
      email: outcome.inviteEmail,
      recruiterName: outcome.inviteName,
      companyName: outcome.prepared.companyName,
      collegeName: outcome.prepared.collegeName,
      inviterName: outcome.prepared.inviterName,
      rawToken: outcome.prepared.rawToken,
    });
    return c.json(
      {
        data: {
          invited: true,
          activation_path: dispatched.activationPath,
          email_delivery: dispatched.emailDelivery,
        },
      },
      201
    );
  }

  return c.json({ data: outcome.assignment }, 201);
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
      collegeName: tenantRow?.name ?? "CampusSphere",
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

  const googleFormStatus = await ensureDriveGoogleForm(db, {
    env: c.env,
    tenantId: actor.tenantId!,
    actor,
    driveId,
    requestId: c.get("requestId"),
  }).catch((err: unknown) => ({
    generated: false as const,
    reason: "google_api_error" as const,
    message: err instanceof Error ? err.message : "Failed to generate Google Form.",
    responder_uri: null,
  }));

  return c.json({
    data: {
      drive: published.drive,
      eligible_count: published.eligibleStudents.length,
      emails_sent: emailsSent,
      google_form: googleFormStatus,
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

async function assertCanManageDriveStages(
  tx: Parameters<Parameters<typeof withTenantTx>[2]>[0],
  actor: NonNullable<AppEnv["Variables"]["actor"]>,
  driveId: string
): Promise<"ok" | "not_found" | "forbidden"> {
  const [drive] = await tx
    .select({ id: drives.id })
    .from(drives)
    .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
    .limit(1);
  if (!drive) return "not_found";

  if (hasPermission(actor, "drives:manage")) return "ok";

  if (actor.role === "recruiter" && actor.membershipId) {
    const [rec] = await tx
      .select({ id: recruiters.id })
      .from(recruiters)
      .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId)))
      .limit(1);
    if (!rec) return "forbidden";

    const [assign] = await tx
      .select({ canUpdateStages: recruiterDriveAssignments.canUpdateStages })
      .from(recruiterDriveAssignments)
      .where(
        and(
          eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
          eq(recruiterDriveAssignments.recruiterId, rec.id),
          eq(recruiterDriveAssignments.driveId, driveId)
        )
      )
      .limit(1);
    return assign?.canUpdateStages ? "ok" : "forbidden";
  }

  return "forbidden";
}

drivesRouter.post("/:id/stages", async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to create drive rounds.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = DriveStageInputSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid round payload.", parsed.error.flatten());
  }

  const db = c.get("db");
  const input = parsed.data;

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const access = await assertCanManageDriveStages(tx, actor, driveId);
    if (access !== "ok") return { error: access };

    const existing = await tx
      .select({ sequenceOrder: driveStages.sequenceOrder })
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
      .orderBy(asc(driveStages.sequenceOrder));

    const maxOrder = existing.reduce((max, s) => Math.max(max, s.sequenceOrder), 0);

    const [stage] = await tx
      .insert(driveStages)
      .values({
        tenantId: actor.tenantId!,
        driveId,
        sequenceOrder: maxOrder + 1,
        stageName: input.stage_name,
        stageCategory: input.stage_category,
        isMandatory: input.is_mandatory,
      })
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.stage_created",
      resourceType: "drive_stage",
      resourceId: stage!.id,
      newState: { driveId, stageName: stage!.stageName, sequenceOrder: stage!.sequenceOrder },
      requestId: c.get("requestId"),
    });

    return { error: null, stage: stage! };
  });

  if (result.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }
  if (result.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to customize rounds for this drive.");
  }

  return c.json({ data: result.stage }, 201);
});

drivesRouter.patch("/:id/stages/reorder", async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to reorder drive rounds.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = DriveStageReorderSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid stage order payload.", parsed.error.flatten());
  }

  const uniqueStageIds = [...new Set(parsed.data.stage_ids)];
  const db = c.get("db");

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const access = await assertCanManageDriveStages(tx, actor, driveId);
    if (access !== "ok") return { error: access };

    const existing = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
      .orderBy(asc(driveStages.sequenceOrder));

    if (
      existing.length !== uniqueStageIds.length ||
      existing.some((s) => !uniqueStageIds.includes(s.id))
    ) {
      return { error: "invalid_stages" as const };
    }

    for (let i = 0; i < uniqueStageIds.length; i++) {
      await tx
        .update(driveStages)
        .set({ sequenceOrder: -(i + 1) })
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.id, uniqueStageIds[i]!)));
    }
    for (let i = 0; i < uniqueStageIds.length; i++) {
      await tx
        .update(driveStages)
        .set({ sequenceOrder: i + 1 })
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.id, uniqueStageIds[i]!)));
    }

    const updated = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
      .orderBy(asc(driveStages.sequenceOrder));

    return { error: null, stages: updated };
  });

  if (outcome.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  if (outcome.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted for this drive.");
  if (outcome.error === "invalid_stages") {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "stage_ids must match all rounds of this drive.");
  }

  return c.json({ data: outcome.stages });
});

drivesRouter.patch("/:id/stages/:stageId", requirePermission("drives:manage"), async (c) => {
  const driveId = c.req.param("id");
  const stageId = c.req.param("stageId");
  const raw = await c.req.json().catch(() => null);
  const parsed = DriveStageInputSchema.partial().safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid round update payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId), eq(driveStages.id, stageId)))
      .limit(1);
    if (!existing) return null;

    const [row] = await tx
      .update(driveStages)
      .set({
        ...(input.stage_name !== undefined ? { stageName: input.stage_name } : {}),
        ...(input.stage_category !== undefined ? { stageCategory: input.stage_category } : {}),
        ...(input.is_mandatory !== undefined ? { isMandatory: input.is_mandatory } : {}),
      })
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.id, stageId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.stage_updated",
      resourceType: "drive_stage",
      resourceId: stageId,
      prevState: { stageName: existing.stageName, stageCategory: existing.stageCategory },
      newState: { stageName: row!.stageName, stageCategory: row!.stageCategory },
      requestId: c.get("requestId"),
    });

    return row!;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive stage not found.");
  }
  return c.json({ data: updated });
});

drivesRouter.delete("/:id/stages/:stageId", async (c) => {
  const driveId = c.req.param("id");
  const stageId = c.req.param("stageId");
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "drives:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to delete drive rounds.");
  }

  const db = c.get("db");
  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const access = await assertCanManageDriveStages(tx, actor, driveId);
    if (access !== "ok") return { error: access };

    const [stage] = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId), eq(driveStages.id, stageId)))
      .limit(1);
    if (!stage) return { error: "not_found" as const };

    const [inUseApp] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.currentStageId, stageId)))
      .limit(1);

    const [inUseHist] = await tx
      .select({ id: applicationStageHistory.id })
      .from(applicationStageHistory)
      .where(and(eq(applicationStageHistory.tenantId, actor.tenantId!), eq(applicationStageHistory.driveStageId, stageId)))
      .limit(1);

    if (inUseApp || inUseHist) {
      return { error: "in_use" as const };
    }

    await tx
      .delete(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.id, stageId)));

    return { error: null };
  });

  if (outcome.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive stage not found.");
  if (outcome.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted for this drive.");
  if (outcome.error === "in_use") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Cannot remove a round that already has candidate stage history.");
  }

  return c.json({ data: { deleted: true } });
});

drivesRouter.patch("/:id/form-config", requirePermission("drives:manage"), async (c) => {
  const driveId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = DriveFormConfigUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid drive form configuration.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select({ id: drives.id })
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);
    if (!existing) return null;

    const [row] = await tx
      .update(drives)
      .set({
        formSchema: parsed.data.form_schema,
        externalFormUrl: parsed.data.external_form_url || null,
        requiresExternalConfirmation: parsed.data.requires_external_confirmation,
      })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.form_config_updated",
      resourceType: "drive",
      resourceId: driveId,
      newState: {
        questionCount: parsed.data.form_schema.length,
        requiresExternalConfirmation: parsed.data.requires_external_confirmation,
      },
      requestId: c.get("requestId"),
    });
    return row!;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found in this institution.");
  }
  return c.json({ data: updated });
});

drivesRouter.patch("/:id", requirePermission("drives:manage"), async (c) => {
  const driveId = c.req.param("id");
  const raw = await c.req.json().catch(() => null);
  const parsed = DriveUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid drive update payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const outcome = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select()
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!existing) return { error: "not_found" as const };
    if (existing.status === "completed" || existing.status === "cancelled") {
      return { error: "locked_status" as const };
    }

    const nextCtcMin = input.ctc_min !== undefined ? input.ctc_min : existing.ctcMin ? Number(existing.ctcMin) : null;
    const nextCtcMax = input.ctc_max !== undefined ? input.ctc_max : existing.ctcMax ? Number(existing.ctcMax) : null;
    if (nextCtcMin !== null && nextCtcMax !== null && nextCtcMin > nextCtcMax) {
      return { error: "invalid_ctc" as const };
    }

    let uniqueBranchIds: string[] | undefined;
    if (input.allowed_branch_ids !== undefined) {
      uniqueBranchIds = [...new Set(input.allowed_branch_ids)];
      if (uniqueBranchIds.length > 0) {
        const validBranches = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.tenantId, actor.tenantId!), inArray(branches.id, uniqueBranchIds)));
        if (validBranches.length !== uniqueBranchIds.length) {
          return { error: "invalid_cohort" as const };
        }
      }
    }

    let uniqueBatchIds: string[] | undefined;
    if (input.allowed_batch_ids !== undefined) {
      uniqueBatchIds = [...new Set(input.allowed_batch_ids)];
      if (uniqueBatchIds.length > 0) {
        const validBatches = await tx
          .select({ id: batches.id })
          .from(batches)
          .where(and(eq(batches.tenantId, actor.tenantId!), inArray(batches.id, uniqueBatchIds)));
        if (validBatches.length !== uniqueBatchIds.length) {
          return { error: "invalid_cohort" as const };
        }
      }
    }

    const parseOptDate = (val: string | null | undefined) => {
      if (val === undefined) return undefined;
      if (val === null || val === "") return null;
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d;
    };

    const nextDriveDate = parseOptDate(input.drive_date);
    const nextRegEnd = parseOptDate(input.registration_end_at);

    const [updatedDrive] = await tx
      .update(drives)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.job_type !== undefined ? { jobType: input.job_type } : {}),
        ...(input.ctc_min !== undefined ? { ctcMin: input.ctc_min === null ? null : input.ctc_min.toFixed(2) } : {}),
        ...(input.ctc_max !== undefined ? { ctcMax: input.ctc_max === null ? null : input.ctc_max.toFixed(2) } : {}),
        ...(input.stipend_monthly !== undefined
          ? { stipendMonthly: input.stipend_monthly === null ? null : input.stipend_monthly.toFixed(2) }
          : {}),
        ...(input.work_mode !== undefined ? { workMode: input.work_mode } : {}),
        ...(input.location !== undefined ? { location: input.location || null } : {}),
        ...(input.vacancy_count !== undefined ? { vacancyCount: input.vacancy_count } : {}),
        ...(input.jd_markdown !== undefined ? { jdMarkdown: input.jd_markdown || null } : {}),
        ...(input.required_skills !== undefined ? { requiredSkills: input.required_skills } : {}),
        ...(input.compensation_details !== undefined ? { compensationDetails: input.compensation_details || null } : {}),
        ...(nextDriveDate !== undefined ? { driveDate: nextDriveDate } : {}),
        ...(nextRegEnd !== undefined ? { registrationEndAt: nextRegEnd } : {}),
        ...(input.allow_withdrawal !== undefined ? { allowWithdrawal: input.allow_withdrawal } : {}),
      })
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .returning();

    const hasRuleUpdates =
      uniqueBranchIds !== undefined ||
      uniqueBatchIds !== undefined ||
      input.min_cgpa !== undefined ||
      input.max_active_backlogs !== undefined ||
      input.placed_student_policy !== undefined ||
      input.require_resume !== undefined;

    if (hasRuleUpdates) {
      await tx
        .update(driveEligibilityRules)
        .set({
          ...(uniqueBranchIds !== undefined ? { allowedBranchIds: uniqueBranchIds.length > 0 ? uniqueBranchIds : null } : {}),
          ...(uniqueBatchIds !== undefined ? { allowedBatchIds: uniqueBatchIds.length > 0 ? uniqueBatchIds : null } : {}),
          ...(input.min_cgpa !== undefined ? { minCgpa: input.min_cgpa.toFixed(2) } : {}),
          ...(input.max_active_backlogs !== undefined ? { maxActiveBacklogs: input.max_active_backlogs } : {}),
          ...(input.placed_student_policy !== undefined ? { placedStudentPolicy: input.placed_student_policy } : {}),
          ...(input.require_resume !== undefined ? { requireResume: input.require_resume } : {}),
        })
        .where(and(eq(driveEligibilityRules.tenantId, actor.tenantId!), eq(driveEligibilityRules.driveId, driveId)));
    }

    if (hasRuleUpdates && existing.status !== "draft") {
      await materializeDriveEligibility(tx, actor.tenantId!, driveId);
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.updated",
      resourceType: "drive",
      resourceId: driveId,
      prevState: { title: existing.title, jobType: existing.jobType, ctcMax: existing.ctcMax },
      newState: { title: updatedDrive!.title, jobType: updatedDrive!.jobType, ctcMax: updatedDrive!.ctcMax },
      requestId: c.get("requestId"),
    });

    return { error: null, drive: updatedDrive! };
  });

  if (outcome.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found in this institution.");
  }
  if (outcome.error === "locked_status") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Completed or cancelled drives cannot be edited.");
  }
  if (outcome.error === "invalid_ctc") {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Maximum CTC must be greater than or equal to minimum CTC.");
  }
  if (outcome.error === "invalid_cohort") {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Selected batches or branches do not belong to this institution.");
  }

  return c.json({ data: { drive: outcome.drive } });
});

drivesRouter.get("/:id/registration-form", async (c) => {
  const driveId = c.req.param("id");
  const actor = c.get("actor")!;
  if (actor.role !== "student" && actor.role !== "tpo") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Only students or TPOs may open this registration form.");
  }

  const db = c.get("db");
  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .select({
        drive: drives,
        companyName: companies.name,
        rules: driveEligibilityRules,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!row) return null;
    if (actor.role === "student" && row.drive.status === "draft") {
      return null;
    }

    let prefill: Record<string, unknown> | null = null;
    let eligibility: { is_eligible: boolean; unmet_reasons: string[]; overridden: boolean } | null = null;
    let existingApplication: Record<string, unknown> | null = null;

    if (actor.role === "student") {
      const [profile] = await tx
        .select({
          student: studentProfiles,
          academics: studentAcademicRecords,
          fullName: users.fullName,
          email: users.email,
          phone: users.phone,
          deptCode: departments.code,
          deptName: departments.name,
          branchCode: branches.code,
          batchLabel: batches.label,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
        .leftJoin(branches, eq(studentProfiles.branchId, branches.id))
        .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
        .limit(1);

      if (profile) {
        const cgpa = Number(profile.academics?.currentCgpa ?? 0);
        const backlogs = profile.academics?.activeBacklogs ?? 0;

        const [ov] = await tx
          .select()
          .from(eligibilityOverrides)
          .where(
            and(
              eq(eligibilityOverrides.tenantId, actor.tenantId!),
              eq(eligibilityOverrides.driveId, driveId),
              eq(eligibilityOverrides.studentId, profile.student.id)
            )
          )
          .limit(1);

        const evalRes = evaluateStudentEligibility(
          {
            branchId: profile.student.branchId,
            batchId: profile.student.batchId,
            currentCgpa: cgpa,
            activeBacklogs: backlogs,
            academicStatus: profile.student.academicStatus,
            participationStatus: profile.student.participationStatus,
            placementStatus: profile.student.placementStatus,
            hasPrimaryResume: Boolean(profile.student.primaryResumeFileId),
          },
          row.rules
            ? {
                minCgpa: Number(row.rules.minCgpa),
                maxActiveBacklogs: row.rules.maxActiveBacklogs,
                allowedBranchIds: row.rules.allowedBranchIds ?? null,
                allowedBatchIds: row.rules.allowedBatchIds ?? null,
                placedStudentPolicy: row.rules.placedStudentPolicy,
                requireResume: row.rules.requireResume,
              }
            : null,
          ov
            ? {
                overrideType: ov.overrideType as "force_eligible" | "force_ineligible",
                reason: ov.reason,
              }
            : null
        );

        eligibility = {
          is_eligible: evalRes.isEligible,
          unmet_reasons: evalRes.unmetReasons,
          overridden: evalRes.overridden,
        };

        const studentCustomAttrs =
          profile.student.customAttributes && typeof profile.student.customAttributes === "object"
            ? (profile.student.customAttributes as Record<string, unknown>)
            : {};

        prefill = {
          roll_number: profile.student.rollNumber,
          full_name: profile.fullName,
          email: profile.email,
          phone: profile.phone ?? "",
          department: profile.branchCode ?? profile.deptCode ?? profile.deptName ?? "—",
          department_name: profile.deptName ?? profile.branchCode ?? "—",
          branch_id: profile.student.branchId,
          batch: profile.batchLabel ?? "—",
          current_cgpa: profile.academics?.currentCgpa ?? "0.00",
          active_backlogs: backlogs,
          has_resume: Boolean(profile.student.primaryResumeFileId),
          primary_resume_file_id: profile.student.primaryResumeFileId ?? null,
          photo_file_id: typeof studentCustomAttrs.photo_file_id === "string" ? studentCustomAttrs.photo_file_id : null,
        };

        const [appRow] = await tx
          .select()
          .from(applications)
          .where(
            and(
              eq(applications.tenantId, actor.tenantId!),
              eq(applications.driveId, driveId),
              eq(applications.studentId, profile.student.id)
            )
          )
          .limit(1);

        if (appRow) {
          existingApplication = {
            id: appRow.id,
            status: appRow.status,
            applied_at: appRow.appliedAt,
            custom_answers: appRow.customAnswers,
            external_confirmed_at: appRow.externalConfirmedAt,
            external_confirmation_ref: appRow.externalConfirmationRef,
          };
        }
      }
    }

    const [formLink] = await tx
      .select({ responderUri: driveGoogleFormLinks.responderUri })
      .from(driveGoogleFormLinks)
      .where(
        and(
          eq(driveGoogleFormLinks.tenantId, actor.tenantId!),
          eq(driveGoogleFormLinks.driveId, driveId),
          eq(driveGoogleFormLinks.syncStatus, "active")
        )
      )
      .orderBy(desc(driveGoogleFormLinks.updatedAt))
      .limit(1);

    const tenantBranches = await tx
      .select({ id: branches.id, code: branches.code, name: branches.name })
      .from(branches)
      .where(eq(branches.tenantId, actor.tenantId!));
    const allowedIds = row.rules?.allowedBranchIds ?? null;
    const allowedDepartments =
      allowedIds && allowedIds.length > 0
        ? tenantBranches.filter((b) => allowedIds.includes(b.id))
        : tenantBranches;

    return {
      drive: {
        id: row.drive.id,
        title: row.drive.title,
        company_name: row.companyName,
        status: row.drive.status,
        job_type: row.drive.jobType,
        work_mode: row.drive.workMode,
        location: row.drive.location,
        ctc_min: row.drive.ctcMin,
        ctc_max: row.drive.ctcMax,
        stipend_monthly: row.drive.stipendMonthly,
        compensation_details: row.drive.compensationDetails,
        jd_markdown: row.drive.jdMarkdown,
        required_skills: row.drive.requiredSkills,
        registration_end_at: row.drive.registrationEndAt,
        form_schema: row.drive.formSchema ?? [],
        external_form_url: row.drive.externalFormUrl,
        google_form_url: formLink?.responderUri ?? null,
        requires_external_confirmation: row.drive.requiresExternalConfirmation,
        require_resume: row.rules?.requireResume ?? true,
        allowed_departments: allowedDepartments,
      },
      prefill,
      eligibility,
      existing_application: existingApplication,
    };
  });

  if (!data) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive registration form not found in this institution.");
  }
  return c.json({ data });
});

drivesRouter.get("/:id/report.pdf", async (c) => {
  const actor = c.get("actor")!;
  const canAll = hasPermission(actor, "reports:export_all");
  const canScoped = hasPermission(actor, "reports:read_scoped");
  if (!canAll && !canScoped) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to export drive PDF reports.");
  }

  const driveId = c.req.param("id");
  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];
  const nowIso = new Date().toISOString();

  const reportData = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [driveRow] = await tx
      .select({
        drive: drives,
        companyName: companies.name,
        rules: driveEligibilityRules,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!driveRow) return null;

    const stageRows = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
      .orderBy(asc(driveStages.sequenceOrder));
    const stageNameById = new Map(stageRows.map((s) => [s.id, s.stageName]));

    const appRows = await tx
      .select({
        app: applications,
        student: studentProfiles,
        fullName: users.fullName,
        cgpa: studentAcademicRecords.currentCgpa,
        deptCode: departments.code,
        batchLabel: batches.label,
      })
      .from(applications)
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
      .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)))
      .orderBy(asc(studentProfiles.rollNumber));

    const visibleApps = canAll ? appRows : appRows.filter((row) => isStudentInCoordinatorScopes(row.student, scopes));

    const offerRows = await tx
      .select({ studentId: offers.studentId, status: offers.status })
      .from(offers)
      .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.driveId, driveId)));
    const offerByStudent = new Map(offerRows.map((o) => [o.studentId, o.status]));

    const ctcMin = driveRow.drive.ctcMin ? `Rs. ${Number(driveRow.drive.ctcMin).toLocaleString("en-IN")}` : "";
    const ctcMax = driveRow.drive.ctcMax ? `Rs. ${Number(driveRow.drive.ctcMax).toLocaleString("en-IN")}` : "";
    const ctcLabel =
      ctcMin && ctcMax && ctcMin !== ctcMax
        ? `${ctcMin} - ${ctcMax}`
        : ctcMax || ctcMin || (driveRow.drive.stipendMonthly ? `Stipend Rs. ${driveRow.drive.stipendMonthly}/mo` : "Not specified");

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "reports.drive_pdf_exported",
      resourceType: "drive",
      resourceId: driveId,
      requestId: c.get("requestId"),
    });

    return {
      institutionName: tenant?.name ?? "CampusSphere Institution",
      companyName: driveRow.companyName,
      driveTitle: driveRow.drive.title,
      status: driveRow.drive.status,
      jobType: driveRow.drive.jobType,
      workMode: driveRow.drive.workMode,
      location: driveRow.drive.location,
      ctcLabel,
      minCgpa: driveRow.rules?.minCgpa ?? null,
      maxActiveBacklogs: driveRow.rules?.maxActiveBacklogs ?? null,
      scopeLabel: canAll ? "Full Institution Cohort" : "Coordinator Assigned Scope",
      generatedAtIso: nowIso,
      stageCounts: stageRows.map((s) => ({
        stageName: s.stageName,
        count: visibleApps.filter((a) => a.app.currentStageId === s.id).length,
      })),
      candidates: visibleApps.map((a) => ({
        rollNumber: a.student.rollNumber,
        fullName: a.fullName,
        deptCode: a.deptCode ?? "-",
        batchLabel: a.batchLabel ?? "-",
        cgpa: a.cgpa ?? "-",
        stageName: (a.app.currentStageId && stageNameById.get(a.app.currentStageId)) || "Submitted",
        status: a.app.status,
        offerStatus: offerByStudent.get(a.student.id) ?? "-",
      })),
    };
  });

  if (!reportData) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }

  const pdfBytes = await buildDriveOutcomePdf(reportData);
  const safeSlug = reportData.driveTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "drive";
  return new Response(new Uint8Array(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="campussphere-drive-${safeSlug}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});

drivesRouter.post("/:id/nudge-unregistered", async (c) => {
  const actor = c.get("actor")!;
  const canAll = hasPermission(actor, "drives:manage");
  const canScoped = hasPermission(actor, "announcements:send_scoped");
  if (!canAll && !canScoped) {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to send targeted drive nudges.");
  }

  const raw = await c.req.json().catch(() => ({}));
  const parsed = DriveNudgeSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid drive nudge payload.", parsed.error.flatten());
  }

  const driveId = c.req.param("id");
  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];
  const requestedIds = parsed.data.student_ids ? new Set(parsed.data.student_ids) : null;

  const prep = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [settingsRow] = await tx
      .select({ reminderPolicy: tenantSettings.reminderPolicy })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, actor.tenantId!))
      .limit(1);
    const policy = (settingsRow?.reminderPolicy ?? {}) as { max_daily_nudges_per_user?: unknown };
    const dailyCap = Math.min(10, Math.max(1, Number(policy.max_daily_nudges_per_user ?? 3) || 3));

    const [driveRow] = await tx
      .select({
        id: drives.id,
        title: drives.title,
        status: drives.status,
        registrationEndAt: drives.registrationEndAt,
        companyName: companies.name,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!driveRow) return { error: "not_found" as const };
    if (driveRow.status !== "registration_open") return { error: "not_open" as const };

    const [senderUser] = await tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, actor.userId)).limit(1);

    const evaluated = await evaluateDriveCohort(tx, actor.tenantId!, driveId);
    const scopedCohort = canAll ? evaluated : evaluated.filter((s) => isStudentInCoordinatorScopes(s, scopes));

    const existingApps = await tx
      .select({ studentId: applications.studentId, status: applications.status })
      .from(applications)
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)));
    const appliedIds = new Set(existingApps.filter((a) => a.status !== "withdrawn").map((a) => a.studentId));

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentNudges = await tx
      .select({ recipientUserId: driveNudges.recipientUserId })
      .from(driveNudges)
      .where(and(eq(driveNudges.tenantId, actor.tenantId!), gte(driveNudges.createdAt, since24h)));

    const usageMap = new Map<string, number>();
    for (const n of recentNudges) {
      usageMap.set(n.recipientUserId, (usageMap.get(n.recipientUserId) ?? 0) + 1);
    }

    const candidates = scopedCohort.filter((s) => {
      if (!s.evaluation.isEligible) return false;
      if (appliedIds.has(s.studentId)) return false;
      if (requestedIds && !requestedIds.has(s.studentId)) return false;
      return true;
    });

    const userIds = candidates.map((s) => s.userId);
    const activeUserRows =
      userIds.length === 0
        ? []
        : await tx
            .select({ id: users.id, status: users.status })
            .from(users)
            .where(inArray(users.id, userIds));
    const activeUserSet = new Set(activeUserRows.filter((u) => u.status === "active").map((u) => u.id));

    return {
      error: null,
      collegeName: tenant?.name ?? "CampusSphere",
      senderName: senderUser?.fullName ?? "Placement Cell",
      drive: driveRow,
      dailyCap,
      candidates: candidates
        .filter((cnd) => activeUserSet.has(cnd.userId))
        .map((cnd) => ({
          ...cnd,
          usedLast24h: usageMap.get(cnd.userId) ?? 0,
        })),
    };
  });

  if (prep.error === "not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive not found.");
  }
  if (prep.error === "not_open") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Drive registration must be open to send unregistered nudges.");
  }

  let sentCount = 0;
  let queuedOrSkipped = 0;
  let skippedRateLimited = 0;
  const rateLimitedStudentIds: string[] = [];
  const deadlineText = prep.drive.registrationEndAt
    ? prep.drive.registrationEndAt.toISOString()
    : "Until registration closes";
  const applyUrl = buildPublicAppUrl(c.env, `/apply/${driveId}`);

  const sentRecords: Array<{
    studentId: string;
    userId: string;
    emailStatus: "sent" | "queued_retry" | "skipped";
  }> = [];

  for (const stu of prep.candidates) {
    if (stu.usedLast24h >= prep.dailyCap) {
      skippedRateLimited++;
      rateLimitedStudentIds.push(stu.studentId);
      continue;
    }

    const template = buildDriveTargetedNudgeEmail({
      collegeName: prep.collegeName,
      studentName: stu.fullName,
      companyName: prep.drive.companyName,
      driveTitle: prep.drive.title,
      senderName: prep.senderName,
      deadlineText,
      customMessage: parsed.data.custom_message,
      portalUrl: applyUrl,
    });
    const mail = await sendTrackedEmail(db, c.env, {
      tenantId: actor.tenantId!,
      to: stu.email,
      templateKey: "drive.targeted_nudge",
      ...template,
    });
    if (mail.status === "sent") sentCount++;
    else queuedOrSkipped++;

    sentRecords.push({
      studentId: stu.studentId,
      userId: stu.userId,
      emailStatus: mail.status === "sent" ? "sent" : mail.status === "failed" ? "queued_retry" : "skipped",
    });
  }

  await withTenantTx(db, actor.tenantId!, async (tx) => {
    if (sentRecords.length > 0) {
      await tx.insert(driveNudges).values(
        sentRecords.map((rec) => ({
          tenantId: actor.tenantId!,
          driveId,
          studentId: rec.studentId,
          recipientUserId: rec.userId,
          sentByUserId: actor.userId,
          channel: "email",
          nudgeKind: "manual_nudge",
          emailStatus: rec.emailStatus,
          customMessage: parsed.data.custom_message ?? null,
        }))
      );
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "drive.unregistered_nudged",
      resourceType: "drive",
      resourceId: driveId,
      newState: {
        targeted_count: prep.candidates.length,
        sent_count: sentCount,
        queued_or_skipped: queuedOrSkipped,
        skipped_rate_limited: skippedRateLimited,
        daily_cap: prep.dailyCap,
      },
      requestId: c.get("requestId"),
    });
  });

  return c.json({
    data: {
      targeted_count: prep.candidates.length,
      nudged_count: sentRecords.length,
      emails_sent: sentCount,
      emails_queued_or_skipped: queuedOrSkipped,
      skipped_rate_limited: skippedRateLimited,
      daily_cap: prep.dailyCap,
      rate_limited_student_ids: rateLimitedStudentIds,
    },
  });
});
