import { ChevronDown, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`bg-white border border-slate-200/85 rounded-xl ${className}`}>{children}</div>;
}

export function MetricStrip({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`bg-white border border-slate-200/85 rounded-xl grid grid-cols-2 lg:grid-cols-4 [&>*]:border-slate-200/75 [&>*:nth-child(2n)]:border-l lg:[&>*:nth-child(2n)]:border-l-0 [&>*:nth-child(n+3)]:border-t lg:[&>*:nth-child(n+3)]:border-t-0 lg:[&>*:not(:first-child)]:border-l overflow-hidden ${className}`}
    >
      {children}
    </div>
  );
}

export function MetricCell({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="px-4 py-3.5 sm:px-5 sm:py-4 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 truncate">{label}</span>
        {icon}
      </div>
      <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 tabular-nums">{value}</div>
      {hint && <div className="text-xs text-slate-500 mt-0.5 truncate">{hint}</div>}
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const styles =
    variant === "primary"
      ? "bg-[#0A2E2B] hover:bg-[#0F423E] text-white border border-[#0A2E2B]"
      : variant === "danger"
        ? "bg-white hover:bg-rose-50 text-rose-700 border border-rose-200"
        : variant === "ghost"
          ? "bg-transparent hover:bg-slate-100/90 text-slate-600 hover:text-[#0A2E2B] border border-transparent"
          : "bg-white hover:bg-slate-50 text-[#0A2E2B] border border-slate-200 hover:border-slate-300";

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-lg sm:rounded-md text-sm font-medium transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${styles} ${className}`}
    />
  );
}

export function MonogramAvatar({
  name,
  size = "md",
}: {
  name: string;
  size?: "sm" | "md";
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  const sizeClass = size === "sm" ? "w-8 h-8 text-[11px] rounded-lg" : "w-9 h-9 text-xs rounded-lg";
  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} bg-emerald-50/90 border border-emerald-200/70 text-[#0A2E2B] font-semibold flex items-center justify-center shrink-0 select-none`}
    >
      {initials || "•"}
    </div>
  );
}

export function StatusDot({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "success" | "warn" | "danger" | "info";
  children: ReactNode;
}) {
  const dotColors = {
    neutral: "bg-slate-400",
    success: "bg-emerald-500",
    warn: "bg-amber-500",
    danger: "bg-rose-500",
    info: "bg-[#04786E]",
  };
  const textColors = {
    neutral: "text-slate-600",
    success: "text-emerald-700",
    warn: "text-amber-700",
    danger: "text-rose-700",
    info: "text-[#04786E]",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textColors[tone]}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColors[tone]}`} aria-hidden="true" />
      {children}
    </span>
  );
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full px-3 py-2.5 sm:py-2 bg-white border border-slate-200/95 rounded-lg sm:rounded-md text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-[#04786E] disabled:bg-slate-50 disabled:text-slate-500 ${className}`}
    />
  );
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-medium text-slate-600 mb-1.5">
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
    info: "bg-teal-50 text-[#04786E] border-teal-200",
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
      ? "bg-emerald-50/70 border-emerald-200/80 border-l-[3px] border-l-emerald-500 text-emerald-950"
      : tone === "danger"
        ? "bg-rose-50/70 border-rose-200/80 border-l-[3px] border-l-rose-500 text-rose-950"
        : "bg-slate-50/90 border-slate-200/85 border-l-[3px] border-l-[#04786E] text-slate-800";
  return <div className={`px-3.5 py-3 rounded-lg border text-xs sm:text-sm leading-relaxed break-words ${styles}`}>{children}</div>;
}

export function FeedbackBanners({ error, notice }: { error: string | null; notice: string | null }) {
  if (!error && !notice) return null;
  return (
    <div className="mb-4">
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
    <div className="mb-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-[22px] font-semibold text-[#0A2E2B] tracking-tight break-words">{title}</h1>
        {description && <p className="text-xs sm:text-[13px] text-slate-500 mt-0.5 leading-relaxed">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 min-w-0 w-full lg:w-auto lg:shrink-0">{actions}</div>}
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
    <div className="-mx-3.5 px-3.5 sm:mx-0 sm:px-0 mb-4 sm:mb-6 border-b border-slate-200 flex flex-nowrap sm:flex-wrap gap-1 overflow-x-auto no-scrollbar">
      {items.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`px-3.5 sm:px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 -mb-px transition cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 ${
              active
                ? "border-[#04786E] text-[#0A2E2B]"
                : "border-transparent text-slate-500 hover:text-[#0A2E2B] hover:border-teal-200"
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ${
                  active ? "bg-[#0A2E2B] text-white" : "bg-slate-100 text-slate-600"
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
    <div className="p-6 sm:p-8 text-center">
      <div className="text-sm font-medium text-slate-900">{title}</div>
      {description && <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="p-3.5 sm:p-4 min-w-0">
      <div className="text-[11px] sm:text-xs font-medium uppercase tracking-wide text-slate-500 break-words">{label}</div>
      <div className="text-xl sm:text-2xl font-semibold text-[#0A2E2B] mt-1 sm:mt-1.5 tabular-nums">{value}</div>
      {hint && <div className="text-[11px] sm:text-xs text-slate-500 mt-1 leading-snug break-words">{hint}</div>}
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
  return <Loader2 aria-hidden="true" className={`animate-spin text-[#04786E] shrink-0 ${sizeClass} ${className}`} />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-slate-200/80 ${className}`} />;
}

export function BrandLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const uid = useId().replace(/:/g, "");
  const cGradId = `csLogoC-${uid}`;
  const swooshId = `csLogoSwoosh-${uid}`;
  const dim = size === "sm" ? "w-8 h-8" : size === "lg" ? "w-11 h-11" : "w-9 h-9";
  return (
    <svg viewBox="0 0 64 64" fill="none" className={`${dim} shrink-0`} aria-hidden="true">
      <defs>
        <linearGradient id={cGradId} x1="14" y1="9" x2="50" y2="55" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#04786E" />
          <stop offset="48%" stopColor="#00B87C" />
          <stop offset="100%" stopColor="#1FE04D" />
        </linearGradient>
        <linearGradient id={swooshId} x1="5" y1="40" x2="46" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00F0B5" />
          <stop offset="100%" stopColor="#0EC866" />
        </linearGradient>
      </defs>
      <g transform="translate(1.8, 0)">
        {/* Mathematically smooth tapered C-crescent */}
        <path
          d="M51.7 17.0 A22.5 22.5 0 1 0 51.7 47.0 L46.6 41.8 A13.8 13.8 0 1 1 46.6 22.2 Z"
          fill={`url(#${cGradId})`}
        />
        {/* Subtle dimensional upper ribbon highlight */}
        <path
          d="M44.5 14.5 A19.5 19.5 0 0 0 15.2 26.5 A17 17 0 0 1 42.5 17.8 Z"
          fill="#2DD4BF"
          fillOpacity="0.32"
        />
        {/* Sweeping dynamic orbital ribbon */}
        <path
          d="M14.5 34.5 C4.5 39.2 4.2 47.8 15.8 50.8 C26.8 53.6 38.2 49.4 46.2 41.8 C36.8 47.0 25.0 49.2 15.8 46.2 C9.2 44.0 9.0 39.5 14.5 34.5 Z"
          fill={`url(#${swooshId})`}
        />
        {/* Campus graduation cap & tassel */}
        <path d="M39 22.4 L53.4 28.0 L39 33.6 L24.6 28.0 Z" fill="#0A2E2B" />
        <path
          d="M30.2 31.8 V36.2 C30.2 38.5 34.1 40.2 39 40.2 C43.9 40.2 47.8 38.5 47.8 36.2 V31.8 L39 35.3 Z"
          fill="#0A2E2B"
        />
        <path d="M51.2 28.8 V36.2" stroke="#0A2E2B" strokeWidth="1.9" strokeLinecap="round" />
        <circle cx="51.2" cy="36.2" r="1.4" fill="#0A2E2B" />
        <path
          d="M51.2 36.8 L52.8 40.2 C52.8 41.0 52.1 41.6 51.2 41.6 C50.3 41.6 49.6 41.0 49.6 40.2 Z"
          fill="#0A2E2B"
        />
      </g>
    </svg>
  );
}

export function BrandWordmark({ className = "text-xs" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-tight ${className}`}>
      <span className="text-[#0A2E2B]">Campus</span>
      <span className="text-[#16C952]">Sphere</span>
    </span>
  );
}

export function DataLoadingView({ label = "Loading..." }: { label?: string }) {
  const uid = useId().replace(/:/g, "");
  const ringGradId = `cbLoaderGrad-${uid}`;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      aria-busy="true"
      className="flex flex-col items-center justify-center min-h-[260px] py-10 px-4 text-center select-none"
    >
      <div className="relative flex items-center justify-center w-[84px] h-[84px] mb-3.5">
        {/* Clean crisp white circular medallion */}
        <div
          aria-hidden="true"
          className="absolute inset-[5px] rounded-full bg-white shadow-[0_6px_20px_-4px_rgba(10,46,43,0.10)]"
        />
        {/* Precision SVG ring with smooth rounded stroke caps */}
        <svg viewBox="0 0 84 84" className="absolute inset-0 w-[84px] h-[84px] animate-cb-arc-rotate" aria-hidden="true">
          <defs>
            <linearGradient id={ringGradId} x1="8" y1="8" x2="76" y2="76" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#04786E" />
              <stop offset="50%" stopColor="#00B87C" />
              <stop offset="100%" stopColor="#1FE04D" />
            </linearGradient>
          </defs>
          <circle cx="42" cy="42" r="38" fill="none" stroke="#E6F2EE" strokeWidth="3.5" />
          <circle
            cx="42"
            cy="42"
            r="38"
            fill="none"
            stroke={`url(#${ringGradId})`}
            strokeWidth="3.5"
            strokeLinecap="round"
            className="animate-cb-arc-dash"
          />
        </svg>
        {/* Optically centered CampusSphere logo */}
        <div className="relative flex items-center justify-center">
          <BrandLogo size="lg" />
        </div>
      </div>

      <BrandWordmark className="text-base" />
      <div className="mt-1 text-[13px] font-medium text-slate-500">{label}</div>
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
    <div className="flex items-center justify-center min-h-[380px]">
      <DataLoadingView label={label} />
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
  buttonClassName = "",
}: {
  label: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  variant?: "primary" | "secondary";
  align?: "left" | "right";
  buttonClassName?: string;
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
        className={buttonClassName}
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
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-[#0A2E2B]/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${maxWidthClass} h-[92dvh] sm:h-full rounded-t-2xl sm:rounded-none bg-white shadow-2xl border-t sm:border-t-0 sm:border-l border-emerald-950/15 flex flex-col`}
      >
        <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mt-2.5 mb-0.5 sm:hidden" />
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0 bg-[#F6FAF8]">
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
