import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FeedbackBanners,
  FieldLabel,
  Input,
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest } from "../../lib/api.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface CompanyRow {
  id: string;
  name: string;
  sector: string | null;
  tier: string;
  website: string | null;
  drives_count: number;
}

interface RecruiterRow {
  recruiterId: string;
  fullName: string;
  email: string;
  designation: string | null;
  companyName: string;
  membershipStatus: string;
  assigned_drives_count: number;
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [recruiters, setRecruiters] = useState<RecruiterRow[]>([]);
  const [tab, setTab] = useState<"overview" | "add-company" | "invite-recruiter">("overview");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: CompanyRow[] }>("/api/v1/companies"),
      apiRequest<{ data: RecruiterRow[] }>("/api/v1/companies/recruiters"),
    ])
      .then(([c, r]) => {
        setCompanies(c.data);
        setRecruiters(r.data);
      })
      .catch((err) => showError(err, "Failed to load companies."));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateCompany(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy("company");
    const fd = new FormData(form);
    try {
      await apiRequest("/api/v1/companies", {
        method: "POST",
        body: JSON.stringify({
          name: String(fd.get("name")),
          sector: String(fd.get("sector") || ""),
          tier: String(fd.get("tier") || "Product"),
          website: String(fd.get("website") || ""),
        }),
      });
      form.reset();
      showNotice("Company registered.");
      load();
      setTab("overview");
    } catch (err) {
      showError(err, "Failed to create company.");
    } finally {
      setBusy(null);
    }
  }

  async function handleInviteRecruiter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy("recruiter");
    const fd = new FormData(form);
    try {
      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string } };
      }>("/api/v1/companies/recruiters/invite", {
        method: "POST",
        body: JSON.stringify({
          company_id: String(fd.get("company_id")),
          full_name: String(fd.get("full_name")),
          email: String(fd.get("email")),
          designation: String(fd.get("designation") || ""),
        }),
      });
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Invitation email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`Recruiter authorized. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
      form.reset();
      load();
      setTab("overview");
    } catch (err) {
      showError(err, "Failed to invite recruiter.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Companies & Recruiters"
        description="Register hiring partners and issue TPO-authorized recruiter accounts (external recruiters see only assigned drives)."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "overview", label: "Companies & Recruiters", count: companies.length + recruiters.length },
          { id: "add-company", label: "Register Company" },
          { id: "invite-recruiter", label: "Invite Recruiter" },
        ]}
      />

      {tab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Partner Companies ({companies.length})</h2>
              <Button variant="secondary" onClick={() => setTab("add-company")}>
                + Add Company
              </Button>
            </div>
            {companies.length === 0 ? (
              <EmptyState title="No companies registered yet" description="Add your first hiring partner to create placement drives." />
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {companies.map((c) => (
                  <div key={c.id} className="px-4 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-slate-900">{c.name}</div>
                      <div className="text-xs text-slate-500">
                        {c.tier}
                        {c.sector ? ` • ${c.sector}` : ""}
                      </div>
                    </div>
                    <Badge tone="neutral">{c.drives_count} drives</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Authorized Recruiters ({recruiters.length})</h2>
              <Button variant="secondary" onClick={() => setTab("invite-recruiter")}>
                + Invite Recruiter
              </Button>
            </div>
            {recruiters.length === 0 ? (
              <EmptyState title="No recruiters invited yet" description="Invite company representatives and assign them to specific drives." />
            ) : (
              <div className="divide-y divide-slate-100 text-sm">
                {recruiters.map((r) => (
                  <div key={r.recruiterId} className="px-4 py-3 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-slate-900">{r.fullName}</div>
                      <div className="text-xs text-slate-500">
                        {r.companyName} &bull; {r.email}
                      </div>
                    </div>
                    <Badge tone="info">{r.assigned_drives_count} assigned</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "add-company" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Register Hiring Company</h2>
          <form onSubmit={handleCreateCompany} className="space-y-3.5">
            <div>
              <FieldLabel>Company Name</FieldLabel>
              <Input name="name" required placeholder="Acme Systems Pvt Ltd" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Sector</FieldLabel>
                <Input name="sector" placeholder="Software / SaaS" />
              </div>
              <div>
                <FieldLabel>Company Tier</FieldLabel>
                <select name="tier" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                  <option value="Product">Product</option>
                  <option value="IT Services">IT Services</option>
                  <option value="Core">Core</option>
                  <option value="Startup">Startup</option>
                  <option value="Analytics">Analytics</option>
                  <option value="PSU">PSU</option>
                </select>
              </div>
            </div>
            <div>
              <FieldLabel>Website (optional)</FieldLabel>
              <Input name="website" type="url" placeholder="https://example.com" />
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === "company" ? "Adding Company..." : "Add Company"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "invite-recruiter" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Invite Partner Recruiter</h2>
          <form onSubmit={handleInviteRecruiter} className="space-y-3.5">
            <div>
              <FieldLabel>Company</FieldLabel>
              <select
                name="company_id"
                required
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Select company...</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Recruiter Name</FieldLabel>
                <Input name="full_name" required placeholder="Rohan Kulkarni" />
              </div>
              <div>
                <FieldLabel>Designation</FieldLabel>
                <Input name="designation" placeholder="Campus Lead" />
              </div>
            </div>
            <div>
              <FieldLabel>Work Email</FieldLabel>
              <Input name="email" type="email" required placeholder="rohan@company.com" />
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === "recruiter" ? "Sending Invite..." : "Authorize & Email Recruiter"}
            </Button>
          </form>
        </Card>
      )}
    </WorkspaceLayout>
  );
}
