import {
  batches,
  departments,
  driveEligibilityRules,
  driveStudentEligibility,
  eligibilityOverrides,
  studentAcademicRecords,
  studentProfiles,
  users,
  type CampusBridgeDatabase,
} from "@campusbridge/db";
import {
  evaluateStudentEligibility,
  type EligibilityEvaluation,
  type EligibilityRuleInput,
} from "@campusbridge/shared";
import { and, eq } from "drizzle-orm";

export interface EvaluatedStudentRow {
  studentId: string;
  userId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  departmentId: string;
  branchId: string;
  batchId: string;
  classSection: string | null;
  branchCode: string;
  batchLabel: string;
  placementStatus: string;
  hasPrimaryResume: boolean;
  currentCgpa: number;
  activeBacklogs: number;
  evaluation: EligibilityEvaluation;
  overrideId: string | null;
}

export async function evaluateDriveCohort(
  tx: CampusBridgeDatabase,
  tenantId: string,
  driveId: string
): Promise<EvaluatedStudentRow[]> {
  const [ruleRow] = await tx
    .select()
    .from(driveEligibilityRules)
    .where(and(eq(driveEligibilityRules.tenantId, tenantId), eq(driveEligibilityRules.driveId, driveId)))
    .limit(1);

  const rules: EligibilityRuleInput | null = ruleRow
    ? {
        minCgpa: Number(ruleRow.minCgpa),
        maxActiveBacklogs: ruleRow.maxActiveBacklogs,
        allowedBranchIds: ruleRow.allowedBranchIds ?? null,
        allowedBatchIds: ruleRow.allowedBatchIds ?? null,
        placedStudentPolicy: ruleRow.placedStudentPolicy,
        requireResume: ruleRow.requireResume,
      }
    : null;

  const overrides = await tx
    .select()
    .from(eligibilityOverrides)
    .where(and(eq(eligibilityOverrides.tenantId, tenantId), eq(eligibilityOverrides.driveId, driveId)));

  const overrideMap = new Map(overrides.map((o) => [o.studentId, o]));

  const students = await tx
    .select({
      studentId: studentProfiles.id,
      userId: studentProfiles.userId,
      rollNumber: studentProfiles.rollNumber,
      departmentId: studentProfiles.departmentId,
      branchId: studentProfiles.branchId,
      batchId: studentProfiles.batchId,
      classSection: studentProfiles.classSection,
      academicStatus: studentProfiles.academicStatus,
      participationStatus: studentProfiles.participationStatus,
      placementStatus: studentProfiles.placementStatus,
      primaryResumeFileId: studentProfiles.primaryResumeFileId,
      currentCgpa: studentAcademicRecords.currentCgpa,
      activeBacklogs: studentAcademicRecords.activeBacklogs,
      fullName: users.fullName,
      email: users.email,
      branchCode: departments.code,
      batchLabel: batches.label,
    })
    .from(studentProfiles)
    .innerJoin(users, eq(studentProfiles.userId, users.id))
    .leftJoin(studentAcademicRecords, eq(studentProfiles.id, studentAcademicRecords.studentId))
    .innerJoin(departments, eq(studentProfiles.departmentId, departments.id))
    .innerJoin(batches, eq(studentProfiles.batchId, batches.id))
    .where(eq(studentProfiles.tenantId, tenantId));

  return students.map((s) => {
    const cgpa = Number(s.currentCgpa ?? 0);
    const backlogs = s.activeBacklogs ?? 0;
    const ov = overrideMap.get(s.studentId);

    const evaluation = evaluateStudentEligibility(
      {
        branchId: s.branchId,
        batchId: s.batchId,
        currentCgpa: cgpa,
        activeBacklogs: backlogs,
        academicStatus: s.academicStatus,
        participationStatus: s.participationStatus,
        placementStatus: s.placementStatus,
        hasPrimaryResume: Boolean(s.primaryResumeFileId),
      },
      rules,
      ov
        ? {
            overrideType: ov.overrideType as "force_eligible" | "force_ineligible",
            reason: ov.reason,
          }
        : null
    );

    return {
      studentId: s.studentId,
      userId: s.userId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      email: s.email,
      departmentId: s.departmentId,
      branchId: s.branchId,
      batchId: s.batchId,
      classSection: s.classSection,
      branchCode: s.branchCode,
      batchLabel: s.batchLabel,
      placementStatus: s.placementStatus,
      hasPrimaryResume: Boolean(s.primaryResumeFileId),
      currentCgpa: cgpa,
      activeBacklogs: backlogs,
      evaluation,
      overrideId: ov?.id ?? null,
    };
  });
}

export async function materializeDriveEligibility(
  tx: CampusBridgeDatabase,
  tenantId: string,
  driveId: string
): Promise<EvaluatedStudentRow[]> {
  const evaluated = await evaluateDriveCohort(tx, tenantId, driveId);
  const now = new Date();

  for (const row of evaluated) {
    await tx
      .insert(driveStudentEligibility)
      .values({
        tenantId,
        driveId,
        studentId: row.studentId,
        isEligible: row.evaluation.isEligible,
        unmetReasons: row.evaluation.unmetReasons,
        overrideId: row.overrideId,
        evaluatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          driveStudentEligibility.tenantId,
          driveStudentEligibility.driveId,
          driveStudentEligibility.studentId,
        ],
        set: {
          isEligible: row.evaluation.isEligible,
          unmetReasons: row.evaluation.unmetReasons,
          overrideId: row.overrideId,
          evaluatedAt: now,
        },
      });
  }

  return evaluated;
}
