import {
  applicationStageHistory,
  applications,
  batches,
  branches,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveNudges,
  driveStages,
  drives,
  eligibilityOverrides,
  googleFormResponseReceipts,
  recruiterDriveAssignments,
  recruiters,
  studentAcademicRecords,
  studentProfiles,
  tenantSettings,
  users,
  withTenantTx,
} from "@campusbridge/db";
import {
  API_ERROR_CODES,
  ApplicationUpdateSchema,
  ApplyToDriveSchema,
  ConfirmExternalFormSchema,
  StageAdvanceSchema,
  evaluateStudentEligibility,
  hasPermission,
} from "@campusbridge/shared";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { evaluateDriveCohort } from "../drives/service.js";
import { scheduleBackgroundDriveSheetRefresh } from "../integrations/sync-service.js";

export const applicationsRouter = new Hono<AppEnv>();

applicationsRouter.use("/*", requireAuth);

applicationsRouter.post("/drives/:driveId/apply", requirePermission("applications:create_own"), async (c) => {
  const driveId = c.req.param("driveId");
  const rawBody = await c.req.json().catch(() => ({}));
  const parsedBody = ApplyToDriveSchema.safeParse(rawBody ?? {});
  if (!parsedBody.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid application form answers.", parsedBody.error.flatten());
  }
  const bodyInput = parsedBody.data;
  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [drive] = await tx
      .select()
      .from(drives)
      .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
      .limit(1);

    if (!drive) return { error: "drive_not_found" as const };
    if (drive.status !== "registration_open") {
      return { error: "registration_closed" as const };
    }
    if (drive.registrationEndAt && drive.registrationEndAt.getTime() < Date.now()) {
      return { error: "deadline_passed" as const };
    }

    const [studentRow] = await tx
      .select({
        profile: studentProfiles,
        academics: studentAcademicRecords,
      })
      .from(studentProfiles)
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);

    if (!studentRow) return { error: "student_not_found" as const };

    const [existingApp] = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(
        and(
          eq(applications.tenantId, actor.tenantId!),
          eq(applications.driveId, driveId),
          eq(applications.studentId, studentRow.profile.id)
        )
      )
      .limit(1);

    if (existingApp) return { error: "duplicate" as const };

    const [ruleRow] = await tx
      .select()
      .from(driveEligibilityRules)
      .where(and(eq(driveEligibilityRules.tenantId, actor.tenantId!), eq(driveEligibilityRules.driveId, driveId)))
      .limit(1);

    const [overrideRow] = await tx
      .select()
      .from(eligibilityOverrides)
      .where(
        and(
          eq(eligibilityOverrides.tenantId, actor.tenantId!),
          eq(eligibilityOverrides.driveId, driveId),
          eq(eligibilityOverrides.studentId, studentRow.profile.id)
        )
      )
      .limit(1);

    const cgpa = Number(studentRow.academics?.currentCgpa ?? 0);
    const backlogs = studentRow.academics?.activeBacklogs ?? 0;

    const evalRes = evaluateStudentEligibility(
      {
        branchId: studentRow.profile.branchId,
        batchId: studentRow.profile.batchId,
        currentCgpa: cgpa,
        activeBacklogs: backlogs,
        academicStatus: studentRow.profile.academicStatus,
        participationStatus: studentRow.profile.participationStatus,
        placementStatus: studentRow.profile.placementStatus,
        hasPrimaryResume: Boolean(studentRow.profile.primaryResumeFileId),
      },
      ruleRow
        ? {
            minCgpa: Number(ruleRow.minCgpa),
            maxActiveBacklogs: ruleRow.maxActiveBacklogs,
            allowedBranchIds: ruleRow.allowedBranchIds ?? null,
            allowedBatchIds: ruleRow.allowedBatchIds ?? null,
            placedStudentPolicy: ruleRow.placedStudentPolicy,
            requireResume: ruleRow.requireResume,
          }
        : null,
      overrideRow
        ? {
            overrideType: overrideRow.overrideType as "force_eligible" | "force_ineligible",
            reason: overrideRow.reason,
          }
        : null
    );

    if (!evalRes.isEligible) {
      return { error: "ineligible" as const, reasons: evalRes.unmetReasons };
    }

    const schemaFields = drive.formSchema ?? [];
    const sanitizedAnswers: Record<string, string | number | boolean> = {};
    const missingRequired: string[] = [];

    for (const field of schemaFields) {
      const val = bodyInput.custom_answers[field.key];
      const hasMultiOptions = field.type === "checkbox" && (field.options?.length ?? 0) > 1;
      const isEmpty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (field.type === "checkbox" &&
          field.required &&
          (hasMultiOptions
            ? !(typeof val === "string" && val.trim().length > 0)
            : val !== true && !(typeof val === "string" && val.trim().length > 0)));
      if (field.required && isEmpty) {
        missingRequired.push(field.label);
      } else if (val !== undefined && val !== null) {
        sanitizedAnswers[field.key] = typeof val === "string" ? val.trim() : val;
      }
    }

    if (missingRequired.length > 0) {
      return { error: "missing_answers" as const, fields: missingRequired };
    }

    if (bodyInput.phone?.trim()) {
      await tx
        .update(users)
        .set({ phone: bodyInput.phone.trim(), updatedAt: new Date() })
        .where(eq(users.id, actor.userId));
    }

    const [firstStage] = await tx
      .select()
      .from(driveStages)
      .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
      .orderBy(asc(driveStages.sequenceOrder))
      .limit(1);

    const [createdApp] = await tx
      .insert(applications)
      .values({
        tenantId: actor.tenantId!,
        driveId,
        studentId: studentRow.profile.id,
        resumeFileId: studentRow.profile.primaryResumeFileId,
        status: "submitted",
        currentStageId: firstStage?.id ?? null,
        customAnswers: sanitizedAnswers,
        externalConfirmedAt: bodyInput.external_confirmed ? new Date() : null,
        externalConfirmationRef: bodyInput.external_confirmation_ref?.trim() || null,
        eligibilitySnapshot: {
          current_cgpa: cgpa,
          active_backlogs: backlogs,
          branch_id: studentRow.profile.branchId,
          batch_id: studentRow.profile.batchId,
          overridden: evalRes.overridden,
          override_reason: evalRes.overrideReason,
          evaluated_at: new Date().toISOString(),
        },
      })
      .returning();

    if (firstStage) {
      await tx.insert(applicationStageHistory).values({
        tenantId: actor.tenantId!,
        applicationId: createdApp!.id,
        driveStageId: firstStage.id,
        outcome: "pending",
        remarks: "Initial registration submitted",
        updatedByUserId: actor.userId,
        updatedByRole: actor.role,
      });
    }

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "application.submitted",
      resourceType: "application",
      resourceId: createdApp!.id,
      newState: { driveId, studentId: studentRow.profile.id },
      requestId: c.get("requestId"),
    });

    return { error: null, application: createdApp! };
  });

  if (result.error === "drive_not_found" || result.error === "student_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive or student profile not found.");
  }
  if (result.error === "registration_closed" || result.error === "deadline_passed") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Drive registration is currently closed.");
  }
  if (result.error === "duplicate") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "You have already applied to this drive.");
  }
  if (result.error === "ineligible") {
    return jsonError(c, 422, API_ERROR_CODES.ELIGIBILITY_FAILED, "You do not meet drive eligibility.", {
      unmet_reasons: result.reasons,
    });
  }
  if (result.error === "missing_answers") {
    return jsonError(
      c,
      422,
      API_ERROR_CODES.VALIDATION_ERROR,
      `Please complete required form question(s): ${result.fields.join(", ")}`
    );
  }

  scheduleBackgroundDriveSheetRefresh(c, driveId);
  return c.json({ data: result.application }, 201);
});

applicationsRouter.post("/:id/confirm-external", requirePermission("applications:create_own"), async (c) => {
  const applicationId = c.req.param("id");
  const raw = await c.req.json().catch(() => ({}));
  const parsed = ConfirmExternalFormSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid confirmation payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .select({
        app: applications,
        studentUserId: studentProfiles.userId,
      })
      .from(applications)
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .limit(1);

    if (!row) return { error: "not_found" as const };
    if (row.studentUserId !== actor.userId) return { error: "forbidden" as const };

    const [updated] = await tx
      .update(applications)
      .set({
        externalConfirmedAt: new Date(),
        externalConfirmationRef: parsed.data.confirmation_ref?.trim() || row.app.externalConfirmationRef || null,
      })
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "application.external_form_confirmed",
      resourceType: "application",
      resourceId: applicationId,
      newState: {
        externalConfirmedAt: updated!.externalConfirmedAt,
        hasRef: Boolean(updated!.externalConfirmationRef),
      },
      requestId: c.get("requestId"),
    });

    return { error: null, application: updated! };
  });

  if (result.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Application not found.");
  if (result.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not your application.");

  scheduleBackgroundDriveSheetRefresh(c, result.application.driveId);
  return c.json({ data: result.application });
});

applicationsRouter.post("/:id/withdraw", requirePermission("applications:create_own"), async (c) => {
  const applicationId = c.req.param("id");
  const actor = c.get("actor")!;
  const db = c.get("db");

  const result = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [row] = await tx
      .select({
        app: applications,
        drive: drives,
        studentUserId: studentProfiles.userId,
      })
      .from(applications)
      .innerJoin(drives, eq(applications.driveId, drives.id))
      .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .limit(1);

    if (!row) return { error: "not_found" as const };
    if (row.studentUserId !== actor.userId) return { error: "forbidden" as const };
    if (row.drive.status !== "registration_open" || !row.drive.allowWithdrawal) {
      return { error: "cannot_withdraw" as const };
    }

    const [updated] = await tx
      .update(applications)
      .set({ status: "withdrawn", withdrawnAt: new Date() })
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "application.withdrawn",
      resourceType: "application",
      resourceId: applicationId,
      requestId: c.get("requestId"),
    });

    return { error: null, application: updated! };
  });

  if (result.error === "not_found") return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Application not found.");
  if (result.error === "forbidden") return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not your application.");
  if (result.error === "cannot_withdraw") {
    return jsonError(c, 409, API_ERROR_CODES.CONFLICT, "Withdrawal is closed for this drive.");
  }

  scheduleBackgroundDriveSheetRefresh(c, result.application.driveId);
  return c.json({ data: result.application });
});

applicationsRouter.get("/drives/:driveId", async (c) => {
  const driveId = c.req.param("driveId");
  const actor = c.get("actor")!;
  const db = c.get("db");

  if (actor.role === "student") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Students cannot view peer applications.");
  }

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

    const isStaffViewer = actor.role === "tpo" || actor.role === "coordinator";
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [
      [driveRow],
      stages,
      rows,
      formReceipts,
      staffExtra,
    ] = await Promise.all([
      tx
        .select({
          id: drives.id,
          title: drives.title,
          formSchema: drives.formSchema,
          externalFormUrl: drives.externalFormUrl,
          requiresExternalConfirmation: drives.requiresExternalConfirmation,
        })
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.id, driveId)))
        .limit(1),
      tx
        .select()
        .from(driveStages)
        .where(and(eq(driveStages.tenantId, actor.tenantId!), eq(driveStages.driveId, driveId)))
        .orderBy(asc(driveStages.sequenceOrder)),
      tx
        .select({
          applicationId: applications.id,
          status: applications.status,
          currentStageId: applications.currentStageId,
          resumeFileId: applications.resumeFileId,
          appliedAt: applications.appliedAt,
          eligibilitySnapshot: applications.eligibilitySnapshot,
          customAnswers: applications.customAnswers,
          externalConfirmedAt: applications.externalConfirmedAt,
          externalConfirmationRef: applications.externalConfirmationRef,
          studentId: studentProfiles.id,
          rollNumber: studentProfiles.rollNumber,
          departmentId: studentProfiles.departmentId,
          departmentCode: departments.code,
          departmentName: departments.name,
          branchId: studentProfiles.branchId,
          branchCode: branches.code,
          batchId: studentProfiles.batchId,
          batchLabel: batches.label,
          classSection: studentProfiles.classSection,
          fullName: users.fullName,
          email: users.email,
          phone: users.phone,
          studentCustomAttributes: studentProfiles.customAttributes,
          currentCgpa: studentAcademicRecords.currentCgpa,
          activeBacklogs: studentAcademicRecords.activeBacklogs,
        })
        .from(applications)
        .innerJoin(studentProfiles, eq(applications.studentId, studentProfiles.id))
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
        .leftJoin(branches, eq(studentProfiles.branchId, branches.id))
        .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.driveId, driveId)))
        .orderBy(desc(applications.appliedAt)),
      tx
        .select({ applicationId: googleFormResponseReceipts.applicationId })
        .from(googleFormResponseReceipts)
        .innerJoin(driveGoogleFormLinks, eq(googleFormResponseReceipts.formLinkId, driveGoogleFormLinks.id))
        .where(and(eq(googleFormResponseReceipts.tenantId, actor.tenantId!), eq(driveGoogleFormLinks.driveId, driveId))),
      isStaffViewer
        ? Promise.all([
            tx
              .select({ reminderPolicy: tenantSettings.reminderPolicy })
              .from(tenantSettings)
              .where(eq(tenantSettings.tenantId, actor.tenantId!))
              .limit(1),
            tx
              .select({
                studentId: driveNudges.studentId,
                recipientUserId: driveNudges.recipientUserId,
                driveId: driveNudges.driveId,
                createdAt: driveNudges.createdAt,
              })
              .from(driveNudges)
              .where(and(eq(driveNudges.tenantId, actor.tenantId!), gte(driveNudges.createdAt, since24h)))
              .orderBy(desc(driveNudges.createdAt)),
            evaluateDriveCohort(tx, actor.tenantId!, driveId),
          ])
        : Promise.resolve(null),
    ]);

    const stageMap = new Map(stages.map((s) => [s.id, s]));
    const formImportedAppIds = new Set(
      formReceipts.map((fr) => fr.applicationId).filter((id): id is string => Boolean(id))
    );

    const scopes = c.get("coordinatorScopes") ?? [];
    const scoped =
      actor.role === "coordinator" ? rows.filter((r) => isStudentInCoordinatorScopes(r, scopes)) : rows;

    const applicants = scoped.map((r) => {
      const customAttrs =
        r.studentCustomAttributes && typeof r.studentCustomAttributes === "object"
          ? (r.studentCustomAttributes as Record<string, unknown>)
          : {};
      return {
        ...r,
        photoFileId: typeof customAttrs.photo_file_id === "string" ? customAttrs.photo_file_id : null,
        submission_source: formImportedAppIds.has(r.applicationId) ? ("google_form" as const) : ("app" as const),
        current_stage_name: r.currentStageId ? stageMap.get(r.currentStageId)?.stageName ?? null : null,
      };
    });

    // Staff (TPO & scoped Coordinators) can also see eligible-but-not-registered and ineligible cohort breakdowns.
    // External recruiters MUST NEVER see unapplied students.
    let notRegistered: Array<{
      studentId: string;
      rollNumber: string;
      fullName: string;
      email: string;
      branchCode: string;
      batchLabel: string;
      currentCgpa: number;
      activeBacklogs: number;
      placementStatus: string;
      hasPrimaryResume: boolean;
      last_nudged_at: string | null;
      nudges_last_24h: number;
    }> = [];
    let nudgeDailyCap = 3;
    let ineligibleStudents: Array<{
      studentId: string;
      rollNumber: string;
      fullName: string;
      email: string;
      branchCode: string;
      batchLabel: string;
      currentCgpa: number;
      activeBacklogs: number;
      placementStatus: string;
      unmetReasons: string[];
    }> = [];

    if (staffExtra) {
      const [[settingsRow], driveNudgeRows, evaluated] = staffExtra;
      const remPolicy = (settingsRow?.reminderPolicy ?? {}) as { max_daily_nudges_per_user?: unknown };
      nudgeDailyCap = Math.min(10, Math.max(1, Number(remPolicy.max_daily_nudges_per_user ?? 3) || 3));

      const count24hByUser = new Map<string, number>();
      const lastNudgedForDriveByStudent = new Map<string, string>();
      for (const n of driveNudgeRows) {
        count24hByUser.set(n.recipientUserId, (count24hByUser.get(n.recipientUserId) ?? 0) + 1);
        if (n.driveId === driveId && !lastNudgedForDriveByStudent.has(n.studentId)) {
          lastNudgedForDriveByStudent.set(n.studentId, n.createdAt.toISOString());
        }
      }

      const cohort =
        actor.role === "coordinator" ? evaluated.filter((s) => isStudentInCoordinatorScopes(s, scopes)) : evaluated;
      const appliedIds = new Set(rows.filter((a) => a.status !== "withdrawn").map((a) => a.studentId));

      notRegistered = cohort
        .filter((s) => s.evaluation.isEligible && !appliedIds.has(s.studentId))
        .map((s) => ({
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          email: s.email,
          branchCode: s.branchCode,
          batchLabel: s.batchLabel,
          currentCgpa: s.currentCgpa,
          activeBacklogs: s.activeBacklogs,
          placementStatus: s.placementStatus,
          hasPrimaryResume: s.hasPrimaryResume,
          last_nudged_at: lastNudgedForDriveByStudent.get(s.studentId) ?? null,
          nudges_last_24h: count24hByUser.get(s.userId) ?? 0,
        }));

      ineligibleStudents = cohort
        .filter((s) => !s.evaluation.isEligible && !appliedIds.has(s.studentId))
        .map((s) => ({
          studentId: s.studentId,
          rollNumber: s.rollNumber,
          fullName: s.fullName,
          email: s.email,
          branchCode: s.branchCode,
          batchLabel: s.batchLabel,
          currentCgpa: s.currentCgpa,
          activeBacklogs: s.activeBacklogs,
          placementStatus: s.placementStatus,
          unmetReasons: s.evaluation.unmetReasons,
        }));
    }

    return {
      error: null,
      drive: driveRow ?? null,
      stages,
      applicants,
      not_registered: notRegistered,
      ineligible_students: ineligibleStudents,
      nudge_daily_cap: nudgeDailyCap,
    };
  });

  if (result.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "You are not assigned to this drive.");
  }

  return c.json({
    data: {
      drive: result.drive,
      stages: result.stages,
      applicants: result.applicants,
      ...(actor.role === "recruiter"
        ? {}
        : {
            not_registered: result.not_registered,
            ineligible_students: result.ineligible_students,
            nudge_daily_cap: result.nudge_daily_cap,
          }),
    },
  });
});

applicationsRouter.post("/drives/:driveId/stages/advance", async (c) => {
  const driveId = c.req.param("driveId");
  const actor = c.get("actor")!;
  if (!hasPermission(actor, "applications:manage") && actor.role !== "recruiter") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not authorized to advance recruitment stages.");
  }

  const raw = await c.req.json().catch(() => null);
  const parsed = StageAdvanceSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid stage progression input.", parsed.error.flatten());
  }

  const db = c.get("db");
  const input = parsed.data;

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

      if (!assign || !assign.canUpdateStages) {
        return { error: "forbidden" as const };
      }
    }

    const [stage] = await tx
      .select()
      .from(driveStages)
      .where(
        and(
          eq(driveStages.tenantId, actor.tenantId!),
          eq(driveStages.driveId, driveId),
          eq(driveStages.id, input.target_stage_id)
        )
      )
      .limit(1);

    if (!stage) return { error: "stage_not_found" as const };

    const matchingApps = await tx
      .select({ id: applications.id })
      .from(applications)
      .where(
        and(
          eq(applications.tenantId, actor.tenantId!),
          eq(applications.driveId, driveId),
          inArray(applications.id, input.application_ids)
        )
      );

    if (matchingApps.length === 0) return { error: "apps_not_found" as const };
    const appIds = matchingApps.map((a) => a.id);

    // Append-only stage history preservation (never overwrite previous history)
    await tx.insert(applicationStageHistory).values(
      appIds.map((appId) => ({
        tenantId: actor.tenantId!,
        applicationId: appId,
        driveStageId: stage.id,
        outcome: input.outcome,
        remarks: input.remarks ?? null,
        updatedByUserId: actor.userId,
        updatedByRole: actor.role,
      }))
    );

    const nextAppStatus =
      input.outcome === "failed"
        ? "rejected"
        : stage.stageCategory === "selected" && input.outcome === "passed"
          ? actor.role === "recruiter"
            ? "provisional_selected"
            : "selected"
          : "in_process";

    await tx
      .update(applications)
      .set({
        currentStageId: stage.id,
        status: nextAppStatus,
      })
      .where(and(eq(applications.tenantId, actor.tenantId!), inArray(applications.id, appIds)));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "recruitment.stage_updated",
      resourceType: "drive",
      resourceId: driveId,
      newState: {
        stageName: stage.stageName,
        outcome: input.outcome,
        updatedCount: appIds.length,
        nextAppStatus,
      },
      requestId: c.get("requestId"),
    });

    return { error: null, updated_count: appIds.length, next_status: nextAppStatus };
  });

  if (result.error === "forbidden") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Not permitted to update stages for this drive.");
  }
  if (result.error === "stage_not_found" || result.error === "apps_not_found") {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Drive stage or applications not found.");
  }

  scheduleBackgroundDriveSheetRefresh(c, driveId);
  return c.json({ data: { updated_count: result.updated_count, status: result.next_status } });
});

applicationsRouter.patch("/:applicationId", requirePermission("drives:manage"), async (c) => {
  const applicationId = c.req.param("applicationId");
  const raw = await c.req.json().catch(() => null);
  const parsed = ApplicationUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(c, 422, API_ERROR_CODES.VALIDATION_ERROR, "Invalid application update payload.", parsed.error.flatten());
  }

  const actor = c.get("actor")!;
  const db = c.get("db");
  const input = parsed.data;

  const updated = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [existing] = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .limit(1);
    if (!existing) return null;

    const nextConfirmedAt =
      input.external_confirmed === undefined
        ? existing.externalConfirmedAt
        : input.external_confirmed
          ? existing.externalConfirmedAt ?? new Date()
          : null;

    const [row] = await tx
      .update(applications)
      .set({
        ...(input.custom_answers !== undefined ? { customAnswers: input.custom_answers } : {}),
        ...(input.external_confirmed !== undefined ? { externalConfirmedAt: nextConfirmedAt } : {}),
        ...(input.external_confirmation_ref !== undefined
          ? { externalConfirmationRef: input.external_confirmation_ref || null }
          : {}),
      })
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.id, applicationId)))
      .returning();

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "application.updated",
      resourceType: "application",
      resourceId: applicationId,
      prevState: {
        externalConfirmedAt: existing.externalConfirmedAt,
        externalConfirmationRef: existing.externalConfirmationRef,
      },
      newState: {
        externalConfirmedAt: row!.externalConfirmedAt,
        externalConfirmationRef: row!.externalConfirmationRef,
      },
      requestId: c.get("requestId"),
    });

    return row!;
  });

  if (!updated) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Application not found in this institution.");
  }

  scheduleBackgroundDriveSheetRefresh(c, updated.driveId);
  return c.json({ data: updated });
});
