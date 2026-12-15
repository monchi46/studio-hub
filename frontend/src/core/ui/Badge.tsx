import type { ReactNode } from "react";

export function BpmBadge({ bpm }: { bpm: number | null | undefined }) {
  if (!bpm) {
    return <span className="font-mono text-xs text-[var(--label-3)]">—</span>;
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[var(--fill)] px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--text)]">
      {bpm}
      <span className="ml-1 text-[10px] text-[var(--label-3)]">BPM</span>
    </span>
  );
}

export function KeyBadge({ musicalKey }: { musicalKey: string | null | undefined }) {
  if (!musicalKey) {
    return <span className="font-mono text-xs text-[var(--label-3)]">—</span>;
  }
  const isMinor = musicalKey.endsWith("m");
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
        isMinor
          ? "bg-[#ffffff] text-[#000000]"
          : "bg-[var(--fill)] text-[var(--label-2)]"
      }`}
    >
      {musicalKey}
    </span>
  );
}

export function TagBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "emerald" | "sky";
}) {
  const styles = {
    neutral: "bg-[var(--fill)] text-[var(--label-2)]",
    accent: "bg-[#ffffff] text-[#000000]",
    emerald: "bg-[rgba(143,214,164,0.14)] text-[var(--ok)]",
    sky: "bg-[var(--fill-2)] text-[var(--text)]",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold tracking-tight ${styles}`}
    >
      {children}
    </span>
  );
}

export function EngineBadge({ mode }: { mode: "local" | "cloud" | "cron" }) {
  const cfg = {
    local: {
      dot: "led-dot led-online",
      label: "Local",
      cls: "bg-[rgba(143,214,164,0.13)] text-[var(--ok)]",
    },
    cloud: {
      dot: "led-dot bg-[var(--text)]",
      label: "Cloud",
      cls: "bg-[var(--fill)] text-[var(--label-2)]",
    },
    cron: {
      dot: "led-dot bg-[var(--label-3)]",
      label: "Auto 6h",
      cls: "bg-[var(--fill)] text-[var(--label-2)]",
    },
  }[mode];

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${cfg.cls}`}>
      <span className={cfg.dot} />
      <span>{cfg.label}</span>
    </span>
  );
}

export function KbdShortcut({ keys }: { keys: string }) {
  return (
    <kbd className="inline-flex h-5 items-center rounded-md border border-[var(--border)] bg-[var(--fill)] px-1.5 font-mono text-[10px] font-semibold text-[var(--label-2)]">
      {keys}
    </kbd>
  );
}
