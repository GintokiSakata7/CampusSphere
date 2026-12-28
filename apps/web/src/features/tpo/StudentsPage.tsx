import { ArrowLeft, Download, FileText, Search, Upload, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Alert,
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
  StatusDot,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { downloadCsv, formatBatchStanding, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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

interface StudentCredentialRow {
  roll_number: string;
  full_name: string;
  email: string;
  initial_password: string;
}

interface CsvImportReport {
  created_count: number;
  skipped_count: number;
  results: Array<{
    roll_number: string;
    full_name?: string;
    email: string;
    initial_password?: string;
    status: "created" | "skipped";
    reason?: string;
  }>;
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
  const cachedStudents = peekCachedApiResponse<{ data: StudentRow[] }>("/api/v1/students")?.data.data;
  const cachedDepts = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/departments")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: OrgOpt[] }>("/api/v1/org/batches")?.data.data;

  const [students, setStudents] = useState<StudentRow[]>(() => (Array.isArray(cachedStudents) ? cachedStudents : []));
  const [departments, setDepartments] = useState<OrgOpt[]>(() => (Array.isArray(cachedDepts) ? cachedDepts : []));
  const [batches, setBatches] = useState<OrgOpt[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [loading, setLoading] = useState(() => !cachedStudents);
  const [tab, setTab] = useState<"directory" | "add" | "csv">("directory");
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [batchFilter, setBatchFilter] = useState("all");

  const [deptId, setDeptId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [studentEmail, setStudentEmail] = useState("");
  const [initialPasswordInput, setInitialPasswordInput] = useState("");
  const [createdCredentials, setCreatedCredentials] = useState<StudentCredentialRow | null>(null);
  const studentEmailCheck = useEmailAvailability(studentEmail, tab === "add");
  const [editTarget, setEditTarget] = useState<{ id: string; name: string; cgpa: string; backlogs: string } | null>(null);

  const [csvText, setCsvText] = useState("");
  const [csvPreview, setCsvPreview] = useState<ParsedCsvRow[]>([]);
  const [csvReport, setCsvReport] = useState<CsvImportReport | null>(null);

  const [importSource, setImportSource] = useState<"csv" | "gsheet">("csv");
  const [googleConnected, setGoogleConnected] = useState(false);
  const [gsheetUrl, setGsheetUrl] = useState("");
  const [gsheetTabs, setGsheetTabs] = useState<string[]>([]);
  const [gsheetTab, setGsheetTab] = useState("");
  const [gsheetCols, setGsheetCols] = useState<string[]>([]);
  const [colRoll, setColRoll] = useState("roll_number");
  const [colName, setColName] = useState("full_name");
  const [colEmail, setColEmail] = useState("email");
  const [colDept, setColDept] = useState("department_code");
  const [colYear, setColYear] = useState("graduation_year");
  const [colCgpa, setColCgpa] = useState("current_cgpa");
  const [colBacklogs, setColBacklogs] = useState("active_backlogs");
  const [gsheetReport, setGsheetReport] = useState<{
    dry_run: boolean;
    created_or_valid_count: number;
    skipped_count: number;
    results: Array<{
      roll_number: string;
      full_name?: string;
      email: string;
      initial_password?: string;
      status: string;
      reason?: string;
    }>;
  } | null>(null);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/students"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: StudentRow[] }>("/api/v1/students", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/departments", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOpt[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
      apiRequestCached<{ data: { connection: { status: string } | null } }>("/api/v1/integrations/google/status", undefined, {
        silent: hasCached,
      }).catch(() => ({
        data: { connection: null },
      })),
    ])
      .then(([s, d, ba, gs]) => {
        setStudents(s.data);
        setDepartments(d.data);
        setBatches(ba.data);
        setGoogleConnected(gs.data.connection?.status === "active");
        setDeptId((prev) => prev || (d.data.length === 1 ? d.data[0]!.id : ""));
        setBatchId((prev) => prev || (ba.data.length === 1 ? ba.data[0]!.id : ""));
      })
      .catch((err) => showError(err, "Failed to load students."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  function generateUiPassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#";
    const arr = new Uint8Array(10);
    crypto.getRandomValues(arr);
    let pass = "";
    for (let i = 0; i < arr.length; i++) {
      pass += chars[arr[i]! % chars.length];
    }
    setInitialPasswordInput(pass);
  }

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
          initial_credentials: StudentCredentialRow;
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
        `Student account created for ${res.data.initial_credentials.full_name} (${res.data.initial_credentials.email}). Initial password ready below.`
      );
      form.reset();
      setStudentEmail("");
      setInitialPasswordInput("");
      load();
      setTab("directory");
    } catch (err) {
      showError(err, "Failed to add student.");
    } finally {
      setBusy(null);
    }
  }

  async function handleResetInitialPassword(studentId: string) {
    if (busy) return;
    setBusy(`reset-pwd-${studentId}`);
    try {
      const res = await apiRequest<{ data: StudentCredentialRow }>(
        `/api/v1/students/${studentId}/reset-initial-password`,
        { method: "POST" }
      );
      setCreatedCredentials(res.data);
      showNotice(`Generated a new initial password for ${res.data.full_name} (${res.data.email}).`);
    } catch (err) {
      showError(err, "Failed to generate initial password.");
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

  async function handleInspectGoogleSheet() {
    if (busy || !gsheetUrl.trim()) return;
    setBusy("inspect-gsheet");
    try {
      const encoded = encodeURIComponent(gsheetUrl.trim());
      const res = await apiRequest<{
        data: { tabs: string[]; sample_rows: Array<Record<string, string>> };
      }>(`/api/v1/integrations/google/spreadsheets/${encoded}`);
      setGsheetTabs(res.data.tabs);
      setGsheetTab(res.data.tabs[0] ?? "Sheet1");
      setGsheetCols(res.data.sample_rows[0] ? Object.keys(res.data.sample_rows[0]) : []);
      showNotice(`Loaded ${res.data.tabs.length} tab(s) from Google Sheet.`);
    } catch (err) {
      showError(err, "Unable to inspect Google Sheet.");
    } finally {
      setBusy(null);
    }
  }

  async function handleRunGoogleImport(dryRun: boolean) {
    if (busy || !gsheetUrl.trim() || !gsheetTab) return;
    setBusy(dryRun ? "dry-gsheet" : "commit-gsheet");
    try {
      const res = await apiRequest<{ data: typeof gsheetReport }>(
        `/api/v1/integrations/sheets/import-students?dry_run=${dryRun ? "true" : "false"}`,
        {
          method: "POST",
          body: JSON.stringify({
            spreadsheet_id: gsheetUrl.trim(),
            range: `${gsheetTab}!A1:Z2000`,
            mapping: {
              roll_number: colRoll,
              full_name: colName,
              email: colEmail,
              department_code: colDept,
              graduation_year: colYear,
              current_cgpa: colCgpa || undefined,
              active_backlogs: colBacklogs || undefined,
            },
          }),
        }
      );
      setGsheetReport(res.data);
      showNotice(
        dryRun
          ? `Dry run checked: ${res.data?.created_or_valid_count ?? 0} valid, ${res.data?.skipped_count ?? 0} skipped.`
          : `Imported ${res.data?.created_or_valid_count ?? 0} students into college directory.`
      );
      if (!dryRun) load();
    } catch (err) {
      showError(err, "Google Sheet student import failed.");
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

  if (tab === "add") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Add Single Student"
          description="Create a student account immediately with initial Name, Email, and Password — no activation email sent."
          actions={
            <Button type="button" variant="secondary" onClick={() => setTab("directory")}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Students
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 max-w-2xl">
          <form onSubmit={handleCreate} autoComplete="off" className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Full Name *</FieldLabel>
                <Input name="full_name" required autoComplete="off" placeholder="Aarav Sharma" />
              </div>
              <div>
                <FieldLabel>Roll Number (optional)</FieldLabel>
                <Input name="roll_number" autoComplete="off" placeholder="23CSE001 or auto-assign" />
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
                  placeholder="aarav@college.edu.in"
                />
                {studentEmailCheck.checking && (
                  <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
                )}
                {studentEmailCheck.conflictMessage && (
                  <p className="text-xs text-rose-700 font-medium mt-1">{studentEmailCheck.conflictMessage}</p>
                )}
              </div>
              <div>
                <FieldLabel>Initial Password (auto-generated if blank)</FieldLabel>
                <div className="flex gap-1.5">
                  <Input
                    name="initial_password"
                    type="text"
                    minLength={8}
                    autoComplete="off"
                    value={initialPasswordInput}
                    onChange={(e) => setInitialPasswordInput(e.target.value)}
                    placeholder="Auto-generated on save"
                  />
                  <Button type="button" variant="secondary" onClick={generateUiPassword}>
                    Generate
                  </Button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <FieldLabel>Department *</FieldLabel>
                <select
                  required
                  aria-label="Department"
                  value={deptId}
                  onChange={(e) => setDeptId(e.target.value)}
                  disabled={departments.length === 0}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">
                    {departments.length === 0 ? "No departments configured" : "Select department..."}
                  </option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
                {departments.length === 0 && (
                  <p className="text-xs text-amber-700">
                    Configure departments in{" "}
                    <Link to="/tpo/organization" className="underline font-medium">
                      Organization Setup
                    </Link>{" "}
                    first.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <FieldLabel>Graduation Batch *</FieldLabel>
                <select
                  required
                  aria-label="Graduation Batch"
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  disabled={batches.length === 0}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white disabled:bg-slate-100 disabled:text-slate-500"
                >
                  <option value="">
                    {batches.length === 0 ? "No graduation batches configured" : "Select batch..."}
                  </option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                      {b.graduationYear ? ` — ${formatBatchStanding(b.graduationYear)}` : ""}
                    </option>
                  ))}
                </select>
                {batches.length === 0 && (
                  <p className="text-xs text-amber-700">
                    Configure graduation batches in{" "}
                    <Link to="/tpo/organization" className="underline font-medium">
                      Organization Setup
                    </Link>{" "}
                    first.
                  </p>
                )}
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
            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                type="submit"
                disabled={
                  busy !== null ||
                  studentEmailCheck.isBlocked ||
                  departments.length === 0 ||
                  batches.length === 0
                }
              >
                {busy === "add" ? "Creating Account..." : "Create Student Account"}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setTab("directory")}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      </WorkspaceLayout>
    );
  }

  if (tab === "csv") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Import Verified Student Roster"
          description="Upload a CSV or pull directly from a connected Google Sheet to provision verified student cohorts."
          actions={
            <Button type="button" variant="secondary" onClick={() => setTab("directory")}>
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Students
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 space-y-5">
          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-1 text-xs">
            <button
              type="button"
              onClick={() => setImportSource("csv")}
              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition ${
                importSource === "csv" ? "bg-[#0A2E2B] text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Upload CSV / Paste
            </button>
            <button
              type="button"
              onClick={() => setImportSource("gsheet")}
              className={`px-3 py-1.5 rounded font-medium cursor-pointer transition ${
                importSource === "gsheet" ? "bg-[#0A2E2B] text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Pull from Google Sheet
            </button>
          </div>

          {importSource === "csv" ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-xs text-slate-500">
                  Columns: <span className="font-mono">roll_number,full_name,email,department_code,graduation_year,current_cgpa,active_backlogs</span>
                </p>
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
                  className="w-full p-3 border border-slate-300 rounded-md text-sm font-mono bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">
                      Import Summary: {csvReport.created_count} created, {csvReport.skipped_count} skipped
                    </div>
                    {csvReport.created_count > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          downloadCsv(
                            "imported-student-credentials.csv",
                            ["Roll Number", "Full Name", "Email", "Initial Password"],
                            csvReport.results
                              .filter((r) => r.status === "created" && r.initial_password)
                              .map((r) => [
                                r.roll_number,
                                r.full_name ?? "",
                                r.email,
                                r.initial_password ?? "",
                              ])
                          )
                        }
                      >
                        Download Credentials CSV
                      </Button>
                    )}
                  </div>
                  <div className="max-h-40 overflow-y-auto text-xs space-y-1">
                    {csvReport.results.map((r, i) => (
                      <div key={i} className="flex justify-between gap-2">
                        <span>
                          {r.roll_number} ({r.email})
                        </span>
                        <span className={r.status === "created" ? "text-emerald-700 font-medium" : "text-rose-700"}>
                          {r.status === "created"
                            ? `Created${r.initial_password ? ` • Pass: ${r.initial_password}` : ""}`
                            : `Skipped: ${r.reason}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : !googleConnected ? (
            <Alert tone="info">
              Connect your TPO Google Account in{" "}
              <Link to="/tpo/integrations" className="underline font-medium">
                Google Workspace
              </Link>{" "}
              to pull student directories directly from Google Sheets, or switch to &ldquo;Upload CSV / Paste&rdquo;.
            </Alert>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                <div className="flex-1">
                  <FieldLabel>Google Sheet URL or Spreadsheet ID</FieldLabel>
                  <Input
                    value={gsheetUrl}
                    onChange={(e) => setGsheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                  />
                </div>
                <Button variant="secondary" disabled={busy !== null || !gsheetUrl.trim()} onClick={handleInspectGoogleSheet}>
                  {busy === "inspect-gsheet" ? "Loading..." : "Load Tabs & Columns"}
                </Button>
              </div>

              {gsheetTabs.length > 0 && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <FieldLabel>Sheet Tab</FieldLabel>
                      <select
                        value={gsheetTab}
                        onChange={(e) => setGsheetTab(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                      >
                        {gsheetTabs.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Roll No Column</FieldLabel>
                      <Input value={colRoll} onChange={(e) => setColRoll(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>Full Name Column</FieldLabel>
                      <Input value={colName} onChange={(e) => setColName(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>Email Column</FieldLabel>
                      <Input value={colEmail} onChange={(e) => setColEmail(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>Dept Code Column</FieldLabel>
                      <Input value={colDept} onChange={(e) => setColDept(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>Grad Year Column</FieldLabel>
                      <Input value={colYear} onChange={(e) => setColYear(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>CGPA Column</FieldLabel>
                      <Input value={colCgpa} onChange={(e) => setColCgpa(e.target.value)} list="gs-student-cols" />
                    </div>
                    <div>
                      <FieldLabel>Backlogs Column</FieldLabel>
                      <Input value={colBacklogs} onChange={(e) => setColBacklogs(e.target.value)} list="gs-student-cols" />
                    </div>
                    <datalist id="gs-student-cols">
                      {gsheetCols.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex gap-2">
                    <Button variant="secondary" disabled={busy !== null} onClick={() => handleRunGoogleImport(true)}>
                      Dry-Run Preview
                    </Button>
                    <Button disabled={busy !== null} onClick={() => handleRunGoogleImport(false)}>
                      Commit Student Import
                    </Button>
                  </div>
                </>
              )}

              {gsheetReport && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">
                      {gsheetReport.dry_run ? "Dry Run" : "Committed"}: {gsheetReport.created_or_valid_count} valid/created,{" "}
                      {gsheetReport.skipped_count} skipped
                    </div>
                    {!gsheetReport.dry_run && gsheetReport.created_or_valid_count > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          downloadCsv(
                            "gsheet-student-credentials.csv",
                            ["Roll Number", "Full Name", "Email", "Initial Password"],
                            gsheetReport.results
                              .filter((r) => r.status === "created" && r.initial_password)
                              .map((r) => [
                                r.roll_number,
                                r.full_name ?? "",
                                r.email,
                                r.initial_password ?? "",
                              ])
                          )
                        }
                      >
                        Download Credentials CSV
                      </Button>
                    )}
                  </div>
                  {gsheetReport.results
                    .filter((r) => r.status === "skipped")
                    .slice(0, 15)
                    .map((r, i) => (
                      <div key={i} className="text-rose-700">
                        {r.roll_number} ({r.email}): {r.reason}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </Card>
      </WorkspaceLayout>
    );
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Students"
        description="Verified student directory, academic standing, and bulk CSV import."
        actions={
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            <Button type="button" onClick={() => setTab("add")} className="h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs sm:order-3">
              <UserPlus className="w-3.5 h-3.5" />
              Add Student
            </Button>
            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              {students.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleExportDirectory}
                  className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV ({visibleStudents.length})
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                onClick={() => setTab("csv")}
                className={`h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap ${students.length === 0 ? "col-span-2 sm:col-span-1" : ""}`}
              >
                <Upload className="w-3.5 h-3.5" />
                Import Roster
              </Button>
            </div>
          </div>
        }
      />

      {(departments.length === 0 || batches.length === 0) && (
        <div className="mb-4">
          <FeedbackBanners
            error={null}
            notice="Set up at least one Department and Graduation Batch in Organization Setup before adding students."
          />
          <Link to="/tpo/organization" className="text-sm font-medium text-[#04786E] hover:text-[#0A2E2B] underline">
            Go to Organization Setup &rarr;
          </Link>
        </div>
      )}

      <FeedbackBanners error={error} notice={notice} />

      {createdCredentials && (
        <Card className="p-4 mb-5 border-emerald-200 bg-emerald-50/70 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-emerald-950">
                Initial Login Credentials Ready — {createdCredentials.full_name}
              </div>
              <p className="text-xs text-emerald-800">
                Share these credentials directly with the student (no email invite required). They can complete remaining profile details and change their password via OTP inside their dashboard.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  const text = `CampusSphere Student Login\nName: ${createdCredentials.full_name}\nRoll No: ${createdCredentials.roll_number}\nEmail: ${createdCredentials.email}\nInitial Password: ${createdCredentials.initial_password}`;
                  void navigator.clipboard?.writeText(text);
                  showNotice(`Copied login credentials for ${createdCredentials.email}.`);
                }}
              >
                Copy Credentials
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  downloadCsv(
                    `student-${createdCredentials.roll_number}-credentials.csv`,
                    ["Roll Number", "Full Name", "Email", "Initial Password"],
                    [
                      [
                        createdCredentials.roll_number,
                        createdCredentials.full_name,
                        createdCredentials.email,
                        createdCredentials.initial_password,
                      ],
                    ]
                  )
                }
              >
                Download CSV
              </Button>
              <button
                type="button"
                onClick={() => setCreatedCredentials(null)}
                className="text-xs font-medium text-emerald-900 hover:underline px-2 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded bg-white border border-emerald-200 px-3 py-2 text-xs">
            <div>
              <span className="text-slate-500">Email:</span>{" "}
              <span className="font-mono font-medium text-slate-900">{createdCredentials.email}</span>
            </div>
            <div>
              <span className="text-slate-500">Roll No:</span>{" "}
              <span className="font-mono font-medium text-slate-900">{createdCredentials.roll_number}</span>
            </div>
            <div>
              <span className="text-slate-500">Initial Password:</span>{" "}
              <span className="font-mono font-semibold text-slate-900">{createdCredentials.initial_password}</span>
            </div>
          </div>
        </Card>
      )}

      {tab === "directory" && (
        <Card className="overflow-hidden">
          <div className="p-3.5 sm:px-4 sm:py-3.5 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            <div className="relative sm:col-span-5">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roll no, name, or email..."
                className="pl-9"
              />
            </div>
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="sm:col-span-3 w-full px-3 py-2.5 sm:py-2 border border-slate-200 rounded-lg sm:rounded-md text-sm bg-white truncate focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-[#04786E]"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code ? `${d.code} — ${d.name}` : d.name}
                </option>
              ))}
            </select>
            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              className="sm:col-span-3 w-full px-3 py-2.5 sm:py-2 border border-slate-200 rounded-lg sm:rounded-md text-sm bg-white truncate focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-[#04786E]"
            >
              <option value="all">All Years / Batches</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                  {b.graduationYear ? ` (${formatBatchStanding(b.graduationYear)})` : ""}
                </option>
              ))}
            </select>
            <div className="sm:col-span-1 text-xs font-medium text-slate-500 whitespace-nowrap sm:text-right tabular-nums">
              {visibleStudents.length}/{students.length}
            </div>
          </div>

          {editTarget && (
            <form
              onSubmit={handleSaveAcademics}
              className="p-4 sm:px-5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-end gap-3"
            >
              <div className="font-medium text-sm text-[#0A2E2B] mr-2">Edit Academics for {editTarget.name}:</div>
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

          {loading && students.length === 0 ? (
            <div className="p-4">
              <LoadingCard label="Loading student directory..." rows={5} />
            </div>
          ) : visibleStudents.length === 0 ? (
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
            <>
              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-slate-100">
                {visibleStudents.map((s) => {
                  const initials = s.fullName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((w) => w[0]!.toUpperCase())
                    .join("");
                  return (
                    <div key={s.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-[#E6F4EF] text-[#0A2E2B] text-xs font-semibold flex items-center justify-center shrink-0">
                            {initials || "ST"}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-sm text-[#0A2E2B]">{s.fullName}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-slate-700">
                                {s.rollNumber}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 break-all">{s.email}</div>
                          </div>
                        </div>
                        <Badge tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                          {formatLabel(s.placementStatus)}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                        <span className="font-medium text-slate-800">{s.departmentCode ?? s.departmentName ?? "—"}</span>
                        <span>
                          {s.batchLabel ?? "—"}
                          {s.batchGraduationYear ? ` (${formatBatchStanding(s.batchGraduationYear)})` : ""}
                        </span>
                        <span className="tabular-nums font-medium text-[#0A2E2B]">
                          {s.currentCgpa ?? "0.00"} CGPA &bull; {s.activeBacklogs ?? 0} backlogs
                        </span>
                        {s.primaryResumeFileId && (
                          <button
                            type="button"
                            onClick={() => handleViewResume(s.primaryResumeFileId!)}
                            className="inline-flex items-center gap-1 font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Resume PDF
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1">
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
                          className="flex-1 py-1.5 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-emerald-50/60 cursor-pointer"
                        >
                          Edit Academics
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => handleResetInitialPassword(s.id)}
                          className="flex-1 py-1.5 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                        >
                          {busy === `reset-pwd-${s.id}` ? "Generating..." : "New Password"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50/75 border-b border-slate-200 text-[11px] text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-3 py-3 font-medium">Dept &amp; Batch</th>
                      <th className="px-3 py-3 font-medium">Academics</th>
                      <th className="px-3 py-3 font-medium">Status &amp; Resume</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleStudents.map((s) => {
                      return (
                        <tr key={s.id} className="hover:bg-slate-50/75 transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <MonogramAvatar name={s.fullName} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-[#0A2E2B]">{s.fullName}</span>
                                  <span className="font-mono text-[11px] text-slate-500">
                                    {s.rollNumber}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-500 truncate max-w-[220px]">{s.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="text-xs font-medium text-slate-800">
                              {s.departmentCode ?? s.departmentName ?? "—"}
                              {s.batchLabel ? ` • ${s.batchLabel}` : ""}
                            </div>
                            {s.batchGraduationYear && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {formatBatchStanding(s.batchGraduationYear)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap tabular-nums">
                            <div className="text-xs font-semibold text-[#0A2E2B]">{s.currentCgpa ?? "0.00"} CGPA</div>
                            <div className="text-[11px] text-slate-500">{s.activeBacklogs ?? 0} backlogs</div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="flex flex-col xl:flex-row xl:items-center items-start gap-2">
                              <StatusDot tone={s.placementStatus === "unplaced" ? "neutral" : "success"}>
                                {formatLabel(s.placementStatus)}
                              </StatusDot>
                              {s.primaryResumeFileId && (
                                <button
                                  type="button"
                                  onClick={() => handleViewResume(s.primaryResumeFileId!)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#04786E] hover:text-[#0A2E2B] hover:underline cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  Resume PDF
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex flex-col xl:flex-row items-end xl:items-center justify-end gap-1.5">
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
                                className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-slate-50 cursor-pointer"
                              >
                                Edit Academics
                              </button>
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() => handleResetInitialPassword(s.id)}
                                className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                              >
                                {busy === `reset-pwd-${s.id}` ? "Generating..." : "New Password"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

    </WorkspaceLayout>
  );
}
