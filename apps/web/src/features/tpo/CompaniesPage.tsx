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
  PageHeader,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, checkEmailAvailability } from "../../lib/api.js";
import { formatBatchStanding, formatLabel } from "../../lib/format.js";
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

interface BatchOpt {
  id: string;
  label: string;
  graduationYear: number;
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

function parseSkills(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 30);
}

export function CompaniesPage() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [recruiters, setRecruiters] = useState<RecruiterRow[]>([]);
  const [batches, setBatches] = useState<BatchOpt[]>([]);
  const [drives, setDrives] = useState<DriveOpt[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");
  const [tab, setTab] = useState<"overview" | "add-company" | "invite-recruiter">("overview");

  const [createInitialDrive, setCreateInitialDrive] = useState(true);
  const [inviteHrNow, setInviteHrNow] = useState(false);
  const [hrEmail, setHrEmail] = useState("");
  const [recruiterEmail, setRecruiterEmail] = useState("");
  const [skillsInput, setSkillsInput] = useState("Data Structures, TypeScript, SQL");
  const [selectedAutoDriveId, setSelectedAutoDriveId] = useState("");
  const hrEmailCheck = useEmailAvailability(hrEmail, tab === "add-company" && inviteHrNow);
  const recruiterEmailCheck = useEmailAvailability(recruiterEmail, tab === "invite-recruiter");
  const { error, notice, busy, setBusy, showError, showNotice } = useActionFeedback();

  const load = useCallback(() => {
    Promise.all([
      apiRequest<{ data: CompanyRow[] }>("/api/v1/companies"),
      apiRequest<{ data: RecruiterRow[] }>("/api/v1/companies/recruiters"),
      apiRequest<{ data: BatchOpt[] }>("/api/v1/org/batches"),
      apiRequest<{ data: DriveOpt[] }>("/api/v1/drives"),
    ])
      .then(([c, r, b, d]) => {
        setCompanies(c.data);
        setRecruiters(r.data);
        setBatches(b.data);
        setDrives(d.data);
        setSelectedCompanyId((prev) => prev || c.data[0]?.id || "");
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
    const fd = new FormData(form);
    const hrEmailValue = String(fd.get("hr_email") || "").trim();
    if (inviteHrNow && hrEmailCheck.isBlocked && hrEmailCheck.conflictMessage) {
      showError(new Error(hrEmailCheck.conflictMessage), hrEmailCheck.conflictMessage);
      return;
    }
    setBusy("company");
    try {
      if (inviteHrNow && hrEmailValue) {
        const precheck = await checkEmailAvailability(hrEmailValue);
        if (!precheck.data.available && precheck.data.conflict) {
          throw new Error(precheck.data.conflict.message);
        }
      }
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

      const createdCompanyId = companyRes.data.id;
      const messages: string[] = [`Company "${companyRes.data.name}" registered.`];
      let createdDriveId: string | null = null;

      if (createInitialDrive) {
        const targetBatchId = String(fd.get("target_batch_id") || "");
        const title = String(fd.get("drive_title") || "").trim();
        if (!title) {
          throw new Error("Company created, but Role Title is required to create the initial drive.");
        }

        const driveRes = await apiRequest<{ data: { drive: { id: string } } }>("/api/v1/drives", {
          method: "POST",
          body: JSON.stringify({
            company_id: createdCompanyId,
            allowed_batch_ids: targetBatchId ? [targetBatchId] : [],
            title,
            job_type: String(fd.get("job_type") || "full_time"),
            work_mode: String(fd.get("work_mode") || "onsite"),
            location: String(fd.get("location") || "") || undefined,
            ctc_min: fd.get("ctc_min") ? Number(fd.get("ctc_min")) : undefined,
            ctc_max: fd.get("ctc_max") ? Number(fd.get("ctc_max")) : undefined,
            stipend_monthly: fd.get("stipend_monthly") ? Number(fd.get("stipend_monthly")) : undefined,
            compensation_details: String(fd.get("compensation_details") || "") || undefined,
            required_skills: parseSkills(skillsInput),
            jd_markdown: String(fd.get("jd_markdown") || "") || undefined,
            drive_date: String(fd.get("drive_date") || "") || undefined,
            registration_end_at: String(fd.get("registration_end_at") || "") || undefined,
            min_cgpa: Number(fd.get("min_cgpa") || 0),
            max_active_backlogs: Number(fd.get("max_active_backlogs") || 0),
          }),
        });
        createdDriveId = driveRes.data.drive.id;
        messages.push(`Draft drive "${title}" added (preview eligibility & publish in Drives & Offers).`);
      }

      if (inviteHrNow) {
        const hrName = String(fd.get("hr_name") || "").trim();
        const hrEmail = String(fd.get("hr_email") || "").trim();
        if (hrName && hrEmail) {
          const recRes = await apiRequest<{ data: { activation_path: string; email_delivery: { status: string } } }>(
            "/api/v1/companies/recruiters/invite",
            {
              method: "POST",
              body: JSON.stringify({
                company_id: createdCompanyId,
                full_name: hrName,
                email: hrEmail,
                designation: String(fd.get("hr_designation") || "") || undefined,
                invite_date: String(fd.get("hr_invite_date") || "") || undefined,
                auto_assign_drive_ids: createdDriveId ? [createdDriveId] : [],
              }),
            }
          );
          messages.push(
            `HR invited (${recRes.data.email_delivery.status}). Activation link: ${window.location.origin}${recRes.data.activation_path}`
          );
        }
      }

      form.reset();
      setHrEmail("");
      showNotice(messages.join(" "));
      load();
      setTab("overview");
    } catch (err) {
      showError(err, "Failed to save company onboarding workflow.");
      load();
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
          invite_date: String(fd.get("invite_date") || "") || undefined,
          auto_assign_drive_ids: selectedAutoDriveId ? [selectedAutoDriveId] : [],
        }),
      });
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Invitation email sent." : `Email ${res.data.email_delivery.status}.`;
      showNotice(`Recruiter authorized. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
      form.reset();
      setRecruiterEmail("");
      setSelectedAutoDriveId("");
      load();
      setTab("overview");
    } catch (err) {
      showError(err, "Failed to invite recruiter.");
    } finally {
      setBusy(null);
    }
  }

  const skillTags = parseSkills(skillsInput);

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Companies & Recruiters"
        description="Register hiring partners with JD, required skills, salary/stipend variations, drive dates, and optional HR invitations."
      />

      <FeedbackBanners error={error} notice={notice} />

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "overview", label: "Companies & Recruiters", count: companies.length + recruiters.length },
          { id: "add-company", label: "Register Company & Role" },
          { id: "invite-recruiter", label: "Invite Recruiter" },
        ]}
      />

      {tab === "overview" && (() => {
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
                  <EmptyState title="No companies registered yet" description="Add your first hiring partner to create placement drives." />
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
                          <div className="flex items-center gap-2">
                            <Badge tone={active ? "info" : "neutral"}>{c.drives_count} drives</Badge>
                          </div>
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
                    <Link
                      to={`/tpo/drives?newForCompany=${selectedCompany.id}`}
                      className="inline-flex items-center px-3 py-1.5 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800"
                    >
                      + New Drive for {selectedCompany.name}
                    </Link>
                    <Button variant="secondary" onClick={() => setTab("invite-recruiter")}>
                      Invite HR
                    </Button>
                  </div>
                </div>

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
                        to launch one.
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
      })()}

      {tab === "add-company" && (
        <Card className="p-6 max-w-3xl">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Register Hiring Partner</h2>
          <form onSubmit={handleCreateCompany} className="space-y-5">
            <div className="space-y-3.5">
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
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createInitialDrive}
                  onChange={(e) => setCreateInitialDrive(e.target.checked)}
                />
                Include Role JD, Required Skills, Salary / Stipend Variations &amp; Drive Date (recommended)
              </label>

              {createInitialDrive && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <FieldLabel>Role / Opening Title</FieldLabel>
                      <Input name="drive_title" required={createInitialDrive} placeholder="Software Engineer — Full Stack" />
                    </div>
                    <div>
                      <FieldLabel>Target Grad Batch / Year</FieldLabel>
                      <select
                        name="target_batch_id"
                        defaultValue=""
                        className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white"
                      >
                        <option value="">All Batches (Open to all eligible cohorts)</option>
                        {batches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label} — {formatBatchStanding(b.graduationYear)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>Employment Variation</FieldLabel>
                      <select name="job_type" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                        <option value="full_time">Full Time (FTE)</option>
                        <option value="internship">Internship Only</option>
                        <option value="internship_plus_ppo">Internship + PPO</option>
                        <option value="ppo">Direct PPO</option>
                        <option value="trainee">Trainee / Graduate Engineer</option>
                        <option value="contract_to_hire">Contract to Hire</option>
                        <option value="part_time">Part Time</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Work Mode</FieldLabel>
                      <select name="work_mode" className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white">
                        <option value="onsite">Onsite</option>
                        <option value="hybrid">Hybrid</option>
                        <option value="remote">Remote</option>
                      </select>
                    </div>
                    <div>
                      <FieldLabel>Location</FieldLabel>
                      <Input name="location" placeholder="Bengaluru / Hyderabad" />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>Min CTC (INR / year)</FieldLabel>
                      <Input name="ctc_min" type="number" min="0" placeholder="800000" />
                    </div>
                    <div>
                      <FieldLabel>Max CTC (INR / year)</FieldLabel>
                      <Input name="ctc_max" type="number" min="0" placeholder="1400000" />
                    </div>
                    <div>
                      <FieldLabel>Monthly Stipend (INR)</FieldLabel>
                      <Input name="stipend_monthly" type="number" min="0" placeholder="45000" />
                    </div>
                  </div>

                  <div>
                    <FieldLabel>Compensation &amp; Variation Notes (PPO, variable pay, bond, relocation)</FieldLabel>
                    <Input
                      name="compensation_details"
                      placeholder="e.g. Rs. 45,000/mo during 6-month internship; 12–14 LPA post-PPO conversion, zero bond"
                    />
                  </div>

                  <div>
                    <FieldLabel>Required Skills (comma-separated)</FieldLabel>
                    <Input
                      value={skillsInput}
                      onChange={(e) => setSkillsInput(e.target.value)}
                      placeholder="React, TypeScript, Node.js, PostgreSQL, DSA"
                    />
                    {skillTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {skillTags.map((sk) => (
                          <Badge key={sk} tone="info">
                            {sk}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <FieldLabel>Job Description (JD)</FieldLabel>
                    <textarea
                      name="jd_markdown"
                      rows={3}
                      placeholder="Outline role responsibilities, tech stack, assessment pattern, and growth path..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <FieldLabel>Min CGPA</FieldLabel>
                      <Input name="min_cgpa" type="number" step="0.01" min="0" max="10" defaultValue="7.0" />
                    </div>
                    <div>
                      <FieldLabel>Max Backlogs</FieldLabel>
                      <Input name="max_active_backlogs" type="number" min="0" max="20" defaultValue="0" />
                    </div>
                    <div>
                      <FieldLabel>Registration Closes</FieldLabel>
                      <Input name="registration_end_at" type="datetime-local" />
                    </div>
                    <div>
                      <FieldLabel>Campus Drive Date</FieldLabel>
                      <Input name="drive_date" type="datetime-local" />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-900 cursor-pointer">
                <input type="checkbox" checked={inviteHrNow} onChange={(e) => setInviteHrNow(e.target.checked)} />
                Optionally invite Company HR / Recruiter now (with invite date)
              </label>

              {inviteHrNow && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <FieldLabel>HR / Recruiter Name</FieldLabel>
                    <Input name="hr_name" required={inviteHrNow} placeholder="Rohan Kulkarni" />
                  </div>
                  <div>
                    <FieldLabel>Work Email</FieldLabel>
                    <Input
                      name="hr_email"
                      type="email"
                      required={inviteHrNow}
                      value={hrEmail}
                      onChange={(e) => setHrEmail(e.target.value)}
                      placeholder="rohan@company.com"
                    />
                    {hrEmailCheck.checking && (
                      <p className="text-xs text-slate-500 mt-1">Checking email availability...</p>
                    )}
                    {hrEmailCheck.conflictMessage && (
                      <p className="text-xs text-rose-700 font-medium mt-1">{hrEmailCheck.conflictMessage}</p>
                    )}
                  </div>
                  <div>
                    <FieldLabel>Designation</FieldLabel>
                    <Input name="hr_designation" placeholder="Campus Talent Lead" />
                  </div>
                  <div>
                    <FieldLabel>Invite / Campus Visit Date</FieldLabel>
                    <Input name="hr_invite_date" type="date" />
                  </div>
                </div>
              )}
            </div>

            <Button type="submit" disabled={busy !== null || (inviteHrNow && hrEmailCheck.isBlocked)}>
              {busy === "company"
                ? "Saving Company Onboarding..."
                : createInitialDrive && inviteHrNow
                  ? "Register Company, Create Drive & Invite HR"
                  : createInitialDrive
                    ? "Register Company & Create Drive"
                    : "Add Company"}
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
