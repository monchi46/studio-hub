import type { ReactNode } from "react";

export function BpmBadge({ bpm }: { bpm: number | null | undefined }) {
  if (!bpm) {
    return <span className="font-mono text-xs text-[var(--text-muted)]">—</span>;
  }
  return (
    <span className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--text-primary)]">
      {bpm}
      <span className="ml-1 text-[10px] text-[var(--text-muted)]">BPM</span>
    </span>
  );
}

export function KeyBadge({ musicalKey }: { musicalKey: string | null | undefined }) {
  if (!musicalKey) {
    return <span className="font-mono text-xs text-[var(--text-muted)]">—</span>;
  }
  const isMinor = musicalKey.endsWith("m");
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
        isMinor
          ? "border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent)]"
          : "border-sky-500/25 bg-sky-500/10 text-sky-300"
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
    neutral: "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
    accent: "border-[var(--accent)]/30 bg-[var(--accent)]/12 text-[var(--accent)]",
    emerald: "border-emerald-500/30 bg-emerald-500/12 text-emerald-300",
    sky: "border-sky-500/30 bg-sky-500/12 text-sky-300",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-tight ${styles}`}
    >
      {children}
    </span>
  );
}

export function EngineBadge({ mode }: { mode: "local" | "cloud" | "cron" }) {
  const cfg = {
    local: {
      dot: "led-dot led-online",
      label: "Local • Frontend",
      cls: "border-emerald-500/25 bg-emerald-500/10 text-emerald-300",
    },
    cloud: {
      dot: "led-dot bg-[var(--accent)]",
      label: "Cloud • HF + Drive",
      cls: "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]",
    },
    cron: {
      dot: "led-dot bg-sky-400",
      label: "Cron 6h • Neon",
      cls: "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]",
    },
  }[mode];

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] ${cfg.cls}`}>
      <span className={cfg.dot} />
      <span>{cfg.label}</span>
    </span>
  );
}

export function KbdShortcut({ keys }: { keys: string }) {
  return (
    <kbd className="inline-flex h-5 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
      {keys}
    </kbd>
  );
}
