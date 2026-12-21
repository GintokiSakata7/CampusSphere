import { describe, expect, it } from "vitest";
import type { GoogleFormResponseRow } from "../components/DriveRegisteredStudentsPanel.js";
import {
  buildRosterIndex,
  evaluateFormResponseMatch,
  extractDepartmentCode,
  extractFormStudentInfo,
  resolveCanonicalFormTargetKey,
} from "./form-student-match.js";

function makeResponse(overrides: Partial<GoogleFormResponseRow> = {}): GoogleFormResponseRow {
  return {
    response_id: "resp-1",
    form_link_id: "link-1",
    form_title: "Drive Registration Form",
    submitted_at: "2026-12-17T13:58:00.000Z",
    respondent_email: null,
    identity_value: "23k91a0542@college.edu",
    roll_number: "23k91a0542",
    full_name: "raki",
    department: "CSE — Computer Science and Engineering",
    batch_label: "—",
    cgpa: "7.50",
    active_backlogs: null,
    phone: "9014687320",
    resume_url: null,
    photo_url: null,
    resume_file_id: null,
    photo_file_id: null,
    processing_status: "pending_sync",
    unmet_reasons: [],
    application_id: null,
    application_status: null,
    student_id: null,
    answers: {
      "Email Address (College / Registered)": "23k91a0542@college.edu",
      "Roll Number": "23k91a0542",
      "Full Name": "raki",
      "Department / Branch": "CSE — Computer Science and Engineering",
      "Current CGPA": "7.50",
      "Phone Number": "9014687320",
    },
    ...overrides,
  };
}

describe("form-student-match", () => {
  const roster = buildRosterIndex({
    applicants: [],
    notRegistered: [
      {
        studentId: "stu-1",
        rollNumber: "23k91a0542",
        fullName: "raki",
        email: "23k91a0542@college.edu",
        branchCode: "CSE",
        batchLabel: "2023-2027",
        currentCgpa: 7.5,
        activeBacklogs: 0,
        placementStatus: "unplaced",
        hasPrimaryResume: true,
      },
    ],
    ineligibleStudents: [
      {
        studentId: "stu-2",
        rollNumber: "23k91a0599",
        fullName: "Low CGPA Student",
        email: "23k91a0599@college.edu",
        branchCode: "ECE",
        batchLabel: "2023-2027",
        currentCgpa: 5.2,
        activeBacklogs: 2,
        placementStatus: "unplaced",
        unmetReasons: ["Minimum CGPA 6.5 required"],
      },
    ],
  });

  it("normalizes department strings like 'CSE — Computer Science and Engineering'", () => {
    expect(extractDepartmentCode("CSE — Computer Science and Engineering")).toBe("CSE");
    expect(extractDepartmentCode("ECE - Electronics")).toBe("ECE");
    expect(extractDepartmentCode("—")).toBe("");
  });

  it("returns verified_match when all student details match CampusBridge roster", () => {
    const res = evaluateFormResponseMatch(makeResponse(), roster);
    expect(res.verdict).toBe("verified_match");
    expect(res.matchedStudent?.studentId).toBe("stu-1");
    expect(res.fieldChecks).toEqual({
      roll: "match",
      email: "match",
      name: "match",
      department: "match",
      cgpa: "match",
    });
  });

  it("detects roll_matched_email_differs when roll matches but student typed a different/typo email", () => {
    const typoResp = makeResponse({
      identity_value: "323k91a0542@college.edu",
      processing_status: "unmatched",
      answers: {
        "Email Address (College / Registered)": "323k91a0542@college.edu",
        "Roll Number": "23k91a0542",
        "Full Name": "raki",
        "Department / Branch": "CSE — Computer Science and Engineering",
        "Current CGPA": "7.50",
        "Phone Number": "9014687320",
      },
    });
    const res = evaluateFormResponseMatch(typoResp, roster);
    expect(res.verdict).toBe("roll_matched_email_differs");
    expect(res.matchedBy).toBe("roll_number");
    expect(res.matchedStudent?.studentId).toBe("stu-1");
    expect(res.fieldChecks.roll).toBe("match");
    expect(res.fieldChecks.email).toBe("mismatch");
    expect(res.fieldChecks.department).toBe("match");
    expect(res.fieldChecks.cgpa).toBe("match");
  });

  it("detects matched_with_diffs when CGPA differs from CampusBridge official record", () => {
    const diffCgpa = makeResponse({
      cgpa: "8.40",
      answers: {
        "Email Address (College / Registered)": "23k91a0542@college.edu",
        "Roll Number": "23k91a0542",
        "Full Name": "raki",
        "Department / Branch": "CSE — Computer Science and Engineering",
        "Current CGPA": "8.40",
      },
    });
    const info = extractFormStudentInfo(diffCgpa);
    expect(info.cgpaNum).toBe(8.4);
    const res = evaluateFormResponseMatch(diffCgpa, roster);
    expect(res.verdict).toBe("matched_with_diffs");
    expect(res.fieldChecks.cgpa).toBe("mismatch");
  });

  it("marks ineligible students and suggests near matches for completely unmatched submissions", () => {
    const ineligible = makeResponse({
      identity_value: "23k91a0599@college.edu",
      roll_number: "23k91a0599",
      full_name: "Low CGPA Student",
      department: "ECE",
      cgpa: "5.20",
      answers: {
        "Email Address (College / Registered)": "23k91a0599@college.edu",
        "Roll Number": "23k91a0599",
        "Full Name": "Low CGPA Student",
        "Department / Branch": "ECE",
        "Current CGPA": "5.20",
      },
    });
    expect(evaluateFormResponseMatch(ineligible, roster).verdict).toBe("ineligible");

    const nearUnmatched = makeResponse({
      identity_value: "323k91a0542@gmail.com",
      roll_number: "999999",
      full_name: "raki",
      processing_status: "unmatched",
      answers: {
        "Email Address (College / Registered)": "323k91a0542@gmail.com",
        "Roll Number": "999999",
        "Full Name": "raki",
      },
    });
    const res = evaluateFormResponseMatch(nearUnmatched, roster);
    expect(res.verdict).toBe("unmatched");
    expect(res.suggestedStudent?.rollNumber).toBe("23k91a0542");
  });

  it("preserves canonical Google Form target keys", () => {
    expect(resolveCanonicalFormTargetKey("Full Name")).toBe("full_name");
    expect(resolveCanonicalFormTargetKey("Roll Number")).toBe("roll_number");
    expect(resolveCanonicalFormTargetKey("Email Address (College / Registered)")).toBe("student_email");
    expect(resolveCanonicalFormTargetKey("Resume / CV (Upload via CampusSphere link)")).toBe("resume_url");
    expect(resolveCanonicalFormTargetKey("Passport Photo (Upload via CampusSphere link)")).toBe("photo_url");
  });
});
