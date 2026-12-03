import { Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
  StatCard,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatDateTime, formatLabel } from "../../lib/format.js";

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
}

interface OrgOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
}

export function CoordinatorDashboard() {
  const [data, setData] = useState<CoordinatorData | null>(null);
  const [departments, setDepartments] = useState<OrgOpt[]>([]);
  const [batches, setBatches] = useState<OrgOpt[]>([]);
  const [tab, setTab] = useState<"students" | "add" | "drives">("students");
  const [search, setSearch] = useState("");
  const [deptId, setDeptId] = useState("");
  const [batchId, setBatchId] = useState("");

  const [editStudent, setEditStudent] = useState<{ id: string; name: string; cgpa: string; backlogs: string } | null>(null);
  const [inspectDriveId, setInspectDriveId] = useState<string | null>(null);
  const [driveApplicants, setDriveApplicants] = useState<ScopedApplicant[]>([]);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: CoordinatorData }>("/api/v1/dashboards/coordinator"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/batches"),
    ])
      .then(([dash, d, ba]) => {
        setData(dash.data);
        setDepartments(d.data);
        setBatches(ba.data);
        setDeptId((prev) => prev || (d.data.length === 1 ? d.data[0]!.id : ""));
        setBatchId((prev) => prev || (ba.data.length === 1 ? ba.data[0]!.id : ""));
      })
      .catch((err) => showError(err, "Failed to load coordinator workspace."));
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
    const form = e.currentTarget;
    setBusy("add-student");
    const fd = new FormData(form);
    try {
      const res = await apiRequest<{
        data: { activation_path: string | null; email_delivery: { status: string } | null };
      }>("/api/v1/students", {
        method: "POST",
        body: JSON.stringify({
          roll_number: String(fd.get("roll_number")),
          full_name: String(fd.get("full_name")),
          email: String(fd.get("email")),
          department_id: deptId,
          batch_id: batchId,
          current_cgpa: Number(fd.get("current_cgpa")),
          active_backlogs: Number(fd.get("active_backlogs")),
        }),
      });
      const mailNote =
        res.data.email_delivery?.status === "sent"
          ? "Activation email sent to student."
          : `Email ${res.data.email_delivery?.status ?? "skipped"}.`;
      showNotice(
        res.data.activation_path
          ? `Student added. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`
          : "Student added."
      );
      form.reset();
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
    try {
      const res = await apiRequest<{ data: { applicants: ScopedApplicant[] } }>(`/api/v1/applications/drives/${driveId}`);
      setDriveApplicants(res.data.applicants);
    } catch (err) {
      showError(err, "Unable to load scoped applicants.");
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
        description="Monitor your assigned cohort, track resume readiness, onboard scoped students, and review open drive applicants."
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Assigned Students" value={data?.metrics.assigned_students ?? 0} />
        <StatCard label="Placed Students" value={data?.metrics.placed_students ?? 0} />
        <StatCard label="Missing Resume" value={data?.metrics.missing_resumes ?? 0} />
        <StatCard label="Open Drives" value={data?.metrics.active_drives ?? 0} />
      </div>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "students", label: "Assigned Cohort", count: allStudents.length },
          { id: "add", label: "Add Student (In Scope)" },
          { id: "drives", label: "Open Drives", count: openDrives.length },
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
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Roll No</th>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Academics</th>
                    <th className="px-4 py-3 font-medium">Resume</th>
                    <th className="px-4 py-3 font-medium">Placement</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-xs">{s.rollNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{s.fullName}</div>
                        <div className="text-xs text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                      </td>
                      <td className="px-4 py-3">
                        {s.primaryResumeFileId ? (
                          <button
                            type="button"
                            onClick={() => handleViewResume(s.primaryResumeFileId!)}
                            className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                          >
                            View PDF
                          </button>
                        ) : (
                          <Badge tone="warn">Missing</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                          {formatLabel(s.placementStatus)}
                        </Badge>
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
                          className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                        >
                          Edit Academics
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "add" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-1">Add Student (Within Assigned Scope)</h2>
          <p className="text-sm text-slate-500 mb-4">
            Adds a verified student in your Department or Batch scope and sends an activation email.
          </p>
          <form onSubmit={handleAddStudent} autoComplete="off" className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Roll Number</FieldLabel>
                <Input name="roll_number" required autoComplete="off" placeholder="23CSE042" />
              </div>
              <div>
                <FieldLabel>Full Name</FieldLabel>
                <Input name="full_name" required autoComplete="off" placeholder="Diya Verma" />
              </div>
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input name="email" type="email" required autoComplete="off" placeholder="diya@college.edu.in" />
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
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>CGPA</FieldLabel>
                <Input name="current_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="8.00" />
              </div>
              <div>
                <FieldLabel>Active Backlogs</FieldLabel>
                <Input name="active_backlogs" type="number" min="0" max="20" defaultValue="0" />
              </div>
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === "add-student" ? "Adding & Sending Email..." : "Add & Email Invite"}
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
              <div className="px-4 py-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Scoped Drive Applicants ({driveApplicants.length})</h3>
              </div>
              {driveApplicants.length === 0 ? (
                <EmptyState title="No applications from your assigned cohort yet" />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Roll No</th>
                        <th className="px-4 py-2.5 font-medium">Candidate</th>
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
                          <td className="px-4 py-2.5 text-slate-700">{a.current_stage_name ?? "Registered"}</td>
                          <td className="px-4 py-2.5">
                            <Badge tone={a.status === "selected" ? "success" : "info"}>{formatLabel(a.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
