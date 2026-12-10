import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] ${className}`}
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
        <div className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-medium text-[var(--text-primary)]">{title}</h3>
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
      cls: "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]",
      icon: <Info className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />,
    },
    success: {
      cls: "border-[var(--status-online)]/30 bg-[var(--status-online)]/10 text-[var(--status-online)]",
      icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-online)]" />,
    },
    warning: {
      cls: "border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent)]",
      icon: <AlertCircle className="h-4 w-4 shrink-0 text-[var(--accent)]" />,
    },
    error: {
      cls: "border-[var(--untitled-red)]/30 bg-[var(--untitled-red)]/10 text-[var(--untitled-red)]",
      icon: <AlertCircle className="h-4 w-4 shrink-0 text-[var(--untitled-red)]" />,
    },
  }[tone];

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-xs leading-relaxed ${cfg.cls}`}
    >
      {cfg.icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
