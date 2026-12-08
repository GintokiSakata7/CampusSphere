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
