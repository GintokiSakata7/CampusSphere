import { BellRing, Briefcase, Building2, CalendarCheck, FileSpreadsheet, GraduationCap, LayoutDashboard, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  StatCard,
} from "../../components/ui/primitives.js";
import { WorkspaceLayout, type NavItem } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, downloadAuthenticatedBinary } from "../../lib/api.js";
import { downloadCsv, formatDateTime, formatLabel } from "../../lib/format.js";

export const TPO_NAV: NavItem[] = [
  { label: "Overview", to: "/tpo", icon: <LayoutDashboard className="w-4 h-4" /> },
  { label: "Organization Setup", to: "/tpo/organization", icon: <Building2 className="w-4 h-4" /> },
  { label: "Staff & Coordinators", to: "/tpo/staff", icon: <Users className="w-4 h-4" /> },
  { label: "Students", to: "/tpo/students", icon: <GraduationCap className="w-4 h-4" /> },
  { label: "Companies & Recruiters", to: "/tpo/companies", icon: <Briefcase className="w-4 h-4" /> },
  { label: "Drives & Offers", to: "/tpo/drives", icon: <CalendarCheck className="w-4 h-4" /> },
  { label: "Mock Tests & Notices", to: "/tpo/engagement", icon: <BellRing className="w-4 h-4" /> },
  { label: "Google Workspace", to: "/tpo/integrations", icon: <FileSpreadsheet className="w-4 h-4" /> },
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
  const [error, setError] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    apiRequest<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load dashboard."));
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
        description="Manage departments, verified students, partner companies, campus drives, and official placement outcomes."
        actions={
          <>
            {data?.tenant && (
              <Badge tone="info">{data.tenant.status === "active" ? "Active Workspace" : formatLabel(data.tenant.onboardingStage)}</Badge>
            )}
            {data && (
              <>
                <Button variant="secondary" disabled={exportingPdf} onClick={handleExportPdf}>
                  {exportingPdf ? "Generating PDF..." : "Download Summary PDF"}
                </Button>
                <Button variant="secondary" onClick={handleExportSummary}>
                  Export Summary CSV
                </Button>
              </>
            )}
          </>
        }
      />

      {error && (
        <div className="mb-5">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Institutional Operations Checklist</h2>
          <div className="space-y-2.5 text-sm">
            <Link
              to="/tpo/organization"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>1. Graduating Batches &amp; Departments</span>
              <Badge tone={orgReady ? "success" : "warn"}>{orgReady ? "Done" : "Pending"}</Badge>
            </Link>
            <Link
              to="/tpo/staff"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>2. Invite Coordinators &amp; Additional TPOs</span>
              <Badge tone="neutral">
                {m?.staff_members ?? 0} active &bull; {m?.pending_invitations ?? 0} pending
              </Badge>
            </Link>
            <Link
              to="/tpo/students"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>3. Add or Import Students</span>
              <Badge tone="neutral">{m?.students ?? 0} students</Badge>
            </Link>
            <Link
              to="/tpo/companies"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>4. Companies &amp; Authorized Recruiters</span>
              <Badge tone="neutral">{m?.companies ?? 0} companies</Badge>
            </Link>
            <Link
              to="/tpo/drives"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>5. Drives, Eligibility &amp; Official Offers</span>
              <Badge tone="neutral">{m?.drives ?? 0} drives</Badge>
            </Link>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Recent Audit Activity</h2>
          {(data?.recent_audit ?? []).length === 0 ? (
            <EmptyState title="No activity recorded yet" description="Sensitive changes across students, drives, and offers are logged here." />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data!.recent_audit.map((a) => (
                <li key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs text-slate-900">{a.action}</span>
                    <span className="text-slate-500 text-xs ml-2">({formatLabel(a.actorRole)})</span>
                  </div>
                  <span className="text-xs text-slate-400">{formatDateTime(a.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
