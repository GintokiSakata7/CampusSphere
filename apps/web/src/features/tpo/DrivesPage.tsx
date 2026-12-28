import { ArrowLeft, MoreHorizontal, Pencil, Search, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  createEmptyFormFieldDraft,
  DriveFormFieldBuilder,
  serializeFormFieldDrafts,
  type DriveFormField,
  type DriveFormFieldDraft,
} from "../../components/DriveFormFieldBuilder.js";
import { DriveFormsAndSheetsPanel } from "../../components/DriveFormsAndSheetsPanel.js";
import {
  DriveRegisteredStudentsPanel,
  type IneligibleCohortRow,
  type NotRegisteredCohortRow,
  type RegisteredApplicantRow,
} from "../../components/DriveRegisteredStudentsPanel.js";
import { DriveSchedulePanel, type ScheduleItem } from "../../components/DriveSchedulePanel.js";
import {
  ActionMenu,
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  LoadingCard,
  MonogramAvatar,
  PageHeader,
  SlideOverDrawer,
  StatusDot,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, checkEmailAvailability, peekCachedApiResponse } from "../../lib/api.js";
import { formatBatchStanding, formatDateTime, formatInr, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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
  vacancyCount?: number | null;
  status: string;
  ctcMin: string | null;
  ctcMax: string | null;
  stipendMonthly: string | null;
  compensationDetails: string | null;
  requiredSkills?: string[];
  jdMarkdown: string | null;
  driveDate: string | null;
  registrationEndAt: string | null;
  rules?: {
    minCgpa?: string;
    maxActiveBacklogs?: number;
    allowedBranchIds?: string[] | null;
    allowedBatchIds?: string[] | null;
    placedStudentPolicy?: "allow_all" | "unplaced_only";
    requireResume?: boolean;
  } | null;
  formSchema?: DriveFormField[];
  externalFormUrl?: string | null;
  requiresExternalConfirmation?: boolean;
  applicants_count: number;
  eligible_count: number;
  resultsSubmittedAt: string | null;
  resultsConfirmedAt: string | null;
  stages: DriveStageRow[];
  assigned_recruiters?: Array<{ recruiterId: string; fullName: string; email: string }>;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

interface SimpleOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  graduationYear?: number;
  fullName?: string;
  companyName?: string;
  companyId?: string;
  recruiterId?: string;
}

export function DrivesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const cachedDrives = peekCachedApiResponse<{ data: DriveRow[] }>("/api/v1/drives")?.data.data;
  const cachedCompanies = peekCachedApiResponse<{ data: SimpleOpt[] }>("/api/v1/companies")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: SimpleOpt[] }>("/api/v1/org/batches")?.data.data;
  const cachedBranches = peekCachedApiResponse<{ data: SimpleOpt[] }>("/api/v1/org/branches")?.data.data;
  const cachedRecruiters = peekCachedApiResponse<{ data: SimpleOpt[] }>("/api/v1/companies/recruiters")?.data.data;

  const [drives, setDrives] = useState<DriveRow[]>(() => (Array.isArray(cachedDrives) ? cachedDrives : []));
  const [companies, setCompanies] = useState<SimpleOpt[]>(() => (Array.isArray(cachedCompanies) ? cachedCompanies : []));
  const [batches, setBatches] = useState<SimpleOpt[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [branches, setBranches] = useState<SimpleOpt[]>(() => (Array.isArray(cachedBranches) ? cachedBranches : []));
  const [recruiters, setRecruiters] = useState<SimpleOpt[]>(() => (Array.isArray(cachedRecruiters) ? cachedRecruiters : []));

  const [tab, setTab] = useState<"list" | "create">("list");
  const [loading, setLoading] = useState(() => !cachedDrives);
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [driveTab, setDriveTab] = useState<"students" | "overview" | "forms-sheets" | "schedule">("students");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [driveSearch, setDriveSearch] = useState("");
  const [selectedDrive, setSelectedDrive] = useState<DriveRow | null>(null);
  const autoOpenedDriveRef = useRef<string | null>(null);
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [applicants, setApplicants] = useState<RegisteredApplicantRow[]>([]);
  const [notRegistered, setNotRegistered] = useState<NotRegisteredCohortRow[]>([]);
  const [ineligibleStudents, setIneligibleStudents] = useState<IneligibleCohortRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [skillsInput, setSkillsInput] = useState("Data Structures, TypeScript, SQL");

  // Round structure editing state inside Structure & Data
  const [newRoundName, setNewRoundName] = useState("");
  const [newRoundCategory, setNewRoundCategory] = useState("technical_interview");
  const [editingStageId, setEditingStageId] = useState<string | null>(null);
  const [editingStageName, setEditingStageName] = useState("");

  // Inline / existing recruiter assignment inside Overview
  const [overviewRecMode, setOverviewRecMode] = useState<"existing" | "invite">("existing");
  const [assignRecruiterId, setAssignRecruiterId] = useState("");
  const [overviewHrName, setOverviewHrName] = useState("");
  const [overviewHrEmail, setOverviewHrEmail] = useState("");
  const [overviewHrDesignation, setOverviewHrDesignation] = useState("");
  const [canUpdateStages, setCanUpdateStages] = useState(true);
  const [canScheduleInterviews, setCanScheduleInterviews] = useState(true);
  const [canExportApplicants, setCanExportApplicants] = useState(false);

  // Create Drive form state (supports existing OR manually typed company & optional HR)
  const [companyMode, setCompanyMode] = useState<"existing" | "manual">("existing");
  const [companyId, setCompanyId] = useState("");
  const [manualCompanyName, setManualCompanyName] = useState("");
  const [manualCompanyTier, setManualCompanyTier] = useState("Product");
  const [manualCompanySector, setManualCompanySector] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const [createRecMode, setCreateRecMode] = useState<"none" | "existing" | "invite">("none");
  const [createRecruiterId, setCreateRecruiterId] = useState("");
  const [createHrName, setCreateHrName] = useState("");
  const [createHrEmail, setCreateHrEmail] = useState("");
  const [createHrDesignation, setCreateHrDesignation] = useState("");
  const [createRequireResume, setCreateRequireResume] = useState(true);
  const [createFormFields, setCreateFormFields] = useState<DriveFormFieldDraft[]>([]);
  const [showStandardFormFields, setShowStandardFormFields] = useState(false);

  const createHrEmailCheck = useEmailAvailability(createHrEmail, tab === "create" && createRecMode === "invite");
  const overviewHrEmailCheck = useEmailAvailability(
    overviewHrEmail,
    tab === "list" && Boolean(selectedDrive) && driveTab === "overview" && overviewRecMode === "invite"
  );

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  // Inline Edit Drive state
  const [showEditDrive, setShowEditDrive] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editJobType, setEditJobType] = useState("full_time");
  const [editWorkMode, setEditWorkMode] = useState("onsite");
  const [editLocation, setEditLocation] = useState("");
  const [editVacancy, setEditVacancy] = useState("");
  const [editCtcMin, setEditCtcMin] = useState("");
  const [editCtcMax, setEditCtcMax] = useState("");
  const [editStipend, setEditStipend] = useState("");
  const [editCompDetails, setEditCompDetails] = useState("");
  const [editSkills, setEditSkills] = useState("");
  const [editJd, setEditJd] = useState("");
  const [editBatchId, setEditBatchId] = useState("");
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);
  const [editMinCgpa, setEditMinCgpa] = useState("7.0");
  const [editMaxBacklogs, setEditMaxBacklogs] = useState("0");
  const [editPlacedPolicy, setEditPlacedPolicy] = useState<"allow_all" | "unplaced_only">("allow_all");
  const [editRequireResume, setEditRequireResume] = useState(true);
  const [editRegDeadline, setEditRegDeadline] = useState("");
  const [editDriveDate, setEditDriveDate] = useState("");

  // Quick-add participating department inline state (Create & Edit Drive)
  const [newDeptCode, setNewDeptCode] = useState("");
  const [newDeptName, setNewDeptName] = useState("");

  const [overrideTarget, setOverrideTarget] = useState<{
    studentId: string;
    fullName: string;
    overrideType: "force_eligible" | "force_ineligible";
  } | null>(null);
  const [overrideReason, setOverrideReason] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(async () => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/drives"));
    try {
      const [d, c, b, br, r] = await Promise.all([
        apiRequestCached<{ data: DriveRow[] }>("/api/v1/drives", undefined, { silent: hasCached }),
        apiRequestCached<{ data: SimpleOpt[] }>("/api/v1/companies", undefined, { silent: hasCached }),
        apiRequestCached<{ data: SimpleOpt[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
        apiRequestCached<{ data: SimpleOpt[] }>("/api/v1/org/branches", undefined, { silent: hasCached }),
        apiRequestCached<{ data: SimpleOpt[] }>("/api/v1/companies/recruiters", undefined, { silent: hasCached }),
      ]);
      const driveList = Array.isArray(d.data) ? d.data : [];
      const companyList = Array.isArray(c.data) ? c.data : [];
      setDrives(driveList);
      setCompanies(companyList);
      setBatches(Array.isArray(b.data) ? b.data : []);
      setBranches(Array.isArray(br.data) ? br.data : []);
      setRecruiters(Array.isArray(r.data) ? r.data : []);
      setCompanyId((prev) => prev || (companyList.length === 1 ? companyList[0]!.id : ""));
      if (companyList.length === 0) {
        setCompanyMode("manual");
      }
      setSelectedDrive((cur) => (cur ? driveList.find((x) => x.id === cur.id) ?? cur : null));
      return driveList;
    } catch (err) {
      showError(err, "Failed to load drives.");
      return [];
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateDrive(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (companyMode === "existing" && !companyId) {
      showError(new Error("Select an existing company or switch to Type New Company."), "Select a company first.");
      return;
    }
    if (companyMode === "manual" && manualCompanyName.trim().length < 2) {
      showError(new Error("Enter a valid company name."), "Enter a company name.");
      return;
    }
    if (createRecMode === "invite" && createHrEmailCheck.isBlocked && createHrEmailCheck.conflictMessage) {
      showError(new Error(createHrEmailCheck.conflictMessage), createHrEmailCheck.conflictMessage);
      return;
    }

    const form = e.currentTarget;
    setBusy("create");
    const fd = new FormData(form);
    const deadlineRaw = String(fd.get("registration_end_at") || "");
    const driveDateRaw = String(fd.get("drive_date") || "");
    const vacancyRaw = String(fd.get("vacancy_count") || "");
    const skills = skillsInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);
    try {
      if (createRecMode === "invite" && createHrEmail.trim()) {
        const precheck = await checkEmailAvailability(createHrEmail.trim());
        if (!precheck.data.available && precheck.data.conflict) {
          throw new Error(precheck.data.conflict.message);
        }
      }

      const res = await apiRequest<{
        data: {
          drive: { id: string; title: string; google_form_url?: string | null };
          company: { id: string; name: string };
          recruiter_invite?: { activation_path: string; email_delivery?: { status?: string } } | null;
          google_form?: { generated: boolean; responder_uri?: string | null; reason?: string; message?: string };
        };
      }>("/api/v1/drives", {
        method: "POST",
        body: JSON.stringify({
          ...(companyMode === "existing"
            ? { company_id: companyId }
            : {
                company_name: manualCompanyName.trim(),
                company_tier: manualCompanyTier,
                company_sector: manualCompanySector.trim() || undefined,
              }),
          ...(createRecMode === "existing" && createRecruiterId ? { recruiter_id: createRecruiterId } : {}),
          ...(createRecMode === "invite" && createHrName.trim() && createHrEmail.trim()
            ? {
                recruiter_invite: {
                  full_name: createHrName.trim(),
                  email: createHrEmail.trim(),
                  designation: createHrDesignation.trim() || undefined,
                },
              }
            : {}),
          allowed_batch_ids: selectedBatchId ? [selectedBatchId] : [],
          allowed_branch_ids: selectedBranchIds,
          title: String(fd.get("title")),
          job_type: String(fd.get("job_type")),
          work_mode: String(fd.get("work_mode") || "onsite"),
          ctc_min: fd.get("ctc_min") ? Number(fd.get("ctc_min")) : undefined,
          ctc_max: fd.get("ctc_max") ? Number(fd.get("ctc_max")) : undefined,
          stipend_monthly: fd.get("stipend_monthly") ? Number(fd.get("stipend_monthly")) : undefined,
          compensation_details: String(fd.get("compensation_details") || "") || undefined,
          location: String(fd.get("location") || "") || undefined,
          vacancy_count: vacancyRaw ? Number.parseInt(vacancyRaw, 10) : undefined,
          required_skills: skills,
          jd_markdown: String(fd.get("jd_markdown") || "") || undefined,
          min_cgpa: Number(fd.get("min_cgpa") || 0),
          max_active_backlogs: Number(fd.get("max_active_backlogs") || 0),
          placed_student_policy: String(fd.get("placed_student_policy") || "allow_all"),
          require_resume: createRequireResume,
          form_schema: serializeFormFieldDrafts(createFormFields),
          drive_date: driveDateRaw ? new Date(driveDateRaw).toISOString() : undefined,
          registration_end_at: deadlineRaw ? new Date(deadlineRaw).toISOString() : undefined,
        }),
      });
      form.reset();
      setManualCompanyName("");
      setManualCompanySector("");
      setSelectedBranchIds([]);
      setCreateRequireResume(true);
      setCreateFormFields([]);
      setCreateRecMode("none");
      setCreateRecruiterId("");
      setCreateHrName("");
      setCreateHrEmail("");
      setCreateHrDesignation("");
      const inviteMsg = res.data.recruiter_invite
        ? ` HR invite created (${res.data.recruiter_invite.email_delivery?.status ?? "queued"}). Link: ${window.location.origin}${res.data.recruiter_invite.activation_path}`
        : "";
      const formMsg = res.data.google_form?.generated && res.data.google_form.responder_uri
        ? ` Google Form generated (${res.data.google_form.responder_uri}).`
        : res.data.google_form?.reason === "missing_forms_write_scope"
          ? " Reconnect Google Workspace in Forms & Company Sheets to auto-generate its Google Form."
          : res.data.google_form?.reason === "google_not_connected"
            ? " Connect Google Workspace in Forms & Company Sheets to auto-generate its Google Form."
            : "";
      showNotice(`Draft drive "${res.data.drive.title}" created for ${res.data.company.name}.${formMsg}${inviteMsg}`);
      const latestDrives = await load();
      setTab("list");
      const createdFull = latestDrives.find((x) => x.id === res.data.drive.id);
      if (createdFull) {
        await openDrivePanel(createdFull, "students");
      }
    } catch (err) {
      showError(err, "Failed to create drive.");
    } finally {
      setBusy(null);
    }
  }

  const openDrivePanel = useCallback(async (
    d: DriveRow,
    nextDriveTab?: "students" | "overview" | "forms-sheets" | "schedule"
  ) => {
    setTab("list");
    setSelectedDrive(d);
    if (nextDriveTab) {
      setDriveTab(nextDriveTab);
    }
    autoOpenedDriveRef.current = d.id;
    setSearchParams({ driveId: d.id });
    setPreview(null);
    setShowCancelForm(false);
    setShowEditDrive(false);
    setApplicants([]);
    setNotRegistered([]);
    setIneligibleStudents([]);
    setSchedules([]);
    setLoadingDrive(true);
    try {
      const [appRes, schedRes] = await Promise.all([
        apiRequest<{
          data: {
            stages: DriveStageRow[];
            applicants: RegisteredApplicantRow[];
            not_registered?: NotRegisteredCohortRow[];
            ineligible_students?: IneligibleCohortRow[];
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
    } finally {
      setLoadingDrive(false);
    }
  }, [setSearchParams]);

  function exitDriveWorkspace() {
    autoOpenedDriveRef.current = null;
    setSelectedDrive(null);
    setTab("list");
    setSearchParams({});
  }

  function openCreateDrive() {
    setSelectedDrive(null);
    setTab("create");
    setSearchParams({ tab: "create" });
  }

  useEffect(() => {
    const requestedNewForCompany = searchParams.get("newForCompany");
    const requestedTabParam = searchParams.get("tab");
    if (requestedNewForCompany) {
      setCompanyMode("existing");
      setCompanyId(requestedNewForCompany);
      setTab("create");
    } else if (requestedTabParam === "create") {
      setTab("create");
    }

    const requestedDriveId = searchParams.get("driveId");
    const requestedTab = searchParams.get("tab");
    const targetSubTab =
      requestedTab === "overview" || requestedTab === "forms-sheets" || requestedTab === "schedule"
        ? requestedTab
        : "students";
    if (requestedDriveId && drives.length > 0 && autoOpenedDriveRef.current !== requestedDriveId) {
      const match = drives.find((d) => d.id === requestedDriveId);
      if (match) {
        autoOpenedDriveRef.current = requestedDriveId;
        setTab("list");
        void openDrivePanel(match, targetSubTab);
      }
    }
  }, [drives, openDrivePanel, searchParams]);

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

  async function handleQuickAddDepartment(onSelectId: (branchId: string) => void) {
    const code = newDeptCode.trim().toUpperCase();
    const name = (newDeptName.trim() || code).trim();
    if (busy || code.length < 1 || name.length < 2) return;
    setBusy("add-dept");
    try {
      await apiRequest("/api/v1/org/departments", {
        method: "POST",
        body: JSON.stringify({ code, name }),
      });
      const updatedBranches = await apiRequest<{ data: SimpleOpt[] }>("/api/v1/org/branches");
      const branchList = Array.isArray(updatedBranches.data) ? updatedBranches.data : [];
      setBranches(branchList);
      const createdBranch = branchList.find((b) => (b.code ?? "").toUpperCase() === code);
      if (createdBranch) onSelectId(createdBranch.id);
      setNewDeptCode("");
      setNewDeptName("");
      showNotice(`Added participating department "${code}" (${name}).`);
    } catch (err) {
      showError(err, "Unable to add department (it may already exist).");
    } finally {
      setBusy(null);
    }
  }

  function renderDepartmentSelector(
    selectedIds: string[],
    setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>
  ) {
    return (
      <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldLabel>
            Participating Departments / Branches (leave all unchecked for All Departments)
          </FieldLabel>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              Clear (Allow All)
            </button>
          )}
        </div>

        {branches.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {branches.map((br) => {
              const checked = selectedIds.includes(br.id);
              return (
                <label
                  key={br.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer ${
                    checked
                      ? "bg-[#0A2E2B] text-white border-[#0A2E2B]"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={checked}
                    onChange={(e) =>
                      setSelectedIds((prev) =>
                        e.target.checked ? [...prev, br.id] : prev.filter((id) => id !== br.id)
                      )
                    }
                  />
                  {br.code ?? br.name}
                </label>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No departments added for this college yet. Add participating departments below (e.g. CSE, ECE, IT):
          </p>
        )}

        <div className="flex flex-wrap items-end gap-2 pt-1">
          <div className="w-28">
            <Input
              value={newDeptCode}
              onChange={(e) => setNewDeptCode(e.target.value)}
              placeholder="Code (CSE)"
              aria-label="New Department Code"
            />
          </div>
          <div className="flex-1 min-w-44">
            <Input
              value={newDeptName}
              onChange={(e) => setNewDeptName(e.target.value)}
              placeholder="Department Name (Computer Science)"
              aria-label="New Department Name"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={busy !== null || newDeptCode.trim().length < 1}
            onClick={() =>
              void handleQuickAddDepartment((id) =>
                setSelectedIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
              )
            }
          >
            {busy === "add-dept" ? "Adding..." : "+ Add Department"}
          </Button>
        </div>
      </div>
    );
  }

  function startEditDrive(d: DriveRow) {
    setDriveTab("overview");
    setShowCancelForm(false);
    setEditTitle(d.title);
    setEditJobType(d.jobType);
    setEditWorkMode(d.workMode);
    setEditLocation(d.location ?? "");
    setEditVacancy(d.vacancyCount !== null && d.vacancyCount !== undefined ? String(d.vacancyCount) : "");
    setEditCtcMin(d.ctcMin ? String(Number(d.ctcMin)) : "");
    setEditCtcMax(d.ctcMax ? String(Number(d.ctcMax)) : "");
    setEditStipend(d.stipendMonthly ? String(Number(d.stipendMonthly)) : "");
    setEditCompDetails(d.compensationDetails ?? "");
    setEditSkills((d.requiredSkills ?? []).join(", "));
    setEditJd(d.jdMarkdown ?? "");
    setEditBatchId(d.rules?.allowedBatchIds?.[0] ?? "");
    setEditBranchIds(d.rules?.allowedBranchIds ?? []);
    setEditMinCgpa(d.rules?.minCgpa ?? "0");
    setEditMaxBacklogs(String(d.rules?.maxActiveBacklogs ?? 0));
    setEditPlacedPolicy(d.rules?.placedStudentPolicy === "unplaced_only" ? "unplaced_only" : "allow_all");
    setEditRequireResume(d.rules?.requireResume ?? true);
    setEditRegDeadline(toDatetimeLocalValue(d.registrationEndAt));
    setEditDriveDate(toDatetimeLocalValue(d.driveDate));
    setShowEditDrive(true);
  }

  async function handleSaveEditDrive(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive) return;
    setBusy("edit-drive");
    try {
      const skills = editSkills
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 30);

      await apiRequest(`/api/v1/drives/${selectedDrive.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: editTitle.trim(),
          job_type: editJobType,
          work_mode: editWorkMode,
          location: editLocation.trim() || null,
          vacancy_count: editVacancy.trim() ? Number.parseInt(editVacancy, 10) : null,
          ctc_min: editCtcMin.trim() ? Number(editCtcMin) : null,
          ctc_max: editCtcMax.trim() ? Number(editCtcMax) : null,
          stipend_monthly: editStipend.trim() ? Number(editStipend) : null,
          compensation_details: editCompDetails.trim() || null,
          required_skills: skills,
          jd_markdown: editJd.trim() || null,
          allowed_batch_ids: editBatchId ? [editBatchId] : [],
          allowed_branch_ids: editBranchIds,
          min_cgpa: Number(editMinCgpa || 0),
          max_active_backlogs: Number(editMaxBacklogs || 0),
          placed_student_policy: editPlacedPolicy,
          require_resume: editRequireResume,
          registration_end_at: editRegDeadline ? new Date(editRegDeadline).toISOString() : null,
          drive_date: editDriveDate ? new Date(editDriveDate).toISOString() : null,
        }),
      });
      showNotice(`Updated "${editTitle.trim()}".`);
      setShowEditDrive(false);
      await load();
      if (preview) {
        await handlePreviewEligibility(selectedDrive.id);
      }
    } catch (err) {
      showError(err, "Failed to update drive.");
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
    if (busy || !selectedDrive) return;
    if (overviewRecMode === "existing" && !assignRecruiterId) return;
    if (overviewRecMode === "invite") {
      if (!overviewHrName.trim() || !overviewHrEmail.trim()) {
        showError(new Error("Enter HR name and work email."), "Enter HR name and work email.");
        return;
      }
      if (overviewHrEmailCheck.isBlocked && overviewHrEmailCheck.conflictMessage) {
        showError(new Error(overviewHrEmailCheck.conflictMessage), overviewHrEmailCheck.conflictMessage);
        return;
      }
    }
    setBusy("assign");
    try {
      if (overviewRecMode === "invite") {
        const precheck = await checkEmailAvailability(overviewHrEmail.trim());
        if (!precheck.data.available && precheck.data.conflict) {
          throw new Error(precheck.data.conflict.message);
        }
      }

      const res = await apiRequest<{
        data: { invited?: boolean; activation_path?: string; email_delivery?: { status?: string } };
      }>(`/api/v1/drives/${selectedDrive.id}/recruiters`, {
        method: "POST",
        body: JSON.stringify(
          overviewRecMode === "existing"
            ? {
                recruiter_id: assignRecruiterId,
                can_update_stages: canUpdateStages,
                can_schedule_interviews: canScheduleInterviews,
                can_export_applicants: canExportApplicants,
              }
            : {
                recruiter_invite: {
                  full_name: overviewHrName.trim(),
                  email: overviewHrEmail.trim(),
                  designation: overviewHrDesignation.trim() || undefined,
                },
                can_update_stages: canUpdateStages,
                can_schedule_interviews: canScheduleInterviews,
                can_export_applicants: canExportApplicants,
              }
        ),
      });

      if (res.data.invited) {
        showNotice(
          `HR invitation sent (${res.data.email_delivery?.status ?? "queued"}). Auto-assigned on activation: ${window.location.origin}${res.data.activation_path}`
        );
        setOverviewHrName("");
        setOverviewHrEmail("");
        setOverviewHrDesignation("");
      } else {
        showNotice("Recruiter assigned to drive.");
        setAssignRecruiterId("");
      }
      await load();
    } catch (err) {
      showError(err, "Failed to assign or invite recruiter.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAddRound(e: FormEvent) {
    e.preventDefault();
    if (busy || !selectedDrive || newRoundName.trim().length < 2) return;
    setBusy("add-round");
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/stages`, {
        method: "POST",
        body: JSON.stringify({
          stage_name: newRoundName.trim(),
          stage_category: newRoundCategory,
          is_mandatory: true,
        }),
      });
      showNotice(`Added round "${newRoundName.trim()}".`);
      setNewRoundName("");
      await load();
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err, "Failed to add round.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveStageRename(stageId: string) {
    if (busy || !selectedDrive || editingStageName.trim().length < 2) return;
    setBusy(`rename-${stageId}`);
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/stages/${stageId}`, {
        method: "PATCH",
        body: JSON.stringify({ stage_name: editingStageName.trim() }),
      });
      showNotice("Round renamed.");
      setEditingStageId(null);
      setEditingStageName("");
      await load();
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err, "Failed to rename round.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteStage(stageId: string, stageName: string) {
    if (busy || !selectedDrive) return;
    setBusy(`del-stage-${stageId}`);
    try {
      await apiRequest(`/api/v1/drives/${selectedDrive.id}/stages/${stageId}`, { method: "DELETE" });
      showNotice(`Removed round "${stageName}".`);
      await load();
      await openDrivePanel(selectedDrive);
    } catch (err) {
      showError(err, "Cannot remove this round.");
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

  function isUpcomingDrive(d: DriveRow): boolean {
    if (d.status === "draft") return true;
    if (d.status === "registration_open" && (!d.driveDate || new Date(d.driveDate).getTime() >= Date.now())) {
      return true;
    }
    return false;
  }

  const visibleDrives = drives.filter((d) => {
    if (statusFilter === "upcoming" && !isUpcomingDrive(d)) return false;
    else if (statusFilter !== "all" && statusFilter !== "upcoming" && d.status !== statusFilter) return false;

    if (driveSearch.trim()) {
      const hay = `${d.company_name} ${d.title} ${d.location ?? ""}`.toLowerCase();
      if (!hay.includes(driveSearch.trim().toLowerCase())) return false;
    }
    return true;
  });

  const filterOptions = [
    { id: "all", label: "All", count: drives.length },
    { id: "upcoming", label: "Upcoming", count: drives.filter(isUpcomingDrive).length },
    { id: "registration_open", label: "Registration Open", count: drives.filter((d) => d.status === "registration_open").length },
    { id: "in_progress", label: "In Progress", count: drives.filter((d) => d.status === "in_progress").length },
    { id: "completed", label: "Completed", count: drives.filter((d) => d.status === "completed").length },
    { id: "cancelled", label: "Cancelled", count: drives.filter((d) => d.status === "cancelled").length },
  ] as const;

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      {tab === "create" ? (
        <PageHeader
          title="Create Placement Drive"
          description="Set company details, eligibility criteria, dates, and optional recruiter access."
          actions={
            <Button variant="secondary" onClick={() => { setTab("list"); setSearchParams({}); }}>
              &larr; Back to All Drives
            </Button>
          }
        />
      ) : selectedDrive ? (
        <PageHeader
          title={`${selectedDrive.company_name} — ${selectedDrive.title}`}
          description={`${applicants.length} Registered • ${selectedDrive.eligible_count} Eligible • ${selectedDrive.stages.length} Round(s)${
            selectedDrive.assigned_recruiters && selectedDrive.assigned_recruiters.length > 0
              ? ` • HR: ${selectedDrive.assigned_recruiters.map((r) => r.fullName).join(", ")}`
              : ""
          }`}
          actions={
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button variant="secondary" className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap" onClick={exitDriveWorkspace}>
                <ArrowLeft className="w-3.5 h-3.5" />
                All Drives
              </Button>
              <StatusDot
                tone={
                  selectedDrive.status === "registration_open"
                    ? "info"
                    : selectedDrive.status === "completed"
                      ? "success"
                      : selectedDrive.status === "cancelled"
                        ? "danger"
                        : "neutral"
                }
              >
                {formatLabel(selectedDrive.status)}
              </StatusDot>
              {selectedDrive.status === "draft" && (
                <Button className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap" disabled={busy !== null} onClick={() => handlePublish(selectedDrive.id)}>
                  {busy === "publish" ? "Publishing..." : "Publish Drive"}
                </Button>
              )}
              {selectedDrive.status === "registration_open" && (
                <Button
                  variant="secondary"
                  className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                  disabled={busy !== null}
                  onClick={() => handleCloseRegistration(selectedDrive.id)}
                >
                  {busy === "close" ? "Closing..." : "Close Registration"}
                </Button>
              )}
              {selectedDrive.status !== "completed" && selectedDrive.status !== "cancelled" && (
                <ActionMenu
                  label="Manage"
                  icon={<MoreHorizontal className="w-3.5 h-3.5" />}
                  buttonClassName="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                  items={[
                    {
                      label: showEditDrive ? "Close Drive Editor" : "Edit Drive Details",
                      disabled: busy !== null,
                      icon: <Pencil className="w-3.5 h-3.5" />,
                      onClick: () => (showEditDrive ? setShowEditDrive(false) : startEditDrive(selectedDrive)),
                    },
                    {
                      label: "Cancel Drive",
                      disabled: busy !== null,
                      tone: "danger",
                      icon: <XCircle className="w-3.5 h-3.5" />,
                      onClick: () => {
                        setShowCancelForm((v) => !v);
                        setCancelReason("");
                      },
                    },
                  ]}
                />
              )}
            </div>
          }
        />
      ) : (
        <PageHeader
          title="Placement Drives"
          description="Select a drive to view registered students, edit structure, or add a new drive."
          actions={
            <Button onClick={openCreateDrive} className="w-full sm:w-auto h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs">
              + New Drive
            </Button>
          }
        />
      )}

      <FeedbackBanners error={error} notice={notice} />

      {tab === "create" && (() => {
        const createSkillTags = skillsInput
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 30);
        return (
          <Card className="p-6 max-w-3xl">
            <h2 className="text-base font-semibold text-slate-900 mb-1">Drive Details &amp; Criteria</h2>
            <p className="text-xs text-slate-500 mb-4">
              Select an existing partner company or type a new one manually, configure role variations, eligibility criteria, and optionally assign or invite the HR contact.
            </p>
            <form onSubmit={handleCreateDrive} className="space-y-5">
              {/* 1. Company (Existing OR Manual Type) */}
              <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    1. Hiring Partner / Company
                  </div>
                  {companies.length > 0 && (
                    <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setCompanyMode("existing")}
                        className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                          companyMode === "existing" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                        }`}
                      >
                        Select Existing
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompanyMode("manual")}
                        className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                          companyMode === "manual" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                        }`}
                      >
                        + Type New Company
                      </button>
                    </div>
                  )}
                </div>

                {companyMode === "existing" && companies.length > 0 ? (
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
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>Company Name</FieldLabel>
                      <Input
                        required
                        value={manualCompanyName}
                        onChange={(e) => setManualCompanyName(e.target.value)}
                        placeholder="e.g. Acme Cloud Systems"
                      />
                    </div>
                    <div>
                      <FieldLabel>Tier</FieldLabel>
                      <select
                        value={manualCompanyTier}
                        onChange={(e) => setManualCompanyTier(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                      >
                        <option value="Product">Product</option>
                        <option value="IT Services">IT Services</option>
                        <option value="Core">Core</option>
                        <option value="Startup">Startup</option>
                        <option value="Analytics">Analytics</option>
                        <option value="PSU">PSU</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Sector (optional)</FieldLabel>
                      <Input
                        value={manualCompanySector}
                        onChange={(e) => setManualCompanySector(e.target.value)}
                        placeholder="SaaS / FinTech / Core"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Role, Variations & Compensation */}
              <div className="space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  2. Role, Drive Variation &amp; Compensation
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <FieldLabel>Role / Drive Title</FieldLabel>
                    <Input name="title" required placeholder="Software Engineer — Full Stack (2027)" />
                  </div>
                  <div>
                    <FieldLabel>Openings / Vacancies (optional)</FieldLabel>
                    <Input name="vacancy_count" type="number" min="1" max="10000" placeholder="e.g. 15" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Employment Variation</FieldLabel>
                    <select name="job_type" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                      <option value="full_time">Full Time (FTE)</option>
                      <option value="internship">Internship Only</option>
                      <option value="internship_plus_ppo">Internship + PPO</option>
                      <option value="ppo">Direct PPO</option>
                      <option value="trainee">Trainee / Graduate Engineer</option>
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
                    <Input name="location" placeholder="Bengaluru / Hyderabad" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Min CTC (INR / year)</FieldLabel>
                    <Input name="ctc_min" type="number" min="0" placeholder="800000" />
                  </div>
                  <div>
                    <FieldLabel>Max CTC (INR / year)</FieldLabel>
                    <Input name="ctc_max" type="number" min="0" placeholder="1400000" />
                  </div>
                  <div>
                    <FieldLabel>Monthly Stipend (INR)</FieldLabel>
                    <Input name="stipend_monthly" type="number" min="0" placeholder="45000" />
                  </div>
                </div>
                <div>
                  <FieldLabel>Compensation &amp; Variation Notes (PPO, variable pay, bond, relocation)</FieldLabel>
                  <Input
                    name="compensation_details"
                    placeholder="e.g. Rs. 45,000/mo during 6-month internship; 12–14 LPA post-PPO conversion, zero bond"
                  />
                </div>
                <div>
                  <FieldLabel>Required Skills (comma-separated)</FieldLabel>
                  <Input
                    value={skillsInput}
                    onChange={(e) => setSkillsInput(e.target.value)}
                    placeholder="React, TypeScript, Node.js, PostgreSQL"
                  />
                  {createSkillTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {createSkillTags.map((sk) => (
                        <Badge key={sk} tone="info">
                          {sk}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <FieldLabel>Job Description (JD)</FieldLabel>
                  <textarea
                    name="jd_markdown"
                    rows={3}
                    placeholder="Role responsibilities, selection rounds, assessment pattern, and growth path..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                  />
                </div>
              </div>

              {/* 3. Target Cohort & Deterministic Eligibility */}
              <div className="border-t border-slate-200 pt-4 space-y-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  3. Target Cohorts, Eligibility Rules &amp; Dates
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>Target Grad Batch / Year</FieldLabel>
                    <select
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="">All Batches (Open to all eligible cohorts)</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                          {b.graduationYear ? ` — ${formatBatchStanding(b.graduationYear)}` : ""}
                        </option>
                      ))}
                    </select>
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

                {renderDepartmentSelector(selectedBranchIds, setSelectedBranchIds)}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <FieldLabel>Min CGPA</FieldLabel>
                    <Input name="min_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="7.0" />
                  </div>
                  <div>
                    <FieldLabel>Max Backlogs</FieldLabel>
                    <Input name="max_active_backlogs" type="number" min="0" max="20" defaultValue="0" />
                  </div>
                  <div>
                    <FieldLabel>Registration Deadline</FieldLabel>
                    <Input name="registration_end_at" type="datetime-local" />
                  </div>
                  <div>
                    <FieldLabel>Target Drive Date</FieldLabel>
                    <Input name="drive_date" type="datetime-local" />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={createRequireResume}
                    onChange={(e) => setCreateRequireResume(e.target.checked)}
                  />
                  Require Resume PDF to apply (uncheck to make Resume optional)
                </label>
              </div>

              {/* 4. Google Form & Student Registration Form */}
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      4. Student Registration Form
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Automatically creates both the CampusSphere form and a shareable Google Form.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowStandardFormFields((v) => !v)}
                      className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                    >
                      {showStandardFormFields ? "Hide standard fields" : "View standard fields (8)"}
                    </button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setCreateFormFields((prev) => [...prev, createEmptyFormFieldDraft(prev.length)])
                      }
                    >
                      + Add Custom Question
                    </Button>
                  </div>
                </div>

                {showStandardFormFields && (
                  <div className="p-3 rounded bg-white border border-slate-200 space-y-2">
                    <div className="text-xs font-medium text-slate-800">Standard Fields Included Automatically:</div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <Badge tone="neutral">Full Name *</Badge>
                      <Badge tone="neutral">Roll Number *</Badge>
                      <Badge tone="neutral">Email *</Badge>
                      <Badge tone="neutral">Phone Number *</Badge>
                      <Badge tone="neutral">CGPA *</Badge>
                      <Badge tone="neutral">Passport Photo *</Badge>
                      <Badge tone="info">
                        Department * (
                        {selectedBranchIds.length > 0
                          ? branches
                              .filter((b) => selectedBranchIds.includes(b.id))
                              .map((b) => b.code ?? b.name)
                              .join(", ")
                          : "All Participating Departments"}
                        )
                      </Badge>
                      <Badge tone={createRequireResume ? "info" : "neutral"}>
                        Resume ({createRequireResume ? "Required" : "Optional"})
                      </Badge>
                    </div>
                  </div>
                )}

                <DriveFormFieldBuilder
                  fields={createFormFields}
                  onChange={setCreateFormFields}
                  variant="white"
                />
              </div>

              {/* 5. Optional HR / Recruiter Assignment OR Invite */}
              <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    5. Company HR / Recruiter (optional)
                  </div>
                  <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCreateRecMode("none")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        createRecMode === "none" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                      }`}
                    >
                      Assign Later
                    </button>
                    {recruiters.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCreateRecMode("existing")}
                        className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                          createRecMode === "existing" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                        }`}
                      >
                        Existing HR
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCreateRecMode("invite")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        createRecMode === "invite" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                      }`}
                    >
                      + Invite New HR
                    </button>
                  </div>
                </div>

                {createRecMode === "existing" && (
                  <select
                    value={createRecruiterId}
                    onChange={(e) => setCreateRecruiterId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="">Select authorized recruiter...</option>
                    {recruiters.map((r) => (
                      <option key={r.recruiterId} value={r.recruiterId}>
                        {r.fullName} ({r.companyName})
                      </option>
                    ))}
                  </select>
                )}

                {createRecMode === "invite" && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>HR / Recruiter Name</FieldLabel>
                      <Input
                        required
                        value={createHrName}
                        onChange={(e) => setCreateHrName(e.target.value)}
                        placeholder="Rohan Kulkarni"
                      />
                    </div>
                    <div>
                      <FieldLabel>Work Email</FieldLabel>
                      <Input
                        type="email"
                        required
                        value={createHrEmail}
                        onChange={(e) => setCreateHrEmail(e.target.value)}
                        placeholder="rohan@company.com"
                      />
                      {createHrEmailCheck.checking && (
                        <p className="text-xs text-slate-500 mt-1">Checking email...</p>
                      )}
                      {createHrEmailCheck.conflictMessage && (
                        <p className="text-xs text-rose-700 font-medium mt-1">{createHrEmailCheck.conflictMessage}</p>
                      )}
                    </div>
                    <div>
                      <FieldLabel>Designation (optional)</FieldLabel>
                      <Input
                        value={createHrDesignation}
                        onChange={(e) => setCreateHrDesignation(e.target.value)}
                        placeholder="Campus Lead"
                      />
                    </div>
                  </div>
                )}
              </div>

              <Button type="submit" disabled={busy !== null || (createRecMode === "invite" && createHrEmailCheck.isBlocked)}>
                {busy === "create" ? "Saving Drive..." : "Save Draft Drive"}
              </Button>
            </form>
          </Card>
        );
      })()}

      {tab === "list" && !selectedDrive && (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="p-3.5 sm:p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
                {filterOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`px-3 py-2 sm:py-1.5 rounded-lg sm:rounded-md text-xs font-medium cursor-pointer transition whitespace-nowrap shrink-0 ${
                      statusFilter === opt.id ? "bg-[#0A2E2B] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {opt.label} ({opt.count})
                  </button>
                ))}
              </div>
              <div className="relative w-full lg:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={driveSearch}
                  onChange={(e) => setDriveSearch(e.target.value)}
                  placeholder="Search company, role, or location..."
                  className="pl-9"
                />
              </div>
            </div>

            {loading && drives.length === 0 ? (
              <div className="p-4">
                <LoadingCard label="Loading placement drives..." rows={4} />
              </div>
            ) : visibleDrives.length === 0 ? (
              <EmptyState
                title="No drives found"
                description="Click + New Drive to register an upcoming company drive."
                action={<Button onClick={openCreateDrive}>+ New Drive</Button>}
              />
            ) : (
              <div className="divide-y divide-slate-100">
                {visibleDrives.map((d) => {
                  const pct = d.eligible_count > 0 ? Math.min(100, Math.round((d.applicants_count / d.eligible_count) * 100)) : 0;
                  const statusTone =
                    d.status === "registration_open"
                      ? "info"
                      : d.status === "completed"
                        ? "success"
                        : d.status === "cancelled"
                          ? "danger"
                          : "neutral";
                  return (
                    <div
                      key={d.id}
                      onClick={() => openDrivePanel(d, "students")}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openDrivePanel(d, "students");
                        }
                      }}
                      className="p-4 sm:px-5 grid grid-cols-1 lg:grid-cols-12 items-start lg:items-center gap-3 hover:bg-slate-50/80 transition cursor-pointer group"
                    >
                      <div className="lg:col-span-5 flex items-center gap-3.5 min-w-0">
                        <MonogramAvatar name={d.company_name} />
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-[#0A2E2B] group-hover:text-[#04786E] transition-colors truncate">
                            {d.company_name} &mdash; {d.title}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            {formatLabel(d.jobType)} &bull; {formatLabel(d.workMode)}
                          </div>
                        </div>
                      </div>
                      <div className="lg:col-span-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span className="font-medium text-slate-800">
                          {d.ctcMax ? `CTC ${formatInr(d.ctcMax)}` : d.stipendMonthly ? `${formatInr(d.stipendMonthly)}/mo` : "Compensation TBD"}
                        </span>
                        {d.driveDate && <span className="text-slate-500">{formatDateTime(d.driveDate)}</span>}
                        <StatusDot tone={statusTone}>{formatLabel(d.status)}</StatusDot>
                      </div>
                      <div className="lg:col-span-3 flex items-center lg:justify-end gap-2 pt-1 lg:pt-0 shrink-0 w-full lg:w-auto" onClick={(e) => e.stopPropagation()}>
                        <div className="hidden xl:flex items-center gap-2 text-xs text-slate-500 tabular-nums mr-1">
                          <div className="w-14 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-full bg-[#04786E] rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <span>
                            <strong className="font-medium text-slate-700">{d.applicants_count}</strong>/{d.eligible_count}
                          </span>
                        </div>
                        {d.status === "draft" && (
                          <Button className="flex-1 lg:flex-initial h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs" disabled={busy !== null} onClick={() => handlePublish(d.id)}>
                            {busy === "publish" ? "Publishing..." : "Publish"}
                          </Button>
                        )}
                        <Button className="flex-1 lg:flex-initial h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs" variant="secondary" onClick={() => openDrivePanel(d, "students")}>
                          Open &rarr;
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "list" && selectedDrive && (
        <div className="space-y-4">
          {showCancelForm && (
            <form
              onSubmit={handleCancelDrive}
              className="p-4 rounded-xl bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-end gap-3"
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

          <Tabs
            activeId={driveTab}
            onChange={setDriveTab}
            items={[
              { id: "students", label: "Students", count: applicants.length },
              { id: "overview", label: "Details & Rounds" },
              { id: "forms-sheets", label: "Google Form & Sheets" },
              { id: "schedule", label: "Schedule", count: schedules.length },
            ]}
          />

          {driveTab === "students" &&
            (loadingDrive && applicants.length === 0 ? (
              <LoadingCard label="Loading drive students & eligibility..." rows={4} />
            ) : (
              <DriveRegisteredStudentsPanel
                drive={selectedDrive}
                applicants={applicants}
                notRegistered={notRegistered}
                ineligibleStudents={ineligibleStudents}
                busy={busy}
                setBusy={setBusy}
                onSuccess={showNotice}
                onError={showError}
                onReloadAll={async () => {
                  await load();
                  await openDrivePanel(selectedDrive);
                }}
                onOpenResume={handleViewResume}
              />
            ))}

            <SlideOverDrawer
              open={showEditDrive}
              onClose={() => setShowEditDrive(false)}
              title="Edit Drive Details & Eligibility"
              subtitle={`${selectedDrive.company_name} — ${selectedDrive.title}`}
              maxWidthClass="max-w-2xl"
              footer={
                <>
                  <Button type="button" variant="secondary" onClick={() => setShowEditDrive(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" form="edit-drive-drawer-form" disabled={busy !== null}>
                    {busy === "edit-drive" ? "Saving..." : "Save Changes"}
                  </Button>
                </>
              }
            >
              <form id="edit-drive-drawer-form" onSubmit={handleSaveEditDrive} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <FieldLabel>Role / Drive Title</FieldLabel>
                    <Input required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                  </div>
                  <div>
                    <FieldLabel>Vacancies (optional)</FieldLabel>
                    <Input
                      type="number"
                      min="1"
                      max="10000"
                      value={editVacancy}
                      onChange={(e) => setEditVacancy(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Employment Variation</FieldLabel>
                    <select
                      value={editJobType}
                      onChange={(e) => setEditJobType(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="full_time">Full Time (FTE)</option>
                      <option value="internship">Internship Only</option>
                      <option value="internship_plus_ppo">Internship + PPO</option>
                      <option value="ppo">Direct PPO</option>
                      <option value="trainee">Trainee / Graduate Engineer</option>
                      <option value="contract_to_hire">Contract to Hire</option>
                      <option value="part_time">Part Time</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Work Mode</FieldLabel>
                    <select
                      value={editWorkMode}
                      onChange={(e) => setEditWorkMode(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="onsite">Onsite</option>
                      <option value="hybrid">Hybrid</option>
                      <option value="remote">Remote</option>
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Location</FieldLabel>
                    <Input value={editLocation} onChange={(e) => setEditLocation(e.target.value)} />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <FieldLabel>Min CTC (INR / yr)</FieldLabel>
                    <Input type="number" min="0" value={editCtcMin} onChange={(e) => setEditCtcMin(e.target.value)} />
                  </div>
                  <div>
                    <FieldLabel>Max CTC (INR / yr)</FieldLabel>
                    <Input type="number" min="0" value={editCtcMax} onChange={(e) => setEditCtcMax(e.target.value)} />
                  </div>
                  <div>
                    <FieldLabel>Monthly Stipend (INR)</FieldLabel>
                    <Input type="number" min="0" value={editStipend} onChange={(e) => setEditStipend(e.target.value)} />
                  </div>
                </div>

                <div>
                  <FieldLabel>Compensation Notes</FieldLabel>
                  <Input value={editCompDetails} onChange={(e) => setEditCompDetails(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Required Skills (comma-separated)</FieldLabel>
                  <Input value={editSkills} onChange={(e) => setEditSkills(e.target.value)} />
                </div>
                <div>
                  <FieldLabel>Job Description (JD)</FieldLabel>
                  <textarea
                    rows={3}
                    value={editJd}
                    onChange={(e) => setEditJd(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>Target Batch</FieldLabel>
                    <select
                      value={editBatchId}
                      onChange={(e) => setEditBatchId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="">All Batches</option>
                      {batches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.label}
                          {b.graduationYear ? ` — ${formatBatchStanding(b.graduationYear)}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Placed Policy</FieldLabel>
                    <select
                      value={editPlacedPolicy}
                      onChange={(e) => setEditPlacedPolicy(e.target.value as "allow_all" | "unplaced_only")}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="allow_all">Allow All Eligible</option>
                      <option value="unplaced_only">Unplaced Students Only</option>
                    </select>
                  </div>
                </div>

                {renderDepartmentSelector(editBranchIds, setEditBranchIds)}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>Min CGPA</FieldLabel>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      max="10"
                      value={editMinCgpa}
                      onChange={(e) => setEditMinCgpa(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>Max Backlogs</FieldLabel>
                    <Input
                      type="number"
                      min="0"
                      max="20"
                      value={editMaxBacklogs}
                      onChange={(e) => setEditMaxBacklogs(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>Registration Deadline</FieldLabel>
                    <Input
                      type="datetime-local"
                      value={editRegDeadline}
                      onChange={(e) => setEditRegDeadline(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel>Drive Date</FieldLabel>
                    <Input
                      type="datetime-local"
                      value={editDriveDate}
                      onChange={(e) => setEditDriveDate(e.target.value)}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={editRequireResume}
                    onChange={(e) => setEditRequireResume(e.target.checked)}
                  />
                  Require primary PDF resume to apply
                </label>
              </form>
            </SlideOverDrawer>

            {driveTab === "overview" && (
                <Card className="p-4 sm:p-6">
                <div className="space-y-5">

                  <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="info">{formatLabel(selectedDrive.jobType)}</Badge>
                      <Badge tone="neutral">{formatLabel(selectedDrive.workMode)}</Badge>
                      {selectedDrive.vacancyCount && <Badge tone="neutral">{selectedDrive.vacancyCount} Openings</Badge>}
                      {selectedDrive.ctcMin && selectedDrive.ctcMax ? (
                        <Badge tone="neutral">
                          CTC {formatInr(selectedDrive.ctcMin)} &ndash; {formatInr(selectedDrive.ctcMax)}
                        </Badge>
                      ) : selectedDrive.ctcMax ? (
                        <Badge tone="neutral">CTC {formatInr(selectedDrive.ctcMax)}</Badge>
                      ) : null}
                      {selectedDrive.stipendMonthly && (
                        <Badge tone="neutral">Stipend {formatInr(selectedDrive.stipendMonthly)}/mo</Badge>
                      )}
                      {selectedDrive.location && <span className="text-slate-600">{selectedDrive.location}</span>}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200 text-slate-600">
                      <div>
                        <span className="font-medium text-slate-800">Min CGPA:</span>{" "}
                        {selectedDrive.rules?.minCgpa ?? "0.00"}
                      </div>
                      <div>
                        <span className="font-medium text-slate-800">Max Backlogs:</span>{" "}
                        {selectedDrive.rules?.maxActiveBacklogs ?? 0}
                      </div>
                      <div>
                        <span className="font-medium text-slate-800">Policy:</span>{" "}
                        {selectedDrive.rules?.placedStudentPolicy === "unplaced_only" ? "Unplaced Only" : "Allow All Eligible"}
                      </div>
                      <div>
                        <span className="font-medium text-slate-800">Resume:</span>{" "}
                        {selectedDrive.rules?.requireResume === false ? "Optional" : "Required"}
                      </div>
                      {selectedDrive.registrationEndAt && (
                        <div className="col-span-2">
                          <span className="font-medium text-slate-800">Reg Closes:</span>{" "}
                          {formatDateTime(selectedDrive.registrationEndAt)}
                        </div>
                      )}
                      {selectedDrive.driveDate && (
                        <div className="col-span-2">
                          <span className="font-medium text-slate-800">Drive Date:</span>{" "}
                          {formatDateTime(selectedDrive.driveDate)}
                        </div>
                      )}
                    </div>

                    {selectedDrive.compensationDetails && (
                      <div className="text-slate-700 pt-1">{selectedDrive.compensationDetails}</div>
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
                    {selectedDrive.stages.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-slate-500 font-medium">Rounds:</span>
                        {selectedDrive.stages.map((st) => (
                          <span
                            key={st.id}
                            className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700"
                          >
                            {st.sequenceOrder}. {st.stageName}
                          </span>
                        ))}
                      </div>
                    )}
                    {selectedDrive.jdMarkdown && (
                      <div className="text-slate-600 whitespace-pre-wrap border-t border-slate-200 pt-2">
                        {selectedDrive.jdMarkdown}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-50 p-3.5 rounded-md border border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <FieldLabel>Assign or Invite HR / Recruiter for this Drive</FieldLabel>
                      <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                        {recruiters.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setOverviewRecMode("existing")}
                            className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                              overviewRecMode === "existing" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                            }`}
                          >
                            Existing HR
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setOverviewRecMode("invite")}
                          className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                            overviewRecMode === "invite" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                          }`}
                        >
                          + Invite New HR
                        </button>
                      </div>
                    </div>

                    {overviewRecMode === "existing" && recruiters.length > 0 ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="flex-1 min-w-52">
                          <select
                            value={assignRecruiterId}
                            onChange={(e) => setAssignRecruiterId(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                          >
                            <option value="">Select recruiter...</option>
                            {recruiters
                              .slice()
                              .sort((a, b) =>
                                a.companyName === selectedDrive.company_name && b.companyName !== selectedDrive.company_name
                                  ? -1
                                  : 1
                              )
                              .map((r) => (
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
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <Input
                            placeholder="HR Full Name"
                            value={overviewHrName}
                            onChange={(e) => setOverviewHrName(e.target.value)}
                          />
                          <div>
                            <Input
                              type="email"
                              placeholder="HR Work Email"
                              value={overviewHrEmail}
                              onChange={(e) => setOverviewHrEmail(e.target.value)}
                            />
                            {overviewHrEmailCheck.conflictMessage && (
                              <p className="text-xs text-rose-700 mt-1">{overviewHrEmailCheck.conflictMessage}</p>
                            )}
                          </div>
                          <Input
                            placeholder="Designation (optional)"
                            value={overviewHrDesignation}
                            onChange={(e) => setOverviewHrDesignation(e.target.value)}
                          />
                        </div>
                        <Button
                          variant="secondary"
                          disabled={
                            busy !== null ||
                            !overviewHrName.trim() ||
                            !overviewHrEmail.trim() ||
                            overviewHrEmailCheck.isBlocked
                          }
                          onClick={handleAssignRecruiter}
                        >
                          {busy === "assign" ? "Sending Invite..." : "Invite & Auto-Assign HR"}
                        </Button>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={canUpdateStages}
                          onChange={(e) => setCanUpdateStages(e.target.checked)}
                        />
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

                  <div className="border border-slate-200 rounded-md p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">Deterministic Eligibility Audit</div>
                        <p className="text-xs text-slate-500">
                          Evaluate every student in target batches and apply logged overrides if needed.
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() => handlePreviewEligibility(selectedDrive.id)}
                      >
                        {busy === "preview" ? "Checking..." : preview ? "Refresh Eligibility" : "Preview Eligibility"}
                      </Button>
                    </div>

                    {preview && (
                      <>
                        <div className="text-xs font-semibold text-slate-900">
                          {preview.eligible_count} Eligible / {preview.ineligible_count} Ineligible (of {preview.total_students})
                        </div>
                        {preview.failure_breakdown.length > 0 && (
                          <div className="text-xs text-slate-600">
                            Reasons: {preview.failure_breakdown.map((f) => `${f.reason} (${f.count})`).join(" | ")}
                          </div>
                        )}
                        <div className="md:hidden divide-y divide-slate-100 max-h-64 overflow-y-auto">
                          {preview.students.map((s) => (
                            <div key={s.studentId} className="py-2.5 space-y-1.5 text-xs">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#0A2E2B]">
                                    {s.fullName} ({s.branchCode})
                                  </div>
                                  <div className="font-mono text-slate-500">
                                    {s.rollNumber} &bull; {s.currentCgpa.toFixed(2)} CGPA
                                  </div>
                                </div>
                                {s.evaluation.isEligible ? (
                                  <Badge tone="success">
                                    {s.evaluation.overridden ? "Eligible (Override)" : "Eligible"}
                                  </Badge>
                                ) : (
                                  <Badge tone="danger">Ineligible</Badge>
                                )}
                              </div>
                              {!s.evaluation.isEligible && (
                                <div className="text-rose-700">{s.evaluation.unmetReasons.join("; ")}</div>
                              )}
                              <div>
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
                                    className="text-[#04786E] hover:text-[#0A2E2B] font-medium hover:underline cursor-pointer"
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
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="hidden md:block overflow-x-auto max-h-64">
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
                                        className="text-[#04786E] hover:text-[#0A2E2B] font-medium hover:underline cursor-pointer"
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
                      </>
                    )}
                    {overrideTarget && (
                      <form
                        onSubmit={handleSubmitOverride}
                        className="mt-3 pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end gap-2"
                      >
                        <div className="flex-1">
                          <FieldLabel>
                            {overrideTarget.overrideType === "force_eligible" ? "Allow" : "Exclude"}{" "}
                            {overrideTarget.fullName} &mdash; Audit Reason (required)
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

                  {/* Recruitment Rounds Structure Configurator */}
                  <div className="border border-slate-200 rounded-md p-4 space-y-3 bg-white">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">Selection Rounds Structure</div>
                      <p className="text-xs text-slate-500">
                        Configure the recruitment stages for this drive (add, rename, or remove unused stages).
                      </p>
                    </div>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-md px-3 bg-slate-50/50 text-xs">
                      {selectedDrive.stages.map((st) => (
                        <div key={st.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1 min-w-48">
                            <span className="font-mono text-slate-500">#{st.sequenceOrder}</span>
                            {editingStageId === st.id ? (
                              <div className="flex items-center gap-2 flex-1">
                                <Input
                                  value={editingStageName}
                                  onChange={(e) => setEditingStageName(e.target.value)}
                                  className="max-w-xs"
                                />
                                <Button
                                  type="button"
                                  disabled={busy !== null}
                                  onClick={() => handleSaveStageRename(st.id)}
                                >
                                  Save
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  onClick={() => setEditingStageId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <>
                                <span className="font-medium text-slate-900">{st.stageName}</span>
                                <Badge tone="neutral">{formatLabel(st.stageCategory)}</Badge>
                              </>
                            )}
                          </div>
                          {editingStageId !== st.id && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStageId(st.id);
                                  setEditingStageName(st.stageName);
                                }}
                                className="text-[#04786E] hover:text-[#0A2E2B] font-medium hover:underline cursor-pointer"
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => handleDeleteStage(st.id, st.stageName)}
                                className="text-rose-700 font-medium hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    <form onSubmit={handleAddRound} className="flex flex-wrap items-end gap-2 pt-1">
                      <div className="flex-1 min-w-48">
                        <FieldLabel>Add New Round</FieldLabel>
                        <Input
                          value={newRoundName}
                          onChange={(e) => setNewRoundName(e.target.value)}
                          placeholder="e.g. System Design Round"
                        />
                      </div>
                      <div>
                        <FieldLabel>Category</FieldLabel>
                        <select
                          value={newRoundCategory}
                          onChange={(e) => setNewRoundCategory(e.target.value)}
                          className="px-3 py-2 border border-slate-300 rounded-md text-xs bg-white"
                        >
                          <option value="registered">Registered</option>
                          <option value="aptitude_assessment">Aptitude / Assessment</option>
                          <option value="coding_assessment">Coding Test</option>
                          <option value="group_discussion">Group Discussion</option>
                          <option value="technical_interview">Technical Interview</option>
                          <option value="hr_interview">HR Interview</option>
                          <option value="selected">Final Selection</option>
                        </select>
                      </div>
                      <Button type="submit" variant="secondary" disabled={busy !== null || newRoundName.trim().length < 2}>
                        {busy === "add-round" ? "Adding..." : "+ Add Round"}
                      </Button>
                    </form>
                  </div>
                </div>
                </Card>
              )}

              {driveTab === "forms-sheets" && (
                <DriveFormsAndSheetsPanel
                  drive={selectedDrive}
                  busy={busy}
                  setBusy={setBusy}
                  onSuccess={showNotice}
                  onError={showError}
                  onReloadDrive={async () => {
                    load();
                    await openDrivePanel(selectedDrive);
                  }}
                />
              )}

              {driveTab === "schedule" && (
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
              )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
