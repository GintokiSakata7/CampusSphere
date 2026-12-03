import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Badge, Card, StatCard } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

export const TPO_NAV = [
  { label: "Overview", to: "/tpo" },
  { label: "Organization Setup", to: "/tpo/organization" },
  { label: "Staff & Coordinators", to: "/tpo/staff" },
  { label: "Students", to: "/tpo/students" },
  { label: "Companies & Recruiters", to: "/tpo/companies" },
  { label: "Drives & Offers", to: "/tpo/drives" },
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
    offers_accepted?: number;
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

  useEffect(() => {
    apiRequest<{ data: TpoDashboardData }>("/api/v1/dashboards/tpo")
      .then((res) => setData(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load dashboard."));
  }, []);

  const m = data?.metrics;
  const orgReady = (m?.academic_years ?? 0) > 0 && (m?.departments ?? 0) > 0 && (m?.batches ?? 0) > 0;

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Placement Cell Overview</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage departments, students, companies, drives, and official offers from one place.
          </p>
        </div>
        {data?.tenant && <Badge tone="info">{data.tenant.status === "active" ? "Active Workspace" : data.tenant.onboardingStage}</Badge>}
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Registered Students" value={m?.students ?? 0} />
        <StatCard
          label="Departments"
          value={m?.departments ?? 0}
          hint={`${m?.batches ?? 0} graduation batch(es)`}
        />
        <StatCard
          label="Placement Staff"
          value={m?.staff_members ?? 0}
          hint={`${m?.pending_invitations ?? 0} pending invite(s)`}
        />
        <StatCard
          label="Drives"
          value={m?.drives ?? 0}
          hint={`${m?.companies ?? 0} partner company(s)`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Getting Started Checklist</h2>
          <div className="space-y-2.5 text-sm">
            <Link
              to="/tpo/organization"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>1. Set up Academic Years, Departments &amp; Batches</span>
              <Badge tone={orgReady ? "success" : "warn"}>
                {orgReady ? "Done" : "Pending"}
              </Badge>
            </Link>
            <Link
              to="/tpo/staff"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>2. Invite Coordinators or Additional TPOs</span>
              <Badge tone="neutral">{m?.staff_members ?? 0} active</Badge>
            </Link>
            <Link
              to="/tpo/students"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>3. Add &amp; Invite Students</span>
              <Badge tone="neutral">{m?.students ?? 0} added</Badge>
            </Link>
            <Link
              to="/tpo/companies"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>4. Add Partner Companies &amp; Invite Recruiters</span>
              <Badge tone="neutral">{m?.companies ?? 0} companies</Badge>
            </Link>
            <Link
              to="/tpo/drives"
              className="flex items-center justify-between p-3.5 rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <span>5. Create &amp; Publish Placement Drives</span>
              <Badge tone="neutral">{m?.drives ?? 0} drives</Badge>
            </Link>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Recent Activity</h2>
          {(data?.recent_audit ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No activity recorded yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data!.recent_audit.map((a) => (
                <li key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs text-slate-900">{a.action}</span>
                    <span className="text-slate-500 text-xs ml-2">({a.actorRole})</span>
                  </div>
                  <span className="text-xs text-slate-400">{new Date(a.createdAt).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
