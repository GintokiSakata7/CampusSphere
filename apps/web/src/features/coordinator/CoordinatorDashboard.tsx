import { Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  MetricCell,
  MetricStrip,
  MonogramAvatar,
  PageHeader,
  StatusDot,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { downloadCsv, formatBatchStanding, formatDateTime, formatLabel } from "../../lib/format.js";

interface CoordinatorData {
  scopes: Array<{ scopeType: string; departmentId: string | null; branchId: string | null; batchId: string | null }>;
  metrics: {
    assigned_students: number;
    placed_students: number;
    missing_resumes: number;
    active_drives: number;
  };
  students: Array<{
    id: string;
    rollNumber: string;
    fullName: string;
    email: string;
    currentCgpa: string | null;
    activeBacklogs: number | null;
    placementStatus: string;
    primaryResumeFileId: string | null;
  }>;
  open_drives?: Array<{
    id: string;
    title: string;
    status: string;
    registrationEndAt: string | null;
    companyName: string;
  }>;
}

interface ScopedApplicant {
  applicationId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  status: string;
  current_stage_name: string | null;
  currentCgpa: string | null;
  departmentCode?: string | null;
  batchLabel?: string | null;
  customAnswers?: Record<string, string | number | boolean>;
  externalConfirmedAt?: string | null;
}

interface ScopedNotRegistered {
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

interface ScopedIneligible {
  studentId: string;
  rollNumber: string;
  fullName: string;
  email: string;
  branchCode: string;
  currentCgpa: number;
  placementStatus: string;
  unmetReasons: string[];
}

interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  category: string;
  audience: string;
  isPinned: boolean;
  authorName: string;
  departmentName: string | null;
  batchLabel: string | null;
  createdAt: string;
  telemetry?: {
    read_count: number;
    acknowledged_count: number;
  };
}

interface CoordinatorMockTestItem {
  id: string;
  title: string;
  topic: string;
  durationMinutes: number;
  passingScorePct: number;
  status: string;
  questionCount: number;
  attempt_count: number;
  pass_count: number;
  avg_percentage: number;
}

interface OrgOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  graduationYear?: number;
}

export function CoordinatorDashboard() {
  const cachedCoord = peekCachedApiResponse<{ data: CoordinatorData }>("/api/v1/dashboards/coordinator")?.data.data;
  const cachedDepts = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/departments")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/batches")?.data.data;
  const cachedAnns = peekCachedApiResponse<{ data: AnnouncementItem[] }>("/api/v1/announcements")?.data.data;
  const cachedTests = peekCachedApiResponse<{ data: CoordinatorMockTestItem[] }>("/api/v1/mock-tests")?.data.data;

  const [data, setData] = useState<CoordinatorData | null>(() => cachedCoord ?? null);
  const [loading, setLoading] = useState(() => !cachedCoord);
  const [departments, setDepartments] = useState<OrgOpt[]>(() => (Array.isArray(cachedDepts) ? cachedDepts : []));
  const [batches, setBatches] = useState<OrgOpt[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [tab, setTab] = useState<"students" | "add" | "drives" | "engagement">("students");
  const [search, setSearch] = useState("");
  const [deptId, setDeptId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [initialPasswordInput, setInitialPasswordInput] = useState("");
  const [createdCredentials, setCreatedCredentials] = useState<{
    roll_number: string;
    full_name: string;
    email: string;
    initial_password: string;
  } | null>(null);
  const studentEmailCheck = useEmailAvailability(studentEmail, tab === "add");

  const [editStudent, setEditStudent] = useState<{ id: string; name: string; cgpa: string; backlogs: string } | null>(null);
  const [inspectDriveId, setInspectDriveId] = useState<string | null>(null);
  const [driveApplicants, setDriveApplicants] = useState<ScopedApplicant[]>([]);
  const [driveNotRegistered, setDriveNotRegistered] = useState<ScopedNotRegistered[]>([]);
  const [driveIneligible, setDriveIneligible] = useState<ScopedIneligible[]>([]);
  const [driveFormFields, setDriveFormFields] = useState<Array<{ key: string; label: string }>>([]);
  const [driveCohortTab, setDriveCohortTab] = useState<"registered" | "not_registered" | "ineligible">("registered");

  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>(() =>
    Array.isArray(cachedAnns) ? cachedAnns : []
  );
  const [mockTests, setMockTests] = useState<CoordinatorMockTestItem[]>(() =>
    Array.isArray(cachedTests) ? cachedTests : []
  );
  const [annTitle, setAnnTitle] = useState("");
  const [annBody, setAnnBody] = useState("");
  const [annScopeTargetId, setAnnScopeTargetId] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/dashboards/coordinator"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: CoordinatorData }>("/api/v1/dashboards/coordinator", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/departments", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
      apiRequestCached<{ data: AnnouncementItem[] }>("/api/v1/announcements", undefined, { silent: hasCached }),
      apiRequestCached<{ data: CoordinatorMockTestItem[] }>("/api/v1/mock-tests", undefined, { silent: hasCached }),
    ])
      .then(([dash, d, ba, ann, mt]) => {
        setData(dash.data);
        setDepartments(d.data);
        setBatches(ba.data);
        setAnnouncements(ann.data);
        setMockTests(mt.data);
        setDeptId((prev) => prev || (d.data.length === 1 ? d.data[0]!.id : ""));
        setBatchId((prev) => prev || (ba.data.length === 1 ? ba.data[0]!.id : ""));
      })
      .catch((err) => showError(err, "Failed to load coordinator workspace."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  function formatScopeBadge(s: CoordinatorData["scopes"][number]): string {
    if (s.scopeType === "department" && s.departmentId) {
      const dept = departments.find((d) => d.id === s.departmentId);
      return dept ? `Dept: ${dept.code ?? dept.name}` : "Department Scope";
    }
    if (s.scopeType === "batch" && s.batchId) {
      const batch = batches.find((b) => b.id === s.batchId);
      return batch ? `Batch: ${batch.label}` : "Batch Scope";
    }
    return `Scope: ${formatLabel(s.scopeType)}`;
  }

  async function handleAddStudent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (studentEmailCheck.isBlocked && studentEmailCheck.conflictMessage) {
      showError(new Error(studentEmailCheck.conflictMessage), studentEmailCheck.conflictMessage);
      return;
    }
    const form = e.currentTarget;
    setBusy("add-student");
    const fd = new FormData(form);
    try {
      const res = await apiRequest<{
        data: {
          initial_credentials: {
            roll_number: string;
            full_name: string;
            email: string;
            initial_password: string;
          };
        };
      }>("/api/v1/students", {
        method: "POST",
        body: JSON.stringify({
          roll_number: String(fd.get("roll_number") || "").trim() || undefined,
          full_name: String(fd.get("full_name")),
          email: String(fd.get("email")),
          initial_password: initialPasswordInput.trim() || undefined,
          department_id: deptId || undefined,
          batch_id: batchId || undefined,
          current_cgpa: Number(fd.get("current_cgpa") || 0),
          active_backlogs: Number(fd.get("active_backlogs") || 0),
        }),
      });
      setCreatedCredentials(res.data.initial_credentials);
      showNotice(
        `Student created: ${res.data.initial_credentials.email} · Initial Password: ${res.data.initial_credentials.initial_password}`
      );
      form.reset();
      setStudentEmail("");
      setInitialPasswordInput("");
      load();
      setTab("students");
    } catch (err) {
      showError(err, "Failed to add student.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveAcademics(e: FormEvent) {
    e.preventDefault();
    if (busy || !editStudent) return;
    setBusy(`edit-${editStudent.id}`);
    try {
      await apiRequest(`/api/v1/students/${editStudent.id}/academics`, {
        method: "PATCH",
        body: JSON.stringify({
          current_cgpa: Number(editStudent.cgpa),
          active_backlogs: Number(editStudent.backlogs),
        }),
      });
      showNotice(`Updated verified academics for ${editStudent.name}.`);
      setEditStudent(null);
      load();
    } catch (err) {
      showError(err, "Failed to update academics.");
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

  async function handleInspectDrive(driveId: string) {
    setInspectDriveId(driveId);
    setDriveCohortTab("registered");
    try {
      const res = await apiRequest<{
        data: {
          drive?: { formSchema?: Array<{ key: string; label: string }> } | null;
          applicants: ScopedApplicant[];
          not_registered?: ScopedNotRegistered[];
          ineligible_students?: ScopedIneligible[];
        };
      }>(`/api/v1/applications/drives/${driveId}`);
      setDriveFormFields(res.data.drive?.formSchema ?? []);
      setDriveApplicants(res.data.applicants);
      setDriveNotRegistered(res.data.not_registered ?? []);
      setDriveIneligible(res.data.ineligible_students ?? []);
    } catch (err) {
      showError(err, "Unable to load scoped applicants.");
    }
  }

  async function handleSendScopedAnnouncement(e: FormEvent) {
    e.preventDefault();
    if (busy || !annTitle.trim() || !annBody.trim()) return;
    const deptScope = data?.scopes.find((s) => s.departmentId === annScopeTargetId);
    const batchScope = data?.scopes.find((s) => s.batchId === annScopeTargetId);
    const fallbackDept = data?.scopes.find((s) => s.departmentId)?.departmentId ?? null;
    const fallbackBatch = data?.scopes.find((s) => s.batchId)?.batchId ?? null;

    const targetDeptId = deptScope?.departmentId ?? (!batchScope ? fallbackDept : null);
    const targetBatchId = batchScope?.batchId ?? (!targetDeptId ? fallbackBatch : null);

    setBusy("send-ann");
    try {
      await apiRequest("/api/v1/announcements", {
        method: "POST",
        body: JSON.stringify({
          title: annTitle.trim(),
          body: annBody.trim(),
          category: "general",
          audience: targetDeptId ? "department" : "batch",
          target_department_id: targetDeptId ?? undefined,
          target_batch_id: !targetDeptId && targetBatchId ? targetBatchId : undefined,
        }),
      });
      setAnnTitle("");
      setAnnBody("");
      showNotice("Scoped announcement sent to your cohort.");
      load();
    } catch (err) {
      showError(err, "Failed to send scoped announcement.");
    } finally {
      setBusy(null);
    }
  }

  const allStudents = data?.students ?? [];
  const filteredStudents = allStudents.filter((s) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.rollNumber.toLowerCase().includes(q) ||
      s.fullName.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q)
    );
  });
  const openDrives = data?.open_drives ?? [];

  return (
    <WorkspaceLayout navItems={[{ label: "Coordinator Workspace", to: "/coordinator", icon: <Users className="w-4 h-4" /> }]}>
      <PageHeader
        title="Coordinator Workspace"
        description="Track assigned cohorts, resume readiness, and open drive participation."
        actions={
          <div className="flex flex-wrap gap-1.5">
            {(data?.scopes ?? []).map((s, idx) => (
              <Badge key={idx} tone="info">
                {formatScopeBadge(s)}
              </Badge>
            ))}
          </div>
        }
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && !data ? (
        <DashboardSkeleton label="Loading coordinator workspace..." />
      ) : (
        <>
      <MetricStrip className="mb-6">
        <MetricCell label="Assigned Students" value={data?.metrics.assigned_students ?? 0} />
        <MetricCell label="Placed Students" value={data?.metrics.placed_students ?? 0} />
        <MetricCell label="Missing Resume" value={data?.metrics.missing_resumes ?? 0} />
        <MetricCell label="Open Drives" value={data?.metrics.active_drives ?? 0} />
      </MetricStrip>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "students", label: "Assigned Cohort", count: allStudents.length },
          { id: "add", label: "Add Student (In Scope)" },
          { id: "drives", label: "Open Drives & Participation", count: openDrives.length },
          { id: "engagement", label: "Notices & Mock Tests", count: announcements.length + mockTests.length },
        ]}
      />

      {tab === "students" && (
        <Card className="overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Students in Assigned Scope ({filteredStudents.length})</h2>
            <div className="w-full sm:w-64">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roll no, name, or email..."
              />
            </div>
          </div>

          {editStudent && (
            <form
              onSubmit={handleSaveAcademics}
              className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3"
            >
              <div className="font-medium text-sm text-slate-900 mr-2">Edit {editStudent.name}:</div>
              <div className="w-28">
                <FieldLabel>CGPA</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="10"
                  required
                  value={editStudent.cgpa}
                  onChange={(e) => setEditStudent({ ...editStudent, cgpa: e.target.value })}
                />
              </div>
              <div className="w-28">
                <FieldLabel>Backlogs</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  max="50"
                  required
                  value={editStudent.backlogs}
                  onChange={(e) => setEditStudent({ ...editStudent, backlogs: e.target.value })}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy !== null}>
                  {busy === `edit-${editStudent.id}` ? "Saving..." : "Save"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setEditStudent(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {filteredStudents.length === 0 ? (
            <EmptyState title="No matching students in scope" description="Try clearing the search box or add a student in your assigned scope." />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {filteredStudents.map((s) => (
                  <div key={s.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-sm text-[#0A2E2B]">{s.fullName}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-slate-700">{s.rollNumber}</span>
                        </div>
                        <div className="text-slate-500 break-all mt-0.5">{s.email}</div>
                      </div>
                      <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                        {formatLabel(s.placementStatus)}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
                      <span className="tabular-nums font-medium">
                        {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                      </span>
                      <div className="flex items-center gap-3">
                        {s.primaryResumeFileId ? (
                          <button
                            type="button"
                            onClick={() => handleViewResume(s.primaryResumeFileId!)}
                            className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                          >
                            Resume PDF
                          </button>
                        ) : (
                          <Badge tone="warn">No Resume</Badge>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setEditStudent({
                              id: s.id,
                              name: s.fullName,
                              cgpa: s.currentCgpa ?? "0.00",
                              backlogs: String(s.activeBacklogs ?? 0),
                            })
                          }
                          className="font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                        >
                          Edit Academics
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50/75 border-b border-slate-200 text-[11px] text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-4 py-3 font-medium">Academics</th>
                      <th className="px-4 py-3 font-medium">Resume</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStudents.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/75 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <MonogramAvatar name={s.fullName} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-[#0A2E2B]">{s.fullName}</span>
                                <span className="font-mono text-[11px] text-slate-500">{s.rollNumber}</span>
                              </div>
                              <div className="text-xs text-slate-500 truncate max-w-[240px]">{s.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          <div className="text-xs font-semibold text-[#0A2E2B]">{s.currentCgpa ?? "0.00"} CGPA</div>
                          <div className="text-[11px] text-slate-500">{s.activeBacklogs ?? 0} backlogs</div>
                        </td>
                        <td className="px-4 py-3">
                          {s.primaryResumeFileId ? (
                            <button
                              type="button"
                              onClick={() => handleViewResume(s.primaryResumeFileId!)}
                              className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                            >
                              View PDF
                            </button>
                          ) : (
                            <StatusDot tone="warn">Missing</StatusDot>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusDot tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                            {formatLabel(s.placementStatus)}
                          </StatusDot>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setEditStudent({
                                id: s.id,
                                name: s.fullName,
                                cgpa: s.currentCgpa ?? "0.00",
                                backlogs: String(s.activeBacklogs ?? 0),
                              })
                            }
                            className="text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                          >
                            Edit Academics
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {tab === "add" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-1">Add Student (Within Assigned Scope)</h2>
          <p className="text-sm text-slate-500 mb-4">
            Provision a student immediately in your Department or Batch scope with initial login credentials (no activation email sent).
          </p>
          {createdCredentials && (
            <div className="mb-4 p-3 rounded border border-emerald-200 bg-emerald-50 text-xs space-y-1">
              <div className="font-semibold text-emerald-950">
                Created: {createdCredentials.full_name} ({createdCredentials.roll_number})
              </div>
              <div className="font-mono text-emerald-900">
                Email: {createdCredentials.email} · Initial Password: {createdCredentials.initial_password}
              </div>
            </div>
          )}
          <form onSubmit={handleAddStudent} autoComplete="off" className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Full Name *</FieldLabel>
                <Input name="full_name" required autoComplete="off" placeholder="Diya Verma" />
              </div>
              <div>
                <FieldLabel>Roll Number (optional)</FieldLabel>
                <Input name="roll_number" autoComplete="off" placeholder="23CSE042 or auto-assign" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Institutional Email *</FieldLabel>
                <Input
                  name="email"
                  type="email"
                  required
                  autoComplete="off"
                  value={studentEmail}
                  onChange={(e) => setStudentEmail(e.target.value)}
                  placeholder="diya@college.edu.in"
                />
                {studentEmailCheck.checking && (
                  <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
                )}
                {studentEmailCheck.conflictMessage && (
                  <p className="text-xs text-rose-700 font-medium mt-1">{studentEmailCheck.conflictMessage}</p>
                )}
              </div>
              <div>
                <FieldLabel>Initial Password (auto if blank)</FieldLabel>
                <Input
                  name="initial_password"
                  type="text"
                  minLength={8}
                  autoComplete="off"
                  value={initialPasswordInput}
                  onChange={(e) => setInitialPasswordInput(e.target.value)}
                  placeholder="Auto-generated on save"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Department</FieldLabel>
                <select
                  required
                  value={deptId}
                  onChange={(e) => setDeptId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="">Select department...</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel>Graduation Batch</FieldLabel>
                <select
                  required
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="">Select batch...</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                      {b.graduationYear ? ` — ${formatBatchStanding(b.graduationYear)}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Initial CGPA (optional)</FieldLabel>
                <Input name="current_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="0.00" />
              </div>
              <div>
                <FieldLabel>Active Backlogs (optional)</FieldLabel>
                <Input name="active_backlogs" type="number" min="0" max="20" defaultValue="0" />
              </div>
            </div>
            <Button type="submit" disabled={busy !== null || studentEmailCheck.isBlocked}>
              {busy === "add-student" ? "Creating Account..." : "Create Student Account"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "drives" && (
        <div className="space-y-6">
          <Card className="overflow-hidden">
            {openDrives.length === 0 ? (
              <EmptyState title="No active drives currently open" description="Published campus drives will appear here so you can monitor applicants from your cohort." />
            ) : (
              <div className="divide-y divide-slate-100">
                {openDrives.map((d) => (
                  <div key={d.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-medium text-slate-900">
                        {d.companyName} &mdash; {d.title}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Status: {formatLabel(d.status)}
                        {d.registrationEndAt ? ` • Closes ${formatDateTime(d.registrationEndAt)}` : ""}
                      </div>
                    </div>
                    <Button
                      variant={inspectDriveId === d.id ? "primary" : "secondary"}
                      onClick={() => handleInspectDrive(d.id)}
                    >
                      {inspectDriveId === d.id ? "Viewing Applicants" : "View Scoped Applicants"}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {inspectDriveId && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Scoped Drive Participation Funnel</h3>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: "registered", label: `Registered (${driveApplicants.length})` },
                      { id: "not_registered", label: `Eligible — Not Registered (${driveNotRegistered.length})` },
                      { id: "ineligible", label: `Ineligible (${driveIneligible.length})` },
                    ] as const
                  ).map((ct) => (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => setDriveCohortTab(ct.id)}
                      className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                        driveCohortTab === ct.id ? "bg-[#0A2E2B] text-white" : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {ct.label}
                    </button>
                  ))}
                </div>
              </div>

              {driveCohortTab === "registered" &&
                (driveApplicants.length === 0 ? (
                  <EmptyState title="No applications from your assigned cohort yet" />
                ) : (
                  <div className="space-y-3">
                    <div className="flex justify-end px-4 pt-2">
                      <Button
                        variant="secondary"
                        onClick={() =>
                          downloadCsv(
                            "scoped-drive-applicants.csv",
                            [
                              "Roll No",
                              "Name",
                              "Email",
                              "Dept",
                              "Batch",
                              "CGPA",
                              "Stage",
                              "Status",
                              "External Confirmed",
                              ...driveFormFields.map((f) => f.label),
                            ],
                            driveApplicants.map((a) => [
                              a.rollNumber,
                              a.fullName,
                              a.email,
                              a.departmentCode ?? "",
                              a.batchLabel ?? "",
                              a.currentCgpa ?? "",
                              a.current_stage_name ?? "Registered",
                              a.status,
                              a.externalConfirmedAt ? "Yes" : "No",
                              ...driveFormFields.map((f) => String(a.customAnswers?.[f.key] ?? "")),
                            ])
                          )
                        }
                      >
                        Download My Dept CSV ({driveApplicants.length})
                      </Button>
                    </div>
                    <div className="md:hidden divide-y divide-slate-100">
                      {driveApplicants.map((a) => (
                        <div key={a.applicationId} className="p-4 space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-sm text-[#0A2E2B]">{a.fullName}</span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-slate-700">{a.rollNumber}</span>
                              </div>
                              <div className="text-slate-500 mt-0.5">
                                CGPA {a.currentCgpa ?? "—"} &bull; {a.current_stage_name ?? "Registered"}
                              </div>
                            </div>
                            <Badge tone={a.status === "selected" ? "success" : "info"}>{formatLabel(a.status)}</Badge>
                          </div>
                          {driveFormFields.length > 0 && (
                            <div className="space-y-0.5 text-slate-600 bg-[#F6FAF8] rounded p-2">
                              {driveFormFields.map((f) => (
                                <div key={f.key}>
                                  <span className="font-medium text-slate-700">{f.label}:</span>{" "}
                                  {String(a.customAnswers?.[f.key] ?? "—")}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Roll No</th>
                            <th className="px-4 py-2.5 font-medium">Candidate</th>
                            <th className="px-4 py-2.5 font-medium">Form Answers &amp; Company Link</th>
                            <th className="px-4 py-2.5 font-medium">Stage</th>
                            <th className="px-4 py-2.5 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {driveApplicants.map((a) => (
                            <tr key={a.applicationId}>
                              <td className="px-4 py-2.5 font-mono text-xs">{a.rollNumber}</td>
                              <td className="px-4 py-2.5">
                                <div className="font-medium text-slate-900">{a.fullName}</div>
                                <div className="text-xs text-slate-500">CGPA {a.currentCgpa ?? "—"}</div>
                              </td>
                              <td className="px-4 py-2.5 text-xs text-slate-600">
                                {a.externalConfirmedAt && <Badge tone="success">External Confirmed</Badge>}
                                {driveFormFields.map((f) => (
                                  <div key={f.key}>
                                    <span className="font-medium text-slate-700">{f.label}:</span>{" "}
                                    {String(a.customAnswers?.[f.key] ?? "—")}
                                  </div>
                                ))}
                              </td>
                              <td className="px-4 py-2.5 text-slate-700">{a.current_stage_name ?? "Registered"}</td>
                              <td className="px-4 py-2.5">
                                <Badge tone={a.status === "selected" ? "success" : "info"}>{formatLabel(a.status)}</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

              {driveCohortTab === "not_registered" &&
                (driveNotRegistered.length === 0 ? (
                  <EmptyState title="All eligible cohort students have registered" />
                ) : (
                  <div className="space-y-3">
                    <div className="px-4 pt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-600">
                        {driveNotRegistered.length} eligible unregistered student(s) in your assigned scope
                      </span>
                      <Button
                        type="button"
                        disabled={busy !== null || !inspectDriveId}
                        onClick={async () => {
                          if (!inspectDriveId || busy) return;
                          setBusy("coord-nudge");
                          try {
                            const res = await apiRequest<{
                              data: { nudged_count: number; emails_sent: number; skipped_rate_limited: number; daily_cap: number };
                            }>(`/api/v1/drives/${inspectDriveId}/nudge-unregistered`, {
                              method: "POST",
                              body: JSON.stringify({}),
                            });
                            showNotice(
                              `Nudged ${res.data.nudged_count} student(s) in your scope (${res.data.emails_sent} email sent; ${res.data.skipped_rate_limited} rate-limited by ${res.data.daily_cap}/day cap).`
                            );
                            await handleInspectDrive(inspectDriveId);
                          } catch (err) {
                            showError(err, "Failed to nudge cohort students.");
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        {busy === "coord-nudge"
                          ? "Sending..."
                          : `Nudge Cohort via Email (${driveNotRegistered.length})`}
                      </Button>
                    </div>
                    <div className="md:hidden divide-y divide-slate-100">
                      {driveNotRegistered.map((s) => (
                        <div key={s.studentId} className="p-4 space-y-1.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-sm text-[#0A2E2B]">{s.fullName}</div>
                              <div className="font-mono text-slate-500">{s.rollNumber} &bull; {s.currentCgpa.toFixed(2)} CGPA</div>
                              <div className="text-slate-500 break-all">{s.email}</div>
                            </div>
                            <Badge tone={s.hasPrimaryResume ? "success" : "warn"}>
                              {s.hasPrimaryResume ? "Resume Ready" : "Missing Resume"}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Roll No</th>
                            <th className="px-4 py-2.5 font-medium">Student</th>
                            <th className="px-4 py-2.5 font-medium">CGPA</th>
                            <th className="px-4 py-2.5 font-medium">Placement</th>
                            <th className="px-4 py-2.5 font-medium">Resume</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {driveNotRegistered.map((s) => (
                            <tr key={s.studentId}>
                              <td className="px-4 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                              <td className="px-4 py-2.5">
                                <div className="font-medium text-slate-900">{s.fullName}</div>
                                <div className="text-xs text-slate-500">{s.email}</div>
                              </td>
                              <td className="px-4 py-2.5 tabular-nums text-xs">{s.currentCgpa.toFixed(2)}</td>
                              <td className="px-4 py-2.5">
                                <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                                  {formatLabel(s.placementStatus)}
                                </Badge>
                              </td>
                              <td className="px-4 py-2.5">
                                <Badge tone={s.hasPrimaryResume ? "success" : "warn"}>
                                  {s.hasPrimaryResume ? "Ready" : "Missing"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}

              {driveCohortTab === "ineligible" &&
                (driveIneligible.length === 0 ? (
                  <EmptyState title="No ineligible students in your cohort for this drive" />
                ) : (
                  <>
                    <div className="md:hidden divide-y divide-slate-100">
                      {driveIneligible.map((s) => (
                        <div key={s.studentId} className="p-4 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-[#0A2E2B]">{s.fullName}</span>
                            <span className="font-mono text-slate-500">{s.rollNumber} &bull; {s.currentCgpa.toFixed(2)} CGPA</span>
                          </div>
                          <div className="text-rose-700">{s.unmetReasons.join("; ")}</div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Roll No</th>
                            <th className="px-4 py-2.5 font-medium">Student</th>
                            <th className="px-4 py-2.5 font-medium">CGPA</th>
                            <th className="px-4 py-2.5 font-medium">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {driveIneligible.map((s) => (
                            <tr key={s.studentId}>
                              <td className="px-4 py-2.5 font-mono text-xs">{s.rollNumber}</td>
                              <td className="px-4 py-2.5">{s.fullName}</td>
                              <td className="px-4 py-2.5 tabular-nums text-xs">{s.currentCgpa.toFixed(2)}</td>
                              <td className="px-4 py-2.5 text-xs text-rose-700">{s.unmetReasons.join("; ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ))}
            </Card>
          )}
        </div>
      )}

      {tab === "engagement" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Send Cohort Announcement</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Coordinators can announce updates strictly to students inside their assigned department or batch scope.
              </p>
            </div>
            <form onSubmit={handleSendScopedAnnouncement} className="space-y-3">
              <div>
                <FieldLabel>Target Scope</FieldLabel>
                <select
                  value={annScopeTargetId}
                  onChange={(e) => setAnnScopeTargetId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  {(data?.scopes ?? []).map((sc, i) => (
                    <option key={i} value={sc.departmentId ?? sc.batchId ?? ""}>
                      {formatScopeBadge(sc)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel>Title</FieldLabel>
                <Input
                  required
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Resume check & mock test reminder"
                />
              </div>
              <div>
                <FieldLabel>Message</FieldLabel>
                <textarea
                  required
                  rows={3}
                  value={annBody}
                  onChange={(e) => setAnnBody(e.target.value)}
                  placeholder="Please complete your resume upload before Friday..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                />
              </div>
              <Button type="submit" disabled={busy !== null || (data?.scopes ?? []).length === 0}>
                {busy === "send-ann" ? "Sending..." : "Publish Cohort Notice"}
              </Button>
            </form>

            <div className="border-t border-slate-200 pt-3 space-y-2.5">
              <div className="text-xs font-semibold uppercase text-slate-500">Institutional &amp; Scoped Notices</div>
              {announcements.length === 0 ? (
                <div className="text-xs text-slate-500">No announcements yet.</div>
              ) : (
                announcements.map((a) => (
                  <div key={a.id} className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{a.title}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="neutral">Read {a.telemetry?.read_count ?? 0}</Badge>
                        <Badge tone="success">Ack {a.telemetry?.acknowledged_count ?? 0}</Badge>
                        <Badge tone={a.isPinned ? "warn" : "info"}>{formatLabel(a.category)}</Badge>
                      </div>
                    </div>
                    <p className="text-slate-700">{a.body}</p>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">TPO Mock Tests — Cohort Participation</h2>
              <p className="text-xs text-slate-500 mt-0.5">Track mock assessment attempts and average scores in your scope.</p>
            </div>
            {mockTests.length === 0 ? (
              <EmptyState title="No mock tests published by TPO yet" />
            ) : (
              <div className="divide-y divide-slate-100">
                {mockTests.map((t) => (
                  <div key={t.id} className="py-3 flex items-center justify-between gap-2 text-sm">
                    <div>
                      <div className="font-medium text-slate-900">{t.title}</div>
                      <div className="text-xs text-slate-500">
                        {formatLabel(t.topic)} &bull; {t.questionCount} Qs &bull; {t.attempt_count} cohort attempt(s)
                      </div>
                    </div>
                    <Badge tone={t.attempt_count > 0 ? "info" : "neutral"}>Avg {t.avg_percentage}%</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
        </>
      )}
    </WorkspaceLayout>
  );
}
