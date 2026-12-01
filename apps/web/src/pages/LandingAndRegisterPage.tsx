import { SYSTEM_ROLES, type SystemRole } from "@campusbridge/shared";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { submitCollegeRegistration } from "../lib/api.js";

const ROLE_LABELS: Record<SystemRole, { title: string; desc: string }> = {
  super_admin: { title: "Majin Super Admin", desc: "College onboarding verification & tenant governance" },
  tpo: { title: "College TPO", desc: "Sovereign placement control, drives, Google Sheets & offers" },
  coordinator: { title: "Coordinator", desc: "Department / branch / batch scoped student monitoring" },
  student: { title: "Student", desc: "Placement Opportunity Radar, Passport & checklists" },
  recruiter: { title: "Recruiter (External)", desc: "Drive-restricted candidate screening & result submission" },
};

export function LandingAndRegisterPage() {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatusMsg(null);
    setErrorMsg(null);
    setSubmitting(true);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await submitCollegeRegistration({
        college_name: String(fd.get("college_name") ?? ""),
        aishe_code: String(fd.get("aishe_code") ?? ""),
        official_domain: String(fd.get("official_domain") ?? ""),
        city: String(fd.get("city") ?? ""),
        state: String(fd.get("state") ?? ""),
        tpo_name: String(fd.get("tpo_name") ?? ""),
        tpo_email: String(fd.get("tpo_email") ?? ""),
        tpo_phone: String(fd.get("tpo_phone") ?? ""),
      });
      setStatusMsg(`Registration submitted (ID: ${res.data.id}, Status: ${res.data.status}).`);
      e.currentTarget.reset();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-6xl mx-auto px-6 py-12">
        <header className="mb-10 border-b border-slate-800 pb-8">
          <div className="text-xs font-bold tracking-widest uppercase text-blue-400 mb-2">
            Majin Studios &bull; Multi-Tenant Placement OS
          </div>
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-white">CampusBridge</h1>
          <p className="mt-2 text-slate-300 max-w-2xl">
            Never Miss a Placement Opportunity. Every eligible student, every relevant drive, and every deadline in one
            college-controlled operating system.
          </p>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <section className="bg-slate-900 border border-slate-800 rounded-xl p-6">
            <h2 className="text-lg font-bold text-white mb-1">Role Workspace Previews (M0 Shell)</h2>
            <p className="text-sm text-slate-400 mb-4">
              Inspect the five frozen role workspaces enforced by the backend RBAC + Scope architecture.
            </p>
            <div className="space-y-3">
              {SYSTEM_ROLES.map((role) => (
                <Link
                  key={role}
                  to={`/workspace/${role}`}
                  className="block p-3.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-blue-500 transition"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{ROLE_LABELS[role].title}</span>
                    <span className="text-xs font-mono text-blue-400">/workspace/{role}</span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1">{ROLE_LABELS[role].desc}</p>
                </Link>
              ))}
            </div>
          </section>

          <section className="bg-white text-slate-900 rounded-xl p-6 shadow-lg">
            <h2 className="text-lg font-bold text-slate-950 mb-1">College Onboarding Request</h2>
            <p className="text-sm text-slate-600 mb-4">
              Institutions submit verification details to Majin Studios for tenant provisioning.
            </p>
            <form onSubmit={handleSubmit} className="space-y-3">
              <input
                name="college_name"
                required
                placeholder="College Name (e.g., ABC Institute of Technology)"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  name="aishe_code"
                  required
                  placeholder="AISHE / AICTE Code"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
                <input
                  name="official_domain"
                  required
                  placeholder="Official Domain (e.g., abcit.edu.in)"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  name="city"
                  required
                  placeholder="City"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
                <input
                  name="state"
                  required
                  placeholder="State"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              <input
                name="tpo_name"
                required
                placeholder="Primary TPO Full Name"
                className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  name="tpo_email"
                  type="email"
                  required
                  placeholder="Official TPO Email"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
                <input
                  name="tpo_phone"
                  required
                  placeholder="TPO Phone"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm"
                />
              </div>
              {statusMsg && <div className="p-2.5 rounded bg-emerald-50 text-emerald-800 text-xs">{statusMsg}</div>}
              {errorMsg && <div className="p-2.5 rounded bg-red-50 text-red-700 text-xs">{errorMsg}</div>}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-md bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm disabled:opacity-60"
              >
                {submitting ? "Submitting..." : "Submit College Verification Request"}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
