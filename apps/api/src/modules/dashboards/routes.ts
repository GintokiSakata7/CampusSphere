import {
  academicYears,
  applicationStageHistory,
  applications,
  auditLogs,
  batches,
  branches,
  companies,
  departments,
  driveEligibilityRules,
  driveGoogleFormLinks,
  driveNudges,
  driveSchedules,
  driveStages,
  drives,
  eligibilityOverrides,
  invitations,
  offers,
  recruiterDriveAssignments,
  recruiters,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import { API_ERROR_CODES, evaluateStudentEligibility } from "@campusbridge/shared";
import { and, asc, count, desc, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";
import { recordTenantAudit } from "../audit/service.js";
import { buildInstitutionalSummaryPdf } from "../reports/pdf.js";

export const dashboardsRouter = new Hono<AppEnv>();

dashboardsRouter.use("/*", requireAuth);

dashboardsRouter.get("/tpo", requirePermission("students:read_all"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [
      [tenant],
      [studentCount],
      [deptCount],
      [branchCount],
      [batchCount],
      [staffCount],
      [pendingInvites],
      [companyCount],
      [driveCount],
      [acadYearCount],
      [offersAccepted],
      [offersTotal],
      [applicationsTotal],
      [openDrives],
      [placedStudents],
      recentAudit,
    ] = await Promise.all([
      tx.select().from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1),
      tx.select({ value: count() }).from(studentProfiles).where(eq(studentProfiles.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(departments).where(eq(departments.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(branches).where(eq(branches.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(batches).where(eq(batches.tenantId, actor.tenantId!)),
      tx
        .select({ value: count() })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, actor.tenantId!),
            inArray(tenantMemberships.role, ["tpo", "coordinator"])
          )
        ),
      tx
        .select({ value: count() })
        .from(invitations)
        .where(
          and(
            eq(invitations.tenantId, actor.tenantId!),
            inArray(invitations.role, ["tpo", "coordinator", "student", "recruiter"]),
            isNull(invitations.acceptedAt)
          )
        ),
      tx.select({ value: count() }).from(companies).where(eq(companies.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(drives).where(eq(drives.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(academicYears).where(eq(academicYears.tenantId, actor.tenantId!)),
      tx
        .select({ value: count() })
        .from(offers)
        .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.status, "accepted"))),
      tx.select({ value: count() }).from(offers).where(eq(offers.tenantId, actor.tenantId!)),
      tx.select({ value: count() }).from(applications).where(eq(applications.tenantId, actor.tenantId!)),
      tx
        .select({ value: count() })
        .from(drives)
        .where(and(eq(drives.tenantId, actor.tenantId!), eq(drives.status, "registration_open"))),
      tx
        .select({ value: count() })
        .from(studentProfiles)
        .where(and(eq(studentProfiles.tenantId, actor.tenantId!), ne(studentProfiles.placementStatus, "unplaced"))),
      tx
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          actorRole: auditLogs.actorRole,
          resourceType: auditLogs.resourceType,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, actor.tenantId!))
        .orderBy(desc(auditLogs.createdAt))
        .limit(8),
    ]);

    return {
      tenant,
      metrics: {
        students: studentCount?.value ?? 0,
        academic_years: acadYearCount?.value ?? 0,
        departments: deptCount?.value ?? 0,
        branches: branchCount?.value ?? 0,
        batches: batchCount?.value ?? 0,
        staff_members: staffCount?.value ?? 0,
        pending_invitations: pendingInvites?.value ?? 0,
        companies: companyCount?.value ?? 0,
        drives: driveCount?.value ?? 0,
        open_drives: openDrives?.value ?? 0,
        applications_total: applicationsTotal?.value ?? 0,
        offers_released: offersTotal?.value ?? 0,
        offers_accepted: offersAccepted?.value ?? 0,
        placed_students: placedStudents?.value ?? 0,
      },
      recent_audit: recentAudit,
    };
  });

  return c.json({ data });
});

dashboardsRouter.get("/tpo/report.pdf", requirePermission("reports:export_all"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");
  const nowIso = new Date().toISOString();

  const reportInput = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    if (!tenant) return null;

    const deptRows = await tx
      .select({ id: departments.id, code: departments.code, name: departments.name })
      .from(departments)
      .where(eq(departments.tenantId, actor.tenantId!))
      .orderBy(asc(departments.code));

    const stuRows = await tx
      .select({
        id: studentProfiles.id,
        departmentId: studentProfiles.departmentId,
        placementStatus: studentProfiles.placementStatus,
      })
      .from(studentProfiles)
      .where(eq(studentProfiles.tenantId, actor.tenantId!));

    const offerRows = await tx
      .select({
        id: offers.id,
        studentId: offers.studentId,
        driveId: offers.driveId,
        status: offers.status,
      })
      .from(offers)
      .where(eq(offers.tenantId, actor.tenantId!));

    const appRows = await tx
      .select({ id: applications.id, driveId: applications.driveId })
      .from(applications)
      .where(eq(applications.tenantId, actor.tenantId!));

    const driveRows = await tx
      .select({
        id: drives.id,
        title: drives.title,
        jobType: drives.jobType,
        status: drives.status,
        companyName: companies.name,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .where(eq(drives.tenantId, actor.tenantId!))
      .orderBy(desc(drives.createdAt))
      .limit(20);

    const [batchCount] = await tx.select({ value: count() }).from(batches).where(eq(batches.tenantId, actor.tenantId!));
    const [companyCount] = await tx.select({ value: count() }).from(companies).where(eq(companies.tenantId, actor.tenantId!));

    const stuDeptMap = new Map(stuRows.map((s) => [s.id, s.departmentId]));

    await recordTenantAudit(tx, {
      tenantId: actor.tenantId!,
      actor,
      action: "reports.institutional_pdf_exported",
      resourceType: "tenant",
      resourceId: actor.tenantId!,
      requestId: c.get("requestId"),
    });

    return {
      institutionName: tenant.name,
      aisheCode: tenant.aisheCode,
      officialDomain: tenant.officialDomain,
      generatedAtIso: nowIso,
      metrics: {
        students: stuRows.length,
        placedStudents: stuRows.filter((s) => s.placementStatus !== "unplaced").length,
        departments: deptRows.length,
        batches: batchCount?.value ?? 0,
        companies: companyCount?.value ?? 0,
        drives: driveRows.length,
        openDrives: driveRows.filter((d) => d.status === "registration_open").length,
        applicationsTotal: appRows.length,
        offersReleased: offerRows.length,
        offersAccepted: offerRows.filter((o) => o.status === "accepted").length,
      },
      departmentBreakdown: deptRows.map((d) => ({
        code: d.code,
        name: d.name,
        students: stuRows.filter((s) => s.departmentId === d.id).length,
        placed: stuRows.filter((s) => s.departmentId === d.id && s.placementStatus !== "unplaced").length,
        offers: offerRows.filter((o) => stuDeptMap.get(o.studentId) === d.id).length,
      })),
      recentDrives: driveRows.map((d) => ({
        companyName: d.companyName,
        title: d.title,
        jobType: d.jobType,
        status: d.status,
        applicants: appRows.filter((a) => a.driveId === d.id).length,
        offers: offerRows.filter((o) => o.driveId === d.id).length,
      })),
    };
  });

  if (!reportInput) {
    return jsonError(c, 404, API_ERROR_CODES.NOT_FOUND, "Institution not found.");
  }

  const pdfBytes = await buildInstitutionalSummaryPdf(reportInput);
  return new Response(new Uint8Array(pdfBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="campussphere-placement-summary.pdf"',
      "Cache-Control": "no-store",
    },
  });
});

dashboardsRouter.get("/coordinator", requirePermission("students:read_scoped"), async (c) => {
  const actor = c.get("actor")!;
  if (actor.role !== "coordinator") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Coordinator access required.");
  }
  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [rows, openDrives] = await Promise.all([
      tx
        .select({
          id: studentProfiles.id,
          rollNumber: studentProfiles.rollNumber,
          departmentId: studentProfiles.departmentId,
          branchId: studentProfiles.branchId,
          batchId: studentProfiles.batchId,
          classSection: studentProfiles.classSection,
          placementStatus: studentProfiles.placementStatus,
          profileCompletenessPct: studentProfiles.profileCompletenessPct,
          primaryResumeFileId: studentProfiles.primaryResumeFileId,
          fullName: users.fullName,
          email: users.email,
          currentCgpa: studentAcademicRecords.currentCgpa,
          activeBacklogs: studentAcademicRecords.activeBacklogs,
        })
        .from(studentProfiles)
        .innerJoin(users, eq(studentProfiles.userId, users.id))
        .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
        .where(eq(studentProfiles.tenantId, actor.tenantId!)),
      tx
        .select({
          id: drives.id,
          title: drives.title,
          status: drives.status,
          registrationEndAt: drives.registrationEndAt,
          companyName: companies.name,
        })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(and(eq(drives.tenantId, actor.tenantId!), inArray(drives.status, ["published", "registration_open"])))
        .orderBy(drives.registrationEndAt)
        .limit(10),
    ]);

    const scopedStudents = rows.filter((r) => isStudentInCoordinatorScopes(r, scopes));
    const missingResume = scopedStudents.filter((s) => !s.primaryResumeFileId).length;
    const placedCount = scopedStudents.filter((s) => s.placementStatus !== "unplaced").length;

    return {
      scopes,
      metrics: {
        assigned_students: scopedStudents.length,
        placed_students: placedCount,
        missing_resumes: missingResume,
        active_drives: openDrives.length,
      },
      students: scopedStudents.slice(0, 50),
      open_drives: openDrives,
    };
  });

  return c.json({ data });
});

dashboardsRouter.get("/student", requirePermission("students:passport_own"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [profile] = await tx
      .select({
        student: studentProfiles,
        academics: studentAcademicRecords,
        branchName: branches.name,
        branchCode: branches.code,
        deptName: departments.name,
        batchLabel: batches.label,
        graduationYear: batches.graduationYear,
        phone: users.phone,
        fullName: users.fullName,
        email: users.email,
      })
      .from(studentProfiles)
      .innerJoin(users, eq(studentProfiles.userId, users.id))
      .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
      .leftJoin(branches, eq(studentProfiles.branchId, branches.id))
      .leftJoin(departments, eq(studentProfiles.departmentId, departments.id))
      .leftJoin(batches, eq(studentProfiles.batchId, batches.id))
      .where(and(eq(studentProfiles.tenantId, actor.tenantId!), eq(studentProfiles.userId, actor.userId)))
      .limit(1);

    if (!profile) {
      return {
        profile: null,
        radar: [],
        applications: [],
        offers: [],
      };
    }

    const since7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [
      activeDrives,
      myOverrides,
      myApps,
      stages,
      myOffers,
      formLinks,
      tenantDepartments,
      tenantBatches,
      recentNudges,
    ] = await Promise.all([
      tx
        .select({
          drive: drives,
          companyName: companies.name,
          companySector: companies.sector,
          companyTier: companies.tier,
          companyWebsite: companies.website,
          rules: driveEligibilityRules,
        })
        .from(drives)
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
        .where(
          and(
            eq(drives.tenantId, actor.tenantId!),
            inArray(drives.status, ["published", "registration_open", "in_progress", "completed"])
          )
        )
        .orderBy(desc(drives.createdAt)),
      tx
        .select()
        .from(eligibilityOverrides)
        .where(and(eq(eligibilityOverrides.tenantId, actor.tenantId!), eq(eligibilityOverrides.studentId, profile.student.id))),
      tx
        .select()
        .from(applications)
        .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.studentId, profile.student.id))),
      tx
        .select()
        .from(driveStages)
        .where(eq(driveStages.tenantId, actor.tenantId!))
        .orderBy(asc(driveStages.sequenceOrder)),
      tx
        .select({
          offer: offers,
          companyName: companies.name,
          driveTitle: drives.title,
        })
        .from(offers)
        .innerJoin(companies, eq(offers.companyId, companies.id))
        .innerJoin(drives, eq(offers.driveId, drives.id))
        .where(and(eq(offers.tenantId, actor.tenantId!), eq(offers.studentId, profile.student.id)))
        .orderBy(desc(offers.createdAt)),
      tx
        .select({
          driveId: driveGoogleFormLinks.driveId,
          responderUri: driveGoogleFormLinks.responderUri,
        })
        .from(driveGoogleFormLinks)
        .where(and(eq(driveGoogleFormLinks.tenantId, actor.tenantId!), eq(driveGoogleFormLinks.syncStatus, "active")))
        .orderBy(desc(driveGoogleFormLinks.updatedAt)),
      tx
        .select({ id: departments.id, code: departments.code, name: departments.name })
        .from(departments)
        .where(eq(departments.tenantId, actor.tenantId!))
        .orderBy(asc(departments.code)),
      tx
        .select({ id: batches.id, label: batches.label, graduationYear: batches.graduationYear })
        .from(batches)
        .where(eq(batches.tenantId, actor.tenantId!))
        .orderBy(desc(batches.graduationYear)),
      tx
        .select({
          id: driveNudges.id,
          driveId: driveNudges.driveId,
          nudgeKind: driveNudges.nudgeKind,
          customMessage: driveNudges.customMessage,
          createdAt: driveNudges.createdAt,
          driveTitle: drives.title,
          companyName: companies.name,
          registrationEndAt: drives.registrationEndAt,
        })
        .from(driveNudges)
        .innerJoin(drives, eq(driveNudges.driveId, drives.id))
        .innerJoin(companies, eq(drives.companyId, companies.id))
        .where(
          and(
            eq(driveNudges.tenantId, actor.tenantId!),
            eq(driveNudges.studentId, profile.student.id),
            eq(drives.status, "registration_open"),
            gte(driveNudges.createdAt, since7d)
          )
        )
        .orderBy(desc(driveNudges.createdAt))
        .limit(15),
    ]);

    const overrideMap = new Map(myOverrides.map((o) => [o.driveId, o]));
    const appByDrive = new Map(myApps.map((a) => [a.driveId, a]));

    const [stageHistoryRows, mySchedules] =
      myApps.length > 0
        ? await Promise.all([
            tx
              .select({
                id: applicationStageHistory.id,
                applicationId: applicationStageHistory.applicationId,
                stageName: driveStages.stageName,
                outcome: applicationStageHistory.outcome,
                remarks: applicationStageHistory.remarks,
                createdAt: applicationStageHistory.createdAt,
              })
              .from(applicationStageHistory)
              .innerJoin(driveStages, eq(applicationStageHistory.driveStageId, driveStages.id))
              .where(
                and(
                  eq(applicationStageHistory.tenantId, actor.tenantId!),
                  inArray(
                    applicationStageHistory.applicationId,
                    myApps.map((a) => a.id)
                  )
                )
              )
              .orderBy(desc(applicationStageHistory.createdAt)),
            tx
              .select({
                schedule: driveSchedules,
                driveTitle: drives.title,
                companyName: companies.name,
              })
              .from(driveSchedules)
              .innerJoin(drives, eq(driveSchedules.driveId, drives.id))
              .innerJoin(companies, eq(drives.companyId, companies.id))
              .where(
                and(
                  eq(driveSchedules.tenantId, actor.tenantId!),
                  inArray(
                    driveSchedules.applicationId,
                    myApps.map((a) => a.id)
                  )
                )
              )
              .orderBy(asc(driveSchedules.scheduledStart)),
          ])
        : [[], []];

    const stageMap = new Map(stages.map((s) => [s.id, s]));
    const stagesByDrive = new Map<string, Array<{ id: string; stage_name: string; sequence_order: number }>>();
    for (const s of stages) {
      const list = stagesByDrive.get(s.driveId) ?? [];
      list.push({ id: s.id, stage_name: s.stageName, sequence_order: s.sequenceOrder });
      stagesByDrive.set(s.driveId, list);
    }

    const formUrlMap = new Map<string, string>();
    for (const fl of formLinks) {
      if (fl.responderUri && !formUrlMap.has(fl.driveId)) {
        formUrlMap.set(fl.driveId, fl.responderUri);
      }
    }

    const cgpa = Number(profile.academics?.currentCgpa ?? 0);
    const backlogs = profile.academics?.activeBacklogs ?? 0;

    const radar = activeDrives.map(({ drive, companyName, companySector, companyTier, companyWebsite, rules }) => {
      const ov = overrideMap.get(drive.id);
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
        rules
          ? {
              minCgpa: Number(rules.minCgpa),
              maxActiveBacklogs: rules.maxActiveBacklogs,
              allowedBranchIds: rules.allowedBranchIds ?? null,
              allowedBatchIds: rules.allowedBatchIds ?? null,
              placedStudentPolicy: rules.placedStudentPolicy,
              requireResume: rules.requireResume,
            }
          : null,
        ov
          ? {
              overrideType: ov.overrideType as "force_eligible" | "force_ineligible",
              reason: ov.reason,
            }
          : null
      );

      const existingApp = appByDrive.get(drive.id) ?? null;
      return {
        drive_id: drive.id,
        title: drive.title,
        company_name: companyName,
        company_sector: companySector,
        company_tier: companyTier,
        company_website: companyWebsite,
        job_type: drive.jobType,
        ctc_min: drive.ctcMin,
        ctc_max: drive.ctcMax,
        location: drive.location,
        work_mode: drive.workMode,
        vacancy_count: drive.vacancyCount ?? null,
        jd_markdown: drive.jdMarkdown,
        required_skills: drive.requiredSkills,
        compensation_details: drive.compensationDetails,
        stipend_monthly: drive.stipendMonthly,
        drive_date: drive.driveDate,
        drive_status: drive.status,
        allow_withdrawal: drive.allowWithdrawal,
        registration_start_at: drive.registrationStartAt,
        registration_end_at: drive.registrationEndAt,
        eligibility_criteria: rules
          ? {
              min_cgpa: rules.minCgpa,
              max_active_backlogs: rules.maxActiveBacklogs,
              require_resume: rules.requireResume,
              placed_student_policy: rules.placedStudentPolicy,
            }
          : null,
        stages: stagesByDrive.get(drive.id) ?? [],
        form_schema: drive.formSchema ?? [],
        external_form_url: drive.externalFormUrl,
        google_form_url: formUrlMap.get(drive.id) ?? null,
        requires_external_confirmation: drive.requiresExternalConfirmation,
        is_eligible: evalRes.isEligible,
        unmet_reasons: evalRes.unmetReasons,
        overridden: evalRes.overridden,
        application_id: existingApp?.id ?? null,
        application_status: existingApp?.status ?? null,
        custom_answers: existingApp?.customAnswers ?? {},
        external_confirmed_at: existingApp?.externalConfirmedAt ?? null,
        external_confirmation_ref: existingApp?.externalConfirmationRef ?? null,
        current_stage_name: existingApp?.currentStageId ? stageMap.get(existingApp.currentStageId)?.stageName ?? null : null,
      };
    });

    const profileAttrs =
      profile.student.customAttributes && typeof profile.student.customAttributes === "object"
        ? (profile.student.customAttributes as Record<string, unknown>)
        : {};
    const photoFileId = typeof profileAttrs.photo_file_id === "string" ? profileAttrs.photo_file_id : null;
    const completenessCheckpoints = [
      Boolean(profile.student.rollNumber && !profile.student.rollNumber.startsWith("STU-")),
      Boolean(profile.phone),
      Boolean(profile.student.classSection),
      Boolean(profile.academics?.tenthPct),
      Boolean(profile.academics?.twelfthPct || profile.academics?.diplomaPct),
      Boolean(profile.student.linkedinUrl || profile.student.githubUrl || profile.student.portfolioUrl),
      Boolean(profile.student.primaryResumeFileId),
      Boolean(photoFileId),
    ];
    const computedCompletenessPct = Math.round(
      (completenessCheckpoints.filter(Boolean).length / completenessCheckpoints.length) * 100
    );

    const appliedDriveIds = new Set(myApps.filter((a) => a.status !== "withdrawn").map((a) => a.driveId));
    const pendingNudges: Array<{
      id: string;
      drive_id: string;
      drive_title: string;
      company_name: string;
      nudge_kind: string;
      custom_message: string | null;
      registration_end_at: Date | null;
      created_at: Date;
    }> = [];
    const seenNudgeDrives = new Set<string>();
    for (const n of recentNudges) {
      if (appliedDriveIds.has(n.driveId) || seenNudgeDrives.has(n.driveId)) continue;
      seenNudgeDrives.add(n.driveId);
      pendingNudges.push({
        id: n.id,
        drive_id: n.driveId,
        drive_title: n.driveTitle,
        company_name: n.companyName,
        nudge_kind: n.nudgeKind,
        custom_message: n.customMessage,
        registration_end_at: n.registrationEndAt,
        created_at: n.createdAt,
      });
    }

    return {
      profile: {
        id: profile.student.id,
        roll_number: profile.student.rollNumber,
        full_name: profile.fullName,
        email: profile.email,
        phone: profile.phone ?? null,
        department_id: profile.student.departmentId,
        batch_id: profile.student.batchId,
        class_section: profile.student.classSection ?? null,
        department: profile.deptName,
        branch: profile.branchName,
        branch_code: profile.branchCode,
        batch: profile.batchLabel,
        graduation_year: profile.graduationYear,
        placement_status: profile.student.placementStatus,
        primary_resume_file_id: profile.student.primaryResumeFileId,
        photo_file_id: photoFileId,
        current_cgpa: profile.academics?.currentCgpa ?? "0.00",
        active_backlogs: profile.academics?.activeBacklogs ?? 0,
        total_backlogs: profile.academics?.totalBacklogs ?? 0,
        academic_status: profile.student.academicStatus,
        participation_status: profile.student.participationStatus,
        tenth_pct: profile.academics?.tenthPct ?? null,
        twelfth_pct: profile.academics?.twelfthPct ?? null,
        diploma_pct: profile.academics?.diplomaPct ?? null,
        linkedin_url: profile.student.linkedinUrl ?? null,
        github_url: profile.student.githubUrl ?? null,
        portfolio_url: profile.student.portfolioUrl ?? null,
        profile_completeness_pct: computedCompletenessPct,
      },
      org_options: {
        departments: tenantDepartments,
        batches: tenantBatches,
      },
      radar,
      applications: myApps,
      pending_nudges: pendingNudges,
      stage_history: stageHistoryRows,
      schedules: mySchedules,
      offers: myOffers,
    };
  });

  return c.json({ data });
});

dashboardsRouter.get("/recruiter", requirePermission("drives:read_assigned"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [rec] = await tx
      .select({
        recruiter: recruiters,
        companyName: companies.name,
      })
      .from(recruiters)
      .innerJoin(companies, eq(recruiters.companyId, companies.id))
      .where(and(eq(recruiters.tenantId, actor.tenantId!), eq(recruiters.membershipId, actor.membershipId!)))
      .limit(1);

    if (!rec) {
      return { company_name: null, assigned_drives: [] };
    }

    const assigned = await tx
      .select({
        assignment: recruiterDriveAssignments,
        drive: drives,
      })
      .from(recruiterDriveAssignments)
      .innerJoin(drives, eq(recruiterDriveAssignments.driveId, drives.id))
      .where(
        and(
          eq(recruiterDriveAssignments.tenantId, actor.tenantId!),
          eq(recruiterDriveAssignments.recruiterId, rec.recruiter.id)
        )
      );

    const appCounts = await tx
      .select({ driveId: applications.driveId, value: count() })
      .from(applications)
      .where(eq(applications.tenantId, actor.tenantId!))
      .groupBy(applications.driveId);
    const countMap = new Map(appCounts.map((a) => [a.driveId, a.value]));

    return {
      company_name: rec.companyName,
      designation: rec.recruiter.designation,
      assigned_drives: assigned.map((a) => ({
        drive_id: a.drive.id,
        title: a.drive.title,
        status: a.drive.status,
        results_submitted_at: a.drive.resultsSubmittedAt,
        results_confirmed_at: a.drive.resultsConfirmedAt,
        registration_end_at: a.drive.registrationEndAt,
        applicants_count: countMap.get(a.drive.id) ?? 0,
        can_update_stages: a.assignment.canUpdateStages,
        can_schedule_interviews: a.assignment.canScheduleInterviews,
        can_export_applicants: a.assignment.canExportApplicants,
      })),
    };
  });

  return c.json({ data });
});
