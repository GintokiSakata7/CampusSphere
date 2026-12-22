import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BrandLogo, BrandWordmark } from "../components/ui/primitives.js";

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
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/70 via-[#F6FAF8] to-[#F6FAF8] flex flex-col justify-center items-center px-4 py-6 sm:py-10">
      <div className="w-full max-w-md">
        <div className="mb-5 sm:mb-6">
          <div className="flex items-center gap-2.5">
            <BrandLogo size="sm" />
            <BrandWordmark className="text-sm" />
          </div>
          <h1 className="text-xl font-semibold text-[#0A2E2B] mt-2.5">{title}</h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <div className="bg-white border border-emerald-950/10 rounded-xl shadow-xs p-5 sm:p-6">{children}</div>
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
