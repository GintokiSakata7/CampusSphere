export interface RosterEnrichmentRecord {
  rollNumber: string;
  fullName: string;
  email: string;
  departmentCode: string | null;
  batchLabel: string | null;
  currentCgpa: string | null;
  activeBacklogs: number | null;
  placementStatus: string;
  hasResume: boolean;
}

export interface SheetCombineParams {
  leftLabel: string;
  rightLabel: string;
  leftRows: Array<Record<string, string>>;
  rightRows: Array<Record<string, string>>;
  matchOn: "email" | "roll_number";
  leftKeyColumn: string;
  rightKeyColumn: string;
  joinType: "left" | "inner" | "outer";
  rosterByEmail?: Map<string, RosterEnrichmentRecord>;
  rosterByRoll?: Map<string, RosterEnrichmentRecord>;
}

function normalizeMatchKey(raw: string | undefined, mode: "email" | "roll_number"): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  return mode === "email" ? trimmed.toLowerCase() : trimmed.toUpperCase();
}

export function combineSheetRows(params: SheetCombineParams) {
  const leftHeaders = params.leftRows.length > 0 ? Object.keys(params.leftRows[0]!) : [];
  const rightHeaders = params.rightRows.length > 0 ? Object.keys(params.rightRows[0]!) : [];

  const rightMap = new Map<string, Record<string, string>>();
  const unmatchedRightKeys = new Set<string>();

  for (const row of params.rightRows) {
    const key = normalizeMatchKey(row[params.rightKeyColumn], params.matchOn);
    if (!key) continue;
    rightMap.set(key, row);
    unmatchedRightKeys.add(key);
  }

  const useRoster = Boolean(params.rosterByEmail || params.rosterByRoll);
  const rosterHeaders = useRoster
    ? ["_campus_match", "roll_number", "student_name", "email", "department", "batch", "cgpa", "backlogs", "resume", "placement_status"]
    : [];

  const prefixedLeft = leftHeaders.map((h) => `${params.leftLabel}: ${h}`);
  const prefixedRight = rightHeaders
    .filter((h) => h !== params.rightKeyColumn)
    .map((h) => `${params.rightLabel}: ${h}`);

  const combinedRows: Array<Record<string, string>> = [];
  let matchedCount = 0;
  let rosterMatchedCount = 0;

  const buildRow = (
    matchKey: string,
    left: Record<string, string> | null,
    right: Record<string, string> | null
  ): Record<string, string> => {
    const out: Record<string, string> = {};
    out["match_key"] = matchKey;

    if (useRoster) {
      const candidateEmail =
        params.matchOn === "email"
          ? matchKey
          : (left?.[params.leftKeyColumn] ?? right?.[params.rightKeyColumn] ?? "").trim().toLowerCase();
      const candidateRoll =
        params.matchOn === "roll_number"
          ? matchKey
          : (left?.[params.leftKeyColumn] ?? right?.[params.rightKeyColumn] ?? "").trim().toUpperCase();

      const roster =
        (params.matchOn === "email"
          ? params.rosterByEmail?.get(matchKey)
          : params.rosterByRoll?.get(matchKey)) ??
        params.rosterByEmail?.get(candidateEmail) ??
        params.rosterByRoll?.get(candidateRoll);

      if (roster) rosterMatchedCount += 1;
      out["_campus_match"] = roster ? "Verified Roster" : "Not in Roster";
      out["roll_number"] = roster?.rollNumber ?? "";
      out["student_name"] = roster?.fullName ?? "";
      out["email"] = roster?.email ?? "";
      out["department"] = roster?.departmentCode ?? "";
      out["batch"] = roster?.batchLabel ?? "";
      out["cgpa"] = roster?.currentCgpa ?? "";
      out["backlogs"] = roster ? String(roster.activeBacklogs ?? 0) : "";
      out["resume"] = roster ? (roster.hasResume ? "Uploaded" : "Missing") : "";
      out["placement_status"] = roster?.placementStatus ?? "";
    }

    for (const h of leftHeaders) {
      out[`${params.leftLabel}: ${h}`] = left?.[h] ?? "";
    }
    for (const h of rightHeaders) {
      if (h === params.rightKeyColumn) continue;
      out[`${params.rightLabel}: ${h}`] = right?.[h] ?? "";
    }
    out["_sheet_status"] = left && right ? "Both Forms" : left ? `Only ${params.leftLabel}` : `Only ${params.rightLabel}`;
    return out;
  };

  for (const lRow of params.leftRows) {
    const key = normalizeMatchKey(lRow[params.leftKeyColumn], params.matchOn);
    if (!key) continue;
    const rRow = rightMap.get(key) ?? null;
    if (rRow) {
      matchedCount += 1;
      unmatchedRightKeys.delete(key);
    } else if (params.joinType === "inner") {
      continue;
    }
    combinedRows.push(buildRow(key, lRow, rRow));
  }

  if (params.joinType === "outer") {
    for (const rRow of params.rightRows) {
      const key = normalizeMatchKey(rRow[params.rightKeyColumn], params.matchOn);
      if (!key || !unmatchedRightKeys.has(key)) continue;
      unmatchedRightKeys.delete(key);
      combinedRows.push(buildRow(key, null, rRow));
    }
  }

  const headers = ["match_key", "_sheet_status", ...rosterHeaders, ...prefixedLeft, ...prefixedRight];
  return {
    headers,
    rows: combinedRows,
    stats: {
      left_count: params.leftRows.length,
      right_count: params.rightRows.length,
      matched_count: matchedCount,
      combined_count: combinedRows.length,
      roster_matched_count: rosterMatchedCount,
    },
  };
}

export interface DriveReconcileCandidate {
  studentId: string;
  applicationId: string | null;
  rollNumber: string;
  fullName: string;
  email: string;
  departmentCode: string | null;
  batchLabel: string | null;
  cgpa: string | null;
  activeBacklogs: number | null;
  placementStatus: string;
  hasResume: boolean;
  applied: boolean;
  applicationStatus: string | null;
  currentStageName: string | null;
  externalConfirmed: boolean;
  isEligibleInDrive: boolean | null;
  customAnswers?: Record<string, string | number | boolean>;
}

export interface DriveReconcileParams {
  driveLabel: string;
  companyLabel: string;
  candidates: DriveReconcileCandidate[];
  companyRows: Array<Record<string, string>>;
  matchOn: "email" | "roll_number";
  companyKeyColumn: string;
  joinType: "left" | "inner" | "outer";
  rosterByEmail?: Map<string, RosterEnrichmentRecord>;
  rosterByRoll?: Map<string, RosterEnrichmentRecord>;
}

export function reconcileDriveWithCompanySheet(params: DriveReconcileParams) {
  const companyHeaders = params.companyRows.length > 0 ? Object.keys(params.companyRows[0]!) : [];
  const companyExtraHeaders = companyHeaders.filter((h) => h !== params.companyKeyColumn);
  const customAnswerKeys = Array.from(
    new Set(params.candidates.flatMap((c) => Object.keys(c.customAnswers ?? {})))
  );

  const companyMap = new Map<string, Record<string, string>>();
  const unmatchedCompanyKeys = new Set<string>();
  for (const row of params.companyRows) {
    const key = normalizeMatchKey(row[params.companyKeyColumn], params.matchOn);
    if (!key) continue;
    companyMap.set(key, row);
    unmatchedCompanyKeys.add(key);
  }

  const baseHeaders = [
    "match_key",
    "_reconciliation_status",
    "roll_number",
    "student_name",
    "email",
    "department",
    "batch",
    "cgpa",
    "backlogs",
    "resume",
    "drive_applied",
    "drive_status",
    "drive_stage",
    "external_confirmed",
    "eligible_in_drive",
  ];
  const answerHeaders = customAnswerKeys.map((k) => `Drive Answer: ${k}`);
  const prefixedCompany = companyExtraHeaders.map((h) => `${params.companyLabel}: ${h}`);
  const headers = [...baseHeaders, ...answerHeaders, ...prefixedCompany];

  const rows: Array<Record<string, string>> = [];
  const matchedApplicationIds: string[] = [];
  let matchedCount = 0;
  let companyOnlyCount = 0;
  let driveOnlyCount = 0;

  for (const cand of params.candidates) {
    const key = normalizeMatchKey(params.matchOn === "email" ? cand.email : cand.rollNumber, params.matchOn);
    if (!key) continue;
    const companyRow = companyMap.get(key) ?? null;

    if (companyRow) {
      matchedCount += 1;
      unmatchedCompanyKeys.delete(key);
      if (cand.applicationId) {
        matchedApplicationIds.push(cand.applicationId);
      }
    } else {
      if (params.joinType === "inner") continue;
      driveOnlyCount += 1;
    }

    const row: Record<string, string> = {
      match_key: key,
      _reconciliation_status: companyRow ? "Matched (Drive + Company)" : "Only in Drive",
      roll_number: cand.rollNumber,
      student_name: cand.fullName,
      email: cand.email,
      department: cand.departmentCode ?? "",
      batch: cand.batchLabel ?? "",
      cgpa: cand.cgpa ?? "",
      backlogs: cand.activeBacklogs !== null ? String(cand.activeBacklogs) : "",
      resume: cand.hasResume ? "Uploaded" : "Missing",
      drive_applied: cand.applied ? "Yes" : "No",
      drive_status: cand.applicationStatus ?? (cand.applied ? "submitted" : "not_applied"),
      drive_stage: cand.currentStageName ?? "",
      external_confirmed: cand.externalConfirmed ? "Yes" : "No",
      eligible_in_drive: cand.isEligibleInDrive === null ? "Unknown" : cand.isEligibleInDrive ? "Yes" : "No",
    };
    for (const k of customAnswerKeys) {
      row[`Drive Answer: ${k}`] = String(cand.customAnswers?.[k] ?? "");
    }
    for (const h of companyExtraHeaders) {
      row[`${params.companyLabel}: ${h}`] = companyRow?.[h] ?? "";
    }
    rows.push(row);
  }

  if (params.joinType === "outer") {
    for (const companyRow of params.companyRows) {
      const key = normalizeMatchKey(companyRow[params.companyKeyColumn], params.matchOn);
      if (!key || !unmatchedCompanyKeys.has(key)) continue;
      unmatchedCompanyKeys.delete(key);
      companyOnlyCount += 1;

      const roster =
        params.matchOn === "email" ? params.rosterByEmail?.get(key) : params.rosterByRoll?.get(key);

      const row: Record<string, string> = {
        match_key: key,
        _reconciliation_status: roster ? "Company Only (Verified Student - Not Applied)" : "Company Only (Not in Roster)",
        roll_number: roster?.rollNumber ?? (params.matchOn === "roll_number" ? key : ""),
        student_name: roster?.fullName ?? "",
        email: roster?.email ?? (params.matchOn === "email" ? key : ""),
        department: roster?.departmentCode ?? "",
        batch: roster?.batchLabel ?? "",
        cgpa: roster?.currentCgpa ?? "",
        backlogs: roster ? String(roster.activeBacklogs ?? 0) : "",
        resume: roster ? (roster.hasResume ? "Uploaded" : "Missing") : "",
        drive_applied: "No",
        drive_status: "not_applied",
        drive_stage: "",
        external_confirmed: "No",
        eligible_in_drive: "Check Cohort",
      };
      for (const k of customAnswerKeys) {
        row[`Drive Answer: ${k}`] = "";
      }
      for (const h of companyExtraHeaders) {
        row[`${params.companyLabel}: ${h}`] = companyRow[h] ?? "";
      }
      rows.push(row);
    }
  }

  return {
    headers,
    rows,
    matched_application_ids: matchedApplicationIds,
    stats: {
      drive_count: params.candidates.length,
      company_count: params.companyRows.length,
      matched_count: matchedCount,
      company_only_count: companyOnlyCount,
      drive_only_count: driveOnlyCount,
      combined_count: rows.length,
    },
  };
}
