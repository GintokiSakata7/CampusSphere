import type { SystemRole } from "@campusbridge/shared";
import { Building2, Calendar, Compass, FileSpreadsheet, LayoutDashboard, ShieldCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

const ROLE_NAV: Record<SystemRole, Array<{ label: string; to: string; icon: typeof LayoutDashboard }>> = {
  super_admin: [
    { label: "Platform Overview", to: "/workspace/super_admin", icon: LayoutDashboard },
    { label: "College Requests", to: "/workspace/super_admin", icon: Building2 },
    { label: "Platform Audit", to: "/workspace/super_admin", icon: ShieldCheck },
  ],
  tpo: [
    { label: "TPO Cockpit", to: "/workspace/tpo", icon: LayoutDashboard },
    { label: "Students & Imports", to: "/workspace/tpo", icon: Users },
    { label: "Google Sheets & Forms", to: "/workspace/tpo", icon: FileSpreadsheet },
    { label: "Drives & Offers", to: "/workspace/tpo", icon: Building2 },
  ],
  coordinator: [
    { label: "Scoped Dashboard", to: "/workspace/coordinator", icon: LayoutDashboard },
    { label: "Assigned Students", to: "/workspace/coordinator", icon: Users },
    { label: "Pending Actions", to: "/workspace/coordinator", icon: Calendar },
  ],
  student: [
    { label: "Opportunity Radar", to: "/workspace/student", icon: Compass },
    { label: "Placement Passport", to: "/workspace/student", icon: Users },
    { label: "Placement Calendar", to: "/workspace/student", icon: Calendar },
  ],
  recruiter: [
    { label: "Assigned Drives", to: "/workspace/recruiter", icon: Building2 },
    { label: "Candidate Screening", to: "/workspace/recruiter", icon: Users },
  ],
};

export function AppShell({ role, children }: { role: SystemRole; children: ReactNode }) {
  const nav = ROLE_NAV[role];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#F6FAF8]">
      <aside className="w-full md:w-64 bg-[#07211F] text-slate-100 flex flex-col justify-between p-5 shrink-0">
        <div>
          <Link to="/" className="block mb-6">
            <div className="text-xs font-bold tracking-widest uppercase text-[#1FE04D]">Majin Studios</div>
            <div className="text-xl font-extrabold tracking-tight text-white">Campus<span className="text-[#1FE04D]">Sphere</span></div>
          </Link>
          <div className="mb-4 px-2.5 py-1.5 rounded bg-[#0A2E2B] border border-emerald-800/40 text-xs text-slate-200">
            Role: <span className="font-semibold text-[#1FE04D] uppercase">{role.replace("_", " ")}</span>
          </div>
          <nav className="space-y-1">
            {nav.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.label}
                  to={item.to}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-slate-200 hover:bg-[#0A2E2B] hover:text-white transition"
                >
                  <Icon className="w-4 h-4 text-[#1FE04D]" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="pt-6 border-t border-slate-800 text-xs text-slate-400">
          <Link to="/" className="hover:text-white underline">
            Switch Role / Registration
          </Link>
        </div>
      </aside>
      <main className="flex-1 p-5 md:p-8 max-w-6xl w-full">{children}</main>
    </div>
  );
}
