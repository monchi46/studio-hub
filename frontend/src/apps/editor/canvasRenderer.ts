import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";
import { MASCOT_SRC, type MascotVariant } from "../../core/ui/CatMascot";
import type { BeatOverlayMeta, EditorProject, EffectKind, TimelineClip } from "./model";

export interface LoadedVisualSources {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  /** Reversed frame strips keyed by mediaId: array of ImageBitmap / HTMLImageElement ordered from end->start */
  reversedFrames: Map<string, { frames: HTMLCanvasElement[]; fps: number; duration: number }>;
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

function effectToFilter(effect: EffectKind): string {
  switch (effect) {
    case "bw":
      return "grayscale(1) contrast(1.12)";
    case "warm":
      return "sepia(0.28) saturate(1.18) brightness(1.03)";
    case "contrast":
      return "contrast(1.28) saturate(1.12)";
    case "vintage":
      return "sepia(0.45) contrast(0.92) brightness(0.96)";
    default:
      return "none";
  }
}

function drawSourceFit(
  ctx: CanvasRenderingContext2D,
  src: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  w: number,
  h: number,
  fitMode: "fill" | "fit"
) {
  if (srcW <= 0 || srcH <= 0) return;
  const scale =
    fitMode === "fill"
      ? Math.max(w / srcW, h / srcH)
      : Math.min(w / srcW, h / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  const dx = (w - dw) / 2;
  const dy = (h - dh) / 2;
  ctx.drawImage(src, dx, dy, dw, dh);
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
  // Subtle dark scrim at bottom for legibility without heavy gradients
  ctx.fillStyle = "rgba(0,0,0,0.42)";
  ctx.fillRect(0, bottomY - titleSize * 2.1, w, h - (bottomY - titleSize * 2.1));

  // Beat title
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${titleSize}px -apple-system, "SF Pro Display", Inter, sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText(meta.title, padX, bottomY - pillH - Math.round(w * 0.024), w - padX * 2);

  // Author + collaborator pills with exact official Instagram glyph, no "COLAB"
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

  // Optional BPM / Key badge top-right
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

export function renderEditorFrame(
  ctx: CanvasRenderingContext2D,
  project: EditorProject,
  sources: LoadedVisualSources,
  timeSec: number
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  // Base black background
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
    const rel = timeSec - visualClip.start;
    const opacity = computeClipOpacity(visualClip, rel);
    const filter = effectToFilter(visualClip.effect);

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

      // Blurred background when fitMode === "fit" and bgMode === "blur"
      if (visualClip.fitMode === "fit" && visualClip.bgMode === "blur") {
        ctx.save();
        ctx.filter = "blur(28px) brightness(0.45)";
        drawSourceFit(ctx, drawEl, srcW, srcH, w, h, "fill");
        ctx.restore();
      }

      if (filter !== "none") {
        ctx.filter = filter;
      }
      drawSourceFit(ctx, drawEl, srcW, srcH, w, h, visualClip.fitMode);
      ctx.restore();
    }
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
