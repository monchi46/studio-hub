import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-white/[0.04] border border-white/[0.03] ${className}`}
    />
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && (
        <div className="oled-well mb-3.5 flex h-11 w-11 items-center justify-center rounded-xl text-[var(--accent)]">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-1.5 max-w-[46ch] text-xs leading-relaxed text-[var(--text-secondary)]">
        {description}
      </p>
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{action}</div>}
    </div>
  );
}

export function AlertBanner({
  tone = "info",
  children,
}: {
  tone?: "info" | "success" | "error" | "warning";
  children: ReactNode;
}) {
  const cfg = {
    info: {
      cls: "border-sky-500/30 bg-sky-500/10 text-sky-200",
      icon: <Info className="h-4 w-4 shrink-0 text-sky-400" />,
    },
    success: {
      cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
      icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />,
    },
    warning: {
      cls: "border-amber-500/30 bg-amber-500/10 text-amber-200",
      icon: <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />,
    },
    error: {
      cls: "border-red-500/30 bg-red-500/10 text-red-200",
      icon: <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />,
    },
  }[tone];

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${cfg.cls}`}
    >
      {cfg.icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
