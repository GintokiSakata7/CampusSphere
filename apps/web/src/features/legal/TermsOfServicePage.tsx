import { Link } from "react-router-dom";

export function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-[#F6FAF8] px-4 py-10 text-slate-800">
      <div className="mx-auto max-w-3xl bg-white border border-emerald-950/10 rounded-xl p-6 sm:p-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#04786E]">CampusSphere</div>
            <h1 className="text-2xl font-semibold text-[#0A2E2B] mt-1">Terms of Service</h1>
            <p className="text-xs text-slate-500 mt-1">Effective Date: 8 December 2026 &bull; Operated by Majin Studios</p>
          </div>
          <div className="flex gap-3 text-xs font-medium">
            <Link to="/privacy" className="text-slate-600 hover:text-[#0A2E2B] underline underline-offset-2">
              Privacy Policy
            </Link>
            <Link to="/login" className="text-[#04786E] hover:text-[#0A2E2B] hover:underline">
              Back to Portal Sign-In &rarr;
            </Link>
          </div>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">1. Institutional Access &amp; Authority</h2>
          <p>
            CampusSphere is a placement management platform provided to verified educational institutions and their
            authorized Training &amp; Placement Officers (TPOs), coordinators, students, and invited employer
            recruiters. Accounts are provisioned strictly through verified institution onboarding or authorized TPO
            invitations.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">2. Institutional Ownership &amp; Data Accuracy</h2>
          <p>
            Each participating institution retains ownership and governance over its student academic records, eligibility
            criteria, drive workflows, and official placement outcomes. The Primary TPO is responsible for ensuring that
            connected Google Sheets, CSV imports, coordinator scopes, and external recruiter invitations comply with
            applicable institutional policies and student consent requirements.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">3. Acceptable Use</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Do not attempt to access another institution&apos;s workspace, bypass role permissions, or scrape student directories.</li>
            <li>Do not upload malicious files, impersonate institutional staff or employers, or submit falsified academic credentials.</li>
            <li>Recruiters may use applicant data strictly for evaluating candidates in TPO-assigned placement drives.</li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">4. Google Workspace Integrations</h2>
          <p>
            Optional Google Sheets and Google Forms integrations require explicit OAuth authorization from a college TPO.
            CampusSphere is not responsible for third-party Google service outages or changes made externally in linked
            spreadsheets after import or export.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">5. Availability &amp; Contact</h2>
          <p>
            CampusSphere is provided on an as-available basis, with audit logging and PostgreSQL transactional safeguards
            around core placement records. We may suspend accounts that violate institutional authorization or platform
            security policies. For support or legal inquiries, contact{" "}
            <a href="mailto:majinstudios03@gmail.com" className="text-[#04786E] underline">
              majinstudios03@gmail.com
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
}
