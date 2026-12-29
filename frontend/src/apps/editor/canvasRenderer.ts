import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";
import { MASCOT_SRC, type MascotVariant } from "../../core/ui/CatMascot";
import {
  applyTimelineDatamosh,
  captureTimelineReferenceFrame,
  clearTimelineDatamoshCaches,
} from "./timelineDatamosh";
import {
  applyGrossClipEffect,
  applySlitScanEffect,
  drawDepthOverlay,
  drawPersonMaskOverlay,
  drawPixelPersonOverlay,
  type DecodedGifStrip,
  type PrecomputedDepthStrip,
  type PrecomputedMaskStrip,
} from "./heavyEffectsEngine";
import { applyShaderEffect, isShaderEffect } from "./shaderEffectsEngine";
import {
  applyTouchDesignerBlobTrack,
  drawTrackingOverlay,
  type ClipTrackingData,
} from "./trackingEngine";
import {
  evalEffectKeyframes,
  evalSpeedCurveProgress,
  evalTransformKeyframes,
  getClipLane,
  getClipSourceRange,
  getReversedStripKey,
  isNativeReversedClip,
  type BeatOverlayMeta,
  type EditorProject,
  type EffectKind,
  type TimelineClip,
} from "./model";

export interface LoadedVisualSources {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  /** Elementos <video> clonados por clipId cuando 2 clips superpuestos comparten el mismo mediaId */
  clipVideos?: Map<string, HTMLVideoElement>;
  /** Decoded animated GIF frames keyed by mediaId (for Person Mask & animated overlays) */
  gifStrips?: Map<string, DecodedGifStrip>;
  /** Tiras invertidas por medio+rango del clip (getReversedStripKey), frames fin->inicio del rango */
  reversedFrames: Map<
    string,
    {
      frames: HTMLCanvasElement[];
      fps: number;
      duration: number;
      rangeStart?: number;
      rangeEnd?: number;
    }
  >;
  /** Precomputed Blob Tracking frames keyed by mediaId */
  trackingData?: Map<string, ClipTrackingData>;
  /** Precomputed Pixel persona segmentation masks keyed by mediaId */
  personMasks?: Map<string, PrecomputedMaskStrip>;
  /** Precomputed Depth Anything V2 u8 maps keyed by mediaId */
  depthMaps?: Map<string, PrecomputedDepthStrip>;
}

/** Caché del último fotograma válido por mediaId para que el scrubbing NUNCA parpadee a negro */
const lastValidFrameCache = new Map<string, HTMLCanvasElement>();
const lastCachedVideoTime = new WeakMap<HTMLVideoElement, number>();

// Canvases reutilizables para evitar crear 2-4 canvases nuevos por fotograma (fuga de RAM)
let moshOrigCanvas: HTMLCanvasElement | null = null;
let moshOutCanvas: HTMLCanvasElement | null = null;
let moshMaskCanvas: HTMLCanvasElement | null = null;
let moshMaskedCanvas: HTMLCanvasElement | null = null;
let geomLayerCanvas: HTMLCanvasElement | null = null;
let geomMaskCanvas: HTMLCanvasElement | null = null;
let grainCanvas: HTMLCanvasElement | null = null;

function ensureScratchCanvas(
  ref: HTMLCanvasElement | null,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = ref ?? document.createElement("canvas");
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

/** Limpia la caché de último fotograma de un clip concreto (al activar/desactivar reversa). */
export function clearClipFrameCache(clipId: string): void {
  const c = lastValidFrameCache.get(clipId);
  if (c) {
    c.width = 1;
    c.height = 1;
    lastValidFrameCache.delete(clipId);
  }
}

/** Libera las cachés de lienzos al cerrar o cambiar de proyecto (evita acumulación de RAM). */
export function clearCanvasRendererCaches(): void {
  for (const c of lastValidFrameCache.values()) {
    c.width = 1;
    c.height = 1;
  }
  lastValidFrameCache.clear();
  for (const c of [
    moshOrigCanvas,
    moshOutCanvas,
    moshMaskCanvas,
    moshMaskedCanvas,
    geomLayerCanvas,
    geomMaskCanvas,
    grainCanvas,
  ]) {
    if (c) {
      c.width = 1;
      c.height = 1;
    }
  }
  clearTimelineDatamoshCaches();
}

function cacheVideoFrame(mediaId: string, vid: HTMLVideoElement): HTMLCanvasElement {
  let c = lastValidFrameCache.get(mediaId);
  const lastT = lastCachedVideoTime.get(vid);
  if (c && lastT !== undefined && Math.abs(vid.currentTime - lastT) < 0.008) {
    return c;
  }
  const w = Math.min(640, vid.videoWidth || 480);
  const h = Math.max(1, Math.round((vid.videoHeight / Math.max(1, vid.videoWidth)) * w));
  if (!c) {
    c = document.createElement("canvas");
    lastValidFrameCache.set(mediaId, c);
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const cctx = c.getContext("2d");
  if (cctx) {
    cctx.drawImage(vid, 0, 0, w, h);
    lastCachedVideoTime.set(vid, vid.currentTime);
  }
  return c;
}

let igGlyphImg: HTMLImageElement | null = null;
function getIgGlyphImage(): HTMLImageElement | null {
  if (igGlyphImg) return igGlyphImg.complete ? igGlyphImg : null;
  const img = new Image();
  img.src = INSTAGRAM_GLYPH_DATA_URI;
  igGlyphImg = img;
  return img.complete ? img : null;
}

const stickerCache = new Map<MascotVariant, HTMLImageElement>();
function getStickerImage(variant: MascotVariant): HTMLImageElement | null {
  const existing = stickerCache.get(variant);
  if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = MASCOT_SRC[variant];
  stickerCache.set(variant, img);
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function buildColorEffectFilter(effect: EffectKind, intensity = 100): string {
  const f = Math.max(0, Math.min(1.5, intensity / 100));
  if (effect === "bw") return `grayscale(${Math.min(1, f).toFixed(2)}) contrast(${(1 + 0.12 * f).toFixed(2)})`;
  if (effect === "warm") return `sepia(${(0.28 * f).toFixed(2)}) saturate(${(1 + 0.18 * f).toFixed(2)}) brightness(${(1 + 0.03 * f).toFixed(2)})`;
  if (effect === "cool") return `hue-rotate(${Math.round(190 * f)}deg) saturate(${(1 - 0.18 * f).toFixed(2)}) contrast(${(1 + 0.06 * f).toFixed(2)})`;
  if (effect === "contrast") return `contrast(${(1 + 0.32 * f).toFixed(2)}) saturate(${(1 + 0.14 * f).toFixed(2)})`;
  if (effect === "vintage") return `sepia(${(0.48 * f).toFixed(2)}) contrast(${(1 - 0.08 * f).toFixed(2)}) brightness(${(1 - 0.04 * f).toFixed(2)})`;
  return "none";
}

function buildClipFilter(clip: TimelineClip): string {
  const parts: string[] = [];
  const cf = buildColorEffectFilter(clip.effect, clip.effectIntensity ?? 100);
  if (cf !== "none") parts.push(cf);

  const br = clip.brightness ?? 100;
  const ct = clip.contrast ?? 100;
  const st = clip.saturation ?? 100;
  if (br !== 100) parts.push(`brightness(${(br / 100).toFixed(2)})`);
  if (ct !== 100) parts.push(`contrast(${(ct / 100).toFixed(2)})`);
  if (st !== 100) parts.push(`saturate(${(st / 100).toFixed(2)})`);

  return parts.length > 0 ? parts.join(" ") : "none";
}

function drawSourceFit(
  ctx: CanvasRenderingContext2D,
  src: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  w: number,
  h: number,
  fitMode: "fill" | "fit",
  extraScale = 1,
  panXFrac = 0,
  offsetXNorm = 0,
  offsetYNorm = 0,
  rotationDeg = 0,
  flipX = false,
  flipY = false,
  crop?: { top: number; bottom: number; left: number; right: number }
): { dx: number; dy: number; dw: number; dh: number } {
  if (srcW <= 0 || srcH <= 0) return { dx: 0, dy: 0, dw: w, dh: h };
  const cL = Math.max(0, Math.min(45, crop?.left ?? 0)) / 100;
  const cR = Math.max(0, Math.min(45, crop?.right ?? 0)) / 100;
  const cT = Math.max(0, Math.min(45, crop?.top ?? 0)) / 100;
  const cB = Math.max(0, Math.min(45, crop?.bottom ?? 0)) / 100;
  const sx = srcW * cL;
  const sy = srcH * cT;
  const sw = Math.max(2, srcW * (1 - cL - cR));
  const sh = Math.max(2, srcH * (1 - cT - cB));

  const baseScale =
    fitMode === "fill"
      ? Math.max(w / sw, h / sh)
      : Math.min(w / sw, h / sh);
  const scale = baseScale * Math.max(0.12, extraScale);
  const dw = sw * scale;
  const dh = sh * scale;
  const maxPan = Math.max(0, (dw - w) / 2);
  const cx = w / 2 + offsetXNorm * w + panXFrac * maxPan;
  const cy = h / 2 + offsetYNorm * h;
  const dx = cx - dw / 2;
  const dy = cy - dh / 2;

  if (Math.abs(rotationDeg) > 0.1 || flipX || flipY) {
    ctx.save();
    ctx.translate(cx, cy);
    if (Math.abs(rotationDeg) > 0.1) ctx.rotate((rotationDeg * Math.PI) / 180);
    if (flipX || flipY) ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
    ctx.drawImage(src, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  return { dx, dy, dw, dh };
}

function evalSingleAnim(
  kind: string | undefined,
  p: number
): { dxNorm: number; dyNorm: number; scaleMult: number; alphaMult: number } {
  if (!kind || kind === "none" || p >= 1) {
    return { dxNorm: 0, dyNorm: 0, scaleMult: 1, alphaMult: 1 };
  }
  const t = Math.max(0, Math.min(1, p));
  const ease = 1 - Math.pow(1 - t, 3);
  switch (kind) {
    case "fade":
      return { dxNorm: 0, dyNorm: 0, scaleMult: 1, alphaMult: ease };
    case "slide-up":
      return { dxNorm: 0, dyNorm: (1 - ease) * 0.32, scaleMult: 1, alphaMult: Math.min(1, t * 1.8) };
    case "slide-down":
      return { dxNorm: 0, dyNorm: -(1 - ease) * 0.32, scaleMult: 1, alphaMult: Math.min(1, t * 1.8) };
    case "slide-left":
      return { dxNorm: (1 - ease) * 0.38, dyNorm: 0, scaleMult: 1, alphaMult: Math.min(1, t * 1.8) };
    case "slide-right":
      return { dxNorm: -(1 - ease) * 0.38, dyNorm: 0, scaleMult: 1, alphaMult: Math.min(1, t * 1.8) };
    case "zoom-in":
      return { dxNorm: 0, dyNorm: 0, scaleMult: 0.65 + 0.35 * ease, alphaMult: Math.min(1, t * 1.6) };
    case "zoom-out":
      return { dxNorm: 0, dyNorm: 0, scaleMult: 1.38 - 0.38 * ease, alphaMult: Math.min(1, t * 1.6) };
    case "pop": {
      const s =
        t < 0.7
          ? 0.4 + 0.72 * (1 - Math.pow(1 - t / 0.7, 3))
          : 1.12 - 0.12 * ((t - 0.7) / 0.3);
      return { dxNorm: 0, dyNorm: 0, scaleMult: s, alphaMult: Math.min(1, t * 2.5) };
    }
    default:
      return { dxNorm: 0, dyNorm: 0, scaleMult: 1, alphaMult: 1 };
  }
}

function evalClipAnimation(
  clip: TimelineClip,
  relTime: number
): { dxNorm: number; dyNorm: number; scaleMult: number; alphaMult: number } {
  let dxNorm = 0;
  let dyNorm = 0;
  let scaleMult = 1;
  let alphaMult = 1;

  if (clip.animIn && clip.animIn !== "none") {
    const dur = Math.max(0.1, Math.min(clip.duration * 0.6, clip.animInDur ?? 0.45));
    if (relTime < dur) {
      const a = evalSingleAnim(clip.animIn, relTime / dur);
      dxNorm += a.dxNorm;
      dyNorm += a.dyNorm;
      scaleMult *= a.scaleMult;
      alphaMult *= a.alphaMult;
    }
  }
  if (clip.animOut && clip.animOut !== "none") {
    const dur = Math.max(0.1, Math.min(clip.duration * 0.6, clip.animOutDur ?? 0.45));
    const rem = clip.duration - relTime;
    if (rem < dur) {
      const a = evalSingleAnim(clip.animOut, Math.max(0, rem / dur));
      dxNorm += a.dxNorm;
      dyNorm += a.dyNorm;
      scaleMult *= a.scaleMult;
      alphaMult *= a.alphaMult;
    }
  }
  return { dxNorm, dyNorm, scaleMult, alphaMult };
}

function applyFilmGrain(ctx: CanvasRenderingContext2D, w: number, h: number, grain: number, seed: number): void {
  if (grain <= 2) return;
  const gw = 160;
  const gh = Math.max(90, Math.round((h / Math.max(1, w)) * gw));
  grainCanvas = ensureScratchCanvas(grainCanvas, gw, gh);
  const gctx = grainCanvas.getContext("2d");
  if (!gctx) return;
  const img = gctx.createImageData(gw, gh);
  const d = img.data;
  let s = ((seed * 9301 + 49297) | 0) & 0x7fffffff;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) | 0;
    const v = (s >>> 24) & 0xff;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  gctx.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = Math.min(0.42, (grain / 100) * 0.38);
  ctx.drawImage(grainCanvas, 0, 0, w, h);
  ctx.restore();
}

function applyGeometricMaskToLayer(
  layerCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  clip: TimelineClip
): void {
  const shape = clip.maskShape;
  if (!shape || shape === "none") return;
  geomMaskCanvas = ensureScratchCanvas(geomMaskCanvas, w, h);
  const mctx = geomMaskCanvas.getContext("2d");
  if (!mctx) return;
  mctx.save();
  mctx.clearRect(0, 0, w, h);
  const sizeFrac = Math.max(0.1, Math.min(1, (clip.maskSize ?? 65) / 100));
  const featherPx = Math.max(0, Math.min(80, ((clip.maskFeather ?? 8) / 50) * Math.min(w, h) * 0.08));
  if (featherPx > 0.5) mctx.filter = `blur(${featherPx.toFixed(1)}px)`;
  mctx.fillStyle = "#ffffff";
  const cx = w / 2 + (clip.posX ?? 0) * w;
  const cy = h / 2 + (clip.posY ?? 0) * h;
  if (shape === "circle") {
    const r = Math.min(w, h) * 0.5 * sizeFrac;
    mctx.beginPath();
    mctx.arc(cx, cy, r, 0, Math.PI * 2);
    mctx.fill();
  } else if (shape === "rect") {
    const rw = w * sizeFrac;
    const rh = h * sizeFrac;
    drawRoundedRect(mctx, cx - rw / 2, cy - rh / 2, rw, rh, Math.min(rw, rh) * 0.06);
    mctx.fill();
  } else if (shape === "split-h") {
    mctx.fillRect(0, 0, w, h * sizeFrac);
  } else if (shape === "split-v") {
    mctx.fillRect(0, 0, w * sizeFrac, h);
  }
  mctx.restore();

  layerCtx.save();
  layerCtx.globalCompositeOperation = clip.maskInvert ? "destination-out" : "destination-in";
  layerCtx.drawImage(geomMaskCanvas, 0, 0);
  layerCtx.restore();
}

function computeClipTransform(clip: TimelineClip, relTime: number): { scale: number; panX: number } {
  const prog = Math.max(0, Math.min(1, relTime / Math.max(0.01, clip.duration)));
  let scale = Math.max(0.15, Math.min(3, clip.scale ?? 1));
  let panX = 0;

  if (clip.motion === "zoom-in") {
    scale *= 1 + 0.14 * prog;
  } else if (clip.motion === "zoom-out") {
    scale *= 1.14 - 0.14 * prog;
  } else if (clip.motion === "pan-left") {
    scale *= 1.14;
    panX = 0.85 - 1.7 * prog;
  } else if (clip.motion === "pan-right") {
    scale *= 1.14;
    panX = -0.85 + 1.7 * prog;
  }

  if (clip.transitionIn === "zoom" && relTime < 0.35) {
    const t = Math.max(0, relTime / 0.35);
    const ease = 1 - Math.pow(1 - t, 3);
    scale *= 1.18 - 0.18 * ease;
  }

  return { scale, panX };
}

function computeClipOpacity(clip: TimelineClip, relTime: number): number {
  let alpha = clip.opacity ?? 1;
  if (clip.fadeIn > 0 && relTime < clip.fadeIn) {
    alpha = Math.min(alpha, Math.max(0, relTime / clip.fadeIn));
  }
  if (clip.transitionIn === "fade" && relTime < 0.45) {
    alpha = Math.min(alpha, Math.max(0, relTime / 0.45));
  }
  if (clip.transitionIn === "dip-black" && relTime < 0.5) {
    alpha = Math.min(alpha, Math.max(0, (relTime - 0.1) / 0.4));
  }
  const rem = clip.duration - relTime;
  if (clip.fadeOut > 0 && rem < clip.fadeOut) {
    alpha = Math.min(alpha, Math.max(0, rem / clip.fadeOut));
  }
  return Math.max(0, Math.min(1, alpha));
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawBeatOverlay(
  ctx: CanvasRenderingContext2D,
  meta: BeatOverlayMeta,
  w: number,
  h: number
) {
  const padX = Math.round(w * 0.06);
  const bottomY = Math.round(h * 0.88);
  const titleSize = Math.round(w * 0.048);
  const pillFont = Math.round(w * 0.025);
  const pillH = Math.round(w * 0.056);
  const glyphSize = Math.round(pillH * 0.52);

  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.fillRect(0, bottomY - titleSize * 2.1, w, h - (bottomY - titleSize * 2.1));

  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${titleSize}px -apple-system, "SF Pro Display", Inter, sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText(meta.title, padX, bottomY - pillH - Math.round(w * 0.024), w - padX * 2);

  const handles: string[] = [];
  if (meta.authorHandle) handles.push(meta.authorHandle.replace(/^@/, ""));
  for (const col of meta.collaborators || []) {
    const clean = col.replace(/^@/, "").trim();
    if (clean && !handles.includes(clean)) handles.push(clean);
  }

  let cursorX = padX;
  const pillY = bottomY - pillH;
  const igImg = getIgGlyphImage();
  ctx.font = `600 ${pillFont}px ui-monospace, SFMono-Regular, Menlo, monospace`;

  for (const handle of handles.slice(0, 4)) {
    const label = `@${handle}`;
    const textW = ctx.measureText(label).width;
    const pillPadX = Math.round(w * 0.022);
    const gap = Math.round(w * 0.014);
    const pillW = pillPadX * 2 + glyphSize + gap + textW;
    if (cursorX + pillW > w - padX) break;

    ctx.fillStyle = "rgba(255,255,255,0.14)";
    drawRoundedRect(ctx, cursorX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();

    if (igImg) {
      ctx.drawImage(
        igImg,
        cursorX + pillPadX,
        pillY + (pillH - glyphSize) / 2,
        glyphSize,
        glyphSize
      );
    }

    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, cursorX + pillPadX + glyphSize + gap, pillY + pillH / 2 + 1);
    cursorX += pillW + Math.round(w * 0.018);
  }

  if (meta.bpm || meta.musicalKey) {
    const info = [meta.bpm ? `${meta.bpm} BPM` : "", meta.musicalKey || ""]
      .filter(Boolean)
      .join(" · ");
    ctx.font = `600 ${Math.round(w * 0.024)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(info, w - padX, Math.round(h * 0.04));
  }

  ctx.restore();
}

function drawWaveformOverlay(
  ctx: CanvasRenderingContext2D,
  project: EditorProject,
  timeSec: number,
  w: number,
  h: number
) {
  const audioClip =
    project.clips.find(
      (c) => c.track === "audio" && timeSec >= c.start && timeSec <= c.start + c.duration
    ) ?? project.clips.find((c) => c.track === "audio");
  if (!audioClip?.mediaId) return;
  const asset = project.media.find((m) => m.id === audioClip.mediaId);
  const peaks = asset?.waveform;
  if (!peaks || peaks.length === 0) return;

  const padX = Math.round(w * 0.06);
  const barAreaW = w - padX * 2;
  const maxBarH = Math.round(h * 0.068);
  const centerY =
    project.showBeatOverlay && project.beatMeta ? Math.round(h * 0.72) : Math.round(h * 0.86);

  const count = Math.min(72, peaks.length);
  const step = barAreaW / count;
  const barW = Math.max(2, step * 0.54);
  const progress = Math.max(
    0,
    Math.min(1, (timeSec - audioClip.start) / Math.max(0.01, audioClip.duration))
  );
  const playedBars = progress * count;

  ctx.save();
  for (let i = 0; i < count; i++) {
    const srcIdx = Math.min(peaks.length - 1, Math.floor((i / count) * peaks.length));
    const amp = Math.max(0.12, peaks[srcIdx] || 0.12);
    const bh = Math.max(4, amp * maxBarH);
    const x = padX + i * step + (step - barW) / 2;
    const y = centerY - bh / 2;

    ctx.fillStyle = i <= playedBars ? "#ffffff" : "rgba(255,255,255,0.28)";
    drawRoundedRect(ctx, x, y, barW, bh, barW / 2);
    ctx.fill();
  }
  ctx.restore();
}

function computeClipSourceTime(clip: TimelineClip, timeSec: number): number {
  const rel = Math.max(0, Math.min(clip.duration, timeSec - clip.start));
  if (clip.isFreezeFrame) {
    return Math.max(0, Math.min(clip.sourceDuration, clip.trimStart));
  }
  const u = clip.duration > 0.001 ? rel / clip.duration : 0;
  const curved = evalSpeedCurveProgress(clip.speedCurve, u);
  const rawSrcT = clip.trimStart + curved * clip.duration * (clip.speed || 1);
  if (clip.reversed && !isNativeReversedClip(clip)) {
    // Solo el rango recortado del clip, al revés: trimEnd -> trimStart.
    const range = getClipSourceRange(clip);
    return Math.max(range.start, Math.min(range.end, range.end - (rawSrcT - range.start)));
  }
  return Math.max(0, Math.min(clip.sourceDuration, rawSrcT));
}

function applyPostEffectFromClip(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  project: EditorProject,
  sources: LoadedVisualSources,
  timeSec: number,
  rel: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  baseMediaId?: string,
  baseSrcTimeSec?: number
): void {
  const { intensity, paramB } = evalEffectKeyframes(clip, rel);
  const maskTimeSec = baseSrcTimeSec ?? timeSec;

  // Capa de ajuste de color (aplica color, temperatura, viñeta y grano sobre todo lo que hay debajo)
  if (clip.effect === "adjustment") {
    const cw = ctx.canvas.width;
    const ch = ctx.canvas.height;
    const parts: string[] = [];
    const br = clip.brightness ?? 100;
    const ct = clip.contrast ?? 100;
    const st = clip.saturation ?? 100;
    if (br !== 100) parts.push(`brightness(${(br / 100).toFixed(2)})`);
    if (ct !== 100) parts.push(`contrast(${(ct / 100).toFixed(2)})`);
    if (st !== 100) parts.push(`saturate(${(st / 100).toFixed(2)})`);
    if (parts.length > 0) {
      ctx.save();
      ctx.filter = parts.join(" ");
      ctx.drawImage(ctx.canvas, 0, 0);
      ctx.restore();
    }
    const temp = clip.temperature ?? 0;
    if (Math.abs(temp) >= 2) {
      ctx.save();
      ctx.globalCompositeOperation = "soft-light";
      ctx.fillStyle =
        temp > 0
          ? `rgba(255, 168, 60, ${Math.min(0.45, (temp / 50) * 0.42).toFixed(3)})`
          : `rgba(56, 160, 255, ${Math.min(0.45, (-temp / 50) * 0.42).toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();
    }
    const vig = clip.vignette ?? 0;
    if (vig > 2) {
      ctx.save();
      const rad = ctx.createRadialGradient(
        cw * 0.5,
        ch * 0.5,
        Math.min(cw, ch) * 0.28,
        cw * 0.5,
        ch * 0.5,
        Math.max(cw, ch) * 0.72
      );
      rad.addColorStop(0, "rgba(0,0,0,0)");
      rad.addColorStop(1, `rgba(0,0,0,${Math.min(0.88, (vig / 100) * 0.85).toFixed(3)})`);
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, cw, ch);
      ctx.restore();
    }
    const grain = clip.grain ?? 0;
    if (grain > 2) {
      applyFilmGrain(ctx, cw, ch, grain, Math.round(timeSec * 30));
    }
    return;
  }

  // Filtros de color cuando viene de un bloque de la pista de Efectos
  if (clip.track === "effect") {
    const colorF = buildColorEffectFilter(clip.effect, intensity);
    if (colorF !== "none") {
      ctx.save();
      ctx.filter = colorF;
      ctx.drawImage(ctx.canvas, 0, 0);
      ctx.restore();
    }
  }

  if (clip.effect === "datamosh") {
    const region = clip.datamoshRegion ?? "full";
    const cutOpts = {
      cutMode: clip.datamoshCutMode ?? "off",
      cutEveryN: clip.datamoshCutEveryN ?? 24,
      manualCuts: clip.datamoshManualCuts,
    };
    if (region === "full") {
      applyTimelineDatamosh(
        ctx,
        clip.id,
        timeSec,
        "effect",
        0.5,
        clip.datamoshMode ?? "stretch",
        intensity,
        cutOpts
      );
    } else {
      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      moshOrigCanvas = ensureScratchCanvas(moshOrigCanvas, cw, ch);
      moshOrigCanvas.getContext("2d")!.drawImage(ctx.canvas, 0, 0);
      applyTimelineDatamosh(
        ctx,
        clip.id,
        timeSec,
        "effect",
        0.5,
        clip.datamoshMode ?? "stretch",
        intensity,
        cutOpts
      );
      moshOutCanvas = ensureScratchCanvas(moshOutCanvas, cw, ch);
      moshOutCanvas.getContext("2d")!.drawImage(ctx.canvas, 0, 0);

      if ((region === "subject" || region === "background") && sources.personMasks && baseMediaId) {
        const mStrip = sources.personMasks.get(baseMediaId);
        const mFrame =
          mStrip && mStrip.frames.length
            ? mStrip.frames[
                Math.min(
                  mStrip.frames.length - 1,
                  Math.max(0, Math.round((maskTimeSec / Math.max(0.01, mStrip.duration)) * (mStrip.frames.length - 1)))
                )
              ]
            : null;
        if (mFrame) {
          moshMaskCanvas = ensureScratchCanvas(moshMaskCanvas, mFrame.width, mFrame.height);
          const mctx = moshMaskCanvas.getContext("2d")!;
          const img = mctx.createImageData(mFrame.width, mFrame.height);
          for (let i = 0; i < mFrame.data.length; i++) {
            const v = mFrame.data[i];
            const alpha = region === "subject" ? (v > 110 ? 255 : 0) : v > 110 ? 0 : 255;
            const j = i * 4;
            img.data[j] = 255;
            img.data[j + 1] = 255;
            img.data[j + 2] = 255;
            img.data[j + 3] = alpha;
          }
          mctx.putImageData(img, 0, 0);

          moshMaskedCanvas = ensureScratchCanvas(moshMaskedCanvas, cw, ch);
          const mmCtx = moshMaskedCanvas.getContext("2d")!;
          mmCtx.globalCompositeOperation = "source-over";
          mmCtx.clearRect(0, 0, cw, ch);
          mmCtx.drawImage(moshOutCanvas, 0, 0);
          mmCtx.globalCompositeOperation = "destination-in";
          mmCtx.drawImage(moshMaskCanvas, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);

          ctx.save();
          ctx.drawImage(moshOrigCanvas, 0, 0);
          ctx.drawImage(moshMaskedCanvas, 0, 0);
          ctx.restore();
        }
      } else {
        const rx = region === "right" ? cw / 2 : region === "center" ? cw * 0.18 : 0;
        const ry = region === "bottom" ? ch / 2 : region === "center" ? ch * 0.18 : 0;
        const rw = region === "left" || region === "right" ? cw / 2 : region === "center" ? cw * 0.64 : cw;
        const rh = region === "top" || region === "bottom" ? ch / 2 : region === "center" ? ch * 0.64 : ch;
        ctx.save();
        ctx.drawImage(moshOrigCanvas, 0, 0);
        ctx.beginPath();
        ctx.rect(rx, ry, rw, rh);
        ctx.clip();
        ctx.drawImage(moshOutCanvas, 0, 0);
        ctx.restore();
      }
    }
  }

  if (clip.effect === "gross-clip") {
    let timeSlot = clip.grossTimeSlot;
    let gateSlot = clip.grossGateSlot;
    if (!timeSlot && !gateSlot) {
      const legacy = clip.grossClipMode ?? "stutter";
      if (legacy === "gate") {
        timeSlot = "off";
        gateSlot = "sixteenth";
      } else if (legacy === "freeze") {
        timeSlot = "freeze4";
        gateSlot = "off";
      } else {
        timeSlot = legacy;
        gateSlot = "off";
      }
    }
    applyGrossClipEffect(ctx, timeSec, {
      bpm: project.bpm || 140,
      downbeatSec: clip.grossDownbeat ?? 0,
      timeSlot: timeSlot ?? "stutter",
      gateSlot: gateSlot ?? "off",
      timeMix: clip.grossTimeMix ?? intensity,
      gateDepth: clip.grossGateDepth ?? 100,
    });
  }

  if (isShaderEffect(clip.effect)) {
    applyShaderEffect(ctx, clip.effect, {
      timeSec,
      bpm: project.bpm || 140,
      intensity,
      variant: Boolean(clip.effectVariant),
      paramB,
    });
  }

  if (clip.effect === "slit-scan") {
    applySlitScanEffect(ctx, timeSec, intensity, Boolean(clip.effectVariant));
  }

  if (clip.effect === "pixel-person" && sources.personMasks && baseMediaId) {
    const mStrip = sources.personMasks.get(baseMediaId);
    if (mStrip) {
      drawPixelPersonOverlay(ctx, mStrip, maskTimeSec, timeSec, project.bpm || 140, drawRect, {
        maxIntensity: intensity,
        beatPulse: clip.effectVariant !== false,
        tightness: paramB,
      });
    }
  }

  if (clip.effect === "person-mask" && sources.personMasks && baseMediaId) {
    const mStrip = sources.personMasks.get(baseMediaId);
    if (mStrip) {
      const fillMediaId = clip.personMaskMediaId;
      drawPersonMaskOverlay(ctx, mStrip, maskTimeSec, timeSec, drawRect, {
        fillKind: clip.personMaskFill ?? "tv-static",
        color: clip.personMaskColor || "#f5c518",
        tightness: paramB,
        opacity: intensity,
        invert: Boolean(clip.personMaskInvert),
        blendMode: clip.personMaskBlend ?? "source-over",
        mediaImage: fillMediaId ? sources.images.get(fillMediaId) ?? null : null,
        mediaVideo: fillMediaId ? sources.videos.get(fillMediaId) ?? null : null,
        mediaGif: fillMediaId ? sources.gifStrips?.get(fillMediaId) ?? null : null,
      });
    }
  }

  if (clip.effect === "depth" && sources.depthMaps && baseMediaId) {
    const dStrip = sources.depthMaps.get(baseMediaId);
    if (dStrip) {
      drawDepthOverlay(ctx, dStrip, maskTimeSec, drawRect, {
        contrast: intensity,
        nearBoost: paramB,
        invert: Boolean(clip.effectVariant),
      });
    }
  }

  if (clip.effect === "tracking") {
    const precomp = baseMediaId ? sources.trackingData?.get(baseMediaId) : undefined;
    if (precomp && !clip.trackingMode && !clip.trackingInside) {
      drawTrackingOverlay(ctx, precomp, maskTimeSec, drawRect, {
        sensitivity: clip.trackingSensitivity,
        maxBoxes: clip.trackingMaxBoxes,
        minSize: clip.trackingMinSize,
        color: (clip.trackingColor as "#ffffff" | "#ff4f9a" | "#f5c518") || "#ffffff",
        showLines: clip.trackingLines,
      });
    } else {
      applyTouchDesignerBlobTrack(ctx, clip.id, timeSec, {
        detectMode: clip.trackingMode ?? "contrast",
        insideMode: clip.trackingInside ?? "none",
        bgMode: clip.trackingBg ?? "original",
        labelMode: clip.trackingLabelMode ?? "id-xy",
        linkMode: clip.trackingLinks ?? (clip.trackingLines ? "nearest" : "none"),
        lineWidth: clip.trackingLineWidth ?? 1.5,
        smoothing: clip.trackingSmoothing ?? 48,
        sensitivity: clip.trackingSensitivity ?? intensity,
        maxBoxes: clip.trackingMaxBoxes ?? 14,
        minSize: clip.trackingMinSize ?? 3,
        maxSize: clip.trackingMaxSize ?? 20,
        color: clip.trackingColor ?? "#ffffff",
      });
    }
  }
}

export function renderEditorFrame(
  ctx: CanvasRenderingContext2D,
  project: EditorProject,
  sources: LoadedVisualSources,
  timeSec: number
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);

  const hiddenLanes = project.hiddenLanes?.length ? new Set(project.hiddenLanes) : null;

  // Un solo recorrido por project.clips respetando clips desactivados y canales ocultos
  const activeVisualClips: TimelineClip[] = [];
  const endEdgeVisualClips: TimelineClip[] = [];
  const activeEffectClips: TimelineClip[] = [];
  const textClips: TimelineClip[] = [];
  let hasActiveDatamoshEffect = false;
  let hasAnyDatamoshInProject = false;

  for (let i = 0; i < project.clips.length; i++) {
    const c = project.clips[i];
    if (c.disabled) continue;
    if (hiddenLanes && hiddenLanes.has(getClipLane(c))) continue;
    const end = c.start + c.duration;
    const inRange = timeSec >= c.start && timeSec < end;

    if (c.track === "video") {
      if (c.transitionIn === "datamosh") hasAnyDatamoshInProject = true;
      if (inRange) {
        activeVisualClips.push(c);
      } else if (timeSec >= c.start && Math.abs(timeSec - end) <= 0.06) {
        endEdgeVisualClips.push(c);
      }
    } else if (c.track === "effect") {
      if (c.effect === "datamosh") {
        hasAnyDatamoshInProject = true;
        if (inRange) hasActiveDatamoshEffect = true;
      }
      if (inRange && c.effect !== "none") {
        activeEffectClips.push(c);
      }
    } else if (c.track === "text" && inRange) {
      textClips.push(c);
    }
  }

  const visualsToDraw = activeVisualClips.length > 0 ? activeVisualClips : endEdgeVisualClips;
  if (visualsToDraw.length > 1) {
    visualsToDraw.sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));
  }

  let primaryDrawRect = { dx: 0, dy: 0, dw: w, dh: h };
  let primaryMediaId: string | undefined;
  let primarySrcTimeSec: number | undefined;

  for (const visualClip of visualsToDraw) {
    if (!visualClip.mediaId) continue;
    const rel = Math.max(0, timeSec - visualClip.start);
    const tf = evalTransformKeyframes(visualClip, rel);
    const clipAlpha = computeClipOpacity(visualClip, rel);
    const opacity = Math.max(0, Math.min(1, clipAlpha * tf.opacity));
    const filter = buildClipFilter(visualClip);
    const { scale: motionScale, panX } = computeClipTransform(visualClip, rel);
    const finalScale = motionScale * (tf.scale / Math.max(0.05, visualClip.scale ?? 1));
    const clipSrcTimeSec = computeClipSourceTime(visualClip, timeSec);

    let drawEl: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null = null;
    let srcW = 0;
    let srcH = 0;

    if (visualClip.reversed && !isNativeReversedClip(visualClip)) {
      const strip =
        sources.reversedFrames.get(getReversedStripKey(visualClip)) ??
        sources.reversedFrames.get(visualClip.mediaId);
      if (strip && strip.frames.length > 0) {
        const u = visualClip.duration > 0.001 ? rel / visualClip.duration : 0;
        const curved = evalSpeedCurveProgress(visualClip.speedCurve, u);
        // La tira ya es el rango del clip invertido: progreso directo.
        // Tira antigua de vídeo entero (sin rango): mapear al tramo espejo correcto.
        const range = getClipSourceRange(visualClip);
        const revRatio =
          strip.rangeStart !== undefined
            ? Math.max(0, Math.min(1, curved))
            : Math.max(
                0,
                Math.min(
                  1,
                  (visualClip.sourceDuration - range.end + curved * range.used) /
                    Math.max(0.01, strip.duration)
                )
              );
        const frameIdx = Math.min(
          strip.frames.length - 1,
          Math.max(0, Math.floor(revRatio * strip.frames.length))
        );
        const f = strip.frames[frameIdx];
        drawEl = f;
        srcW = f.width;
        srcH = f.height;
      }
    }

    if (!drawEl) {
      const img = sources.images.get(visualClip.mediaId);
      if (img && img.complete && img.naturalWidth > 0) {
        drawEl = img;
        srcW = img.naturalWidth;
        srcH = img.naturalHeight;
      } else {
        const vid = sources.clipVideos?.get(visualClip.id) ?? sources.videos.get(visualClip.mediaId);
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
          drawEl = vid;
          srcW = vid.videoWidth;
          srcH = vid.videoHeight;
          cacheVideoFrame(visualClip.id, vid);
        } else {
          const cached =
            lastValidFrameCache.get(visualClip.id) ?? lastValidFrameCache.get(visualClip.mediaId);
          if (cached && cached.width > 0) {
            drawEl = cached;
            srcW = cached.width;
            srcH = cached.height;
          }
        }
      }
    }

    if (drawEl && srcW > 0 && srcH > 0) {
      const anim = evalClipAnimation(visualClip, rel);
      const effAlpha = Math.max(0, Math.min(1, opacity * anim.alphaMult));
      const effScale = finalScale * anim.scaleMult;
      const effPosX = tf.posX + anim.dxNorm;
      const effPosY = tf.posY + anim.dyNorm;
      const cropBox =
        (visualClip.cropTop || visualClip.cropBottom || visualClip.cropLeft || visualClip.cropRight)
          ? {
              top: visualClip.cropTop ?? 0,
              bottom: visualClip.cropBottom ?? 0,
              left: visualClip.cropLeft ?? 0,
              right: visualClip.cropRight ?? 0,
            }
          : undefined;
      const hasGeomMask = Boolean(visualClip.maskShape && visualClip.maskShape !== "none");

      const isBaseLayer = (visualClip.trackIndex ?? 0) === 0;
      let drawRect: { dx: number; dy: number; dw: number; dh: number };

      if (hasGeomMask) {
        geomLayerCanvas = ensureScratchCanvas(geomLayerCanvas, w, h);
        const lctx = geomLayerCanvas.getContext("2d")!;
        lctx.clearRect(0, 0, w, h);
        lctx.save();
        if (filter !== "none") lctx.filter = filter;
        drawRect = drawSourceFit(
          lctx,
          drawEl,
          srcW,
          srcH,
          w,
          h,
          visualClip.fitMode,
          effScale,
          panX,
          effPosX,
          effPosY,
          tf.rotation,
          Boolean(visualClip.flipX),
          Boolean(visualClip.flipY),
          cropBox
        );
        lctx.restore();
        applyGeometricMaskToLayer(lctx, w, h, visualClip);

        ctx.save();
        ctx.globalAlpha = effAlpha;
        if (visualClip.blendMode && visualClip.blendMode !== "source-over") {
          ctx.globalCompositeOperation = visualClip.blendMode;
        }
        ctx.drawImage(geomLayerCanvas, 0, 0);
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = effAlpha;
        if (visualClip.blendMode && visualClip.blendMode !== "source-over") {
          ctx.globalCompositeOperation = visualClip.blendMode;
        }

        if (isBaseLayer && visualClip.fitMode === "fit" && visualClip.bgMode === "blur") {
          ctx.save();
          ctx.globalCompositeOperation = "source-over";
          ctx.filter = "blur(28px) brightness(0.45)";
          drawSourceFit(ctx, drawEl, srcW, srcH, w, h, "fill", 1.08, 0);
          ctx.restore();
        }

        if (filter !== "none") {
          ctx.filter = filter;
        }
        drawRect = drawSourceFit(
          ctx,
          drawEl,
          srcW,
          srcH,
          w,
          h,
          visualClip.fitMode,
          effScale,
          panX,
          effPosX,
          effPosY,
          tf.rotation,
          Boolean(visualClip.flipX),
          Boolean(visualClip.flipY),
          cropBox
        );
        ctx.restore();
      }

      // Temperatura (cálido / frío)
      const temp = visualClip.temperature ?? 0;
      if (Math.abs(temp) >= 2) {
        ctx.save();
        ctx.globalCompositeOperation = "soft-light";
        ctx.fillStyle =
          temp > 0
            ? `rgba(255, 168, 60, ${Math.min(0.42, (temp / 50) * 0.4).toFixed(3)})`
            : `rgba(56, 160, 255, ${Math.min(0.42, (-temp / 50) * 0.4).toFixed(3)})`;
        ctx.fillRect(drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
        ctx.restore();
      }

      // Viñeta suave en bordes
      const vig = visualClip.vignette ?? 0;
      if (vig > 2) {
        ctx.save();
        const rad = ctx.createRadialGradient(
          w * 0.5,
          h * 0.5,
          Math.min(w, h) * 0.28,
          w * 0.5,
          h * 0.5,
          Math.max(w, h) * 0.72
        );
        rad.addColorStop(0, "rgba(0,0,0,0)");
        rad.addColorStop(1, `rgba(0,0,0,${Math.min(0.88, (vig / 100) * 0.85).toFixed(3)})`);
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // Grano fílmico
      const grain = visualClip.grain ?? 0;
      if (grain > 2) {
        applyFilmGrain(ctx, w, h, grain, Math.round(timeSec * 30));
      }

      if (isBaseLayer || !primaryMediaId) {
        primaryDrawRect = drawRect;
        primaryMediaId = visualClip.mediaId;
        primarySrcTimeSec = clipSrcTimeSec;
      }

      const DATAMOSH_TRANS_DUR = 0.95;
      if (visualClip.transitionIn === "datamosh" && rel < DATAMOSH_TRANS_DUR) {
        applyTimelineDatamosh(
          ctx,
          visualClip.id,
          timeSec,
          "transition",
          Math.max(0, Math.min(1, rel / DATAMOSH_TRANS_DUR))
        );
      } else if (visualClip.effect !== "none") {
        applyPostEffectFromClip(
          ctx,
          visualClip,
          project,
          sources,
          timeSec,
          rel,
          drawRect,
          visualClip.mediaId,
          clipSrcTimeSec
        );
      } else if (!hasActiveDatamoshEffect && hasAnyDatamoshInProject) {
        captureTimelineReferenceFrame(ctx, visualClip.id, timeSec);
      }
    }
  }

  // Pista de Efectos (bloques automatizables estilo CapCut con keyframes)
  for (const fxClip of activeEffectClips) {
    const rel = Math.max(0, timeSec - fxClip.start);
    applyPostEffectFromClip(
      ctx,
      fxClip,
      project,
      sources,
      timeSec,
      rel,
      primaryDrawRect,
      primaryMediaId,
      primarySrcTimeSec
    );
  }

  // Optional real audio waveform overlay
  if (project.showWaveformOverlay) {
    drawWaveformOverlay(ctx, project, timeSec, w, h);
  }

  // Active text clips (con Transform Keyframes + Animaciones In/Out)
  for (const tc of textClips) {
    const content = (tc.text ?? tc.label ?? "").trim();
    if (!content) continue;
    const rel = Math.max(0, timeSec - tc.start);
    const tf = evalTransformKeyframes(tc, rel);
    const anim = evalClipAnimation(tc, rel);
    const alpha = Math.max(0, Math.min(1, computeClipOpacity(tc, rel) * tf.opacity * anim.alphaMult));
    const scaleFactor = Math.max(0.2, Math.min(4, tf.scale * anim.scaleMult));
    const basePx =
      typeof tc.fontSizePx === "number" && tc.fontSizePx > 0
        ? Math.round((tc.fontSizePx / 1080) * w * scaleFactor)
        : tc.textSize === "lg"
          ? Math.round(w * 0.082 * scaleFactor)
          : tc.textSize === "sm"
            ? Math.round(w * 0.042 * scaleFactor)
            : Math.round(w * 0.06 * scaleFactor);
    const sizePx = Math.max(12, basePx);
    const xPos = Math.round(w / 2 + (tf.posX + anim.dxNorm) * w);
    const legacyY =
      tc.textPos === "top"
        ? Math.round(h * 0.16)
        : tc.textPos === "center"
          ? Math.round(h * 0.5)
          : Math.round(h * 0.78);
    const yPos =
      typeof tc.posY === "number" || (tc.transformKeyframes?.length ?? 0) > 0
        ? Math.round(h / 2 + (tf.posY + anim.dyNorm) * h)
        : Math.round(legacyY + anim.dyNorm * h);
    const fontName = tc.fontFamily?.trim() || "UntitledSans";

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(xPos, yPos);
    if (Math.abs(tf.rotation) > 0.1) {
      ctx.rotate((tf.rotation * Math.PI) / 180);
    }
    ctx.font = `700 ${sizePx}px "${fontName}", -apple-system, "SF Pro Display", Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lines = content.split("\n");
    const lineH = sizePx * 1.18;
    const startY = -((lines.length - 1) * lineH) / 2;

    lines.forEach((line, idx) => {
      const ly = startY + idx * lineH;
      if (tc.textStroke !== false) {
        ctx.lineWidth = Math.max(3, Math.round(sizePx * 0.11));
        ctx.strokeStyle = "rgba(0,0,0,0.72)";
        ctx.lineJoin = "round";
        ctx.strokeText(line, 0, ly, w * 0.94);
      }
      ctx.fillStyle = tc.textColor || "#ffffff";
      ctx.fillText(line, 0, ly, w * 0.94);
    });
    ctx.restore();
  }

  // Optional Beat overlay (title + author + collaborators with official IG glyph)
  if (project.showBeatOverlay && project.beatMeta) {
    drawBeatOverlay(ctx, project.beatMeta, w, h);
  }

  // Optional exact Cat GIF sticker (pixelated, no zoom, no redraw)
  if (project.stickerVariant) {
    const sticker = getStickerImage(project.stickerVariant);
    if (sticker) {
      const stSize = Math.round(w * 0.18);
      const sx = w - stSize - Math.round(w * 0.05);
      const sy = Math.round(h * 0.06);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sticker, sx, sy, stSize, stSize);
      ctx.restore();
    }
  }

  ctx.restore();
}
