export interface CoverFinish {
  id: string;
  label: string;
  gradient: string;
}

export const COVER_FINISHES: CoverFinish[] = [
  { id: "amber-obsidian", label: "Ámbar OLED", gradient: "linear-gradient(135deg, #1E1B18 0%, #78350F 55%, #F59E0B 100%)" },
  { id: "cobalt-night", label: "Cobalto Noche", gradient: "linear-gradient(135deg, #0F172A 0%, #1E3A8A 60%, #38BDF8 100%)" },
  { id: "emerald-tape", label: "Cinta Esmeralda", gradient: "linear-gradient(135deg, #091410 0%, #065F46 58%, #34D399 100%)" },
  { id: "crimson-vinyl", label: "Vinilo Carmesí", gradient: "linear-gradient(135deg, #180C10 0%, #881337 55%, #FB7185 100%)" },
  { id: "violet-synth", label: "Synth Violeta", gradient: "linear-gradient(135deg, #140F23 0%, #4C1D95 55%, #A78BFA 100%)" },
  { id: "graphite-steel", label: "Grafito Studio", gradient: "linear-gradient(135deg, #0C0E12 0%, #272B36 55%, #64748B 100%)" },
];

export function resolveCoverGradient(finishId: string | null | undefined, seed: string): string {
  if (finishId) {
    const found = COVER_FINISHES.find((f) => f.id === finishId);
    if (found) return found.gradient;
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COVER_FINISHES[hash % COVER_FINISHES.length].gradient;
}
