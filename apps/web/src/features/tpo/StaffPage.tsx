import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, FieldLabel, Input } from "../../components/ui/primitives.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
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
}

export function StaffPage() {
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [pending, setPending] = useState<PendingInvite[]>([]);
  const [departments, setDepartments] = useState<OrgOption[]>([]);
  const [branches, setBranches] = useState<OrgOption[]>([]);
  const [batches, setBatches] = useState<OrgOption[]>([]);

  const [role, setRole] = useState<"tpo" | "coordinator">("coordinator");
  const [scopeType, setScopeType] = useState<"department" | "branch" | "batch">("department");
  const [scopeTargetId, setScopeTargetId] = useState("");
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: { members: StaffMember[]; pending_invitations: PendingInvite[] } }>("/api/v1/staff"),
      apiRequest<{ data: OrgOption[] }>("/api/v1/org/departments"),
      apiRequest<{ data: OrgOption[] }>("/api/v1/org/branches"),
      apiRequest<{ data: OrgOption[] }>("/api/v1/org/batches"),
    ])
      .then(([s, d, br, ba]) => {
        setMembers(s.data.members);
        setPending(s.data.pending_invitations);
        setDepartments(d.data);
        setBranches(br.data);
        setBatches(ba.data);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load staff."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setInviteNotice(null);
    const fd = new FormData(form);

    const scopes =
      role === "coordinator" && scopeTargetId
        ? [
            {
              scope_type: scopeType,
              department_id: scopeType === "department" ? scopeTargetId : null,
              branch_id: scopeType === "branch" ? scopeTargetId : null,
              batch_id: scopeType === "batch" ? scopeTargetId : null,
            },
          ]
        : [];

    try {
      const res = await apiRequest<{ data: { activation_path: string; invitation: { email: string; role: string } } }>(
        "/api/v1/staff/invite",
        {
          method: "POST",
          body: JSON.stringify({
            email: String(fd.get("email")),
            full_name: String(fd.get("full_name")),
            role,
            scopes,
          }),
        }
      );
      setInviteNotice(
        `Invited ${res.data.invitation.email} (${res.data.invitation.role}). Activation URL: ${window.location.origin}${res.data.activation_path}`
      );
      form.reset();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send staff invitation.");
    }
  }

  async function toggleStatus(m: StaffMember) {
    const nextStatus = m.status === "active" ? "suspended" : "active";
    try {
      await apiRequest(`/api/v1/staff/${m.membershipId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update status.");
    }
  }

  const scopeChoices = scopeType === "department" ? departments : scopeType === "branch" ? branches : batches;

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-slate-900">Staff &amp; Coordinator Roles</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Assign placement staff roles. Staff members sign in via the Staff portal and receive the role set here.
        </p>
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {inviteNotice && (
        <div className="mb-4">
          <Alert tone="success">{inviteNotice}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Invite Staff Member</h2>
          <form onSubmit={handleInvite} className="space-y-3">
            <div>
              <FieldLabel>Full Name</FieldLabel>
              <Input name="full_name" required placeholder="Prof. Vikram Nair" />
            </div>
            <div>
              <FieldLabel>Institutional Email</FieldLabel>
              <Input name="email" type="email" required placeholder="vikram@college.edu.in" />
            </div>
            <div>
              <FieldLabel>Assigned Role</FieldLabel>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "tpo" | "coordinator")}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="coordinator">Coordinator (Scoped)</option>
                <option value="tpo">Additional TPO (College-wide)</option>
              </select>
            </div>

            {role === "coordinator" && (
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2.5">
                <div>
                  <FieldLabel>Scope Type</FieldLabel>
                  <select
                    value={scopeType}
                    onChange={(e) => {
                      setScopeType(e.target.value as "department" | "branch" | "batch");
                      setScopeTargetId("");
                    }}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="department">Department</option>
                    <option value="branch">Branch</option>
                    <option value="batch">Batch</option>
                  </select>
                </div>
                <div>
                  <FieldLabel>Assigned {scopeType}</FieldLabel>
                  <select
                    required
                    value={scopeTargetId}
                    onChange={(e) => setScopeTargetId(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="">Select {scopeType}...</option>
                    {scopeChoices.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.code ? `${opt.code} — ${opt.name}` : opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <Button type="submit" className="w-full">
              Create Staff Invitation
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Active Placement Staff ({members.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Staff Member</th>
                  <th className="px-4 py-2.5 font-medium">Role &amp; Scope</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.membershipId}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{m.fullName}</div>
                      <div className="text-xs text-slate-500">{m.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={m.isPrimaryOwner ? "info" : "neutral"}>
                        {m.isPrimaryOwner ? "Primary TPO" : m.role === "tpo" ? "Additional TPO" : "Coordinator"}
                      </Badge>
                      {m.scopes.length > 0 && (
                        <div className="text-xs text-slate-500 mt-1">
                          Scopes: {m.scopes.map((s) => s.scopeType).join(", ")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={m.status === "active" ? "success" : "danger"}>{m.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!m.isPrimaryOwner && (
                        <Button
                          variant={m.status === "active" ? "danger" : "secondary"}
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

          {pending.length > 0 && (
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50">
              <div className="text-xs font-medium text-slate-600 mb-1.5">Pending Staff Invitations</div>
              <ul className="text-xs text-slate-600 space-y-1">
                {pending.map((p) => (
                  <li key={p.id} className="flex justify-between">
                    <span>
                      {p.email} ({p.role})
                    </span>
                    <span className="text-slate-400">Expires {new Date(p.expiresAt).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
