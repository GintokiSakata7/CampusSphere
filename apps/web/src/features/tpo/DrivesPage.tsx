import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DriveSchedulePanel, type ScheduleItem } from "../../components/DriveSchedulePanel.js";
import { RecruitmentKanbanBoard } from "../../components/RecruitmentKanbanBoard.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { downloadCsv, formatBatchStanding, formatInr, formatLabel } from "../../lib/format.js";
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
  location: string | null;
  status: string;
  ctcMin: string | null;
  ctcMax: string | null;
  stipendMonthly: string | null;
  compensationDetails: string | null;
  requiredSkills?: string[];
  jdMarkdown: string | null;
  driveDate: string | null;
  registrationEndAt: string | null;
  formSchema?: Array<{
    id: string;
    key: string;
    label: string;
    type: "text" | "textarea" | "number" | "select" | "checkbox" | "url";
    required: boolean;
    options?: string[];
  }>;
  externalFormUrl?: string | null;
  requiresExternalConfirmation?: boolean;
  applicants_count: number;
  eligible_count: number;
  resultsSubmittedAt: string | null;
  resultsConfirmedAt: string | null;
  stages: DriveStageRow[];
  assigned_recruiters?: Array<{ recruiterId: string; fullName: string; email: string }>;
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
  currentStageId: string | null;
  resumeFileId: string | null;
  current_stage_name: string | null;
  currentCgpa: string | null;
  activeBacklogs: number | null;
  customAnswers?: Record<string, string | number | boolean>;
  externalConfirmedAt?: string | null;
  externalConfirmationRef?: string | null;
}

interface NotRegisteredStudent {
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
}

interface IneligibleStudentRow {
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

interface SimpleOpt {
  id: string;
  name?: string;
  label?: string;
  graduationYear?: number;
  fullName?: string;
  companyName?: string;
  recruiterId?: string;
}

export function DrivesPage() {
  const [drives, setDrives] = useState<DriveRow[]>([]);
  const [companies, setCompanies] = useState<SimpleOpt[]>([]);
  const [batches, setBatches] = useState<SimpleOpt[]>([]);
  const [recruiters, setRecruiters] = useState<SimpleOpt[]>([]);

  const [tab, setTab] = useState<"list" | "create">("list");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedDrive, setSelectedDrive] = useState<DriveRow | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [applicants, setApplicants] = useState<ApplicantRow[]>([]);
  const [notRegistered, setNotRegistered] = useState<NotRegisteredStudent[]>([]);
  const [ineligibleStudents, setIneligibleStudents] = useState<IneligibleStudentRow[]>([]);
  const [applicantView, setApplicantView] = useState<"kanban" | "table" | "not_registered" | "ineligible">("kanban");
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [skillsInput, setSkillsInput] = useState("Data Structures, TypeScript, SQL");
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>([]);
  const [targetStageId, setTargetStageId] = useState("");
  const [stageOutcome, setStageOutcome] = useState<"passed" | "failed" | "on_hold">("passed");

  const [assignRecruiterId, setAssignRecruiterId] = useState("");
  const [canUpdateStages, setCanUpdateStages] = useState(true);
  const [canScheduleInterviews, setCanScheduleInterviews] = useState(true);
  const [canExportApplicants, setCanExportApplicants] = useState(false);
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [companyId, setCompanyId] = useState("");

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  const [showOfferConfirm, setShowOfferConfirm] = useState(false);
  const [offerType, setOfferType] = useState<"fte" | "internship" | "internship_plus_ppo">("fte");
  const [offerCtc, setOfferCtc] = useState("");
  const [offerStipend, setOfferStipend] = useState("");
  const [offerJoiningDate, setOfferJoiningDate] = useState("");

  const [overrideTarget, setOverrideTarget] = useState<{
    studentId: string;
    fullName: string;
    overrideType: "force_eligible" | "force_ineligible";
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const [showFormConfig, setShowFormConfig] = useState(false);
  const [formFieldsDraft, setFormFieldsDraft] = useState<
    Array<{
      id: string;
      key: string;
      label: string;
      type: "text" | "textarea" | "number" | "select" | "checkbox" | "url";
      required: boolean;
      optionsText: string;
    }>
  >([]);
  const [extUrlDraft, setExtUrlDraft] = useState("");
  const [reqExtConfirmDraft, setReqExtConfirmDraft] = useState(false);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: DriveRow[] }>("/api/v1/drives"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/companies"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/org/batches"),
      apiRequest<{ data: SimpleOpt[] }>("/api/v1/companies/recruiters"),
    ])
      .then(([d, c, b, r]) => {
        setDrives(d.data);
        setCompanies(c.data);
        setBatches(b.data);
        setRecruiters(r.data);
        setCompanyId((prev) => prev || (c.data.length === 1 ? c.data[0]!.id : ""));
        setSelectedDrive((cur) => (cur ? d.data.find((x) => x.id === cur.id) ?? cur : null));
      })
      .catch((err) => showError(err, "Failed to load drives."));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateDrive(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy("create");
    const fd = new FormData(form);
    const deadlineRaw = String(fd.get("registration_end_at") || "");
    const driveDateRaw = String(fd.get("drive_date") || "");
    const skills = skillsInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);
    try {
      await apiRequest("/api/v1/drives", {
        method: "POST",
        body: JSON.stringify({
          company_id: companyId,
          allowed_batch_ids: selectedBatchId ? [selectedBatchId] : [],
          title: String(fd.get("title")),
          job_type: String(fd.get("job_type")),
          work_mode: String(fd.get("work_mode") || "onsite"),
          ctc_min: fd.get("ctc_min") ? Number(fd.get("ctc_min")) : undefined,
          ctc_max: fd.get("ctc_max") ? Number(fd.get("ctc_max")) : undefined,
          stipend_monthly: fd.get("stipend_monthly") ? Number(fd.get("stipend_monthly")) : undefined,
          compensation_details: String(fd.get("compensation_details") || "") || undefined,
          location: String(fd.get("location") || ""),
          required_skills: skills,
          jd_markdown: String(fd.get("jd_markdown") || "") || undefined,
          min_cgpa: Number(fd.get("min_cgpa") || 0),
          max_active_backlogs: Number(fd.get("max_active_backlogs") || 0),
          placed_student_policy: String(fd.get("placed_student_policy") || "allow_all"),
          require_resume: fd.get("require_resume") === "on",
          drive_date: driveDateRaw ? new Date(driveDateRaw).toISOString() : undefined,
          registration_end_at: deadlineRaw ? new Date(deadlineRaw).toISOString() : undefined,
        }),
      });
      form.reset();
      showNotice("Drive created in draft state. Run Eligibility Preview before publishing.");
      load();
      setTab("list");
    } catch (err) {
      showError(err, "Failed to create drive.");
    } finally {
      setBusy(null);
    }
  }

  async function openDrivePanel(d: DriveRow) {
    setSelectedDrive(d);
    setPreview(null);
    setShowCancelForm(false);
    setShowOfferConfirm(false);
    setShowFormConfig(false);
    setFormFieldsDraft(
      (d.formSchema ?? []).map((f) => ({
        id: f.id,
        key: f.key,
        label: f.label,
        type: f.type,
        required: f.required,
        optionsText: (f.options ?? []).join(", "),
      }))
    );
    setExtUrlDraft(d.externalFormUrl ?? "");
    setReqExtConfirmDraft(Boolean(d.requiresExternalConfirmation));
    setApplicants([]);
    setNotRegistered([]);
    setIneligibleStudents([]);
    setSchedules([]);
    setSelectedAppIds([]);
    setTargetStageId(d.stages[0]?.id ?? "");
    try {
      const [appRes, schedRes] = await Promise.all([
        apiRequest<{
          data: {
            stages: DriveStageRow[];
            applicants: ApplicantRow[];
            not_registered?: NotRegisteredStudent[];
            ineligible_students?: IneligibleStudentRow[];
          };
        }>(`/api/v1/applications/drives/${d.id}`),
        apiRequest<{ data: ScheduleItem[] }>(`/api/v1/schedules/drives/${d.id}`),
      ]);
      setSelectedDrive((cur) => (cur && cur.id === d.id ? { ...cur, stages: appRes.data.stages } : cur));
      setApplicants(appRes.data.applicants);
      setNotRegistered(appRes.data.not_registered ?? []);
      setIneligibleStudents(appRes.data.ineligible_students ?? []);
      setSchedules(schedRes.data);
    } catch {
      // ignore if none
    }
  }

  async function handleSaveFormConfig(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive) return;
    setBusy("form-config");
    try {
      const payload = {
        form_schema: formFieldsDraft
          .filter((f) => f.label.trim().length > 0)
          .map((f, idx) => ({
            id: f.id || `q_${idx + 1}`,
            key:
              f.key ||
              f.label
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "_")
                .slice(0, 48) ||
              `q_${idx + 1}`,
            label: f.label.trim(),
            type: f.type,
            required: f.required,
            options:
              f.type === "select"
                ? f.optionsText
                    .split(",")
                    .map((o) => o.trim())
                    .filter(Boolean)
                : undefined,
          })),
        external_form_url: extUrlDraft.trim() || "",
        requires_external_confirmation: reqExtConfirmDraft,
      };
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/form-config`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      showNotice("Drive registration form & external confirmation link saved.");
      setShowFormConfig(false);
      load();
    } catch (err) {
      showError(err, "Failed to update drive form settings.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePushDriveToGoogleSheet() {
    if (busy || !selectedDrive) return;
    setBusy("export-gsheet");
    try {
      const res = await apiRequest<{ data: { spreadsheet_url: string; exported_rows: number } }>(
        `/api/v1/integrations/drives/${selectedDrive.id}/export-sheet`,
        { method: "POST", body: JSON.stringify({}) }
      );
      showNotice(`Exported ${res.data.exported_rows} applicant row(s) to Google Sheets: ${res.data.spreadsheet_url}`);
    } catch (err) {
      showError(err, "Google Sheet export failed. Verify TPO Google Account is connected in Google & Sheets.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePreviewEligibility(driveId: string) {
    if (busy) return;
    setBusy("preview");
    try {
      const res = await apiRequest<{ data: PreviewData }>(`/api/v1/drives/${driveId}/eligibility/preview`, {
        method: "POST",
      });
      setPreview(res.data);
    } catch (err) {
      showError(err, "Eligibility preview failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitOverride(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive || !overrideTarget || overrideReason.trim().length < 5) return;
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
      showError(err, "Override failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handlePublish(driveId: string) {
    if (busy) return;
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
      showError(err, "Failed to publish drive.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCloseRegistration(driveId: string) {
    if (busy) return;
    setBusy("close");
    try {
      await apiRequest(`/api/v1/drives/${driveId}/close-registration`, { method: "POST" });
      showNotice("Drive registration closed. Drive moved to In Progress.");
      load();
    } catch (err) {
      showError(err, "Failed to close registration.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCancelDrive(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive || cancelReason.trim().length < 5) return;
    setBusy("cancel");
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      showNotice(`Cancelled drive "${selectedDrive.title}".`);
      setShowCancelForm(false);
      setCancelReason("");
      load();
    } catch (err) {
      showError(err, "Failed to cancel drive.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAssignRecruiter() {
    if (busy || !selectedDrive || !assignRecruiterId) return;
    setBusy("assign");
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/recruiters`, {
        method: "POST",
        body: JSON.stringify({
          recruiter_id: assignRecruiterId,
          can_update_stages: canUpdateStages,
          can_schedule_interviews: canScheduleInterviews,
          can_export_applicants: canExportApplicants,
        }),
      });
      showNotice("Recruiter assigned to drive.");
      setAssignRecruiterId("");
      load();
    } catch (err) {
      showError(err, "Failed to assign recruiter.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAdvanceStage() {
    if (busy || !selectedDrive || !targetStageId || selectedAppIds.length === 0) return;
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
      showError(err, "Stage update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmOfficialOffers(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive || selectedAppIds.length === 0) return;
    setBusy("confirm");
    try {
      const res = await apiRequest<{ data: { confirmed_count: number } }>(
        `/api/v1/offers/drives/${selectedDrive.id}/confirm`,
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
      showNotice(`Confirmed & released ${res.data.confirmed_count} official offer(s).`);
      setSelectedAppIds([]);
      setShowOfferConfirm(false);
      load();
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err, "Failed to confirm offers.");
    } finally {
      setBusy(null);
    }
  }

  async function handleViewResume(fileId: string) {
    try {
      const res = await apiRequest<{ data: { download_url: string } }>(`/api/v1/files/${fileId}/download-url`);
      window.open(res.data.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      showError(err, "Unable to open resume PDF.");
    }
  }

  const visibleDrives = drives.filter((d) => (statusFilter === "all" ? true : d.status === statusFilter));

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Placement Drives & Official Offers"
        description="Workflow: Create Draft → Check Eligibility & Assign Recruiter → Publish Drive → Confirm Official Offers."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "list", label: "Drives & Management", count: drives.length },
          { id: "create", label: "Create Placement Drive" },
        ]}
      />

      {tab === "create" && (
        <Card className="p-6 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-900 mb-4">New Placement Drive</h2>
          <form onSubmit={handleCreateDrive} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <FieldLabel>Target Grad Batch / Year</FieldLabel>
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="">All Batches (All eligible cohorts)</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                      {b.graduationYear ? ` — ${formatBatchStanding(b.graduationYear)}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <FieldLabel>Role / Drive Title</FieldLabel>
              <Input name="title" required placeholder="Software Engineer (2027)" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Job Variation</FieldLabel>
                <select name="job_type" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                  <option value="full_time">Full Time (FTE)</option>
                  <option value="internship">Internship</option>
                  <option value="internship_plus_ppo">Intern + PPO</option>
                  <option value="ppo">Direct PPO</option>
                  <option value="trainee">Trainee</option>
                  <option value="contract_to_hire">Contract to Hire</option>
                  <option value="part_time">Part Time</option>
                </select>
              </div>
              <div>
                <FieldLabel>Work Mode</FieldLabel>
                <select name="work_mode" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                  <option value="onsite">Onsite</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="remote">Remote</option>
                </select>
              </div>
              <div>
                <FieldLabel>Location</FieldLabel>
                <Input name="location" placeholder="Bengaluru / Hybrid" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Min CTC (INR)</FieldLabel>
                <Input name="ctc_min" type="number" min="0" placeholder="600000" />
              </div>
              <div>
                <FieldLabel>Max CTC (INR)</FieldLabel>
                <Input name="ctc_max" type="number" min="0" placeholder="1200000" />
              </div>
              <div>
                <FieldLabel>Monthly Stipend (INR)</FieldLabel>
                <Input name="stipend_monthly" type="number" min="0" placeholder="40000" />
              </div>
            </div>
            <div>
              <FieldLabel>Compensation &amp; Variation Details</FieldLabel>
              <Input name="compensation_details" placeholder="Stipend + PPO conversion, retention bonus, bond info..." />
            </div>
            <div>
              <FieldLabel>Required Skills (comma-separated)</FieldLabel>
              <Input
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder="React, TypeScript, Node.js, PostgreSQL"
              />
            </div>
            <div>
              <FieldLabel>Job Description (JD)</FieldLabel>
              <textarea
                name="jd_markdown"
                rows={3}
                placeholder="Role responsibilities, selection rounds, and expectations..."
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Min CGPA</FieldLabel>
                <Input name="min_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="7.0" />
              </div>
              <div>
                <FieldLabel>Max Active Backlogs</FieldLabel>
                <Input name="max_active_backlogs" type="number" min="0" max="20" defaultValue="0" />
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
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Registration Deadline (optional)</FieldLabel>
                <Input name="registration_end_at" type="datetime-local" />
              </div>
              <div>
                <FieldLabel>Target Drive Date (optional)</FieldLabel>
                <Input name="drive_date" type="datetime-local" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" name="require_resume" defaultChecked />
              Require primary PDF resume to apply
            </label>
            <Button type="submit" disabled={busy !== null}>
              {busy === "create" ? "Saving..." : "Save Draft Drive"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "list" && (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(["all", "draft", "registration_open", "in_progress", "completed", "cancelled"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                      statusFilter === st ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {formatLabel(st)}
                  </button>
                ))}
              </div>
              <Button variant="secondary" onClick={() => setTab("create")}>
                + New Drive
              </Button>
            </div>

            {visibleDrives.length === 0 ? (
              <EmptyState title="No drives match this status" description="Create a draft drive to run eligibility checks and invite candidates." />
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleDrives.map((d) => (
                  <div key={d.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-slate-900">
                        {d.company_name} &mdash; {d.title}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatLabel(d.jobType)}
                        {d.ctcMax ? ` • ${formatInr(d.ctcMax)}` : ""} &bull; {d.eligible_count} eligible &bull;{" "}
                        {d.applicants_count} applied
                        {d.resultsSubmittedAt && !d.resultsConfirmedAt ? " • Recruiter results awaiting TPO confirmation" : ""}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          d.status === "registration_open"
                            ? "info"
                            : d.status === "completed"
                              ? "success"
                              : d.status === "cancelled"
                                ? "danger"
                                : "neutral"
                        }
                      >
                        {formatLabel(d.status)}
                      </Badge>
                      <Button
                        variant={selectedDrive?.id === d.id ? "primary" : "secondary"}
                        onClick={() => openDrivePanel(d)}
                      >
                        {selectedDrive?.id === d.id ? "Managing" : "Manage"}
                      </Button>
                      {d.status === "draft" && (
                        <Button disabled={busy !== null} onClick={() => handlePublish(d.id)}>
                          {busy === "publish" ? "Publishing..." : "Publish"}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {selectedDrive && (
            <Card className="p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {selectedDrive.company_name} — {selectedDrive.title}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Status: {formatLabel(selectedDrive.status)}
                    {selectedDrive.assigned_recruiters && selectedDrive.assigned_recruiters.length > 0
                      ? ` • Assigned: ${selectedDrive.assigned_recruiters.map((r) => r.fullName).join(", ")}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const shareUrl = `${window.location.origin}/apply/${selectedDrive.id}`;
                      void navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                      showNotice(`Shareable form link: ${shareUrl}`);
                    }}
                  >
                    Copy Share Link
                  </Button>
                  <Button variant="secondary" onClick={() => setShowFormConfig((v) => !v)}>
                    {showFormConfig ? "Close Form Builder" : `Form Builder (${selectedDrive.formSchema?.length ?? 0})`}
                  </Button>
                  <Button variant="secondary" disabled={busy !== null} onClick={handlePushDriveToGoogleSheet}>
                    {busy === "export-gsheet" ? "Exporting..." : "Push to Google Sheet"}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={() => handlePreviewEligibility(selectedDrive.id)}
                  >
                    {busy === "preview" ? "Checking..." : "Preview Eligibility"}
                  </Button>
                  {selectedDrive.status === "draft" && (
                    <Button disabled={busy !== null} onClick={() => handlePublish(selectedDrive.id)}>
                      {busy === "publish" ? "Publishing..." : "Publish Drive"}
                    </Button>
                  )}
                  {selectedDrive.status === "registration_open" && (
                    <Button
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() => handleCloseRegistration(selectedDrive.id)}
                    >
                      {busy === "close" ? "Closing..." : "Close Registration"}
                    </Button>
                  )}
                  {selectedDrive.status !== "completed" && selectedDrive.status !== "cancelled" && (
                    <Button
                      variant="danger"
                      disabled={busy !== null}
                      onClick={() => {
                        setShowCancelForm((v) => !v);
                        setCancelReason("");
                      }}
                    >
                      Cancel Drive
                    </Button>
                  )}
                </div>
              </div>

              {showFormConfig && (
                <form
                  onSubmit={handleSaveFormConfig}
                  className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">
                      Drive Registration Form &amp; Company Link Settings
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setFormFieldsDraft((prev) => [
                          ...prev,
                          {
                            id: `q_${Date.now()}_${prev.length}`,
                            key: "",
                            label: "",
                            type: "text",
                            required: false,
                            optionsText: "",
                          },
                        ])
                      }
                    >
                      + Add Question
                    </Button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Students&apos; Name, Roll No, Dept, Batch, CGPA, and Resume are automatically attached — add only extra company-specific questions here.
                  </p>
                  {formFieldsDraft.map((f, idx) => (
                    <div key={f.id} className="p-3 bg-white border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                      <div className="sm:col-span-2">
                        <FieldLabel>Question Label</FieldLabel>
                        <Input
                          required
                          value={f.label}
                          onChange={(e) => {
                            const v = e.target.value;
                            setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, label: v } : x)));
                          }}
                          placeholder="e.g. Preferred Work Location or GitHub URL"
                        />
                      </div>
                      <div>
                        <FieldLabel>Field Type</FieldLabel>
                        <select
                          value={f.type}
                          onChange={(e) => {
                            const v = e.target.value as "text" | "textarea" | "number" | "select" | "checkbox" | "url";
                            setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, type: v } : x)));
                          }}
                          className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs bg-white"
                        >
                          <option value="text">Short Text</option>
                          <option value="textarea">Long Text</option>
                          <option value="number">Number</option>
                          <option value="url">URL</option>
                          <option value="select">Dropdown</option>
                          <option value="checkbox">Checkbox</option>
                        </select>
                      </div>
                      <div className="flex items-center justify-between gap-2 pb-1.5">
                        <label className="flex items-center gap-1.5 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={f.required}
                            onChange={(e) => {
                              const c = e.target.checked;
                              setFormFieldsDraft((prev) => prev.map((x, i) => (i === idx ? { ...x, required: c } : x)));
                            }}
                          />
                          Required
                        </label>
                        <button
                          type="button"
                          onClick={() => setFormFieldsDraft((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-xs text-rose-700 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                      {f.type === "select" && (
                        <div className="sm:col-span-4">
                          <FieldLabel>Dropdown Options (comma-separated)</FieldLabel>
                          <Input
                            value={f.optionsText}
                            onChange={(e) => {
                              const v = e.target.value;
                              setFormFieldsDraft((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, optionsText: v } : x))
                              );
                            }}
                            placeholder="Bengaluru, Hyderabad, Pune"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                    <div>
                      <FieldLabel>External Company Form URL (optional — replaces 2nd confirmation form)</FieldLabel>
                      <Input
                        type="url"
                        value={extUrlDraft}
                        onChange={(e) => setExtUrlDraft(e.target.value)}
                        placeholder="https://company.wd1.myworkdayjobs.com/..."
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-800 pt-5">
                      <input
                        type="checkbox"
                        checked={reqExtConfirmDraft}
                        onChange={(e) => setReqExtConfirmDraft(e.target.checked)}
                      />
                      Track &ldquo;External Company Form Confirmed&rdquo; inside CampusSphere
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" disabled={busy !== null}>
                      {busy === "form-config" ? "Saving..." : "Save Form Settings"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setShowFormConfig(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}

              {showCancelForm && (
                <form
                  onSubmit={handleCancelDrive}
                  className="p-4 rounded-md bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1">
                    <FieldLabel>Cancellation Audit Reason (min 5 characters)</FieldLabel>
                    <Input
                      required
                      minLength={5}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="e.g. Role deferred by employer until next semester"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" variant="danger" disabled={busy !== null || cancelReason.trim().length < 5}>
                      {busy === "cancel" ? "Cancelling..." : "Confirm Cancel"}
                    </Button>
                    <Button type="button" variant="secondary" onClick={() => setShowCancelForm(false)}>
                      Keep Active
                    </Button>
                  </div>
                </form>
              )}

              <div className="bg-slate-50 p-3.5 rounded-md border border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-52">
                    <FieldLabel>Assign Authorized Recruiter to Drive</FieldLabel>
                    <select
                      value={assignRecruiterId}
                      onChange={(e) => setAssignRecruiterId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="">Select recruiter...</option>
                      {recruiters.map((r) => (
                        <option key={r.recruiterId} value={r.recruiterId}>
                          {r.fullName} ({r.companyName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    variant="secondary"
                    disabled={busy !== null || !assignRecruiterId}
                    onClick={handleAssignRecruiter}
                  >
                    {busy === "assign" ? "Assigning..." : "Assign Recruiter"}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={canUpdateStages} onChange={(e) => setCanUpdateStages(e.target.checked)} />
                    Can update stages
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={canScheduleInterviews}
                      onChange={(e) => setCanScheduleInterviews(e.target.checked)}
                    />
                    Can schedule interviews
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={canExportApplicants}
                      onChange={(e) => setCanExportApplicants(e.target.checked)}
                    />
                    Can export applicants
                  </label>
                </div>
              </div>

              {preview && (
                <div className="border border-slate-200 rounded-md p-4">
                  <div className="text-sm font-semibold text-slate-900 mb-2">
                    Eligibility Preview: {preview.eligible_count} Eligible / {preview.ineligible_count} Ineligible (of{" "}
                    {preview.total_students})
                  </div>
                  {preview.failure_breakdown.length > 0 && (
                    <div className="text-xs text-slate-600 mb-3">
                      Reasons: {preview.failure_breakdown.map((f) => `${f.reason} (${f.count})`).join(" | ")}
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
                                <Badge tone="success">
                                  {s.evaluation.overridden ? "Eligible (Override)" : "Eligible"}
                                </Badge>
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
                          {overrideTarget.overrideType === "force_eligible" ? "Allow" : "Exclude"}{" "}
                          {overrideTarget.fullName} — Audit Reason (required)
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
                <div className="mb-4 p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="info">{formatLabel(selectedDrive.jobType)}</Badge>
                    <Badge tone="neutral">{formatLabel(selectedDrive.workMode)}</Badge>
                    {selectedDrive.ctcMax && <Badge tone="neutral">CTC {formatInr(selectedDrive.ctcMax)}</Badge>}
                    {selectedDrive.stipendMonthly && (
                      <Badge tone="neutral">Stipend {formatInr(selectedDrive.stipendMonthly)}/mo</Badge>
                    )}
                    {selectedDrive.location && <span className="text-slate-600">{selectedDrive.location}</span>}
                  </div>
                  {selectedDrive.compensationDetails && (
                    <div className="text-slate-700">{selectedDrive.compensationDetails}</div>
                  )}
                  {selectedDrive.requiredSkills && selectedDrive.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-500 font-medium">Skills:</span>
                      {selectedDrive.requiredSkills.map((sk) => (
                        <Badge key={sk} tone="info">
                          {sk}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {selectedDrive.jdMarkdown && (
                    <div className="text-slate-600 whitespace-pre-wrap border-t border-slate-200 pt-2">
                      {selectedDrive.jdMarkdown}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: "kanban", label: `Kanban Rounds (${applicants.length})` },
                        { id: "table", label: `Registered (${applicants.length})` },
                        { id: "not_registered", label: `Eligible — Not Registered (${notRegistered.length})` },
                        { id: "ineligible", label: `Ineligible (${ineligibleStudents.length})` },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setApplicantView(v.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition ${
                          applicantView === v.id
                            ? "bg-slate-900 text-white"
                            : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                  {applicants.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        onClick={() =>
                          downloadCsv(
                            `${selectedDrive.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-applicants.csv`,
                            ["Roll No", "Name", "Email", "CGPA", "Stage", "Status"],
                            applicants.map((a) => [
                              a.rollNumber,
                              a.fullName,
                              a.email,
                              a.currentCgpa ?? "0.00",
                              a.current_stage_name ?? "Registered",
                              a.status,
                            ])
                          )
                        }
                      >
                        Export CSV
                      </Button>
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
                      <Button
                        variant="secondary"
                        disabled={busy !== null || selectedAppIds.length === 0}
                        onClick={handleAdvanceStage}
                      >
                        {busy === "stage" ? "Updating..." : `Update Stage (${selectedAppIds.length})`}
                      </Button>
                      <Button
                        disabled={busy !== null || selectedAppIds.length === 0}
                        onClick={() => setShowOfferConfirm((v) => !v)}
                      >
                        Confirm Official Offers ({selectedAppIds.length})
                      </Button>
                    </div>
                  )}
                </div>

                {showOfferConfirm && selectedAppIds.length > 0 && (
                  <form
                    onSubmit={handleConfirmOfficialOffers}
                    className="mb-4 p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3"
                  >
                    <div className="text-sm font-semibold text-slate-900">
                      Release Official Offer Details ({selectedAppIds.length} candidate(s))
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div>
                        <FieldLabel>Offer Type</FieldLabel>
                        <select
                          value={offerType}
                          onChange={(e) => setOfferType(e.target.value as "fte" | "internship" | "internship_plus_ppo")}
                          className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                        >
                          <option value="fte">Full Time (FTE)</option>
                          <option value="internship">Internship</option>
                          <option value="internship_plus_ppo">Intern + PPO</option>
                        </select>
                      </div>
                      <div>
                        <FieldLabel>Annual CTC (INR)</FieldLabel>
                        <Input
                          type="number"
                          min="0"
                          value={offerCtc}
                          onChange={(e) => setOfferCtc(e.target.value)}
                          placeholder="e.g. 1200000"
                        />
                      </div>
                      <div>
                        <FieldLabel>Monthly Stipend (optional)</FieldLabel>
                        <Input
                          type="number"
                          min="0"
                          value={offerStipend}
                          onChange={(e) => setOfferStipend(e.target.value)}
                          placeholder="e.g. 50000"
                        />
                      </div>
                      <div>
                        <FieldLabel>Joining Date (optional)</FieldLabel>
                        <Input type="date" value={offerJoiningDate} onChange={(e) => setOfferJoiningDate(e.target.value)} />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busy !== null}>
                        {busy === "confirm" ? "Releasing Offers..." : "Confirm & Email Offers"}
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setShowOfferConfirm(false)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}

                {applicantView === "kanban" && (
                  <RecruitmentKanbanBoard
                    driveId={selectedDrive.id}
                    stages={selectedDrive.stages}
                    applicants={applicants}
                    canEditStages={true}
                    selectedAppIds={selectedAppIds}
                    onToggleSelect={(appId) =>
                      setSelectedAppIds((prev) =>
                        prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
                      )
                    }
                    onOpenResume={handleViewResume}
                    onRefresh={() => openDrivePanel(selectedDrive)}
                    onNotice={showNotice}
                    onError={showError}
                  />
                )}

                {applicantView === "table" &&
                  (applicants.length === 0 ? (
                    <EmptyState title="No student applications submitted yet" />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5 w-8">Sel</th>
                            <th className="px-3 py-2.5">Roll No</th>
                            <th className="px-3 py-2.5">Candidate</th>
                            <th className="px-3 py-2.5">Current Stage</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">Form &amp; Ext Confirm</th>
                            <th className="px-3 py-2.5">Resume</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {applicants.map((a) => {
                            const checked = selectedAppIds.includes(a.applicationId);
                            return (
                              <tr key={a.applicationId}>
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
                                  {a.fullName} ({a.currentCgpa ?? "0.00"} CGPA)
                                </td>
                                <td className="px-3 py-2.5 text-slate-700">{a.current_stage_name ?? "Registered"}</td>
                                <td className="px-3 py-2.5">
                                  <Badge
                                    tone={a.status === "selected" ? "success" : a.status === "rejected" ? "danger" : "info"}
                                  >
                                    {formatLabel(a.status)}
                                  </Badge>
                                </td>
                                <td className="px-3 py-2.5 text-xs text-slate-600">
                                  {a.externalConfirmedAt && <Badge tone="success">External Confirmed</Badge>}
                                  {a.externalConfirmationRef && (
                                    <div className="text-slate-500">Ref: {a.externalConfirmationRef}</div>
                                  )}
                                  {a.customAnswers &&
                                    Object.entries(a.customAnswers).map(([k, v]) => (
                                      <div key={k}>
                                        <span className="font-medium text-slate-700">{k}:</span> {String(v)}
                                      </div>
                                    ))}
                                  {!a.externalConfirmedAt &&
                                    (!a.customAnswers || Object.keys(a.customAnswers).length === 0) &&
                                    "—"}
                                </td>
                                <td className="px-3 py-2.5">
                                  {a.resumeFileId ? (
                                    <button
                                      type="button"
                                      onClick={() => handleViewResume(a.resumeFileId!)}
                                      className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                                    >
                                      View PDF
                                    </button>
                                  ) : (
                                    <span className="text-xs text-slate-400">None</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}

                {applicantView === "not_registered" &&
                  (notRegistered.length === 0 ? (
                    <EmptyState
                      title="No pending eligible registrations"
                      description="All currently eligible students have already applied to this drive."
                    />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5">Roll No</th>
                            <th className="px-3 py-2.5">Student</th>
                            <th className="px-3 py-2.5">Cohort</th>
                            <th className="px-3 py-2.5">CGPA / Backlogs</th>
                            <th className="px-3 py-2.5">Placement</th>
                            <th className="px-3 py-2.5">Resume</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {notRegistered.map((s) => (
                            <tr key={s.studentId}>
                              <td className="px-3 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                              <td className="px-3 py-2.5">
                                <div className="font-medium text-slate-900">{s.fullName}</div>
                                <div className="text-xs text-slate-500">{s.email}</div>
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-700">
                                {s.branchCode} &bull; {s.batchLabel}
                              </td>
                              <td className="px-3 py-2.5 tabular-nums text-xs">
                                {s.currentCgpa.toFixed(2)} &bull; {s.activeBacklogs} backlogs
                              </td>
                              <td className="px-3 py-2.5">
                                <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                                  {formatLabel(s.placementStatus)}
                                </Badge>
                              </td>
                              <td className="px-3 py-2.5">
                                <Badge tone={s.hasPrimaryResume ? "success" : "warn"}>
                                  {s.hasPrimaryResume ? "Uploaded" : "Missing"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}

                {applicantView === "ineligible" &&
                  (ineligibleStudents.length === 0 ? (
                    <EmptyState title="No ineligible students for this drive" />
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-3 py-2.5">Roll No</th>
                            <th className="px-3 py-2.5">Student</th>
                            <th className="px-3 py-2.5">CGPA</th>
                            <th className="px-3 py-2.5">Placement</th>
                            <th className="px-3 py-2.5">Unmet Criteria</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ineligibleStudents.map((s) => (
                            <tr key={s.studentId}>
                              <td className="px-3 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                              <td className="px-3 py-2.5">
                                {s.fullName} ({s.branchCode})
                              </td>
                              <td className="px-3 py-2.5 tabular-nums text-xs">{s.currentCgpa.toFixed(2)}</td>
                              <td className="px-3 py-2.5">
                                <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                                  {formatLabel(s.placementStatus)}
                                </Badge>
                              </td>
                              <td className="px-3 py-2.5 text-xs text-rose-700">{s.unmetReasons.join("; ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
              </div>

              <DriveSchedulePanel
                driveId={selectedDrive.id}
                canSchedule={true}
                schedules={schedules}
                applicants={applicants}
                stages={selectedDrive.stages}
                busy={busy}
                setBusy={setBusy}
                onSuccess={showNotice}
                onError={showError}
                onReload={() => openDrivePanel(selectedDrive)}
              />
            </Card>
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
