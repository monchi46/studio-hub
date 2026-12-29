import type { EffectKind } from "./model";

const EFFECT_VISUAL_META: Record<
  EffectKind,
  { previewBg: string; badge?: string; desc: string }
> = {
  none: { previewBg: "linear-gradient(135deg,#262626,#1a1a1a)", desc: "Sin efecto" },
  bw: { previewBg: "linear-gradient(135deg,#ffffff 0%,#666 50%,#111 100%)", desc: "Monocromo" },
  warm: { previewBg: "linear-gradient(135deg,#f59e0b,#b45309,#451a03)", desc: "Tono cálido" },
  cool: { previewBg: "linear-gradient(135deg,#38bdf8,#1d4ed8,#0f172a)", desc: "Tono frío" },
  contrast: { previewBg: "linear-gradient(135deg,#fff 20%,#000 50%,#f5c518 85%)", desc: "Alto contraste" },
  vintage: { previewBg: "linear-gradient(135deg,#d6c096,#785a3a,#2b2016)", desc: "Cine retro" },
  datamosh: {
    previewBg: "repeating-linear-gradient(90deg,#f5c518 0 6px,#111 6px 12px,#ff4f9a 12px 18px,#222 18px 26px)",
    badge: "TD",
    desc: "Derretido P-frame",
  },
  tracking: {
    previewBg: "radial-gradient(circle at 30% 35%,#333,#111 70%)",
    badge: "TD",
    desc: "Cajas + líneas + XY",
  },
  mirror: { previewBg: "linear-gradient(90deg,#3b82f6 0%,#f5c518 50%,#3b82f6 100%)", badge: "TD", desc: "Simetría" },
  thermal: { previewBg: "linear-gradient(135deg,#1e0542,#9b1d75,#f97316,#fef08a)", badge: "TD", desc: "Cámara térmica" },
  kaleidoscope: { previewBg: "conic-gradient(#f5c518,#ff4f9a,#38bdf8,#f5c518)", badge: "TD", desc: "Simetría radial" },
  "neon-edge": { previewBg: "linear-gradient(135deg,#050505 35%,#00f0ff 50%,#050505 65%)", badge: "TD", desc: "Contornos neón" },
  ascii: { previewBg: "linear-gradient(135deg,#0b1f0e,#000)", badge: "TD", desc: "Caracteres ASCII" },
  liquid: { previewBg: "radial-gradient(circle at 60% 40%,#38bdf8,#6366f1,#111)", badge: "TD", desc: "Ondas líquidas" },
  feedback: { previewBg: "repeating-radial-gradient(circle,#f5c518 0 2px,#1a1a1a 2px 7px)", badge: "TD", desc: "Estela infinita" },
  "pixel-sort": {
    previewBg: "repeating-linear-gradient(180deg,#fff 0 3px,#888 3px 6px,#111 6px 12px,#f5c518 12px 15px)",
    badge: "TD",
    desc: "Ordenar píxeles",
  },
  "point-cloud": {
    previewBg: "radial-gradient(#fff 1.2px, transparent 1.2px) 0 0 / 6px 6px, #0d0d0d",
    badge: "TD",
    desc: "Nube de puntos 3D",
  },
  "slit-scan": {
    previewBg: "linear-gradient(90deg,#111,#f5c518,#ef4444,#38bdf8,#111)",
    badge: "TD",
    desc: "Barrido temporal",
  },
  "pixel-person": {
    previewBg: "repeating-conic-gradient(#262626 0% 25%, #f5c518 0% 50%) 50% / 10px 10px",
    badge: "GPU",
    desc: "Pixelar sujeto",
  },
  "person-mask": {
    previewBg: "linear-gradient(135deg,#0f172a 0%,#a855f7 45%,#f5c518 100%)",
    badge: "IA",
    desc: "Reemplazar persona (GIF/textura)",
  },
  depth: {
    previewBg: "linear-gradient(180deg,#ffffff 0%,#6b7280 55%,#000000 100%)",
    badge: "3D",
    desc: "Profundidad real 3D",
  },
  "gross-clip": {
    previewBg: "repeating-linear-gradient(90deg,#f5c518 0 8px,#181818 8px 16px,#ffffff 16px 20px,#181818 20px 28px)",
    badge: "BPM",
    desc: "Corte rítmico Gross",
  },
  adjustment: {
    previewBg: "linear-gradient(135deg,#2563eb 0%,#ffffff 50%,#f59e0b 100%)",
    badge: "CLR",
    desc: "Capa de ajuste de color",
  },
};

export function EffectPreviewThumb({ effect }: { effect: EffectKind }) {
  const meta = EFFECT_VISUAL_META[effect] ?? EFFECT_VISUAL_META.none;
  return (
    <span
      className="relative flex h-9 w-12 shrink-0 items-center justify-center overflow-hidden rounded-[7px] border border-white/15"
      style={{ background: meta.previewBg }}
    >
      {effect === "tracking" && (
        <svg viewBox="0 0 48 36" className="h-full w-full">
          <rect x="6" y="7" width="14" height="12" fill="none" stroke="#fff" strokeWidth="1.3" />
          <rect x="27" y="15" width="15" height="14" fill="none" stroke="#f5c518" strokeWidth="1.3" />
          <line x1="13" y1="13" x2="34" y2="22" stroke="#fff" strokeWidth="0.9" strokeOpacity="0.8" />
        </svg>
      )}
      {effect === "ascii" && (
        <span className="font-mono text-[8px] leading-none text-emerald-400">
          @#%<br />+=-
        </span>
      )}
      {meta.badge && (
        <span className="absolute right-0.5 bottom-0.5 rounded bg-black/80 px-1 font-mono text-[8px] font-bold text-[#f5c518]">
          {meta.badge}
        </span>
      )}
    </span>
  );
}

export function getEffectDescription(effect: EffectKind): string {
  return EFFECT_VISUAL_META[effect]?.desc ?? "";
}
