/**
 * Portadas minimalistas integradas de MonchiBeats (sin mascotas/gatos)
 * y generador de portada de color plano en 840x840 para Visuales.
 */

export interface MinimalCoverPreset {
  id: string;
  label: string;
  previewBg: string;
  draw: (ctx: CanvasRenderingContext2D, size: number) => void;
}

export const SOLID_COVER_SWATCHES = [
  { id: "olive", label: "Oliva", hex: "#6F7D34" },
  { id: "crimson", label: "Carmesí", hex: "#B82032" },
  { id: "cobalt", label: "Cobalto", hex: "#21469A" },
  { id: "violet", label: "Violeta", hex: "#5C359C" },
  { id: "emerald", label: "Esmeralda", hex: "#146B4E" },
  { id: "amber", label: "Ámbar", hex: "#B86E22" },
  { id: "charcoal", label: "Carbón", hex: "#1C1C20" },
  { id: "ivory", label: "Marfil", hex: "#EAEAE6" },
];

export const MINIMAL_COVER_PRESETS: MinimalCoverPreset[] = [
  {
    id: "obsidian-vinyl",
    label: "Vinilo",
    previewBg: "radial-gradient(circle at 35% 30%, #3a3a44, #0d0d10 72%)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, s, s);
      bg.addColorStop(0, "#1C1C22");
      bg.addColorStop(1, "#09090C");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const cx = s / 2;
      const cy = s / 2;
      const r = s * 0.38;
      const disc = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.08, cx, cy, r);
      disc.addColorStop(0, "#383842");
      disc.addColorStop(0.5, "#151519");
      disc.addColorStop(1, "#08080A");
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = disc;
      ctx.fill();

      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 2;
      for (let rad = r * 0.34; rad < r * 0.96; rad += s * 0.025) {
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = "#D4D4D8";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.055, 0, Math.PI * 2);
      ctx.fillStyle = "#0B0B0D";
      ctx.fill();
    },
  },
  {
    id: "olive-tape",
    label: "Oliva",
    previewBg: "linear-gradient(135deg, #7f8c39, #252b12)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, s, s);
      bg.addColorStop(0, "#87963B");
      bg.addColorStop(0.55, "#596326");
      bg.addColorStop(1, "#1B1F0C");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      ctx.fillStyle = "rgba(244, 242, 226, 0.14)";
      ctx.beginPath();
      ctx.arc(s * 0.72, s * 0.28, s * 0.34, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(244, 242, 226, 0.22)";
      ctx.lineWidth = 3;
      ctx.strokeRect(s * 0.11, s * 0.11, s * 0.78, s * 0.78);
    },
  },
  {
    id: "crimson-chrome",
    label: "Carmesí",
    previewBg: "radial-gradient(circle at 60% 35%, #ef3a4c, #24070c 72%)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, 0, s);
      bg.addColorStop(0, "#24080D");
      bg.addColorStop(1, "#0B0507");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const orb = ctx.createRadialGradient(s * 0.42, s * 0.36, s * 0.04, s * 0.5, s * 0.5, s * 0.42);
      orb.addColorStop(0, "#FF6E75");
      orb.addColorStop(0.38, "#D81E34");
      orb.addColorStop(0.8, "#5A0A16");
      orb.addColorStop(1, "rgba(18, 6, 9, 0)");
      ctx.fillStyle = orb;
      ctx.fillRect(0, 0, s, s);

      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.5, s * 0.22, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 220, 222, 0.35)";
      ctx.lineWidth = 4;
      ctx.stroke();
    },
  },
  {
    id: "cobalt-aura",
    label: "Cobalto",
    previewBg: "radial-gradient(circle at 35% 40%, #4d8eff, #08122b 75%)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, s, s);
      bg.addColorStop(0, "#0A1738");
      bg.addColorStop(1, "#050914");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const g1 = ctx.createRadialGradient(s * 0.34, s * 0.38, 10, s * 0.34, s * 0.38, s * 0.48);
      g1.addColorStop(0, "#66A6FF");
      g1.addColorStop(0.45, "#2354C8");
      g1.addColorStop(1, "rgba(10, 23, 56, 0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, s, s);

      const g2 = ctx.createRadialGradient(s * 0.72, s * 0.7, 10, s * 0.72, s * 0.7, s * 0.42);
      g2.addColorStop(0, "rgba(110, 215, 255, 0.55)");
      g2.addColorStop(1, "rgba(5, 9, 20, 0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, s, s);
    },
  },
  {
    id: "solar-horizon",
    label: "Ámbar",
    previewBg: "linear-gradient(180deg, #e07b39 0%, #6c2718 55%, #120907 100%)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, 0, s);
      bg.addColorStop(0, "#E38B42");
      bg.addColorStop(0.48, "#9E3B1E");
      bg.addColorStop(0.75, "#2E110C");
      bg.addColorStop(1, "#0D0706");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const sun = ctx.createRadialGradient(s * 0.5, s * 0.46, s * 0.02, s * 0.5, s * 0.46, s * 0.28);
      sun.addColorStop(0, "#FFE0B2");
      sun.addColorStop(0.5, "rgba(255, 160, 82, 0.65)");
      sun.addColorStop(1, "rgba(158, 59, 30, 0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, s, s);

      ctx.fillStyle = "rgba(13, 7, 6, 0.85)";
      ctx.fillRect(0, s * 0.56, s, s * 0.44);
    },
  },
  {
    id: "violet-glass",
    label: "Violeta",
    previewBg: "linear-gradient(135deg, #8b5cf6, #1d1038)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, s, s);
      bg.addColorStop(0, "#241145");
      bg.addColorStop(1, "#0B0714");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const g = ctx.createRadialGradient(s * 0.55, s * 0.42, 12, s * 0.55, s * 0.42, s * 0.5);
      g.addColorStop(0, "#B78CFF");
      g.addColorStop(0.45, "#6D3DD6");
      g.addColorStop(1, "rgba(11, 7, 20, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);

      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath();
      ctx.moveTo(s * 0.18, s * 0.78);
      ctx.lineTo(s * 0.52, s * 0.18);
      ctx.lineTo(s * 0.84, s * 0.78);
      ctx.closePath();
      ctx.fill();
    },
  },
  {
    id: "emerald-grid",
    label: "Esmeralda",
    previewBg: "radial-gradient(circle at 45% 40%, #10b981, #062119 76%)",
    draw: (ctx, s) => {
      const bg = ctx.createLinearGradient(0, 0, s, s);
      bg.addColorStop(0, "#0A3327");
      bg.addColorStop(1, "#04120E");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      const g = ctx.createRadialGradient(s * 0.5, s * 0.45, 8, s * 0.5, s * 0.45, s * 0.45);
      g.addColorStop(0, "#34D399");
      g.addColorStop(0.5, "#059669");
      g.addColorStop(1, "rgba(4, 18, 14, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);

      ctx.strokeStyle = "rgba(220, 255, 240, 0.12)";
      ctx.lineWidth = 2;
      const step = s / 8;
      for (let i = 1; i < 8; i++) {
        ctx.beginPath();
        ctx.moveTo(i * step, 0);
        ctx.lineTo(i * step, s);
        ctx.moveTo(0, i * step);
        ctx.lineTo(s, i * step);
        ctx.stroke();
      }
    },
  },
  {
    id: "paper-mono",
    label: "Mono B&N",
    previewBg: "linear-gradient(135deg, #ededeb 0%, #c8c8c4 52%, #18181b 52.5%, #09090b 100%)",
    draw: (ctx, s) => {
      ctx.fillStyle = "#EAEAE6";
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#121215";
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(s, s);
      ctx.lineTo(0, s);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.5, s * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = "#121215";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.5, s * 0.11, 0, Math.PI * 2);
      ctx.fillStyle = "#EAEAE6";
      ctx.fill();
    },
  },
];

const GENERATED_PRESET_IMAGES = new Map<string, HTMLImageElement>();

/** Renderiza una portada preset a un HTMLImageElement 840x840 cacheado. */
export function buildPresetCoverImage(preset: MinimalCoverPreset): Promise<HTMLImageElement> {
  const cached = GENERATED_PRESET_IMAGES.get(preset.id);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const size = 840;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) {
      reject(new Error("Canvas no disponible"));
      return;
    }
    preset.draw(ctx, size);
    const dataUrl = c.toDataURL("image/png");
    const img = new Image();
    img.onload = () => {
      GENERATED_PRESET_IMAGES.set(preset.id, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error("Error generando portada preset"));
    img.src = dataUrl;
  });
}

/** Genera una portada minimalista de color plano (con sutil acabado mate) en 840x840. */
export function buildSolidColorCoverImage(hex: string): Promise<HTMLImageElement> {
  const key = `solid:${hex.toUpperCase()}`;
  const cached = GENERATED_PRESET_IMAGES.get(key);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const size = 840;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) {
      reject(new Error("Canvas no disponible"));
      return;
    }
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, size, size);
    // Sutil caída de luz radial (apenas 8%) para dar acabado de estudio sin alterar el tono
    const vig = ctx.createRadialGradient(
      size * 0.42,
      size * 0.35,
      size * 0.05,
      size * 0.5,
      size * 0.5,
      size * 0.78
    );
    vig.addColorStop(0, "rgba(255,255,255,0.08)");
    vig.addColorStop(1, "rgba(0,0,0,0.12)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, size, size);

    const dataUrl = c.toDataURL("image/png");
    const img = new Image();
    img.onload = () => {
      GENERATED_PRESET_IMAGES.set(key, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error("Error generando portada de color plano"));
    img.src = dataUrl;
  });
}
