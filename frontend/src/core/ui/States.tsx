import type { ReactNode } from "react";
import { CheckCircle2, Info } from "lucide-react";
import { CatMascot, type MascotVariant } from "./CatMascot";

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`yt-skel ${className}`} />;
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  /** Optional mascot variant; defaults to "cansado". Pass false to hide. */
  mascot?: MascotVariant | false;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  mascot = "cansado",
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {mascot ? (
        <div className="mb-3">
          <CatMascot variant={mascot} size={84} />
        </div>
      ) : (
        icon && (
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[14px] border border-[var(--border)] bg-[var(--fill)] text-[var(--label-3)]">
            {icon}
          </div>
        )
      )}
      <h3 className="text-[15px] font-[640] text-[var(--text)]">{title}</h3>
      <p className="mt-1.5 max-w-[46ch] text-[13px] leading-relaxed text-[var(--label-2)]">
        {description}
      </p>
      {action && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{action}</div>
      )}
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
      cls: "border-[var(--border)] bg-[var(--group)] text-[var(--text)]",
      icon: <Info className="h-4 w-4 shrink-0 text-[var(--label-2)]" />,
    },
    success: {
      cls: "border-[rgba(143,214,164,0.30)] bg-[rgba(143,214,164,0.12)] text-[var(--ok)]",
      icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ok)]" />,
    },
    warning: {
      cls: "border-[rgba(212,184,138,0.32)] bg-[rgba(212,184,138,0.12)] text-[var(--warn)]",
      icon: <CatMascot variant="sorprendido" size={44} className="-my-1" />,
    },
    error: {
      cls: "border-[rgba(255,138,128,0.32)] bg-[rgba(255,138,128,0.12)] text-[var(--err)]",
      icon: <CatMascot variant="error" size={44} className="-my-1" />,
    },
  }[tone];

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-center gap-3 rounded-[14px] border px-3.5 py-2.5 text-[12.5px] leading-relaxed ${cfg.cls}`}
    >
      {cfg.icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

