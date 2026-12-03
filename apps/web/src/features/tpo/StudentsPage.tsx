import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface StudentRow {
  id: string;
  rollNumber: string;
  fullName: string;
  email: string;
  currentCgpa: string | null;
  activeBacklogs: number | null;
  placementStatus: string;
}

interface OrgOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
}

export function StudentsPage() {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [departments, setDepartments] = useState<OrgOpt[]>([]);
  const [batches, setBatches] = useState<OrgOpt[]>([]);
  const [deptId, setDeptId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      apiRequest<{ data: StudentRow[] }>("/api/v1/students"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOpt[] }>("/api/v1/org/batches"),
    ])
      .then(([s, d, ba]) => {
        setStudents(s.data);
        setDepartments(d.data);
        setBatches(ba.data);
        setDeptId((prev) => prev || (d.data.length === 1 ? d.data[0]!.id : ""));
        setBatchId((prev) => prev || (ba.data.length === 1 ? ba.data[0]!.id : ""));
      })
      .catch((err) => showError(err instanceof Error ? err.message : "Failed to load students."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setError(null);
    setNotice(null);
    setBusy(true);
    const fd = new FormData(form);
    try {
      const res = await apiRequest<{
        data: {
          activation_path: string | null;
          email_delivery: { status: string; error: string | null } | null;
        };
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
      if (res.data.activation_path) {
        const mailNote =
          res.data.email_delivery?.status === "sent"
            ? "Activation email sent to student."
            : `Email ${res.data.email_delivery?.status ?? "skipped"}.`;
        showNotice(`Student added. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
      } else {
        showNotice("Student added.");
      }
      form.reset();
      load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to add student.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-slate-900">Students</h1>
        <p className="text-sm text-slate-600 mt-1">
          Add students with verified CGPA and backlog counts, and email them an account activation link.
        </p>
      </div>

      {(departments.length === 0 || batches.length === 0) && (
        <div className="mb-4">
          <Alert tone="info">
            Add at least one Department and Graduation Batch in{" "}
            <Link to="/tpo/organization" className="font-semibold underline">
              Organization Setup
            </Link>{" "}
            before adding students.
          </Alert>
        </div>
      )}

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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Add Student</h2>
          <form onSubmit={handleCreate} autoComplete="off" className="space-y-3">
            <div>
              <FieldLabel>Roll Number</FieldLabel>
              <Input name="roll_number" required autoComplete="off" placeholder="23CSE001" />
            </div>
            <div>
              <FieldLabel>Full Name</FieldLabel>
              <Input name="full_name" required autoComplete="off" placeholder="Aarav Sharma" />
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input name="email" type="email" required autoComplete="off" placeholder="aarav@college.edu.in" />
            </div>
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
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? "Adding & Sending Email..." : "Add & Send Invite"}
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Students ({students.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Roll No</th>
                  <th className="px-4 py-2.5 font-medium">Student</th>
                  <th className="px-4 py-2.5 font-medium">CGPA / Backlogs</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {students.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-500">
                      No students added yet. Set up Departments and Batches first, then add students.
                    </td>
                  </tr>
                ) : (
                  students.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-900">{s.rollNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{s.fullName}</div>
                        <div className="text-xs text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-sm tabular-nums text-slate-700">
                        {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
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
