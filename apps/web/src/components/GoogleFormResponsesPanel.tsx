import { AlertTriangle, CheckCircle2, Eye, RefreshCw, ShieldCheck, UserPlus, XCircle } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { apiRequest } from "../lib/api.js";
import { formatDateTime } from "../lib/format.js";
import {
  buildRosterIndex,
  evaluateFormResponseMatch,
  resolveCanonicalFormTargetKey,
  type FieldCheckState,
  type FormMatchVerdict,
  type FormResponseVerification,
} from "../lib/form-student-match.js";
import type {
  GoogleFormResponseRow,
  IneligibleCohortRow,
  NotRegisteredCohortRow,
  RegisteredApplicantRow,
} from "./DriveRegisteredStudentsPanel.js";
import { Alert, Badge, Button, Card, EmptyState, FieldLabel, Input, LoadingCard, SlideOverDrawer } from "./ui/primitives.js";

export interface GoogleFormLinkSummary {
  id: string;
  formId: string;
  formTitle: string;
  responderUri: string | null;
  lastSyncedAt: string | null;
}

interface OrgOption {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  graduationYear?: number;
}

type ResponseStatusFilter = "all" | "syncable" | "already_synced" | "unmatched" | "ineligible";

function FieldCheckChip({ label, state }: { label: string; state: FieldCheckState }) {
  const style =
    state === "match"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : state === "mismatch"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-slate-50 text-slate-500 border-slate-200";
  const symbol = state === "match" ? "✓" : state === "mismatch" ? "✗" : "—";
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium ${style}`}>
      <span>{label}</span>
      <span>{symbol}</span>
    </span>
  );
}

function verdictBadgeProps(verdict: FormMatchVerdict): {
  tone: "success" | "info" | "warn" | "danger";
  label: string;
} {
  switch (verdict) {
    case "already_synced":
      return { tone: "success", label: "Registered" };
    case "verified_match":
      return { tone: "info", label: "Matched — Ready to Sync" };
    case "roll_matched_email_differs":
      return { tone: "warn", label: "Roll Matched (Email Differs)" };
    case "matched_with_diffs":
      return { tone: "warn", label: "Matched (Info Differs)" };
    case "ineligible":
      return { tone: "danger", label: "Ineligible" };
    case "unmatched":
      return { tone: "warn", label: "Unmatched Email/Roll" };
  }
}

export function GoogleFormResponsesPanel({
  driveId,
  formLinks,
  formResponses,
  formLiveError,
  loadingForms,
  applicants,
  notRegistered,
  ineligibleStudents,
  busy,
  setBusy,
  onSuccess,
  onError,
  onReloadAll,
  onReloadFormResponses,
  onOpenResume,
}: {
  driveId: string;
  formLinks: GoogleFormLinkSummary[];
  formResponses: GoogleFormResponseRow[];
  formLiveError: string | null;
  loadingForms: boolean;
  applicants: RegisteredApplicantRow[];
  notRegistered: NotRegisteredCohortRow[];
  ineligibleStudents: IneligibleCohortRow[];
  busy: string | null;
  setBusy: (b: string | null) => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
  onReloadAll: () => Promise<void>;
  onReloadFormResponses: () => Promise<void> | void;
  onOpenResume: (fileId: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<ResponseStatusFilter>("all");
  const [expandedResponseId, setExpandedResponseId] = useState<string | null>(null);
  const [checkSummaryNotice, setCheckSummaryNotice] = useState<string | null>(null);

  // Lazy-loaded org options for inline "Add to Student Roster & Sync" on unmatched rows
  const [onboardingRowKey, setOnboardingRowKey] = useState<string | null>(null);
  const [departments, setDepartments] = useState<OrgOption[]>([]);
  const [batches, setBatches] = useState<OrgOption[]>([]);
  const [onboardName, setOnboardName] = useState("");
  const [onboardRoll, setOnboardRoll] = useState("");
  const [onboardEmail, setOnboardEmail] = useState("");
  const [onboardPhone, setOnboardPhone] = useState("");
  const [onboardCgpa, setOnboardCgpa] = useState("0");
  const [onboardDeptId, setOnboardDeptId] = useState("");
  const [onboardBatchId, setOnboardBatchId] = useState("");

  const rosterIndex = useMemo(
    () => buildRosterIndex({ applicants, notRegistered, ineligibleStudents }),
    [applicants, notRegistered, ineligibleStudents]
  );

  const verifications = useMemo(
    () => formResponses.map((r) => evaluateFormResponseMatch(r, rosterIndex)),
    [formResponses, rosterIndex]
  );

  const counts = useMemo(() => {
    let alreadySynced = 0;
    let verifiedMatch = 0;
    let rollMatchedEmailDiffers = 0;
    let matchedWithDiffs = 0;
    let ineligible = 0;
    let unmatched = 0;

    for (const v of verifications) {
      if (v.verdict === "already_synced") alreadySynced += 1;
      else if (v.verdict === "verified_match") verifiedMatch += 1;
      else if (v.verdict === "roll_matched_email_differs") rollMatchedEmailDiffers += 1;
      else if (v.verdict === "matched_with_diffs") matchedWithDiffs += 1;
      else if (v.verdict === "ineligible") ineligible += 1;
      else unmatched += 1;
    }

    const syncableTotal = verifiedMatch + rollMatchedEmailDiffers + matchedWithDiffs;
    return {
      total: verifications.length,
      alreadySynced,
      verifiedMatch,
      rollMatchedEmailDiffers,
      matchedWithDiffs,
      syncableTotal,
      ineligible,
      unmatched,
    };
  }, [verifications]);

  const displayedRows = useMemo(() => {
    return verifications.filter((v) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "already_synced") return v.verdict === "already_synced";
      if (statusFilter === "syncable") {
        return (
          v.verdict === "verified_match" ||
          v.verdict === "roll_matched_email_differs" ||
          v.verdict === "matched_with_diffs"
        );
      }
      if (statusFilter === "unmatched") return v.verdict === "unmatched";
      if (statusFilter === "ineligible") return v.verdict === "ineligible";
      return true;
    });
  }, [verifications, statusFilter]);

  const expandedVerification = useMemo(
    () =>
      expandedResponseId
        ? verifications.find((v) => `${v.response.form_link_id}-${v.response.response_id}` === expandedResponseId) ?? null
        : null,
    [verifications, expandedResponseId]
  );

  async function switchFormLinkToRollMatchAndSync(primaryLink: GoogleFormLinkSummary) {
    const schemaRes = await apiRequest<{
      data: {
        questions: Array<{ question_id: string; title: string; type: string; required: boolean }>;
      };
    }>(`/api/v1/integrations/google/forms/${encodeURIComponent(primaryLink.formId)}`);

    const questions = schemaRes.data.questions ?? [];
    const rollQuestion = questions.find((q) => /\broll\b/i.test(q.title));
    if (!rollQuestion) {
      throw new Error("Could not find a Roll Number question on the linked Google Form.");
    }

    await apiRequest("/api/v1/integrations/google/forms/link", {
      method: "POST",
      body: JSON.stringify({
        drive_id: driveId,
        form_id_or_url: primaryLink.formId,
        match_key: "roll_number",
        identity_question_id: rollQuestion.question_id,
        auto_confirm_external: false,
        question_mappings: questions
          .filter((q) => q.question_id !== rollQuestion.question_id)
          .map((q) => ({
            question_id: q.question_id,
            target_key: resolveCanonicalFormTargetKey(q.title),
            label: q.title,
          })),
      }),
    });

    return apiRequest<{
      data: { total_fetched: number; matched: number; created: number; updated_existing?: number; skipped: number };
    }>(`/api/v1/integrations/google/forms/links/${primaryLink.id}/sync`, { method: "POST" });
  }

  async function handleCheckStudentInfo() {
    if (busy) return;
    setBusy("check-form-info");
    try {
      await onReloadAll();
      await onReloadFormResponses();
      setCheckSummaryNotice(
        `Checked ${counts.total} Google Form submission(s): ${counts.syncableTotal} matched student info ready to sync, ${counts.alreadySynced} already registered, ${counts.unmatched} unmatched, ${counts.ineligible} ineligible.`
      );
    } catch (err) {
      onError(err, "Failed to verify student information against roster.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncAllMatched(forceRollMatch = false) {
    const primaryLink = formLinks[0];
    if (!primaryLink || busy) return;
    setBusy("sync-all-matched");
    try {
      const firstSync = await apiRequest<{
        data: { total_fetched: number; matched: number; created: number; updated_existing?: number; skipped: number };
      }>(`/api/v1/integrations/google/forms/links/${primaryLink.id}/sync`, { method: "POST" });

      let totalMatched = firstSync.data.matched;
      let totalCreated = firstSync.data.created;
      let totalSkipped = firstSync.data.skipped;
      let usedRollFallback = false;

      if (forceRollMatch || counts.rollMatchedEmailDiffers > 0) {
        const rollSync = await switchFormLinkToRollMatchAndSync(primaryLink);
        usedRollFallback = true;
        totalMatched = Math.max(totalMatched, rollSync.data.matched);
        totalCreated += rollSync.data.created;
        totalSkipped = rollSync.data.skipped;
      }

      const modeNote = usedRollFallback ? " (including Roll Number match verification)" : "";
      onSuccess(
        `Synced matched Google Form students${modeNote}: ${totalMatched} matched, ${totalCreated} newly registered, ${totalSkipped} skipped.`
      );
      setCheckSummaryNotice(null);
      await onReloadAll();
      await onReloadFormResponses();
    } catch (err) {
      onError(err, "Failed to sync matched Google Form students.");
    } finally {
      setBusy(null);
    }
  }

  async function handleUpdateCgpaAndSync(v: FormResponseVerification) {
    if (!v.matchedStudent || v.formInfo.cgpaNum === null || busy) return;
    setBusy("update-cgpa-sync");
    try {
      await apiRequest(`/api/v1/students/${v.matchedStudent.studentId}/academics`, {
        method: "PATCH",
        body: JSON.stringify({
          current_cgpa: Number(v.formInfo.cgpaNum.toFixed(2)),
          active_backlogs: v.matchedStudent.activeBacklogs,
        }),
      });
      await handleSyncAllMatched(v.verdict === "roll_matched_email_differs");
    } catch (err) {
      onError(err, "Failed to update student CGPA and sync.");
      setBusy(null);
    }
  }

  async function openOnboardForm(v: FormResponseVerification) {
    const key = `${v.response.form_link_id}-${v.response.response_id}`;
    if (onboardingRowKey === key) {
      setOnboardingRowKey(null);
      return;
    }
    setOnboardingRowKey(key);
    setOnboardName(v.formInfo.fullName);
    setOnboardRoll(v.formInfo.rollNumber);
    setOnboardEmail(v.formInfo.email);
    setOnboardPhone(v.formInfo.phone);
    setOnboardCgpa(v.formInfo.cgpaRaw || "0");

    if (departments.length === 0 || batches.length === 0) {
      try {
        const [dRes, bRes] = await Promise.all([
          apiRequest<{ data: OrgOption[] }>("/api/v1/org/departments"),
          apiRequest<{ data: OrgOption[] }>("/api/v1/org/batches"),
        ]);
        const depts = dRes.data ?? [];
        const bts = bRes.data ?? [];
        setDepartments(depts);
        setBatches(bts);
        const matchedDept = depts.find(
          (d) => (d.code ?? "").toUpperCase() === v.formInfo.departmentCode
        );
        setOnboardDeptId(matchedDept?.id ?? depts[0]?.id ?? "");
        setOnboardBatchId(bts[0]?.id ?? "");
      } catch {
        // Leave org lists empty; backend falls back to tenant defaults if omitted
      }
    } else {
      const matchedDept = departments.find(
        (d) => (d.code ?? "").toUpperCase() === v.formInfo.departmentCode
      );
      if (matchedDept) setOnboardDeptId(matchedDept.id);
    }
  }

  async function handleOnboardAndSync(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy("onboard-student");
    try {
      await apiRequest("/api/v1/students", {
        method: "POST",
        body: JSON.stringify({
          roll_number: onboardRoll.trim(),
          full_name: onboardName.trim(),
          email: onboardEmail.trim().toLowerCase(),
          phone: onboardPhone.trim() || undefined,
          department_id: onboardDeptId || undefined,
          batch_id: onboardBatchId || undefined,
          current_cgpa: Number(onboardCgpa || 0),
          active_backlogs: 0,
        }),
      });
      setOnboardingRowKey(null);
      const primaryLink = formLinks[0];
      if (primaryLink) {
        await apiRequest(`/api/v1/integrations/google/forms/links/${primaryLink.id}/sync`, {
          method: "POST",
        });
      }
      onSuccess(`Added ${onboardName.trim()} (${onboardRoll.trim()}) to student roster and synced Google Form.`);
      await onReloadAll();
      await onReloadFormResponses();
    } catch (err) {
      onError(err, "Failed to onboard student from Google Form response.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3">
      {formLiveError && <Alert tone="info">{formLiveError}</Alert>}
      {checkSummaryNotice && <Alert tone="success">{checkSummaryNotice}</Alert>}

      {/* Student Information Check & Bulk Sync Bar */}
      {formResponses.length > 0 && (
        <Card className="p-3.5 sm:p-4 bg-white space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#04786E] shrink-0" />
                <span>Student Information Verification &amp; Bulk Sync</span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare Google Form submissions against CampusBridge student records (Name, Roll No, Email, Department, CGPA &amp; Eligibility) and sync all matched students.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="secondary"
                disabled={busy !== null}
                onClick={handleCheckStudentInfo}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {busy === "check-form-info" ? "Checking..." : "Check Student Info"}
              </Button>
              {formLinks.length > 0 && (
                <Button
                  type="button"
                  disabled={busy !== null || counts.syncableTotal === 0}
                  onClick={() => handleSyncAllMatched(false)}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy === "sync-all-matched" ? "animate-spin" : ""}`} />
                  {busy === "sync-all-matched"
                    ? "Syncing Matched..."
                    : `Sync All Matched Students (${counts.syncableTotal})`}
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="text-[11px] uppercase tracking-wide text-slate-500">Total Submitted</div>
              <div className="text-lg font-semibold text-slate-900 tabular-nums">{counts.total}</div>
            </div>
            <div className="rounded-md border border-teal-200 bg-teal-50/60 px-3 py-2">
              <div className="text-[11px] uppercase tracking-wide text-[#04786E]">Matched — Ready to Sync</div>
              <div className="text-lg font-semibold text-[#0A2E2B] tabular-nums">{counts.syncableTotal}</div>
              {counts.rollMatchedEmailDiffers > 0 && (
                <div className="text-[11px] text-amber-800">
                  {counts.rollMatchedEmailDiffers} matched by Roll No (email differs)
                </div>
              )}
            </div>
            <div className="rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2">
              <div className="text-[11px] uppercase tracking-wide text-emerald-800">Already Registered</div>
              <div className="text-lg font-semibold text-emerald-950 tabular-nums">{counts.alreadySynced}</div>
            </div>
            <div className="rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2">
              <div className="text-[11px] uppercase tracking-wide text-amber-900">Unmatched / Ineligible</div>
              <div className="text-lg font-semibold text-amber-950 tabular-nums">
                {counts.unmatched + counts.ineligible}
              </div>
            </div>
          </div>

          <div className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 overflow-x-auto no-scrollbar">
            {(
              [
                { id: "all", label: `All (${counts.total})` },
                { id: "syncable", label: `Ready to Sync (${counts.syncableTotal})` },
                { id: "already_synced", label: `Registered (${counts.alreadySynced})` },
                { id: "unmatched", label: `Unmatched (${counts.unmatched})` },
                { id: "ineligible", label: `Ineligible (${counts.ineligible})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-lg sm:rounded text-xs font-medium cursor-pointer transition whitespace-nowrap shrink-0 ${
                  statusFilter === pill.id
                    ? "bg-[#0A2E2B] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </Card>
      )}

      {loadingForms && formResponses.length === 0 ? (
        <LoadingCard label="Loading Google Form responses..." rows={3} />
      ) : displayedRows.length === 0 ? (
        <EmptyState
          title={formResponses.length === 0 ? "No Google Form responses recorded" : "No responses in this category"}
          description={
            formLinks.length === 0
              ? "Generate or link a Google Form in the Google Form & Sheets tab."
              : formResponses.length === 0
                ? "Once students fill the Google Form link, all submissions (both matched and unmatched) appear here."
                : "Switch the status filter above to inspect other Google Form submissions."
          }
        />
      ) : (
        <div className="border border-slate-200 rounded-xl bg-white overflow-hidden md:overflow-x-auto">
          <table className="w-full text-left text-sm block md:table">
            <thead className="hidden md:table-header-group bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-3 py-2.5">Google Form Student</th>
                <th className="px-3 py-2.5">CampusBridge Match &amp; Info Check</th>
                <th className="px-3 py-2.5">Sync Status</th>
                <th className="px-3 py-2.5 text-right">Files &amp; Check Info</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group divide-y divide-slate-200 md:divide-slate-100">
              {displayedRows.map((v) => {
                const r = v.response;
                const rowKey = `${r.form_link_id}-${r.response_id}`;
                const badge = verdictBadgeProps(v.verdict);

                return (
                  <tr key={rowKey} className="block md:table-row p-3.5 md:p-0 space-y-2.5 md:space-y-0 align-top hover:bg-slate-50/70 transition-colors">
                    <td className="block md:table-cell p-0 md:px-3 md:py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{v.formInfo.fullName || r.full_name}</span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                          {v.formInfo.rollNumber || r.roll_number || "—"}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 break-all mt-0.5">
                        {v.formInfo.email || r.identity_value || r.respondent_email || "—"}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {v.formInfo.departmentRaw || r.department || "—"}
                        {v.formInfo.cgpaRaw ? ` · CGPA ${v.formInfo.cgpaRaw}` : ""}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Submitted {formatDateTime(r.submitted_at)}
                      </div>
                    </td>

                    <td className="block md:table-cell p-0 md:px-3 md:py-3 space-y-1.5">
                      {v.matchedStudent ? (
                        <>
                          <div className="text-xs font-medium text-slate-900">
                            {v.matchedStudent.fullName}{" "}
                            <span className="font-mono text-slate-600">({v.matchedStudent.rollNumber})</span>
                          </div>
                          <div className="text-[11px] text-slate-500 break-all">
                            {v.matchedStudent.email} · {v.matchedStudent.branchCode}
                            {v.matchedStudent.batchLabel ? ` · ${v.matchedStudent.batchLabel}` : ""} · CGPA{" "}
                            {v.matchedStudent.currentCgpa.toFixed(2)}
                          </div>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            <FieldCheckChip label="Roll" state={v.fieldChecks.roll} />
                            <FieldCheckChip label="Email" state={v.fieldChecks.email} />
                            <FieldCheckChip label="Name" state={v.fieldChecks.name} />
                            <FieldCheckChip label="Dept" state={v.fieldChecks.department} />
                            <FieldCheckChip label="CGPA" state={v.fieldChecks.cgpa} />
                          </div>
                        </>
                      ) : (
                        <div className="space-y-1">
                          <div className="text-xs font-medium text-amber-800 flex items-center gap-1">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            No exact Email or Roll match in CampusBridge
                          </div>
                          {v.suggestedStudent && (
                            <div className="text-[11px] text-[#04786E] bg-teal-50 border border-teal-200 rounded px-2 py-1">
                              Possible match: <span className="font-semibold">{v.suggestedStudent.fullName}</span> (
                              <span className="font-mono">{v.suggestedStudent.rollNumber}</span>,{" "}
                              {v.suggestedStudent.email}) — {v.suggestionReason}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="block md:table-cell p-0 md:px-3 md:py-3 space-y-1">
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      {v.unmetReasons.length > 0 && (
                        <div className="text-[11px] text-rose-700">{v.unmetReasons.join(" • ")}</div>
                      )}
                      {v.verdict === "roll_matched_email_differs" && (
                        <div className="text-[11px] text-amber-800">
                          Roll No matches roster, email differs from CampusBridge record.
                        </div>
                      )}
                    </td>

                    <td className="flex md:table-cell items-center justify-between gap-2 pt-2 border-t border-slate-100 md:border-t-0 md:pt-3 md:px-3 md:py-3 md:text-right space-y-0 md:space-y-2">
                      <div className="flex flex-wrap md:justify-end gap-2 text-xs">
                        {r.resume_file_id ? (
                          <button
                            type="button"
                            onClick={() => onOpenResume(r.resume_file_id!)}
                            className="text-[#04786E] underline font-medium cursor-pointer"
                          >
                            Resume
                          </button>
                        ) : r.resume_url ? (
                          <a
                            href={r.resume_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-600 underline"
                          >
                            Resume URL
                          </a>
                        ) : null}
                        {r.photo_file_id ? (
                          <button
                            type="button"
                            onClick={() => onOpenResume(r.photo_file_id!)}
                            className="text-emerald-800 underline font-medium cursor-pointer"
                          >
                            Photo
                          </button>
                        ) : r.photo_url ? (
                          <a
                            href={r.photo_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-600 underline"
                          >
                            Photo URL
                          </a>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap justify-end gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="secondary"
                          className="px-3 py-1.5 md:px-2.5 md:py-1 text-xs"
                          onClick={() => setExpandedResponseId(rowKey)}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Check Info
                        </Button>
                        {v.verdict === "roll_matched_email_differs" && formLinks.length > 0 && (
                          <Button
                            type="button"
                            className="px-3 py-1.5 md:px-2.5 md:py-1 text-xs"
                            disabled={busy !== null}
                            onClick={() => handleSyncAllMatched(true)}
                          >
                            Sync via Roll No
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Right-Side Slide-Over Drawer for Field-by-Field Student Verification & Full Answers */}
      <SlideOverDrawer
        open={Boolean(expandedVerification)}
        onClose={() => {
          setExpandedResponseId(null);
          setOnboardingRowKey(null);
        }}
        title={
          expandedVerification
            ? expandedVerification.formInfo.fullName || expandedVerification.response.full_name
            : ""
        }
        subtitle={
          expandedVerification
            ? `Submitted ${formatDateTime(expandedVerification.response.submitted_at)}`
            : undefined
        }
        headerExtra={
          expandedVerification && (
            <Badge tone={verdictBadgeProps(expandedVerification.verdict).tone}>
              {verdictBadgeProps(expandedVerification.verdict).label}
            </Badge>
          )
        }
        footer={
          expandedVerification && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setExpandedResponseId(null);
                setOnboardingRowKey(null);
              }}
            >
              Close
            </Button>
          )
        }
      >
        {expandedVerification && (() => {
          const v = expandedVerification;
          const r = v.response;
          const rowKey = `${r.form_link_id}-${r.response_id}`;
          const isOnboarding = onboardingRowKey === rowKey;
          return (
            <div className="space-y-5">
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  Student Information Check
                </div>

                <div className="overflow-hidden border border-slate-200 rounded-lg">
                  <table className="w-full text-xs block sm:table">
                    <thead className="hidden sm:table-header-group bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 text-left">Field</th>
                        <th className="px-3 py-2 text-left">Google Form</th>
                        <th className="px-3 py-2 text-left">CampusBridge Record</th>
                        <th className="px-3 py-2 text-left">Match</th>
                      </tr>
                    </thead>
                    <tbody className="block sm:table-row-group divide-y divide-slate-200 sm:divide-slate-100 bg-white">
                      {(
                        [
                          {
                            label: "Full Name",
                            formVal: v.formInfo.fullName || "—",
                            dbVal: v.matchedStudent?.fullName ?? "Not in roster",
                            state: v.fieldChecks.name,
                          },
                          {
                            label: "Roll Number",
                            formVal: v.formInfo.rollNumber || "—",
                            dbVal: v.matchedStudent?.rollNumber ?? "Not in roster",
                            state: v.fieldChecks.roll,
                          },
                          {
                            label: "Email",
                            formVal: v.formInfo.email || "—",
                            dbVal: v.matchedStudent?.email ?? "Not in roster",
                            state: v.fieldChecks.email,
                          },
                          {
                            label: "Department",
                            formVal: v.formInfo.departmentRaw || "—",
                            dbVal: v.matchedStudent
                              ? `${v.matchedStudent.branchCode}${v.matchedStudent.batchLabel ? ` · ${v.matchedStudent.batchLabel}` : ""}`
                              : "—",
                            state: v.fieldChecks.department,
                          },
                          {
                            label: "CGPA",
                            formVal: v.formInfo.cgpaRaw || "—",
                            dbVal: v.matchedStudent
                              ? `${v.matchedStudent.currentCgpa.toFixed(2)} (${v.matchedStudent.activeBacklogs} backlogs)`
                              : "—",
                            state: v.fieldChecks.cgpa,
                          },
                        ] as const
                      ).map((item) => (
                        <tr key={item.label} className="block sm:table-row p-3 sm:p-0 space-y-1 sm:space-y-0">
                          <td className="flex sm:table-cell items-center justify-between p-0 sm:px-3 sm:py-2 font-medium text-slate-700 whitespace-nowrap">
                            <span>{item.label}</span>
                            <span className="sm:hidden">
                              {item.state === "match" ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Match
                                </span>
                              ) : item.state === "mismatch" ? (
                                <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                                  <AlertTriangle className="w-3.5 h-3.5" /> Differs
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </span>
                          </td>
                          <td className="block sm:table-cell p-0 sm:px-3 sm:py-2 text-slate-800 break-all">
                            <span className="sm:hidden text-[10px] uppercase tracking-wide text-slate-400 mr-1.5">Form:</span>
                            {item.formVal}
                          </td>
                          <td className="block sm:table-cell p-0 sm:px-3 sm:py-2 text-slate-800 break-all">
                            <span className="sm:hidden text-[10px] uppercase tracking-wide text-slate-400 mr-1.5">CampusBridge:</span>
                            {item.dbVal}
                          </td>
                          <td className="hidden sm:table-cell px-3 py-2 whitespace-nowrap">
                            {item.state === "match" ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Match
                              </span>
                            ) : item.state === "mismatch" ? (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5" /> Differs
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap gap-2">
                  {(v.verdict === "verified_match" || v.verdict === "matched_with_diffs") &&
                    formLinks.length > 0 && (
                      <Button
                        type="button"
                        className="text-xs px-3 py-1.5"
                        disabled={busy !== null}
                        onClick={() => handleSyncAllMatched(false)}
                      >
                        {busy === "sync-all-matched" ? "Syncing..." : "Sync Matched Students"}
                      </Button>
                    )}
                  {v.verdict === "roll_matched_email_differs" && formLinks.length > 0 && (
                    <Button
                      type="button"
                      className="text-xs px-3 py-1.5"
                      disabled={busy !== null}
                      onClick={() => handleSyncAllMatched(true)}
                    >
                      {busy === "sync-all-matched" ? "Syncing..." : "Match by Roll Number & Sync"}
                    </Button>
                  )}
                  {v.matchedStudent &&
                    v.fieldChecks.cgpa === "mismatch" &&
                    v.formInfo.cgpaNum !== null &&
                    v.verdict !== "already_synced" &&
                    v.verdict !== "ineligible" && (
                      <Button
                        type="button"
                        variant="secondary"
                        className="text-xs px-3 py-1.5"
                        disabled={busy !== null}
                        onClick={() => handleUpdateCgpaAndSync(v)}
                      >
                        {busy === "update-cgpa-sync"
                          ? "Updating..."
                          : `Update Roster CGPA (${v.formInfo.cgpaNum.toFixed(2)}) & Sync`}
                      </Button>
                    )}
                  {v.verdict === "unmatched" && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="text-xs px-3 py-1.5"
                      disabled={busy !== null}
                      onClick={() => openOnboardForm(v)}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {isOnboarding ? "Cancel Add to Roster" : "Add Student to Roster & Sync"}
                    </Button>
                  )}
                </div>

                {isOnboarding && (
                  <form
                    onSubmit={handleOnboardAndSync}
                    className="p-3.5 rounded-lg bg-teal-50/60 border border-teal-200 space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      Verify &amp; Add Student to CampusBridge Roster
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <FieldLabel>Full Name</FieldLabel>
                        <Input
                          required
                          value={onboardName}
                          onChange={(e) => setOnboardName(e.target.value)}
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel>Roll Number</FieldLabel>
                        <Input
                          required
                          value={onboardRoll}
                          onChange={(e) => setOnboardRoll(e.target.value)}
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel>Email</FieldLabel>
                        <Input
                          type="email"
                          required
                          value={onboardEmail}
                          onChange={(e) => setOnboardEmail(e.target.value)}
                          className="text-xs"
                        />
                      </div>
                      <div>
                        <FieldLabel>Current CGPA</FieldLabel>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          max="10"
                          required
                          value={onboardCgpa}
                          onChange={(e) => setOnboardCgpa(e.target.value)}
                          className="text-xs"
                        />
                      </div>
                      {departments.length > 0 && (
                        <div>
                          <FieldLabel>Department</FieldLabel>
                          <select
                            value={onboardDeptId}
                            onChange={(e) => setOnboardDeptId(e.target.value)}
                            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                          >
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.code} — {d.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {batches.length > 0 && (
                        <div>
                          <FieldLabel>Batch</FieldLabel>
                          <select
                            value={onboardBatchId}
                            onChange={(e) => setOnboardBatchId(e.target.value)}
                            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                          >
                            {batches.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.label ?? b.graduationYear}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                    <Button type="submit" disabled={busy !== null} className="text-xs">
                      {busy === "onboard-student" ? "Adding & Syncing..." : "Create Student & Sync Form"}
                    </Button>
                  </form>
                )}
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-200">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                  All Google Form Answers &amp; Attachments
                </div>
                <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 bg-white text-xs">
                  {Object.entries(r.answers).map(([k, val]) => (
                    <div
                      key={k}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1"
                    >
                      <span className="font-medium text-slate-600">{k}</span>
                      <span className="text-slate-900 break-all sm:text-right">
                        {val.startsWith("file:") ? (
                          <button
                            type="button"
                            onClick={() => onOpenResume(val.slice(5))}
                            className="font-medium text-[#04786E] hover:underline cursor-pointer"
                          >
                            View Bucket File
                          </button>
                        ) : /^https?:\/\//i.test(val) ? (
                          <a
                            href={val}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[#04786E] hover:underline"
                          >
                            Open Link
                          </a>
                        ) : (
                          val || "—"
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}
      </SlideOverDrawer>
    </div>
  );
}
