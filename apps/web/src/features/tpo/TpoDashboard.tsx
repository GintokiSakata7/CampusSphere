import { BellRing, Briefcase, Building2, CalendarCheck, FileSpreadsheet, GraduationCap, LayoutDashboard, Users } from "lucide-react";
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
  StatCard,
} from "../../components/ui/primitives.js";
import { WorkspaceLayout, type NavItem } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, downloadAuthenticatedBinary } from "../../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel } from "../../lib/format.js";

export const TPO_NAV: NavItem[] = [
  { label: "Overview", to: "/tpo", icon: <LayoutDashboard className="w-4 h-4" />, section: "Daily Work" },
  { label: "Drives & Offers", to: "/tpo/drives", icon: <CalendarCheck className="w-4 h-4" />, section: "Daily Work" },
  { label: "Students", to: "/tpo/students", icon: <GraduationCap className="w-4 h-4" />, section: "Daily Work" },
  { label: "Companies & Recruiters", to: "/tpo/companies", icon: <Briefcase className="w-4 h-4" />, section: "Partners & Notices" },
  { label: "Mock Tests & Notices", to: "/tpo/engagement", icon: <BellRing className="w-4 h-4" />, section: "Partners & Notices" },
  { label: "Organization Setup", to: "/tpo/organization", icon: <Building2 className="w-4 h-4" />, section: "Setup" },
  { label: "Staff & Coordinators", to: "/tpo/staff", icon: <Users className="w-4 h-4" />, section: "Setup" },
  { label: "Google Workspace", to: "/tpo/integrations", icon: <FileSpreadsheet className="w-4 h-4" />, section: "Setup" },
];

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

export function TpoDashboard() {
  const [data, setData] = useState<TpoDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    setLoading(true);
    apiRequest<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load dashboard."))
      .finally(() => setLoading(false));
  }, []);

  const m = data?.metrics;
  const orgReady = (m?.departments ?? 0) > 0 && (m?.batches ?? 0) > 0;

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
      <PageHeader
        title="Placement Cell Overview"
        description="Track students, drives, and offers at a glance, or jump straight into your next task."
        actions={
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 w-full sm:w-auto">
            <Link
              to="/tpo/drives?tab=create"
              className="inline-flex items-center justify-center px-3 py-2 rounded-lg sm:rounded-md text-xs sm:text-sm font-medium bg-[#0A2E2B] hover:bg-[#0F423E] text-white transition whitespace-nowrap"
            >
              + New Drive
            </Link>
            <Link
              to="/tpo/students"
              className="inline-flex items-center justify-center px-3 py-2 rounded-lg sm:rounded-md text-xs sm:text-sm font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition whitespace-nowrap"
            >
              Manage Students
            </Link>
            {data && (
              <>
                <Button variant="secondary" className="px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-center leading-tight sm:whitespace-nowrap" disabled={exportingPdf} onClick={handleExportPdf}>
                  {exportingPdf ? "Generating PDF..." : "Download Summary PDF"}
                </Button>
                <Button variant="secondary" className="px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-center leading-tight sm:whitespace-nowrap" onClick={handleExportSummary}>
                  Export Summary CSV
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
        <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-5 sm:mb-6">
        <StatCard
          label="Registered Students"
          value={m?.students ?? 0}
          hint={`${m?.placed_students ?? 0} placed`}
        />
        <StatCard
          label="Departments"
          value={m?.departments ?? 0}
          hint={`${m?.batches ?? 0} graduation batch(es)`}
        />
        <StatCard
          label="Drives"
          value={m?.drives ?? 0}
          hint={`${m?.open_drives ?? 0} open • ${m?.companies ?? 0} companies`}
        />
        <StatCard
          label="Official Offers"
          value={m?.offers_released ?? 0}
          hint={`${m?.offers_accepted ?? 0} accepted • ${m?.applications_total ?? 0} applications`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
        <Card className="p-4 sm:p-6">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-semibold text-slate-900">Placement Setup &amp; Quick Steps</h2>
            <Badge tone={orgReady && (m?.students ?? 0) > 0 && (m?.drives ?? 0) > 0 ? "success" : "info"}>
              {[
                orgReady,
                (m?.staff_members ?? 0) > 0,
                (m?.students ?? 0) > 0,
                (m?.companies ?? 0) > 0,
                (m?.drives ?? 0) > 0,
              ].filter(Boolean).length}
              /5 Ready
            </Badge>
          </div>
          <div className="space-y-2.5 text-sm">
            <Link
              to="/tpo/organization"
              className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition"
            >
              <span className="min-w-0 leading-snug text-slate-800">1. Graduating Batches &amp; Departments</span>
              <Badge tone={orgReady ? "success" : "warn"}>{orgReady ? "Done" : "Pending"}</Badge>
            </Link>
            <Link
              to="/tpo/staff"
              className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition"
            >
              <span className="min-w-0 leading-snug text-slate-800">2. Invite Coordinators &amp; Additional TPOs</span>
              <Badge tone="neutral">
                {m?.staff_members ?? 0} active &bull; {m?.pending_invitations ?? 0} pending
              </Badge>
            </Link>
            <Link
              to="/tpo/students"
              className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition"
            >
              <span className="min-w-0 leading-snug text-slate-800">3. Add or Import Students</span>
              <Badge tone="neutral">{m?.students ?? 0} students</Badge>
            </Link>
            <Link
              to="/tpo/companies"
              className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition"
            >
              <span className="min-w-0 leading-snug text-slate-800">4. Companies &amp; Authorized Recruiters</span>
              <Badge tone="neutral">{m?.companies ?? 0} companies</Badge>
            </Link>
            <Link
              to="/tpo/drives"
              className="flex items-center justify-between gap-3 p-3 sm:p-3.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition"
            >
              <span className="min-w-0 leading-snug text-slate-800">5. Drives, Eligibility &amp; Official Offers</span>
              <Badge tone="neutral">{m?.drives ?? 0} drives</Badge>
            </Link>
          </div>
        </Card>

        <Card className="p-4 sm:p-6">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Recent Activity</h2>
          {(data?.recent_audit ?? []).length === 0 ? (
            <EmptyState title="No activity recorded yet" description="Sensitive changes across students, drives, and offers are logged here." />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data!.recent_audit.map((a) => (
                <li
                  key={a.id}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-xs font-medium text-slate-900 break-words">
                      {a.action.split(".").map(formatLabel).join(" · ")}
                    </span>
                    <span className="text-slate-500 text-xs">({formatLabel(a.actorRole)})</span>
                  </div>
                  <span className="text-[11px] sm:text-xs text-slate-400 whitespace-nowrap shrink-0">
                    {formatDateTime(a.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
        </>
      )}
    </WorkspaceLayout>
  );
}
