import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface DriveStageRow {
  id: string;
  sequenceOrder: number;
  stageName: string;
  stageCategory: string;
}

interface DriveRow {
  id: string;
  title: string;
  company_name: string;
  jobType: string;
  workMode: string;
  status: string;
  ctcMax: string | null;
  applicants_count: number;
  eligible_count: number;
  resultsSubmittedAt: string | null;
  resultsConfirmedAt: string | null;
  stages: DriveStageRow[];
}

interface PreviewData {
  total_students: number;
  eligible_count: number;
  ineligible_count: number;
  failure_breakdown: Array<{ reason: string; count: number }>;
  students: Array<{
    studentId: string;
    rollNumber: string;
    fullName: string;
    branchCode: string;
    currentCgpa: number;
    activeBacklogs: number;
    evaluation: { isEligible: boolean; unmetReasons: string[]; overridden: boolean };
  }>;
}

interface ApplicantRow {
  applicationId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  status: string;
  current_stage_name: string | null;
  currentCgpa: string | null;
}

interface SimpleOpt {
  id: string;
  name?: string;
  label?: string;
  fullName?: string;
  companyName?: string;
  recruiterId?: string;
}

export function DrivesPage() {
  const [drives, setDrives] = useState<DriveRow[]>([]);
  const [companies, setCompanies] = useState<SimpleOpt[]>([]);
  const [acadYears, setAcadYears] = useState<SimpleOpt[]>([]);
  const [recruiters, setRecruiters] = useState<SimpleOpt[]>([]);
  const [selectedDrive, setSelectedDrive] = useState<DriveRow | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [applicants, setApplicants] = useState<ApplicantRow[]>([]);
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [targetStageId, setTargetStageId] = useState("");
  const [stageOutcome, setStageOutcome] = useState<"passed" | "failed" | "on_hold">("passed");
  const [assignRecruiterId, setAssignRecruiterId] = useState("");
  const [acadYearId, setAcadYearId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<{
    studentId: string;
    fullName: string;
    overrideType: "force_eligible" | "force_ineligible";
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showError = (msg: string) => {
    setNotice(null);
    setError(msg);
  };
  const showNotice = (msg: string) => {
    setError(null);
    setNotice(msg);
  };

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: DriveRow[] }>("/api/v1/drives"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/companies"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/org/academic-years"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/companies/recruiters"),
    ])
      .then(([d, c, y, r]) => {
        setDrives(d.data);
        setCompanies(c.data);
        setAcadYears(y.data);
        setRecruiters(r.data);
        setAcadYearId((prev) => prev || (y.data.length === 1 ? y.data[0]!.id : ""));
        setCompanyId((prev) => prev || (c.data.length === 1 ? c.data[0]!.id : ""));
        setSelectedDrive((cur) => (cur ? d.data.find((x) => x.id === cur.id) ?? cur : null));
      })
      .catch((err) => showError(err instanceof Error ? err.message : "Failed to load drives."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateDrive(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setError(null);
    setNotice(null);
    setBusy("create");
    const fd = new FormData(form);
    const deadlineRaw = String(fd.get("registration_end_at") || "");
    try {
      await apiRequest("/api/v1/drives", {
        method: "POST",
        body: JSON.stringify({
          company_id: companyId,
          academic_year_id: acadYearId,
          title: String(fd.get("title")),
          job_type: String(fd.get("job_type")),
          ctc_max: fd.get("ctc_max") ? Number(fd.get("ctc_max")) : undefined,
          location: String(fd.get("location") || ""),
          min_cgpa: Number(fd.get("min_cgpa") || 0),
          max_active_backlogs: Number(fd.get("max_active_backlogs") || 0),
          placed_student_policy: String(fd.get("placed_student_policy") || "allow_all"),
          require_resume: fd.get("require_resume") === "on",
          registration_end_at: deadlineRaw ? new Date(deadlineRaw).toISOString() : undefined,
        }),
      });
      form.reset();
      showNotice("Drive created in draft state. Run Eligibility Preview before publishing.");
      load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to create drive.");
    } finally {
      setBusy(null);
    }
  }

  async function openDrivePanel(d: DriveRow) {
    setSelectedDrive(d);
    setPreview(null);
    setApplicants([]);
    setSelectedAppIds([]);
    setTargetStageId(d.stages[0]?.id ?? "");
    try {
      const appRes = await apiRequest<{ data: { applicants: ApplicantRow[] } }>(`/api/v1/applications/drives/${d.id}`);
      setApplicants(appRes.data.applicants);
    } catch {
      // ignore if empty
    }
  }

  async function handlePreviewEligibility(driveId: string) {
    if (busy) return;
    setError(null);
    setBusy("preview");
    try {
      const res = await apiRequest<{ data: PreviewData }>(`/api/v1/drives/${driveId}/eligibility/preview`, {
        method: "POST",
      });
      setPreview(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Eligibility preview failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitOverride(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive || !overrideTarget || overrideReason.trim().length < 5) return;
    setError(null);
    setBusy("override");
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/eligibility/overrides`, {
        method: "POST",
        body: JSON.stringify({
          student_id: overrideTarget.studentId,
          override_type: overrideTarget.overrideType,
          reason: overrideReason.trim(),
        }),
      });
      showNotice(`Eligibility override saved for ${overrideTarget.fullName} and logged in the audit trail.`);
      setOverrideTarget(null);
      setOverrideReason("");
      const res = await apiRequest<{ data: PreviewData }>(`/api/v1/drives/${selectedDrive.id}/eligibility/preview`, {
        method: "POST",
      });
      setPreview(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Override failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePublish(driveId: string) {
    if (busy) return;
    setError(null);
    setNotice(null);
    setBusy("publish");
    try {
      const res = await apiRequest<{ data: { eligible_count: number; emails_sent: number } }>(
        `/api/v1/drives/${driveId}/publish`,
        { method: "POST" }
      );
      showNotice(
        `Drive published. ${res.data.eligible_count} eligible student(s) matched (${res.data.emails_sent} email(s) dispatched).`
      );
      load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to publish drive.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAssignRecruiter() {
    if (busy || !selectedDrive || !assignRecruiterId) return;
    setError(null);
    setBusy("assign");
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/recruiters`, {
        method: "POST",
        body: JSON.stringify({ recruiter_id: assignRecruiterId, can_update_stages: true }),
      });
      showNotice("Recruiter assigned to drive.");
      setAssignRecruiterId("");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to assign recruiter.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAdvanceStage() {
    if (busy || !selectedDrive || !targetStageId || selectedAppIds.length === 0) return;
    setError(null);
    setBusy("stage");
    try {
      await apiRequest(`/api/v1/applications/drives/${selectedDrive.id}/stages/advance`, {
        method: "POST",
        body: JSON.stringify({
          application_ids: selectedAppIds,
          target_stage_id: targetStageId,
          outcome: stageOutcome,
        }),
      });
      showNotice(`Updated stage for ${selectedAppIds.length} applicant(s).`);
      setSelectedAppIds([]);
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Stage update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmOfficialOffers() {
    if (busy || !selectedDrive || selectedAppIds.length === 0) return;
    setError(null);
    setBusy("confirm");
    try {
      const res = await apiRequest<{ data: { confirmed_count: number } }>(
        `/api/v1/offers/drives/${selectedDrive.id}/confirm`,
        {
          method: "POST",
          body: JSON.stringify({ application_ids: selectedAppIds, offer_type: "fte" }),
        }
      );
      showNotice(`Confirmed & released ${res.data.confirmed_count} official offer(s).`);
      setSelectedAppIds([]);
      load();
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to confirm offers.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-slate-900">Placement Drives &amp; Official Offers</h1>
        <p className="text-sm text-slate-600 mt-1">
          Workflow: Create Draft &rarr; Check Eligibility &amp; Assign Recruiter &rarr; Publish Drive &rarr; Confirm Official Offers.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <Card className="p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Create Placement Drive</h2>
          <form onSubmit={handleCreateDrive} className="space-y-3">
            <div>
              <FieldLabel>Company</FieldLabel>
              <select
                required
                value={companyId}
                onChange={(e) => setCompanyId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select company...</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel>Academic Year</FieldLabel>
              <select
                required
                value={acadYearId}
                onChange={(e) => setAcadYearId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select year...</option>
                {acadYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel>Role / Drive Title</FieldLabel>
              <Input name="title" required placeholder="Software Engineer (2027)" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>Job Type</FieldLabel>
                <select name="job_type" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                  <option value="full_time">Full Time</option>
                  <option value="internship">Internship</option>
                  <option value="internship_plus_ppo">Intern + PPO</option>
                </select>
              </div>
              <div>
                <FieldLabel>CTC (INR)</FieldLabel>
                <Input name="ctc_max" type="number" placeholder="800000" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>Min CGPA</FieldLabel>
                <Input name="min_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="7.0" />
              </div>
              <div>
                <FieldLabel>Max Backlogs</FieldLabel>
                <Input name="max_active_backlogs" type="number" min="0" max="20" defaultValue="0" />
              </div>
            </div>
            <div>
              <FieldLabel>Placed Student Policy</FieldLabel>
              <select
                name="placed_student_policy"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="allow_all">Allow All Eligible</option>
                <option value="unplaced_only">Unplaced Students Only</option>
              </select>
            </div>
            <div>
              <FieldLabel>Registration Deadline (optional)</FieldLabel>
              <Input name="registration_end_at" type="datetime-local" />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" name="require_resume" defaultChecked />
              Require primary PDF resume to apply
            </label>
            <Button type="submit" disabled={busy !== null} className="w-full">
              {busy === "create" ? "Saving..." : "Save Draft Drive"}
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Drives ({drives.length})</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {drives.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">No drives created yet.</div>
            ) : (
              drives.map((d) => (
                <div key={d.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900">
                      {d.company_name} &mdash; {d.title}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {d.eligible_count} eligible &bull; {d.applicants_count} applied
                      {d.resultsSubmittedAt && !d.resultsConfirmedAt ? " • Recruiter results awaiting TPO confirmation" : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={d.status === "registration_open" ? "info" : d.status === "completed" ? "success" : "neutral"}>
                      {d.status}
                    </Badge>
                    <Button variant="secondary" onClick={() => openDrivePanel(d)}>
                      Manage
                    </Button>
                    {d.status === "draft" && (
                      <Button disabled={busy !== null} onClick={() => handlePublish(d.id)}>
                        {busy === "publish" ? "Publishing..." : "Publish"}
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {selectedDrive && (
        <Card className="p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {selectedDrive.company_name} — {selectedDrive.title}
              </h2>
              <p className="text-xs text-slate-500">Status: {selectedDrive.status}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy !== null} onClick={() => handlePreviewEligibility(selectedDrive.id)}>
                {busy === "preview" ? "Checking..." : "Preview Eligibility"}
              </Button>
              {selectedDrive.status === "draft" && (
                <Button disabled={busy !== null} onClick={() => handlePublish(selectedDrive.id)}>
                  {busy === "publish" ? "Publishing..." : "Publish Drive"}
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 bg-slate-50 p-3 rounded-md border border-slate-200">
            <div className="flex-1 min-w-52">
              <FieldLabel>Assign Authorized Recruiter to Drive</FieldLabel>
              <select
                value={assignRecruiterId}
                onChange={(e) => setAssignRecruiterId(e.target.value)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select recruiter...</option>
                {recruiters.map((r) => (
                  <option key={r.recruiterId} value={r.recruiterId}>
                    {r.fullName} ({r.companyName})
                  </option>
                ))}
              </select>
            </div>
            <Button variant="secondary" disabled={busy !== null || !assignRecruiterId} onClick={handleAssignRecruiter}>
              {busy === "assign" ? "Assigning..." : "Assign Recruiter"}
            </Button>
          </div>

          {preview && (
            <div className="border border-slate-200 rounded-md p-4">
              <div className="text-sm font-semibold text-slate-900 mb-2">
                Eligibility Preview: {preview.eligible_count} Eligible / {preview.ineligible_count} Ineligible (of{" "}
                {preview.total_students})
              </div>
              {preview.failure_breakdown.length > 0 && (
                <div className="text-xs text-slate-600 mb-3">
                  Reasons:{" "}
                  {preview.failure_breakdown.map((f) => `${f.reason} (${f.count})`).join(" | ")}
                </div>
              )}
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                    <tr>
                      <th className="px-3 py-2">Roll No</th>
                      <th className="px-3 py-2">Student (Dept)</th>
                      <th className="px-3 py-2">CGPA</th>
                      <th className="px-3 py-2">Eligibility</th>
                      <th className="px-3 py-2 text-right">Override</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.students.map((s) => (
                      <tr key={s.studentId}>
                        <td className="px-3 py-2 font-mono text-xs">{s.rollNumber}</td>
                        <td className="px-3 py-2">
                          {s.fullName} ({s.branchCode})
                        </td>
                        <td className="px-3 py-2 tabular-nums">{s.currentCgpa.toFixed(2)}</td>
                        <td className="px-3 py-2">
                          {s.evaluation.isEligible ? (
                            <Badge tone="success">{s.evaluation.overridden ? "Eligible (Override)" : "Eligible"}</Badge>
                          ) : (
                            <span className="text-rose-700 text-xs">{s.evaluation.unmetReasons.join("; ")}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-xs">
                          {!s.evaluation.isEligible ? (
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideTarget({
                                  studentId: s.studentId,
                                  fullName: s.fullName,
                                  overrideType: "force_eligible",
                                });
                                setOverrideReason("");
                              }}
                              className="text-blue-900 font-medium hover:underline cursor-pointer"
                            >
                              Allow Override
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setOverrideTarget({
                                  studentId: s.studentId,
                                  fullName: s.fullName,
                                  overrideType: "force_ineligible",
                                });
                                setOverrideReason("");
                              }}
                              className="text-rose-700 font-medium hover:underline cursor-pointer"
                            >
                              Exclude
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {overrideTarget && (
                <form
                  onSubmit={handleSubmitOverride}
                  className="mt-3 pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end gap-2"
                >
                  <div className="flex-1">
                    <FieldLabel>
                      {overrideTarget.overrideType === "force_eligible" ? "Allow" : "Exclude"} {overrideTarget.fullName} — Audit Reason (required)
                    </FieldLabel>
                    <Input
                      required
                      minLength={5}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="e.g. Verified revised mark sheet from Exam Cell"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy !== null || overrideReason.trim().length < 5}>
                      {busy === "override" ? "Saving..." : "Save Override"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setOverrideTarget(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h3 className="text-sm font-semibold text-slate-900">Applicants ({applicants.length})</h3>
              {applicants.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={targetStageId}
                    onChange={(e) => setTargetStageId(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded text-xs bg-white"
                  >
                    {selectedDrive.stages.map((st) => (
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
                  <Button variant="secondary" disabled={busy !== null || selectedAppIds.length === 0} onClick={handleAdvanceStage}>
                    {busy === "stage" ? "Updating..." : `Update Stage (${selectedAppIds.length})`}
                  </Button>
                  <Button disabled={busy !== null || selectedAppIds.length === 0} onClick={handleConfirmOfficialOffers}>
                    {busy === "confirm" ? "Confirming..." : `Confirm Official Offers (${selectedAppIds.length})`}
                  </Button>
                </div>
              )}
            </div>
            {applicants.length === 0 ? (
              <div className="text-xs text-slate-500">No student applications submitted yet.</div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="px-3 py-2 w-8">Sel</th>
                      <th className="px-3 py-2">Roll No</th>
                      <th className="px-3 py-2">Candidate</th>
                      <th className="px-3 py-2">Current Stage</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {applicants.map((a) => {
                      const checked = selectedAppIds.includes(a.applicationId);
                      return (
                        <tr key={a.applicationId}>
                          <td className="px-3 py-2">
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
                          <td className="px-3 py-2 font-mono">{a.rollNumber}</td>
                          <td className="px-3 py-2">
                            {a.fullName} ({a.currentCgpa ?? "0.00"} CGPA)
                          </td>
                          <td className="px-3 py-2">{a.current_stage_name ?? "Registered"}</td>
                          <td className="px-3 py-2">
                            <Badge tone={a.status === "selected" ? "success" : a.status === "rejected" ? "danger" : "info"}>
                              {a.status}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Card>
      )}
    </WorkspaceLayout>
  );
}
