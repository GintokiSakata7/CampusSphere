import type { ReactNode } from "react";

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
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">CampusBridge</div>
          <h1 className="text-xl font-semibold text-slate-900 mt-1">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-6">{children}</div>
        {footer && <div className="mt-5 text-xs text-slate-600">{footer}</div>}
      </div>
    </div>
  );
}
