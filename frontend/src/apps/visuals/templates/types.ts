import { INSTAGRAM_GLYPH_DATA_URI } from "../../../lib/instagramGlyph";
import type { CoverPalette } from "../palette";

export const CANVAS_W = 1080;
export const CANVAS_H = 1920;

/** Zonas seguras de Instagram Stories sobre lienzo 1080x1920. */
export const IG_SAFE_TOP = 250;
export const IG_SAFE_BOTTOM = 1580;

export type TemplateId =
  | "vvault-01"
  | "vvault-02"
  | "vvault-04"
  | "vvault-08"
  | "vvault-09"
  | "vvault-10"
  | "untitled-01"
  | "untitled-02"
  | "untitled-04"
  | "untitled-light"
  | "untitled-dark"
  | "untitled-accent";

export type TemplateGroup = "vvault" | "untitled" | "ribbon";

export type LayoutElementId =
  | "title"
  | "handle"
  | "cover"
  | "wave"
  | "timecode"
  | "pill"
  | "controls";

export interface ElementOffset {
  x: number;
  y: number;
}

export type LayoutMap = Partial<Record<LayoutElementId, ElementOffset>>;

export interface VisualRenderState {
  /** Tiempo transcurrido dentro del tramo recortado [0..clipDuration]. */
  elapsedSec: number;
  startOffset: number;
  clipDuration: number;
  audioDuration: number;
  /** true durante preview en vivo pausado; false durante reproducción o export. */
  isPreviewPaused: boolean;
  /** true durante renderizado del MP4 exportado. */
  isExport: boolean;
  title: string;
  artist: string;
  projectName: string;
  handle: string;
  instagramHandles: string[];
  showLooseHandle: boolean;
  showWatermark: boolean;
  showTimecode: boolean;
  showCoverInWave: boolean;
  activeFont: string;
  monoFont: string;
  bpm: number | null;
  musicalKey: string | null;
  coverImg: HTMLImageElement | null;
  palette: CoverPalette;
  customAccent: string;
  customBg: string;
  intensity: number;
  strokeScale: number;
  clipWavePeaks: number[];
  bins: Uint8Array;
  spectrumBands?: Float32Array;
  timeDomain: Float32Array;
  stereoLeft?: Float32Array;
  stereoRight?: Float32Array;
  layoutOff: (el: LayoutElementId) => ElementOffset;
}

export interface VisualTemplateDef {
  id: TemplateId;
  group: TemplateGroup;
  label: string;
  shortLabel?: string;
  isLight: boolean;
  needsFft: boolean;
  needsStereo: boolean;
  usesCoverAccent: boolean;
  supportsCollabPills: boolean;
  supportsCoverToggle?: boolean;
  anchors: Partial<Record<LayoutElementId, { x: number; y: number }>>;
  draw: (ctx: CanvasRenderingContext2D, state: VisualRenderState) => void;
}

export function formatTimecodeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Normaliza un handle de Instagram: quita @, URL y espacios; "" si no vale. */
export function normalizeInstagramHandle(raw: string | null | undefined): string {
  const h = (raw ?? "")
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(h) &&
    !h.startsWith(".") &&
    !h.endsWith(".") &&
    !h.includes("..")
    ? h
    : "";
}

// Logo oficial embebido (data URI): precargado una vez, sin red en el export.
let instagramGlyphImg: HTMLImageElement | null = null;
export function getInstagramGlyphImg(): HTMLImageElement {
  if (!instagramGlyphImg) {
    instagramGlyphImg = new Image();
    instagramGlyphImg.src = INSTAGRAM_GLYPH_DATA_URI;
  }
  return instagramGlyphImg;
}

/**
 * Autor + colaboradores como pastillas tipo tag (logo oficial de Instagram
 * + @usuario, sin texto extra), pintadas en el canvas: salen igual en
 * preview y en el MP4 exportado.
 */
export function drawInstagramPills(
  ctx: CanvasRenderingContext2D,
  handles: string[],
  fontFamily: string,
  light = false,
  centerY = 1525,
  align: "center" | "left" = "center",
  leftX = 72
) {
  const list = handles.filter(Boolean).slice(0, 5);
  if (list.length === 0) return;
  ctx.save();
  ctx.font = `600 34px ${fontFamily}`;
  const pillH = 66;
  const gap = 16;
  const maxRowW = align === "left" ? CANVAS_W - leftX - 72 : CANVAS_W - 96;
  const widths = list.map((h) => 24 + 36 + 12 + ctx.measureText(`@${h}`).width + 26);
  const rows: number[][] = [];
  let row: number[] = [];
  let rowW = 0;
  widths.forEach((w, i) => {
    const add = row.length ? gap + w : w;
    if (row.length && rowW + add > maxRowW) {
      rows.push(row);
      row = [i];
      rowW = w;
    } else {
      row.push(i);
      rowW += add;
    }
  });
  if (row.length) rows.push(row);
  const totalH = rows.length * pillH + (rows.length - 1) * 14;
  let y = align === "left" ? centerY - pillH / 2 : centerY - totalH / 2;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const r of rows) {
    const rowTotal = r.reduce((a, i) => a + widths[i], 0) + gap * (r.length - 1);
    let x = align === "left" ? leftX : (CANVAS_W - rowTotal) / 2;
    for (const i of r) {
      const h = list[i];
      const w = widths[i];
      ctx.fillStyle = light ? "rgba(255,255,255,0.88)" : "#262626";
      ctx.strokeStyle = light ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.14)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, pillH, pillH / 2);
      ctx.fill();
      ctx.stroke();
      const ix = x + 24;
      const iy = y + pillH / 2 - 18;
      const glyph = getInstagramGlyphImg();
      if (glyph.complete && glyph.naturalWidth > 0) {
        ctx.drawImage(glyph, ix, iy, 36, 36);
      }
      ctx.font = `600 34px ${fontFamily}`;
      ctx.fillStyle = light ? "#111" : "#ffffff";
      ctx.fillText(`@${h}`, ix + 36 + 12, y + pillH / 2 + 1);
      x += w + gap;
    }
    y += pillH + 14;
  }
  ctx.restore();
}

/**
 * Toggle «Marca 808monchi» apagado: si el texto (artista por defecto o
 * handle) es la identidad propia, se sustituye por el primer colaborador
 * que quede o por nada. Un artista personalizado distinto se respeta.
 * Sin esto, vvault-01/08 y untitled-01 seguían pintando @808monchi como
 * «artista» aunque la marca estuviera apagada.
 */
export function stripOwnBrandText(
  raw: string,
  showWatermark: boolean,
  ownHandles: string[],
  fallbackHandle: string
): string {
  if (showWatermark) return raw;
  const norm = normalizeInstagramHandle(raw).toLowerCase();
  if (!norm) return raw;
  const own = new Set(
    [...ownHandles, "808monchi"].map((h) => normalizeInstagramHandle(h).toLowerCase())
  );
  if (!own.has(norm)) return raw;
  return fallbackHandle ? `@${fallbackHandle}` : "";
}

/** Firma propia diminuta para plantillas minimalistas donde no caben pastillas. */
export function drawCompactBrandMark(
  ctx: CanvasRenderingContext2D,
  label: string,
  fontFamily: string,
  color: string,
  x = CANVAS_W - 64,
  y = 1536
) {
  // Sin label no se pinta nada: nunca resucitar «808monchi» por defecto,
  // o el toggle de marca apagado volvería a mostrarlo.
  const clean = (label || "").replace(/^@/, "").trim();
  if (!clean) return;
  ctx.save();
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.font = `600 24px ${fontFamily}`;
  ctx.fillText(clean, x, y);
  ctx.restore();
}
