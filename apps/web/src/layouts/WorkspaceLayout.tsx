import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../app/AuthContext.js";
import { BrandLogo, BrandWordmark } from "../components/ui/primitives.js";
import { prefetchRouteAndData } from "../lib/route-prefetch.js";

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
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKey);
    };
  }, [mobileOpen]);

  async function handleSignOut() {
    const role = session?.role;
    await logout();
    const target = role === "super_admin" ? "/platform/login" : role === "recruiter" ? "/recruiter/login" : "/login";
    navigate(target, { replace: true });
  }

  const userInitials = (session?.user.full_name ?? "U")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("") || "U";

  const navContent = (
    <nav className="space-y-0.5">
      {navItems.map((item, idx) => {
        const active = location.pathname === item.to;
        const prevSection = idx > 0 ? navItems[idx - 1]?.section : undefined;
        const showSectionHeader = Boolean(item.section && item.section !== prevSection);
        return (
          <div key={item.to}>
            {showSectionHeader && (
              <div
                className={`px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400 ${
                  idx === 0 ? "pt-0.5 pb-1" : "pt-2.5 pb-1"
                }`}
              >
                {item.section}
              </div>
            )}
            <Link
              to={item.to}
              onMouseEnter={() => prefetchRouteAndData(item.to)}
              onFocus={() => prefetchRouteAndData(item.to)}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-2.5 px-3 py-2 md:py-1.5 rounded-lg md:rounded-md text-sm font-medium transition ${
                active
                  ? "bg-[#0A2E2B] text-white shadow-xs"
                  : "text-slate-600 hover:bg-emerald-50/70 hover:text-[#0A2E2B]"
              }`}
            >
              {item.icon && <span className={`shrink-0 ${active ? "text-[#1FE04D]" : "opacity-85"}`}>{item.icon}</span>}
              <span className="truncate flex-1">{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                    active ? "bg-[#16C952]/20 text-emerald-100" : "bg-slate-100 text-slate-600"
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
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col md:flex-row">
      {/* Sticky Mobile Top Bar */}
      <header className="sticky top-0 z-30 md:hidden bg-white/95 backdrop-blur-sm border-b border-slate-200/80 px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo size="sm" />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#0A2E2B] truncate leading-tight">
              {session?.membership?.tenant_name ?? "CampusSphere"}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#04786E] truncate mt-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
              <span className="truncate">{getRoleSubtitle(session?.role, session?.membership?.is_primary_owner) || "Workspace"}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Toggle navigation"
          aria-expanded={mobileOpen}
          className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 bg-white text-[#0A2E2B] hover:bg-slate-50 active:bg-slate-100 cursor-pointer shrink-0 transition"
        >
          <Menu className="w-5 h-5" />
        </button>
      </header>

      {/* Mobile Right-Anchored Navigation Drawer (matches top-right menu button) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex justify-end bg-[#0A2E2B]/40 backdrop-blur-[1px]"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            aria-label="Mobile navigation"
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[85vw] h-full bg-white shadow-2xl border-l border-emerald-950/15 flex flex-col justify-between"
          >
            <div className="px-4 py-3.5 bg-[#F6FAF8] flex items-center justify-between gap-2 border-b border-emerald-950/10">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandLogo size="sm" />
                <div className="min-w-0">
                  <BrandWordmark className="text-sm block" />
                  <div className="text-xs font-semibold text-slate-900 mt-0.5 truncate">
                    {session?.membership?.tenant_name ?? "Platform Operations"}
                  </div>
                  <div className="text-[11px] text-[#04786E] font-medium mt-0.5">
                    {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:text-[#0A2E2B] hover:bg-white cursor-pointer shrink-0 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3">{navContent}</div>

            <div className="p-4 border-t border-slate-100 bg-[#F6FAF8]/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-teal-100 text-[#0A2E2B] text-xs font-semibold flex items-center justify-center shrink-0">
                  {userInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 truncate">{session?.user.full_name}</div>
                  <div className="text-xs text-slate-500 truncate">{session?.user.email}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A2E2B] px-3 py-2 border border-slate-200 bg-white rounded-lg hover:bg-emerald-50/60 cursor-pointer shrink-0 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Desktop Sidebar — sticky full-viewport height so account card stays visible */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-dvh md:self-start md:w-56 lg:w-60 bg-white border-r border-emerald-950/10 flex-col shrink-0">
        <div className="px-3.5 pt-3.5 pb-3 border-b border-slate-100 flex items-center gap-2.5 shrink-0">
          <BrandLogo size="sm" />
          <div className="min-w-0">
            <BrandWordmark className="text-sm block" />
            <div className="text-xs font-semibold text-slate-900 mt-0.5 truncate">
              {session?.membership?.tenant_name ?? "Platform Operations"}
            </div>
            <div className="text-[11px] text-[#04786E] font-medium">
              {getRoleSubtitle(session?.role, session?.membership?.is_primary_owner)}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2.5 no-scrollbar">{navContent}</div>

        <div className="px-3.5 py-2.5 border-t border-slate-100 bg-[#F6FAF8]/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-full bg-teal-100 text-[#0A2E2B] text-[11px] font-semibold flex items-center justify-center shrink-0">
              {userInitials}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{session?.user.full_name}</div>
              <div className="text-[11px] text-slate-500 truncate">{session?.user.email}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-1.5 rounded-md text-slate-500 hover:text-[#0A2E2B] hover:bg-white border border-transparent hover:border-slate-200 cursor-pointer shrink-0 transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 overflow-x-clip px-4 pt-4 pb-16 sm:p-6 lg:px-8 lg:py-6 max-w-7xl w-full">
        {children}
      </main>
    </div>
  );
}
