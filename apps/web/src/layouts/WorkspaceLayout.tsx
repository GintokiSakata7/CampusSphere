import { LogOut, Menu, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../app/AuthContext.js";

export interface NavItem {
  label: string;
  to: string;
  icon?: ReactNode;
  badge?: number | string;
}

function getRoleSubtitle(role: string | undefined, isPrimaryOwner?: boolean): string {
  if (!role) return "";
  if (role === "tpo") return isPrimaryOwner ? "Primary TPO" : "Additional TPO";
  if (role === "super_admin") return "Majin Platform Admin";
  if (role === "coordinator") return "Placement Coordinator";
  if (role === "recruiter") return "Partner Recruiter";
  if (role === "student") return "Student";
  return role;
}

export function WorkspaceLayout({
  navItems,
  children,
}: {
  navItems: NavItem[];
  children: ReactNode;
}) {
  const { session, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleSignOut() {
    const role = session?.role;
    await logout();
    const target = role === "super_admin" ? "/platform/login" : role === "recruiter" ? "/recruiter/login" : "/login";
    navigate(target, { replace: true });
  }

  const navContent = (
    <nav className="space-y-1">
      {navItems.map((item) => {
        const active = location.pathname === item.to;
        return (
          <Link
            key={item.to}
            to={item.to}
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition ${
              active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {item.icon && <span className="shrink-0 opacity-85">{item.icon}</span>}
            <span className="truncate flex-1">{item.label}</span>
            {item.badge !== undefined && (
              <span
                className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                  active ? "bg-white/15 text-white" : "bg-slate-100 text-slate-600"
                }`}
              >
                {item.badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div className="p-4">
          <div className="flex items-center justify-between pb-4 md:mb-4 border-b border-slate-100">
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusSphere</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
                {session?.membership?.tenant_name ?? "Platform Operations"}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle navigation"
              className="md:hidden p-2 rounded-md text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>

          <div className="hidden md:block">{navContent}</div>
          {mobileOpen && <div className="md:hidden pt-3">{navContent}</div>}
        </div>

        <div className="hidden md:flex p-4 border-t border-slate-100 items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 truncate">{session?.user.full_name}</div>
            <div className="text-xs text-slate-500 truncate">{session?.user.email}</div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {mobileOpen && (
          <div className="md:hidden p-4 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-900 truncate">{session?.user.full_name}</div>
              <div className="text-xs text-slate-500 truncate">{session?.user.email}</div>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2.5 py-1.5 border border-slate-200 rounded-md hover:bg-slate-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        )}
      </aside>

      <main className="flex-1 p-5 md:p-8 max-w-6xl w-full">{children}</main>
    </div>
  );
}
