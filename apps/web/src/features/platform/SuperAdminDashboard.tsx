import { ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MfaSecurityCard } from "../../components/MfaSecurityCard.js";
import {
  Badge,
  Button,
  Card,
  DashboardSkeleton,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  MetricCell,
  MetricStrip,
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { formatDateTime, formatLabel } from "../../lib/format.js";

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

interface AuditRow {
  id: string;
  action: string;
  resourceType: string;
  createdAt: string;
}

interface OverviewResponse {
  data: {
    metrics: { total_tenants: number; active_tenants: number; pending_requests: number };
    requests: CollegeRequestRow[];
    tenants: TenantRow[];
    audit_logs?: AuditRow[];
  };
}

interface OperationsData {
  jobs: Array<{
    id: string;
    tenant_id: string | null;
    job_type: string;
    status: string;
    attempts: number;
    max_attempts: number;
    last_error: string | null;
    created_at: string;
  }>;
  scan_summary: Array<{ status: string; count: number }>;
}

export function SuperAdminDashboard() {
  const cachedOverview = peekCachedApiResponse<OverviewResponse>("/api/v1/platform/overview")?.data.data;
  const cachedOps = peekCachedApiResponse<{ data: OperationsData }>("/api/v1/platform/operations")?.data.data;
  const [overview, setOverview] = useState<OverviewResponse["data"] | null>(() => cachedOverview ?? null);
  const [operations, setOperations] = useState<OperationsData | null>(() => cachedOps ?? null);
  const [loading, setLoading] = useState(() => !cachedOverview);
  const [tab, setTab] = useState<"requests" | "tenants" | "operations" | "audit">("requests");
  const [rejectTarget, setRejectTarget] = useState<{ id: string; name: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/platform/overview"));
    setLoading(!hasCached);
    apiRequestCached<OverviewResponse>("/api/v1/platform/overview", undefined, { silent: hasCached })
      .then((res) => setOverview(res.data))
      .catch((err) => showError(err, "Failed to load platform overview."))
      .finally(() => setLoading(false));
    apiRequestCached<{ data: OperationsData }>("/api/v1/platform/operations", undefined, { silent: true })
      .then((res) => setOperations(res.data))
      .catch(() => undefined);
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleApprove(id: string) {
    if (busy) return;
    setBusy(`approve-${id}`);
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
          : `Email ${res.data.email_delivery.status} (${res.data.email_delivery.error ?? "check SMTP config"}).`;
      showNotice(`Approved ${res.data.tenant.name}. ${mailNote} Link: ${url}`);
      load();
    } catch (err) {
      showError(err, "Approval failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSubmitReject(e: FormEvent) {
    e.preventDefault();
    if (busy || !rejectTarget || rejectReason.trim().length < 5) return;
    setBusy(`reject-${rejectTarget.id}`);
    try {
      await apiRequest(`/api/v1/platform/college-requests/${rejectTarget.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      showNotice(`Rejected registration request for ${rejectTarget.name}.`);
      setRejectTarget(null);
      setRejectReason("");
      load();
    } catch (err) {
      showError(err, "Rejection failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleResendTpoInvite(tenantId: string, tenantName: string) {
    if (busy) return;
    setBusy(`resend-${tenantId}`);
    try {
      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string; error: string | null } };
      }>(`/api/v1/platform/tenants/${tenantId}/resend-tpo-invite`, { method: "POST" });
      const url = `${window.location.origin}${res.data.activation_path}`;
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Fresh activation email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`${tenantName}: ${mailNote} Link: ${url}`);
    } catch (err) {
      showError(err, "Resend failed.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleTenantStatus(t: TenantRow) {
    if (busy) return;
    setBusy(`toggle-${t.id}`);
    const action = t.status === "active" ? "suspend" : "reactivate";
    try {
      await apiRequest(`/api/v1/platform/tenants/${t.id}/${action}`, { method: "POST" });
      showNotice(`${t.name} is now ${action === "suspend" ? "suspended" : "active"}.`);
      load();
    } catch (err) {
      showError(err, "Failed to update tenant status.");
    } finally {
      setBusy(null);
    }
  }

  const requests = overview?.requests ?? [];
  const tenants = overview?.tenants ?? [];
  const auditLogs = overview?.audit_logs ?? [];

  return (
    <WorkspaceLayout navItems={[{ label: "Platform Operations", to: "/platform", icon: <ShieldCheck className="w-4 h-4" /> }]}>
      <PageHeader
        title="Platform Operations"
        description="Verify institution registrations, manage provisioned tenants, and monitor audit activity."
      />

      <FeedbackBanners error={error} notice={notice} />

      {loading && !overview ? (
        <DashboardSkeleton label="Loading platform overview..." />
      ) : (
        <>
      <MetricStrip className="mb-6">
        <MetricCell label="Pending Requests" value={overview?.metrics.pending_requests ?? 0} />
        <MetricCell label="Active Colleges" value={overview?.metrics.active_tenants ?? 0} />
        <MetricCell label="Total Provisioned" value={overview?.metrics.total_tenants ?? 0} />
        <MetricCell label="Recent Audit Events" value={auditLogs.length} />
      </MetricStrip>

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "requests", label: "Registration Requests", count: requests.length },
          { id: "tenants", label: "Provisioned Colleges", count: tenants.length },
          { id: "operations", label: "Operations & MFA", count: operations?.jobs.length ?? 0 },
          { id: "audit", label: "Platform Audit Log", count: auditLogs.length },
        ]}
      />

      {tab === "requests" && (
        <Card className="overflow-hidden">
          {requests.length === 0 ? (
            <EmptyState title="No college registration requests" description="Submitted college onboarding requests will appear here for review." />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {requests.map((r) => (
                  <div key={r.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-[#0A2E2B]">{r.collegeName}</div>
                        <div className="text-slate-500">{r.city}, {r.state}</div>
                      </div>
                      <Badge tone={r.status === "approved" ? "success" : r.status === "rejected" ? "danger" : "warn"}>
                        {formatLabel(r.status)}
                      </Badge>
                    </div>
                    <div className="text-slate-600">
                      <span className="font-mono">{r.aisheCode}</span> &bull; {r.officialDomain}
                    </div>
                    <div className="text-slate-600 break-all">
                      TPO: <span className="font-medium text-slate-800">{r.tpoName}</span> ({r.tpoEmail})
                    </div>
                    {r.status === "submitted" && (
                      <div className="flex items-center gap-2 pt-1">
                        <Button className="flex-1 py-1.5 text-xs" disabled={busy !== null} onClick={() => handleApprove(r.id)}>
                          {busy === `approve-${r.id}` ? "Approving..." : "Approve"}
                        </Button>
                        <Button
                          className="flex-1 py-1.5 text-xs"
                          variant="danger"
                          disabled={busy !== null}
                          onClick={() => {
                            setRejectTarget({ id: r.id, name: r.collegeName });
                            setRejectReason("");
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Institution</th>
                    <th className="px-4 py-3 font-medium">AISHE / Domain</th>
                    <th className="px-4 py-3 font-medium">Primary TPO Contact</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {requests.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{r.collegeName}</div>
                        <div className="text-xs text-slate-500">
                          {r.city}, {r.state}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-700">
                        <div className="font-mono text-xs">{r.aisheCode}</div>
                        <div className="text-xs text-slate-500">{r.officialDomain}</div>
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-700">
                        <div>{r.tpoName}</div>
                        <div className="text-xs text-slate-500">{r.tpoEmail}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={r.status === "approved" ? "success" : r.status === "rejected" ? "danger" : "warn"}>
                          {formatLabel(r.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {r.status === "submitted" && (
                          <>
                            <Button disabled={busy !== null} onClick={() => handleApprove(r.id)}>
                              {busy === `approve-${r.id}` ? "Approving..." : "Approve"}
                            </Button>
                            <Button
                              variant="danger"
                              disabled={busy !== null}
                              onClick={() => {
                                setRejectTarget({ id: r.id, name: r.collegeName });
                                setRejectReason("");
                              }}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}

          {rejectTarget && (
            <form
              onSubmit={handleSubmitReject}
              className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1">
                <FieldLabel>Rejection Reason for {rejectTarget.name} (required)</FieldLabel>
                <Input
                  required
                  minLength={5}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. Unverified institutional domain or incomplete AISHE code"
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" variant="danger" disabled={busy !== null || rejectReason.trim().length < 5}>
                  {busy === `reject-${rejectTarget.id}` ? "Rejecting..." : "Confirm Reject"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setRejectTarget(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {tab === "tenants" && (
        <Card className="overflow-hidden">
          {tenants.length === 0 ? (
            <EmptyState title="No provisioned colleges" description="Approved college registration requests create active college workspaces here." />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {tenants.map((t) => (
                  <div key={t.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-[#0A2E2B]">{t.name}</div>
                        <div className="font-mono text-slate-500">{t.slug}</div>
                        <div className="text-slate-600 mt-0.5">{formatLabel(t.onboardingStage)}</div>
                      </div>
                      <Badge tone={t.status === "active" ? "success" : "danger"}>{formatLabel(t.status)}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {t.onboardingStage === "tpo_invited" && (
                        <Button
                          variant="secondary"
                          className="flex-1 py-1.5 text-xs"
                          disabled={busy !== null}
                          onClick={() => handleResendTpoInvite(t.id, t.name)}
                        >
                          {busy === `resend-${t.id}` ? "Sending..." : "Resend TPO Invite"}
                        </Button>
                      )}
                      <Button
                        variant={t.status === "active" ? "danger" : "secondary"}
                        className="flex-1 py-1.5 text-xs"
                        disabled={busy !== null}
                        onClick={() => toggleTenantStatus(t)}
                      >
                        {busy === `toggle-${t.id}` ? "Updating..." : t.status === "active" ? "Suspend" : "Reactivate"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">College</th>
                    <th className="px-4 py-3 font-medium">Onboarding Stage</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Governance Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{t.name}</div>
                        <div className="text-xs text-slate-500 font-mono">{t.slug}</div>
                      </td>
                      <td className="px-4 py-3 text-sm text-slate-600">{formatLabel(t.onboardingStage)}</td>
                      <td className="px-4 py-3">
                        <Badge tone={t.status === "active" ? "success" : "danger"}>{formatLabel(t.status)}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2">
                        {t.onboardingStage === "tpo_invited" && (
                          <Button
                            variant="secondary"
                            disabled={busy !== null}
                            onClick={() => handleResendTpoInvite(t.id, t.name)}
                          >
                            {busy === `resend-${t.id}` ? "Sending..." : "Resend TPO Invite"}
                          </Button>
                        )}
                        <Button
                          variant={t.status === "active" ? "danger" : "secondary"}
                          disabled={busy !== null}
                          onClick={() => toggleTenantStatus(t)}
                        >
                          {busy === `toggle-${t.id}` ? "Updating..." : t.status === "active" ? "Suspend" : "Reactivate"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>
      )}

      {tab === "operations" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Worker Cron &amp; Job Queue</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Triggers email retries, pending file security scans, drive reminders, and scheduled retention archival.
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy("cron");
                    try {
                      const res = await apiRequest<{
                        data: { reminders_enqueued: number; retention_enqueued: number; processed: number; completed: number };
                      }>("/api/v1/platform/jobs/run-cron", { method: "POST" });
                      showNotice(
                        `Cron tick complete: ${res.data.reminders_enqueued} reminders, ${res.data.retention_enqueued} retention jobs, ${res.data.completed}/${res.data.processed} processed.`
                      );
                      load();
                    } catch (err) {
                      showError(err, "Failed to run cron tick.");
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {busy === "cron" ? "Running Cron..." : "Run Scheduled Cron Now"}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {(operations?.scan_summary ?? []).map((s) => (
                  <Badge key={s.status} tone={s.status === "clean" ? "success" : s.status === "flagged" ? "danger" : "warn"}>
                    Files {s.status}: {s.count}
                  </Badge>
                ))}
              </div>
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {(operations?.jobs ?? []).slice(0, 12).map((j) => (
                  <div key={j.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-mono text-slate-900">{j.job_type}</div>
                      <div className="text-slate-500">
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
            </Card>

            <MfaSecurityCard />
          </div>
        </div>
      )}

      {tab === "audit" && (
        <Card className="overflow-hidden">
          {auditLogs.length === 0 ? (
            <EmptyState title="No platform audit entries yet" />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {auditLogs.map((a) => (
                  <div key={a.id} className="p-4 space-y-1 text-xs">
                    <div className="font-mono font-medium text-[#0A2E2B] break-words">{a.action}</div>
                    <div className="flex items-center justify-between gap-2 text-slate-500">
                      <span>{formatLabel(a.resourceType)}</span>
                      <span>{formatDateTime(a.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Action</th>
                    <th className="px-4 py-3 font-medium">Resource</th>
                    <th className="px-4 py-3 font-medium text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-3 font-mono text-xs text-slate-900">{a.action}</td>
                      <td className="px-4 py-3 text-slate-600">{formatLabel(a.resourceType)}</td>
                      <td className="px-4 py-3 text-right text-xs text-slate-500">{formatDateTime(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>
      )}
        </>
      )}
    </WorkspaceLayout>
  );
}
