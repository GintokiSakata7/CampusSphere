import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../components/ui/primitives.js";

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6">
          <div className="flex items-center gap-2.5">
            <BrandLogo size="sm" />
            <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusSphere</div>
          </div>
          <h1 className="text-xl font-semibold text-slate-900 mt-2.5">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-6">{children}</div>
        {footer && <div className="mt-5 text-xs text-slate-600">{footer}</div>}
        <div className="mt-4 pt-3 border-t border-slate-200/80 flex items-center justify-center gap-4 text-[11px] text-slate-500">
          <Link to="/privacy" className="hover:text-slate-800 underline underline-offset-2">
            Privacy Policy
          </Link>
          <span aria-hidden="true">&bull;</span>
          <Link to="/terms" className="hover:text-slate-800 underline underline-offset-2">
            Terms of Service
          </Link>
        </div>
      </div>
    </div>
  );
}
