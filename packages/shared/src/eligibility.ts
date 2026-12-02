export interface EligibilityRuleInput {
  minCgpa: number;
  maxActiveBacklogs: number;
  allowedBranchIds: string[] | null;
  allowedBatchIds: string[] | null;
  placedStudentPolicy: string;
  requireResume: boolean;
}

export interface StudentEligibilityInput {
  branchId: string;
  batchId: string;
  currentCgpa: number;
  activeBacklogs: number;
  academicStatus: string;
  participationStatus: string;
  placementStatus: string;
  hasPrimaryResume: boolean;
}

export interface EligibilityOverrideInput {
  overrideType: "force_eligible" | "force_ineligible";
  reason: string;
}

export interface EligibilityEvaluation {
  isEligible: boolean;
  unmetReasons: string[];
  overridden: boolean;
  overrideReason: string | null;
}

/**
 * Pure deterministic eligibility evaluator.
 * Eligibility is strictly separate from Application Status and Hiring Outcome.
 */
export function evaluateStudentEligibility(
  student: StudentEligibilityInput,
  rules: EligibilityRuleInput | null,
  override?: EligibilityOverrideInput | null
): EligibilityEvaluation {
  const unmetReasons: string[] = [];

  if (student.academicStatus !== "active") {
    unmetReasons.push(`Academic status is '${student.academicStatus}' (must be active)`);
  }
  if (student.participationStatus !== "opted_in") {
    unmetReasons.push(`Placement participation is '${student.participationStatus}'`);
  }

  if (rules) {
    if (student.currentCgpa < rules.minCgpa) {
      unmetReasons.push(
        `CGPA ${student.currentCgpa.toFixed(2)} is below minimum required ${rules.minCgpa.toFixed(2)}`
      );
    }
    if (student.activeBacklogs > rules.maxActiveBacklogs) {
      unmetReasons.push(
        `Active backlogs (${student.activeBacklogs}) exceed maximum allowed (${rules.maxActiveBacklogs})`
      );
    }
    if (rules.allowedBranchIds && rules.allowedBranchIds.length > 0 && !rules.allowedBranchIds.includes(student.branchId)) {
      unmetReasons.push("Branch is not in the eligible branches list");
    }
    if (rules.allowedBatchIds && rules.allowedBatchIds.length > 0 && !rules.allowedBatchIds.includes(student.batchId)) {
      unmetReasons.push("Batch is not in the eligible batches list");
    }
    if (rules.placedStudentPolicy === "unplaced_only" && student.placementStatus !== "unplaced") {
      unmetReasons.push(`Drive is restricted to unplaced students (current status: ${student.placementStatus})`);
    }
    if (rules.requireResume && !student.hasPrimaryResume) {
      unmetReasons.push("Primary PDF resume is required before applying");
    }
  }

  if (override) {
    return {
      isEligible: override.overrideType === "force_eligible",
      unmetReasons: override.overrideType === "force_eligible" ? [] : [`TPO override: ${override.reason}`],
      overridden: true,
      overrideReason: override.reason,
    };
  }

  return {
    isEligible: unmetReasons.length === 0,
    unmetReasons,
    overridden: false,
    overrideReason: null,
  };
}
