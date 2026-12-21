import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/AuthContext.js";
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
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { formatBatchStanding, formatDate, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface StaffMember {
  membershipId: string;
  fullName: string;
  email: string;
  role: "tpo" | "coordinator";
  isPrimaryOwner: boolean;
  status: string;
  scopes: Array<{ id: string; scopeType: string; departmentId: string | null; branchId: string | null; batchId: string | null }>;
}

interface PendingInvite {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
}

interface OrgOption {
  id: string;
  code?: string;
  name?: string;
  label?: string;
  graduationYear?: number;
}

interface PendingTransfer {
  id: string;
  email: string;
  metadata: { from_membership_id?: string; to_membership_id?: string; target_name?: string };
  expiresAt: string;
}

export function StaffPage() {
  const { session, setSession } = useAuth();
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [pending, setPending] = useState<PendingInvite[]>([]);
  const [pendingTransfer, setPendingTransfer] = useState<PendingTransfer | null>(null);
  const [departments, setDepartments] = useState<OrgOption[]>([]);
  const [batches, setBatches] = useState<OrgOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [tab, setTab] = useState<"members" | "invite" | "pending" | "ownership">("members");
  const [role, setRole] = useState<"tpo" | "coordinator">("coordinator");
  const [inviteEmail, setInviteEmail] = useState("");
  const [scopeType, setScopeType] = useState<"department" | "batch">("department");
  const [scopeTargetId, setScopeTargetId] = useState("");
  const inviteEmailCheck = useEmailAvailability(inviteEmail, tab === "invite");

  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferPassword, setTransferPassword] = useState("");
  const [acceptToken, setAcceptToken] = useState("");
  const [acceptPassword, setAcceptPassword] = useState("");

  const [editingMember, setEditingMember] = useState<StaffMember | null>(null);
  const [editScopeType, setEditScopeType] = useState<"department" | "batch">("department");
  const [editScopeTargetId, setEditScopeTargetId] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{
        data: {
          members: StaffMember[];
          pending_invitations: PendingInvite[];
          pending_ownership_transfer?: PendingTransfer | null;
        };
      }>("/api/v1/staff"),
      apiRequest<{ data: OrgOption[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOption[] }>("/api/v1/org/batches"),
    ])
      .then(([s, d, ba]) => {
        setMembers(s.data.members);
        setPending(s.data.pending_invitations);
        setPendingTransfer(s.data.pending_ownership_transfer ?? null);
        setDepartments(d.data);
        setBatches(ba.data);
      })
      .catch((err) => showError(err, "Failed to load staff."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  function resolveScopeLabel(s: StaffMember["scopes"][number]): string {
    if (s.scopeType === "department" && s.departmentId) {
      const dept = departments.find((d) => d.id === s.departmentId);
      return dept ? `Dept: ${dept.code ?? dept.name}` : "Department";
    }
    if (s.scopeType === "batch" && s.batchId) {
      const batch = batches.find((b) => b.id === s.batchId);
      if (!batch) return "Batch";
      const standing = formatBatchStanding(batch.graduationYear);
      return standing ? `Batch: ${batch.label} (${standing})` : `Batch: ${batch.label}`;
    }
    return formatLabel(s.scopeType);
  }

  async function handleInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (inviteEmailCheck.isBlocked && inviteEmailCheck.conflictMessage) {
      showError(new Error(inviteEmailCheck.conflictMessage), inviteEmailCheck.conflictMessage);
      return;
    }
    const form = e.currentTarget;
    setBusy("invite");
    const fd = new FormData(form);

    const scopes =
      role === "coordinator" && scopeTargetId
        ? [
            {
              scope_type: scopeType,
              department_id: scopeType === "department" ? scopeTargetId : null,
              batch_id: scopeType === "batch" ? scopeTargetId : null,
            },
          ]
        : [];

    try {
      const res = await apiRequest<{
        data: {
          activation_path: string;
          invitation: { email: string; role: string };
          email_delivery: { status: string; error: string | null };
        };
      }>("/api/v1/staff/invite", {
        method: "POST",
        body: JSON.stringify({
          email: String(fd.get("email")),
          full_name: String(fd.get("full_name")),
          role,
          scopes,
        }),
      });
      const mailNote =
        res.data.email_delivery.status === "sent"
          ? "Invitation email sent."
          : `Email ${res.data.email_delivery.status} (${res.data.email_delivery.error ?? "check SMTP config"}).`;
      showNotice(
        `Invited ${res.data.invitation.email} (${res.data.invitation.role}). ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`
      );
      form.reset();
      setInviteEmail("");
      load();
      setTab("pending");
    } catch (err) {
      showError(err, "Failed to send staff invitation.");
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveScopes(e: FormEvent) {
    e.preventDefault();
    if (busy || !editingMember || !editScopeTargetId) return;
    setBusy(`scope-${editingMember.membershipId}`);
    try {
      await apiRequest(`/api/v1/staff/coordinators/${editingMember.membershipId}/scopes`, {
        method: "PUT",
        body: JSON.stringify({
          scopes: [
            {
              scope_type: editScopeType,
              department_id: editScopeType === "department" ? editScopeTargetId : null,
              batch_id: editScopeType === "batch" ? editScopeTargetId : null,
            },
          ],
        }),
      });
      showNotice(`Updated assigned scope for ${editingMember.fullName}.`);
      setEditingMember(null);
      load();
    } catch (err) {
      showError(err, "Failed to update coordinator scope.");
    } finally {
      setBusy(null);
    }
  }

  async function handleResendInvite(invId: string, email: string) {
    if (busy) return;
    setBusy(`resend-${invId}`);
    try {
      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string; error: string | null } };
      }>(`/api/v1/staff/invitations/${invId}/resend`, { method: "POST" });
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Fresh invitation email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`${email}: ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
    } catch (err) {
      showError(err, "Failed to resend invitation.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleStatus(m: StaffMember) {
    if (busy) return;
    setBusy(`toggle-${m.membershipId}`);
    const nextStatus = m.status === "active" ? "suspended" : "active";
    try {
      await apiRequest(`/api/v1/staff/${m.membershipId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      showNotice(`${m.fullName} is now ${nextStatus}.`);
      load();
    } catch (err) {
      showError(err, "Failed to update status.");
    } finally {
      setBusy(null);
    }
  }

  async function handleInitiateTransfer(e: FormEvent) {
    e.preventDefault();
    if (busy || !transferTargetId || !transferPassword) return;
    setBusy("transfer-init");
    try {
      const res = await apiRequest<{
        data: { transfer_token: string; expires_at: string; email_delivery: { status: string } };
      }>("/api/v1/staff/ownership-transfer/initiate", {
        method: "POST",
        body: JSON.stringify({
          target_membership_id: transferTargetId,
          current_password: transferPassword,
        }),
      });
      setTransferPassword("");
      showNotice(
        `Ownership transfer initiated (email ${res.data.email_delivery.status}). Transfer Code: ${res.data.transfer_token}`
      );
      load();
    } catch (err) {
      showError(err, "Failed to initiate ownership transfer.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAcceptTransfer(e: FormEvent) {
    e.preventDefault();
    if (busy || !acceptToken || !acceptPassword) return;
    setBusy("transfer-accept");
    try {
      await apiRequest("/api/v1/staff/ownership-transfer/accept", {
        method: "POST",
        body: JSON.stringify({
          token: acceptToken.trim(),
          password: acceptPassword,
        }),
      });
      if (session?.membership) {
        setSession({
          ...session,
          membership: { ...session.membership, is_primary_owner: true },
        });
      }
      setAcceptToken("");
      setAcceptPassword("");
      showNotice("Primary TPO ownership transferred to your account.");
      load();
    } catch (err) {
      showError(err, "Failed to accept ownership transfer.");
    } finally {
      setBusy(null);
    }
  }

  const scopeChoices = scopeType === "department" ? departments : batches;
  const editChoices = editScopeType === "department" ? departments : batches;

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Staff & Coordinators"
        description="Invite faculty Coordinators (scoped by department or batch) or Additional TPOs (full institutional authority). Primary TPO ownership is protected."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "members", label: "Active Staff", count: members.length },
          { id: "invite", label: "Invite Staff Member" },
          { id: "pending", label: "Pending Invitations", count: pending.length },
          { id: "ownership", label: "Primary Ownership" },
        ]}
      />

      {tab === "members" && (
        <Card className="overflow-hidden">
          {editingMember && (
            <form
              onSubmit={handleSaveScopes}
              className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3"
            >
              <div className="text-sm font-medium text-slate-900 mr-2">
                Update Scope for {editingMember.fullName}:
              </div>
              <div>
                <FieldLabel>Scope Type</FieldLabel>
                <select
                  value={editScopeType}
                  onChange={(e) => {
                    setEditScopeType(e.target.value as "department" | "batch");
                    setEditScopeTargetId("");
                  }}
                  className="px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="department">Department</option>
                  <option value="batch">Graduation Batch</option>
                </select>
              </div>
              <div className="min-w-48">
                <FieldLabel>{editScopeType === "department" ? "Department" : "Batch"}</FieldLabel>
                <select
                  required
                  value={editScopeTargetId}
                  onChange={(e) => setEditScopeTargetId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                >
                  <option value="">Select {editScopeType}...</option>
                    {editChoices.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.code
                          ? `${opt.code} — ${opt.name}`
                          : `${opt.label}${opt.graduationYear ? ` (${formatBatchStanding(opt.graduationYear)})` : ""}`}
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy !== null || !editScopeTargetId}>
                  {busy === `scope-${editingMember.membershipId}` ? "Saving..." : "Save Scope"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setEditingMember(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {loading && members.length === 0 ? (
            <div className="p-4">
              <LoadingCard label="Loading staff & coordinators..." rows={4} />
            </div>
          ) : members.length === 0 ? (
            <EmptyState title="No staff members found" />
          ) : (
            <div className="overflow-hidden md:overflow-x-auto">
              <table className="w-full text-left text-sm block md:table">
                <thead className="hidden md:table-header-group bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Staff Member</th>
                    <th className="px-4 py-3 font-medium">Role &amp; Assigned Scope</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group divide-y divide-slate-200 md:divide-slate-100">
                  {members.map((m) => (
                    <tr key={m.membershipId} className="block md:table-row p-3.5 md:p-0 space-y-2 md:space-y-0">
                      <td className="block md:table-cell p-0 md:px-4 md:py-3">
                        <div className="font-medium text-slate-900">{m.fullName}</div>
                        <div className="text-xs text-slate-500 break-all">{m.email}</div>
                      </td>
                      <td className="block md:table-cell p-0 md:px-4 md:py-3">
                        <Badge tone={m.isPrimaryOwner ? "info" : "neutral"}>
                          {m.isPrimaryOwner ? "Primary TPO" : m.role === "tpo" ? "Additional TPO" : "Coordinator"}
                        </Badge>
                        {m.scopes.length > 0 && (
                          <div className="text-xs text-slate-600 mt-1">
                            {m.scopes.map((s) => resolveScopeLabel(s)).join(" • ")}
                          </div>
                        )}
                      </td>
                      <td className="inline-block md:table-cell p-0 md:px-4 md:py-3">
                        <Badge tone={m.status === "active" ? "success" : "danger"}>{formatLabel(m.status)}</Badge>
                      </td>
                      <td className="flex md:table-cell items-center justify-end gap-2 pt-2 border-t border-slate-100 md:border-t-0 md:pt-3 md:px-4 md:py-3 md:text-right md:space-x-2">
                        {m.role === "coordinator" && (
                          <Button
                            variant="secondary"
                            disabled={busy !== null}
                            onClick={() => {
                              setEditingMember(m);
                              const first = m.scopes[0];
                              if (first?.scopeType === "batch" && first.batchId) {
                                setEditScopeType("batch");
                                setEditScopeTargetId(first.batchId);
                              } else {
                                setEditScopeType("department");
                                setEditScopeTargetId(first?.departmentId ?? "");
                              }
                            }}
                          >
                            Edit Scope
                          </Button>
                        )}
                        {!m.isPrimaryOwner && (
                          <Button
                            variant={m.status === "active" ? "danger" : "secondary"}
                            disabled={busy !== null}
                            onClick={() => toggleStatus(m)}
                          >
                            {m.status === "active" ? "Suspend" : "Activate"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "invite" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-1">Invite Staff Member</h2>
          <p className="text-sm text-slate-500 mb-4">
            Staff sign in via the Staff tab on the login screen and receive the permissions assigned here.
          </p>
          <form onSubmit={handleInvite} className="space-y-4">
            <div>
              <FieldLabel>Full Name</FieldLabel>
              <Input name="full_name" required placeholder="Prof. Vikram Nair" />
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input
                name="email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="vikram@college.edu.in"
              />
              {inviteEmailCheck.checking && (
                <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
              )}
              {inviteEmailCheck.conflictMessage && (
                <p className="text-xs text-rose-700 font-medium mt-1">{inviteEmailCheck.conflictMessage}</p>
              )}
            </div>
            <div>
              <FieldLabel>Assigned Role</FieldLabel>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "tpo" | "coordinator")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="coordinator">Coordinator (Scoped to Department or Batch)</option>
                <option value="tpo">Additional TPO (College-wide operations)</option>
              </select>
            </div>

            {role === "coordinator" && (
              <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3">
                <div>
                  <FieldLabel>Limit Coordinator Access By</FieldLabel>
                  <select
                    value={scopeType}
                    onChange={(e) => {
                      setScopeType(e.target.value as "department" | "batch");
                      setScopeTargetId("");
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="department">Department</option>
                    <option value="batch">Graduation Batch</option>
                  </select>
                </div>
                <div>
                  <FieldLabel>{scopeType === "department" ? "Department" : "Batch"}</FieldLabel>
                  <select
                    required
                    value={scopeTargetId}
                    onChange={(e) => setScopeTargetId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="">Select {scopeType}...</option>
                    {scopeChoices.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.code
                          ? `${opt.code} — ${opt.name}`
                          : `${opt.label}${opt.graduationYear ? ` (${formatBatchStanding(opt.graduationYear)})` : ""}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <Button type="submit" disabled={busy !== null || inviteEmailCheck.isBlocked}>
              {busy === "invite" ? "Sending Invite..." : "Send Invitation"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "pending" && (
        <Card className="overflow-hidden">
          {pending.length === 0 ? (
            <EmptyState title="No pending staff invitations" description="Unaccepted staff setup links will appear here." />
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {pending.map((p) => (
                <li key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-900">{p.email}</div>
                    <div className="text-xs text-slate-500">
                      Role: {p.role.toUpperCase()} &bull; Expires {formatDate(p.expiresAt)}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={() => handleResendInvite(p.id, p.email)}
                  >
                    {busy === `resend-${p.id}` ? "Resending..." : "Resend Invite Email"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === "ownership" && (
        <div className="space-y-6 max-w-xl">
          {session?.membership?.is_primary_owner ? (
            <Card className="p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Transfer Primary TPO Ownership</h2>
                <p className="text-sm text-slate-600 mt-1">
                  Primary ownership cannot be deleted or downgraded directly. Transferring requires your password
                  re-authentication and confirmation from the receiving Additional TPO.
                </p>
              </div>
              {pendingTransfer && (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Pending transfer to {pendingTransfer.email} (expires {formatDate(pendingTransfer.expiresAt)}).
                </div>
              )}
              {members.filter((m) => m.role === "tpo" && !m.isPrimaryOwner && m.status === "active").length === 0 ? (
                <p className="text-sm text-slate-500">
                  Invite and activate an Additional TPO first before transferring primary ownership.
                </p>
              ) : (
                <form onSubmit={handleInitiateTransfer} className="space-y-3">
                  <div>
                    <FieldLabel>Target Additional TPO</FieldLabel>
                    <select
                      required
                      value={transferTargetId}
                      onChange={(e) => setTransferTargetId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                    >
                      <option value="">Select Additional TPO...</option>
                      {members
                        .filter((m) => m.role === "tpo" && !m.isPrimaryOwner && m.status === "active")
                        .map((m) => (
                          <option key={m.membershipId} value={m.membershipId}>
                            {m.fullName} ({m.email})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <FieldLabel>Verify Your Current Password</FieldLabel>
                    <Input
                      type="password"
                      required
                      value={transferPassword}
                      onChange={(e) => setTransferPassword(e.target.value)}
                      placeholder="Enter current Primary TPO password"
                    />
                  </div>
                  <Button type="submit" disabled={busy !== null || !transferTargetId}>
                    {busy === "transfer-init" ? "Initiating..." : "Initiate Ownership Transfer"}
                  </Button>
                </form>
              )}
            </Card>
          ) : (
            <Card className="p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Accept Primary TPO Ownership</h2>
                <p className="text-sm text-slate-600 mt-1">
                  If the current Primary TPO initiated a transfer to your account, enter the transfer code and your
                  password to complete the atomic swap.
                </p>
              </div>
              {pendingTransfer ? (
                <form onSubmit={handleAcceptTransfer} className="space-y-3">
                  <div>
                    <FieldLabel>Transfer Code</FieldLabel>
                    <Input
                      required
                      value={acceptToken}
                      onChange={(e) => setAcceptToken(e.target.value)}
                      placeholder="Paste single-use transfer code"
                    />
                  </div>
                  <div>
                    <FieldLabel>Verify Your Account Password</FieldLabel>
                    <Input
                      type="password"
                      required
                      value={acceptPassword}
                      onChange={(e) => setAcceptPassword(e.target.value)}
                      placeholder="Enter your password"
                    />
                  </div>
                  <Button type="submit" disabled={busy !== null || inviteEmailCheck.isBlocked}>
                    {busy === "transfer-accept" ? "Accepting..." : "Accept Primary Ownership"}
                  </Button>
                </form>
              ) : (
                <p className="text-sm text-slate-500">No pending ownership transfer request for this college.</p>
              )}
            </Card>
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}
