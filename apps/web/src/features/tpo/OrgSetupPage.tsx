import {
  Archive,
  ArrowLeft,
  Building2,
  CalendarRange,
  Check,
  FileCheck2,
  ListChecks,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { MfaSecurityCard } from "../../components/MfaSecurityCard.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  LoadingCard,
  PageHeader,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { formatBatchStanding, formatDateTime, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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

type OrgTabId = "batches" | "departments" | "retention" | "security";

export function OrgSetupPage() {
  const [activeView, setActiveView] = useState<"main" | "add-batch" | "add-department">("main");
  const [tab, setTab] = useState<OrgTabId>("batches");
  const cachedDepts = peekCachedApiResponse<{ data: Department[] }>("/api/v1/org/departments")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: Batch[] }>("/api/v1/org/batches")?.data.data;
  const cachedRetention = peekCachedApiResponse<{ data: RetentionSummary }>("/api/v1/org/retention")?.data.data;
  const cachedScans = peekCachedApiResponse<{ data: FileScanRow[] }>("/api/v1/files/scans")?.data.data;
  const cachedJobs = peekCachedApiResponse<{ data: BackgroundJobRow[] }>("/api/v1/org/jobs")?.data.data;

  const [departments, setDepartments] = useState<Department[]>(() => (Array.isArray(cachedDepts) ? cachedDepts : []));
  const [batches, setBatches] = useState<Batch[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [loading, setLoading] = useState(() => !cachedDepts && !cachedBatches);
  const [retention, setRetention] = useState<RetentionSummary | null>(() => cachedRetention ?? null);
  const [retentionYears, setRetentionYears] = useState<3 | 5>(
    () => cachedRetention?.policy.graduate_retention_years ?? 5
  );
  const [autoAnonymize, setAutoAnonymize] = useState(() => cachedRetention?.policy.auto_anonymize ?? false);
  const [retentionReason, setRetentionReason] = useState("Annual graduate data retention archival");
  const [fileScans, setFileScans] = useState<FileScanRow[]>(() => (Array.isArray(cachedScans) ? cachedScans : []));
  const [jobs, setJobs] = useState<BackgroundJobRow[]>(() => (Array.isArray(cachedJobs) ? cachedJobs : []));

  const presets = defaultGradYearRange();
  const [startYear, setStartYear] = useState(String(presets[0]!.startYear));
  const [gradYear, setGradYear] = useState(String(presets[0]!.gradYear));
  const [batchLabel, setBatchLabel] = useState(presets[0]!.label);
  const [customBatchLabel, setCustomBatchLabel] = useState(false);

  const [deptCode, setDeptCode] = useState("");
  const [deptName, setDeptName] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const loadAll = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/org/batches"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: Department[] }>("/api/v1/org/departments", undefined, { silent: hasCached }),
      apiRequestCached<{ data: Batch[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
    ])
      .then(([d, ba]) => {
        setDepartments(d.data);
        setBatches(ba.data);
      })
      .catch((err) => showError(err, "Failed to load organization setup."))
      .finally(() => setLoading(false));

    apiRequestCached<{ data: RetentionSummary }>("/api/v1/org/retention", undefined, { silent: true })
      .then((res) => {
        setRetention(res.data);
        setRetentionYears(res.data.policy.graduate_retention_years);
        setAutoAnonymize(res.data.policy.auto_anonymize);
      })
      .catch(() => undefined);

    apiRequestCached<{ data: FileScanRow[] }>("/api/v1/files/scans", undefined, { silent: true })
      .then((res) => setFileScans(res.data))
      .catch(() => undefined);

    apiRequestCached<{ data: BackgroundJobRow[] }>("/api/v1/org/jobs", undefined, { silent: true })
      .then((res) => setJobs(res.data))
      .catch(() => undefined);
  }, [showError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function openAddBatchPage() {
    const nextMissing = presets.find(
      (p) => !batches.some((b) => b.label === p.label || b.graduationYear === p.gradYear)
    );
    const chosen = nextMissing ?? presets[0]!;
    setStartYear(String(chosen.startYear));
    setGradYear(String(chosen.gradYear));
    setBatchLabel(chosen.label);
    setCustomBatchLabel(false);
    setActiveView("add-batch");
  }

  function openAddDepartmentPage() {
    setDeptCode("");
    setDeptName("");
    setActiveView("add-department");
  }

  async function createBatch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const numericGrad = Number(gradYear);
    if (!Number.isInteger(numericGrad) || numericGrad < 2020 || numericGrad > 2040) {
      showError(new Error("Invalid graduation year"), "Passing year must be between 2020 and 2040.");
      return;
    }
    const finalLabel = batchLabel.trim() || makeBatchSpanLabel(startYear, gradYear);
    setBusy("batch");
    try {
      await apiRequest("/api/v1/org/batches", {
        method: "POST",
        body: JSON.stringify({
          graduation_year: numericGrad,
          label: finalLabel,
        }),
      });
      setCustomBatchLabel(false);
      setActiveView("main");
      setTab("batches");
      showNotice(`Batch "${finalLabel}" added.`);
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
    setBusy("dept");
    try {
      await apiRequest("/api/v1/org/departments", {
        method: "POST",
        body: JSON.stringify({
          code: deptCode.trim(),
          name: deptName.trim(),
        }),
      });
      setActiveView("main");
      setTab("departments");
      setDeptCode("");
      setDeptName("");
      showNotice(`Department "${deptCode.trim().toUpperCase()}" added.`);
      loadAll();
    } catch (err) {
      showError(err, "Failed to create department.");
    } finally {
      setBusy(null);
    }
  }

  const previewStanding = formatBatchStanding(Number(gradYear));

  const tabItems: Array<{ id: OrgTabId; label: string; count?: number; icon: ReactNode }> = [
    { id: "batches", label: "Batches", count: batches.length, icon: <CalendarRange className="w-3.5 h-3.5" /> },
    { id: "departments", label: "Departments", count: departments.length, icon: <Building2 className="w-3.5 h-3.5" /> },
    { id: "retention", label: "Retention", icon: <Archive className="w-3.5 h-3.5" /> },
    { id: "security", label: "Security", icon: <ShieldCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="max-w-5xl">
        {activeView === "add-batch" ? (
          <>
            <PageHeader
              title="Add Graduation Batch"
              description="Pick a suggested cohort or enter custom start and passing years."
              actions={
                <Button variant="secondary" onClick={() => setActiveView("main")}>
                  <ArrowLeft className="w-4 h-4" />
                  Back to Organization Setup
                </Button>
              }
            />

            <FeedbackBanners error={error} notice={notice} />

            <Card className="p-5 sm:p-6 max-w-2xl">
              <form onSubmit={createBatch} className="space-y-5">
                <div>
                  <FieldLabel>Suggested Batches</FieldLabel>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {presets.map((p) => {
                      const alreadyAdded = batches.some((b) => b.label === p.label || b.graduationYear === p.gradYear);
                      const selected = !alreadyAdded && batchLabel === p.label && !customBatchLabel;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          disabled={alreadyAdded}
                          onClick={() => {
                            setStartYear(String(p.startYear));
                            setGradYear(String(p.gradYear));
                            setBatchLabel(p.label);
                            setCustomBatchLabel(false);
                          }}
                          className={`px-3.5 py-2.5 rounded-lg border text-left text-xs flex items-center justify-between gap-2 transition ${
                            alreadyAdded
                              ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed"
                              : selected
                                ? "border-[#04786E] bg-emerald-50/70 text-[#0A2E2B] ring-1 ring-[#04786E]/20 cursor-pointer"
                                : "border-slate-200 bg-white hover:border-[#04786E]/50 text-slate-700 cursor-pointer"
                          }`}
                        >
                          <span>
                            <span className="font-mono font-semibold text-sm mr-2">{p.label}</span>
                            <span>{formatBatchStanding(p.gradYear)}</span>
                          </span>
                          {alreadyAdded && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <Check className="w-3.5 h-3.5" />
                              Added
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <FieldLabel>Start Year</FieldLabel>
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
                    <FieldLabel>Passing Year</FieldLabel>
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
                    <FieldLabel>Batch Name</FieldLabel>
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
                </div>

                {previewStanding && (
                  <p className="text-xs text-slate-500">
                    Year standing: <span className="font-medium text-[#0A2E2B]">{previewStanding}</span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <Button type="submit" disabled={busy !== null}>
                    {busy === "batch" ? "Saving..." : "Save Batch"}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setActiveView("main")}>
                    Cancel
                  </Button>
                </div>
              </form>
            </Card>
          </>
        ) : activeView === "add-department" ? (
          <>
            <PageHeader
              title="Add Department"
              description="Add an academic department for students, coordinators, and drives."
              actions={
                <Button variant="secondary" onClick={() => setActiveView("main")}>
                  <ArrowLeft className="w-4 h-4" />
                  Back to Organization Setup
                </Button>
              }
            />

            <FeedbackBanners error={error} notice={notice} />

            <Card className="p-5 sm:p-6 max-w-2xl">
              <form onSubmit={createDepartment} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <FieldLabel>Short Code</FieldLabel>
                    <Input
                      required
                      value={deptCode}
                      onChange={(e) => setDeptCode(e.target.value)}
                      placeholder="e.g. MECH"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <FieldLabel>Full Department Name</FieldLabel>
                    <Input
                      required
                      value={deptName}
                      onChange={(e) => setDeptName(e.target.value)}
                      placeholder="e.g. Mechanical Engineering"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <Button type="submit" disabled={busy !== null || !deptCode.trim() || !deptName.trim()}>
                    {busy === "dept" ? "Saving..." : "Save Department"}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setActiveView("main")}>
                    Cancel
                  </Button>
                </div>
              </form>
            </Card>
          </>
        ) : (
          <>
            <PageHeader
              title="Organization Setup"
              description="Set up your college batches, departments, retention rules, and security."
              actions={
                tab === "batches" ? (
                  <Button onClick={openAddBatchPage} className="w-full sm:w-auto h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs">
                    <Plus className="w-3.5 h-3.5" />
                    Add Batch
                  </Button>
                ) : tab === "departments" ? (
                  <Button onClick={openAddDepartmentPage} className="w-full sm:w-auto h-9 sm:h-8 px-3.5 py-0 sm:py-0 text-xs">
                    <Plus className="w-3.5 h-3.5" />
                    Add Department
                  </Button>
                ) : undefined
              }
            />

            <FeedbackBanners error={error} notice={notice} />

            <div className="mb-5">
              <div
                role="tablist"
                aria-label="Organization sections"
                className="flex sm:inline-flex flex-nowrap sm:flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/80 max-w-full overflow-x-auto no-scrollbar"
              >
                {tabItems.map((item) => {
                  const active = item.id === tab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(item.id)}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                        active
                          ? "bg-white text-[#0A2E2B] shadow-xs border border-emerald-950/10"
                          : "text-slate-600 hover:text-[#0A2E2B] border border-transparent"
                      }`}
                    >
                      <span className={active ? "text-[#04786E]" : "text-slate-400"}>{item.icon}</span>
                      <span>{item.label}</span>
                      {item.count !== undefined && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[11px] leading-none tabular-nums ${
                            active ? "bg-[#0A2E2B] text-white" : "bg-white/80 text-slate-600 border border-slate-200/80"
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {loading && batches.length === 0 && departments.length === 0 ? (
              <LoadingCard label="Loading organization settings..." rows={4} />
            ) : (
              <>
                {tab === "batches" && (
                  <Card className="p-5 sm:p-6">
                    <div className="pb-4 border-b border-slate-100">
                      <h2 className="text-base font-semibold text-[#0A2E2B]">Graduation Batches</h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Students and placement drives are organized under these passing years.
                      </p>
                    </div>

                    {batches.length === 0 ? (
                      <EmptyState
                        title="No graduation batches yet"
                        description="Add your first batch (for example 23-2027) so students can be grouped by year."
                        action={
                          <Button onClick={openAddBatchPage}>
                            <Plus className="w-4 h-4" />
                            Add First Batch
                          </Button>
                        }
                      />
                    ) : (
                      <ul className="mt-2 divide-y divide-slate-100">
                        {batches.map((b) => (
                          <li
                            key={b.id}
                            className="py-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-3">
                              <span className="font-mono text-sm sm:text-base font-semibold text-[#0A2E2B]">{b.label}</span>
                              <span className="text-xs text-slate-500">
                                {b.graduationYear - 4} intake &bull; Passes out {b.graduationYear}
                              </span>
                            </div>
                            <Badge tone="info">{formatBatchStanding(b.graduationYear)}</Badge>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                )}

                {tab === "departments" && (
                  <Card className="p-5 sm:p-6">
                    <div className="pb-4 border-b border-slate-100">
                      <h2 className="text-base font-semibold text-[#0A2E2B]">Academic Departments</h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Branches available when adding students, coordinators, and job drives.
                      </p>
                    </div>

                    {departments.length === 0 ? (
                      <EmptyState
                        title="No departments added yet"
                        description="Add departments such as CSE, ECE, IT, or MECH."
                        action={
                          <Button onClick={openAddDepartmentPage}>
                            <Plus className="w-4 h-4" />
                            Add Department
                          </Button>
                        }
                      />
                    ) : (
                      <ul className="mt-2 divide-y divide-slate-100">
                        {departments.map((d) => (
                          <li
                            key={d.id}
                            className="py-3 flex items-center gap-3 min-w-0"
                          >
                            <span className="px-2.5 py-0.5 rounded bg-slate-100 font-mono text-xs font-semibold text-[#0A2E2B] shrink-0">
                              {d.code}
                            </span>
                            <span className="text-sm font-medium text-slate-800 truncate" title={d.name}>
                              {d.name}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                )}

                {tab === "retention" && (
                  <Card className="p-5 sm:p-6 space-y-5 max-w-3xl">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-[#0A2E2B]">Graduate Data Retention Policy</h2>
                        <p className="text-xs sm:text-sm text-slate-500 mt-1">
                          Choose how long graduated student contact details are kept before personal information is archived while keeping placement statistics intact.
                        </p>
                      </div>
                      {retention && (
                        <Badge tone={retention.total_eligible_students > 0 ? "warn" : "success"}>
                          {retention.total_eligible_students} eligible (&le; {retention.cutoff_graduation_year})
                        </Badge>
                      )}
                    </div>

                    <div className="pt-4 border-t border-slate-100 space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                        <div>
                          <FieldLabel htmlFor="retention-years">Retention Period</FieldLabel>
                          <select
                            id="retention-years"
                            value={retentionYears}
                            onChange={(e) => setRetentionYears(Number(e.target.value) === 3 ? 3 : 5)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                          >
                            <option value={5}>5 Years Post-Graduation (Recommended)</option>
                            <option value={3}>3 Years Post-Graduation</option>
                          </select>
                        </div>
                        <label className="flex items-center gap-2.5 text-sm text-slate-700 pb-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoAnonymize}
                            onChange={(e) => setAutoAnonymize(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          Automatically archive eligible graduated batches
                        </label>
                      </div>
                      <div>
                        <Button
                          type="button"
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

                    <div className="pt-4 border-t border-slate-100 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Manual Cohort Archival</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Run an audited archive immediately for graduated batches older than the configured retention period.
                        </p>
                      </div>
                      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                        <div className="flex-1">
                          <FieldLabel htmlFor="retention-reason">Audit Reason</FieldLabel>
                          <Input
                            id="retention-reason"
                            value={retentionReason}
                            onChange={(e) => setRetentionReason(e.target.value)}
                            placeholder="Reason for archiving graduated batches"
                          />
                        </div>
                        <Button
                          type="button"
                          variant="danger"
                          disabled={
                            busy !== null || !retention || retention.total_eligible_students === 0 || retentionReason.trim().length < 5
                          }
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
                          {busy === "retention-exec" ? "Archiving..." : "Run Archival"}
                        </Button>
                      </div>
                      {retention?.policy.last_executed_at && (
                        <p className="text-xs text-slate-500">
                          Last run: {formatDateTime(retention.policy.last_executed_at)} &bull; Archived records preserved:{" "}
                          {retention.already_archived_students}
                        </p>
                      )}
                    </div>
                  </Card>
                )}

                {tab === "security" && (
                  <div className="space-y-6">
                    <MfaSecurityCard />

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      <Card className="p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <FileCheck2 className="w-4 h-4 text-[#04786E]" />
                            <h2 className="text-base font-semibold text-[#0A2E2B]">Uploaded File Security Scans</h2>
                          </div>
                          <Badge tone="neutral">{fileScans.length} recent</Badge>
                        </div>
                        {fileScans.length === 0 ? (
                          <p className="text-xs text-slate-500">No uploaded resumes or photos scanned yet.</p>
                        ) : (
                          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                            {fileScans.slice(0, 10).map((f) => (
                              <div key={f.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 truncate">{f.original_filename}</div>
                                  <div className="text-slate-500 truncate">
                                    {f.owner_name} &bull; {f.scan_summary ?? formatLabel(f.category)}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <Badge
                                    tone={f.scan_status === "clean" ? "success" : f.scan_status === "flagged" ? "danger" : "warn"}
                                  >
                                    {formatLabel(f.scan_status)}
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
                                    className="inline-flex items-center gap-1 text-[#04786E] hover:text-[#0A2E2B] font-medium hover:underline cursor-pointer"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    Scan
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>

                      <Card className="p-5 sm:p-6 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <ListChecks className="w-4 h-4 text-[#04786E]" />
                            <h2 className="text-base font-semibold text-[#0A2E2B]">Background Tasks</h2>
                          </div>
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
                                showNotice(
                                  `Processed ${res.data.processed} task(s): ${res.data.completed} completed, ${res.data.failed} failed.`
                                );
                                loadAll();
                              } catch (err) {
                                showError(err, "Failed to run background tasks.");
                              } finally {
                                setBusy(null);
                              }
                            }}
                            className="px-3 py-1.5 sm:py-1.5 text-xs whitespace-nowrap"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {busy === "run-jobs" ? "Running..." : "Process Queue"}
                          </Button>
                        </div>
                        {jobs.length === 0 ? (
                          <p className="text-xs text-slate-500">No background tasks queued yet.</p>
                        ) : (
                          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                            {jobs.slice(0, 10).map((j) => (
                              <div key={j.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900">{formatLabel(j.job_type)}</div>
                                  <div className="text-slate-500 truncate">
                                    Attempt {j.attempts}/{j.max_attempts}
                                    {j.last_error ? ` • ${j.last_error}` : ""}
                                  </div>
                                </div>
                                <Badge
                                  tone={
                                    j.status === "completed"
                                      ? "success"
                                      : j.status === "dead_letter" || j.status === "failed"
                                        ? "danger"
                                        : "info"
                                  }
                                >
                                  {formatLabel(j.status)}
                                </Badge>
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </WorkspaceLayout>
  );
}
