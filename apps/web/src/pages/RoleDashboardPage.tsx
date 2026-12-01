import { SYSTEM_ROLES, type SystemRole } from "@campusbridge/shared";
import { Navigate, useParams } from "react-router-dom";
import { AppShell } from "../layouts/AppShell.js";

const ROLE_CONTENT: Record<
  SystemRole,
  { heading: string; subtitle: string; cards: Array<{ title: string; metric: string; detail: string }> }
> = {
  super_admin: {
    heading: "Majin Studios Platform Dashboard",
    subtitle: "Tenant lifecycle, institutional verification queue, and platform health (student PII restricted).",
    cards: [
      { title: "Pending College Requests", metric: "Queue", detail: "Review AISHE codes & official domains" },
      { title: "Active College Tenants", metric: "Multi-Tenant", detail: "Isolated via PostgreSQL RLS" },
      { title: "Object Storage & API", metric: "Healthy", detail: "Neon Postgres + S3 Buckets + Workers" },
    ],
  },
  tpo: {
    heading: "TPO Operational Cockpit",
    subtitle: "Highest college authority: drives, eligibility overrides, Google Sheets, and official offers.",
    cards: [
      { title: "Missed Drive Prevention", metric: "124 / 93 / 31", detail: "Eligible / Registered / Pending action queue" },
      { title: "Google Sheets & Forms", metric: "M1.5 Ready", detail: "UI-mapped imports into PostgreSQL" },
      { title: "Official Offer Ledger", metric: "TPO Owned", detail: "Final results require TPO confirmation" },
    ],
  },
  coordinator: {
    heading: "Coordinator Scoped Workspace",
    subtitle: "Unified Coordinator role strictly constrained to assigned department, branch, or batch scopes.",
    cards: [
      { title: "Assigned Scope", metric: "Scoped", detail: "Cross-department data blocked by backend" },
      { title: "Pending Registrations", metric: "Follow-up", detail: "Eligible assigned students needing nudges" },
      { title: "Profile & Resume Gaps", metric: "Monitor", detail: "Track student readiness & attendance" },
    ],
  },
  student: {
    heading: "Student Placement Dashboard",
    subtitle: "Placement Opportunity Radar, transparent eligibility reasons, and reusable Passport.",
    cards: [
      { title: "Opportunity Radar", metric: "Personalized", detail: "Eligible drives + exact unmet rules for others" },
      { title: "Placement Passport", metric: "Verified", detail: "Academics, skills, projects & S3 resumes" },
      { title: "Digital Checklist", metric: "Zero Misses", detail: "Deadlines, assessments & interview slots" },
    ],
  },
  recruiter: {
    heading: "Recruiter Drive Workspace",
    subtitle: "TPO-authorized external access scoped exclusively to assigned drives.",
    cards: [
      { title: "Assigned Drives Only", metric: "Restricted", detail: "College-wide student DB is inaccessible" },
      { title: "Applicant Screening", metric: "Shortlist", detail: "Signed resume URLs & stage updates" },
      { title: "Result Submission", metric: "TPO Review", detail: "Submit provisional selections to TPO" },
    ],
  },
};

export function RoleDashboardPage() {
  const { role } = useParams<{ role: string }>();
  if (!role || !SYSTEM_ROLES.includes(role as SystemRole)) {
    return <Navigate to="/" replace />;
  }

  const typedRole = role as SystemRole;
  const content = ROLE_CONTENT[typedRole];

  return (
    <AppShell role={typedRole}>
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-slate-950">{content.heading}</h1>
        <p className="text-sm text-slate-600 mt-1">{content.subtitle}</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {content.cards.map((card) => (
          <div key={card.title} className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{card.title}</div>
            <div className="text-2xl font-extrabold text-blue-800 mt-2">{card.metric}</div>
            <p className="text-xs text-slate-600 mt-2">{card.detail}</p>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
