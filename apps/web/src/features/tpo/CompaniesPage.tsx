import { ArrowLeft, Briefcase, Building2, ChevronRight, ExternalLink, FileSpreadsheet, Mail, Pencil, Plus, RefreshCw, Search, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Alert,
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
  StatusDot,
  Tabs,
} from "../../components/ui/primitives.js";
import { useActionFeedback } from "../../hooks/useActionFeedback.js";
import { useEmailAvailability } from "../../hooks/useEmailAvailability.js";
import { WorkspaceLayout } from "../../layouts/WorkspaceLayout.js";
import { apiRequest, apiRequestCached, checkEmailAvailability, peekCachedApiResponse } from "../../lib/api.js";
import { formatBatchStanding, formatLabel } from "../../lib/format.js";
import { TPO_NAV } from "./tpo-nav.js";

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

async function createInitialDriveFromForm(
  companyId: string,
  fd: FormData,
  skillsInput: string
): Promise<{ id: string; title: string }> {
  const targetBatchId = String(fd.get("target_batch_id") || "");
  const title = String(fd.get("drive_title") || "").trim();
  if (!title) {
    throw new Error("Role / Opening Title is required when creating an initial drive.");
  }

  const driveRes = await apiRequest<{ data: { drive: { id: string } } }>("/api/v1/drives", {
    method: "POST",
    body: JSON.stringify({
      company_id: companyId,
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

  return { id: driveRes.data.drive.id, title };
}

function InitialDriveFieldsSection({
  enabled,
  onToggle,
  checkboxLabel,
  batches,
  skillsInput,
  onSkillsChange,
}: {
  enabled: boolean;
  onToggle: (next: boolean) => void;
  checkboxLabel: string;
  batches: BatchOpt[];
  skillsInput: string;
  onSkillsChange: (next: string) => void;
}) {
  const skillTags = parseSkills(skillsInput);
  return (
    <div className="border-t border-slate-200 pt-4 space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium text-[#0A2E2B] cursor-pointer">
        <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
        {checkboxLabel}
      </label>

      {enabled && (
        <div className="p-4 rounded-lg bg-[#F6FAF8] border border-emerald-950/10 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>Role / Opening Title</FieldLabel>
              <Input name="drive_title" required={enabled} placeholder="Software Engineer — Full Stack" />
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
              onChange={(e) => onSkillsChange(e.target.value)}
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
              className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-[#04786E]"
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
  );
}

export function CompaniesPage() {
  const cachedCompanies = peekCachedApiResponse<{ data: CompanyRow[] }>("/api/v1/companies")?.data.data;
  const cachedRecruiters = peekCachedApiResponse<{ data: RecruiterRow[] }>("/api/v1/companies/recruiters")?.data.data;
  const cachedDrives = peekCachedApiResponse<{ data: DriveOpt[] }>("/api/v1/drives")?.data.data;
  const cachedBatches = peekCachedApiResponse<{ data: BatchOpt[] }>("/api/v1/org/batches")?.data.data;

  const [companies, setCompanies] = useState<CompanyRow[]>(() => (Array.isArray(cachedCompanies) ? cachedCompanies : []));
  const [recruiters, setRecruiters] = useState<RecruiterRow[]>(() => (Array.isArray(cachedRecruiters) ? cachedRecruiters : []));
  const [batches, setBatches] = useState<BatchOpt[]>(() => (Array.isArray(cachedBatches) ? cachedBatches : []));
  const [drives, setDrives] = useState<DriveOpt[]>(() => (Array.isArray(cachedDrives) ? cachedDrives : []));
  const [loading, setLoading] = useState(() => !cachedCompanies);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>("");
  const [tab, setTab] = useState<"companies" | "recruiters">("companies");
  const [companyDetailTab, setCompanyDetailTab] = useState<"drives" | "hr">("drives");
  const [search, setSearch] = useState("");
  const [activeView, setActiveView] = useState<"directory" | "company-detail" | "add-company" | "invite-recruiter">("directory");

  // Add Company + optional Initial Drive + optional HR Invite state
  const [createInitialDrive, setCreateInitialDrive] = useState(true);
  const [skillsInput, setSkillsInput] = useState("Data Structures, TypeScript, SQL");
  const [inviteHrNow, setInviteHrNow] = useState(false);
  const [hrEmail, setHrEmail] = useState("");
  const hrEmailCheck = useEmailAvailability(hrEmail, activeView === "add-company" && inviteHrNow);

  // Invite Recruiter form state (supports picking an existing company OR typing a new company manually)
  const [recCompanyMode, setRecCompanyMode] = useState<"existing" | "manual">("existing");
  const [recCompanyId, setRecCompanyId] = useState("");
  const [recCompanyName, setRecCompanyName] = useState("");
  const [recCompanySector, setRecCompanySector] = useState("");
  const [recCompanyTier, setRecCompanyTier] = useState("Product");
  const [recCompanyWebsite, setRecCompanyWebsite] = useState("");
  const [recCompanyNotes, setRecCompanyNotes] = useState("");
  const [recruiterEmail, setRecruiterEmail] = useState("");
  const [selectedAutoDriveId, setSelectedAutoDriveId] = useState("");
  const [recCreateDrive, setRecCreateDrive] = useState(true);
  const [recSkillsInput, setRecSkillsInput] = useState("Data Structures, TypeScript, SQL");
  const recruiterEmailCheck = useEmailAvailability(recruiterEmail, activeView === "invite-recruiter");
  const { error, notice, busy, setBusy, showError, showNotice, clear } = useActionFeedback();

  // Inline Edit Company state
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [editCompName, setEditCompName] = useState("");
  const [editCompSector, setEditCompSector] = useState("");
  const [editCompTier, setEditCompTier] = useState("Product");
  const [editCompWebsite, setEditCompWebsite] = useState("");
  const [editCompNotes, setEditCompNotes] = useState("");

  const load = useCallback(() => {
    const hasCached = Boolean(peekCachedApiResponse("/api/v1/companies"));
    setLoading(!hasCached);
    Promise.all([
      apiRequestCached<{ data: CompanyRow[] }>("/api/v1/companies", undefined, { silent: hasCached }),
      apiRequestCached<{ data: RecruiterRow[] }>("/api/v1/companies/recruiters", undefined, { silent: hasCached }),
      apiRequestCached<{ data: DriveOpt[] }>("/api/v1/drives", undefined, { silent: hasCached }),
      apiRequestCached<{ data: BatchOpt[] }>("/api/v1/org/batches", undefined, { silent: hasCached }).catch(() => ({
        data: [] as BatchOpt[],
      })),
    ])
      .then(([c, r, d, b]) => {
        const companyList = Array.isArray(c.data) ? c.data : [];
        setCompanies(companyList);
        setRecruiters(Array.isArray(r.data) ? r.data : []);
        setDrives(Array.isArray(d.data) ? d.data : []);
        setBatches(Array.isArray(b.data) ? b.data : []);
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
      const messages: string[] = [`Partner company "${companyRes.data.name}" registered.`];
      let createdDriveId: string | null = null;

      if (createInitialDrive) {
        const createdDrive = await createInitialDriveFromForm(createdCompanyId, fd, skillsInput);
        createdDriveId = createdDrive.id;
        messages.push(`Draft drive "${createdDrive.title}" added (preview eligibility & publish in Drives & Offers).`);
      }

      if (inviteHrNow) {
        const hrName = String(fd.get("hr_name") || "").trim();
        if (hrName && hrEmailValue) {
          const recRes = await apiRequest<{ data: { activation_path: string; email_delivery: { status: string } } }>(
            "/api/v1/companies/recruiters/invite",
            {
              method: "POST",
              body: JSON.stringify({
                company_id: createdCompanyId,
                full_name: hrName,
                email: hrEmailValue,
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
      setSelectedCompanyId(createdCompanyId);
      setRecCompanyId(createdCompanyId);
      setRecCompanyMode("existing");
      setActiveView("directory");
      setTab("companies");
      showNotice(messages.join(" "));
      load();
    } catch (err) {
      showError(err, "Failed to save company.");
      load();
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

      let resolvedCompanyId = recCompanyMode === "existing" ? recCompanyId : "";
      const messages: string[] = [];

      if (recCompanyMode === "manual" && (recCreateDrive || recCompanyWebsite.trim() || recCompanyNotes.trim())) {
        const compRes = await apiRequest<{ data: { id: string; name: string } }>("/api/v1/companies", {
          method: "POST",
          body: JSON.stringify({
            name: recCompanyName.trim(),
            sector: recCompanySector.trim(),
            tier: recCompanyTier,
            website: recCompanyWebsite.trim(),
            notes: recCompanyNotes.trim() || undefined,
          }),
        });
        resolvedCompanyId = compRes.data.id;
        messages.push(`Partner company "${compRes.data.name}" registered.`);
      }

      const autoDriveIds = selectedAutoDriveId ? [selectedAutoDriveId] : [];
      if (recCreateDrive && resolvedCompanyId) {
        const createdDrive = await createInitialDriveFromForm(resolvedCompanyId, fd, recSkillsInput);
        autoDriveIds.push(createdDrive.id);
        messages.push(`Draft drive "${createdDrive.title}" created and assigned.`);
      }

      const res = await apiRequest<{
        data: { activation_path: string; email_delivery: { status: string } };
      }>("/api/v1/companies/recruiters/invite", {
        method: "POST",
        body: JSON.stringify({
          ...(resolvedCompanyId
            ? { company_id: resolvedCompanyId }
            : {
                company_name: recCompanyName.trim(),
                company_sector: recCompanySector.trim() || undefined,
                company_tier: recCompanyTier,
              }),
          full_name: String(fd.get("full_name")),
          email: emailVal,
          designation: String(fd.get("designation") || ""),
          invite_date: String(fd.get("invite_date") || "") || undefined,
          auto_assign_drive_ids: autoDriveIds,
        }),
      });
      const mailNote =
        res.data.email_delivery.status === "sent" ? "Invitation email sent." : `Email ${res.data.email_delivery.status}.`;
      messages.push(`Recruiter authorized. ${mailNote} Link: ${window.location.origin}${res.data.activation_path}`);
      showNotice(messages.join(" "));
      form.reset();
      setRecruiterEmail("");
      setRecCompanyName("");
      setRecCompanySector("");
      setRecCompanyWebsite("");
      setRecCompanyNotes("");
      setSelectedAutoDriveId("");
      setActiveView("directory");
      setTab("recruiters");
      load();
    } catch (err) {
      showError(err, "Failed to invite recruiter.");
      load();
    } finally {
      setBusy(null);
    }
  }

  const query = search.trim().toLowerCase();
  const filteredCompanies = companies.filter((c) => {
    if (!query) return true;
    return (
      c.name.toLowerCase().includes(query) ||
      c.tier.toLowerCase().includes(query) ||
      (c.sector ?? "").toLowerCase().includes(query)
    );
  });
  const filteredRecruiters = recruiters.filter((r) => {
    if (!query) return true;
    return (
      r.fullName.toLowerCase().includes(query) ||
      r.companyName.toLowerCase().includes(query) ||
      r.email.toLowerCase().includes(query)
    );
  });

  const selectedCompany =
    filteredCompanies.find((c) => c.id === selectedCompanyId) ??
    companies.find((c) => c.id === selectedCompanyId) ??
    filteredCompanies[0] ??
    null;
  const companyDrives = selectedCompany
    ? drives.filter((d) => d.companyId === selectedCompany.id || d.company_name === selectedCompany.name)
    : [];
  const companyRecruiters = selectedCompany
    ? recruiters.filter((r) => r.companyId === selectedCompany.id || r.companyName === selectedCompany.name)
    : [];

  if (activeView === "add-company") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Add Partner Company"
          description="Register company profile, optional initial role & package details, and HR contact."
          actions={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clear();
                setActiveView("directory");
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Companies &amp; Recruiters
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 max-w-3xl">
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

            <InitialDriveFieldsSection
              enabled={createInitialDrive}
              onToggle={setCreateInitialDrive}
              checkboxLabel="Include Role JD, Required Skills, Salary / Stipend Variations & Drive Date (recommended)"
              batches={batches}
              skillsInput={skillsInput}
              onSkillsChange={setSkillsInput}
            />

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium text-[#0A2E2B] cursor-pointer">
                <input type="checkbox" checked={inviteHrNow} onChange={(e) => setInviteHrNow(e.target.checked)} />
                Optionally invite Company HR / Recruiter now (with invite date)
              </label>

              {inviteHrNow && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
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

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="submit" disabled={busy !== null || (inviteHrNow && hrEmailCheck.isBlocked)}>
                {busy === "company"
                  ? "Saving..."
                  : createInitialDrive && inviteHrNow
                    ? "Register Company, Create Drive & Invite HR"
                    : createInitialDrive
                      ? "Register Company & Create Drive"
                      : "Save Company"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  setActiveView("directory");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      </WorkspaceLayout>
    );
  }

  if (activeView === "invite-recruiter") {
    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <PageHeader
          title="Invite Partner Recruiter"
          description="Pick an existing partner company or enter a new company name directly."
          actions={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clear();
                setActiveView("directory");
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Companies &amp; Recruiters
            </Button>
          }
        />

        <FeedbackBanners error={error} notice={notice} />

        <Card className="p-5 sm:p-6 max-w-3xl">
          <form onSubmit={handleInviteRecruiter} className="space-y-5">
            <div className="space-y-3 pb-4 border-b border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel>Company</FieldLabel>
                {companies.length > 0 && (
                  <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRecCompanyMode("existing")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        recCompanyMode === "existing" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                      }`}
                    >
                      Select Existing
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecCompanyMode("manual")}
                      className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                        recCompanyMode === "manual" ? "bg-[#0A2E2B] text-white" : "text-slate-600"
                      }`}
                    >
                      Type New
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
                <div className="space-y-3">
                  <div>
                    <FieldLabel>Company Name</FieldLabel>
                    <Input
                      required
                      value={recCompanyName}
                      onChange={(e) => setRecCompanyName(e.target.value)}
                      placeholder="Type company name (e.g. Google India)"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <FieldLabel>Sector</FieldLabel>
                      <Input
                        value={recCompanySector}
                        onChange={(e) => setRecCompanySector(e.target.value)}
                        placeholder="Cloud / SaaS / FinTech"
                      />
                    </div>
                    <div>
                      <FieldLabel>Company Tier</FieldLabel>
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
                    <div>
                      <FieldLabel>Website (optional)</FieldLabel>
                      <Input
                        type="url"
                        value={recCompanyWebsite}
                        onChange={(e) => setRecCompanyWebsite(e.target.value)}
                        placeholder="https://example.com"
                      />
                    </div>
                  </div>
                  <div>
                    <FieldLabel>Company Overview / Notes (optional)</FieldLabel>
                    <Input
                      value={recCompanyNotes}
                      onChange={(e) => setRecCompanyNotes(e.target.value)}
                      placeholder="Campus hiring history, preferred cohorts, bond policies..."
                    />
                  </div>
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
              <FieldLabel>Auto-assign to Existing Drive (optional)</FieldLabel>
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

            <InitialDriveFieldsSection
              enabled={recCreateDrive}
              onToggle={setRecCreateDrive}
              checkboxLabel="Also include Role JD, Required Skills, Salary / Stipend Variations & Drive Date (auto-assigns to this recruiter)"
              batches={batches}
              skillsInput={recSkillsInput}
              onSkillsChange={setRecSkillsInput}
            />

            <div className="flex flex-wrap gap-2 pt-2">
              <Button type="submit" disabled={busy !== null || recruiterEmailCheck.isBlocked}>
                {busy === "recruiter"
                  ? "Sending Invite..."
                  : recCreateDrive
                    ? "Create Drive & Authorize Recruiter"
                    : "Authorize & Email Recruiter"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  setActiveView("directory");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      </WorkspaceLayout>
    );
  }

  if (activeView === "company-detail" && selectedCompany) {
    const totalApplicants = companyDrives.reduce((sum, d) => sum + (d.applicants_count ?? 0), 0);
    const companyInitials = selectedCompany.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("");
    const websiteDisplay = selectedCompany.website
      ? selectedCompany.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")
      : null;

    return (
      <WorkspaceLayout navItems={TPO_NAV}>
        <div className="max-w-5xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
              onClick={() => {
                setEditingCompanyId(null);
                setActiveView("directory");
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Companies
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                disabled={busy !== null}
                onClick={() =>
                  editingCompanyId === selectedCompany.id ? setEditingCompanyId(null) : startEditCompany(selectedCompany)
                }
              >
                <Pencil className="w-3.5 h-3.5" />
                {editingCompanyId === selectedCompany.id ? "Cancel Edit" : "Edit Details"}
              </Button>
              <Link
                to={`/tpo/drives?newForCompany=${selectedCompany.id}`}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md text-xs font-medium bg-[#0A2E2B] text-white hover:bg-[#0F423E] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Drive
              </Link>
            </div>
          </div>

          <FeedbackBanners error={error} notice={notice} />

          <Card className="p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-200 text-[#0A2E2B] font-semibold text-sm flex items-center justify-center shrink-0">
                  {companyInitials || <Building2 className="w-5 h-5 text-[#04786E]" />}
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] tracking-tight">
                      {selectedCompany.name}
                    </h1>
                    <Badge tone="neutral">{selectedCompany.tier}</Badge>
                    {selectedCompany.sector && <Badge tone="info">{selectedCompany.sector}</Badge>}
                  </div>
                  {selectedCompany.notes && (
                    <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">{selectedCompany.notes}</p>
                  )}
                  {selectedCompany.website && websiteDisplay && (
                    <a
                      href={selectedCompany.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#04786E] hover:text-[#0A2E2B] underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      {websiteDisplay}
                    </a>
                  )}
                </div>
              </div>
            </div>
          </Card>

          {editingCompanyId === selectedCompany.id && (
            <Card className="p-5">
              <form onSubmit={handleSaveEditCompany} className="space-y-3.5">
                <div className="text-sm font-semibold text-[#0A2E2B]">Edit Company Details</div>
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
                    {busy === "edit-company" ? "Saving..." : "Save Changes"}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setEditingCompanyId(null)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Company sections"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-emerald-950/[0.04] border border-emerald-950/10 max-w-full overflow-x-auto no-scrollbar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={companyDetailTab === "drives"}
                onClick={() => setCompanyDetailTab("drives")}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                  companyDetailTab === "drives"
                    ? "bg-white text-[#0A2E2B] shadow-xs border border-emerald-950/10"
                    : "text-slate-600 hover:text-[#0A2E2B] border border-transparent"
                }`}
              >
                <Briefcase className={`w-3.5 h-3.5 ${companyDetailTab === "drives" ? "text-[#04786E]" : "text-slate-400"}`} />
                <span>Placement Drives</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] leading-none tabular-nums ${
                    companyDetailTab === "drives"
                      ? "bg-[#0A2E2B] text-white"
                      : "bg-white/80 text-slate-600 border border-slate-200/80"
                  }`}
                >
                  {companyDrives.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={companyDetailTab === "hr"}
                onClick={() => setCompanyDetailTab("hr")}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer whitespace-nowrap ${
                  companyDetailTab === "hr"
                    ? "bg-white text-[#0A2E2B] shadow-xs border border-emerald-950/10"
                    : "text-slate-600 hover:text-[#0A2E2B] border border-transparent"
                }`}
              >
                <Users className={`w-3.5 h-3.5 ${companyDetailTab === "hr" ? "text-[#04786E]" : "text-slate-400"}`} />
                <span>HR Contacts</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] leading-none tabular-nums ${
                    companyDetailTab === "hr"
                      ? "bg-[#0A2E2B] text-white"
                      : "bg-white/80 text-slate-600 border border-slate-200/80"
                  }`}
                >
                  {companyRecruiters.length}
                </span>
              </button>
            </div>

            <span className="text-xs text-slate-500 tabular-nums">
              {totalApplicants} total {totalApplicants === 1 ? "applicant" : "applicants"} across drives
            </span>
          </div>

          {companyDetailTab === "drives" ? (
            <Card className="overflow-hidden">
              {companyDrives.length === 0 ? (
                <EmptyState
                  title={`No drives for ${selectedCompany.name} yet`}
                  description="Create a placement drive to configure job roles, compensation, eligibility criteria, and forms."
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  {companyDrives.map((d) => (
                    <div
                      key={d.id}
                      className="p-4 sm:px-5 flex items-center justify-between gap-3 hover:bg-[#F6FAF8]/50 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#0A2E2B] truncate">{d.title}</span>
                          <Badge tone={d.status === "registration_open" ? "success" : "neutral"}>
                            {d.status ? formatLabel(d.status) : "Drive"}
                          </Badge>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 tabular-nums">
                          {d.eligible_count ?? 0} eligible &bull; {d.applicants_count ?? 0} applied
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Link
                          to={`/tpo/drives?driveId=${d.id}&tab=forms-sheets`}
                          title="Forms & Sheets"
                          aria-label={`Forms & Sheets for ${d.title}`}
                          className="h-8 w-8 rounded-md border border-slate-300 bg-white text-[#0A2E2B] hover:bg-emerald-50/60 hover:border-teal-300 transition inline-flex items-center justify-center"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                        </Link>
                        <Link
                          to={`/tpo/drives?driveId=${d.id}`}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-slate-300 bg-white text-xs font-medium text-[#0A2E2B] hover:bg-emerald-50/60 hover:border-teal-300 whitespace-nowrap transition"
                        >
                          Manage
                          <ChevronRight className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Authorized HR Contacts ({companyRecruiters.length})
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  className="h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
                  onClick={() => {
                    clear();
                    setRecCompanyMode("existing");
                    setRecCompanyId(selectedCompany.id);
                    setActiveView("invite-recruiter");
                  }}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Invite HR
                </Button>
              </div>
              {companyRecruiters.length === 0 ? (
                <EmptyState
                  title="No HR contacts invited yet"
                  description={`Invite an HR recruiter for ${selectedCompany.name} to assign them to drives.`}
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  {companyRecruiters.map((r) => (
                    <div key={r.recruiterId} className="p-4 sm:px-5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-[#0A2E2B]">{r.fullName}</div>
                        <div className="text-slate-500 break-all mt-0.5">{r.email}</div>
                        {r.designation && <div className="text-slate-500 mt-0.5">{r.designation}</div>}
                      </div>
                      <Badge tone={r.membershipStatus === "active" ? "success" : "neutral"}>
                        {formatLabel(r.membershipStatus)}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      </WorkspaceLayout>
    );
  }

  return (
    <WorkspaceLayout navItems={TPO_NAV}>
      <PageHeader
        title="Companies & Recruiters"
        description="Manage hiring partner companies and authorized HR contacts."
        actions={
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
            <Button
              type="button"
              variant="secondary"
              className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
              onClick={() => {
                clear();
                setActiveView("add-company");
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Company
            </Button>
            <Button
              type="button"
              className="h-9 sm:h-8 px-3 py-0 sm:py-0 text-xs whitespace-nowrap"
              onClick={() => {
                clear();
                setActiveView("invite-recruiter");
              }}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Invite Recruiter
            </Button>
          </div>
        }
      />

      {error ? (
        <div className="mb-5">
          <Alert tone="danger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{error}</span>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  clear();
                  load();
                }}
                disabled={loading}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                Retry
              </Button>
            </div>
          </Alert>
        </div>
      ) : (
        <FeedbackBanners error={null} notice={notice} />
      )}

      <Tabs
        activeId={tab}
        onChange={setTab}
        items={[
          { id: "companies", label: "Companies", count: companies.length },
          { id: "recruiters", label: "Recruiters", count: recruiters.length },
        ]}
      />

      {loading && companies.length === 0 && recruiters.length === 0 ? (
        <Card className="overflow-hidden">
          <LoadingCard label="Loading companies & recruiters..." rows={4} />
        </Card>
      ) : tab === "companies" ? (
        companies.length === 0 ? (
          <Card>
            <EmptyState
              title="No partner companies yet"
              description="Use Add Company above to register a hiring partner, or add one while creating a placement drive."
            />
          </Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="p-3.5 sm:px-5 sm:py-3.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Partner Companies ({filteredCompanies.length})
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search companies by name, tier, or sector..."
                  className="pl-9"
                />
              </div>
            </div>

            {filteredCompanies.length === 0 ? (
              <EmptyState title="No matching companies" description="Try clearing your search filter." />
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredCompanies.map((c) => {
                  const drivesLabel = `${c.drives_count} ${c.drives_count === 1 ? "drive" : "drives"}`;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        clear();
                        setEditingCompanyId(null);
                        setSelectedCompanyId(c.id);
                        setCompanyDetailTab("drives");
                        setActiveView("company-detail");
                      }}
                      className="w-full text-left px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition cursor-pointer group"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <MonogramAvatar name={c.name} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-semibold text-sm text-[#0A2E2B] group-hover:text-[#04786E] truncate">
                              {c.name}
                            </span>
                            <span className="text-xs text-slate-400">&bull;</span>
                            <span className="text-xs font-medium text-slate-500">
                              {c.tier}
                              {c.sector ? ` • ${c.sector}` : ""}
                            </span>
                          </div>
                          {(c.website || c.notes) && (
                            <div className="text-xs text-slate-500 truncate mt-0.5">
                              {c.website || c.notes}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-medium text-slate-600 tabular-nums">{drivesLabel}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#04786E] transition" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>
        )
      ) : recruiters.length === 0 ? (
        <Card>
          <EmptyState
            title="No recruiters invited yet"
            description="Use Invite Recruiter above to authorize HR contacts and assign them to placement drives."
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="p-3.5 sm:px-5 sm:py-3.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Authorized Recruiters ({filteredRecruiters.length})
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search recruiters by name, company, or email..."
                className="pl-9"
              />
            </div>
          </div>

          {filteredRecruiters.length === 0 ? (
            <EmptyState title="No matching recruiters" description="Try clearing your search filter." />
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredRecruiters.map((r) => (
                <div key={r.recruiterId} className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <MonogramAvatar name={r.fullName} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-medium text-sm text-[#0A2E2B]">{r.fullName}</span>
                        <StatusDot tone={r.membershipStatus === "active" ? "success" : "neutral"}>
                          {formatLabel(r.membershipStatus)}
                        </StatusDot>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium text-slate-700">{r.companyName}</span>
                        {r.designation && <span>&bull; {r.designation}</span>}
                        <span className="inline-flex items-center gap-1 break-all">
                          &bull; <Mail className="w-3 h-3" /> {r.email}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-xs font-medium text-slate-600 tabular-nums">
                    {r.assigned_drives_count} assigned {r.assigned_drives_count === 1 ? "drive" : "drives"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </WorkspaceLayout>
  );
}
