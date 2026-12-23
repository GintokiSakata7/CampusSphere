import { Link } from "react-router-dom";

export function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-[#F6FAF8] px-4 py-10 text-slate-800">
      <div className="mx-auto max-w-3xl bg-white border border-emerald-950/10 rounded-xl p-6 sm:p-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-[#04786E]">CampusSphere</div>
            <h1 className="text-2xl font-semibold text-[#0A2E2B] mt-1">Privacy Policy</h1>
            <p className="text-xs text-slate-500 mt-1">Effective Date: 8 December 2026 &bull; Operated by Majin Studios</p>
          </div>
          <div className="flex gap-3 text-xs font-medium">
            <Link to="/terms" className="text-slate-600 hover:text-[#0A2E2B] underline underline-offset-2">
              Terms of Service
            </Link>
            <Link to="/login" className="text-[#04786E] hover:text-[#0A2E2B] hover:underline">
              Back to Portal Sign-In &rarr;
            </Link>
          </div>
        </div>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">1. Overview</h2>
          <p>
            CampusSphere is a multi-tenant, college-controlled campus placement operating system operated by Majin
            Studios. We process institutional, faculty coordinator, student, and invited partner recruiter records solely
            to run verified campus recruitment drives, eligibility checks, and official placement reporting for each
            participating college.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">2. Information We Process</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Institution &amp; Staff Accounts:</strong> College name, AISHE/AICTE identifier, official domain,
              TPO and coordinator names, emails, and assigned academic scopes.
            </li>
            <li>
              <strong>Student Placement Records:</strong> Roll number, full name, institutional email, department,
              graduation batch, verified CGPA/backlog standing, application responses, stage history, and PDF resumes
              stored in private object storage.
            </li>
            <li>
              <strong>Partner Recruiter Contacts:</strong> Invited company representatives, designation, and read/stage
              actions scoped strictly to TPO-assigned drives.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700 p-4 rounded-md bg-teal-50/60 border border-teal-200">
          <h2 className="text-base font-semibold text-slate-900">
            3. Google API Services User Data Policy &amp; Limited Use Disclosure
          </h2>
          <p>
            When an authorized Training &amp; Placement Officer (TPO) connects a college Google Account via OAuth,
            CampusSphere requests only least-privilege scopes:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">
            <li>
              <code className="font-mono text-xs">openid</code> &amp; <code className="font-mono text-xs">email</code>:
              Identifies which college Google account is connected.
            </li>
            <li>
              <code className="font-mono text-xs">https://www.googleapis.com/auth/drive.file</code>: Allows creating and
              updating only spreadsheets exported by CampusSphere. CampusSphere cannot view or modify unrelated files
              in your Google Drive.
            </li>
            <li>
              <code className="font-mono text-xs">https://www.googleapis.com/auth/spreadsheets.readonly</code>: Reads only
              the specific Google Sheets explicitly linked or pasted by the TPO for roster import or company shortlist
              reconciliation.
            </li>
            <li>
              <code className="font-mono text-xs">https://www.googleapis.com/auth/forms.body.readonly</code> &amp;{" "}
              <code className="font-mono text-xs">forms.responses.readonly</code>: Reads questions and responses only for
              Google Forms explicitly linked to a placement drive by the TPO.
            </li>
          </ul>
          <p>
            CampusSphere&apos;s use and transfer to any other app of information received from Google APIs strictly
            adheres to the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#04786E] underline"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. OAuth refresh/access tokens are encrypted per college with AES-GCM
            and bound to each college&apos;s tenant context. We do not sell Google user data, use it for advertising, or
            train generalized AI/ML models on it. TPOs can revoke and delete stored tokens at any time from{" "}
            <strong>Google Workspace → Disconnect</strong> or via their Google Account permissions settings.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">4. Tenant Isolation, Security &amp; Retention</h2>
          <p>
            Each college operates in an isolated tenant boundary enforced via PostgreSQL row-level security (RLS) and
            authenticated role/scope checks. Students access only their own private records, coordinators access only
            their assigned departments/batches, and recruiters access only assigned drives. Institutional administrators
            may request export or deletion of college records at any time.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-semibold text-slate-900">5. Contact</h2>
          <p>
            For privacy questions, security inquiries, or data deletion requests, contact{" "}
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
