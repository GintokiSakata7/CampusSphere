import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MfaSecurityCard } from "../../components/MfaSecurityCard.js";
import {
  Badge,
  Button,
  Card,
  FeedbackBanners,
  FieldLabel,
  Input,
  LoadingCard,
  PageHeader,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatBatchStanding, formatDateTime } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface Department {
  id: string;
  code: string;
  name: string;
}

interface Batch {
  id: string;
  graduationYear: number;
  label: string;
}

interface RetentionSummary {
  policy: {
    graduate_retention_years: 3 | 5;
    auto_anonymize: boolean;
    last_executed_at: string | null;
  };
  cutoff_graduation_year: number;
  eligible_batches: Array<{ batch_id: string; label: string; graduation_year: number; student_count: number }>;
  total_eligible_students: number;
  already_archived_students: number;
}

interface FileScanRow {
  id: string;
  original_filename: string;
  category: string;
  scan_status: string;
  scan_provider: string | null;
  scan_summary: string | null;
  owner_name: string;
  created_at: string;
}

interface BackgroundJobRow {
  id: string;
  job_type: string;
  status: string;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  created_at: string;
}

function defaultGradYearRange() {
  const now = new Date();
  const baseGrad = now.getMonth() + 1 >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  return [
    { startYear: baseGrad - 4, gradYear: baseGrad, label: `${String(baseGrad - 4).slice(-2)}-${baseGrad}` },
    { startYear: baseGrad - 3, gradYear: baseGrad + 1, label: `${String(baseGrad - 3).slice(-2)}-${baseGrad + 1}` },
    { startYear: baseGrad - 2, gradYear: baseGrad + 2, label: `${String(baseGrad - 2).slice(-2)}-${baseGrad + 2}` },
    { startYear: baseGrad - 1, gradYear: baseGrad + 3, label: `${String(baseGrad - 1).slice(-2)}-${baseGrad + 3}` },
  ];
}

function makeBatchSpanLabel(startStr: string, gradStr: string): string {
  const s = startStr.trim();
  const g = gradStr.trim();
  if (s.length >= 2 && g.length === 4) {
    return `${s.slice(-2)}-${g}`;
  }
  return g ? `Batch of ${g}` : "";
}

export function OrgSetupPage() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [retention, setRetention] = useState<RetentionSummary | null>(null);
  const [retentionYears, setRetentionYears] = useState<3 | 5>(5);
  const [autoAnonymize, setAutoAnonymize] = useState(false);
  const [retentionReason, setRetentionReason] = useState("Annual graduate PII retention archival");
  const [fileScans, setFileScans] = useState<FileScanRow[]>([]);
  const [jobs, setJobs] = useState<BackgroundJobRow[]>([]);

  const presets = defaultGradYearRange();
  const [startYear, setStartYear] = useState(String(presets[0]!.startYear));
  const [gradYear, setGradYear] = useState(String(presets[0]!.gradYear));
  const [batchLabel, setBatchLabel] = useState(presets[0]!.label);
  const [customBatchLabel, setCustomBatchLabel] = useState(false);

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const loadAll = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{ data: Department[] }>("/api/v1/org/departments"),
      apiRequest<{ data: Batch[] }>("/api/v1/org/batches"),
    ])
      .then(([d, ba]) => {
        setDepartments(d.data);
        setBatches(ba.data);
      })
      .catch((err) => showError(err, "Failed to load organization setup."))
      .finally(() => setLoading(false));

    apiRequest<{ data: RetentionSummary }>("/api/v1/org/retention")
      .then((res) => {
        setRetention(res.data);
        setRetentionYears(res.data.policy.graduate_retention_years);
        setAutoAnonymize(res.data.policy.auto_anonymize);
      })
      .catch(() => undefined);

    apiRequest<{ data: FileScanRow[] }>("/api/v1/files/scans")
      .then((res) => setFileScans(res.data))
      .catch(() => undefined);

    apiRequest<{ data: BackgroundJobRow[] }>("/api/v1/org/jobs")
      .then((res) => setJobs(res.data))
      .catch(() => undefined);
  }, [showError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function createBatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const numericGrad = Number(gradYear);
    if (!Number.isInteger(numericGrad) || numericGrad < 2020 || numericGrad > 2040) {
      showError(new Error("Invalid graduation year"), "Graduation year must be between 2020 and 2040.");
      return;
    }
    setBusy("batch");
    try {
      await apiRequest("/api/v1/org/batches", {
        method: "POST",
        body: JSON.stringify({
          graduation_year: numericGrad,
          label: batchLabel.trim() || makeBatchSpanLabel(startYear, gradYear),
        }),
      });
      setCustomBatchLabel(false);
      showNotice(`Batch "${batchLabel.trim() || makeBatchSpanLabel(startYear, gradYear)}" added.`);
      loadAll();
    } catch (err) {
      showError(err, "Failed to create graduation batch.");
    } finally {
      setBusy(null);
    }
  }

  async function createDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy("dept");
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/org/departments", {
        method: "POST",
        body: JSON.stringify({
          code: String(fd.get("code")),
          name: String(fd.get("name")),
        }),
      });
      form.reset();
      showNotice("Department added.");
      loadAll();
    } catch (err) {
      showError(err, "Failed to create department.");
    } finally {
      setBusy(null);
    }
  }

  const previewStanding = formatBatchStanding(Number(gradYear));

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Organization Setup"
        description="Set up your graduating batch cohorts (e.g. 23-2027 to distinguish 1st, 2nd, 3rd, and final-year students) and departments."
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && batches.length === 0 && departments.length === 0 ? (
        <LoadingCard label="Loading batches, departments, and retention settings..." rows={4} />
      ) : (
      <div className="space-y-6 max-w-4xl">
        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">1. Grad Year / Batch Cohorts</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Add student batch cohorts (like <span className="font-mono text-slate-700">23-2027</span>,{" "}
                <span className="font-mono text-slate-700">24-2028</span>,{" "}
                <span className="font-mono text-slate-700">25-2029</span>) to separate 1st, 2nd, 3rd, and final-year students.
              </p>
            </div>
            <Badge tone={batches.length > 0 ? "success" : "neutral"}>{batches.length} added</Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <span className="text-xs font-medium text-slate-500">Quick fill:</span>
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setStartYear(String(p.startYear));
                  setGradYear(String(p.gradYear));
                  setBatchLabel(p.label);
                  setCustomBatchLabel(false);
                }}
                className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
              >
                {p.label} ({formatBatchStanding(p.gradYear)})
              </button>
            ))}
          </div>

          <form onSubmit={createBatch} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <FieldLabel>Intake / Start Year</FieldLabel>
              <Input
                type="number"
                min="2015"
                max="2040"
                required
                value={startYear}
                onChange={(e) => {
                  const v = e.target.value;
                  setStartYear(v);
                  if (!customBatchLabel && v.length === 4 && gradYear.length === 4) {
                    setBatchLabel(makeBatchSpanLabel(v, gradYear));
                  }
                }}
              />
            </div>
            <div>
              <FieldLabel>Grad / Passing Year</FieldLabel>
              <Input
                type="number"
                min="2020"
                max="2040"
                required
                value={gradYear}
                onChange={(e) => {
                  const v = e.target.value;
                  setGradYear(v);
                  if (!customBatchLabel && v.length === 4) {
                    const computedStart = String(Number(v) - 4);
                    setStartYear(computedStart);
                    setBatchLabel(makeBatchSpanLabel(computedStart, v));
                  }
                }}
              />
            </div>
            <div>
              <FieldLabel>Batch Label</FieldLabel>
              <Input
                required
                value={batchLabel}
                onChange={(e) => {
                  setBatchLabel(e.target.value);
                  setCustomBatchLabel(true);
                }}
                placeholder="e.g. 23-2027"
              />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "batch" ? "Saving..." : "Add Batch"}
              </Button>
            </div>
          </form>

          {previewStanding && (
            <p className="text-xs text-slate-500 mt-2">
              Current year standing for <span className="font-mono font-medium text-slate-700">{batchLabel || gradYear}</span>:{" "}
              <span className="font-medium text-slate-800">{previewStanding}</span>
            </p>
          )}

          {batches.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
              {batches.map((b) => (
                <div
                  key={b.id}
                  className="px-3 py-1.5 rounded-md bg-slate-50 border border-slate-200 text-sm text-slate-800 flex items-center gap-2"
                >
                  <span className="font-mono font-semibold text-slate-900">{b.label}</span>
                  <Badge tone="info">{formatBatchStanding(b.graduationYear)}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">2. Departments</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Add each engineering department (for example: CSE, ECE, IT, MECH).
              </p>
            </div>
            <Badge tone={departments.length > 0 ? "success" : "neutral"}>{departments.length} added</Badge>
          </div>

          <form onSubmit={createDepartment} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <FieldLabel>Short Code</FieldLabel>
              <Input name="code" required placeholder="e.g. CSE" />
            </div>
            <div className="sm:col-span-2">
              <FieldLabel>Full Department Name</FieldLabel>
              <Input name="name" required placeholder="e.g. Computer Science & Engineering" />
            </div>
            <div>
              <Button type="submit" disabled={busy !== null} className="w-full">
                {busy === "dept" ? "Saving..." : "Add Department"}
              </Button>
            </div>
          </form>

          {departments.length > 0 && (
            <div className="mt-4 pt-4 border-t border-slate-100 divide-y divide-slate-100">
              {departments.map((d) => (
                <div key={d.id} className="py-2 flex items-center gap-3 text-sm">
                  <span className="font-mono font-semibold text-slate-900 min-w-16">{d.code}</span>
                  <span className="text-slate-700">{d.name}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">3. Graduate Data Retention Policy (PD-05)</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Configure 3-year or 5-year post-graduation PII archival while preserving anonymized institutional placement records.
              </p>
            </div>
            {retention && (
              <Badge tone={retention.total_eligible_students > 0 ? "warn" : "success"}>
                {retention.total_eligible_students} eligible for archival (&le; {retention.cutoff_graduation_year})
              </Badge>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div>
              <FieldLabel htmlFor="retention-years">Retention Window</FieldLabel>
              <select
                id="retention-years"
                value={retentionYears}
                onChange={(e) => setRetentionYears(Number(e.target.value) === 3 ? 3 : 5)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value={5}>5 Years Post-Graduation (Recommended)</option>
                <option value={3}>3 Years Post-Graduation</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAnonymize}
                onChange={(e) => setAutoAnonymize(e.target.checked)}
                className="rounded border-slate-300"
              />
              Auto-anonymize eligible cohorts on daily cron
            </label>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy("retention-save");
                  try {
                    const res = await apiRequest<{ data: RetentionSummary }>("/api/v1/org/retention", {
                      method: "PUT",
                      body: JSON.stringify({
                        graduate_retention_years: retentionYears,
                        auto_anonymize: autoAnonymize,
                      }),
                    });
                    setRetention(res.data);
                    showNotice("Retention policy updated.");
                  } catch (err) {
                    showError(err, "Failed to update retention policy.");
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {busy === "retention-save" ? "Saving..." : "Save Policy"}
              </Button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <FieldLabel htmlFor="retention-reason">Audit Reason for Manual Archival</FieldLabel>
              <Input
                id="retention-reason"
                value={retentionReason}
                onChange={(e) => setRetentionReason(e.target.value)}
                placeholder="Reason for anonymizing graduated cohorts"
              />
            </div>
            <Button
              type="button"
              variant="danger"
              disabled={busy !== null || !retention || retention.total_eligible_students === 0 || retentionReason.trim().length < 5}
              onClick={async () => {
                setBusy("retention-exec");
                try {
                  const res = await apiRequest<{ data: { anonymized_count: number; purged_files_count: number } }>(
                    "/api/v1/org/retention/execute",
                    {
                      method: "POST",
                      body: JSON.stringify({ reason: retentionReason.trim(), dry_run: false }),
                    }
                  );
                  showNotice(
                    `Archived ${res.data.anonymized_count} graduate profile(s) and purged ${res.data.purged_files_count} file record(s).`
                  );
                  loadAll();
                } catch (err) {
                  showError(err, "Failed to execute retention archival.");
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "retention-exec" ? "Archiving..." : "Run Audited Archival"}
            </Button>
          </div>
          {retention?.policy.last_executed_at && (
            <p className="text-xs text-slate-500">
              Last executed: {formatDateTime(retention.policy.last_executed_at)} • Archived records preserved:{" "}
              {retention.already_archived_students}
            </p>
          )}
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Uploaded File Malware Scans</h2>
              <Badge tone="neutral">{fileScans.length} recent</Badge>
            </div>
            {fileScans.length === 0 ? (
              <p className="text-xs text-slate-500">No uploaded resumes or photos scanned yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {fileScans.slice(0, 10).map((f) => (
                  <div key={f.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{f.original_filename}</div>
                      <div className="text-slate-500 truncate">
                        {f.owner_name} • {f.scan_summary ?? f.category}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge tone={f.scan_status === "clean" ? "success" : f.scan_status === "flagged" ? "danger" : "warn"}>
                        {f.scan_status}
                      </Badge>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy(`scan-${f.id}`);
                          try {
                            await apiRequest(`/api/v1/files/${f.id}/scan`, { method: "POST" });
                            showNotice(`Security scan refreshed for ${f.original_filename}.`);
                            loadAll();
                          } catch (err) {
                            showError(err, "Failed to scan file.");
                          } finally {
                            setBusy(null);
                          }
                        }}
                        className="text-blue-900 hover:underline cursor-pointer"
                      >
                        Scan
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-6 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Async Background Jobs</h2>
              <Button
                type="button"
                variant="secondary"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy("run-jobs");
                  try {
                    const res = await apiRequest<{ data: { processed: number; completed: number; failed: number } }>(
                      "/api/v1/org/jobs/run",
                      { method: "POST" }
                    );
                    showNotice(`Processed ${res.data.processed} job(s): ${res.data.completed} completed, ${res.data.failed} failed.`);
                    loadAll();
                  } catch (err) {
                    showError(err, "Failed to run background jobs.");
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {busy === "run-jobs" ? "Running..." : "Process Queue"}
              </Button>
            </div>
            {jobs.length === 0 ? (
              <p className="text-xs text-slate-500">No background jobs recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {jobs.slice(0, 10).map((j) => (
                  <div key={j.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono text-slate-900">{j.job_type}</div>
                      <div className="text-slate-500 truncate">
                        Attempt {j.attempts}/{j.max_attempts}
                        {j.last_error ? ` • ${j.last_error}` : ""}
                      </div>
                    </div>
                    <Badge tone={j.status === "completed" ? "success" : j.status === "dead_letter" || j.status === "failed" ? "danger" : "info"}>
                      {j.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <MfaSecurityCard />
      </div>
      )}
    </WorkspaceLayout>
  );
}
