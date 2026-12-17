import { RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { DriveFormField } from "./DriveFormFieldBuilder.js";
import { RecruitmentKanbanBoard, type KanbanStage } from "./RecruitmentKanbanBoard.js";
import { Alert, Badge, Button, Card, EmptyState, FieldLabel, Input } from "./ui/primitives.js";
import { apiRequest, downloadAuthenticatedBinary } from "../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel } from "../lib/format.js";

export interface RegisteredApplicantRow {
  applicationId: string;
  studentId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  departmentCode?: string | null;
  departmentName?: string | null;
  branchCode?: string | null;
  batchLabel?: string | null;
  status: string;
  currentStageId: string | null;
  resumeFileId: string | null;
  photoFileId?: string | null;
  phone?: string | null;
  current_stage_name: string | null;
  currentCgpa: string | null;
  activeBacklogs: number | null;
  submission_source?: "google_form" | "app";
  customAnswers?: Record<string, string | number | boolean>;
  externalConfirmedAt?: string | null;
  externalConfirmationRef?: string | null;
}

export interface NotRegisteredCohortRow {
  studentId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  branchCode: string;
  batchLabel: string;
  currentCgpa: number;
  activeBacklogs: number;
  placementStatus: string;
  hasPrimaryResume: boolean;
  last_nudged_at?: string | null;
  nudges_last_24h?: number;
}

export interface IneligibleCohortRow {
  studentId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  branchCode: string;
  batchLabel: string;
  currentCgpa: number;
  activeBacklogs: number;
  placementStatus: string;
  unmetReasons: string[];
}

export interface GoogleFormResponseRow {
  response_id: string;
  form_link_id: string;
  form_title: string;
  submitted_at: string;
  respondent_email: string | null;
  identity_value: string | null;
  roll_number: string;
  full_name: string;
  department: string;
  batch_label?: string;
  cgpa: string;
  active_backlogs?: number | null;
  phone?: string;
  resume_url?: string | null;
  photo_url?: string | null;
  resume_file_id?: string | null;
  photo_file_id?: string | null;
  processing_status: string;
  unmet_reasons?: string[];
  application_id: string | null;
  application_status: string | null;
  student_id: string | null;
  answers: Record<string, string>;
}

interface GoogleFormLinkSummary {
  id: string;
  formId: string;
  formTitle: string;
  responderUri: string | null;
  lastSyncedAt: string | null;
}

export function DriveRegisteredStudentsPanel({
  drive,
  applicants,
  notRegistered,
  ineligibleStudents,
  busy,
  setBusy,
  onSuccess,
  onError,
  onReloadAll,
  onOpenResume,
}: {
  drive: {
    id: string;
    title: string;
    company_name: string;
    jobType: string;
    ctcMax: string | null;
    stipendMonthly: string | null;
    stages: KanbanStage[];
    formSchema?: DriveFormField[];
  };
  applicants: RegisteredApplicantRow[];
  notRegistered: NotRegisteredCohortRow[];
  ineligibleStudents: IneligibleCohortRow[];
  busy: string | null;
  setBusy: (b: string | null) => void;
  onSuccess: (msg: string) => void;
  onError: (err: unknown, fallback: string) => void;
  onReloadAll: () => Promise<void>;
  onOpenResume: (fileId: string) => void;
}) {
  const [subView, setSubView] = useState<"table" | "form_responses" | "kanban" | "not_registered" | "ineligible">(
    "table"
  );

  // Live filters across both app submissions and Google Form responses
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [batchFilter, setBatchFilter] = useState("all");
  const [minCgpaFilter, setMinCgpaFilter] = useState("");
  const [maxBacklogsFilter, setMaxBacklogsFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "app" | "google_form">("all");
  const [stageFilter, setStageFilter] = useState("all");

  // Google Form responses for this drive (includes matched + unmatched responses)
  const [formLinks, setFormLinks] = useState<GoogleFormLinkSummary[]>([]);
  const [formResponses, setFormResponses] = useState<GoogleFormResponseRow[]>([]);
  const [formLiveError, setFormLiveError] = useState<string | null>(null);
  const [loadingForms, setLoadingForms] = useState(false);

  // Bulk stage & offer actions
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [targetStageId, setTargetStageId] = useState<string>(drive.stages[0]?.id ?? "");
  const [stageOutcome, setStageOutcome] = useState<"passed" | "failed" | "on_hold">("passed");
  const [showOfferConfirm, setShowOfferConfirm] = useState(false);
  const [offerType, setOfferType] = useState(
    drive.jobType === "internship" || drive.jobType === "internship_plus_ppo" ? drive.jobType : "fte"
  );
  const [offerCtc, setOfferCtc] = useState(drive.ctcMax ?? "");
  const [offerStipend, setOfferStipend] = useState(drive.stipendMonthly ?? "");
  const [offerJoiningDate, setOfferJoiningDate] = useState("");

  // Inline Edit Modal for Registered Candidate Data
  const [editingApp, setEditingApp] = useState<RegisteredApplicantRow | null>(null);
  const [editCgpa, setEditCgpa] = useState("");
  const [editBacklogs, setEditBacklogs] = useState("0");
  const [editAnswers, setEditAnswers] = useState<Record<string, string | number | boolean>>({});
  const [editExtConfirmed, setEditExtConfirmed] = useState(false);
  const [editExtRef, setEditExtRef] = useState("");
  const [nudgeMessage, setNudgeMessage] = useState("");

  useEffect(() => {
    setSelectedAppIds([]);
    setTargetStageId(drive.stages[0]?.id ?? "");
    setOfferType(drive.jobType === "internship" || drive.jobType === "internship_plus_ppo" ? drive.jobType : "fte");
    setOfferCtc(drive.ctcMax ?? "");
    setOfferStipend(drive.stipendMonthly ?? "");
    setEditingApp(null);
  }, [drive.id, drive.stages, drive.jobType, drive.ctcMax, drive.stipendMonthly]);

  const loadFormResponses = useCallback(() => {
    setLoadingForms(true);
    apiRequest<{
      data: {
        links: GoogleFormLinkSummary[];
        responses: GoogleFormResponseRow[];
        live_error: string | null;
        auto_synced_stats?: { created: number; updated_existing: number } | null;
      };
    }>(`/api/v1/integrations/drives/${drive.id}/form-responses`)
      .then((res) => {
        setFormLinks(res.data.links ?? []);
        setFormResponses(res.data.responses ?? []);
        setFormLiveError(res.data.live_error ?? null);
        if (
          res.data.auto_synced_stats &&
          (res.data.auto_synced_stats.created > 0 || res.data.auto_synced_stats.updated_existing > 0)
        ) {
          void onReloadAll();
        }
      })
      .catch(() => {
        setFormLinks([]);
        setFormResponses([]);
      })
      .finally(() => setLoadingForms(false));
  }, [drive.id, onReloadAll]);

  useEffect(() => {
    loadFormResponses();
  }, [loadFormResponses]);

  const deptOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of applicants) {
      const code = a.departmentCode || a.branchCode;
      if (code) set.add(code);
    }
    for (const r of formResponses) {
      if (r.department && r.department !== "—") set.add(r.department);
    }
    for (const s of notRegistered) {
      if (s.branchCode) set.add(s.branchCode);
    }
    for (const s of ineligibleStudents) {
      if (s.branchCode) set.add(s.branchCode);
    }
    return Array.from(set).sort();
  }, [applicants, formResponses, notRegistered, ineligibleStudents]);

  const batchOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of applicants) {
      if (a.batchLabel) set.add(a.batchLabel);
    }
    for (const r of formResponses) {
      if (r.batch_label && r.batch_label !== "—") set.add(r.batch_label);
    }
    for (const s of notRegistered) {
      if (s.batchLabel) set.add(s.batchLabel);
    }
    for (const s of ineligibleStudents) {
      if (s.batchLabel) set.add(s.batchLabel);
    }
    return Array.from(set).sort();
  }, [applicants, formResponses, notRegistered, ineligibleStudents]);

  const minCgpaNum = minCgpaFilter ? Number(minCgpaFilter) : null;
  const maxBacklogsNum = maxBacklogsFilter !== "" ? Number(maxBacklogsFilter) : null;
  const searchLower = search.trim().toLowerCase();

  const filteredApplicants = useMemo(() => {
    return applicants.filter((a) => {
      if (searchLower) {
        const hay = `${a.fullName} ${a.rollNumber} ${a.email}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      if (deptFilter !== "all") {
        const code = (a.departmentCode || a.branchCode || "").toLowerCase();
        if (code !== deptFilter.toLowerCase()) return false;
      }
      if (batchFilter !== "all") {
        if ((a.batchLabel ?? "").toLowerCase() !== batchFilter.toLowerCase()) return false;
      }
      if (minCgpaNum !== null && !Number.isNaN(minCgpaNum)) {
        if (Number(a.currentCgpa ?? 0) < minCgpaNum) return false;
      }
      if (maxBacklogsNum !== null && !Number.isNaN(maxBacklogsNum)) {
        if ((a.activeBacklogs ?? 0) > maxBacklogsNum) return false;
      }
      if (sourceFilter !== "all") {
        const src = a.submission_source ?? "app";
        if (src !== sourceFilter) return false;
      }
      if (stageFilter !== "all") {
        if (stageFilter.startsWith("status:")) {
          if (a.status !== stageFilter.slice("status:".length)) return false;
        } else if (a.currentStageId !== stageFilter) {
          return false;
        }
      }
      return true;
    });
  }, [applicants, searchLower, deptFilter, batchFilter, minCgpaNum, maxBacklogsNum, sourceFilter, stageFilter]);

  const filteredFormResponses = useMemo(() => {
    return formResponses.filter((r) => {
      if (searchLower) {
        const hay = `${r.full_name} ${r.roll_number} ${r.respondent_email ?? ""} ${r.identity_value ?? ""}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      if (deptFilter !== "all" && r.department.toLowerCase() !== deptFilter.toLowerCase()) {
        return false;
      }
      if (batchFilter !== "all" && (r.batch_label ?? "").toLowerCase() !== batchFilter.toLowerCase()) {
        return false;
      }
      if (minCgpaNum !== null && !Number.isNaN(minCgpaNum)) {
        const parsed = Number(r.cgpa);
        if (!r.cgpa || Number.isNaN(parsed) || parsed < minCgpaNum) return false;
      }
      if (maxBacklogsNum !== null && !Number.isNaN(maxBacklogsNum)) {
        if (r.active_backlogs === null || r.active_backlogs === undefined || r.active_backlogs > maxBacklogsNum) {
          return false;
        }
      }
      return true;
    });
  }, [formResponses, searchLower, deptFilter, batchFilter, minCgpaNum, maxBacklogsNum]);

  const filteredNotRegistered = useMemo(() => {
    return notRegistered.filter((s) => {
      if (searchLower && !`${s.fullName} ${s.rollNumber} ${s.email}`.toLowerCase().includes(searchLower)) return false;
      if (deptFilter !== "all" && s.branchCode.toLowerCase() !== deptFilter.toLowerCase()) return false;
      if (batchFilter !== "all" && s.batchLabel.toLowerCase() !== batchFilter.toLowerCase()) return false;
      if (minCgpaNum !== null && !Number.isNaN(minCgpaNum) && s.currentCgpa < minCgpaNum) return false;
      if (maxBacklogsNum !== null && !Number.isNaN(maxBacklogsNum) && s.activeBacklogs > maxBacklogsNum) return false;
      return true;
    });
  }, [notRegistered, searchLower, deptFilter, batchFilter, minCgpaNum, maxBacklogsNum]);

  const filteredIneligible = useMemo(() => {
    return ineligibleStudents.filter((s) => {
      if (searchLower && !`${s.fullName} ${s.rollNumber} ${s.email}`.toLowerCase().includes(searchLower)) return false;
      if (deptFilter !== "all" && s.branchCode.toLowerCase() !== deptFilter.toLowerCase()) return false;
      if (batchFilter !== "all" && s.batchLabel.toLowerCase() !== batchFilter.toLowerCase()) return false;
      if (minCgpaNum !== null && !Number.isNaN(minCgpaNum) && s.currentCgpa < minCgpaNum) return false;
      if (maxBacklogsNum !== null && !Number.isNaN(maxBacklogsNum) && s.activeBacklogs > maxBacklogsNum) return false;
      return true;
    });
  }, [ineligibleStudents, searchLower, deptFilter, batchFilter, minCgpaNum, maxBacklogsNum]);

  const unmatchedFormCount = formResponses.filter((r) => r.processing_status === "unmatched").length;

  async function handleSyncGoogleForm() {
    const primaryLink = formLinks[0];
    if (!primaryLink || busy) return;
    setBusy("sync-form");
    try {
      const res = await apiRequest<{ data: { total_fetched: number; matched: number; created: number; skipped: number } }>(
        `/api/v1/integrations/google/forms/links/${primaryLink.id}/sync`,
        { method: "POST" }
      );
      onSuccess(
        `Synced ${res.data.total_fetched} Google Form response(s): ${res.data.matched} matched, ${res.data.created} registered, ${res.data.skipped} skipped.`
      );
      await onReloadAll();
      loadFormResponses();
    } catch (err) {
      onError(err, "Failed to sync Google Form responses.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAdvanceStage() {
    if (busy || selectedAppIds.length === 0 || !targetStageId) return;
    setBusy("stage");
    try {
      const res = await apiRequest<{ data: { updated_count: number; status: string } }>(
        `/api/v1/applications/drives/${drive.id}/stages/advance`,
        {
          method: "POST",
          body: JSON.stringify({
            application_ids: selectedAppIds,
            target_stage_id: targetStageId,
            outcome: stageOutcome,
          }),
        }
      );
      onSuccess(`Updated ${res.data.updated_count} applicant(s) -> ${formatLabel(res.data.status)}.`);
      setSelectedAppIds([]);
      await onReloadAll();
    } catch (err) {
      onError(err, "Stage update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmOffers(e: FormEvent) {
    e.preventDefault();
    if (busy || selectedAppIds.length === 0) return;
    setBusy("offers");
    try {
      const res = await apiRequest<{ data: { confirmed_count: number } }>(
        `/api/v1/offers/drives/${drive.id}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({
            application_ids: selectedAppIds,
            offer_type: offerType,
            ctc_amount: offerCtc ? Number(offerCtc) : undefined,
            stipend_amount: offerStipend ? Number(offerStipend) : undefined,
            joining_date: offerJoiningDate || undefined,
          }),
        }
      );
      onSuccess(`Confirmed & released ${res.data.confirmed_count} official offer(s) and updated student standing.`);
      setSelectedAppIds([]);
      setShowOfferConfirm(false);
      await onReloadAll();
    } catch (err) {
      onError(err, "Offer confirmation failed.");
    } finally {
      setBusy(null);
    }
  }

  function startEditingApplicant(a: RegisteredApplicantRow) {
    setEditingApp(a);
    setEditCgpa(a.currentCgpa ?? "0.00");
    setEditBacklogs(String(a.activeBacklogs ?? 0));
    setEditAnswers({ ...(a.customAnswers ?? {}) });
    setEditExtConfirmed(Boolean(a.externalConfirmedAt));
    setEditExtRef(a.externalConfirmationRef ?? "");
  }

  async function handleSaveCandidateEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingApp || busy) return;
    setBusy("edit-candidate");
    try {
      await Promise.all([
        apiRequest(`/api/v1/students/${editingApp.studentId}/academics`, {
          method: "PATCH",
          body: JSON.stringify({
            current_cgpa: Number(editCgpa || 0),
            active_backlogs: Number.parseInt(editBacklogs || "0", 10),
          }),
        }),
        apiRequest(`/api/v1/applications/${editingApp.applicationId}`, {
          method: "PATCH",
          body: JSON.stringify({
            custom_answers: editAnswers,
            external_confirmed: editExtConfirmed,
            external_confirmation_ref: editExtRef.trim() || null,
          }),
        }),
      ]);
      onSuccess(`Saved updates for ${editingApp.fullName} (${editingApp.rollNumber}).`);
      setEditingApp(null);
      await onReloadAll();
      loadFormResponses();
    } catch (err) {
      onError(err, "Failed to update candidate record.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Clean Two-Tier Toolbar: View Tabs + Actions, then Filter Strip */}
      <Card className="p-4 space-y-3 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "table", label: `Registered (${filteredApplicants.length})` },
                { id: "form_responses", label: `Google Form Responses (${filteredFormResponses.length})` },
                { id: "kanban", label: `Kanban Rounds (${filteredApplicants.length})` },
                { id: "not_registered", label: `Eligible — Not Registered (${filteredNotRegistered.length})` },
                { id: "ineligible", label: `Ineligible (${filteredIneligible.length})` },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSubView(v.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition ${
                  subView === v.id ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(search ||
              deptFilter !== "all" ||
              batchFilter !== "all" ||
              minCgpaFilter ||
              maxBacklogsFilter !== "" ||
              sourceFilter !== "all" ||
              stageFilter !== "all") && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSearch("");
                  setDeptFilter("all");
                  setBatchFilter("all");
                  setMinCgpaFilter("");
                  setMaxBacklogsFilter("");
                  setSourceFilter("all");
                  setStageFilter("all");
                }}
              >
                Clear Filters
              </Button>
            )}
            {formLinks.length > 0 && (
              <Button type="button" variant="secondary" disabled={busy !== null} onClick={handleSyncGoogleForm}>
                <RefreshCw className={`w-3.5 h-3.5 ${busy === "sync-form" ? "animate-spin" : ""}`} />
                {busy === "sync-form" ? "Syncing..." : "Sync Google Form"}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              disabled={busy !== null}
              onClick={async () => {
                if (busy) return;
                setBusy("pdf-export");
                try {
                  const slug = drive.company_name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
                  await downloadAuthenticatedBinary(`/api/v1/drives/${drive.id}/report.pdf`, `${slug}-drive-report.pdf`);
                } catch (err) {
                  onError(err, "Failed to download drive PDF report.");
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "pdf-export" ? "Generating PDF..." : "Export Drive PDF"}
            </Button>
            {filteredApplicants.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  downloadCsv(
                    `${drive.company_name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-registered.csv`,
                    ["Roll No", "Name", "Email", "Department", "Batch", "CGPA", "Backlogs", "Source", "Stage", "Status"],
                    filteredApplicants.map((a) => [
                      a.rollNumber,
                      a.fullName,
                      a.email,
                      a.departmentCode || a.branchCode || "",
                      a.batchLabel || "",
                      a.currentCgpa ?? "0.00",
                      String(a.activeBacklogs ?? 0),
                      a.submission_source === "google_form" ? "Google Form" : "CampusSphere App",
                      a.current_stage_name ?? "Registered",
                      a.status,
                    ])
                  )
                }
              >
                Export CSV
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, roll, email..."
              className="pl-8 text-xs"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            aria-label="Filter by department"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="all">All Departments</option>
            {deptOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            aria-label="Filter by graduation year or batch"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="all">All Batches / Years</option>
            {batchOptions.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <select
            value={minCgpaFilter}
            onChange={(e) => setMinCgpaFilter(e.target.value)}
            aria-label="Filter by minimum CGPA"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="">Any CGPA</option>
            <option value="6">CGPA 6.0+</option>
            <option value="6.5">CGPA 6.5+</option>
            <option value="7">CGPA 7.0+</option>
            <option value="7.5">CGPA 7.5+</option>
            <option value="8">CGPA 8.0+</option>
            <option value="8.5">CGPA 8.5+</option>
            <option value="9">CGPA 9.0+</option>
          </select>
          <select
            value={maxBacklogsFilter}
            onChange={(e) => setMaxBacklogsFilter(e.target.value)}
            aria-label="Filter by active backlogs"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="">Any Backlogs</option>
            <option value="0">0 Backlogs Only</option>
            <option value="1">Max 1 Backlog</option>
            <option value="2">Max 2 Backlogs</option>
            <option value="3">Max 3 Backlogs</option>
          </select>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as "all" | "app" | "google_form")}
            aria-label="Filter by submission source"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="all">All Sources</option>
            <option value="app">CampusSphere App</option>
            <option value="google_form">Google Form</option>
          </select>
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            aria-label="Filter by stage or status"
            className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
          >
            <option value="all">All Stages &amp; Statuses</option>
            {drive.stages.map((st) => (
              <option key={st.id} value={st.id}>
                Stage {st.sequenceOrder}: {st.stageName}
              </option>
            ))}
            <option value="status:selected">Status: Selected</option>
            <option value="status:rejected">Status: Rejected</option>
            <option value="status:withdrawn">Status: Withdrawn</option>
          </select>
        </div>

        {formLinks.length > 0 && (
          <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-1">
            <span>
              Linked Google Form auto-syncs into Registered Students and mirrors updates to your connected Google Sheet.
            </span>
            {formLinks[0]?.lastSyncedAt && (
              <span>Last synced: {formatDateTime(formLinks[0].lastSyncedAt)}</span>
            )}
          </div>
        )}
      </Card>

      {unmatchedFormCount > 0 && subView !== "form_responses" && (
        <Alert tone="info">
          {unmatchedFormCount} Google Form submission(s) could not automatically match an existing student profile yet.{" "}
          <button
            type="button"
            onClick={() => setSubView("form_responses")}
            className="font-semibold underline cursor-pointer"
          >
            Inspect Google Form Responses ({formResponses.length})
          </button>
        </Alert>
      )}

      {/* Bulk Stage / Official Offer Bar */}
      {(subView === "table" || subView === "kanban") && filteredApplicants.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-md bg-white border border-slate-200">
          <div className="text-xs text-slate-600">
            <span className="font-semibold text-slate-900">{selectedAppIds.length}</span> candidate(s) selected
            {selectedAppIds.length === 0 ? " — select rows below to update round or confirm offers" : ""}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={targetStageId}
              onChange={(e) => setTargetStageId(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
            >
              {drive.stages.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.sequenceOrder}. {st.stageName}
                </option>
              ))}
            </select>
            <select
              value={stageOutcome}
              onChange={(e) => setStageOutcome(e.target.value as "passed" | "failed" | "on_hold")}
              className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
            >
              <option value="passed">Passed</option>
              <option value="failed">Rejected</option>
              <option value="on_hold">On Hold</option>
            </select>
            <Button
              type="button"
              variant="secondary"
              disabled={busy !== null || selectedAppIds.length === 0}
              onClick={handleAdvanceStage}
            >
              {busy === "stage" ? "Updating..." : `Update Stage (${selectedAppIds.length})`}
            </Button>
            <Button
              type="button"
              disabled={busy !== null || selectedAppIds.length === 0}
              onClick={() => setShowOfferConfirm((v) => !v)}
            >
              Confirm Official Offers ({selectedAppIds.length})
            </Button>
          </div>
        </div>
      )}

      {showOfferConfirm && selectedAppIds.length > 0 && (
        <form onSubmit={handleConfirmOffers} className="p-4 rounded-md bg-emerald-50/70 border border-emerald-200 space-y-3">
          <div className="text-sm font-semibold text-emerald-950">
            Confirm Official Offer ({selectedAppIds.length} selected)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel>Offer Type</FieldLabel>
              <select
                value={offerType}
                onChange={(e) => setOfferType(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="fte">Full-Time (FTE)</option>
                <option value="internship">Internship</option>
                <option value="internship_plus_ppo">Internship + PPO</option>
              </select>
            </div>
            <div>
              <FieldLabel>Confirmed CTC (INR / year)</FieldLabel>
              <Input type="number" step="1000" value={offerCtc} onChange={(e) => setOfferCtc(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Monthly Stipend (optional)</FieldLabel>
              <Input type="number" step="500" value={offerStipend} onChange={(e) => setOfferStipend(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Joining Date (optional)</FieldLabel>
              <Input type="date" value={offerJoiningDate} onChange={(e) => setOfferJoiningDate(e.target.value)} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy !== null}>
              {busy === "offers" ? "Confirming..." : "Confirm & Lock Official Offers"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setShowOfferConfirm(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Inline Candidate Data Edit Form */}
      {editingApp && (
        <form onSubmit={handleSaveCandidateEdit} className="p-4 rounded-md bg-blue-50/60 border border-blue-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Edit Registered Student: {editingApp.fullName} ({editingApp.rollNumber})
              </h4>
              <p className="text-xs text-slate-500">
                Update academic standing, registration answers, or external portal confirmation (all edits are audit logged).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditingApp(null)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <FieldLabel>Current CGPA</FieldLabel>
              <Input
                type="number"
                step="0.01"
                min="0"
                max="10"
                required
                value={editCgpa}
                onChange={(e) => setEditCgpa(e.target.value)}
              />
            </div>
            <div>
              <FieldLabel>Active Backlogs</FieldLabel>
              <Input
                type="number"
                min="0"
                max="50"
                required
                value={editBacklogs}
                onChange={(e) => setEditBacklogs(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 flex flex-col justify-end gap-1">
              <label className="flex items-center gap-2 text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={editExtConfirmed}
                  onChange={(e) => setEditExtConfirmed(e.target.checked)}
                />
                External Form Confirmed
              </label>
              <Input
                value={editExtRef}
                onChange={(e) => setEditExtRef(e.target.value)}
                placeholder="Confirmation Ref (optional)"
              />
            </div>
          </div>

          {(drive.formSchema?.length ?? 0) > 0 || Object.keys(editAnswers).length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-blue-200/70">
              {(drive.formSchema ?? []).map((f) => {
                const opts = f.options ?? [];
                return (
                  <div key={f.id}>
                    <FieldLabel>{f.label}</FieldLabel>
                    {(f.type === "radio" || f.type === "select") && opts.length > 0 ? (
                      <select
                        value={String(editAnswers[f.key] ?? "")}
                        onChange={(e) => setEditAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                      >
                        <option value="">Select...</option>
                        {opts.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : f.type === "file" ? (
                      <div className="flex items-center gap-2">
                        {String(editAnswers[f.key] ?? "").startsWith("file:") && (
                          <button
                            type="button"
                            onClick={() => onOpenResume(String(editAnswers[f.key]).slice(5))}
                            className="text-xs font-medium text-blue-900 hover:underline shrink-0 cursor-pointer"
                          >
                            View File
                          </button>
                        )}
                        <Input
                          value={String(editAnswers[f.key] ?? "")}
                          onChange={(e) => setEditAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                          placeholder="file:<id> or Drive URL"
                        />
                      </div>
                    ) : f.type === "date" ? (
                      <Input
                        type="date"
                        value={String(editAnswers[f.key] ?? "")}
                        onChange={(e) => setEditAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      />
                    ) : (
                      <Input
                        value={
                          typeof editAnswers[f.key] === "boolean"
                            ? editAnswers[f.key]
                              ? "Yes"
                              : "No"
                            : String(editAnswers[f.key] ?? "")
                        }
                        onChange={(e) => setEditAnswers((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      />
                    )}
                  </div>
                );
              })}
              {Object.keys(editAnswers)
                .filter(
                  (k) =>
                    k !== "photo_file_id" &&
                    !k.endsWith("_source_url") &&
                    !(drive.formSchema ?? []).some((f) => f.key === k)
                )
                .map((k) => (
                  <div key={k}>
                    <FieldLabel>{formatLabel(k)}</FieldLabel>
                    <Input
                      value={String(editAnswers[k] ?? "")}
                      onChange={(e) => setEditAnswers((prev) => ({ ...prev, [k]: e.target.value }))}
                    />
                  </div>
                ))}
            </div>
          ) : null}

          <div className="flex gap-2">
            <Button type="submit" disabled={busy !== null}>
              {busy === "edit-candidate" ? "Saving..." : "Save Student Changes"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setEditingApp(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Sub-view 1: Unified Registered Students Table */}
      {subView === "table" &&
        (filteredApplicants.length === 0 ? (
          <EmptyState
            title={applicants.length === 0 ? "No registered students yet" : "No students match these filters"}
            description={
              formResponses.length > 0
                ? `${formResponses.length} response(s) are available under "Google Form Responses" — open that tab to view unmatched submissions.`
                : "Students appear here as soon as they Auto-Apply or submit the Drive Google Form."
            }
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-md bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2.5 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all filtered students"
                      checked={
                        filteredApplicants.length > 0 &&
                        filteredApplicants.every((a) => selectedAppIds.includes(a.applicationId))
                      }
                      onChange={(e) =>
                        setSelectedAppIds(
                          e.target.checked ? filteredApplicants.map((a) => a.applicationId) : []
                        )
                      }
                    />
                  </th>
                  <th className="px-3 py-2.5">Roll No</th>
                  <th className="px-3 py-2.5">Student</th>
                  <th className="px-3 py-2.5">Dept / Batch</th>
                  <th className="px-3 py-2.5">CGPA / Backlogs</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5">Stage &amp; Status</th>
                  <th className="px-3 py-2.5">Answers</th>
                  <th className="px-3 py-2.5">Resume &amp; Photo</th>
                  <th className="px-3 py-2.5">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredApplicants.map((a) => {
                  const checked = selectedAppIds.includes(a.applicationId);
                  return (
                    <tr key={a.applicationId} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedAppIds((prev) =>
                              e.target.checked
                                ? [...prev, a.applicationId]
                                : prev.filter((id) => id !== a.applicationId)
                            )
                          }
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs">{a.rollNumber}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{a.fullName}</div>
                        <div className="text-xs text-slate-500">{a.email}</div>
                        {a.phone && <div className="text-xs text-slate-500">{a.phone}</div>}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-700">
                        {a.departmentCode || a.branchCode || "—"}
                        {a.batchLabel ? ` · ${a.batchLabel}` : ""}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs tabular-nums">
                        <span className="font-semibold text-slate-900">{a.currentCgpa ?? "0.00"}</span>
                        {" / "}
                        <span className="text-slate-600">{a.activeBacklogs ?? 0}</span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <Badge tone={a.submission_source === "google_form" ? "info" : "neutral"}>
                          {a.submission_source === "google_form" ? "Google Form" : "CampusSphere App"}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-xs whitespace-nowrap">
                        <div className="text-slate-800 font-medium mb-0.5">{a.current_stage_name ?? "Registered"}</div>
                        <Badge tone={a.status === "selected" ? "success" : a.status === "rejected" ? "danger" : "info"}>
                          {formatLabel(a.status)}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-600 max-w-xs space-y-0.5">
                        {a.externalConfirmedAt && <Badge tone="success">Ext Confirmed</Badge>}
                        {a.customAnswers &&
                          Object.entries(a.customAnswers)
                            .filter(([k]) => k !== "photo_file_id" && !k.endsWith("_source_url"))
                            .slice(0, 3)
                            .map(([k, v]) => {
                            const strVal = String(v ?? "");
                            return (
                              <div key={k} className="truncate">
                                <span className="font-medium text-slate-700">{formatLabel(k)}:</span>{" "}
                                {typeof v === "boolean" ? (
                                  v ? "Yes" : "No"
                                ) : strVal.startsWith("file:") ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenResume(strVal.slice(5))}
                                    className="font-medium text-blue-900 hover:underline cursor-pointer"
                                  >
                                    View File
                                  </button>
                                ) : /^https?:\/\//i.test(strVal) ? (
                                  <a
                                    href={strVal}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-medium text-blue-900 hover:underline"
                                  >
                                    Open File
                                  </a>
                                ) : (
                                  strVal
                                )}
                              </div>
                            );
                          })}
                        {!a.externalConfirmedAt &&
                          (!a.customAnswers || Object.keys(a.customAnswers).length === 0) &&
                          "—"}
                      </td>
                      <td className="px-3 py-3 text-xs space-y-1 whitespace-nowrap">
                        {a.resumeFileId ? (
                          <div>
                            <button
                              type="button"
                              onClick={() => onOpenResume(a.resumeFileId!)}
                              className="font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              View Resume PDF
                            </button>
                          </div>
                        ) : typeof a.customAnswers?.resume_url === "string" && a.customAnswers.resume_url ? (
                          <div>
                            <a
                              href={a.customAnswers.resume_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-blue-900 hover:underline"
                            >
                              Resume Link
                            </a>
                          </div>
                        ) : (
                          <div className="text-slate-400">No Resume</div>
                        )}
                        {a.photoFileId ? (
                          <div>
                            <button
                              type="button"
                              onClick={() => onOpenResume(a.photoFileId!)}
                              className="font-medium text-emerald-800 hover:underline cursor-pointer"
                            >
                              View Photo
                            </button>
                          </div>
                        ) : typeof a.customAnswers?.photo_url === "string" && a.customAnswers.photo_url ? (
                          <div>
                            <a
                              href={a.customAnswers.photo_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-emerald-800 hover:underline"
                            >
                              Photo Link
                            </a>
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <Button type="button" variant="secondary" onClick={() => startEditingApplicant(a)}>
                          Edit
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}

      {/* Sub-view 2: Live Google Form Responses (matched + unmatched) */}
      {subView === "form_responses" && (
        <div className="space-y-3">
          {formLiveError && <Alert tone="info">{formLiveError}</Alert>}
          {loadingForms && formResponses.length === 0 ? (
            <Card className="p-6 text-center text-sm text-slate-500">Loading Google Form responses...</Card>
          ) : filteredFormResponses.length === 0 ? (
            <EmptyState
              title="No Google Form responses recorded"
              description={
                formLinks.length === 0
                  ? "Generate or link a Google Form in the Google Form & Sheets tab."
                  : "Once students fill the Google Form link, all submissions (both matched and unmatched) appear here."
              }
            />
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-md bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Student / Email / Phone</th>
                    <th className="px-3 py-2.5">Roll No</th>
                    <th className="px-3 py-2.5">Dept / Batch</th>
                    <th className="px-3 py-2.5">CGPA</th>
                    <th className="px-3 py-2.5">Submitted</th>
                    <th className="px-3 py-2.5">Sync Status</th>
                    <th className="px-3 py-2.5">Files &amp; Answers</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredFormResponses.map((r) => (
                    <tr key={`${r.form_link_id}-${r.response_id}`}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{r.full_name}</div>
                        <div className="text-xs text-slate-500">{r.identity_value || r.respondent_email || "—"}</div>
                        {r.phone && <div className="text-xs text-slate-500">{r.phone}</div>}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{r.roll_number}</td>
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                        {r.department}
                        {r.batch_label && r.batch_label !== "—" ? ` · ${r.batch_label}` : ""}
                      </td>
                      <td className="px-3 py-2.5 text-xs tabular-nums whitespace-nowrap">{r.cgpa || "—"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(r.submitted_at)}</td>
                      <td className="px-3 py-2.5 space-y-1">
                        <Badge
                          tone={
                            r.processing_status === "processed"
                              ? "success"
                              : r.processing_status === "unmatched"
                                ? "warn"
                                : "danger"
                          }
                        >
                          {r.processing_status === "processed"
                            ? "Registered"
                            : r.processing_status === "unmatched"
                              ? "Unmatched Email/Roll"
                              : r.processing_status === "pending_sync"
                                ? "Ready to Sync"
                                : "Ineligible / Skipped"}
                        </Badge>
                        {r.unmet_reasons && r.unmet_reasons.length > 0 && (
                          <div className="text-[11px] text-rose-700">{r.unmet_reasons.join(" • ")}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600 max-w-sm space-y-0.5">
                        <div className="flex flex-wrap gap-2">
                          {r.resume_file_id ? (
                            <button
                              type="button"
                              onClick={() => onOpenResume(r.resume_file_id!)}
                              className="text-blue-900 underline font-medium cursor-pointer"
                            >
                              View Resume PDF
                            </button>
                          ) : null}
                          {r.resume_url && (
                            <a href={r.resume_url} target="_blank" rel="noopener noreferrer" className="text-slate-600 underline">
                              {r.resume_file_id ? "Drive Link" : "Resume URL"}
                            </a>
                          )}
                          {r.photo_file_id ? (
                            <button
                              type="button"
                              onClick={() => onOpenResume(r.photo_file_id!)}
                              className="text-emerald-800 underline font-medium cursor-pointer"
                            >
                              View Photo
                            </button>
                          ) : null}
                          {r.photo_url && (
                            <a href={r.photo_url} target="_blank" rel="noopener noreferrer" className="text-slate-600 underline">
                              {r.photo_file_id ? "Drive Photo" : "Photo URL"}
                            </a>
                          )}
                        </div>
                        {Object.entries(r.answers).map(([k, v]) => (
                          <div key={k} className="truncate">
                            <span className="font-medium text-slate-700">{k}:</span>{" "}
                            {v.startsWith("file:") ? (
                              <button
                                type="button"
                                onClick={() => onOpenResume(v.slice(5))}
                                className="font-medium text-blue-900 hover:underline cursor-pointer"
                              >
                                View Bucket File
                              </button>
                            ) : /^https?:\/\//i.test(v) ? (
                              <a href={v} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-900 hover:underline">
                                Open Link
                              </a>
                            ) : (
                              v
                            )}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-view 3: Kanban Rounds */}
      {subView === "kanban" && (
        <RecruitmentKanbanBoard
          driveId={drive.id}
          stages={drive.stages}
          applicants={filteredApplicants}
          canEditStages={true}
          selectedAppIds={selectedAppIds}
          onToggleSelect={(appId) =>
            setSelectedAppIds((prev) =>
              prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
            )
          }
          onOpenResume={onOpenResume}
          onRefresh={onReloadAll}
          onNotice={onSuccess}
          onError={onError}
        />
      )}

      {/* Sub-view 4: Eligible — Not Registered */}
      {subView === "not_registered" &&
        (filteredNotRegistered.length === 0 ? (
          <EmptyState
            title="No pending eligible registrations"
            description="No eligible unregistered students match your current filter."
          />
        ) : (
          <div className="space-y-3">
            <div className="p-3 rounded-md border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center gap-2.5">
              <Input
                value={nudgeMessage}
                onChange={(e) => setNudgeMessage(e.target.value)}
                placeholder="Optional custom note (e.g. Upload resume and apply before 6 PM)..."
                className="flex-1 text-xs bg-white"
              />
              <Button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  if (busy) return;
                  setBusy("nudge-unregistered");
                  try {
                    const res = await apiRequest<{
                      data: {
                        nudged_count: number;
                        emails_sent: number;
                        emails_queued_or_skipped: number;
                        skipped_rate_limited: number;
                        daily_cap: number;
                      };
                    }>(`/api/v1/drives/${drive.id}/nudge-unregistered`, {
                      method: "POST",
                      body: JSON.stringify({
                        student_ids: filteredNotRegistered.map((s) => s.studentId),
                        custom_message: nudgeMessage.trim() || undefined,
                      }),
                    });
                    setNudgeMessage("");
                    onSuccess(
                      `Nudged ${res.data.nudged_count} eligible student(s) (${res.data.emails_sent} email sent; ${res.data.skipped_rate_limited} skipped by ${res.data.daily_cap}/day cap).`
                    );
                    await onReloadAll();
                  } catch (err) {
                    onError(err, "Failed to nudge unregistered students.");
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {busy === "nudge-unregistered"
                  ? "Sending Nudges..."
                  : `Send Nudge Email (${filteredNotRegistered.length})`}
              </Button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-3 py-2.5">Roll No</th>
                    <th className="px-3 py-2.5">Eligible Student</th>
                    <th className="px-3 py-2.5">Branch / Batch</th>
                    <th className="px-3 py-2.5">CGPA / Backlogs</th>
                    <th className="px-3 py-2.5">Resume</th>
                    <th className="px-3 py-2.5">24h Nudges</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredNotRegistered.map((s) => (
                    <tr key={s.studentId}>
                      <td className="px-3 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{s.fullName}</div>
                        <div className="text-xs text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        {s.branchCode} &bull; {s.batchLabel}
                      </td>
                      <td className="px-3 py-2.5 text-xs tabular-nums">
                        {s.currentCgpa.toFixed(2)} CGPA &bull; {s.activeBacklogs} backlogs
                      </td>
                      <td className="px-3 py-2.5 text-xs">
                        {s.hasPrimaryResume ? (
                          <Badge tone="success">Ready</Badge>
                        ) : (
                          <Badge tone="warn">No Resume</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">
                        <span className="tabular-nums font-medium">{s.nudges_last_24h ?? 0} today</span>
                        {s.last_nudged_at && (
                          <div className="text-[11px] text-slate-400">Last: {formatDateTime(s.last_nudged_at)}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

      {/* Sub-view 5: Ineligible Cohort */}
      {subView === "ineligible" &&
        (filteredIneligible.length === 0 ? (
          <EmptyState title="No ineligible students" />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-md bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2.5">Roll No</th>
                  <th className="px-3 py-2.5">Student</th>
                  <th className="px-3 py-2.5">Branch / Batch</th>
                  <th className="px-3 py-2.5">CGPA / Backlogs</th>
                  <th className="px-3 py-2.5">Unmet Criteria</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredIneligible.map((s) => (
                  <tr key={s.studentId}>
                    <td className="px-3 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900">{s.fullName}</div>
                      <div className="text-xs text-slate-500">{s.email}</div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {s.branchCode} &bull; {s.batchLabel}
                    </td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      {s.currentCgpa.toFixed(2)} CGPA &bull; {s.activeBacklogs} backlogs
                    </td>
                    <td className="px-3 py-2.5 text-xs text-rose-700">{s.unmetReasons.join(" • ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
