import { resamplePeaks, sampleRealAmplitude } from "../audioAnalysis";
import {
  CANVAS_H,
  CANVAS_W,
  drawCompactBrandMark,
  drawInstagramPills,
  formatTimecodeShort,
  type VisualRenderState,
  type VisualTemplateDef,
} from "./types";

// Caché de sprite difuminado y saturado para fondo vivo estilo Apple Music (vvault-01)
// Usa downscale bilineal nativo (GPU-acelerado incluso en iOS Safari donde ctx.filter va lento)
let cachedBlurKey = "";
let cachedBlurCanvas: HTMLCanvasElement | null = null;

function getBlurredCoverCanvas(img: HTMLImageElement): HTMLCanvasElement | null {
  const key = img.currentSrc || img.src || "cover";
  if (cachedBlurCanvas && cachedBlurKey === key) return cachedBlurCanvas;
  try {
    // Paso 1: reducir a 24x24 para generar blur suave 100% en GPU sin coste CPU
    const tiny = document.createElement("canvas");
    tiny.width = 24;
    tiny.height = 24;
    const tctx = tiny.getContext("2d");
    if (!tctx) return null;
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "medium";
    const s0 = Math.max(tiny.width / img.naturalWidth, tiny.height / img.naturalHeight) * 1.16;
    const dw0 = img.naturalWidth * s0;
    const dh0 = img.naturalHeight * s0;
    tctx.drawImage(img, (tiny.width - dw0) / 2, (tiny.height - dh0) / 2, dw0, dh0);

    // Paso 2: reescalar suave a 144x144 (efecto difusión orgánica tipo Apple Music)
    const c = document.createElement("canvas");
    c.width = 144;
    c.height = 144;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(tiny, 0, 0, c.width, c.height);
    // Realce cromático ligero sin usar ctx.filter
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = 0.45;
    ctx.drawImage(tiny, 0, 0, c.width, c.height);
    ctx.restore();

    cachedBlurCanvas = c;
    cachedBlurKey = key;
    return c;
  } catch {
    return null;
  }
}

// Caché de sombra flotante de portada (evita ctx.shadowBlur = 54 en CPU cada frame en iPhone)
let cachedCoverShadowKey = "";
let cachedCoverShadowCanvas: HTMLCanvasElement | null = null;
const COVER_SHADOW_PAD = 96;

function getCoverShadowSprite(w: number, h: number, radius: number): HTMLCanvasElement | null {
  const key = `${w}x${h}|${radius}`;
  if (cachedCoverShadowCanvas && cachedCoverShadowKey === key) return cachedCoverShadowCanvas;
  try {
    const c = document.createElement("canvas");
    c.width = w + COVER_SHADOW_PAD * 2;
    c.height = h + COVER_SHADOW_PAD * 2 + 26;
    const cx = c.getContext("2d");
    if (!cx) return null;
    cx.shadowColor = "rgba(0, 0, 0, 0.56)";
    cx.shadowBlur = 54;
    cx.shadowOffsetY = 26;
    cx.fillStyle = "#121215";
    cx.beginPath();
    cx.roundRect(COVER_SHADOW_PAD, COVER_SHADOW_PAD, w, h, radius);
    cx.fill();
    cachedCoverShadowCanvas = c;
    cachedCoverShadowKey = key;
    return c;
  } catch {
    return null;
  }
}

/** Fondo vivo estilo Apple Music Now Playing: capas orgánicas del sprite difuminado en deriva lenta. */
function drawAppleMusicBackdrop(
  ctx: CanvasRenderingContext2D,
  state: VisualRenderState
) {
  const t = state.elapsedSec;
  ctx.fillStyle = "#0B0A0E";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const blurred = state.coverImg ? getBlurredCoverCanvas(state.coverImg) : null;
  if (blurred) {
    ctx.save();
    ctx.globalAlpha = 0.88;
    const baseScale = Math.max(CANVAS_W / blurred.width, CANVAS_H / blurred.height) * 1.18;
    const bw = blurred.width * baseScale;
    const bh = blurred.height * baseScale;
    ctx.drawImage(blurred, (CANVAS_W - bw) / 2, (CANVAS_H - bh) / 2, bw, bh);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = 0.42;
    ctx.translate(
      CANVAS_W * 0.42 + Math.sin(t * 0.34) * 130,
      CANVAS_H * 0.32 + Math.cos(t * 0.27) * 110
    );
    ctx.rotate(t * 0.09);
    const s1 = 1340 + Math.sin(t * 0.22) * 90;
    ctx.drawImage(blurred, -s1 / 2, -s1 / 2, s1, s1);
    ctx.restore();

    if (state.isExport) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.22;
      ctx.translate(
        CANVAS_W * 0.62 + Math.cos(t * 0.29) * 120,
        CANVAS_H * 0.72 + Math.sin(t * 0.31) * 120
      );
      ctx.rotate(-t * 0.07 + 1.4);
      const s2 = 1280 + Math.cos(t * 0.19) * 85;
      ctx.drawImage(blurred, -s2 / 2, -s2 / 2, s2, s2);
      ctx.restore();
    }
    ctx.restore();
  } else {
    const g1 = ctx.createRadialGradient(
      CANVAS_W * 0.35 + Math.sin(t * 0.35) * 110,
      CANVAS_H * 0.34 + Math.cos(t * 0.28) * 90,
      40,
      CANVAS_W * 0.45,
      CANVAS_H * 0.4,
      920
    );
    g1.addColorStop(0, `rgba(${state.palette.glowRgb}, 0.34)`);
    g1.addColorStop(0.55, state.palette.bgTint);
    g1.addColorStop(1, "rgba(10, 10, 14, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  const overlay = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
  overlay.addColorStop(0, "rgba(10, 10, 14, 0.32)");
  overlay.addColorStop(0.42, "rgba(10, 10, 14, 0.42)");
  overlay.addColorStop(0.75, "rgba(8, 8, 12, 0.68)");
  overlay.addColorStop(1, "rgba(6, 6, 9, 0.86)");
  ctx.fillStyle = overlay;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
}

// Sprite de portada escalada/recortada por tamaño (capa estática de export)
const coverSpriteCache = new Map<string, HTMLCanvasElement>();
function getCoverSprite(
  img: HTMLImageElement,
  w: number,
  h: number,
  radius: number
): HTMLCanvasElement | null {
  const key = `${img.currentSrc || img.src}|${w}x${h}|${radius}`;
  const hit = coverSpriteCache.get(key);
  if (hit) return hit;
  try {
    const c = document.createElement("canvas");
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    const cx = c.getContext("2d");
    if (!cx) return null;
    cx.beginPath();
    cx.roundRect(0, 0, w, h, radius);
    cx.clip();
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    cx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    if (coverSpriteCache.size > 8) coverSpriteCache.clear();
    coverSpriteCache.set(key, c);
    return c;
  } catch {
    return null;
  }
}

function drawCoverRounded(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fallbackTint: string
) {
  if (img && img.complete && img.naturalWidth > 0) {
    // Capa estática: portada pre-escalada y recortada una vez por tamaño;
    // por frame solo un drawImage 1:1 en vez de remuestrear la foto entera.
    const sprite = getCoverSprite(img, Math.round(w), Math.round(h), radius);
    if (sprite) {
      ctx.drawImage(sprite, x, y, w, h);
      return;
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.clip();
  if (img && img.complete && img.naturalWidth > 0) {
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, fallbackTint);
    grad.addColorStop(1, "#121215");
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    // Disco sutil minimalista como placeholder limpio
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.24, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.06, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fill();
  }
  ctx.restore();
}

function getClipProgress(state: VisualRenderState): number {
  if (!state.isExport && state.isPreviewPaused && state.elapsedSec <= 0.01) {
    return 0.38;
  }
  const dur = Math.max(0.1, state.clipDuration);
  return Math.max(0, Math.min(1, state.elapsedSec / dur));
}

function getCurrentTrackPos(state: VisualRenderState): { cur: number; total: number } {
  const cur = state.startOffset + Math.max(0, state.elapsedSec);
  const total = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  return { cur, total };
}

// Caché de Path2D para evitar 220 fillRect + resamplePeaks en cada frame (60-120 fps fluidos en iPhone)
let cachedWavePathKey = "";
let cachedWavePeaksRef: number[] | null = null;
let cachedWavePath: Path2D | null = null;

function getOrBuildWavePath(
  peaksRaw: number[],
  x: number,
  y: number,
  w: number,
  h: number,
  barCount: number,
  minR: number,
  gap: number
): Path2D {
  const key = `${x}|${y}|${w}|${h}|${barCount}|${minR}|${gap}|${peaksRaw.length}`;
  if (cachedWavePath && cachedWavePeaksRef === peaksRaw && cachedWavePathKey === key) {
    return cachedWavePath;
  }

  const peaks =
    peaksRaw.length > 0
      ? resamplePeaks(peaksRaw, barCount)
      : Array.from({ length: barCount }, (_, i) => {
          const t = i / barCount;
          return 0.25 + 0.55 * Math.abs(Math.sin(t * 29) * Math.cos(t * 11 + 0.6));
        });

  const midY = y + h / 2;
  const halfMax = h * 0.48;
  const step = w / barCount;
  const barW = Math.max(1.5, step - gap) + (gap === 0 ? 0.6 : 0);

  const path = new Path2D();
  for (let i = 0; i < barCount; i++) {
    const amp = Math.max(minR, peaks[i]);
    const bh = amp * halfMax * 2;
    const bx = x + i * step;
    path.rect(bx, midY - bh / 2, barW, bh);
  }

  cachedWavePeaksRef = peaksRaw;
  cachedWavePathKey = key;
  cachedWavePath = path;
  return path;
}

/**
 * Onda continua sólida de alta densidad (estilo vvault / Apple Music) con:
 *  - profundidad vertical sutil opcional en el tramo sonado
 *  - halo luminoso (playhead bloom) justo donde barre el cabezal en `splitX`
 */
function drawContinuousBlockWaveform(
  ctx: CanvasRenderingContext2D,
  peaksRaw: number[],
  x: number,
  y: number,
  w: number,
  h: number,
  progress: number,
  playedColor: string,
  unplayedColor: string,
  opts?: {
    fadeRightToBg?: string;
    fadeBothEdgesBg?: string;
    bars?: number;
    minRatio?: number;
    gapPx?: number;
    playheadGlow?: {
      rgb: string;
      radiusX?: number;
      verticalDepth?: boolean;
      ambientStrength?: number;
    };
  }
) {
  const barCount = opts?.bars ?? 180;
  const gap = opts?.gapPx ?? 0;
  const minR = opts?.minRatio ?? 0.08;
  const splitX = x + w * progress;
  const wavePath = getOrBuildWavePath(peaksRaw, x, y, w, h, barCount, minR, gap);
  const glow = opts?.playheadGlow;

  // Halo ambiental sutil detrás del cabezal (ilumina el fondo al barrer la onda)
  if (glow && progress > 0.005 && progress < 0.995) {
    const rx = glow.radiusX ?? 105;
    const ambStrength = glow.ambientStrength ?? 0.20;
    const midY = y + h / 2;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const amb = ctx.createRadialGradient(splitX, midY, 4, splitX, midY, Math.max(rx * 1.45, h * 0.42));
    amb.addColorStop(0, `rgba(${glow.rgb}, ${ambStrength})`);
    amb.addColorStop(0.45, `rgba(${glow.rgb}, ${(ambStrength * 0.35).toFixed(3)})`);
    amb.addColorStop(1, `rgba(${glow.rgb}, 0)`);
    ctx.fillStyle = amb;
    ctx.fillRect(
      Math.max(0, splitX - rx * 1.9),
      Math.max(0, y - h * 0.12),
      rx * 3.8,
      h * 1.24
    );
    ctx.restore();
  }

  const drawPathInClip = (clipX: number, clipW: number, fillStyle: string | CanvasGradient) => {
    if (clipW <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, y, clipW, h);
    ctx.clip();
    ctx.fillStyle = fillStyle;
    ctx.fill(wavePath);
    ctx.restore();
  };

  // Tramo sonado (con profundidad vertical premium si se activa)
  let playedStyle: string | CanvasGradient = playedColor;
  if (glow?.verticalDepth) {
    const vg = ctx.createLinearGradient(0, y, 0, y + h);
    vg.addColorStop(0, `rgba(${glow.rgb}, 0.84)`);
    vg.addColorStop(0.32, playedColor);
    vg.addColorStop(0.5, playedColor);
    vg.addColorStop(0.68, playedColor);
    vg.addColorStop(1, `rgba(${glow.rgb}, 0.84)`);
    playedStyle = vg;
  }
  drawPathInClip(x, splitX - x, playedStyle);

  // Tramo por sonar (con desvanecimiento progresivo hacia el fondo si se indica)
  let unplayedStyle: string | CanvasGradient = unplayedColor;
  if (opts?.fadeRightToBg) {
    const g = ctx.createLinearGradient(splitX, 0, x + w, 0);
    g.addColorStop(0, unplayedColor);
    g.addColorStop(0.68, opts.fadeRightToBg);
    g.addColorStop(1, opts.fadeRightToBg);
    unplayedStyle = g;
  }
  drawPathInClip(splitX, x + w - splitX, unplayedStyle);

  // Destello luminoso sobre las barras de la onda justo donde pasa el playhead (estilo vvault / Apple Music)
  if (glow && progress > 0.005 && progress < 0.995) {
    const rx = glow.radiusX ?? 105;
    const gLeft = Math.max(x, splitX - rx);
    const gRight = Math.min(x + w, splitX + rx * 0.52);
    if (gRight > gLeft) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.beginPath();
      ctx.rect(gLeft, y, gRight - gLeft, h);
      ctx.clip();

      const bloomGrad = ctx.createLinearGradient(splitX - rx, 0, splitX + rx * 0.52, 0);
      bloomGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
      bloomGrad.addColorStop(0.42, `rgba(${glow.rgb}, 0.24)`);
      bloomGrad.addColorStop(0.64, "rgba(255, 255, 255, 0.72)");
      bloomGrad.addColorStop(0.69, "rgba(255, 255, 255, 0.92)");
      bloomGrad.addColorStop(0.76, `rgba(${glow.rgb}, 0.34)`);
      bloomGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = bloomGrad;
      ctx.fill(wavePath);

      // Filo luminoso nítido justo en el cabezal (recortado limpiamente a la silueta de la onda)
      ctx.beginPath();
      ctx.rect(splitX - 2.2, y, 4.4, h);
      ctx.clip();
      ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
      ctx.fill(wavePath);
      ctx.restore();
    }
  }

  // Desvanecimiento suave en ambos extremos si se pide
  if (opts?.fadeBothEdgesBg) {
    const edgeW = w * 0.12;
    const lg = ctx.createLinearGradient(x, 0, x + edgeW, 0);
    lg.addColorStop(0, opts.fadeBothEdgesBg);
    lg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = lg;
    ctx.fillRect(x, y, edgeW, h);

    const rg = ctx.createLinearGradient(x + w - edgeW, 0, x + w, 0);
    rg.addColorStop(0, "rgba(0,0,0,0)");
    rg.addColorStop(1, opts.fadeBothEdgesBg);
    ctx.fillStyle = rg;
    ctx.fillRect(x + w - edgeW, y, edgeW, h);
  }
}

/** Iconos vectoriales limpios ⏮ ⏸ ⏭ (sin emojis). */
function drawTransportControls(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  size: number,
  color: string,
  spacing: number
) {
  ctx.save();
  ctx.fillStyle = color;

  const drawPrev = (cx: number) => {
    const s = size * 0.72;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, centerY);
    ctx.lineTo(cx, centerY - s * 0.48);
    ctx.lineTo(cx, centerY + s * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, centerY);
    ctx.lineTo(cx + s * 0.55, centerY - s * 0.48);
    ctx.lineTo(cx + s * 0.55, centerY + s * 0.48);
    ctx.closePath();
    ctx.fill();
  };

  const drawPause = (cx: number) => {
    const bw = size * 0.24;
    const bh = size * 0.86;
    const gap = size * 0.22;
    ctx.beginPath();
    ctx.roundRect(cx - gap / 2 - bw, centerY - bh / 2, bw, bh, 3);
    ctx.roundRect(cx + gap / 2, centerY - bh / 2, bw, bh, 3);
    ctx.fill();
  };

  const drawNext = (cx: number) => {
    const s = size * 0.72;
    ctx.beginPath();
    ctx.moveTo(cx + s * 0.55, centerY);
    ctx.lineTo(cx, centerY - s * 0.48);
    ctx.lineTo(cx, centerY + s * 0.48);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, centerY);
    ctx.lineTo(cx - s * 0.55, centerY - s * 0.48);
    ctx.lineTo(cx - s * 0.55, centerY + s * 0.48);
    ctx.closePath();
    ctx.fill();
  };

  drawPrev(centerX - spacing);
  drawPause(centerX);
  drawNext(centerX + spacing);
  ctx.restore();
}

function drawFooterBrand(
  ctx: CanvasRenderingContext2D,
  state: VisualRenderState,
  opts: { allowPills: boolean; color: string; y?: number }
) {
  if (opts.allowPills && state.instagramHandles.length > 0) {
    drawInstagramPills(ctx, state.instagramHandles, state.activeFont, false, opts.y ?? 1525);
    return;
  }
  // Marca compacta: con marca encendida, el autor; apagada, solo si queda
  // colaborador (no se le quita). Sin handles y sin marca, nada.
  if (state.instagramHandles.length > 0 || state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle;
    drawCompactBrandMark(ctx, label, state.activeFont, opts.color, CANVAS_W - 64, opts.y ?? 1545);
  }
}

// ---------------------------------------------------------------------------
// 1. Player con cover (vvault-01) — estética Apple Music Now Playing
// ---------------------------------------------------------------------------
function drawVvault01(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  if (state.customBg) {
    ctx.fillStyle = state.customBg;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  } else {
    drawAppleMusicBackdrop(ctx, state);
  }

  const coverSize = 780;
  const cx = (CANVAS_W - coverSize) / 2 + state.layoutOff("cover").x;
  const cy = 264 + state.layoutOff("cover").y;

  // Halo cromático suave detrás de la portada (profundidad Apple Music)
  ctx.save();
  const aura = ctx.createRadialGradient(
    cx + coverSize / 2,
    cy + coverSize * 0.54,
    coverSize * 0.14,
    cx + coverSize / 2,
    cy + coverSize * 0.54,
    coverSize * 0.72
  );
  aura.addColorStop(0, `rgba(${state.palette.glowRgb}, 0.28)`);
  aura.addColorStop(1, `rgba(${state.palette.glowRgb}, 0)`);
  ctx.fillStyle = aura;
  ctx.fillRect(cx - 140, cy - 90, coverSize + 280, coverSize + 260);

  // Sombra flotante elevada bajo la portada (pre-renderizada una vez en caché)
  const shadowSprite = getCoverShadowSprite(coverSize, coverSize, 34);
  if (shadowSprite) {
    ctx.drawImage(shadowSprite, cx - COVER_SHADOW_PAD, cy - COVER_SHADOW_PAD);
  } else {
    ctx.fillStyle = "#121215";
    ctx.beginPath();
    ctx.roundRect(cx, cy, coverSize, coverSize, 34);
    ctx.fill();
  }
  ctx.restore();

  drawCoverRounded(ctx, state.coverImg, cx, cy, coverSize, coverSize, 34, "#231E1B");

  // Filete de cristal sutil en el borde de la portada
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cx + 1, cy + 1, coverSize - 2, coverSize - 2, 33);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 44px ${state.activeFont}`;
  ctx.fillText(
    state.title.slice(0, 30),
    CANVAS_W / 2 + state.layoutOff("title").x,
    1126 + state.layoutOff("title").y
  );

  ctx.fillStyle = "rgba(255, 255, 255, 0.62)";
  ctx.font = `400 28px ${state.activeFont}`;
  ctx.fillText(
    state.artist.slice(0, 34),
    CANVAS_W / 2 + state.layoutOff("title").x,
    1174 + state.layoutOff("title").y
  );

  const progress = getClipProgress(state);
  const wx = 110;
  const ww = CANVAS_W - 220;
  const waveH = Math.round(62 * Math.max(0.55, Math.min(1.45, state.intensity)));
  const wy = 1222 + state.layoutOff("wave").y;
  const primaryColor = state.customAccent ? state.palette.accent : "#FFFFFF";
  const dimColor = state.customAccent ? state.palette.accentDim : "rgba(255, 255, 255, 0.24)";
  drawContinuousBlockWaveform(
    ctx,
    state.clipWavePeaks,
    wx,
    wy,
    ww,
    waveH,
    progress,
    primaryColor,
    dimColor,
    {
      bars: 150,
      minRatio: 0.14,
      fadeBothEdgesBg: state.customBg || undefined,
      playheadGlow: {
        rgb: state.customAccent ? state.palette.glowRgb : "255, 255, 255",
        radiusX: 84,
        ambientStrength: 0.22,
      },
    }
  );

  if (state.showTimecode) {
    const { cur, total } = getCurrentTrackPos(state);
    ctx.font = `500 22px ${state.monoFont}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    ctx.textAlign = "left";
    ctx.fillText(formatTimecodeShort(cur), wx, wy + waveH + 28);
    ctx.textAlign = "right";
    ctx.fillText(formatTimecodeShort(total), wx + ww, wy + waveH + 28);
  }

  drawTransportControls(ctx, CANVAS_W / 2, 1396 + state.layoutOff("controls").y, 58, primaryColor, 188);
  drawFooterBrand(ctx, state, { allowPills: true, color: "rgba(255,255,255,0.48)", y: 1532 });
}

// ---------------------------------------------------------------------------
// 2. Waveform gigante (vvault-02) — con brillo luminoso en el cabezal
// ---------------------------------------------------------------------------
function drawVvault02(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Profundidad ambiental muy sutil detrás de la onda gigante
  if (!state.customBg) {
    const amb = ctx.createRadialGradient(
      CANVAS_W * 0.5,
      CANVAS_H * 0.5,
      60,
      CANVAS_W * 0.5,
      CANVAS_H * 0.5,
      780
    );
    amb.addColorStop(0, `rgba(${state.palette.glowRgb}, 0.08)`);
    amb.addColorStop(1, "rgba(10, 10, 12, 0)");
    ctx.fillStyle = amb;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  const progress = getClipProgress(state);
  const padX = 72;
  const wh = Math.round(1020 * Math.max(0.55, Math.min(1.25, state.intensity)));
  const wy = Math.round((CANVAS_H - wh) / 2) + state.layoutOff("wave").y;

  drawContinuousBlockWaveform(
    ctx,
    state.clipWavePeaks,
    padX,
    wy,
    CANVAS_W - padX * 2,
    wh,
    progress,
    state.palette.accent,
    state.palette.accentDim,
    {
      bars: 220,
      minRatio: 0.06,
      fadeRightToBg: bg,
      playheadGlow: {
        rgb: state.palette.glowRgb,
        radiusX: 118,
        verticalDepth: true,
        ambientStrength: 0.24,
      },
    }
  );

  drawFooterBrand(ctx, state, {
    allowPills: false,
    color: `rgba(${state.palette.glowRgb}, 0.65)`,
    y: 1545,
  });
}

// ---------------------------------------------------------------------------
// 3. Cover + waveform (vvault-04)
// ---------------------------------------------------------------------------
function drawVvault04(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#09090B";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Cover grande arriba a todo ancho (imagen decorativa)
  const coverH = 980;
  drawCoverRounded(ctx, state.coverImg, 0, 0, CANVAS_W, coverH, 0, state.palette.bgTint);

  // Transición limpia hacia el fondo
  const fade = ctx.createLinearGradient(0, coverH - 120, 0, coverH + 10);
  fade.addColorStop(0, "rgba(9,9,11,0)");
  fade.addColorStop(1, bg);
  ctx.fillStyle = fade;
  ctx.fillRect(0, coverH - 120, CANVAS_W, 130);

  if (state.showTimecode) {
    const { cur, total } = getCurrentTrackPos(state);
    ctx.textAlign = "center";
    ctx.font = `500 26px ${state.monoFont}`;
    ctx.fillStyle = state.palette.textOnDark;
    ctx.fillText(
      `${formatTimecodeShort(cur)} / ${formatTimecodeShort(total)}`,
      CANVAS_W / 2 + state.layoutOff("timecode").x,
      1100 + state.layoutOff("timecode").y
    );
  }

  const progress = getClipProgress(state);
  const wh = Math.round(315 * Math.max(0.55, Math.min(1.25, state.intensity)));
  drawContinuousBlockWaveform(
    ctx,
    state.clipWavePeaks,
    48,
    1155 + state.layoutOff("wave").y,
    CANVAS_W - 96,
    wh,
    progress,
    state.palette.accent,
    state.palette.accentDim,
    {
      bars: 200,
      minRatio: 0.08,
      fadeRightToBg: bg,
      playheadGlow: {
        rgb: state.palette.glowRgb,
        radiusX: 98,
        verticalDepth: true,
        ambientStrength: 0.22,
      },
    }
  );

  drawFooterBrand(ctx, state, {
    allowPills: false,
    color: `rgba(${state.palette.glowRgb}, 0.65)`,
    y: 1545,
  });
}

// ---------------------------------------------------------------------------
// 4. Mini-pill (vvault-08)
// ---------------------------------------------------------------------------
function drawVvault08(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const progress = getClipProgress(state);
  const pw = 880;
  const ph = 148;
  const px = (CANVAS_W - pw) / 2 + state.layoutOff("pill").x;
  const py = 886 + state.layoutOff("pill").y;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 26);
  ctx.fillStyle = "#1A1A1D";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Recorte interior para la línea de progreso en el borde inferior
  ctx.clip();
  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.22)`;
  ctx.fillRect(px, py + ph - 6, pw, 6);
  ctx.fillStyle = state.palette.accent;
  ctx.fillRect(px, py + ph - 6, pw * progress, 6);

  // Miniatura cuadrada izquierda
  drawCoverRounded(ctx, state.coverImg, px + 22, py + 21, 102, 102, 14, state.palette.bgTint);

  // Título + artista
  ctx.textAlign = "left";
  ctx.fillStyle = state.palette.textOnDark;
  ctx.font = `600 30px ${state.activeFont}`;
  ctx.fillText(state.title.slice(0, 26), px + 148, py + 66);

  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.62)`;
  ctx.font = `400 24px ${state.activeFont}`;
  ctx.fillText(state.artist.slice(0, 28), px + 148, py + 104);

  // Icono ⏸ derecha en acento
  const icx = px + pw - 58;
  const icy = py + ph / 2 - 2;
  ctx.fillStyle = state.palette.accent;
  ctx.beginPath();
  ctx.roundRect(icx - 12, icy - 16, 8, 32, 2);
  ctx.roundRect(icx + 4, icy - 16, 8, 32, 2);
  ctx.fill();
  ctx.restore();

  drawFooterBrand(ctx, state, {
    allowPills: true,
    color: `rgba(${state.palette.glowRgb}, 0.65)`,
    y: 1528,
  });
}

// ---------------------------------------------------------------------------
// 5. Blob / campo estéreo (vvault-09) — reactivo real a PCM L/R + envolvente
// ---------------------------------------------------------------------------
function drawVvault09(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const cx = CANVAS_W / 2 + state.layoutOff("wave").x;
  const baseY = 1170 + state.layoutOff("wave").y;
  const arcR = 390;

  // Semicírculo sutil del goniómetro con L / R
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, baseY, arcR, Math.PI, 0, false);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - arcR, baseY);
  ctx.lineTo(cx + arcR, baseY);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
  ctx.stroke();

  ctx.font = `500 22px ${state.monoFont}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
  ctx.textAlign = "center";
  ctx.fillText("L", cx - arcR, baseY + 34);
  ctx.fillText("R", cx + arcR, baseY + 34);
  ctx.restore();

  // Cálculo determinista de energía mid/side desde PCM real (preview = export)
  const progress = getClipProgress(state);
  const realAmp = sampleRealAmplitude(state.clipWavePeaks, progress, state.timeDomain);
  const td = state.timeDomain;
  const sL = state.stereoLeft;
  const sR = state.stereoRight;

  let sideEnergy = 0;
  if (sL && sR && sL.length > 0) {
    let sq = 0;
    for (let i = 0; i < sL.length; i++) {
      const diff = (sL[i] - sR[i]) * 0.5;
      sq += diff * diff;
    }
    sideEnergy = Math.min(1, Math.sqrt(sq / sL.length) * 4.5);
  }

  const slices = 36;
  const flameH = (260 + realAmp * 260) * state.intensity;
  const baseWidth = (44 + realAmp * 68 + sideEnergy * 78) * state.intensity;

  const leftPts: [number, number][] = [];
  const rightPts: [number, number][] = [];

  for (let i = 0; i <= slices; i++) {
    const t = i / slices; // 0 = base, 1 = punta
    const y = baseY - 12 - t * flameH;
    const shape = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const tdIdx = Math.min(td.length - 1, Math.floor(t * (td.length - 1)));
    const sIdx = sL && sR ? Math.min(sL.length - 1, Math.floor(t * (sL.length - 1))) : 0;
    const stereoSample = sL && sR ? (sL[sIdx] - sR[sIdx]) * 0.5 : td[tdIdx] * 0.45;
    const monoSample = Math.abs(td[tdIdx] || 0);

    const wLeft = Math.max(
      4,
      baseWidth * shape * (0.72 + monoSample * 0.9 + Math.max(0, -stereoSample) * 1.1)
    );
    const wRight = Math.max(
      4,
      baseWidth * shape * (0.72 + monoSample * 0.9 + Math.max(0, stereoSample) * 1.1)
    );
    const tilt = stereoSample * 34 * shape;

    leftPts.push([cx - wLeft + tilt, y]);
    rightPts.push([cx + wRight + tilt, y]);
  }

  const traceFlame = (scaleW: number) => {
    ctx.beginPath();
    ctx.moveTo(cx, baseY - 10);
    for (let i = 0; i < leftPts.length; i++) {
      const lx = cx + (leftPts[i][0] - cx) * scaleW;
      ctx.lineTo(lx, leftPts[i][1]);
    }
    ctx.lineTo(cx, baseY - 12 - flameH);
    for (let i = rightPts.length - 1; i >= 0; i--) {
      const rx = cx + (rightPts[i][0] - cx) * scaleW;
      ctx.lineTo(rx, rightPts[i][1]);
    }
    ctx.closePath();
  };

  ctx.save();
  traceFlame(1.22);
  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.16)`;
  ctx.fill();

  traceFlame(1.0);
  const flameGrad = ctx.createLinearGradient(0, baseY - flameH, 0, baseY);
  flameGrad.addColorStop(0, state.palette.accent);
  flameGrad.addColorStop(0.75, `rgba(${state.palette.glowRgb}, 0.85)`);
  flameGrad.addColorStop(1, state.palette.accentDim);
  ctx.fillStyle = flameGrad;
  ctx.fill();

  ctx.strokeStyle = state.palette.textOnDark;
  ctx.lineWidth = 2.5 * state.strokeScale;
  ctx.stroke();
  ctx.restore();

  drawFooterBrand(ctx, state, {
    allowPills: false,
    color: `rgba(${state.palette.glowRgb}, 0.65)`,
    y: 1545,
  });
}

// Analizador espectral de estudio: 64 bandas logarítmicas (40 Hz .. 14 kHz) desde FFT-2048
const SPECTRUM_PTS = 64;
const SPEC_MIN_HZ = 40;
const SPEC_MAX_HZ = 14000;
const SPEC_LOG_SPAN = Math.log(SPEC_MAX_HZ / SPEC_MIN_HZ);
const FREQ_GUIDES: { hz: number; label: string }[] = [
  { hz: 50, label: "50" },
  { hz: 100, label: "100" },
  { hz: 200, label: "200" },
  { hz: 500, label: "500" },
  { hz: 1000, label: "1k" },
  { hz: 2000, label: "2k" },
  { hz: 5000, label: "5k" },
  { hz: 10000, label: "10k" },
];
const smoothSpectrum = new Float32Array(SPECTRUM_PTS);
const spatialSpectrum = new Float32Array(SPECTRUM_PTS);
let lastSpecTime = -1;

// ---------------------------------------------------------------------------
// 6. Espectro (vvault-10) — FFT-2048 de alta resolución (64 bandas log exactas)
// ---------------------------------------------------------------------------
function drawVvault10(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const x0 = 64;
  const w = CANVAS_W - 128;
  const baseY = 1350 + state.layoutOff("wave").y;
  const maxH = 540 * Math.max(0.5, Math.min(1.5, state.intensity));

  const hiRes = state.spectrumBands;
  let hasHiRes = false;
  if (hiRes && hiRes.length >= SPECTRUM_PTS) {
    let sum = 0;
    for (let i = 0; i < SPECTRUM_PTS; i++) sum += hiRes[i];
    hasHiRes = sum > 0.25;
  }

  const bins = state.bins;
  let hasFallbackFft = false;
  if (!hasHiRes) {
    let sumBins = 0;
    for (let i = 0; i < bins.length; i++) sumBins += bins[i];
    hasFallbackFft = sumBins > 32;
  }

  // Guías verticales muy sutiles en las frecuencias reales (50..10k Hz)
  ctx.save();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
  ctx.lineWidth = 1.5;
  for (const g of FREQ_GUIDES) {
    const gx = x0 + (Math.log(g.hz / SPEC_MIN_HZ) / SPEC_LOG_SPAN) * w;
    ctx.beginPath();
    ctx.moveTo(gx, baseY - maxH * 0.96);
    ctx.lineTo(gx, baseY);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.beginPath();
  ctx.moveTo(x0, baseY);
  ctx.lineTo(x0 + w, baseY);
  ctx.stroke();
  ctx.restore();

  const dt = state.elapsedSec - lastSpecTime;
  const resetSmooth = lastSpecTime < 0 || dt < -0.02 || dt > 0.35;
  lastSpecTime = state.elapsedSec;

  const attack = state.isExport ? 0.36 : 0.28;
  const release = state.isExport ? 0.13 : 0.095;

  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const t = i / (SPECTRUM_PTS - 1);
    let target = 0;
    if (hasHiRes && hiRes) {
      target = Math.max(0, Math.min(1, hiRes[i]));
    } else if (hasFallbackFft) {
      const binF = Math.pow(92, t);
      const b0 = Math.max(1, Math.min(bins.length - 1, Math.floor(binF)));
      const b1 = Math.min(bins.length - 1, b0 + 1);
      const frac = binF - Math.floor(binF);
      target = Math.min(1, (bins[b0] * (1 - frac) + bins[b1] * frac) / 255);
    } else {
      target =
        0.14 +
        0.24 * Math.exp(-Math.pow((t - 0.12) * 8, 2)) +
        0.18 * Math.abs(Math.sin(t * 11 + state.elapsedSec * 0.9)) +
        0.09 * Math.abs(Math.cos(t * 23 - state.elapsedSec * 0.6));
    }

    if (resetSmooth) {
      smoothSpectrum[i] = target;
    } else {
      const prev = smoothSpectrum[i];
      const coef = target > prev ? attack : release;
      smoothSpectrum[i] = prev + (target - prev) * coef;
    }
  }

  // Suavizado espacial quirúrgico de 3 puntos (conserva picos individuales de 808/bombo/caja/voz/platos)
  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const vM1 = smoothSpectrum[Math.max(0, i - 1)];
    const v0 = smoothSpectrum[i];
    const vP1 = smoothSpectrum[Math.min(SPECTRUM_PTS - 1, i + 1)];
    spatialSpectrum[i] = vM1 * 0.15 + v0 * 0.70 + vP1 * 0.15;
  }

  const coords: [number, number][] = [];
  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const t = i / (SPECTRUM_PTS - 1);
    const px = x0 + t * w;
    const py = baseY - Math.max(10, Math.min(maxH, spatialSpectrum[i] * maxH));
    coords.push([px, py]);
  }

  const traceCurve = () => {
    ctx.moveTo(coords[0][0], coords[0][1]);
    for (let i = 0; i < coords.length - 1; i++) {
      const xc = (coords[i][0] + coords[i + 1][0]) / 2;
      const yc = (coords[i][1] + coords[i + 1][1]) / 2;
      ctx.quadraticCurveTo(coords[i][0], coords[i][1], xc, yc);
    }
    ctx.lineTo(coords[coords.length - 1][0], coords[coords.length - 1][1]);
  };

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0, baseY);
  ctx.lineTo(coords[0][0], coords[0][1]);
  for (let i = 0; i < coords.length - 1; i++) {
    const xc = (coords[i][0] + coords[i + 1][0]) / 2;
    const yc = (coords[i][1] + coords[i + 1][1]) / 2;
    ctx.quadraticCurveTo(coords[i][0], coords[i][1], xc, yc);
  }
  ctx.lineTo(coords[coords.length - 1][0], coords[coords.length - 1][1]);
  ctx.lineTo(x0 + w, baseY);
  ctx.closePath();

  const fillGrad = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
  fillGrad.addColorStop(0, `rgba(${state.palette.glowRgb}, 0.50)`);
  fillGrad.addColorStop(0.55, `rgba(${state.palette.glowRgb}, 0.18)`);
  fillGrad.addColorStop(1, "rgba(10, 10, 12, 0)");
  ctx.fillStyle = fillGrad;
  ctx.fill();

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.beginPath();
  traceCurve();
  ctx.strokeStyle = `rgba(${state.palette.glowRgb}, 0.30)`;
  ctx.lineWidth = 10 * state.strokeScale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  traceCurve();
  ctx.strokeStyle = state.palette.accent;
  ctx.lineWidth = 3.2 * state.strokeScale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = `500 20px ${state.monoFont}`;
  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.58)`;
  ctx.textAlign = "center";
  for (const g of FREQ_GUIDES) {
    const fx = x0 + (Math.log(g.hz / SPEC_MIN_HZ) / SPEC_LOG_SPAN) * w;
    ctx.fillText(g.label, fx, baseY + 38);
  }
  ctx.restore();

  if (state.isPreviewPaused && !state.isExport) {
    const pw = 250;
    const ph = 84;
    const px = (CANVAS_W - pw) / 2;
    const py = 1468;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, ph / 2);
    ctx.fillStyle = "#161618";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.moveTo(px + 64, py + ph / 2 - 13);
    ctx.lineTo(px + 86, py + ph / 2);
    ctx.lineTo(px + 64, py + ph / 2 + 13);
    ctx.closePath();
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `600 32px ${state.activeFont}`;
    ctx.fillText("Play", px + 104, py + ph / 2 + 1);
    ctx.restore();
  }

  drawFooterBrand(ctx, state, {
    allowPills: false,
    color: `rgba(${state.palette.glowRgb}, 0.65)`,
    y: 1562,
  });
}

export const VVAULT_TEMPLATES: VisualTemplateDef[] = [
  {
    id: "vvault-01",
    group: "vvault",
    label: "Player con cover",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: true,
    anchors: {
      cover: { x: 540, y: 658 },
      title: { x: 540, y: 1126 },
      wave: { x: 540, y: 1252 },
      controls: { x: 540, y: 1396 },
    },
    draw: drawVvault01,
  },
  {
    id: "vvault-02",
    group: "vvault",
    label: "Waveform gigante",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: true,
    supportsCollabPills: false,
    anchors: {
      wave: { x: 540, y: 960 },
    },
    draw: drawVvault02,
  },
  {
    id: "vvault-04",
    group: "vvault",
    label: "Cover + waveform",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: true,
    supportsCollabPills: false,
    anchors: {
      timecode: { x: 540, y: 1100 },
      wave: { x: 540, y: 1312 },
    },
    draw: drawVvault04,
  },
  {
    id: "vvault-08",
    group: "vvault",
    label: "Mini-pill",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: true,
    supportsCollabPills: true,
    anchors: {
      pill: { x: 540, y: 960 },
    },
    draw: drawVvault08,
  },
  {
    id: "vvault-09",
    group: "vvault",
    label: "Blob estéreo",
    isLight: false,
    needsFft: false,
    needsStereo: true,
    usesCoverAccent: true,
    supportsCollabPills: false,
    anchors: {
      wave: { x: 540, y: 980 },
    },
    draw: drawVvault09,
  },
  {
    id: "vvault-10",
    group: "vvault",
    label: "Espectro",
    isLight: false,
    needsFft: true,
    needsStereo: false,
    usesCoverAccent: true,
    supportsCollabPills: false,
    anchors: {
      wave: { x: 540, y: 1120 },
    },
    draw: drawVvault10,
  },
];
