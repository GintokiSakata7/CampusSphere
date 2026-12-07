import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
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
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { downloadCsv, formatBatchStanding, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface StudentRow {
  id: string;
  rollNumber: string;
  fullName: string;
  email: string;
  departmentId: string;
  departmentCode: string | null;
  departmentName: string | null;
  batchId?: string | null;
  batchLabel: string | null;
  batchGraduationYear?: number | null;
  primaryResumeFileId: string | null;
  isActivated: boolean;
  currentCgpa: string | null;
  activeBacklogs: number | null;
  placementStatus: string;
}

interface OrgOpt {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  graduationYear?: number;
}

interface ParsedCsvRow {
  roll_number: string;
  full_name: string;
  email: string;
  department_code: string;
  graduation_year: number;
  current_cgpa: number;
  active_backlogs: number;
}

interface CsvImportReport {
  created_count: number;
  skipped_count: number;
  results: Array<{ roll_number: string; email: string; status: "created" | "skipped"; reason?: string }>;
}

function parseStudentCsv(rawText: string): ParsedCsvRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const startIdx = lines[0]!.toLowerCase().includes("roll_number") ? 1 : 0;
  const rows: ParsedCsvRow[] = [];
  for (const line of lines.slice(startIdx)) {
    const cols = line.split(",").map((c) => c.trim());
    if (cols.length < 5) continue;
    rows.push({
      roll_number: cols[0]!,
      full_name: cols[1]!,
      email: cols[2]!.toLowerCase(),
      department_code: cols[3]!.toUpperCase(),
      graduation_year: Number.parseInt(cols[4]!, 10),
      current_cgpa: cols[5] ? Number.parseFloat(cols[5]) : 0,
      active_backlogs: cols[6] ? Number.parseInt(cols[6], 10) : 0,
    });
  }
  return rows;
}

export function StudentsPage() {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [departments, setDepartments] = useState<OrgOpt[]>([]);
  const [batches, setBatches] = useState<OrgOpt[]>([]);
  const [tab, setTab] = useState<"directory" | "add" | "csv">("directory");
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [batchFilter, setBatchFilter] = useState("all");

  const [deptId, setDeptId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const studentEmailCheck = useEmailAvailability(studentEmail, tab === "add");
  const [editTarget, setEditTarget] = useState<{ id: string; name: string; cgpa: string; backlogs: string } | null>(null);

  const [csvText, setCsvText] = useState("");
  const [csvPreview, setCsvPreview] = useState<ParsedCsvRow[]>([]);
  const [csvReport, setCsvReport] = useState<CsvImportReport | null>(null);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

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
      .catch((err) => showError(err, "Failed to load students."));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (studentEmailCheck.isBlocked && studentEmailCheck.conflictMessage) {
      showError(new Error(studentEmailCheck.conflictMessage), studentEmailCheck.conflictMessage);
      return;
    }
    const form = e.currentTarget;
    setBusy("add");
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
      setStudentEmail("");
      load();
      setTab("directory");
    } catch (err) {
      showError(err, "Failed to add student.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveAcademics(e: FormEvent) {
    e.preventDefault();
    if (busy || !editTarget) return;
    setBusy(`edit-${editTarget.id}`);
    try {
      await apiRequest(`/api/v1/students/${editTarget.id}/academics`, {
        method: "PATCH",
        body: JSON.stringify({
          current_cgpa: Number(editTarget.cgpa),
          active_backlogs: Number(editTarget.backlogs),
        }),
      });
      showNotice(`Updated verified academics for ${editTarget.name}.`);
      setEditTarget(null);
      load();
    } catch (err) {
      showError(err, "Failed to update academics.");
    } finally {
      setBusy(null);
    }
  }

  async function handleResendInvite(studentId: string, email: string) {
    if (busy) return;
    setBusy(`resend-${studentId}`);
    try {
      const res = await apiRequest<{ data: { activation_path: string; email_delivery: { status: string } } }>(
        `/api/v1/students/${studentId}/resend-invite`,
        { method: "POST" }
      );
      const mailNote = res.data.email_delivery.status === "sent" ? "Setup email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`${email}: ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
    } catch (err) {
      showError(err, "Failed to resend student invitation.");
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

  function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then((txt) => {
      setCsvText(txt);
      setCsvPreview(parseStudentCsv(txt));
      setCsvReport(null);
    });
  }

  async function handleRunCsvImport() {
    if (busy || csvPreview.length === 0) return;
    setBusy("csv");
    try {
      const res = await apiRequest<{ data: CsvImportReport }>("/api/v1/students/import-csv", {
        method: "POST",
        body: JSON.stringify({ rows: csvPreview }),
      });
      setCsvReport(res.data);
      showNotice(`CSV import completed: ${res.data.created_count} created, ${res.data.skipped_count} skipped.`);
      load();
    } catch (err) {
      showError(err, "CSV import failed.");
    } finally {
      setBusy(null);
    }
  }

  const visibleStudents = students.filter((s) => {
    if (deptFilter !== "all" && s.departmentId !== deptFilter) return false;
    if (batchFilter !== "all" && s.batchId !== batchFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.rollNumber.toLowerCase().includes(q) ||
      s.fullName.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q)
    );
  });

  function handleExportDirectory() {
    downloadCsv(
      "campussphere-students.csv",
      ["Roll Number", "Full Name", "Email", "Department", "Batch", "CGPA", "Active Backlogs", "Status"],
      visibleStudents.map((s) => [
        s.rollNumber,
        s.fullName,
        s.email,
        s.departmentCode ?? s.departmentName ?? "",
        s.batchLabel ?? "",
        s.currentCgpa ?? "0.00",
        s.activeBacklogs ?? 0,
        s.placementStatus,
      ])
    );
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Students"
        description="Manage your verified student directory, update official CGPA and backlog counts, or bulk import via CSV."
        actions={
          students.length > 0 && (
            <Button variant="secondary" onClick={handleExportDirectory}>
              Export CSV ({visibleStudents.length})
            </Button>
          )
        }
      />

      {(departments.length === 0 || batches.length === 0) && (
        <div className="mb-4">
          <FeedbackBanners
            error={null}
            notice="Set up at least one Department and Graduation Batch in Organization Setup before adding students."
          />
          <Link to="/tpo/organization" className="text-sm font-medium text-blue-900 underline">
            Go to Organization Setup &rarr;
          </Link>
        </div>
      )}

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "directory", label: "Student Directory", count: students.length },
          { id: "add", label: "Add Student" },
          { id: "csv", label: "CSV Bulk Import" },
        ]}
      />

      {tab === "directory" && (
        <Card className="overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="w-full sm:w-64">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search roll no, name, or email..."
                />
              </div>
              <select
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
              <select
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="all">All Years / Batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                    {b.graduationYear ? ` (${formatBatchStanding(b.graduationYear)})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-500">{visibleStudents.length} shown</div>
          </div>

          {editTarget && (
            <form
              onSubmit={handleSaveAcademics}
              className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3"
            >
              <div className="font-medium text-sm text-slate-900 mr-2">Edit Academics for {editTarget.name}:</div>
              <div className="w-28">
                <FieldLabel>CGPA</FieldLabel>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  max="10"
                  required
                  value={editTarget.cgpa}
                  onChange={(e) => setEditTarget({ ...editTarget, cgpa: e.target.value })}
                />
              </div>
              <div className="w-28">
                <FieldLabel>Backlogs</FieldLabel>
                <Input
                  type="number"
                  min="0"
                  max="50"
                  required
                  value={editTarget.backlogs}
                  onChange={(e) => setEditTarget({ ...editTarget, backlogs: e.target.value })}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy !== null || studentEmailCheck.isBlocked}>
                  {busy === `edit-${editTarget.id}` ? "Saving..." : "Save"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setEditTarget(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {visibleStudents.length === 0 ? (
            <EmptyState
              title="No matching students"
              description="Add students individually or bulk import a CSV file to populate your placement cohort."
              action={
                <Button variant="secondary" onClick={() => setTab("add")}>
                  Add First Student
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Roll No</th>
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Dept &amp; Batch</th>
                    <th className="px-4 py-3 font-medium">Academics</th>
                    <th className="px-4 py-3 font-medium">Resume &amp; Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleStudents.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-900">{s.rollNumber}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{s.fullName}</div>
                        <div className="text-xs text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div className="font-medium text-slate-800">{s.departmentCode ?? s.departmentName ?? "—"}</div>
                        <div>
                          {s.batchLabel ?? "—"}
                          {s.batchGraduationYear ? (
                            <span className="text-slate-500"> ({formatBatchStanding(s.batchGraduationYear)})</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                            {formatLabel(s.placementStatus)}
                          </Badge>
                          {!s.isActivated && <Badge tone="warn">Pending Setup</Badge>}
                          {s.primaryResumeFileId && (
                            <button
                              type="button"
                              onClick={() => handleViewResume(s.primaryResumeFileId!)}
                              className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              Resume PDF
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        <button
                          type="button"
                          onClick={() =>
                            setEditTarget({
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
                        {!s.isActivated && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => handleResendInvite(s.id, s.email)}
                            className="text-xs font-medium text-slate-700 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            {busy === `resend-${s.id}` ? "Sending..." : "Resend Invite"}
                          </button>
                        )}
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
          <h2 className="text-base font-semibold text-slate-900 mb-1">Add Single Student</h2>
          <p className="text-sm text-slate-500 mb-4">
            Creates a student record and sends them an email link to set their own password.
          </p>
          <form onSubmit={handleCreate} autoComplete="off" className="space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Roll Number</FieldLabel>
                <Input name="roll_number" required autoComplete="off" placeholder="23CSE001" />
              </div>
              <div>
                <FieldLabel>Full Name</FieldLabel>
                <Input name="full_name" required autoComplete="off" placeholder="Aarav Sharma" />
              </div>
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input
                name="email"
                type="email"
                required
                autoComplete="off"
                value={studentEmail}
                onChange={(e) => setStudentEmail(e.target.value)}
                placeholder="aarav@college.edu.in"
              />
              {studentEmailCheck.checking && (
                <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
              )}
              {studentEmailCheck.conflictMessage && (
                <p className="text-xs text-rose-700 font-medium mt-1">{studentEmailCheck.conflictMessage}</p>
              )}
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
                <FieldLabel>CGPA</FieldLabel>
                <Input name="current_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="8.00" />
              </div>
              <div>
                <FieldLabel>Active Backlogs</FieldLabel>
                <Input name="active_backlogs" type="number" min="0" max="20" defaultValue="0" />
              </div>
            </div>
            <Button type="submit" disabled={busy !== null || studentEmailCheck.isBlocked}>
              {busy === "add" ? "Adding & Sending Email..." : "Add & Send Invite"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "csv" && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Bulk Import Students via CSV</h2>
              <p className="text-sm text-slate-500">
                Columns: <span className="font-mono text-xs">roll_number,full_name,email,department_code,graduation_year,current_cgpa,active_backlogs</span>
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                downloadCsv(
                  "students-import-template.csv",
                  ["roll_number", "full_name", "email", "department_code", "graduation_year", "current_cgpa", "active_backlogs"],
                  [["23CSE101", "Aarav Sharma", "aarav@college.edu.in", departments[0]?.code ?? "CSE", "2027", "8.40", "0"]]
                )
              }
            >
              Download Sample CSV
            </Button>
          </div>

          <div>
            <FieldLabel>Upload CSV File or Paste Rows</FieldLabel>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="block text-sm text-slate-600 mb-3" />
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setCsvPreview(parseStudentCsv(e.target.value));
                setCsvReport(null);
              }}
              placeholder="23CSE101,Aarav Sharma,aarav@college.edu.in,CSE,2027,8.40,0"
              className="w-full p-3 border border-slate-300 rounded-md text-sm font-mono bg-white"
            />
          </div>

          {csvPreview.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-slate-900">Ready to import {csvPreview.length} row(s)</div>
                <Button type="button" disabled={busy !== null} onClick={handleRunCsvImport}>
                  {busy === "csv" ? "Importing..." : `Import ${csvPreview.length} Students`}
                </Button>
              </div>
              <div className="overflow-x-auto max-h-56 border border-slate-200 rounded-md">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="px-3 py-2">Roll No</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Email</th>
                      <th className="px-3 py-2">Dept</th>
                      <th className="px-3 py-2">Grad Year</th>
                      <th className="px-3 py-2">CGPA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {csvPreview.map((r, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-mono">{r.roll_number}</td>
                        <td className="px-3 py-2">{r.full_name}</td>
                        <td className="px-3 py-2">{r.email}</td>
                        <td className="px-3 py-2">{r.department_code}</td>
                        <td className="px-3 py-2">{r.graduation_year}</td>
                        <td className="px-3 py-2">{r.current_cgpa}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {csvReport && (
            <div className="border border-slate-200 rounded-md p-4 bg-slate-50 space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                Import Summary: {csvReport.created_count} created, {csvReport.skipped_count} skipped
              </div>
              <div className="max-h-40 overflow-y-auto text-xs space-y-1">
                {csvReport.results.map((r, i) => (
                  <div key={i} className="flex justify-between">
                    <span>
                      {r.roll_number} ({r.email})
                    </span>
                    <span className={r.status === "created" ? "text-emerald-700 font-medium" : "text-rose-700"}>
                      {r.status === "created" ? "Created" : `Skipped: ${r.reason}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}
    </WorkspaceLayout>
  );
}
