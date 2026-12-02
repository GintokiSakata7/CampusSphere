import {
  academicYears,
  applications,
  auditLogs,
  batches,
  branches,
  companies,
  departments,
  driveEligibilityRules,
  drives,
  invitations,
  recruiterDriveAssignments,
  recruiters,
  studentAcademicRecords,
  studentProfiles,
  tenantMemberships,
  tenants,
  users,
  withTenantTx,
} from "@campusbridge/db";
import { API_ERROR_CODES } from "@campusbridge/shared";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { jsonError } from "../../lib/http.js";
import { requireAuth } from "../../middleware/auth.js";
import { isStudentInCoordinatorScopes, requirePermission } from "../../middleware/rbac.js";
import type { AppEnv } from "../../types.js";

export const dashboardsRouter = new Hono<AppEnv>();

dashboardsRouter.use("/*", requireAuth);

dashboardsRouter.get("/tpo", requirePermission("students:read_all"), async (c) => {
  const actor = c.get("actor")!;
  const db = c.get("db");

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, actor.tenantId!)).limit(1);
    const [studentCount] = await tx
      .select({ value: count() })
      .from(studentProfiles)
      .where(eq(studentProfiles.tenantId, actor.tenantId!));
    const [deptCount] = await tx
      .select({ value: count() })
      .from(departments)
      .where(eq(departments.tenantId, actor.tenantId!));
    const [branchCount] = await tx
      .select({ value: count() })
      .from(branches)
      .where(eq(branches.tenantId, actor.tenantId!));
    const [batchCount] = await tx
      .select({ value: count() })
      .from(batches)
      .where(eq(batches.tenantId, actor.tenantId!));
    const [staffCount] = await tx
      .select({ value: count() })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, actor.tenantId!),
          inArray(tenantMemberships.role, ["tpo", "coordinator"])
        )
      );
    const [pendingInvites] = await tx
      .select({ value: count() })
      .from(invitations)
      .where(and(eq(invitations.tenantId, actor.tenantId!), isNull(invitations.acceptedAt)));
    const [companyCount] = await tx
      .select({ value: count() })
      .from(companies)
      .where(eq(companies.tenantId, actor.tenantId!));
    const [driveCount] = await tx
      .select({ value: count() })
      .from(drives)
      .where(eq(drives.tenantId, actor.tenantId!));
    const [acadYearCount] = await tx
      .select({ value: count() })
      .from(academicYears)
      .where(eq(academicYears.tenantId, actor.tenantId!));

    const recentAudit = await tx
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
      .limit(8);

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
      },
      recent_audit: recentAudit,
    };
  });

  return c.json({ data });
});

dashboardsRouter.get("/coordinator", requirePermission("students:read_scoped"), async (c) => {
  const actor = c.get("actor")!;
  if (actor.role !== "coordinator") {
    return jsonError(c, 403, API_ERROR_CODES.FORBIDDEN, "Coordinator access required.");
  }
  const db = c.get("db");
  const scopes = c.get("coordinatorScopes") ?? [];

  const data = await withTenantTx(db, actor.tenantId!, async (tx) => {
    const rows = await tx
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
      .where(eq(studentProfiles.tenantId, actor.tenantId!));

    const scopedStudents = rows.filter((r) => isStudentInCoordinatorScopes(r, scopes));
    const missingResume = scopedStudents.filter((s) => !s.primaryResumeFileId).length;
    const placedCount = scopedStudents.filter((s) => s.placementStatus !== "unplaced").length;

    const openDrives = await tx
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
      .limit(10);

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
      })
      .from(studentProfiles)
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
      };
    }

    const activeDrives = await tx
      .select({
        drive: drives,
        companyName: companies.name,
        rules: driveEligibilityRules,
      })
      .from(drives)
      .innerJoin(companies, eq(drives.companyId, companies.id))
      .leftJoin(driveEligibilityRules, eq(drives.id, driveEligibilityRules.driveId))
      .where(and(eq(drives.tenantId, actor.tenantId!), inArray(drives.status, ["published", "registration_open"])))
      .orderBy(drives.registrationEndAt);

    const myApps = await tx
      .select()
      .from(applications)
      .where(and(eq(applications.tenantId, actor.tenantId!), eq(applications.studentId, profile.student.id)));

    const appByDrive = new Map(myApps.map((a) => [a.driveId, a]));
    const cgpa = Number(profile.academics?.currentCgpa ?? 0);
    const backlogs = profile.academics?.activeBacklogs ?? 0;

    const radar = activeDrives.map(({ drive, companyName, rules }) => {
      const unmet: string[] = [];
      if (rules) {
        if (cgpa < Number(rules.minCgpa)) {
          unmet.push(`CGPA ${cgpa.toFixed(2)} is below minimum ${Number(rules.minCgpa).toFixed(2)}`);
        }
        if (backlogs > rules.maxActiveBacklogs) {
          unmet.push(`Active backlogs (${backlogs}) exceed max allowed (${rules.maxActiveBacklogs})`);
        }
        if (rules.allowedBranchIds?.length && !rules.allowedBranchIds.includes(profile.student.branchId)) {
          unmet.push("Branch is outside eligible list");
        }
        if (rules.allowedBatchIds?.length && !rules.allowedBatchIds.includes(profile.student.batchId)) {
          unmet.push("Batch is outside eligible list");
        }
      }
      const existingApp = appByDrive.get(drive.id) ?? null;
      return {
        drive_id: drive.id,
        title: drive.title,
        company_name: companyName,
        job_type: drive.jobType,
        ctc_min: drive.ctcMin,
        ctc_max: drive.ctcMax,
        location: drive.location,
        work_mode: drive.workMode,
        registration_end_at: drive.registrationEndAt,
        is_eligible: unmet.length === 0,
        unmet_reasons: unmet,
        application_status: existingApp?.status ?? null,
      };
    });

    return {
      profile: {
        id: profile.student.id,
        roll_number: profile.student.rollNumber,
        department: profile.deptName,
        branch: profile.branchName,
        branch_code: profile.branchCode,
        batch: profile.batchLabel,
        graduation_year: profile.graduationYear,
        placement_status: profile.student.placementStatus,
        primary_resume_file_id: profile.student.primaryResumeFileId,
        current_cgpa: profile.academics?.currentCgpa ?? "0.00",
        active_backlogs: profile.academics?.activeBacklogs ?? 0,
      },
      radar,
      applications: myApps,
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

    return {
      company_name: rec.companyName,
      designation: rec.recruiter.designation,
      assigned_drives: assigned.map((a) => ({
        drive_id: a.drive.id,
        title: a.drive.title,
        status: a.drive.status,
        registration_end_at: a.drive.registrationEndAt,
        can_update_stages: a.assignment.canUpdateStages,
        can_schedule_interviews: a.assignment.canScheduleInterviews,
        can_export_applicants: a.assignment.canExportApplicants,
      })),
    };
  });

  return c.json({ data });
});
