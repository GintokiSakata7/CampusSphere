import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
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
import { apiRequest, checkEmailAvailability } from "../../lib/api.js";
import { formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./TpoDashboard.js";

interface CompanyRow {
  id: string;
  name: string;
  sector: string | null;
  tier: string;
  website: string | null;
  notes?: string | null;
  drives_count: number;
}

interface RecruiterRow {
  recruiterId: string;
  fullName: string;
  email: string;
  designation: string | null;
  companyName: string;
  companyId?: string;
  membershipStatus: string;
  assigned_drives_count: number;
}

interface DriveOpt {
  id: string;
  companyId?: string;
  title: string;
  company_name: string;
  status?: string;
  applicants_count?: number;
  eligible_count?: number;
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [recruiters, setRecruiters] = useState<RecruiterRow[]>([]);
  const [drives, setDrives] = useState<DriveOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");
  const [tab, setTab] = useState<"overview" | "add-company" | "invite-recruiter">("overview");

  // Invite Recruiter form state (supports picking an existing company OR typing a new company manually)
  const [recCompanyMode, setRecCompanyMode] = useState<"existing" | "manual">("existing");
  const [recCompanyId, setRecCompanyId] = useState("");
  const [recCompanyName, setRecCompanyName] = useState("");
  const [recCompanyTier, setRecCompanyTier] = useState("Product");
  const [recruiterEmail, setRecruiterEmail] = useState("");
  const [selectedAutoDriveId, setSelectedAutoDriveId] = useState("");
  const recruiterEmailCheck = useEmailAvailability(recruiterEmail, tab === "invite-recruiter");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  // Inline Edit Company state
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [editCompName, setEditCompName] = useState("");
  const [editCompSector, setEditCompSector] = useState("");
  const [editCompTier, setEditCompTier] = useState("Product");
  const [editCompWebsite, setEditCompWebsite] = useState("");
  const [editCompNotes, setEditCompNotes] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{ data: CompanyRow[] }>("/api/v1/companies"),
      apiRequest<{ data: RecruiterRow[] }>("/api/v1/companies/recruiters"),
      apiRequest<{ data: DriveOpt[] }>("/api/v1/drives"),
    ])
      .then(([c, r, d]) => {
        const companyList = Array.isArray(c.data) ? c.data : [];
        setCompanies(companyList);
        setRecruiters(Array.isArray(r.data) ? r.data : []);
        setDrives(Array.isArray(d.data) ? d.data : []);
        setSelectedCompanyId((prev) => prev || companyList[0]?.id || "");
        setRecCompanyId((prev) => prev || companyList[0]?.id || "");
        if (companyList.length === 0) {
          setRecCompanyMode("manual");
        }
      })
      .catch((err) => showError(err, "Failed to load companies."))
      .finally(() => setLoading(false));
  }, [showError]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateCompany(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    setBusy("company");
    try {
      const companyRes = await apiRequest<{ data: { id: string; name: string } }>("/api/v1/companies", {
        method: "POST",
        body: JSON.stringify({
          name: String(fd.get("name")),
          sector: String(fd.get("sector") || ""),
          tier: String(fd.get("tier") || "Product"),
          website: String(fd.get("website") || ""),
          notes: String(fd.get("notes") || "") || undefined,
        }),
      });
      form.reset();
      setSelectedCompanyId(companyRes.data.id);
      setRecCompanyId(companyRes.data.id);
      setRecCompanyMode("existing");
      showNotice(`Partner company "${companyRes.data.name}" registered. Use "+ New Drive" to launch drives for them anytime.`);
      load();
      setTab("overview");
    } catch (err) {
      showError(err, "Failed to save company.");
    } finally {
      setBusy(null);
    }
  }

  function startEditCompany(c: CompanyRow) {
    setEditingCompanyId(c.id);
    setEditCompName(c.name);
    setEditCompSector(c.sector ?? "");
    setEditCompTier(c.tier || "Product");
    setEditCompWebsite(c.website ?? "");
    setEditCompNotes(c.notes ?? "");
  }

  async function handleSaveEditCompany(e: FormEvent) {
    e.preventDefault();
    if (busy || !editingCompanyId) return;
    setBusy("edit-company");
    try {
      await apiRequest(`/api/v1/companies/${editingCompanyId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editCompName.trim(),
          sector: editCompSector.trim(),
          tier: editCompTier,
          website: editCompWebsite.trim(),
          notes: editCompNotes.trim(),
        }),
      });
      showNotice(`Updated "${editCompName.trim()}".`);
      setEditingCompanyId(null);
      load();
    } catch (err) {
      showError(err, "Failed to update company.");
    } finally {
      setBusy(null);
    }
  }

  async function handleInviteRecruiter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (recruiterEmailCheck.isBlocked && recruiterEmailCheck.conflictMessage) {
      showError(new Error(recruiterEmailCheck.conflictMessage), recruiterEmailCheck.conflictMessage);
      return;
    }
    const form = e.currentTarget;
    const fd = new FormData(form);
    const emailVal = String(fd.get("email") || "").trim();
    if (recCompanyMode === "existing" && !recCompanyId) {
      showError(new Error("Select a company or switch to Type New Company."), "Select a company first.");
      return;
    }
    if (recCompanyMode === "manual" && recCompanyName.trim().length < 2) {
      showError(new Error("Enter a valid company name."), "Enter a valid company name.");
      return;
    }

    setBusy("recruiter");
    try {
      if (emailVal) {
        const precheck = await checkEmailAvailability(emailVal);
        if (!precheck.data.available && precheck.data.conflict) {
          throw new Error(precheck.data.conflict.message);
        }
      }

      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string } };
      }>("/api/v1/companies/recruiters/invite", {
        method: "POST",
        body: JSON.stringify({
          ...(recCompanyMode === "existing"
            ? { company_id: recCompanyId }
            : { company_name: recCompanyName.trim(), company_tier: recCompanyTier }),
          full_name: String(fd.get("full_name")),
          email: emailVal,
          designation: String(fd.get("designation") || ""),
          invite_date: String(fd.get("invite_date") || "") || undefined,
          auto_assign_drive_ids: selectedAutoDriveId ? [selectedAutoDriveId] : [],
        }),
      });
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Invitation email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`Recruiter authorized. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
      form.reset();
      setRecruiterEmail("");
      setRecCompanyName("");
      setSelectedAutoDriveId("");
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
        description="Manage hiring partner profiles and HR contacts. Add role-specific JDs, packages, and batches when creating each placement drive."
        actions={
          <Link
            to="/tpo/drives?tab=create"
            className="inline-flex items-center px-3.5 py-2 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800"
          >
            + Add Placement Drive
          </Link>
        }
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "overview", label: "Companies & Recruiters", count: companies.length + recruiters.length },
          { id: "add-company", label: "Add Company" },
          { id: "invite-recruiter", label: "Invite Recruiter" },
        ]}
      />

      {tab === "overview" && (loading && companies.length === 0 && recruiters.length === 0 ? (
        <LoadingCard label="Loading companies & recruiters..." />
      ) : (() => {
        const selectedCompany = companies.find((c) => c.id === selectedCompanyId) ?? companies[0] ?? null;
        const companyDrives = selectedCompany
          ? drives.filter((d) => d.companyId === selectedCompany.id || d.company_name === selectedCompany.name)
          : [];
        const companyRecruiters = selectedCompany
          ? recruiters.filter((r) => r.companyId === selectedCompany.id || r.companyName === selectedCompany.name)
          : [];

        return (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Partner Companies ({companies.length})</h2>
                  <Button variant="secondary" onClick={() => setTab("add-company")}>
                    + Add Company
                  </Button>
                </div>
                {companies.length === 0 ? (
                  <EmptyState
                    title="No companies registered yet"
                    description="Add a hiring partner here or type any new company name directly when adding a drive."
                  />
                ) : (
                  <div className="divide-y divide-slate-100 text-sm">
                    {companies.map((c) => {
                      const active = selectedCompany?.id === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCompanyId(c.id)}
                          className={`w-full text-left px-4 py-3 flex items-center justify-between cursor-pointer transition ${
                            active ? "bg-slate-100/90" : "hover:bg-slate-50"
                          }`}
                        >
                          <div>
                            <div className="font-medium text-slate-900">{c.name}</div>
                            <div className="text-xs text-slate-500">
                              {c.tier}
                              {c.sector ? ` • ${c.sector}` : ""}
                            </div>
                          </div>
                          <Badge tone={active ? "info" : "neutral"}>{c.drives_count} drives</Badge>
                        </button>
                      );
                    })}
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
                  <EmptyState
                    title="No recruiters invited yet"
                    description="Invite HR contacts for any company (existing or typed manually) and assign them to drives."
                  />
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

            {selectedCompany && (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-slate-900">{selectedCompany.name}</h3>
                      <Badge tone="neutral">{selectedCompany.tier}</Badge>
                      {selectedCompany.sector && <Badge tone="info">{selectedCompany.sector}</Badge>}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                      {selectedCompany.website && (
                        <a
                          href={selectedCompany.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-900 underline"
                        >
                          {selectedCompany.website}
                        </a>
                      )}
                      {selectedCompany.notes && <span>{selectedCompany.notes}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      disabled={busy !== null}
                      onClick={() =>
                        editingCompanyId === selectedCompany.id ? setEditingCompanyId(null) : startEditCompany(selectedCompany)
                      }
                    >
                      {editingCompanyId === selectedCompany.id ? "Close Editor" : "Edit Company"}
                    </Button>
                    <Link
                      to={`/tpo/drives?newForCompany=${selectedCompany.id}`}
                      className="inline-flex items-center px-3 py-1.5 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800"
                    >
                      + New Drive for {selectedCompany.name}
                    </Link>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setRecCompanyMode("existing");
                        setRecCompanyId(selectedCompany.id);
                        setTab("invite-recruiter");
                      }}
                    >
                      Invite HR
                    </Button>
                  </div>
                </div>

                {editingCompanyId === selectedCompany.id && (
                  <form onSubmit={handleSaveEditCompany} className="p-4 rounded-md bg-slate-50 border border-slate-300 space-y-3">
                    <div className="text-xs font-semibold text-slate-900">Edit Company Details</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <FieldLabel>Company Name</FieldLabel>
                        <Input required value={editCompName} onChange={(e) => setEditCompName(e.target.value)} />
                      </div>
                      <div>
                        <FieldLabel>Tier</FieldLabel>
                        <select
                          value={editCompTier}
                          onChange={(e) => setEditCompTier(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                        >
                          <option value="Product">Product</option>
                          <option value="IT Services">IT Services</option>
                          <option value="Core">Core</option>
                          <option value="Startup">Startup</option>
                          <option value="Analytics">Analytics</option>
                          <option value="PSU">PSU</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <FieldLabel>Sector</FieldLabel>
                        <Input value={editCompSector} onChange={(e) => setEditCompSector(e.target.value)} />
                      </div>
                      <div>
                        <FieldLabel>Website</FieldLabel>
                        <Input type="url" value={editCompWebsite} onChange={(e) => setEditCompWebsite(e.target.value)} />
                      </div>
                    </div>
                    <div>
                      <FieldLabel>Notes</FieldLabel>
                      <Input value={editCompNotes} onChange={(e) => setEditCompNotes(e.target.value)} />
                    </div>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busy !== null}>
                        {busy === "edit-company" ? "Saving..." : "Save Company"}
                      </Button>
                      <Button type="button" variant="secondary" onClick={() => setEditingCompanyId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="lg:col-span-2 space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Drives for {selectedCompany.name} ({companyDrives.length})
                    </div>
                    {companyDrives.length === 0 ? (
                      <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        No drives created for {selectedCompany.name} yet. Click{" "}
                        <Link to={`/tpo/drives?newForCompany=${selectedCompany.id}`} className="text-blue-900 font-medium underline">
                          + New Drive
                        </Link>{" "}
                        to configure a role, package, and eligibility criteria.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {companyDrives.map((d) => (
                          <div key={d.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                            <div>
                              <div className="font-medium text-slate-900">{d.title}</div>
                              <div className="text-xs text-slate-500">
                                {d.status ? formatLabel(d.status) : "Drive"} &bull; {d.eligible_count ?? 0} eligible &bull;{" "}
                                {d.applicants_count ?? 0} applied
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Link
                                to={`/tpo/drives?driveId=${d.id}&tab=forms-sheets`}
                                className="px-2.5 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                Forms &amp; Sheets
                              </Link>
                              <Link
                                to={`/tpo/drives?driveId=${d.id}`}
                                className="px-2.5 py-1.5 rounded-md bg-slate-900 text-xs font-medium text-white hover:bg-slate-800"
                              >
                                Manage Drive &rarr;
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Company HRs ({companyRecruiters.length})
                    </div>
                    {companyRecruiters.length === 0 ? (
                      <div className="p-4 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        No HR contacts invited for {selectedCompany.name} yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {companyRecruiters.map((r) => (
                          <div key={r.recruiterId} className="p-3 text-xs">
                            <div className="font-medium text-slate-900">{r.fullName}</div>
                            <div className="text-slate-500">{r.email}</div>
                            <div className="mt-1 flex items-center justify-between text-slate-500">
                              <span>{r.designation || "Recruiter"}</span>
                              <Badge tone={r.membershipStatus === "active" ? "success" : "neutral"}>
                                {formatLabel(r.membershipStatus)}
                              </Badge>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            )}
          </div>
        );
      })())}

      {tab === "add-company" && (
        <Card className="p-6 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-900 mb-1">Add Partner Company</h2>
          <p className="text-xs text-slate-500 mb-4">
            Save basic organization details. Specific roles, salary/stipend variations, JDs, and eligibility criteria are configured per drive in{" "}
            <Link to="/tpo/drives?tab=create" className="text-blue-900 underline font-medium">
              Drives &amp; Offers
            </Link>
            .
          </p>
          <form onSubmit={handleCreateCompany} className="space-y-4">
            <div>
              <FieldLabel>Company Name</FieldLabel>
              <Input name="name" required placeholder="Acme Cloud Systems Pvt Ltd" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <FieldLabel>Sector</FieldLabel>
                <Input name="sector" placeholder="Cloud / SaaS / FinTech" />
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
              <div>
                <FieldLabel>Website (optional)</FieldLabel>
                <Input name="website" type="url" placeholder="https://example.com" />
              </div>
            </div>
            <div>
              <FieldLabel>Company Overview / Notes (optional)</FieldLabel>
              <Input name="notes" placeholder="Campus hiring history, preferred cohorts, bond policies..." />
            </div>
            <Button type="submit" disabled={busy !== null}>
              {busy === "company" ? "Saving..." : "Save Company"}
            </Button>
          </form>
        </Card>
      )}

      {tab === "invite-recruiter" && (
        <Card className="p-6 max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 mb-1">Invite Partner Recruiter</h2>
          <p className="text-xs text-slate-500 mb-4">
            Pick an existing partner company or type a new company name directly—no separate step required.
          </p>
          <form onSubmit={handleInviteRecruiter} className="space-y-4">
            <div className="space-y-2.5 p-3.5 rounded-md bg-slate-50 border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel>Company</FieldLabel>
                {companies.length > 0 && (
                  <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRecCompanyMode("existing")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        recCompanyMode === "existing" ? "bg-slate-900 text-white" : "text-slate-600"
                      }`}
                    >
                      Select Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecCompanyMode("manual")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        recCompanyMode === "manual" ? "bg-slate-900 text-white" : "text-slate-600"
                      }`}
                    >
                      Type New Company
                    </button>
                  </div>
                )}
              </div>

              {recCompanyMode === "existing" && companies.length > 0 ? (
                <select
                  value={recCompanyId}
                  onChange={(e) => setRecCompanyId(e.target.value)}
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
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <Input
                      required
                      value={recCompanyName}
                      onChange={(e) => setRecCompanyName(e.target.value)}
                      placeholder="Type new company name (e.g. Google India)"
                    />
                  </div>
                  <select
                    value={recCompanyTier}
                    onChange={(e) => setRecCompanyTier(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                  >
                    <option value="Product">Product</option>
                    <option value="IT Services">IT Services</option>
                    <option value="Core">Core</option>
                    <option value="Startup">Startup</option>
                    <option value="Analytics">Analytics</option>
                    <option value="PSU">PSU</option>
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Recruiter Name</FieldLabel>
                <Input name="full_name" required placeholder="Rohan Kulkarni" />
              </div>
              <div>
                <FieldLabel>Designation</FieldLabel>
                <Input name="designation" placeholder="Campus Talent Lead" />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Work Email</FieldLabel>
                <Input
                  name="email"
                  type="email"
                  required
                  value={recruiterEmail}
                  onChange={(e) => setRecruiterEmail(e.target.value)}
                  placeholder="rohan@company.com"
                />
                {recruiterEmailCheck.checking && (
                  <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
                )}
                {recruiterEmailCheck.conflictMessage && (
                  <p className="text-xs text-rose-700 font-medium mt-1">{recruiterEmailCheck.conflictMessage}</p>
                )}
              </div>
              <div>
                <FieldLabel>Invite / Visit Date (optional)</FieldLabel>
                <Input name="invite_date" type="date" />
              </div>
            </div>
            <div>
              <FieldLabel>Auto-assign to Drive upon Activation (optional)</FieldLabel>
              <select
                value={selectedAutoDriveId}
                onChange={(e) => setSelectedAutoDriveId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
              >
                <option value="">Assign later manually...</option>
                {drives.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.company_name} — {d.title}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" disabled={busy !== null || recruiterEmailCheck.isBlocked}>
              {busy === "recruiter" ? "Sending Invite..." : "Authorize & Email Recruiter"}
            </Button>
          </form>
        </Card>
      )}
    </WorkspaceLayout>
  );
}
