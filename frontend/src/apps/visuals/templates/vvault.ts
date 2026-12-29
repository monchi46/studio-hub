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

// Caché de portada difuminada para vvault-01 (calculada una vez por portada, 0 coste por frame)
let cachedBlurKey = "";
let cachedBlurCanvas: HTMLCanvasElement | null = null;

function getBlurredCoverCanvas(img: HTMLImageElement): HTMLCanvasElement | null {
  const key = img.currentSrc || img.src || "cover";
  if (cachedBlurCanvas && cachedBlurKey === key) return cachedBlurCanvas;
  try {
    const c = document.createElement("canvas");
    c.width = 270;
    c.height = 480;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.filter = "blur(26px) saturate(1.15)";
    const scale = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight) * 1.25;
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
    ctx.filter = "none";
    cachedBlurCanvas = c;
    cachedBlurKey = key;
    return c;
  } catch {
    return null;
  }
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
 * Onda continua sólida de alta densidad (estilo exacto vvault-01, vvault-02, vvault-03, vvault-04).
 * Dibuja picos finos arriba/abajo con corte nítido en `progress` y desvanecimiento opcional.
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
  }
) {
  const barCount = opts?.bars ?? 180;
  const gap = opts?.gapPx ?? 0;
  const minR = opts?.minRatio ?? 0.08;
  const splitX = x + w * progress;
  const wavePath = getOrBuildWavePath(peaksRaw, x, y, w, h, barCount, minR, gap);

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

  // Tramo sonado
  drawPathInClip(x, splitX - x, playedColor);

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

  // Desvanecimiento suave en ambos extremos (vvault-01)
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

  // ⏮ (doble triángulo izquierda)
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

  // ⏸ (dos barras verticales)
  const drawPause = (cx: number) => {
    const bw = size * 0.24;
    const bh = size * 0.86;
    const gap = size * 0.22;
    ctx.beginPath();
    ctx.roundRect(cx - gap / 2 - bw, centerY - bh / 2, bw, bh, 3);
    ctx.roundRect(cx + gap / 2, centerY - bh / 2, bw, bh, 3);
    ctx.fill();
  };

  // ⏭ (doble triángulo derecha)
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
// 1. Player con cover (vvault-01) — única en blanco + fondo difuminado portada
// ---------------------------------------------------------------------------
function drawVvault01(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bgBase = state.customBg || "#141110";
  ctx.fillStyle = bgBase;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  if (!state.customBg && state.coverImg) {
    const blurred = getBlurredCoverCanvas(state.coverImg);
    if (blurred) {
      ctx.drawImage(blurred, 0, 0, CANVAS_W, CANVAS_H);
    }
    const overlay = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
    overlay.addColorStop(0, "rgba(18, 14, 12, 0.52)");
    overlay.addColorStop(0.55, "rgba(14, 11, 10, 0.72)");
    overlay.addColorStop(1, "rgba(10, 9, 10, 0.90)");
    ctx.fillStyle = overlay;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  const coverSize = 780;
  const cx = (CANVAS_W - coverSize) / 2 + state.layoutOff("cover").x;
  const cy = 268 + state.layoutOff("cover").y;
  drawCoverRounded(ctx, state.coverImg, cx, cy, coverSize, coverSize, 34, "#231E1B");

  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 44px ${state.activeFont}`;
  ctx.fillText(
    state.title.slice(0, 30),
    CANVAS_W / 2 + state.layoutOff("title").x,
    1126 + state.layoutOff("title").y
  );

  ctx.fillStyle = "rgba(255, 255, 255, 0.58)";
  ctx.font = `400 28px ${state.activeFont}`;
  ctx.fillText(
    state.artist.slice(0, 34),
    CANVAS_W / 2 + state.layoutOff("title").x,
    1174 + state.layoutOff("title").y
  );

  const progress = getClipProgress(state);
  const wx = 110;
  const ww = CANVAS_W - 220;
  const waveH = Math.round(60 * Math.max(0.55, Math.min(1.45, state.intensity)));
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
      fadeBothEdgesBg: state.customBg || "rgba(14, 12, 11, 0.9)",
    }
  );

  if (state.showTimecode) {
    const { cur, total } = getCurrentTrackPos(state);
    ctx.font = `500 22px ${state.monoFont}`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
    ctx.textAlign = "left";
    ctx.fillText(formatTimecodeShort(cur), wx, wy + waveH + 28);
    ctx.textAlign = "right";
    ctx.fillText(formatTimecodeShort(total), wx + ww, wy + waveH + 28);
  }

  drawTransportControls(ctx, CANVAS_W / 2, 1396 + state.layoutOff("controls").y, 58, primaryColor, 188);
  drawFooterBrand(ctx, state, { allowPills: true, color: "rgba(255,255,255,0.45)", y: 1532 });
}

// ---------------------------------------------------------------------------
// 2. Waveform gigante (vvault-02)
// ---------------------------------------------------------------------------
function drawVvault02(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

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
    { bars: 200, minRatio: 0.08, fadeRightToBg: bg }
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
// 9. Blob / campo estéreo (vvault-09) — reactivo real a PCM L/R + envolvente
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
    // Silueta tipo pluma/llama: estrecha en la base, ancha en el cuerpo, afilada en la punta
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

  // Halo exterior suave
  ctx.save();
  traceFlame(1.22);
  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.16)`;
  ctx.fill();

  // Cuerpo principal sólido + degradado vertical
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

// Suavizado temporal tipo analizador de estudio (ataque fluido + caída sedosa, sin jitter)
const SPECTRUM_PTS = 44;
const smoothSpectrum = new Float32Array(SPECTRUM_PTS);
const spatialSpectrum = new Float32Array(SPECTRUM_PTS);
let lastSpecTime = -1;

// ---------------------------------------------------------------------------
// 6. Espectro (vvault-10) — FFT logarítmico PCM suavizado
// ---------------------------------------------------------------------------
function drawVvault10(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#0A0A0C";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const x0 = 64;
  const w = CANVAS_W - 128;
  const baseY = 1350 + state.layoutOff("wave").y;
  const maxH = 520 * Math.max(0.5, Math.min(1.5, state.intensity));
  const bins = state.bins;

  let sumBins = 0;
  for (let i = 0; i < bins.length; i++) sumBins += bins[i];
  const hasLiveFft = sumBins > 32;

  // Reiniciar estado suavizado si el tiempo retrocede o hay salto grande (p.ej. inicio de export)
  const dt = state.elapsedSec - lastSpecTime;
  const resetSmooth = lastSpecTime < 0 || dt < -0.02 || dt > 0.35;
  lastSpecTime = state.elapsedSec;

  // Paso 1: muestreo logarítmico suave + ataque/caída exponencial (evita saltos nerviosos)
  const attack = state.isExport ? 0.24 : 0.16;
  const release = state.isExport ? 0.10 : 0.065;

  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const t = i / (SPECTRUM_PTS - 1);
    let target = 0;
    if (hasLiveFft) {
      // Mapeo logarítmico ~50Hz..10kHz sobre bins [1..92]
      const binF = Math.pow(92, t);
      const b0 = Math.max(1, Math.min(bins.length - 1, Math.floor(binF)));
      const b1 = Math.min(bins.length - 1, b0 + 1);
      const frac = binF - Math.floor(binF);
      const raw = (bins[b0] * (1 - frac) + bins[b1] * frac) / 255;
      // Compresión musical suave y realce ligero en medios/agudos
      const tilt = 0.84 + t * 0.28;
      target = Math.min(1, Math.pow(Math.max(0, raw * tilt), 0.92));
    } else {
      target =
        0.16 +
        0.20 * Math.abs(Math.sin(t * 7.5 + state.elapsedSec * 0.9)) +
        0.10 * Math.abs(Math.cos(t * 15 - state.elapsedSec * 0.6));
    }

    if (resetSmooth) {
      smoothSpectrum[i] = target;
    } else {
      const prev = smoothSpectrum[i];
      const coef = target > prev ? attack : release;
      smoothSpectrum[i] = prev + (target - prev) * coef;
    }
  }

  // Paso 2: suavizado espacial gaussiano de 5 puntos (curva orgánica continua)
  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const vM2 = smoothSpectrum[Math.max(0, i - 2)];
    const vM1 = smoothSpectrum[Math.max(0, i - 1)];
    const v0 = smoothSpectrum[i];
    const vP1 = smoothSpectrum[Math.min(SPECTRUM_PTS - 1, i + 1)];
    const vP2 = smoothSpectrum[Math.min(SPECTRUM_PTS - 1, i + 2)];
    spatialSpectrum[i] = vM2 * 0.08 + vM1 * 0.22 + v0 * 0.4 + vP1 * 0.22 + vP2 * 0.08;
  }

  const coords: [number, number][] = [];
  for (let i = 0; i < SPECTRUM_PTS; i++) {
    const t = i / (SPECTRUM_PTS - 1);
    const px = x0 + t * w;
    const py = baseY - Math.max(14, Math.min(maxH, spatialSpectrum[i] * maxH));
    coords.push([px, py]);
  }

  // Curva suave con relleno degradado oscuro hacia abajo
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
  fillGrad.addColorStop(0, `rgba(${state.palette.glowRgb}, 0.42)`);
  fillGrad.addColorStop(0.65, `rgba(${state.palette.glowRgb}, 0.14)`);
  fillGrad.addColorStop(1, "rgba(10, 10, 12, 0)");
  ctx.fillStyle = fillGrad;
  ctx.fill();

  // Trazo superior nítido en acento
  ctx.beginPath();
  ctx.moveTo(coords[0][0], coords[0][1]);
  for (let i = 0; i < coords.length - 1; i++) {
    const xc = (coords[i][0] + coords[i + 1][0]) / 2;
    const yc = (coords[i][1] + coords[i + 1][1]) / 2;
    ctx.quadraticCurveTo(coords[i][0], coords[i][1], xc, yc);
  }
  ctx.lineTo(coords[coords.length - 1][0], coords[coords.length - 1][1]);
  ctx.strokeStyle = state.palette.accent;
  ctx.lineWidth = 3.5 * state.strokeScale;
  ctx.stroke();
  ctx.restore();

  // Etiquetas de frecuencia (zona segura)
  const freqLabels = ["50", "100", "200", "500", "1k", "2k", "5k", "10k"];
  ctx.save();
  ctx.font = `500 20px ${state.monoFont}`;
  ctx.fillStyle = `rgba(${state.palette.glowRgb}, 0.52)`;
  ctx.textAlign = "center";
  freqLabels.forEach((lbl, idx) => {
    const fx = x0 + (idx / (freqLabels.length - 1)) * w;
    ctx.fillText(lbl, fx, baseY + 38);
  });
  ctx.restore();

  // Pastilla ▶ Play SOLO en preview pausado (NUNCA se pinta al reproducir ni en el MP4)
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
