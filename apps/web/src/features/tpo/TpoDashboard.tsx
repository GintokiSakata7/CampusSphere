import {
  Award,
  Building2,
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  FileText,
  GraduationCap,
  Plus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Alert,
  Badge,
  DashboardSkeleton,
  EmptyState,
  MetricStrip,
  PageHeader,
} from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequestCached, downloadAuthenticatedBinary, peekCachedApiResponse } from "../../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

interface TpoDashboardData {
  tenant: { name: string; onboardingStage: string; status: string } | null;
  metrics: {
    students: number;
    academic_years: number;
    departments: number;
    batches: number;
    staff_members: number;
    pending_invitations: number;
    companies: number;
    drives: number;
    open_drives?: number;
    applications_total?: number;
    offers_released?: number;
    offers_accepted?: number;
    placed_students?: number;
  };
  recent_audit: Array<{
    id: string;
    action: string;
    actorRole: string;
    resourceType: string;
    createdAt: string;
  }>;
}

function formatAuditRole(role: string): string {
  if (role.toLowerCase() === "tpo") return "TPO";
  return formatLabel(role);
}

function formatAuditSummary(action: string): string {
  const parts = action.split(".").map(formatLabel);
  const joined = parts.join(" ");
  const overrides: Record<string, string> = {
    "auth.login": "Signed in to portal",
    "google.connected": "Google Workspace connected",
    "google.disconnected": "Google Workspace disconnected",
    "file.scan_completed": "Document security scan passed",
    "student.self_profile_updated": "Student updated profile",
    "student.academics_updated": "Student academics updated",
    "drive.registration_closed": "Drive registration closed",
    "drive.published": "Placement drive published",
  };
  return overrides[action.toLowerCase()] ?? joined;
}

export function TpoDashboard() {
  const cachedDash = peekCachedApiResponse<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo");
  const [data, setData] = useState<TpoDashboardData | null>(() => cachedDash?.data.data ?? null);
  const [loading, setLoading] = useState(() => !cachedDash);
  const [error, setError] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);

  useEffect(() => {
    const cached = peekCachedApiResponse<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo");
    if (cached && !cached.isStale) {
      setData(cached.data.data);
      setLoading(false);
      return;
    }
    setLoading(!cached);
    apiRequestCached<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo", undefined, {
      silent: Boolean(cached),
    })
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load dashboard."))
      .finally(() => setLoading(false));
  }, []);

  const m = data?.metrics;
  const orgReady = (m?.departments ?? 0) > 0 && (m?.batches ?? 0) > 0;
  const readinessSteps = [
    {
      step: 1,
      label: "Graduating Batches & Departments",
      to: "/tpo/organization",
      done: orgReady,
      badgeText: orgReady ? "Done" : "Pending",
      badgeTone: orgReady ? ("success" as const) : ("warn" as const),
    },
    {
      step: 2,
      label: "Coordinators & Additional TPOs",
      to: "/tpo/staff",
      done: (m?.staff_members ?? 0) > 0,
      badgeText: `${m?.staff_members ?? 0} active${(m?.pending_invitations ?? 0) > 0 ? ` • ${m?.pending_invitations} pending` : ""}`,
      badgeTone: "neutral" as const,
    },
    {
      step: 3,
      label: "Student Directory",
      to: "/tpo/students",
      done: (m?.students ?? 0) > 0,
      badgeText: `${m?.students ?? 0} students`,
      badgeTone: "neutral" as const,
    },
    {
      step: 4,
      label: "Partner Companies & Recruiters",
      to: "/tpo/companies",
      done: (m?.companies ?? 0) > 0,
      badgeText: `${m?.companies ?? 0} companies`,
      badgeTone: "neutral" as const,
    },
    {
      step: 5,
      label: "Placement Drives & Official Offers",
      to: "/tpo/drives",
      done: (m?.drives ?? 0) > 0,
      badgeText: `${m?.drives ?? 0} drives`,
      badgeTone: "neutral" as const,
    },
  ];
  const readyCount = readinessSteps.filter((s) => s.done).length;

  async function handleExportPdf() {
    if (exportingPdf) return;
    setError(null);
    setExportingPdf(true);
    try {
      await downloadAuthenticatedBinary("/api/v1/dashboards/tpo/report.pdf", "campussphere-placement-summary.pdf");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download placement PDF report.");
    } finally {
      setExportingPdf(false);
    }
  }

  function handleExportSummary() {
    if (!data) return;
    downloadCsv(
      "campussphere-placement-summary.csv",
      ["Metric", "Value"],
      [
        ["Institution", data.tenant?.name ?? ""],
        ["Registered Students", m?.students ?? 0],
        ["Placed Students", m?.placed_students ?? 0],
        ["Departments", m?.departments ?? 0],
        ["Graduation Batches", m?.batches ?? 0],
        ["Partner Companies", m?.companies ?? 0],
        ["Total Drives", m?.drives ?? 0],
        ["Open Drives", m?.open_drives ?? 0],
        ["Applications Submitted", m?.applications_total ?? 0],
        ["Official Offers Released", m?.offers_released ?? 0],
        ["Official Offers Accepted", m?.offers_accepted ?? 0],
      ]
    );
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="w-full">
        <PageHeader
          title="Placement Cell Overview"
          description="Monitor students, drives, offers, and recent cell activity."
          actions={
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
              <Link
                to="/tpo/drives?tab=create"
                className="inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3.5 rounded-md text-xs font-medium bg-[#0A2E2B] hover:bg-[#0F423E] text-white transition whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Drive
              </Link>
              {data && (
                <div className="grid grid-cols-2 sm:inline-flex items-center rounded-md border border-slate-200/90 bg-white divide-x divide-slate-200/80 overflow-hidden">
                  <button
                    type="button"
                    disabled={exportingPdf}
                    onClick={handleExportPdf}
                    className="inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0A2E2B] disabled:opacity-50 cursor-pointer whitespace-nowrap transition"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="truncate">{exportingPdf ? "Generating PDF..." : "Download Summary PDF"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSummary}
                    className="inline-flex items-center justify-center gap-1.5 h-9 sm:h-8 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0A2E2B] cursor-pointer whitespace-nowrap transition"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>Export CSV</span>
                  </button>
                </div>
              )}
            </div>
          }
        />

        {error && (
          <div className="mb-5">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}

        {loading && !data ? (
          <DashboardSkeleton label="Loading placement cell overview..." />
        ) : (
          <div className="space-y-5">
            {/* Unified KPI summary bar — single hairline strip instead of floating boxes */}
            <MetricStrip>
              <Link
                to="/tpo/students"
                className="px-4 py-4 sm:px-5 sm:py-4.5 hover:bg-slate-50/80 transition group min-w-0 block"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Students
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-emerald-50/90 text-[#04786E] flex items-center justify-center shrink-0">
                    <GraduationCap className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-2xl sm:text-[28px] font-semibold text-[#0A2E2B] mt-1.5 leading-none tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.students ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-2">
                  {m?.placed_students ?? 0} placed
                  {(m?.students ?? 0) > 0
                    ? ` · ${Math.round(((m?.placed_students ?? 0) / (m?.students ?? 1)) * 100)}% rate`
                    : ""}
                </div>
              </Link>

              <Link
                to="/tpo/organization"
                className="px-4 py-4 sm:px-5 sm:py-4.5 hover:bg-slate-50/80 transition group min-w-0 block"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Departments
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-emerald-50/90 text-[#04786E] flex items-center justify-center shrink-0">
                    <Building2 className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-2xl sm:text-[28px] font-semibold text-[#0A2E2B] mt-1.5 leading-none tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.departments ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-2">{m?.batches ?? 0} graduation batches</div>
              </Link>

              <Link
                to="/tpo/drives"
                className="px-4 py-4 sm:px-5 sm:py-4.5 hover:bg-slate-50/80 transition group min-w-0 block"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Drives
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-emerald-50/90 text-[#04786E] flex items-center justify-center shrink-0">
                    <CalendarCheck className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-2xl sm:text-[28px] font-semibold text-[#0A2E2B] mt-1.5 leading-none tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.drives ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-2">
                  {m?.open_drives ?? 0} open &bull; {m?.companies ?? 0} companies
                </div>
              </Link>

              <Link
                to="/tpo/drives"
                className="px-4 py-4 sm:px-5 sm:py-4.5 hover:bg-slate-50/80 transition group min-w-0 block"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Official Offers
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-emerald-50/90 text-[#04786E] flex items-center justify-center shrink-0">
                    <Award className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-2xl sm:text-[28px] font-semibold text-[#0A2E2B] mt-1.5 leading-none tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.offers_released ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-2">
                  {m?.offers_accepted ?? 0} accepted &bull; {m?.applications_total ?? 0} applications
                </div>
              </Link>
            </MetricStrip>

            {/* Clean two-pane split surface with flush divided rows instead of nested boxes */}
            <div className="bg-white border border-slate-200/85 rounded-xl grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 overflow-hidden">
              <section className="lg:col-span-6 flex flex-col">
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0A2E2B]">Placement Setup Checklist</h2>
                  <Badge tone={readyCount === readinessSteps.length ? "success" : "info"}>
                    {readyCount}/{readinessSteps.length} Ready
                  </Badge>
                </div>
                <div className="divide-y divide-slate-100 flex-1">
                  {readinessSteps.map((item) => (
                    <Link
                      key={item.step}
                      to={item.to}
                      className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-50/80 transition group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                            item.done
                              ? "bg-emerald-100 text-[#04786E]"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {item.done ? <Check className="w-3 h-3" /> : item.step}
                        </span>
                        <span className="text-sm font-medium text-slate-800 group-hover:text-[#0A2E2B] truncate">
                          {item.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-xs font-medium tabular-nums ${
                            item.badgeTone === "success"
                              ? "text-emerald-700"
                              : item.badgeTone === "warn"
                                ? "text-amber-700"
                                : "text-slate-500"
                          }`}
                        >
                          {item.badgeText}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#04786E] transition" />
                      </div>
                    </Link>
                  ))}
                </div>
              </section>

              <section className="lg:col-span-6 flex flex-col">
                <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0A2E2B]">Recent Activity</h2>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {(data?.recent_audit ?? []).length} updates
                  </span>
                </div>
                {(data?.recent_audit ?? []).length === 0 ? (
                  <EmptyState
                    title="No activity recorded yet"
                    description="Sensitive changes across students, drives, and offers are logged here."
                  />
                ) : (
                  <div className="flex-1 flex flex-col justify-between">
                    <ul className="divide-y divide-slate-100 text-xs">
                      {(showAllActivity ? data!.recent_audit : data!.recent_audit.slice(0, 5)).map((a) => (
                        <li
                          key={a.id}
                          className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                        >
                          <div className="min-w-0 flex items-center gap-2.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#04786E] shrink-0" aria-hidden="true" />
                            <span className="font-medium text-slate-800 truncate">
                              {formatAuditSummary(a.action)}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-500 shrink-0">
                              {formatAuditRole(a.actorRole)}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 pl-3.5 sm:pl-0 tabular-nums">
                            {formatDateTime(a.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {data!.recent_audit.length > 5 && (
                      <div className="px-5 py-2.5 border-t border-slate-100 flex justify-center">
                        <button
                          type="button"
                          onClick={() => setShowAllActivity((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] hover:bg-emerald-50/60 transition cursor-pointer"
                        >
                          {showAllActivity ? (
                            <>
                              <span>Show less</span>
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              <span>See more ({data!.recent_audit.length - 5} more)</span>
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </WorkspaceLayout>
  );
}
