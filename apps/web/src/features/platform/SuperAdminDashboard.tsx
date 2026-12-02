import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, StatCard } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";

interface CollegeRequestRow {
  id: string;
  collegeName: string;
  aisheCode: string;
  officialDomain: string;
  city: string;
  state: string;
  tpoName: string;
  tpoEmail: string;
  status: string;
  createdAt: string;
}

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  aisheCode: string;
  status: string;
  onboardingStage: string;
}

interface OverviewResponse {
  data: {
    metrics: { total_tenants: number; active_tenants: number; pending_requests: number };
    requests: CollegeRequestRow[];
    tenants: TenantRow[];
  };
}

export function SuperAdminDashboard() {
  const [overview, setOverview] = useState<OverviewResponse["data"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activationNotice, setActivationNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    apiRequest<OverviewResponse>("/api/v1/platform/overview")
      .then((res) => setOverview(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load platform overview."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleApprove(id: string) {
    setError(null);
    setActivationNotice(null);
    try {
      const res = await apiRequest<{
        data: {
          activation_path: string;
          tenant: { name: string };
          email_delivery: { status: string; error: string | null };
        };
      }>(`/api/v1/platform/college-requests/${id}/approve`, { method: "POST" });
      const url = `${window.location.origin}${res.data.activation_path}`;
      const mailNote =
        res.data.email_delivery.status === "sent"
          ? "Activation email sent to Primary TPO."
          : `Email ${res.data.email_delivery.status} (${res.data.email_delivery.error ?? "configure SMTP in .dev.vars"}).`;
      setActivationNotice(`Approved ${res.data.tenant.name}. ${mailNote} Link: ${url}`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed.");
    }
  }

  async function handleResendTpoInvite(tenantId: string, tenantName: string) {
    setError(null);
    setActivationNotice(null);
    try {
      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string; error: string | null } };
      }>(`/api/v1/platform/tenants/${tenantId}/resend-tpo-invite`, { method: "POST" });
      const url = `${window.location.origin}${res.data.activation_path}`;
      const mailNote =
        res.data.email_delivery.status === "sent"
          ? "Fresh activation email sent."
          : `Email ${res.data.email_delivery.status}.`;
      setActivationNotice(`${tenantName}: ${mailNote} Link: ${url}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Resend failed.");
    }
  }

  async function handleReject(id: string) {
    const reason = window.prompt("Enter rejection reason (min 5 chars):");
    if (!reason || reason.trim().length < 5) return;
    try {
      await apiRequest(`/api/v1/platform/college-requests/${id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rejection failed.");
    }
  }

  async function toggleTenantStatus(t: TenantRow) {
    const action = t.status === "active" ? "suspend" : "reactivate";
    await apiRequest(`/api/v1/platform/tenants/${t.id}/${action}`, { method: "POST" });
    load();
  }

  return (
    <WorkspaceLayout navItems={[{ label: "Platform Overview", to: "/platform" }]}>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">Platform Operations</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Institutional verification, tenant provisioning, and platform governance.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {activationNotice && (
        <div className="mb-4">
          <Alert tone="success">{activationNotice}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <StatCard label="Pending Requests" value={overview?.metrics.pending_requests ?? 0} />
        <StatCard label="Active Tenants" value={overview?.metrics.active_tenants ?? 0} />
        <StatCard label="Total Provisioned Colleges" value={overview?.metrics.total_tenants ?? 0} />
      </div>

      <Card className="mb-6 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">College Registration Requests</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 font-medium">Institution</th>
                <th className="px-4 py-2.5 font-medium">AISHE / Domain</th>
                <th className="px-4 py-2.5 font-medium">Primary TPO</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.requests ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500 text-xs">
                    No college registration requests submitted yet.
                  </td>
                </tr>
              ) : (
                overview!.requests.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{r.collegeName}</div>
                      <div className="text-xs text-slate-500">
                        {r.city}, {r.state}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{r.aisheCode}</div>
                      <div>{r.officialDomain}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{r.tpoName}</div>
                      <div>{r.tpoEmail}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          r.status === "approved" ? "success" : r.status === "rejected" ? "danger" : "warn"
                        }
                      >
                        {r.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {r.status === "submitted" && (
                        <>
                          <Button onClick={() => handleApprove(r.id)}>Approve</Button>
                          <Button variant="danger" onClick={() => handleReject(r.id)}>
                            Reject
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Provisioned Tenants</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2.5 font-medium">College</th>
                <th className="px-4 py-2.5 font-medium">Onboarding Stage</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium text-right">Control</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.tenants ?? []).map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{t.name}</div>
                    <div className="text-xs text-slate-500 font-mono">{t.slug}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{t.onboardingStage}</td>
                  <td className="px-4 py-3">
                    <Badge tone={t.status === "active" ? "success" : "danger"}>{t.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {t.onboardingStage === "tpo_invited" && (
                      <Button variant="secondary" onClick={() => handleResendTpoInvite(t.id, t.name)}>
                        Resend TPO Invite
                      </Button>
                    )}
                    <Button
                      variant={t.status === "active" ? "danger" : "secondary"}
                      onClick={() => toggleTenantStatus(t)}
                    >
                      {t.status === "active" ? "Suspend" : "Reactivate"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </WorkspaceLayout>
  );
}
