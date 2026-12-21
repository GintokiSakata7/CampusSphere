import { ChevronDown, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${className}`}>{children}</div>;
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" }) {
  const styles =
    variant === "primary"
      ? "bg-slate-900 hover:bg-slate-800 text-white border border-slate-900"
      : variant === "danger"
        ? "bg-white hover:bg-rose-50 text-rose-700 border border-rose-200"
        : "bg-white hover:bg-slate-50 text-slate-700 border border-slate-300";

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-lg sm:rounded-md text-sm font-medium transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${styles} ${className}`}
    />
  );
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900 disabled:bg-slate-50 disabled:text-slate-500 ${className}`}
    />
  );
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700 mb-1.5">
      {children}
    </label>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "success" | "warn" | "danger" | "info";
  children: ReactNode;
}) {
  const tones = {
    neutral: "bg-slate-100 text-slate-700 border-slate-200",
    success: "bg-emerald-50 text-emerald-700 border-emerald-200",
    warn: "bg-amber-50 text-amber-800 border-amber-200",
    danger: "bg-rose-50 text-rose-700 border-rose-200",
    info: "bg-blue-50 text-blue-800 border-blue-200",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-xs font-medium whitespace-nowrap shrink-0 ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "success" | "danger"; children: ReactNode }) {
  const styles =
    tone === "success"
      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
      : tone === "danger"
        ? "bg-rose-50 border-rose-200 text-rose-900"
        : "bg-slate-50 border-slate-200 text-slate-800";
  return <div className={`p-3.5 rounded-md border text-sm leading-relaxed break-words ${styles}`}>{children}</div>;
}

export function FeedbackBanners({ error, notice }: { error: string | null; notice: string | null }) {
  if (!error && !notice) return null;
  return (
    <div className="mb-5">
      {error ? <Alert tone="danger">{error}</Alert> : <Alert tone="success">{notice}</Alert>}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 sm:mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">{title}</h1>
        {description && <p className="text-xs sm:text-sm text-slate-600 mt-1">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export function Tabs<T extends string>({
  items,
  activeId,
  onChange,
}: {
  items: Array<{ id: T; label: string; count?: number }>;
  activeId: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="mb-5 sm:mb-6 border-b border-slate-200 flex flex-nowrap sm:flex-wrap gap-1 overflow-x-auto no-scrollbar">
      {items.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 -mb-px transition cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              active
                ? "border-slate-900 text-slate-900"
                : "border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300"
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                  active ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600"
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="p-8 text-center">
      <div className="text-sm font-medium text-slate-900">{title}</div>
      {description && <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="p-3.5 sm:p-4">
      <div className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="text-xl sm:text-2xl font-semibold text-slate-900 mt-1 sm:mt-1.5 tabular-nums">{value}</div>
      {hint && <div className="text-[11px] sm:text-xs text-slate-500 mt-1 leading-snug">{hint}</div>}
    </Card>
  );
}

export function Spinner({
  size = "md",
  className = "",
}: {
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const sizeClass = size === "sm" ? "w-3.5 h-3.5" : size === "lg" ? "w-6 h-6" : "w-4 h-4";
  return <Loader2 aria-hidden="true" className={`animate-spin text-blue-900 shrink-0 ${sizeClass} ${className}`} />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-slate-200/80 ${className}`} />;
}

export function BrandLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `csLogoBg-${uid}`;
  const bridgeId = `csLogoBridge-${uid}`;
  const dim = size === "sm" ? "w-8 h-8" : size === "lg" ? "w-12 h-12" : "w-9 h-9";
  return (
    <svg viewBox="0 0 64 64" fill="none" className={`${dim} shrink-0 drop-shadow-xs`} aria-hidden="true">
      <defs>
        <linearGradient id={bgId} x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0F172A" />
          <stop offset="55%" stopColor="#1D4ED8" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
        <linearGradient id={bridgeId} x1="16" y1="32" x2="48" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      {/* Smooth circular sphere emblem */}
      <circle cx="32" cy="32" r="30" fill={`url(#${bgId})`} />
      <circle cx="32" cy="32" r="29" stroke="#FFFFFF" strokeOpacity="0.18" strokeWidth="1.5" />
      {/* Subtle sphere meridian ring */}
      <ellipse cx="32" cy="33" rx="22" ry="11" stroke="#7DD3FC" strokeOpacity="0.28" strokeWidth="1.5" />
      {/* Campus graduation mortarboard & upward growth peak */}
      <path d="M32 14L46 21.5L32 29L18 21.5L32 14Z" fill="#FFFFFF" />
      <path d="M23.5 26.2V31.5C23.5 34 27.3 36 32 36C36.7 36 40.5 34 40.5 31.5V26.2L32 30.8L23.5 26.2Z" fill="#BAE6FD" />
      {/* Placement bridge arch connecting campus to career */}
      <path
        d="M15 43.5C20.2 37.5 25.8 35 32 35C38.2 35 43.8 37.5 49 43.5"
        stroke={`url(#${bridgeId})`}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Career milestone star / dot */}
      <circle cx="32" cy="45.5" r="2.6" fill="#F8FAFC" />
    </svg>
  );
}

export function DataLoadingView({ label = "Loading..." }: { label?: string }) {
  const uid = useId().replace(/:/g, "");
  const arcId = `cbDataLoaderArc-${uid}`;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      aria-busy="true"
      className="relative flex flex-col items-center justify-center min-h-[240px] py-10 px-4 text-center select-none"
    >
      <div className="relative flex items-center justify-center w-16 h-16 mb-3.5">
        <div className="absolute inset-0 rounded-full bg-sky-400/20 blur-md animate-pulse" />
        <svg viewBox="0 0 64 64" className="w-16 h-16 animate-cb-orbit" aria-hidden="true">
          <defs>
            <linearGradient id={arcId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0F172A" />
              <stop offset="55%" stopColor="#2563EB" />
              <stop offset="100%" stopColor="#38BDF8" />
            </linearGradient>
          </defs>
          <circle cx="32" cy="32" r="29" fill="none" stroke="#E2E8F0" strokeWidth="2.5" />
          <path
            d="M 32 3 A 29 29 0 0 1 61 32"
            fill="none"
            stroke={`url(#${arcId})`}
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
        <div className="absolute flex items-center justify-center">
          <BrandLogo size="lg" />
        </div>
      </div>

      <div className="text-sm font-medium text-slate-700">{label}</div>
    </div>
  );
}

export function LoadingCard({
  label = "Loading...",
}: {
  label?: string;
  rows?: number;
}) {
  return <DataLoadingView label={label} />;
}

export function DashboardSkeleton({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="relative min-h-[340px]" aria-label={label} aria-busy="true">
      <div className="space-y-5 opacity-40 pointer-events-none">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200/70 animate-pulse" />
          ))}
        </div>
        <div className="h-56 rounded-xl bg-slate-200/60 animate-pulse" />
      </div>
      <div className="absolute inset-0 flex items-center justify-center">
        <DataLoadingView label={label} />
      </div>
    </div>
  );
}

export interface ActionMenuItem {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
  icon?: ReactNode;
}

export function ActionMenu({
  label,
  icon,
  items,
  variant = "secondary",
  align = "right",
}: {
  label: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  variant?: "primary" | "secondary";
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <Button
        type="button"
        variant={variant}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
        <span>{label}</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </Button>
      {open && (
        <div
          role="menu"
          className={`absolute ${align === "right" ? "right-0" : "left-0"} mt-1.5 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg z-40`}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                item.tone === "danger"
                  ? "text-rose-700 hover:bg-rose-50"
                  : "text-slate-700 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  headerExtra,
  footer,
  maxWidthClass = "max-w-xl",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-slate-900/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${maxWidthClass} h-[92dvh] sm:h-full rounded-t-2xl sm:rounded-none bg-white shadow-2xl border-t sm:border-t-0 sm:border-l border-slate-200 flex flex-col`}
      >
        <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 mb-0.5 sm:hidden" />
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900 truncate">{title}</h3>
              {headerExtra}
            </div>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5 break-all">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="p-2 sm:p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">{children}</div>

        {footer && (
          <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-t border-slate-200 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
