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
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  PageHeader,
} from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, downloadAuthenticatedBinary } from "../../lib/api.js";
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

export function TpoDashboard() {
  const [data, setData] = useState<TpoDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo")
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
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Link
                to="/tpo/drives?tab=create"
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3.5 rounded-md text-xs font-medium bg-[#0A2E2B] hover:bg-[#0F423E] text-white transition whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Drive
              </Link>
              {data && (
                <>
                  <Button
                    variant="secondary"
                    className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                    disabled={exportingPdf}
                    onClick={handleExportPdf}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {exportingPdf ? "Generating PDF..." : "Download Summary PDF"}
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                    onClick={handleExportSummary}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </Button>
                </>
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
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <Link
                to="/tpo/students"
                className="block rounded-xl bg-white border border-emerald-950/10 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(10,46,43,0.04)] hover:border-[#04786E]/40 transition group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Students
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-teal-50 text-[#04786E] flex items-center justify-center shrink-0">
                    <GraduationCap className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1.5 tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.students ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{m?.placed_students ?? 0} placed</div>
              </Link>

              <Link
                to="/tpo/organization"
                className="block rounded-xl bg-white border border-emerald-950/10 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(10,46,43,0.04)] hover:border-[#04786E]/40 transition group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Departments
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-teal-50 text-[#04786E] flex items-center justify-center shrink-0">
                    <Building2 className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1.5 tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.departments ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{m?.batches ?? 0} batches</div>
              </Link>

              <Link
                to="/tpo/drives"
                className="block rounded-xl bg-white border border-emerald-950/10 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(10,46,43,0.04)] hover:border-[#04786E]/40 transition group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Drives
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-teal-50 text-[#04786E] flex items-center justify-center shrink-0">
                    <CalendarCheck className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1.5 tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.drives ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {m?.open_drives ?? 0} open &bull; {m?.companies ?? 0} companies
                </div>
              </Link>

              <Link
                to="/tpo/drives"
                className="block rounded-xl bg-white border border-emerald-950/10 p-3.5 sm:p-4 shadow-[0_1px_2px_rgba(10,46,43,0.04)] hover:border-[#04786E]/40 transition group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Official Offers
                  </span>
                  <span className="w-7 h-7 rounded-lg bg-emerald-50 text-[#04786E] flex items-center justify-center shrink-0">
                    <Award className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1.5 tabular-nums group-hover:text-[#04786E] transition-colors">
                  {m?.offers_released ?? 0}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {m?.offers_accepted ?? 0} accepted &bull; {m?.applications_total ?? 0} applications
                </div>
              </Link>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <Card className="lg:col-span-6 p-4 flex flex-col">
                <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-[#0A2E2B]">Placement Setup Checklist</h2>
                  <Badge tone={readyCount === readinessSteps.length ? "success" : "info"}>
                    {readyCount}/{readinessSteps.length} Ready
                  </Badge>
                </div>
                <div className="flex-1 flex flex-col justify-between gap-1.5">
                  {readinessSteps.map((item) => (
                    <Link
                      key={item.step}
                      to={item.to}
                      className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg bg-[#F6FAF8]/70 hover:bg-emerald-50/70 border border-emerald-950/10 transition group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                            item.done
                              ? "bg-emerald-100 text-[#04786E]"
                              : "bg-slate-200/80 text-slate-600"
                          }`}
                        >
                          {item.done ? <Check className="w-3 h-3" /> : item.step}
                        </span>
                        <span className="text-xs sm:text-sm font-medium text-slate-800 group-hover:text-[#0A2E2B] truncate">
                          {item.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge tone={item.badgeTone}>{item.badgeText}</Badge>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#04786E] transition" />
                      </div>
                    </Link>
                  ))}
                </div>
              </Card>

              <Card className="lg:col-span-6 p-4 flex flex-col">
                <div className="flex items-center justify-between gap-2 pb-2.5 mb-1.5 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-[#0A2E2B]">Recent Activity</h2>
                  <span className="text-[11px] text-slate-400 tabular-nums">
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
                          className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#04786E] shrink-0" aria-hidden="true" />
                            <span className="font-medium text-slate-900 truncate">
                              {a.action.split(".").map(formatLabel).join(" · ")}
                            </span>
                            <span className="text-slate-400 shrink-0">({formatAuditRole(a.actorRole)})</span>
                          </div>
                          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 pl-3.5 sm:pl-0 tabular-nums">
                            {formatDateTime(a.createdAt)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {data!.recent_audit.length > 5 && (
                      <div className="pt-2 mt-1.5 border-t border-slate-100 flex justify-center">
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
              </Card>
            </div>
          </div>
        )}
      </div>
    </WorkspaceLayout>
  );
}
