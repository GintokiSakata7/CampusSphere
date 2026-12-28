import {
  ArrowLeft,
  Lock,
  Mail,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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
  MonogramAvatar,
  PageHeader,
  SlideOverDrawer,
  StatusDot,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, peekCachedApiResponse } from "../../lib/api.js";
import { formatBatchStanding, formatDate, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1] ?? "" : "";
  if (!first) return "ST";
  if (!last) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

export function StaffPage() {
  const { session, setSession } = useAuth();
  const cachedStaff = peekCachedApiResponse<{
    data: {
      members: StaffMember[];
      pending_invitations: PendingInvite[];
      pending_ownership_transfer?: PendingTransfer | null;
    };
  }>("/api/v1/staff")?.data.data;
  const cachedDepts = peekCachedApiResponse<{ data: OrgOption[] }>("/api/v1/org/departments")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: OrgOption[] }>("/api/v1/org/batches")?.data.data;

  const [members, setMembers] = useState<StaffMember[]>(() => cachedStaff?.members ?? []);
  const [pending, setPending] = useState<PendingInvite[]>(() => cachedStaff?.pending_invitations ?? []);
  const [pendingTransfer, setPendingTransfer] = useState<PendingTransfer | null>(
    () => cachedStaff?.pending_ownership_transfer ?? null
  );
  const [departments, setDepartments] = useState<OrgOption[]>(() => (Array.isArray(cachedDepts) ? cachedDepts : []));
  const [batches, setBatches] = useState<OrgOption[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [loading, setLoading] = useState(() => !cachedStaff);

  const [activeView, setActiveView] = useState<"directory" | "invite" | "ownership">("directory");
  const [tab, setTab] = useState<"members" | "pending">("members");
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "tpo" | "coordinator">("all");

  const [role, setRole] = useState<"tpo" | "coordinator">("coordinator");
  const [inviteEmail, setInviteEmail] = useState("");
  const [scopeType, setScopeType] = useState<"department" | "batch">("department");
  const [scopeTargetId, setScopeTargetId] = useState("");
  const inviteEmailCheck = useEmailAvailability(inviteEmail, activeView === "invite");

  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferPassword, setTransferPassword] = useState("");
  const [acceptToken, setAcceptToken] = useState("");
  const [acceptPassword, setAcceptPassword] = useState("");

  const [editingMember, setEditingMember] = useState<StaffMember | null>(null);
  const [editScopeType, setEditScopeType] = useState<"department" | "batch">("department");
  const [editScopeTargetId, setEditScopeTargetId] = useState("");

  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/staff"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{
        data: {
          members: StaffMember[];
          pending_invitations: PendingInvite[];
          pending_ownership_transfer?: PendingTransfer | null;
        };
      }>("/api/v1/staff", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOption[] }>("/api/v1/org/departments", undefined, { silent: hasCached }),
      apiRequestCached<{ data: OrgOption[] }>("/api/v1/org/batches", undefined, { silent: hasCached }),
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

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== "all" && m.role !== roleFilter) return false;
      if (!q) return true;
      return m.fullName.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
    });
  }, [members, roleFilter, searchQuery]);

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
      setScopeTargetId("");
      load();
      setActiveView("directory");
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

  function openEditScope(m: StaffMember) {
    setEditingMember(m);
    const first = m.scopes[0];
    if (first?.scopeType === "batch" && first.batchId) {
      setEditScopeType("batch");
      setEditScopeTargetId(first.batchId);
    } else {
      setEditScopeType("department");
      setEditScopeTargetId(first?.departmentId ?? "");
    }
  }

  const scopeChoices = scopeType === "department" ? departments : batches;
  const editChoices = editScopeType === "department" ? departments : batches;
  const primaryOwner = members.find((m) => m.isPrimaryOwner);
  const additionalTpos = members.filter((m) => m.role === "tpo" && !m.isPrimaryOwner && m.status === "active");

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      {activeView === "invite" ? (
        <>
          <PageHeader
            title="Invite Staff Member"
            description="Staff sign in via the Staff tab on the login screen and receive the permissions assigned here."
            actions={
              <Button variant="secondary" onClick={() => setActiveView("directory")}>
                <ArrowLeft className="w-4 h-4" />
                Back to Staff
              </Button>
            }
          />

          <FeedbackBanners error={error} notice={notice} />

          <Card className="p-5 sm:p-6 max-w-2xl">
            <form onSubmit={handleInvite} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
              </div>

              <div>
                <FieldLabel>Assigned Role</FieldLabel>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRole("coordinator")}
                    className={`text-left p-3.5 rounded-lg border transition cursor-pointer ${
                      role === "coordinator"
                        ? "border-[#04786E] bg-emerald-50/50 ring-1 ring-[#04786E]/20"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="text-sm font-semibold text-[#0A2E2B]">Coordinator</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Scoped to a specific department or graduation batch.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRole("tpo")}
                    className={`text-left p-3.5 rounded-lg border transition cursor-pointer ${
                      role === "tpo"
                        ? "border-[#04786E] bg-emerald-50/50 ring-1 ring-[#04786E]/20"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="text-sm font-semibold text-[#0A2E2B]">Additional TPO</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Full college-wide placement authority and oversight.
                    </p>
                  </button>
                </div>
              </div>

              {role === "coordinator" && (
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-[#04786E]">
                    Coordinator Scope Assignment
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel>Limit Access By</FieldLabel>
                      <select
                        value={scopeType}
                        onChange={(e) => {
                          setScopeType(e.target.value as "department" | "batch");
                          setScopeTargetId("");
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <Button type="submit" disabled={busy !== null || inviteEmailCheck.isBlocked}>
                  <Send className="w-3.5 h-3.5" />
                  {busy === "invite" ? "Sending Invite..." : "Send Invitation"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setActiveView("directory")}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
        </>
      ) : activeView === "ownership" ? (
        <>
          <PageHeader
            title="Primary TPO Ownership"
            description="Primary ownership is protected and can only be transferred through verified re-authentication."
            actions={
              <Button variant="secondary" onClick={() => setActiveView("directory")}>
                <ArrowLeft className="w-4 h-4" />
                Back to Staff
              </Button>
            }
          />

          <FeedbackBanners error={error} notice={notice} />

          <div className="space-y-4 max-w-2xl">
            {primaryOwner && (
              <Card className="p-4 bg-[#F6FAF8] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-teal-100/80 text-[#0A2E2B] font-semibold text-xs flex items-center justify-center shrink-0">
                    {getInitials(primaryOwner.fullName)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Current Primary Owner</div>
                    <div className="text-sm font-semibold text-[#0A2E2B] truncate">{primaryOwner.fullName}</div>
                    <div className="text-xs text-slate-500 truncate">{primaryOwner.email}</div>
                  </div>
                </div>
                <Badge tone="info">Protected Owner</Badge>
              </Card>
            )}

            {session?.membership?.is_primary_owner ? (
              <Card className="p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[#0A2E2B]">Transfer Primary TPO Ownership</h2>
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
                {additionalTpos.length === 0 ? (
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span>Invite and activate an Additional TPO first before transferring primary ownership.</span>
                    <Button
                      variant="secondary"
                      className="shrink-0"
                      onClick={() => {
                        setRole("tpo");
                        setActiveView("invite");
                      }}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Invite Additional TPO
                    </Button>
                  </div>
                ) : (
                  <form onSubmit={handleInitiateTransfer} className="space-y-4">
                    <div>
                      <FieldLabel>Target Additional TPO</FieldLabel>
                      <select
                        required
                        value={transferTargetId}
                        onChange={(e) => setTransferTargetId(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                      >
                        <option value="">Select Additional TPO...</option>
                        {additionalTpos.map((m) => (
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
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <Button type="submit" disabled={busy !== null || !transferTargetId}>
                        {busy === "transfer-init" ? "Initiating..." : "Initiate Ownership Transfer"}
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setActiveView("directory")}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
              </Card>
            ) : (
              <Card className="p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[#0A2E2B]">Accept Primary TPO Ownership</h2>
                  <p className="text-sm text-slate-600 mt-1">
                    If the current Primary TPO initiated a transfer to your account, enter the transfer code and your
                    password to complete the atomic swap.
                  </p>
                </div>
                {pendingTransfer ? (
                  <form onSubmit={handleAcceptTransfer} className="space-y-4">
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
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                      <Button type="submit" disabled={busy !== null || !acceptToken.trim() || !acceptPassword}>
                        {busy === "transfer-accept" ? "Accepting..." : "Accept Primary Ownership"}
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setActiveView("directory")}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <p className="text-sm text-slate-500">No pending ownership transfer request for this college.</p>
                )}
              </Card>
            )}
          </div>
        </>
      ) : (
        <>
          <PageHeader
            title="Staff & Coordinators"
            description="Invite faculty Coordinators (scoped by department or batch) or Additional TPOs (full institutional authority)."
            actions={
              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                <Button
                  variant="secondary"
                  className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                  onClick={() => setActiveView("ownership")}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Primary Ownership
                  {pendingTransfer && <span className="w-2 h-2 rounded-full bg-amber-500" aria-label="Pending transfer" />}
                </Button>
                <Button
                  className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                  onClick={() => setActiveView("invite")}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Invite Staff
                </Button>
              </div>
            }
          />

          <FeedbackBanners error={error} notice={notice} />

          <Tabs
            activeId={tab}
            onChange={setTab}
            items={[
              { id: "members", label: "Active Staff", count: members.length },
              { id: "pending", label: "Pending Invitations", count: pending.length },
            ]}
          />

          {tab === "members" && (
            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
                  <div className="relative flex-1 sm:max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search staff name or email..."
                      className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-md text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                    />
                  </div>
                  <select
                    value={roleFilter}
                    onChange={(e) => setRoleFilter(e.target.value as "all" | "tpo" | "coordinator")}
                    aria-label="Filter staff by role"
                    className="w-full sm:w-44 px-3 py-1.5 border border-slate-300 rounded-md text-sm bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
                  >
                    <option value="all">All Roles</option>
                    <option value="tpo">TPOs Only</option>
                    <option value="coordinator">Coordinators Only</option>
                  </select>
                </div>
                <span className="text-xs text-slate-500 shrink-0 tabular-nums">
                  {filteredMembers.length} of {members.length} shown
                </span>
              </div>

              {loading && members.length === 0 ? (
                <div className="p-4">
                  <LoadingCard label="Loading staff & coordinators..." rows={4} />
                </div>
              ) : filteredMembers.length === 0 ? (
                <EmptyState
                  title={members.length === 0 ? "No staff members found" : "No matching staff members"}
                  description={
                    members.length === 0
                      ? "Invite faculty Coordinators or Additional TPOs to share placement operations."
                      : "Try clearing the search query or changing the role filter."
                  }
                  action={
                    members.length === 0 ? (
                      <Button onClick={() => setActiveView("invite")}>
                        <UserPlus className="w-4 h-4" />
                        Invite Staff Member
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="overflow-hidden md:overflow-x-auto">
                  <table className="w-full text-left text-sm block md:table">
                    <thead className="hidden md:table-header-group bg-slate-50/80 border-b border-slate-200 text-xs text-slate-500 uppercase">
                      <tr>
                        <th className="px-4 py-3 font-medium">Staff Member</th>
                        <th className="px-4 py-3 font-medium">Role &amp; Assigned Scope</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="block md:table-row-group divide-y divide-slate-200 md:divide-slate-100">
                      {filteredMembers.map((m) => (
                        <tr
                          key={m.membershipId}
                          className="block md:table-row p-4 md:p-0 space-y-3 md:space-y-0 hover:bg-slate-50/75 transition-colors"
                        >
                          <td className="block md:table-cell p-0 md:px-4 md:py-3.5">
                            <div className="flex items-center gap-3 min-w-0">
                              <MonogramAvatar name={m.fullName} size="sm" />
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate">{m.fullName}</div>
                                <div className="text-xs text-slate-500 truncate">{m.email}</div>
                              </div>
                            </div>
                          </td>
                          <td className="block md:table-cell p-0 md:px-4 md:py-3.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={m.isPrimaryOwner ? "info" : "neutral"}>
                                {m.isPrimaryOwner ? "Primary TPO" : m.role === "tpo" ? "Additional TPO" : "Coordinator"}
                              </Badge>
                              {m.role === "coordinator" && m.scopes.length > 0 && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-xs text-slate-600">
                                  {m.scopes.map((s) => resolveScopeLabel(s)).join(" • ")}
                                </span>
                              )}
                            </div>
                            {m.role === "tpo" ? (
                              <div className="text-xs text-slate-500 mt-1">Full institutional placement authority</div>
                            ) : (
                              m.scopes.length === 0 && (
                                <div className="text-xs text-amber-700 mt-1">No scope assigned yet</div>
                              )
                            )}
                          </td>
                          <td className="inline-block md:table-cell p-0 md:px-4 md:py-3.5">
                            <StatusDot tone={m.status === "active" ? "success" : "danger"}>
                              {formatLabel(m.status)}
                            </StatusDot>
                          </td>
                          <td className="flex md:table-cell items-center justify-end gap-2 pt-2.5 border-t border-slate-100 md:border-t-0 md:pt-3.5 md:px-4 md:py-3.5 md:text-right">
                            {m.isPrimaryOwner ? (
                              <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                <Lock className="w-3.5 h-3.5" />
                                Protected owner
                              </span>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-2">
                                {m.role === "coordinator" && (
                                  <Button
                                    variant="secondary"
                                    disabled={busy !== null}
                                    onClick={() => openEditScope(m)}
                                    className="px-2.5 py-1.5 sm:py-1.5 text-xs whitespace-nowrap"
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                    Edit Scope
                                  </Button>
                                )}
                                <Button
                                  variant={m.status === "active" ? "danger" : "secondary"}
                                  disabled={busy !== null}
                                  onClick={() => toggleStatus(m)}
                                  className="px-2.5 py-1.5 sm:py-1.5 text-xs whitespace-nowrap"
                                >
                                  {m.status === "active" ? "Suspend" : "Activate"}
                                </Button>
                              </div>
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

          {tab === "pending" && (
            <Card className="overflow-hidden">
              {pending.length === 0 ? (
                <EmptyState
                  title="No pending staff invitations"
                  description="Unaccepted staff setup links will appear here."
                  action={
                    <Button onClick={() => setActiveView("invite")}>
                      <UserPlus className="w-4 h-4" />
                      Invite Staff Member
                    </Button>
                  }
                />
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {pending.map((p) => (
                    <li key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                          <Mail className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-900 truncate">{p.email}</span>
                            <Badge tone="neutral">{p.role.toUpperCase()}</Badge>
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">Expires {formatDate(p.expiresAt)}</div>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() => handleResendInvite(p.id, p.email)}
                        className="px-3 py-1.5 sm:py-1.5 text-xs whitespace-nowrap shrink-0"
                      >
                        {busy === `resend-${p.id}` ? "Resending..." : "Resend Invite"}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </>
      )}

      <SlideOverDrawer
        open={editingMember !== null}
        onClose={() => setEditingMember(null)}
        title="Update Coordinator Scope"
        subtitle={editingMember ? `${editingMember.fullName} • ${editingMember.email}` : undefined}
        headerExtra={editingMember ? <Badge tone="neutral">Coordinator</Badge> : undefined}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setEditingMember(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="edit-coordinator-scope-form"
              disabled={busy !== null || !editScopeTargetId}
            >
              {editingMember && busy === `scope-${editingMember.membershipId}` ? "Saving..." : "Save Scope"}
            </Button>
          </>
        }
      >
        <form id="edit-coordinator-scope-form" onSubmit={handleSaveScopes} className="space-y-4">
          <p className="text-sm text-slate-600">
            Choose the department or graduation batch this coordinator is authorized to manage.
          </p>
          <div>
            <FieldLabel>Scope Type</FieldLabel>
            <select
              value={editScopeType}
              onChange={(e) => {
                setEditScopeType(e.target.value as "department" | "batch");
                setEditScopeTargetId("");
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
            >
              <option value="department">Department</option>
              <option value="batch">Graduation Batch</option>
            </select>
          </div>
          <div>
            <FieldLabel>{editScopeType === "department" ? "Department" : "Graduation Batch"}</FieldLabel>
            <select
              required
              value={editScopeTargetId}
              onChange={(e) => setEditScopeTargetId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
        </form>
      </SlideOverDrawer>
    </WorkspaceLayout>
  );
}
