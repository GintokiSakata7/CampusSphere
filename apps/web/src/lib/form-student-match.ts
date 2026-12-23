import type {
  GoogleFormResponseRow,
  IneligibleCohortRow,
  NotRegisteredCohortRow,
  RegisteredApplicantRow,
} from "../components/DriveRegisteredStudentsPanel.js";

export interface RosterStudent {
  studentId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  branchCode: string;
  batchLabel: string;
  currentCgpa: number;
  activeBacklogs: number;
  phone?: string | null;
  cohortState: "registered" | "eligible_unregistered" | "ineligible";
  unmetReasons?: string[];
  hasPrimaryResume?: boolean;
}

export interface ExtractedFormStudentInfo {
  email: string;
  rollNumber: string;
  fullName: string;
  departmentRaw: string;
  departmentCode: string;
  cgpaRaw: string;
  cgpaNum: number | null;
  phone: string;
}

export type FieldCheckState = "match" | "mismatch" | "missing";

export interface StudentFieldChecks {
  roll: FieldCheckState;
  email: FieldCheckState;
  name: FieldCheckState;
  department: FieldCheckState;
  cgpa: FieldCheckState;
}

export type FormMatchVerdict =
  | "already_synced"
  | "verified_match"
  | "roll_matched_email_differs"
  | "matched_with_diffs"
  | "ineligible"
  | "unmatched";

export interface FormResponseVerification {
  response: GoogleFormResponseRow;
  formInfo: ExtractedFormStudentInfo;
  matchedStudent: RosterStudent | null;
  matchedBy: "student_id" | "email" | "roll_number" | null;
  suggestedStudent: RosterStudent | null;
  suggestionReason: string | null;
  fieldChecks: StudentFieldChecks;
  matchedFieldCount: number;
  verdict: FormMatchVerdict;
  unmetReasons: string[];
}

function normalizeWhitespace(val: string): string {
  return val.trim().replace(/\s+/g, " ").toLowerCase();
}

export function extractDepartmentCode(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned || cleaned === "—") return "";
  const splitMatch = cleaned.split(/\s*[—–\-|(]\s*/)[0]?.trim() ?? cleaned;
  return splitMatch.toUpperCase();
}

function findAnswerByPattern(answers: Record<string, string>, pattern: RegExp, exclude?: RegExp): string {
  for (const [label, value] of Object.entries(answers)) {
    if (exclude && exclude.test(label)) continue;
    if (pattern.test(label) && typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

export function extractFormStudentInfo(r: GoogleFormResponseRow): ExtractedFormStudentInfo {
  const answers = r.answers ?? {};
  const emailFromAnswers = findAnswerByPattern(answers, /email/i);
  const rollFromAnswers = findAnswerByPattern(answers, /roll/i);
  const nameFromAnswers = findAnswerByPattern(answers, /\bfull\s*name\b|\bname\b/i, /company/i);
  const deptFromAnswers = findAnswerByPattern(answers, /dept|department|branch/i);
  const cgpaFromAnswers = findAnswerByPattern(answers, /cgpa|gpa|percentage/i);
  const phoneFromAnswers = findAnswerByPattern(answers, /phone|mobile|contact/i);

  const fallbackIdentityEmail = r.identity_value && r.identity_value.includes("@") ? r.identity_value : "";
  const email = (emailFromAnswers || r.respondent_email || fallbackIdentityEmail || "").trim();
  const rollNumber = (rollFromAnswers || (r.roll_number !== "—" ? r.roll_number : "")).trim();
  const fullName = (
    nameFromAnswers ||
    (r.full_name && r.full_name !== "Google Form Respondent" ? r.full_name : "")
  ).trim();
  const departmentRaw = (deptFromAnswers || (r.department !== "—" ? r.department : "")).trim();
  const departmentCode = extractDepartmentCode(departmentRaw);
  const cgpaRaw = (cgpaFromAnswers || r.cgpa || "").trim();
  const parsedCgpa = cgpaRaw ? Number(cgpaRaw) : Number.NaN;
  const cgpaNum = cgpaRaw && !Number.isNaN(parsedCgpa) ? parsedCgpa : null;
  const phone = (phoneFromAnswers || r.phone || "").trim();

  return {
    email,
    rollNumber,
    fullName,
    departmentRaw,
    departmentCode,
    cgpaRaw,
    cgpaNum,
    phone,
  };
}

export function buildRosterIndex(params: {
  applicants: RegisteredApplicantRow[];
  notRegistered: NotRegisteredCohortRow[];
  ineligibleStudents: IneligibleCohortRow[];
}): {
  list: RosterStudent[];
  byId: Map<string, RosterStudent>;
  byEmail: Map<string, RosterStudent>;
  byRoll: Map<string, RosterStudent>;
} {
  const list: RosterStudent[] = [];
  const seen = new Set<string>();

  for (const a of params.applicants) {
    if (seen.has(a.studentId)) continue;
    seen.add(a.studentId);
    list.push({
      studentId: a.studentId,
      rollNumber: a.rollNumber,
      fullName: a.fullName,
      email: a.email,
      branchCode: (a.departmentCode || a.branchCode || "").toUpperCase(),
      batchLabel: a.batchLabel ?? "",
      currentCgpa: Number(a.currentCgpa ?? 0),
      activeBacklogs: a.activeBacklogs ?? 0,
      phone: a.phone ?? null,
      cohortState: "registered",
    });
  }

  for (const s of params.notRegistered) {
    if (seen.has(s.studentId)) continue;
    seen.add(s.studentId);
    list.push({
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      email: s.email,
      branchCode: s.branchCode.toUpperCase(),
      batchLabel: s.batchLabel,
      currentCgpa: s.currentCgpa,
      activeBacklogs: s.activeBacklogs,
      cohortState: "eligible_unregistered",
      hasPrimaryResume: s.hasPrimaryResume,
    });
  }

  for (const s of params.ineligibleStudents) {
    if (seen.has(s.studentId)) continue;
    seen.add(s.studentId);
    list.push({
      studentId: s.studentId,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      email: s.email,
      branchCode: s.branchCode.toUpperCase(),
      batchLabel: s.batchLabel,
      currentCgpa: s.currentCgpa,
      activeBacklogs: s.activeBacklogs,
      cohortState: "ineligible",
      unmetReasons: s.unmetReasons,
    });
  }

  const byId = new Map(list.map((s) => [s.studentId, s]));
  const byEmail = new Map(list.map((s) => [s.email.trim().toLowerCase(), s]));
  const byRoll = new Map(list.map((s) => [s.rollNumber.trim().toUpperCase(), s]));

  return { list, byId, byEmail, byRoll };
}

function findNearMatch(
  formInfo: ExtractedFormStudentInfo,
  rosterList: RosterStudent[]
): { student: RosterStudent; reason: string } | null {
  const emailLocal = formInfo.email.split("@")[0]?.trim().toUpperCase() ?? "";
  const rollUpper = formInfo.rollNumber.trim().toUpperCase();
  const nameNorm = normalizeWhitespace(formInfo.fullName);

  for (const s of rosterList) {
    const sRoll = s.rollNumber.trim().toUpperCase();
    const sEmailLocal = s.email.split("@")[0]?.trim().toUpperCase() ?? "";
    if (rollUpper && (sRoll.includes(rollUpper) || rollUpper.includes(sRoll) || sEmailLocal === rollUpper)) {
      return { student: s, reason: `Roll number is similar to ${s.rollNumber}` };
    }
    if (emailLocal && (emailLocal.includes(sRoll) || sRoll.includes(emailLocal))) {
      return { student: s, reason: `Email prefix matches roll ${s.rollNumber}` };
    }
  }

  if (nameNorm) {
    const nameMatches = rosterList.filter((s) => normalizeWhitespace(s.fullName) === nameNorm);
    if (nameMatches.length === 1) {
      return { student: nameMatches[0]!, reason: `Exact name match (${nameMatches[0]!.rollNumber})` };
    }
  }

  return null;
}

export function evaluateFormResponseMatch(
  r: GoogleFormResponseRow,
  index: ReturnType<typeof buildRosterIndex>
): FormResponseVerification {
  const formInfo = extractFormStudentInfo(r);
  const emailKey = formInfo.email.trim().toLowerCase();
  const rollKey = formInfo.rollNumber.trim().toUpperCase();

  let matchedStudent: RosterStudent | null = null;
  let matchedBy: FormResponseVerification["matchedBy"] = null;

  if (r.student_id && index.byId.has(r.student_id)) {
    matchedStudent = index.byId.get(r.student_id)!;
    matchedBy = "student_id";
  } else if (emailKey && index.byEmail.has(emailKey)) {
    matchedStudent = index.byEmail.get(emailKey)!;
    matchedBy = "email";
  } else if (rollKey && index.byRoll.has(rollKey)) {
    matchedStudent = index.byRoll.get(rollKey)!;
    matchedBy = "roll_number";
  }

  let suggestedStudent: RosterStudent | null = null;
  let suggestionReason: string | null = null;
  if (!matchedStudent) {
    const near = findNearMatch(formInfo, index.list);
    if (near) {
      suggestedStudent = near.student;
      suggestionReason = near.reason;
    }
  }

  const fieldChecks: StudentFieldChecks = {
    roll: !matchedStudent || !formInfo.rollNumber
      ? "missing"
      : formInfo.rollNumber.trim().toUpperCase() === matchedStudent.rollNumber.trim().toUpperCase()
        ? "match"
        : "mismatch",
    email: !matchedStudent || !formInfo.email
      ? "missing"
      : formInfo.email.trim().toLowerCase() === matchedStudent.email.trim().toLowerCase()
        ? "match"
        : "mismatch",
    name: !matchedStudent || !formInfo.fullName
      ? "missing"
      : normalizeWhitespace(formInfo.fullName) === normalizeWhitespace(matchedStudent.fullName)
        ? "match"
        : "mismatch",
    department: !matchedStudent || !formInfo.departmentCode || !matchedStudent.branchCode
      ? "missing"
      : formInfo.departmentCode === matchedStudent.branchCode.toUpperCase()
        ? "match"
        : "mismatch",
    cgpa: !matchedStudent || formInfo.cgpaNum === null
      ? "missing"
      : Math.abs(formInfo.cgpaNum - matchedStudent.currentCgpa) <= 0.05
        ? "match"
        : "mismatch",
  };

  const matchedFieldCount = Object.values(fieldChecks).filter((v) => v === "match").length;
  const unmetReasons =
    r.unmet_reasons && r.unmet_reasons.length > 0
      ? r.unmet_reasons
      : matchedStudent?.unmetReasons ?? [];

  let verdict: FormMatchVerdict;
  if (r.processing_status === "processed" || Boolean(r.application_id)) {
    verdict = "already_synced";
  } else if (!matchedStudent) {
    verdict = "unmatched";
  } else if (matchedStudent.cohortState === "ineligible" || unmetReasons.length > 0) {
    verdict = "ineligible";
  } else if (matchedBy === "roll_number" && fieldChecks.email === "mismatch") {
    verdict = "roll_matched_email_differs";
  } else if (
    fieldChecks.roll === "mismatch" ||
    fieldChecks.email === "mismatch" ||
    fieldChecks.name === "mismatch" ||
    fieldChecks.department === "mismatch" ||
    fieldChecks.cgpa === "mismatch"
  ) {
    verdict = "matched_with_diffs";
  } else {
    verdict = "verified_match";
  }

  return {
    response: r,
    formInfo,
    matchedStudent,
    matchedBy,
    suggestedStudent,
    suggestionReason,
    fieldChecks,
    matchedFieldCount,
    verdict,
    unmetReasons,
  };
}

export function resolveCanonicalFormTargetKey(title: string): string {
  const lower = title.toLowerCase();
  if (/^full name\b/i.test(lower)) return "full_name";
  if (/^roll number\b/i.test(lower)) return "roll_number";
  if (/email address/i.test(lower)) return "student_email";
  if (/^phone number\b/i.test(lower)) return "phone";
  if (/^department\s*\/\s*branch\b/i.test(lower)) return "department";
  if (/^current cgpa\b/i.test(lower)) return "current_cgpa";
  if (/^resume\s*\/\s*cv\b/i.test(lower)) return "resume_url";
  if (/^passport photo\b/i.test(lower)) return "photo_url";
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 48) || "answer";
}
