import { Briefcase } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DriveSchedulePanel, type ScheduleItem } from "../../components/DriveSchedulePanel.js";
import { RecruitmentKanbanBoard } from "../../components/RecruitmentKanbanBoard.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  Input,
  LoadingCard,
  MetricCell,
  MetricStrip,
  MonogramAvatar,
  PageHeader,
  StatusDot,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { downloadCsv, formatLabel } from "../../lib/format.js";

interface AssignedDrive {
  drive_id: string;
  title: string;
  status: string;
  registration_end_at: string | null;
  results_submitted_at: string | null;
  results_confirmed_at: string | null;
  applicants_count: number;
  can_update_stages: boolean;
  can_schedule_interviews: boolean;
  can_export_applicants: boolean;
}

interface RecruiterData {
  company_name: string | null;
  designation: string | null;
  assigned_drives: AssignedDrive[];
}

interface DriveStage {
  id: string;
  sequenceOrder: number;
  stageName: string;
  stageCategory: string;
}

interface DriveApplicant {
  applicationId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  status: string;
  currentStageId: string | null;
  current_stage_name: string | null;
  resumeFileId: string | null;
  currentCgpa: string | null;
  activeBacklogs: number | null;
}

export function RecruiterDashboard() {
  const cachedDash = peekCachedApiResponse<{ data: RecruiterData }>("/api/v1/dashboards/recruiter")?.data.data;
  const [data, setData] = useState<RecruiterData | null>(() => cachedDash ?? null);
  const [loading, setLoading] = useState(() => !cachedDash);
  const [selectedDriveId, setSelectedDriveId] = useState<string | null>(null);
  const [stages, setStages] = useState<DriveStage[]>([]);
  const [applicants, setApplicants] = useState<DriveApplicant[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"kanban" | "table">("kanban");
  const [loadingDrive, setLoadingDrive] = useState(false);

  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [targetStageId, setTargetStageId] = useState("");
  const [stageOutcome, setStageOutcome] = useState<"pending" | "passed" | "failed" | "absent" | "on_hold">("passed");
  const [stageRemarks, setStageRemarks] = useState("");
  const [resultNotes, setResultNotes] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const loadDashboard = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/dashboards/recruiter"));
    setLoading(!hasCached);
    apiRequestCached<{ data: RecruiterData }>("/api/v1/dashboards/recruiter", undefined, { silent: hasCached })
      .then((res) => setData(res.data))
      .catch((err) => showError(err, "Failed to load assigned drives."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadDriveApplicants = useCallback(
    async (driveId: string) => {
      setLoadingDrive(true);
      setSelectedDriveId(driveId);
      setSelectedAppIds([]);
      try {
        const [res, schedRes] = await Promise.all([
          apiRequest<{ data: { stages: DriveStage[]; applicants: DriveApplicant[] } }>(
            `/api/v1/applications/drives/${driveId}`
          ),
          apiRequest<{ data: ScheduleItem[] }>(`/api/v1/schedules/drives/${driveId}`),
        ]);
        setStages(res.data.stages);
        setApplicants(res.data.applicants);
        setSchedules(schedRes.data);
        setTargetStageId((prev) => prev || res.data.stages[0]?.id || "");
      } catch (err) {
        showError(err, "Failed to load drive applicants.");
      } finally {
        setLoadingDrive(false);
      }
    },
    [showError]
  );

  async function handleOpenResume(fileId: string) {
    try {
      const res = await apiRequest<{ data: { download_url: string } }>(`/api/v1/files/${fileId}/download-url`);
      window.open(res.data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      showError(err, "Failed to open applicant resume.");
    }
  }

  function toggleApplicant(id: string) {
    setSelectedAppIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAllVisible(visible: DriveApplicant[]) {
    const activeIds = visible.filter((a) => a.status !== "withdrawn").map((a) => a.applicationId);
    if (selectedAppIds.length === activeIds.length && activeIds.length > 0) {
      setSelectedAppIds([]);
    } else {
      setSelectedAppIds(activeIds);
    }
  }

  async function handleAdvanceStage(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDriveId || selectedAppIds.length === 0 || !targetStageId) return;
    setBusy("stage");
    try {
      await apiRequest(`/api/v1/applications/drives/${selectedDriveId}/stages/advance`, {
        method: "POST",
        body: JSON.stringify({
          application_ids: selectedAppIds,
          target_stage_id: targetStageId,
          outcome: stageOutcome,
          remarks: stageRemarks.trim() || undefined,
        }),
      });
      showNotice("Updated recruitment stage for selected applicants.");
      setStageRemarks("");
      await loadDriveApplicants(selectedDriveId);
    } catch (err) {
      showError(err, "Failed to update applicant stages.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitProvisionalResults(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDriveId || selectedAppIds.length === 0) return;
    setBusy("results");
    try {
      await apiRequest(`/api/v1/offers/drives/${selectedDriveId}/submit-results`, {
        method: "POST",
        body: JSON.stringify({
          selected_application_ids: selectedAppIds,
          notes: resultNotes.trim() || undefined,
        }),
      });
      showNotice("Provisional selection shortlist submitted to TPO for official confirmation.");
      setResultNotes("");
      loadDashboard();
      await loadDriveApplicants(selectedDriveId);
    } catch (err) {
      showError(err, "Failed to submit provisional results.");
    } finally {
      setBusy(null);
    }
  }

  const assignedDrives = data?.assigned_drives ?? [];
  const activeDrive = assignedDrives.find((d) => d.drive_id === selectedDriveId) ?? null;
  const visibleApplicants = applicants.filter((a) => (statusFilter === "all" ? true : a.status === statusFilter));

  function handleExportCsv() {
    if (!activeDrive) return;
    downloadCsv(
      `${activeDrive.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-applicants.csv`,
      ["Roll Number", "Full Name", "Email", "CGPA", "Backlogs", "Current Stage", "Status"],
      visibleApplicants.map((a) => [
        a.rollNumber,
        a.fullName,
        a.email,
        a.currentCgpa,
        a.activeBacklogs,
        a.current_stage_name ?? "Registered",
        a.status,
      ])
    );
  }

  return (
    <WorkspaceLayout navItems={[{ label: "Assigned Drives", to: "/recruiter", icon: <Briefcase className="w-4 h-4" /> }]}>
      <PageHeader
        title={data?.company_name ? `${data.company_name} — Recruiter Portal` : "Recruiter Portal"}
        description="Review assigned placement drives, update applicant stages, and submit provisional shortlists."
      />

      <FeedbackBanners error={error} notice={notice} />

      <MetricStrip className="mb-6">
        <MetricCell label="Assigned Drives" value={loading && !data ? "—" : assignedDrives.length} />
        <MetricCell
          label="Total Applicants"
          value={loading && !data ? "—" : assignedDrives.reduce((acc, d) => acc + d.applicants_count, 0)}
        />
        <MetricCell
          label="Results Submitted"
          value={
            loading && !data
              ? "—"
              : assignedDrives.filter((d) => d.results_submitted_at && !d.results_confirmed_at).length
          }
        />
        <MetricCell
          label="Confirmed by TPO"
          value={loading && !data ? "—" : assignedDrives.filter((d) => d.results_confirmed_at).length}
        />
      </MetricStrip>

      <Card className="overflow-hidden mb-6">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Assigned Drives</h2>
        </div>
        {loading && !data ? (
          <div className="p-4">
            <LoadingCard label="Loading assigned drives..." rows={3} />
          </div>
        ) : assignedDrives.length === 0 ? (
          <EmptyState title="No placement drives assigned" description="Once this institution's TPO assigns your account to a drive, candidates will appear here." />
        ) : (
          <div className="divide-y divide-slate-100">
            {assignedDrives.map((d) => (
              <div key={d.drive_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                <div className="flex items-start gap-3 min-w-0">
                  <MonogramAvatar name={d.title} size="sm" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">{d.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {d.applicants_count} applicants &bull;{" "}
                      {[
                        d.can_update_stages ? "Stage updates" : null,
                        d.can_schedule_interviews ? "Interview scheduling" : null,
                        d.can_export_applicants ? "Applicant export" : null,
                      ]
                        .filter(Boolean)
                        .join(", ") || "View only"}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <StatusDot tone="info">{formatLabel(d.status)}</StatusDot>
                  {d.results_confirmed_at ? (
                    <Badge tone="success">TPO Confirmed</Badge>
                  ) : d.results_submitted_at ? (
                    <Badge tone="warn">Results Submitted</Badge>
                  ) : null}
                  <Button
                    type="button"
                    variant={selectedDriveId === d.drive_id ? "primary" : "secondary"}
                    className="h-8 px-3 py-0 sm:py-0 text-xs"
                    onClick={() => loadDriveApplicants(d.drive_id)}
                  >
                    {selectedDriveId === d.drive_id ? "Inspecting" : "Manage Applicants"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {activeDrive && (
        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{activeDrive.title} — Applicants ({visibleApplicants.length})</h2>
              <p className="text-xs text-slate-500">
                Select candidates to advance stages or submit a preliminary shortlist to the Placement Cell.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode("kanban")}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    viewMode === "kanban" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  Kanban Rounds
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                    viewMode === "table" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-600"
                  }`}
                >
                  Table View
                </button>
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-md text-xs bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="submitted">Submitted</option>
                <option value="in_process">In Process</option>
                <option value="provisional_selected">Provisional Selected</option>
                <option value="selected">Selected</option>
                <option value="rejected">Rejected</option>
              </select>
              {activeDrive.can_export_applicants && visibleApplicants.length > 0 && (
                <Button type="button" variant="secondary" onClick={handleExportCsv}>
                  Export CSV
                </Button>
              )}
              <Button type="button" variant="secondary" onClick={() => toggleAllVisible(visibleApplicants)}>
                {selectedAppIds.length > 0 ? "Clear Selection" : "Select Active"}
              </Button>
            </div>
          </div>

          {loadingDrive ? (
            <div className="p-4">
              <LoadingCard label="Loading drive applicants..." rows={4} />
            </div>
          ) : viewMode === "kanban" ? (
            <div className="p-4">
              <RecruitmentKanbanBoard
                driveId={activeDrive.drive_id}
                stages={stages}
                applicants={visibleApplicants}
                canEditStages={activeDrive.can_update_stages}
                selectedAppIds={selectedAppIds}
                onToggleSelect={toggleApplicant}
                onOpenResume={handleOpenResume}
                onRefresh={() => loadDriveApplicants(activeDrive.drive_id)}
                onNotice={showNotice}
                onError={showError}
              />
            </div>
          ) : visibleApplicants.length === 0 ? (
            <EmptyState title="No matching applicants" description="No candidates match this filter yet." />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {visibleApplicants.map((a) => (
                  <div key={a.applicationId} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        disabled={a.status === "withdrawn"}
                        checked={selectedAppIds.includes(a.applicationId)}
                        onChange={() => toggleApplicant(a.applicationId)}
                        className="mt-1 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-[#0A2E2B]">{a.fullName}</div>
                            <div className="text-slate-500 break-all">
                              {a.rollNumber} &bull; {a.email}
                            </div>
                          </div>
                          <Badge
                            tone={
                              a.status === "selected"
                                ? "success"
                                : a.status === "rejected" || a.status === "withdrawn"
                                  ? "danger"
                                  : "info"
                            }
                          >
                            {formatLabel(a.status)}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-slate-600">
                          <span>
                            CGPA {a.currentCgpa ?? "—"} &bull; {a.activeBacklogs ?? 0} backlogs &bull;{" "}
                            <span className="font-medium text-slate-800">{a.current_stage_name ?? "Registered"}</span>
                          </span>
                          {a.resumeFileId && (
                            <button
                              type="button"
                              onClick={() => handleOpenResume(a.resumeFileId!)}
                              className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                            >
                              View Resume PDF
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-2.5 px-3 w-8"></th>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">Academics</th>
                      <th className="py-2.5 px-3">Stage</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Resume</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleApplicants.map((a) => (
                      <tr key={a.applicationId} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            disabled={a.status === "withdrawn"}
                            checked={selectedAppIds.includes(a.applicationId)}
                            onChange={() => toggleApplicant(a.applicationId)}
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5">
                            <MonogramAvatar name={a.fullName} size="sm" />
                            <div>
                              <div className="font-medium text-slate-900">{a.fullName}</div>
                              <div className="text-xs text-slate-500">
                                {a.rollNumber} &bull; {a.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700 tabular-nums">
                          CGPA {a.currentCgpa ?? "—"} &bull; {a.activeBacklogs ?? 0} backlogs
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">{a.current_stage_name ?? "Registered"}</td>
                        <td className="py-2.5 px-3">
                          <StatusDot
                            tone={
                              a.status === "selected"
                                ? "success"
                                : a.status === "rejected" || a.status === "withdrawn"
                                  ? "danger"
                                  : "info"
                            }
                          >
                            {formatLabel(a.status)}
                          </StatusDot>
                        </td>
                        <td className="py-2.5 px-3">
                          {a.resumeFileId ? (
                            <button
                              type="button"
                              onClick={() => handleOpenResume(a.resumeFileId!)}
                              className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                            >
                              View PDF
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">None</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {applicants.length > 0 && (
            <div className="p-4 border-t border-slate-200 bg-slate-50/70 grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeDrive.can_update_stages && stages.length > 0 && (
                <form onSubmit={handleAdvanceStage} className="space-y-3 bg-white p-4 rounded-md border border-slate-200">
                  <div className="text-sm font-semibold text-slate-900">
                    Update Recruitment Stage ({selectedAppIds.length} selected)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={targetStageId}
                      onChange={(e) => setTargetStageId(e.target.value)}
                      className="px-3 py-2 bg-white border border-slate-300 rounded-md text-sm text-slate-900"
                    >
                      {stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.sequenceOrder}. {s.stageName}
                        </option>
                      ))}
                    </select>
                    <select
                      value={stageOutcome}
                      onChange={(e) =>
                        setStageOutcome(e.target.value as "pending" | "passed" | "failed" | "absent" | "on_hold")
                      }
                      className="px-3 py-2 bg-white border border-slate-300 rounded-md text-sm text-slate-900"
                    >
                      <option value="passed">Passed</option>
                      <option value="pending">Pending</option>
                      <option value="on_hold">On Hold</option>
                      <option value="failed">Failed</option>
                      <option value="absent">Absent</option>
                    </select>
                  </div>
                  <Input
                    value={stageRemarks}
                    onChange={(e) => setStageRemarks(e.target.value)}
                    placeholder="Stage remarks (optional)"
                  />
                  <Button type="submit" disabled={selectedAppIds.length === 0 || busy !== null}>
                    {busy === "stage" ? "Updating..." : "Apply Stage Update"}
                  </Button>
                </form>
              )}

              <form
                onSubmit={handleSubmitProvisionalResults}
                className="space-y-3 bg-white p-4 rounded-md border border-slate-200"
              >
                <div className="text-sm font-semibold text-slate-900">
                  Submit Provisional Shortlist to TPO ({selectedAppIds.length} selected)
                </div>
                <p className="text-xs text-slate-500">
                  Official offers and placement statistics are finalized only after TPO confirmation.
                </p>
                <Input
                  value={resultNotes}
                  onChange={(e) => setResultNotes(e.target.value)}
                  placeholder="Provisional offer notes / CTC confirmation"
                />
                <Button
                  type="submit"
                  disabled={selectedAppIds.length === 0 || busy !== null || Boolean(activeDrive.results_confirmed_at)}
                >
                  {busy === "results"
                    ? "Submitting..."
                    : activeDrive.results_confirmed_at
                      ? "Confirmed by TPO"
                      : "Submit Provisional Results"}
                </Button>
              </form>
            </div>
          )}

          <div className="p-4">
            <DriveSchedulePanel
              driveId={activeDrive.drive_id}
              canSchedule={activeDrive.can_schedule_interviews}
              schedules={schedules}
              applicants={applicants}
              stages={stages}
              busy={busy}
              setBusy={setBusy}
              onSuccess={showNotice}
              onError={showError}
              onReload={() => loadDriveApplicants(activeDrive.drive_id)}
            />
          </div>
        </Card>
      )}
    </WorkspaceLayout>
  );
}
