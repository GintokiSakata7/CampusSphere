import { describe, expect, it } from "vitest";
import { evaluateStudentEligibility, type EligibilityRuleInput, type StudentEligibilityInput } from "./eligibility.js";

const baseStudent: StudentEligibilityInput = {
  branchId: "branch-cse",
  batchId: "batch-2026",
  currentCgpa: 8.2,
  activeBacklogs: 0,
  academicStatus: "active",
  participationStatus: "opted_in",
  placementStatus: "unplaced",
  hasPrimaryResume: true,
};

const baseRules: EligibilityRuleInput = {
  minCgpa: 7.5,
  maxActiveBacklogs: 0,
  allowedBranchIds: ["branch-cse", "branch-it"],
  allowedBatchIds: ["batch-2026"],
  placedStudentPolicy: "unplaced_only",
  requireResume: true,
};

describe("evaluateStudentEligibility", () => {
  it("marks a student meeting all drive rules as eligible", () => {
    const res = evaluateStudentEligibility(baseStudent, baseRules);
    expect(res).toEqual({
      isEligible: true,
      unmetReasons: [],
      overridden: false,
      overrideReason: null,
    });
  });

  it("collects transparent deterministic unmet reasons across CGPA, backlogs, branch, batch, placement, and resume", () => {
    const res = evaluateStudentEligibility(
      {
        ...baseStudent,
        branchId: "branch-mech",
        batchId: "batch-2025",
        currentCgpa: 6.4,
        activeBacklogs: 2,
        placementStatus: "placed_standard",
        hasPrimaryResume: false,
      },
      baseRules
    );
    expect(res.isEligible).toBe(false);
    expect(res.overridden).toBe(false);
    expect(res.unmetReasons.length).toBe(6);
    expect(res.unmetReasons.some((r) => r.includes("below minimum required"))).toBe(true);
    expect(res.unmetReasons.some((r) => r.includes("Active backlogs"))).toBe(true);
    expect(res.unmetReasons.some((r) => r.includes("Branch"))).toBe(true);
    expect(res.unmetReasons.some((r) => r.includes("Batch"))).toBe(true);
    expect(res.unmetReasons.some((r) => r.includes("unplaced students"))).toBe(true);
    expect(res.unmetReasons.some((r) => r.includes("Primary PDF resume"))).toBe(true);
  });

  it("blocks inactive or opted-out students even without numeric rules", () => {
    const res = evaluateStudentEligibility(
      {
        ...baseStudent,
        academicStatus: "graduated",
        participationStatus: "opted_out",
      },
      null
    );
    expect(res.isEligible).toBe(false);
    expect(res.unmetReasons.length).toBe(2);
  });

  it("supports TPO force_eligible and force_ineligible overrides with audit reason", () => {
    const forcedIn = evaluateStudentEligibility(
      { ...baseStudent, currentCgpa: 6.8 },
      baseRules,
      { overrideType: "force_eligible", reason: "Dean approved exceptional project exemption" }
    );
    expect(forcedIn).toEqual({
      isEligible: true,
      unmetReasons: [],
      overridden: true,
      overrideReason: "Dean approved exceptional project exemption",
    });

    const forcedOut = evaluateStudentEligibility(baseStudent, baseRules, {
      overrideType: "force_ineligible",
      reason: "Disciplinary placement hold",
    });
    expect(forcedOut).toEqual({
      isEligible: false,
      unmetReasons: ["TPO override: Disciplinary placement hold"],
      overridden: true,
      overrideReason: "Disciplinary placement hold",
    });
  });
});
