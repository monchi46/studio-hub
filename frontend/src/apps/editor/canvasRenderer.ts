import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";
import { MASCOT_SRC, type MascotVariant } from "../../core/ui/CatMascot";
import { applyTimelineDatamosh, captureTimelineReferenceFrame } from "./datamoshEngine";
import {
  applySlitScanEffect,
  drawDepthOverlay,
  drawPixelPersonOverlay,
  type PrecomputedDepthStrip,
  type PrecomputedMaskStrip,
} from "./heavyEffectsEngine";
import { applyShaderEffect, isShaderEffect } from "./shaderEffectsEngine";
import { drawTrackingOverlay, type ClipTrackingData } from "./trackingEngine";
import type { BeatOverlayMeta, EditorProject, EffectKind, TimelineClip } from "./model";

export interface LoadedVisualSources {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  /** Reversed frame strips keyed by mediaId: array of canvases ordered from end->start */
  reversedFrames: Map<string, { frames: HTMLCanvasElement[]; fps: number; duration: number }>;
  /** Precomputed Blob Tracking frames keyed by mediaId */
  trackingData?: Map<string, ClipTrackingData>;
  /** Precomputed Pixel persona segmentation masks keyed by mediaId */
  personMasks?: Map<string, PrecomputedMaskStrip>;
  /** Precomputed Depth Anything V2 float32 maps keyed by mediaId */
  depthMaps?: Map<string, PrecomputedDepthStrip>;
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

function buildClipFilter(clip: TimelineClip): string {
  const parts: string[] = [];
  const effect: EffectKind = clip.effect;
  if (effect === "bw") parts.push("grayscale(1) contrast(1.12)");
  else if (effect === "warm") parts.push("sepia(0.28) saturate(1.18) brightness(1.03)");
  else if (effect === "cool") parts.push("hue-rotate(190deg) saturate(0.82) contrast(1.06)");
  else if (effect === "contrast") parts.push("contrast(1.28) saturate(1.12)");
  else if (effect === "vintage") parts.push("sepia(0.45) contrast(0.92) brightness(0.96)");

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
  panXFrac = 0
): { dx: number; dy: number; dw: number; dh: number } {
  if (srcW <= 0 || srcH <= 0) return { dx: 0, dy: 0, dw: w, dh: h };
  const baseScale =
    fitMode === "fill"
      ? Math.max(w / srcW, h / srcH)
      : Math.min(w / srcW, h / srcH);
  const scale = baseScale * Math.max(1, extraScale);
  const dw = srcW * scale;
  const dh = srcH * scale;
  const maxPan = Math.max(0, (dw - w) / 2);
  const dx = (w - dw) / 2 + panXFrac * maxPan;
  const dy = (h - dh) / 2;
  ctx.drawImage(src, dx, dy, dw, dh);
  return { dx, dy, dw, dh };
}

function computeClipTransform(clip: TimelineClip, relTime: number): { scale: number; panX: number } {
  const prog = Math.max(0, Math.min(1, relTime / Math.max(0.01, clip.duration)));
  let scale = Math.max(1, Math.min(2, clip.scale ?? 1));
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
  let alpha = 1;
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
  const centerY = project.showBeatOverlay && project.beatMeta
    ? Math.round(h * 0.72)
    : Math.round(h * 0.86);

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

  // Active video/image clip at timeSec (incluye borde final para no parpadear a negro al acabar)
  const visualClip =
    project.clips.find(
      (c) => c.track === "video" && timeSec >= c.start && timeSec < c.start + c.duration
    ) ??
    project.clips.find(
      (c) =>
        c.track === "video" &&
        timeSec >= c.start &&
        Math.abs(timeSec - (c.start + c.duration)) <= 0.06
    );

  if (visualClip && visualClip.mediaId) {
    const rel = Math.max(0, timeSec - visualClip.start);
    const opacity = computeClipOpacity(visualClip, rel);
    const filter = buildClipFilter(visualClip);
    const { scale, panX } = computeClipTransform(visualClip, rel);

    let drawEl: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null = null;
    let srcW = 0;
    let srcH = 0;

    if (visualClip.reversed) {
      const strip = sources.reversedFrames.get(visualClip.mediaId);
      if (strip && strip.frames.length > 0) {
        const srcPos = visualClip.trimStart + rel * visualClip.speed;
        const revRatio = Math.max(0, Math.min(1, srcPos / Math.max(0.01, strip.duration)));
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
        const vid = sources.videos.get(visualClip.mediaId);
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
          drawEl = vid;
          srcW = vid.videoWidth;
          srcH = vid.videoHeight;
        }
      }
    }

    if (drawEl && srcW > 0 && srcH > 0) {
      ctx.save();
      ctx.globalAlpha = opacity;

      if (visualClip.fitMode === "fit" && visualClip.bgMode === "blur") {
        ctx.save();
        ctx.filter = "blur(28px) brightness(0.45)";
        drawSourceFit(ctx, drawEl, srcW, srcH, w, h, "fill", 1.08, 0);
        ctx.restore();
      }

      if (filter !== "none") {
        ctx.filter = filter;
      }
      const drawRect = drawSourceFit(ctx, drawEl, srcW, srcH, w, h, visualClip.fitMode, scale, panX);
      ctx.restore();

      const DATAMOSH_TRANS_DUR = 0.95;
      if (visualClip.transitionIn === "datamosh" && rel < DATAMOSH_TRANS_DUR) {
        applyTimelineDatamosh(
          ctx,
          visualClip.id,
          timeSec,
          "transition",
          Math.max(0, Math.min(1, rel / DATAMOSH_TRANS_DUR))
        );
      } else if (visualClip.effect === "datamosh") {
        applyTimelineDatamosh(ctx, visualClip.id, timeSec, "effect", 0.5);
      } else {
        // Guardar fotograma de referencia por si el siguiente clip entra con transición Datamosh
        const hasDatamoshNext = project.clips.some(
          (c) => c.track === "video" && c.transitionIn === "datamosh"
        );
        if (hasDatamoshNext) {
          captureTimelineReferenceFrame(ctx, visualClip.id, timeSec);
        }
      }

      if (isShaderEffect(visualClip.effect)) {
        applyShaderEffect(ctx, visualClip.effect, {
          timeSec,
          bpm: project.bpm || 140,
          intensity: visualClip.effectIntensity ?? 60,
          variant: Boolean(visualClip.effectVariant),
          paramB: visualClip.effectParamB ?? 50,
        });
      }

      if (visualClip.effect === "slit-scan") {
        applySlitScanEffect(
          ctx,
          timeSec,
          visualClip.effectIntensity ?? 65,
          Boolean(visualClip.effectVariant)
        );
      }

      if (visualClip.effect === "pixel-person" && sources.personMasks) {
        const mStrip = sources.personMasks.get(visualClip.mediaId);
        if (mStrip) {
          const srcPos = visualClip.reversed
            ? Math.max(0, visualClip.sourceDuration - (visualClip.trimStart + rel * visualClip.speed))
            : visualClip.trimStart + rel * visualClip.speed;
          drawPixelPersonOverlay(ctx, mStrip, srcPos, timeSec, project.bpm || 140, drawRect, {
            maxIntensity: visualClip.effectIntensity ?? 75,
            beatPulse: visualClip.effectVariant !== false,
          });
        }
      }

      if (visualClip.effect === "depth" && sources.depthMaps) {
        const dStrip = sources.depthMaps.get(visualClip.mediaId);
        if (dStrip) {
          const srcPos = visualClip.reversed
            ? Math.max(0, visualClip.sourceDuration - (visualClip.trimStart + rel * visualClip.speed))
            : visualClip.trimStart + rel * visualClip.speed;
          drawDepthOverlay(ctx, dStrip, srcPos, drawRect, {
            contrast: visualClip.effectIntensity ?? 62,
            nearBoost: visualClip.effectParamB ?? 55,
            invert: Boolean(visualClip.effectVariant),
          });
        }
      }

      if (visualClip.effect === "tracking" && sources.trackingData) {
        const tData = sources.trackingData.get(visualClip.mediaId);
        if (tData) {
          const srcPos = visualClip.reversed
            ? Math.max(0, visualClip.sourceDuration - (visualClip.trimStart + rel * visualClip.speed))
            : visualClip.trimStart + rel * visualClip.speed;
          drawTrackingOverlay(ctx, tData, srcPos, drawRect, {
            sensitivity: visualClip.trackingSensitivity,
            maxBoxes: visualClip.trackingMaxBoxes,
            minSize: visualClip.trackingMinSize,
            color: visualClip.trackingColor,
            showLines: visualClip.trackingLines,
          });
        }
      }
    }
  }

  // Optional real audio waveform overlay
  if (project.showWaveformOverlay) {
    drawWaveformOverlay(ctx, project, timeSec, w, h);
  }

  // Active text clips
  const textClips = project.clips.filter(
    (c) => c.track === "text" && timeSec >= c.start && timeSec < c.start + c.duration
  );
  for (const tc of textClips) {
    const content = (tc.text ?? tc.label ?? "").trim();
    if (!content) continue;
    const rel = timeSec - tc.start;
    const alpha = computeClipOpacity(tc, rel);
    const sizePx =
      tc.textSize === "lg"
        ? Math.round(w * 0.082)
        : tc.textSize === "sm"
          ? Math.round(w * 0.042)
          : Math.round(w * 0.06);
    const yPos =
      tc.textPos === "top"
        ? Math.round(h * 0.16)
        : tc.textPos === "center"
          ? Math.round(h * 0.5)
          : Math.round(h * 0.78);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `700 ${sizePx}px -apple-system, "SF Pro Display", Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lines = content.split("\n");
    const lineH = sizePx * 1.18;
    const startY = yPos - ((lines.length - 1) * lineH) / 2;

    lines.forEach((line, idx) => {
      const ly = startY + idx * lineH;
      ctx.lineWidth = Math.max(4, Math.round(sizePx * 0.12));
      ctx.strokeStyle = "rgba(0,0,0,0.68)";
      ctx.lineJoin = "round";
      ctx.strokeText(line, w / 2, ly, w * 0.88);
      ctx.fillStyle = tc.textColor || "#ffffff";
      ctx.fillText(line, w / 2, ly, w * 0.88);
    });
    ctx.restore();
  }

  // Optional Beat overlay (title + @808monchi + collaborators with official IG glyph)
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
