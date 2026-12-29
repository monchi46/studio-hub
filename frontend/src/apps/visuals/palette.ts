/**
 * Extracción perceptual de paleta desde la portada del beat en espacio OKLCH.
 * Garantiza contraste WCAG >= 4.5:1 en textos de acento (objetivo >= 5.0:1),
 * separación clara entre tramo sonado y por sonar, y fallback neutro limpio
 * en portadas monocromas (nunca amarillo fijo).
 */

export interface CoverPalette {
  mode: "chromatic" | "monochrome";
  /** Hex del color dominante bruto antes del solver de contraste. */
  rawDominant: string;
  /** Color acento principal (onda, barras, espectro, blob, controles). */
  accent: string;
  /** Versión oscura del mismo tono para tramo por sonar / barra inactiva. */
  accentDim: string;
  /** Texto de acento sobre fondo oscuro (#0E0E10 / #18181C), contraste >= 5.0:1. */
  textOnDark: string;
  /** Texto de acento sobre fondo claro (#F5F5F5), contraste >= 5.0:1. */
  textOnLight: string;
  /** Fondo oscuro base. */
  bgDark: string;
  /** Superficie oscura con tinte sutil del tono de la portada. */
  bgTint: string;
  /** Fondo claro base. */
  bgLight: string;
  /** Tripleta RGB "r, g, b" del acento principal para halos y degradados rgba(). */
  glowRgb: string;
  /** Contraste real verificado de textOnDark sobre #18181C. */
  contrastOnDark: number;
  /** Contraste real verificado de textOnLight sobre #F5F5F5. */
  contrastOnLight: number;
}

type Rgb = [number, number, number];

const BG_DARK_RGB: Rgb = [14, 14, 16]; // #0E0E10
const BG_CARD_RGB: Rgb = [24, 24, 28]; // #18181C
const BG_LIGHT_RGB: Rgb = [245, 245, 245]; // #F5F5F5

const PALETTE_CACHE = new Map<string, CoverPalette>();

export const NEUTRAL_PALETTE: CoverPalette = {
  mode: "monochrome",
  rawDominant: "#A0A0A4",
  accent: "#E4E4E7",
  accentDim: "#4A4A52",
  textOnDark: "#F4F4F5",
  textOnLight: "#27272A",
  bgDark: "#0E0E10",
  bgTint: "#1A1A1E",
  bgLight: "#F5F5F5",
  glowRgb: "228, 228, 231",
  contrastOnDark: 16.11,
  contrastOnLight: 13.66,
};

function srgbToLinear(c: number): number {
  const n = c / 255;
  return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, v)) * 255);
}

export function relativeLuminance(rgb: Rgb): number {
  const r = srgbToLinear(rgb[0]);
  const g = srgbToLinear(rgb[1]);
  const b = srgbToLinear(rgb[2]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function rgbToHex(rgb: Rgb): string {
  return (
    "#" +
    rgb
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function hexToRgbTuple(hex: string): Rgb | null {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function hexToRgbString(hex: string): string {
  const tuple = hexToRgbTuple(hex);
  if (!tuple) return "228, 228, 231";
  return `${tuple[0]}, ${tuple[1]}, ${tuple[2]}`;
}

function cbrtSigned(x: number): number {
  return Math.cbrt(x);
}

function rgbToOklch(rgb: Rgb): [number, number, number] {
  const r = srgbToLinear(rgb[0]);
  const g = srgbToLinear(rgb[1]);
  const b = srgbToLinear(rgb[2]);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = cbrtSigned(l);
  const m_ = cbrtSigned(m);
  const s_ = cbrtSigned(s);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const b_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const C = Math.hypot(a, b_);
  const H = ((Math.atan2(b_, a) * 180) / Math.PI + 360) % 360;
  return [L, C, H];
}

function oklchToLinearRgb(L: number, C: number, cosH: number, sinH: number): [number, number, number] {
  const a = C * cosH;
  const b = C * sinH;
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  return [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
}

function oklchToRgbGamut(L: number, C: number, H: number): Rgb {
  const rad = (H * Math.PI) / 180;
  const cosH = Math.cos(rad);
  const sinH = Math.sin(rad);

  const [r0, g0, b0] = oklchToLinearRgb(L, C, cosH, sinH);
  if (r0 >= -0.002 && r0 <= 1.002 && g0 >= -0.002 && g0 <= 1.002 && b0 >= -0.002 && b0 <= 1.002) {
    return [linearToSrgb(r0), linearToSrgb(g0), linearToSrgb(b0)];
  }

  let lo = 0;
  let hi = C;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) * 0.5;
    const [rr, gg, bb] = oklchToLinearRgb(L, mid, cosH, sinH);
    if (rr >= 0 && rr <= 1 && gg >= 0 && gg <= 1 && bb >= 0 && bb <= 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const [r, g, b] = oklchToLinearRgb(L, lo, cosH, sinH);
  return [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)];
}

function solveLForContrast(
  targetBg: Rgb,
  H: number,
  C: number,
  minRatio: number,
  goLighter: boolean,
  startL: number
): { L: number; rgb: Rgb } {
  const initial = oklchToRgbGamut(startL, C, H);
  if (contrastRatio(initial, targetBg) >= minRatio) {
    return { L: startL, rgb: initial };
  }

  let lo = goLighter ? startL : 0.12;
  let hi = goLighter ? 0.98 : startL;
  let bestL = goLighter ? 0.98 : 0.12;
  let bestRgb = oklchToRgbGamut(bestL, C, H);

  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) * 0.5;
    const cand = oklchToRgbGamut(mid, C, H);
    if (contrastRatio(cand, targetBg) >= minRatio) {
      bestL = mid;
      bestRgb = cand;
      if (goLighter) hi = mid;
      else lo = mid;
    } else {
      if (goLighter) lo = mid;
      else hi = mid;
    }
  }

  return { L: bestL, rgb: bestRgb };
}

function buildChromaticPaletteFromRgb(domRgb: Rgb): CoverPalette {
  const [L0, C0, H0] = rgbToOklch(domRgb);
  if (C0 < 0.028) {
    return { ...NEUTRAL_PALETTE, rawDominant: rgbToHex(domRgb) };
  }

  const cAcc = Math.max(0.068, Math.min(0.175, C0 * 1.05));
  const lAccInit = Math.max(0.56, Math.min(0.75, L0 >= 0.56 ? L0 : 0.56 + L0 * 0.24));
  const { L: lAcc, rgb: accentRgb } = solveLForContrast(
    BG_CARD_RGB,
    H0,
    cAcc,
    4.6,
    true,
    lAccInit
  );

  const { rgb: textDarkRgb } = solveLForContrast(
    BG_CARD_RGB,
    H0,
    Math.min(cAcc, 0.145),
    5.0,
    true,
    Math.max(lAcc, 0.65)
  );

  const { rgb: textLightRgb } = solveLForContrast(
    BG_LIGHT_RGB,
    H0,
    Math.min(cAcc, 0.14),
    5.0,
    false,
    Math.min(0.48, L0)
  );

  const lDim = Math.max(0.28, Math.min(0.38, lAcc * 0.48));
  const accentDimRgb = oklchToRgbGamut(lDim, cAcc * 0.72, H0);
  const bgTintRgb = oklchToRgbGamut(0.17, Math.min(0.032, cAcc * 0.28), H0);

  return {
    mode: "chromatic",
    rawDominant: rgbToHex(domRgb),
    accent: rgbToHex(accentRgb),
    accentDim: rgbToHex(accentDimRgb),
    textOnDark: rgbToHex(textDarkRgb),
    textOnLight: rgbToHex(textLightRgb),
    bgDark: rgbToHex(BG_DARK_RGB),
    bgTint: rgbToHex(bgTintRgb),
    bgLight: rgbToHex(BG_LIGHT_RGB),
    glowRgb: `${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}`,
    contrastOnDark: Number(contrastRatio(textDarkRgb, BG_CARD_RGB).toFixed(2)),
    contrastOnLight: Number(contrastRatio(textLightRgb, BG_LIGHT_RGB).toFixed(2)),
  };
}

/**
 * Extrae y cachea una paleta completa OKLCH desde la portada.
 * Cálculo 32x32 (< 0.5 ms), jamás se ejecuta dentro de drawFrame.
 */
export function extractCoverPalette(
  img: HTMLImageElement | null,
  cacheKey?: string
): CoverPalette {
  if (!img || !img.complete || img.naturalWidth === 0) {
    return NEUTRAL_PALETTE;
  }

  const key = cacheKey || img.currentSrc || img.src || "";
  if (key && PALETTE_CACHE.has(key)) {
    return PALETTE_CACHE.get(key)!;
  }

  try {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return NEUTRAL_PALETTE;

    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;

    // 18 sectores de tono OKLCH (20 deg c/u), ponderados por C^2
    const bins = Array.from({ length: 18 }, () => ({ w: 0, r: 0, g: 0, b: 0, n: 0 }));
    let chromaticPixels = 0;
    let totalOpaque = 0;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      totalOpaque += 1;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [L, C, H] = rgbToOklch([r, g, b]);
      if (L < 0.1 || L > 0.95 || C < 0.032) continue;

      chromaticPixels += 1;
      const lumWeight = Math.max(0.3, 1 - Math.abs(L - 0.56) * 0.55);
      const w = C * C * lumWeight;
      const bi = Math.floor(H / 20) % 18;
      bins[bi].w += w;
      bins[bi].r += r * w;
      bins[bi].g += g * w;
      bins[bi].b += b * w;
      bins[bi].n += 1;
    }

    let bestIdx = 0;
    for (let i = 1; i < bins.length; i++) {
      if (bins[i].w > bins[bestIdx].w) bestIdx = i;
    }

    const chromaticRatio = chromaticPixels / Math.max(1, totalOpaque);
    let palette: CoverPalette;
    if (chromaticRatio < 0.025 || bins[bestIdx].w <= 0.008) {
      palette = NEUTRAL_PALETTE;
    } else {
      let wSum = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const neighbors: [number, number][] = [
        [-1, 0.45],
        [0, 1.0],
        [1, 0.45],
      ];
      for (const [offset, mult] of neighbors) {
        const bkt = bins[(bestIdx + offset + 18) % 18];
        wSum += bkt.w * mult;
        rSum += bkt.r * mult;
        gSum += bkt.g * mult;
        bSum += bkt.b * mult;
      }
      const domRgb: Rgb = [
        Math.round(rSum / wSum),
        Math.round(gSum / wSum),
        Math.round(bSum / wSum),
      ];
      palette = buildChromaticPaletteFromRgb(domRgb);
    }

    if (key) {
      if (PALETTE_CACHE.size > 64) {
        const firstKey = PALETTE_CACHE.keys().next().value;
        if (firstKey) PALETTE_CACHE.delete(firstKey);
      }
      PALETTE_CACHE.set(key, palette);
    }
    return palette;
  } catch {
    return NEUTRAL_PALETTE;
  }
}

/**
 * Aplica un override manual de acento (Ajustes) derivando igualmente
 * accentDim, textOnDark, textOnLight y bgTint coherentes y legibles.
 */
export function applyAccentOverride(base: CoverPalette, customAccentHex: string): CoverPalette {
  const clean = customAccentHex.trim();
  if (!clean) return base;
  const rgb = hexToRgbTuple(clean);
  if (!rgb) return base;
  const derived = buildChromaticPaletteFromRgb(rgb);
  // Respetar el hex exacto elegido por el usuario en accent / glowRgb,
  // manteniendo textOnDark/textOnLight con contraste seguro >= 5.0:1.
  return {
    ...derived,
    accent: rgbToHex(rgb),
    glowRgb: `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`,
  };
}
