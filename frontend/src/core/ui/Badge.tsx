import type { ReactNode } from "react";

export function BpmBadge({ bpm }: { bpm: number | null | undefined }) {
  if (!bpm) {
    return <span className="font-mono text-xs text-[var(--text-muted)]">—</span>;
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--text-primary)]">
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
      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${
        isMinor
          ? "border-[var(--accent)]/30 bg-[var(--accent)]/10 text-[var(--accent)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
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
    emerald: "border-[var(--status-online)]/30 bg-[var(--status-online)]/12 text-[var(--status-online)]",
    sky: "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]",
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium tracking-tight ${styles}`}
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
      cls: "border-[var(--status-online)]/25 bg-[var(--status-online)]/10 text-[var(--status-online)]",
    },
    cloud: {
      dot: "led-dot bg-[var(--accent)]",
      label: "Cloud • HF + Drive",
      cls: "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]",
    },
    cron: {
      dot: "led-dot bg-[var(--text-muted)]",
      label: "Cron 6h • Neon",
      cls: "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]",
    },
  }[mode];

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] ${cfg.cls}`}>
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
