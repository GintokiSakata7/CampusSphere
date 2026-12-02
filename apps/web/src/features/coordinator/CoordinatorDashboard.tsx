import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, FieldLabel, Input, StatCard } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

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
  const [branches, setBranches] = useState<OrgOpt[]>([]);
  const [batches, setBatches] = useState<OrgOpt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: CoordinatorData }>("/api/v1/dashboards/coordinator"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/branches"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/batches"),
    ])
      .then(([dash, d, br, ba]) => {
        setData(dash.data);
        setDepartments(d.data);
        setBranches(br.data);
        setBatches(ba.data);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load coordinator workspace."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleAddStudent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setNotice(null);
    const fd = new FormData(form);
    try {
      const res = await apiRequest<{
        data: {
          activation_path: string | null;
          email_delivery: { status: string } | null;
        };
      }>("/api/v1/students", {
        method: "POST",
        body: JSON.stringify({
          roll_number: String(fd.get("roll_number")),
          full_name: String(fd.get("full_name")),
          email: String(fd.get("email")),
          department_id: String(fd.get("department_id")),
          branch_id: String(fd.get("branch_id")),
          batch_id: String(fd.get("batch_id")),
          current_cgpa: Number(fd.get("current_cgpa")),
          active_backlogs: Number(fd.get("active_backlogs")),
        }),
      });
      const mailNote =
        res.data.email_delivery?.status === "sent"
          ? "Activation email sent to student."
          : `Email ${res.data.email_delivery?.status ?? "skipped"}.`;
      setNotice(
        res.data.activation_path
          ? `Student added. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`
          : "Student added."
      );
      form.reset();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add student.");
    }
  }

  return (
    <WorkspaceLayout navItems={[{ label: "Scoped Overview", to: "/coordinator" }]}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Coordinator Workspace</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Monitoring and onboarding students strictly within your TPO-assigned scopes.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(data?.scopes ?? []).map((s, idx) => (
            <Badge key={idx} tone="info">
              Scope: {s.scopeType}
            </Badge>
          ))}
        </div>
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Assigned Students" value={data?.metrics.assigned_students ?? 0} />
        <StatCard label="Placed Students" value={data?.metrics.placed_students ?? 0} />
        <StatCard label="Missing Primary Resume" value={data?.metrics.missing_resumes ?? 0} />
        <StatCard label="Open Drives" value={data?.metrics.active_drives ?? 0} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold text-slate-900 mb-1">Add Student (In Scope)</h2>
          <p className="text-xs text-slate-500 mb-3">
            Sends an account setup email to the student. Out-of-scope cohorts are rejected by the API.
          </p>
          <form onSubmit={handleAddStudent} className="space-y-3">
            <div>
              <FieldLabel>Roll Number</FieldLabel>
              <Input name="roll_number" required placeholder="23CSE042" />
            </div>
            <div>
              <FieldLabel>Full Name</FieldLabel>
              <Input name="full_name" required placeholder="Diya Verma" />
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input name="email" type="email" required placeholder="diya@college.edu.in" />
            </div>
            <div>
              <FieldLabel>Department</FieldLabel>
              <select
                name="department_id"
                required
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
              <FieldLabel>Branch</FieldLabel>
              <select
                name="branch_id"
                required
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select branch...</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel>Batch</FieldLabel>
              <select
                name="batch_id"
                required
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
            <div className="grid grid-cols-2 gap-2">
              <div>
                <FieldLabel>CGPA</FieldLabel>
                <Input name="current_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="8.00" />
              </div>
              <div>
                <FieldLabel>Active Backlogs</FieldLabel>
                <Input name="active_backlogs" type="number" min="0" max="20" defaultValue="0" />
              </div>
            </div>
            <Button type="submit" className="w-full">
              Add &amp; Email Invite
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Assigned Students</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Roll No</th>
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Academics</th>
                  <th className="px-4 py-2.5 font-medium">Resume</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.students ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                      No students currently fall under your assigned scope.
                    </td>
                  </tr>
                ) : (
                  data!.students.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-xs">{s.rollNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{s.fullName}</div>
                        <div className="text-xs text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums text-slate-700">
                        {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.primaryResumeFileId ? "success" : "warn"}>
                          {s.primaryResumeFileId ? "Uploaded" : "Missing"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                          {s.placementStatus}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
