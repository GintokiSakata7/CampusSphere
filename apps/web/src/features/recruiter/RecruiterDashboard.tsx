import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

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
  const [data, setData] = useState<RecruiterData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const [selectedDriveId, setSelectedDriveId] = useState<string | null>(null);
  const [stages, setStages] = useState<DriveStage[]>([]);
  const [applicants, setApplicants] = useState<DriveApplicant[]>([]);
  const [loadingDrive, setLoadingDrive] = useState(false);

  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [targetStageId, setTargetStageId] = useState("");
  const [stageOutcome, setStageOutcome] = useState<"pending" | "passed" | "failed" | "absent" | "on_hold">("passed");
  const [stageRemarks, setStageRemarks] = useState("");
  const [resultNotes, setResultNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const loadDashboard = useCallback(() => {
    apiRequest<{ data: RecruiterData }>("/api/v1/dashboards/recruiter")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load recruiter drives."));
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadDriveApplicants = useCallback(async (driveId: string) => {
    setError(null);
    setLoadingDrive(true);
    setSelectedDriveId(driveId);
    setSelectedAppIds([]);
    try {
      const res = await apiRequest<{ data: { stages: DriveStage[]; applicants: DriveApplicant[] } }>(
        `/api/v1/applications/drives/${driveId}`
      );
      setStages(res.data.stages);
      setApplicants(res.data.applicants);
      setTargetStageId((prev) => prev || res.data.stages[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load drive applicants.");
    } finally {
      setLoadingDrive(false);
    }
  }, []);

  async function handleOpenResume(fileId: string) {
    setError(null);
    try {
      const res = await apiRequest<{ data: { download_url: string } }>(`/api/v1/files/${fileId}/download-url`);
      window.open(res.data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open applicant resume.");
    }
  }

  function toggleApplicant(id: string) {
    setSelectedAppIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAllActive() {
    const activeIds = applicants.filter((a) => a.status !== "withdrawn").map((a) => a.applicationId);
    if (selectedAppIds.length === activeIds.length && activeIds.length > 0) {
      setSelectedAppIds([]);
    } else {
      setSelectedAppIds(activeIds);
    }
  }

  async function handleAdvanceStage(e: FormEvent) {
    e.preventDefault();
    if (!selectedDriveId || selectedAppIds.length === 0 || !targetStageId) return;
    setError(null);
    setMsg(null);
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
      setMsg("Updated recruitment stage for selected applicants.");
      setStageRemarks("");
      await loadDriveApplicants(selectedDriveId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update applicant stages.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitProvisionalResults(e: FormEvent) {
    e.preventDefault();
    if (!selectedDriveId || selectedAppIds.length === 0) return;
    setError(null);
    setMsg(null);
    setBusy("results");
    try {
      await apiRequest(`/api/v1/offers/drives/${selectedDriveId}/submit-results`, {
        method: "POST",
        body: JSON.stringify({
          selected_application_ids: selectedAppIds,
          notes: resultNotes.trim() || undefined,
        }),
      });
      setMsg("Provisional selection results submitted to TPO for official confirmation.");
      setResultNotes("");
      loadDashboard();
      await loadDriveApplicants(selectedDriveId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit provisional results.");
    } finally {
      setBusy(null);
    }
  }

  const activeDrive = data?.assigned_drives.find((d) => d.drive_id === selectedDriveId) ?? null;

  return (
    <WorkspaceLayout navItems={[{ label: "Assigned Drives", to: "/recruiter" }]}>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">
          {data?.company_name ? `${data.company_name} — Recruiter Portal` : "Recruiter Portal"}
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Restricted access: you can view only drives explicitly assigned by this institution&apos;s TPO.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {msg && (
        <div className="mb-4">
          <Alert tone="success">{msg}</Alert>
        </div>
      )}

      <Card className="overflow-hidden mb-6">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Assigned Drives</h2>
        </div>
        {(data?.assigned_drives ?? []).length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No placement drives are currently assigned to your account.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {data!.assigned_drives.map((d) => (
              <div key={d.drive_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-900">{d.title}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {d.applicants_count} applicants &bull; Permissions:{" "}
                    {[
                      d.can_update_stages ? "Stage updates" : null,
                      d.can_schedule_interviews ? "Interview scheduling" : null,
                      d.can_export_applicants ? "Applicant export" : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || "Read-only"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="info">{d.status.replace("_", " ")}</Badge>
                  {d.results_confirmed_at ? (
                    <Badge tone="success">TPO Confirmed</Badge>
                  ) : d.results_submitted_at ? (
                    <Badge tone="warn">Results Submitted</Badge>
                  ) : null}
                  <Button
                    type="button"
                    variant={selectedDriveId === d.drive_id ? "primary" : "secondary"}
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
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">{activeDrive.title} — Applicants</h2>
              <p className="text-xs text-slate-500">
                Select candidates to update recruitment stages or submit provisional shortlists to the TPO.
              </p>
            </div>
            <Button type="button" variant="secondary" onClick={toggleAllActive}>
              {selectedAppIds.length > 0 ? "Clear Selection" : "Select All Active"}
            </Button>
          </div>

          {loadingDrive ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading applicants...</div>
          ) : applicants.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No applications received for this drive yet.</div>
          ) : (
            <div className="overflow-x-auto">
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
                  {applicants.map((a) => (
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
                        <div className="font-medium text-slate-900">{a.fullName}</div>
                        <div className="text-xs text-slate-500">
                          {a.rollNumber} &bull; {a.email}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700">
                        CGPA {a.currentCgpa ?? "—"} &bull; {a.activeBacklogs ?? 0} backlogs
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700">
                        {a.current_stage_name ?? "Applied"}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge
                          tone={
                            a.status === "selected"
                              ? "success"
                              : a.status === "rejected" || a.status === "withdrawn"
                                ? "danger"
                                : "info"
                          }
                        >
                          {a.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        {a.resumeFileId ? (
                          <button
                            type="button"
                            onClick={() => handleOpenResume(a.resumeFileId!)}
                            className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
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
          )}

          {applicants.length > 0 && (
            <div className="p-4 border-t border-slate-200 bg-slate-50/70 grid grid-cols-1 lg:grid-cols-2 gap-4">
              {activeDrive.can_update_stages && stages.length > 0 && (
                <form onSubmit={handleAdvanceStage} className="space-y-3 bg-white p-3.5 rounded-md border border-slate-200">
                  <div className="text-xs font-semibold text-slate-900">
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
                className="space-y-3 bg-white p-3.5 rounded-md border border-slate-200"
              >
                <div className="text-xs font-semibold text-slate-900">
                  Submit Provisional Shortlist to TPO ({selectedAppIds.length} selected)
                </div>
                <p className="text-xs text-slate-500">
                  Provisional selections require official TPO confirmation before offers are released to students.
                </p>
                <Input
                  value={resultNotes}
                  onChange={(e) => setResultNotes(e.target.value)}
                  placeholder="Provisional offer notes / CTC confirmation note"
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
        </Card>
      )}
    </WorkspaceLayout>
  );
}
