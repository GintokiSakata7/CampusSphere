import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../app/AuthContext.js";

export interface NavItem {
  label: string;
  to: string;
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

  async function handleSignOut() {
    const isAdmin = session?.role === "super_admin";
    await logout();
    navigate(isAdmin ? "/platform/login" : "/login", { replace: true });
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-60 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between shrink-0">
        <div className="p-4">
          <div className="pb-4 mb-4 border-b border-slate-100">
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusBridge</div>
            <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
              {session?.membership?.tenant_name ?? "Platform Operations"}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 capitalize">
              {session?.role === "tpo" && session.membership?.is_primary_owner
                ? "Primary TPO"
                : session?.role.replace("_", " ")}
            </div>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`block px-3 py-2 rounded-md text-sm font-medium transition ${
                    active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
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

      <main className="flex-1 p-5 md:p-8 max-w-6xl w-full">{children}</main>
    </div>
  );
}
