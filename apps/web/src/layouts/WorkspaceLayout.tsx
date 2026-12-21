import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../app/AuthContext.js";
import { BrandLogo } from "../components/ui/primitives.js";

export interface NavItem {
  label: string;
  to: string;
  icon?: ReactNode;
  badge?: number | string;
  section?: string;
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

  useEffect(() => {
    if (!mobileOpen) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [mobileOpen]);

  async function handleSignOut() {
    const role = session?.role;
    await logout();
    const target = role === "super_admin" ? "/platform/login" : role === "recruiter" ? "/recruiter/login" : "/login";
    navigate(target, { replace: true });
  }

  const navContent = (
    <nav className="space-y-1">
      {navItems.map((item, idx) => {
        const active = location.pathname === item.to;
        const prevSection = idx > 0 ? navItems[idx - 1]?.section : undefined;
        const showSectionHeader = Boolean(item.section && item.section !== prevSection);
        return (
          <div key={item.to}>
            {showSectionHeader && (
              <div
                className={`px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400 ${
                  idx === 0 ? "pt-0.5 pb-1" : "pt-3.5 pb-1"
                }`}
              >
                {item.section}
              </div>
            )}
            <Link
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 px-3 py-2.5 md:py-2 rounded-lg md:rounded-md text-sm font-medium transition ${
                active ? "bg-slate-900 text-white shadow-xs" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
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
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      {/* Sticky Mobile Top Bar */}
      <header className="sticky top-0 z-30 md:hidden bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo size="sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-blue-900">CampusSphere</span>
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium truncate">
                {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
              </span>
            </div>
            <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
              {session?.membership?.tenant_name ?? "Platform Operations"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Toggle navigation"
          aria-expanded={mobileOpen}
          className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 active:bg-slate-100 cursor-pointer shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex bg-slate-900/40 backdrop-blur-[1px]"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            aria-label="Mobile navigation"
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[85vw] h-full bg-white shadow-2xl border-r border-slate-200 flex flex-col justify-between"
          >
            <div className="p-4 flex items-center justify-between border-b border-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandLogo size="sm" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusSphere</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
                    {session?.membership?.tenant_name ?? "Platform Operations"}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">{navContent}</div>

            <div className="p-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-900 truncate">{session?.user.full_name}</div>
                <div className="text-xs text-slate-500 truncate">{session?.user.email}</div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 px-3 py-2 border border-slate-200 bg-white rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 bg-white border-r border-slate-200 flex-col justify-between shrink-0">
        <div className="p-4">
          <div className="pb-4 mb-4 border-b border-slate-100 flex items-center gap-2.5">
            <BrandLogo size="md" />
            <div className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusSphere</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
                {session?.membership?.tenant_name ?? "Platform Operations"}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
              </div>
            </div>
          </div>
          {navContent}
        </div>

        <div className="p-4 border-t border-slate-100 flex items-center justify-between gap-2">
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
      </aside>

      <main className="flex-1 min-w-0 p-3.5 sm:p-5 md:p-8 max-w-6xl w-full">{children}</main>
    </div>
  );
}
