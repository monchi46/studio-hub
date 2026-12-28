import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Disc3,
  Download,
  Image as ImageIcon,
  Loader2,
  Move,
  Music,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  CatMascot,
  EngineBadge,
  Input,
  OledDisplay,
  SurfaceCard,
} from "../../core/ui";
import {
  fetchBeatProjectDetail,
  fetchBeatProjects,
  fetchCurrentUser,
  getBeatVersionDownloadUrl,
} from "../../lib/api";
import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";
import type { BeatProject, BeatTrack } from "../../lib/types";
import { exportAlwaysMp4 } from "./mp4Exporter";
import {
  MASCOT_ANIMATIONS,
  drawMascotFrame,
  isMascotVariant,
  loadMascotSprite,
} from "./mascotSprites";
import type { MascotVariant } from "../../core/ui/CatMascot";

interface BeatPresetPayload {
  trackId: string;
  projectId: string;
  title: string;
  audioUrl: string;
  filename: string;
  coverUrl?: string | null;
  collaboratorsInstagram?: string[];
  styleTags?: string[];
  bpm?: number | null;
  musicalKey?: string | null;
}

type TemplateId =
  | "gatito"
  | "untitled-light"
  | "untitled-dark"
  | "punto"
  | "linea"
  | "tipografia"
  | "pasos"
  | "aura-side"
  | "minimal"
  | "untitled-player"
  | "preview-movil";
type FontPresetId = "untitled" | "jetbrains" | "inter" | "space" | "plex" | "serif" | "system";
type ClipDuration = number;
type ExportFps = 30 | 60;

const MIN_CLIP_SEC = 3;
const MAX_CLIP_SEC = 180;

const CANVAS_W = 1080;
const CANVAS_H = 1920;
const RIBBON_POINTS = 64;
const RIBBON_X = new Float32Array(RIBBON_POINTS);
const RIBBON_Y = new Float32Array(RIBBON_POINTS);
const WAVE_PEAK_COUNT = 240;
const AURA_SIDE_BARS = 18;
const MONO_VISUAL_FONT = "'IBM Plex Mono', 'JetBrains Mono', ui-monospace, monospace";

const FONT_PRESETS: { id: FontPresetId; label: string; family: string }[] = [
  // UntitledSans es la fuente principal del hub (kit untitled, ya vendada
  // en frontend/src/untitled-ui-kit/): primera y recomendada.
  { id: "untitled", label: "UntitledSans ★ Hub", family: "'UntitledSans', -apple-system, sans-serif" },
  { id: "jetbrains", label: "Mono (Onda)", family: "'JetBrains Mono', monospace" },
  { id: "inter", label: "Inter", family: "'Inter', -apple-system, sans-serif" },
  { id: "space", label: "Space Grotesk", family: "'Space Grotesk', sans-serif" },
  { id: "plex", label: "IBM Plex", family: "'IBM Plex Mono', monospace" },
  { id: "serif", label: "Editorial Serif", family: "'Instrument Serif', Georgia, serif" },
  { id: "system", label: "Sans del sistema", family: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
];

/** Elementos del lienzo 9:16 que el usuario puede mover. */
type LayoutElementId = "title" | "handle" | "cover" | "wave" | "timecode" | "pill" | "controls";
interface ElementOffset {
  x: number;
  y: number;
}
type LayoutMap = Partial<Record<LayoutElementId, ElementOffset>>;

const LAYOUT_STORAGE_KEY = "monchihub-visuals-layout-v1";

const LAYOUT_ELEMENTS: { id: LayoutElementId; label: string }[] = [
  { id: "title", label: "Título" },
  { id: "handle", label: "@handle" },
  { id: "cover", label: "Portada / gatito" },
  { id: "wave", label: "Onda / barras" },
  { id: "timecode", label: "Minutero" },
  { id: "pill", label: "Píldora" },
  { id: "controls", label: "Controles" },
];

/** Posición base (en px del lienzo 1080×1920) de cada elemento movible, por plantilla. */
const LAYOUT_ANCHORS: Record<
  TemplateId,
  Partial<Record<LayoutElementId, { x: number; y: number }>>
> = {
  gatito: {
    title: { x: 540, y: 330 },
    cover: { x: 540, y: 940 },
    wave: { x: 540, y: 1510 },
    timecode: { x: 540, y: 1610 },
    handle: { x: 540, y: 1730 },
  },
  "untitled-light": {
    handle: { x: 992, y: 138 },
    cover: { x: 540, y: 330 },
    title: { x: 540, y: 510 },
    timecode: { x: 540, y: 574 },
    wave: { x: 540, y: 685 },
  },
  "untitled-dark": {
    handle: { x: 992, y: 138 },
    cover: { x: 540, y: 330 },
    title: { x: 540, y: 510 },
    timecode: { x: 540, y: 574 },
    wave: { x: 540, y: 685 },
  },
  minimal: {
    cover: { x: 540, y: 700 },
    title: { x: 540, y: 1410 },
    handle: { x: 540, y: 1470 },
    wave: { x: 540, y: 1230 },
    timecode: { x: 540, y: 1530 },
  },
  "aura-side": {
    handle: { x: 1012, y: 114 },
    cover: { x: 540, y: 912 },
    wave: { x: 540, y: 912 },
    title: { x: 540, y: 1290 },
    timecode: { x: 306, y: 1220 },
  },
  "untitled-player": {
    cover: { x: 540, y: 600 },
    title: { x: 220, y: 1025 },
    handle: { x: 220, y: 1071 },
    wave: { x: 540, y: 1175 },
    timecode: { x: 220, y: 1277 },
    controls: { x: 540, y: 1407 },
  },
  "preview-movil": {
    title: { x: 540, y: 180 },
    handle: { x: 540, y: 232 },
    wave: { x: 540, y: 960 },
    timecode: { x: 540, y: 1180 },
    pill: { x: 540, y: 1732 },
  },
  punto: {
    wave: { x: 540, y: 940 },
    title: { x: 72, y: 1520 },
    handle: { x: 72, y: 1640 },
    timecode: { x: 1008, y: 148 },
  },
  linea: {
    title: { x: 72, y: 190 },
    handle: { x: 72, y: 292 },
    wave: { x: 540, y: 960 },
    timecode: { x: 72, y: 1210 },
  },
  tipografia: {
    title: { x: 56, y: 440 },
    handle: { x: 64, y: 800 },
    wave: { x: 540, y: 1440 },
    timecode: { x: 64, y: 1620 },
  },
  pasos: {
    controls: { x: 540, y: 680 },
    wave: { x: 540, y: 1060 },
    title: { x: 72, y: 1520 },
    handle: { x: 72, y: 1640 },
  },
};

const ACCENT_PRESETS = [
  { id: "auto", label: "Auto", hex: "" },
  { id: "amber", label: "Amarillo", hex: "#f5c518" },
  { id: "sky", label: "Azul", hex: "#38BDF8" },
  { id: "rose", label: "Rosa", hex: "#F43F5E" },
  { id: "emerald", label: "Verde", hex: "#10B981" },
  { id: "silver", label: "Plata", hex: "#E4E4E7" },
];

const BG_PRESETS = [
  { id: "auto", label: "Auto", hex: "" },
  { id: "light", label: "Galería", hex: "#F5F5F7" },
  { id: "obsidian", label: "Obsidian", hex: "#121215" },
  { id: "void", label: "Negro", hex: "#1a1a1a" },
  { id: "navy", label: "Noche", hex: "#0B1120" },
];

function formatTimecodeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function hexToRgbString(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "245, 158, 11";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

/** Extrae el color principal dominante de una portada usando histograma cuantizado ponderado. */
function extractDominantRgb(img: HTMLImageElement): string {
  try {
    const c = document.createElement("canvas");
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext("2d");
    if (!ctx) return "245, 158, 11";
    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;

    const buckets = new Map<
      number,
      { count: number; weight: number; rSum: number; gSum: number; bSum: number }
    >();

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 128) continue;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;

      // Penalizar negros puros, blancos puros y grises apagados salvo que dominen toda la portada
      const isNeutral = max < 24 || min > 235 || sat < 0.12;
      const pixelWeight = isNeutral ? 0.08 : 1 + sat * 2.5;

      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const entry = buckets.get(key);
      if (entry) {
        entry.count += 1;
        entry.weight += pixelWeight;
        entry.rSum += r;
        entry.gSum += g;
        entry.bSum += b;
      } else {
        buckets.set(key, { count: 1, weight: pixelWeight, rSum: r, gSum: g, bSum: b });
      }
    }

    let best: { count: number; weight: number; rSum: number; gSum: number; bSum: number } | null =
      null;
    for (const bucket of buckets.values()) {
      if (!best || bucket.weight > best.weight) {
        best = bucket;
      }
    }

    if (best && best.count > 0) {
      let r = Math.round(best.rSum / best.count);
      let g = Math.round(best.gSum / best.count);
      let b = Math.round(best.bSum / best.count);

      // Si el color principal es muy oscuro, subir proporcionalmente su brillo manteniendo el tono
      const maxCh = Math.max(r, g, b);
      if (maxCh > 0 && maxCh < 95) {
        const scale = 95 / maxCh;
        r = Math.min(255, Math.round(r * scale));
        g = Math.min(255, Math.round(g * scale));
        b = Math.min(255, Math.round(b * scale));
      }
      return `${r}, ${g}, ${b}`;
    }
  } catch {
    // Fallback seguro
  }
  return "245, 158, 11";
}

let sharedVisualsDecodeCtx: AudioContext | null = null;
function getVisualsDecodeCtx(): AudioContext {
  if (!sharedVisualsDecodeCtx || sharedVisualsDecodeCtx.state === "closed") {
    sharedVisualsDecodeCtx = new AudioContext();
  }
  return sharedVisualsDecodeCtx;
}

/** Calcula picos+RMS normalizados [0.06..1.0] de toda la canción para la onda exacta del beat. */
async function computeFullWaveformPeaks(file: File, numPeaks = WAVE_PEAK_COUNT): Promise<number[]> {
  const ctx = getVisualsDecodeCtx();
  const buf = await file.arrayBuffer();
  const audioBuf = await ctx.decodeAudioData(buf);
  const ch0 = audioBuf.getChannelData(0);
  const step = Math.max(1, Math.floor(ch0.length / numPeaks));
  const values: number[] = [];
  let maxVal = 0.001;

  for (let i = 0; i < numPeaks; i++) {
    const start = i * step;
    const end = Math.min(ch0.length, start + step);
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    const stride = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += stride) {
      const s = ch0[j];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const combined = peak * 0.65 + rms * 0.35;
    if (combined > maxVal) maxVal = combined;
    values.push(combined);
  }

  return values.map((v) => Math.max(0.06, Math.min(1, v / maxVal)));
}

/** Devuelve la onda exacta correspondiente al fragmento [startOffset, startOffset + clipDuration]. */
function sampleClipWave(
  waveformPeaks: number[],
  startOffset: number,
  clipDuration: number,
  audioDuration: number,
  barCount: number
): number[] {
  const out = new Array<number>(barCount);
  if (waveformPeaks.length === 0) {
    for (let i = 0; i < barCount; i++) out[i] = 0.12;
    return out;
  }
  const totalDur = audioDuration > 0 ? audioDuration : Math.max(1, clipDuration);
  const clipStartRatio = Math.max(0, Math.min(0.99, startOffset / totalDur));
  const clipEndRatio = Math.max(
    clipStartRatio + 0.01,
    Math.min(1, (startOffset + clipDuration) / totalDur)
  );
  const lastIdx = waveformPeaks.length - 1;
  for (let i = 0; i < barCount; i++) {
    const t = barCount > 1 ? i / (barCount - 1) : 0;
    const ratio = clipStartRatio + t * (clipEndRatio - clipStartRatio);
    const exactIdx = ratio * lastIdx;
    const i0 = Math.floor(exactIdx);
    const i1 = Math.min(lastIdx, i0 + 1);
    const frac = exactIdx - i0;
    out[i] = waveformPeaks[i0] * (1 - frac) + waveformPeaks[i1] * frac;
  }
  return out;
}

/** Amplitud real [0..1] en el instante actual, leyendo time-domain real si existe y si no el pico exacto de la onda. */
function sampleRealAmplitude(
  clipWave: number[],
  progress: number,
  customTimeDomain?: Float32Array,
  analyser?: AnalyserNode | null,
  liveTdBuf?: Float32Array<ArrayBuffer>
): number {
  let waveAmp = 0.12;
  if (clipWave.length > 0) {
    const idx = Math.min(clipWave.length - 1, Math.max(0, Math.round(progress * (clipWave.length - 1))));
    waveAmp = clipWave[idx];
  }

  let td: Float32Array | null = null;
  if (customTimeDomain && customTimeDomain.length > 0) {
    td = customTimeDomain;
  } else if (analyser && liveTdBuf) {
    analyser.getFloatTimeDomainData(liveTdBuf);
    td = liveTdBuf;
  }

  if (td && td.length > 0) {
    let sumSq = 0;
    for (let i = 0; i < td.length; i++) {
      sumSq += td[i] * td[i];
    }
    const rms = Math.sqrt(sumSq / td.length);
    if (rms > 0.002) {
      const liveNorm = Math.min(1, rms * 3.2);
      return Math.min(1, liveNorm * 0.72 + waveAmp * 0.28);
    }
  }
  return waveAmp;
}

/** Divide el título del beat en dos líneas equilibradas para la plantilla Tipografía. */
function splitTitleTwoLines(raw: string): [string, string] {
  const clean = (raw || "UNTITLED BEAT").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    if (clean.length <= 8) return [clean.toUpperCase(), ""];
    const mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid).toUpperCase(), clean.slice(mid).toUpperCase()];
  }
  let bestSplit = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const diff = Math.abs(a.length - b.length);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  return [
    words.slice(0, bestSplit).join(" ").toUpperCase(),
    words.slice(bestSplit).join(" ").toUpperCase(),
  ];
}

function drawVerticalRibbonWave(
  ctx: CanvasRenderingContext2D,
  samples: Float32Array,
  timeSec: number,
  strokeColor: string,
  haloColor: string | undefined,
  intensity: number,
  strokeScale: number,
  topY = 670,
  height = 700
) {
  const centerX = CANVAS_W / 2;
  const step = Math.max(1, Math.floor(samples.length / RIBBON_POINTS));

  for (let i = 0; i < RIBBON_POINTS; i++) {
    const progress = i / (RIBBON_POINTS - 1);
    const y = topY + progress * height;
    const envelope = (0.28 + Math.pow(progress, 1.15) * 0.92) * intensity;
    const edgeFade =
      Math.sin(Math.min(1, progress * 8) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (1 - progress) * 10) * (Math.PI / 2));

    const sampleIdx = Math.min(samples.length - 1, i * step);
    const rawSample = samples[sampleIdx] || 0;
    const carrier = Math.sin(progress * Math.PI * 16 - timeSec * 7.5) * 0.12;
    RIBBON_X[i] = centerX + (rawSample * 240 + carrier * 95) * envelope * edgeFade;
    RIBBON_Y[i] = y;
  }

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(RIBBON_X[0], RIBBON_Y[0]);
    for (let i = 1; i < RIBBON_POINTS - 1; i++) {
      const xc = (RIBBON_X[i] + RIBBON_X[i + 1]) / 2;
      const yc = (RIBBON_Y[i] + RIBBON_Y[i + 1]) / 2;
      ctx.quadraticCurveTo(RIBBON_X[i], RIBBON_Y[i], xc, yc);
    }
    ctx.lineTo(RIBBON_X[RIBBON_POINTS - 1], RIBBON_Y[RIBBON_POINTS - 1]);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (haloColor) {
    ctx.lineWidth = Math.round(34 * strokeScale);
    ctx.strokeStyle = haloColor;
    tracePath();
    ctx.stroke();
  }

  ctx.lineWidth = Math.round(18 * strokeScale);
  ctx.strokeStyle = strokeColor;
  tracePath();
  ctx.stroke();
  ctx.restore();
}


/** Normaliza un handle de Instagram: quita @, URL y espacios; "" si no vale. */
function normalizeInstagramHandle(raw: string | null | undefined): string {
  const h = (raw ?? "")
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/$/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(h) && !h.startsWith(".") && !h.endsWith(".") && !h.includes("..")
    ? h
    : "";
}

// Logo oficial embebido (data URI): precargado una vez, sin red en el export.
let instagramGlyphImg: HTMLImageElement | null = null;
function getInstagramGlyphImg(): HTMLImageElement {
  if (!instagramGlyphImg) {
    instagramGlyphImg = new Image();
    instagramGlyphImg.src = INSTAGRAM_GLYPH_DATA_URI;
  }
  return instagramGlyphImg;
}

/** Autor + colaboradores como pastillas tipo tag (logo oficial de Instagram
    + @usuario, sin texto extra), pintadas en el canvas: salen igual en
    preview y en el MP4 exportado. */
function drawInstagramPills(
  ctx: CanvasRenderingContext2D,
  handles: string[],
  fontFamily: string,
  light = false,
  centerY = CANVAS_H - 204,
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
      // Logo oficial de Instagram exacto (asset embebido, sin trazos extra encima)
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

export default function VisualsApp() {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [decodingPeaks, setDecodingPeaks] = useState(false);
  const [startOffset, setStartOffset] = useState(0);
  const [clipDuration, setClipDuration] = useState<ClipDuration>(30);
  const [exportFps, setExportFps] = useState<ExportFps>(30);

  const [title, setTitle] = useState("MIDNIGHT SESSION");
  const [handle, setHandle] = useState("@monchihub");
  const [template, setTemplate] = useState<TemplateId>("gatito");
  const [mascotAnim, setMascotAnim] = useState<MascotVariant>(() => {
    try {
      const saved = window.localStorage.getItem("monchihub-visuals-mascot-anim");
      return isMascotVariant(saved) ? saved : "cascos";
    } catch {
      return "cascos";
    }
  });
  const [showGatitoWave, setShowGatitoWave] = useState<boolean>(true);
  // Rotación automática: pasar por todas las animaciones del gato a lo
  // largo del visual (cada 3 s), en preview y en export. Apagado = fija.
  const [mascotRotate, setMascotRotate] = useState<boolean>(() => {
    try { return window.localStorage.getItem("monchihub-visuals-mascot-rotate") === "1"; }
    catch { return false; }
  });
  const [desktopSettingsOpen, setDesktopSettingsOpen] = useState(false);
  const [coverImg, setCoverImg] = useState<HTMLImageElement | null>(null);
  const [coverGlowRgb, setCoverGlowRgb] = useState<string>("245, 158, 11");

  // Opciones de personalización
  const [customAccent, setCustomAccent] = useState<string>("");
  const [customBg, setCustomBg] = useState<string>("");
  const [intensity, setIntensity] = useState<number>(1.0);
  const [strokeScale, setStrokeScale] = useState<number>(1.0);
  const [showTimecode, setShowTimecode] = useState<boolean>(true);
  const [showCoverInWave, setShowCoverInWave] = useState<boolean>(false);
  const [showWatermark, setShowWatermark] = useState<boolean>(true);
  const [fontPreset, setFontPreset] = useState<FontPresetId>("untitled");

  const activeFont =
    FONT_PRESETS.find((f) => f.id === fontPreset)?.family || "'JetBrains Mono', monospace";

  const location = useLocation();
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  // Móvil: un solo panel visible cada vez (1 Beat · 2 Estilo · 3 Ajustes).
  // La preview y la barra de exportar quedan siempre a la vista.
  const [mobileTab, setMobileTab] = useState<"beat" | "estilo" | "ajustes">("beat");
  const [previewElapsed, setPreviewElapsed] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [presetCollaborators, setPresetCollaborators] = useState<string[]>([]);
  const [presetBpm, setPresetBpm] = useState<number | null>(null);
  const [presetKey, setPresetKey] = useState<string | null>(null);
  // Instagram del autor (dueño del beat): sale en el visual además de los
  // colaboradores. Fuente real: instagram_handle del perfil (core.users).
  const [authorInstagram, setAuthorInstagram] = useState<string>("");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [projectTracks, setProjectTracks] = useState<BeatTrack[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string>("");
  const [loadingBeatSource, setLoadingBeatSource] = useState(false);
  const [beatSourceError, setBeatSourceError] = useState<string | null>(null);

  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState("");
  const [exportNote, setExportNote] = useState<{ tone: "success" | "error"; text: string } | null>(
    null
  );

  // Posiciones personalizadas de los elementos del lienzo 9:16.
  // Se guardan por plantilla y por beat/proyecto en localStorage.
  const [layoutByKey, setLayoutByKey] = useState<Record<string, LayoutMap>>(() => {
    try {
      return JSON.parse(
        window.localStorage.getItem(LAYOUT_STORAGE_KEY) || "{}"
      ) as Record<string, LayoutMap>;
    } catch {
      return {};
    }
  });
  const layoutKey = `${template}::${selectedTrackId || selectedProjectId || "libre"}`;
  const layout: LayoutMap = layoutByKey[layoutKey] || {};
  const layoutOff = (el: LayoutElementId): ElementOffset => layout[el] || { x: 0, y: 0 };
  const [moveMode, setMoveMode] = useState(false);
  const [selectedLayoutEl, setSelectedLayoutEl] = useState<LayoutElementId>("title");

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutByKey));
    } catch {
      /* almacenamiento no disponible: las posiciones solo viven en la sesión */
    }
  }, [layoutByKey]);

  // Precarga de UntitledSans (fuente principal del hub) para que el canvas la use.
  useEffect(() => {
    if (typeof document !== "undefined" && document.fonts) {
      void document.fonts.load("700 46px UntitledSans");
      void document.fonts.load("500 32px UntitledSans");
      void document.fonts.load("400 32px UntitledSans");
    }
  }, []);

  const updateLayoutEl = useCallback(
    (el: LayoutElementId, patch: Partial<ElementOffset>) => {
      setLayoutByKey((prev) => {
        const current = prev[layoutKey]?.[el] || { x: 0, y: 0 };
        const next: ElementOffset = {
          x: Math.max(-500, Math.min(500, patch.x ?? current.x)),
          y: Math.max(-800, Math.min(800, patch.y ?? current.y)),
        };
        return { ...prev, [layoutKey]: { ...(prev[layoutKey] || {}), [el]: next } };
      });
    },
    [layoutKey]
  );

  const nudgeLayoutEl = useCallback(
    (el: LayoutElementId, dx: number, dy: number) => {
      const current = layout[el] || { x: 0, y: 0 };
      updateLayoutEl(el, { x: current.x + dx, y: current.y + dy });
    },
    [layout, updateLayoutEl]
  );

  const resetLayout = useCallback(() => {
    setLayoutByKey((prev) => {
      const next = { ...prev };
      delete next[layoutKey];
      return next;
    });
  }, [layoutKey]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgCacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCacheKeyRef = useRef<string>("");
  const liveBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(128));
  const liveTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));
  const idleTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));
  const smoothBassRef = useRef<number>(0);
  const smoothSideBarsRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(AURA_SIDE_BARS));
  const draggingWaveRef = useRef(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const drawFrameRef = useRef<(timeSec: number, customBins?: Uint8Array, customTimeDomain?: Float32Array) => void>(() => {});
  const startOffsetRef = useRef(startOffset);
  const clipDurationRef = useRef(clipDuration);
  const audioUrlRef = useRef<string | null>(audioUrl);
  const loadedPresetTrackRef = useRef<string | null>(null);
  startOffsetRef.current = startOffset;
  clipDurationRef.current = clipDuration;
  audioUrlRef.current = audioUrl;

  const handleAudioSelect = useCallback((file: File | undefined, customTitle?: string) => {
    if (!file) return;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(file);
    setAudioFile(file);
    setAudioUrl(url);
    setTitle(customTitle || file.name.replace(/\.[^.]+$/, ""));
    setStartOffset(0);
    setWaveformPeaks([]);
    setDecodingPeaks(true);
    void computeFullWaveformPeaks(file)
      .then((peaks) => setWaveformPeaks(peaks))
      .catch(() => setWaveformPeaks([]))
      .finally(() => setDecodingPeaks(false));
  }, []);

  function handleCoverSelect(file: File | undefined) {
    if (!file) return;
    const imgUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(imgUrl);
      setCoverGlowRgb(extractDominantRgb(img));
      setCoverImg(img);
    };
    img.onerror = () => URL.revokeObjectURL(imgUrl);
    img.src = imgUrl;
  }

  const loadRemoteCover = useCallback(async (coverUrl: string) => {
    try {
      const res = await fetch(coverUrl);
      if (!res.ok) throw new Error("cover fetch failed");
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        setCoverGlowRgb(extractDominantRgb(img));
        setCoverImg(img);
      };
      img.onerror = () => URL.revokeObjectURL(objUrl);
      img.src = objUrl;
    } catch {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        setCoverGlowRgb(extractDominantRgb(img));
        setCoverImg(img);
      };
      img.src = coverUrl;
    }
  }, []);

  const loadBeatPreset = useCallback(
    async (preset: BeatPresetPayload) => {
      setBeatSourceError(null);
      setLoadingBeatSource(true);
      setSelectedProjectId(preset.projectId);
      setSelectedTrackId(preset.trackId);
      setPresetCollaborators(preset.collaboratorsInstagram ?? []);
      setPresetBpm(preset.bpm ?? null);
      setPresetKey(preset.musicalKey ?? null);
      try {
        const res = await fetch(preset.audioUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const file = new File([blob], preset.filename || `${preset.title}.mp3`, {
          type: blob.type || "audio/mpeg",
        });
        handleAudioSelect(file, preset.title);
        if (preset.coverUrl) {
          void loadRemoteCover(preset.coverUrl);
        }
      } catch (err) {
        setBeatSourceError(
          `No se pudo cargar "${preset.title}" desde Beats: ${err instanceof Error ? err.message : "error de red"}`
        );
      } finally {
        setLoadingBeatSource(false);
      }
    },
    [handleAudioSelect, loadRemoteCover]
  );

  // Autor: instagram_handle de su perfil. Si la firma sigue en el valor por
  // defecto, se pone su @ para que el texto suelto no duplique la pastilla.
  useEffect(() => {
    let active = true;
    // Precargar el logo oficial para que la primera preview ya lo pinte.
    const glyph = getInstagramGlyphImg();
    if (!glyph.complete) glyph.onload = () => drawFrameRef.current(0);
    void fetchCurrentUser()
      .then((user) => {
        if (!active) return;
        const author = normalizeInstagramHandle(user.instagram_handle);
        if (!author) return;
        setAuthorInstagram(author);
        setHandle((prev) => (prev.trim() === "@monchihub" ? `@${author}` : prev));
      })
      .catch(() => {
        // Sin sesión/perfil: no se inventa autor; queda la firma de Visuales.
      });
    return () => {
      active = false;
    };
  }, []);

  // Cargar proyectos de Beats para el selector integrado
  useEffect(() => {
    let active = true;
    void fetchBeatProjects()
      .then((res) => {
        if (!active) return;
        setBeatProjects(res.items);
        if (res.items.length > 0) {
          setSelectedProjectId((prev) => prev || res.items[0].id);
        }
      })
      .catch(() => {
        // Silencioso si no hay sesión o no hay proyectos
      });
    return () => {
      active = false;
    };
  }, []);

  // Cargar pistas del proyecto seleccionado
  useEffect(() => {
    if (!selectedProjectId) {
      setProjectTracks([]);
      return;
    }
    let active = true;
    void fetchBeatProjectDetail(selectedProjectId)
      .then((detail) => {
        if (!active) return;
        const readyTracks = detail.tracks.filter(
          (t) =>
            t.active_version &&
            (!t.active_version.status || t.active_version.status === "ready") &&
            (t.active_version.stream_url || t.active_version.drive_file_id)
        );
        setProjectTracks(readyTracks);
      })
      .catch(() => {
        if (active) setProjectTracks([]);
      });
    return () => {
      active = false;
    };
  }, [selectedProjectId]);

  // Si venimos desde Beats ("Crear visual 9:16"), cargar el beat automáticamente
  useEffect(() => {
    const state = location.state as { beatPreset?: BeatPresetPayload } | null;
    const preset = state?.beatPreset;
    if (!preset || loadedPresetTrackRef.current === preset.trackId) return;
    loadedPresetTrackRef.current = preset.trackId;
    void loadBeatPreset(preset);
  }, [loadBeatPreset, location.state]);

  const ensureAudioGraph = useCallback(() => {
    const audioEl = audioElRef.current;
    if (!audioEl) return null;

    if (!audioCtxRef.current) {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const source = ctx.createMediaElementSource(audioEl);
      const dest = ctx.createMediaStreamDestination();

      source.connect(analyser);
      analyser.connect(ctx.destination);
      source.connect(dest);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceNodeRef.current = source;
      streamDestRef.current = dest;
    }
    return {
      ctx: audioCtxRef.current,
      analyser: analyserRef.current!,
      dest: streamDestRef.current!,
    };
  }, []);

  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      if (ctx) {
        audioCtxRef.current = null;
        sourceNodeRef.current = null;
        analyserRef.current = null;
        streamDestRef.current = null;
        void ctx.close().catch(() => undefined);
      }
    };
  }, []);

  const selectedBeatTrack = projectTracks.find((t) => t.id === selectedTrackId);
  const beatBpm = selectedBeatTrack?.bpm ?? presetBpm ?? null;
  const beatKey = selectedBeatTrack?.musical_key ?? presetKey ?? null;

  // Pastillas Instagram del visual: autor primero, luego colaboradores,
  // sin repetir si el autor también está entre los colaboradores. Si el
  // perfil no tiene instagram_handle, se usa la firma/@handle que ya pinta
  // Visuales (si la cambió del valor por defecto); nunca se inventa otro.
  const signatureHandle = normalizeInstagramHandle(handle);
  const effectiveAuthorInstagram =
    authorInstagram ||
    (signatureHandle && signatureHandle.toLowerCase() !== "monchihub" ? signatureHandle : "");
  const collaboratorsInstagram = selectedBeatTrack
    ? selectedBeatTrack.collaborators_instagram ?? []
    : presetCollaborators;
  const instagramHandles = [
    ...new Map(
      [effectiveAuthorInstagram, ...collaboratorsInstagram]
        .map((h) => normalizeInstagramHandle(h))
        .filter(Boolean)
        .map((h) => [h.toLowerCase(), h] as const)
    ).values(),
  ].slice(0, 5);
  // El @ suelto (firma) se integra en las pastillas: si es el mismo que el
  // autor, no se pinta dos veces en ninguna plantilla.
  const showLooseHandle =
    showWatermark &&
    !(effectiveAuthorInstagram && signatureHandle.toLowerCase() === effectiveAuthorInstagram.toLowerCase());

  /** Pre-renderiza la capa estática de cada plantilla para evitar draw calls repetidos por frame. */
  const getStaticBackground = useCallback((): HTMLCanvasElement => {
    const cacheKey = `${template}|${title}|${handle}|${coverImg?.src || ""}|${customBg}|${customAccent}|${showCoverInWave}|${showLooseHandle}|${activeFont}|${JSON.stringify(layout)}`;
    if (bgCacheCanvasRef.current && bgCacheKeyRef.current === cacheKey) {
      return bgCacheCanvasRef.current;
    }

    const bg = bgCacheCanvasRef.current || document.createElement("canvas");
    bg.width = CANVAS_W;
    bg.height = CANVAS_H;
    const bctx = bg.getContext("2d")!;

    if (template === "gatito") {
      // Minimalista estilo página: negro/gris plano, título y @handle
      // mínimos. El gatito y la onda fina se pintan por frame en drawFrame.
      bctx.fillStyle = customBg || "#0a0a0b";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      bctx.textAlign = "center";
      bctx.fillStyle = "#f4f4f6";
      bctx.font = `600 52px ${activeFont}`;
      bctx.fillText(title.slice(0, 32), CANVAS_W / 2 + layoutOff("title").x, 330 + layoutOff("title").y);

      if (showLooseHandle) {
        bctx.fillStyle = "rgba(255, 255, 255, 0.45)";
        bctx.font = `500 30px ${activeFont}`;
        bctx.fillText(
          handle.slice(0, 32) || "@monchihub",
          CANVAS_W / 2 + layoutOff("handle").x,
          1730 + layoutOff("handle").y
        );
      }
    } else if (template === "untitled-light" || template === "untitled-dark") {
      const isLight = template === "untitled-light";
      const cardColor = customBg || (isLight ? "#F5F5F7" : "#121215");
      const outerColor = isLight ? "#141416" : "#050507";
      const isDarkCard = customBg
        ? parseInt(customBg.slice(1, 3), 16) * 0.299 +
            parseInt(customBg.slice(3, 5), 16) * 0.587 +
            parseInt(customBg.slice(5, 7), 16) * 0.114 <
          135
        : !isLight;

      bctx.fillStyle = outerColor;
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      const pad = 28;
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2, 54);
      bctx.fillStyle = cardColor;
      bctx.fill();
      bctx.restore();

      if (showLooseHandle) {
        const rawTag = (handle || "[monchihub]").trim();
        const tagLabel =
          rawTag.startsWith("[") && rawTag.endsWith("]")
            ? rawTag
            : `[${rawTag.replace(/^@/, "")}]`;
        bctx.textAlign = "right";
        bctx.fillStyle = isDarkCard ? "#F5F5F7" : "#1D1D1F";
        bctx.font = `700 46px ${activeFont}`;
        bctx.fillText(tagLabel, CANVAS_W - 88 + layoutOff("handle").x, 138 + layoutOff("handle").y);
      }

      if (showCoverInWave && coverImg) {
        const cs = 220;
        const cx = (CANVAS_W - cs) / 2 + layoutOff("cover").x;
        const cy = 220 + layoutOff("cover").y;
        bctx.save();
        bctx.beginPath();
        bctx.roundRect(cx, cy, cs, cs, 28);
        bctx.clip();
        bctx.drawImage(coverImg, cx, cy, cs, cs);
        bctx.restore();
      }

      bctx.textAlign = "center";
      bctx.fillStyle = isDarkCard ? "#8E8E93" : "#AEAEB2";
      bctx.font = `500 32px ${activeFont}`;
      bctx.fillText(
        title.slice(0, 32),
        CANVAS_W / 2 + layoutOff("title").x,
        (showCoverInWave && coverImg ? 520 : 510) + layoutOff("title").y
      );
    } else if (template === "minimal") {
      bctx.fillStyle = customBg || "#09090b";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      const coverSize = 560;
      const cx = (CANVAS_W - coverSize) / 2 + layoutOff("cover").x;
      const cy = 420 + layoutOff("cover").y;
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(cx, cy, coverSize, coverSize, 12);
      bctx.clip();
      if (coverImg) {
        bctx.drawImage(coverImg, cx, cy, coverSize, coverSize);
      } else {
        bctx.fillStyle = "#14171f";
        bctx.fillRect(cx, cy, coverSize, coverSize);
        bctx.strokeStyle = "rgba(255,255,255,0.1)";
        bctx.lineWidth = 4;
        bctx.strokeRect(cx, cy, coverSize, coverSize);
      }
      bctx.restore();

      bctx.textAlign = "center";
      bctx.fillStyle = "#f4f4f6";
      bctx.font = `700 54px ${activeFont}`;
      bctx.fillText(title.slice(0, 26), CANVAS_W / 2 + layoutOff("title").x, 1410 + layoutOff("title").y);

      if (showLooseHandle) {
        bctx.fillStyle = "#a0a6b2";
        bctx.font = `500 32px ${activeFont}`;
        bctx.fillText(handle, CANVAS_W / 2 + layoutOff("handle").x, 1470 + layoutOff("handle").y);
      }
    } else if (template === "aura-side") {
      bctx.fillStyle = customBg || "#0A0A0B";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Grano cinematográfico sutil cacheado en un patrón 128x128
      const grainCanvas = document.createElement("canvas");
      grainCanvas.width = 128;
      grainCanvas.height = 128;
      const gctx = grainCanvas.getContext("2d");
      if (gctx) {
        const imgData = gctx.createImageData(128, 128);
        const px = imgData.data;
        let seed = 1337;
        for (let i = 0; i < px.length; i += 4) {
          seed = (seed * 16807) % 2147483647;
          const v = (seed & 0xff) > 128 ? 255 : 0;
          px[i] = v;
          px[i + 1] = v;
          px[i + 2] = v;
          px[i + 3] = 7;
        }
        gctx.putImageData(imgData, 0, 0);
        const pattern = bctx.createPattern(grainCanvas, "repeat");
        if (pattern) {
          bctx.fillStyle = pattern;
          bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
        }
      }

      // Viñetado suave en los bordes
      const vig = bctx.createRadialGradient(
        CANVAS_W / 2,
        CANVAS_H / 2,
        CANVAS_W * 0.28,
        CANVAS_W / 2,
        CANVAS_H / 2,
        CANVAS_H * 0.68
      );
      vig.addColorStop(0, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, "rgba(0, 0, 0, 0.58)");
      bctx.fillStyle = vig;
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      if (showLooseHandle) {
        const rawTag = (handle || "[monchihub]").trim();
        const tagLabel =
          rawTag.startsWith("[") && rawTag.endsWith("]")
            ? rawTag
            : `[${rawTag.replace(/^@/, "")}]`;
        bctx.textAlign = "right";
        bctx.fillStyle = "rgba(255, 255, 255, 0.7)";
        bctx.font = `500 28px ${activeFont}`;
        bctx.fillText(tagLabel, CANVAS_W - 68 + layoutOff("handle").x, 114 + layoutOff("handle").y);
      }
    }

    bgCacheCanvasRef.current = bg;
    bgCacheKeyRef.current = cacheKey;
    return bg;
  }, [activeFont, coverImg, customAccent, customBg, handle, layout, showCoverInWave, showLooseHandle, template, title]);

  // Renderizado optimizado en Canvas 1080x1920

  const drawFrame = useCallback(
    (timeSec: number, customBins?: Uint8Array, customTimeDomain?: Float32Array) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const analyser = analyserRef.current;

      if (
        template === "punto" ||
        template === "linea" ||
        template === "tipografia" ||
        template === "pasos"
      ) {
        const bgHex = customBg || "#1a1a1a";
        const accentHex = customAccent || "#f5c518";
        const progress = Math.min(1, Math.max(0, timeSec / Math.max(1, clipDuration)));
        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        const cleanTitle = (title || "UNTITLED BEAT").trim();
        const fallbackHandleText = signatureHandle ? `@${signatureHandle}` : handle || "@monchihub";

        ctx.fillStyle = bgHex;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        if (template === "punto") {
          // 1. Punto: onda exacta en el centro (blanco/gris), punto amarillo que viaja y late con amplitud real
          const barCount = 84;
          const clipWave = sampleClipWave(
            waveformPeaks,
            startOffset,
            clipDuration,
            audioDuration,
            barCount
          );
          const realAmp = sampleRealAmplitude(
            clipWave,
            progress,
            customTimeDomain,
            analyser,
            liveTdRef.current
          );

          // BPM pequeño arriba a la derecha en monoespaciada gris
          if (beatBpm) {
            ctx.save();
            ctx.textAlign = "right";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 28px ${MONO_VISUAL_FONT}`;
            ctx.fillText(
              `${Math.round(beatBpm)} BPM`,
              1008 + layoutOff("timecode").x,
              148 + layoutOff("timecode").y
            );
            ctx.restore();
          }

          // Onda exacta centrada (reproducido blanco, resto gris oscuro)
          const marginX = 72;
          const totalW = CANVAS_W - marginX * 2;
          const barW = 6;
          const gap = (totalW - barCount * barW) / Math.max(1, barCount - 1);
          const startX = marginX + layoutOff("wave").x;
          const centerY = 940 + layoutOff("wave").y;
          const maxBarH = 270 * Math.max(0.6, intensity);

          for (let i = 0; i < barCount; i++) {
            const amp = clipWave[i];
            const barH = Math.max(12, amp * maxBarH);
            const bx = startX + i * (barW + gap);
            const played = i / Math.max(1, barCount - 1) <= progress;
            ctx.fillStyle = played ? "#ffffff" : "#343438";
            ctx.beginPath();
            ctx.roundRect(bx, centerY - barH / 2, barW, barH, 3);
            ctx.fill();
          }

          // Punto amarillo viajando sobre la onda y latiendo con la amplitud real
          const dotX = startX + progress * totalW;
          const dotR = 14 + realAmp * 22 * Math.max(0.6, intensity);
          ctx.save();
          ctx.fillStyle = accentHex;
          ctx.beginPath();
          ctx.arc(dotX, centerY, dotR, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          // Nombre del beat y pastillas @ abajo a la izquierda
          const tx = 72 + layoutOff("title").x;
          const ty = 1520 + layoutOff("title").y;
          ctx.save();
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          ctx.fillStyle = "#ffffff";
          ctx.font = `700 58px ${activeFont}`;
          ctx.fillText(cleanTitle.slice(0, 28), tx, ty);
          ctx.restore();

          const hy = 1612 + layoutOff("handle").y;
          const hx = 72 + layoutOff("handle").x;
          if (instagramHandles.length > 0) {
            drawInstagramPills(ctx, instagramHandles, activeFont, false, hy, "left", hx);
          } else if (showWatermark) {
            ctx.save();
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 30px ${MONO_VISUAL_FONT}`;
            ctx.fillText(fallbackHandleText, hx, hy);
            ctx.restore();
          }
          return;
        }

        if (template === "linea") {
          // 2. Línea: la línea es la onda entera de borde a borde (amarillo reproducido, gris resto)
          const points = 168;
          const clipWave = sampleClipWave(
            waveformPeaks,
            startOffset,
            clipDuration,
            audioDuration,
            points
          );

          // Nombre y @ arriba a la izquierda
          const tx = 72 + layoutOff("title").x;
          const ty = 196 + layoutOff("title").y;
          ctx.save();
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          ctx.fillStyle = "#ffffff";
          ctx.font = `700 58px ${activeFont}`;
          ctx.fillText(cleanTitle.slice(0, 28), tx, ty);
          ctx.restore();

          const hy = 286 + layoutOff("handle").y;
          const hx = 72 + layoutOff("handle").x;
          if (instagramHandles.length > 0) {
            drawInstagramPills(ctx, instagramHandles, activeFont, false, hy, "left", hx);
          } else if (showWatermark) {
            ctx.save();
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 30px ${MONO_VISUAL_FONT}`;
            ctx.fillText(fallbackHandleText, hx, hy);
            ctx.restore();
          }

          // Onda continua de borde a borde (x = 0..CANVAS_W)
          const centerY = 960 + layoutOff("wave").y;
          const maxAmp = 210 * Math.max(0.6, intensity);
          const playX = progress * CANVAS_W;

          const strokeWaveLine = (strokeColor: string, clipX0: number, clipX1: number) => {
            ctx.save();
            ctx.beginPath();
            ctx.rect(clipX0, 0, Math.max(0, clipX1 - clipX0), CANVAS_H);
            ctx.clip();
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = Math.max(3, 5 * strokeScale);
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.beginPath();
            for (let i = 0; i < points; i++) {
              const x = (i / (points - 1)) * CANVAS_W;
              const sign = i % 2 === 0 ? -1 : 1;
              const y = centerY + sign * clipWave[i] * maxAmp;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
          };

          strokeWaveLine("#4a4a50", playX, CANVAS_W);
          strokeWaveLine(accentHex, 0, playX);

          // Tiempo 0:00 / duración debajo de la onda en monoespaciada gris
          if (showTimecode) {
            ctx.save();
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 30px ${MONO_VISUAL_FONT}`;
            ctx.fillText(
              `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
              72 + layoutOff("timecode").x,
              1230 + layoutOff("timecode").y
            );
            ctx.restore();
          }
          return;
        }

        if (template === "tipografia") {
          // 3. Tipografía: nombre gigante en 2 líneas pegado a la izquierda, respirando con amplitud real
          const barCount = 96;
          const clipWave = sampleClipWave(
            waveformPeaks,
            startOffset,
            clipDuration,
            audioDuration,
            barCount
          );
          const realAmp = sampleRealAmplitude(
            clipWave,
            progress,
            customTimeDomain,
            analyser,
            liveTdRef.current
          );
          const [line1, line2] = splitTitleTwoLines(cleanTitle);
          const breathScale = 1 + realAmp * 0.05 * Math.max(0.6, intensity);

          ctx.save();
          const tx = 52 + layoutOff("title").x;
          const ty = 440 + layoutOff("title").y;
          ctx.translate(tx, ty);
          ctx.scale(breathScale, breathScale);
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          ctx.fillStyle = "#ffffff";
          ctx.font = `700 156px ${activeFont}`;
          ctx.fillText(line1, 0, 0);
          if (line2) {
            ctx.fillText(line2, 0, 152);
          }
          ctx.restore();

          // @ debajo en monoespaciada y/o pastillas oficiales de Instagram
          const hx = 64 + layoutOff("handle").x;
          const hy = (line2 ? 730 : 590) + layoutOff("handle").y;
          if (instagramHandles.length > 0) {
            drawInstagramPills(ctx, instagramHandles, MONO_VISUAL_FONT, false, hy, "left", hx);
          } else if (showWatermark) {
            ctx.save();
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 32px ${MONO_VISUAL_FONT}`;
            ctx.fillText(fallbackHandleText, hx, hy);
            ctx.restore();
          }

          // Onda exacta fina en la parte baja (amarillo/gris)
          const marginX = 64;
          const totalW = CANVAS_W - marginX * 2;
          const barW = 4;
          const gap = (totalW - barCount * barW) / Math.max(1, barCount - 1);
          const startX = marginX + layoutOff("wave").x;
          const waveY = 1440 + layoutOff("wave").y;
          const maxBarH = 128 * Math.max(0.6, intensity);

          for (let i = 0; i < barCount; i++) {
            const barH = Math.max(8, clipWave[i] * maxBarH);
            const bx = startX + i * (barW + gap);
            const played = i / Math.max(1, barCount - 1) <= progress;
            ctx.fillStyle = played ? accentHex : "#343438";
            ctx.beginPath();
            ctx.roundRect(bx, waveY - barH / 2, barW, barH, 2);
            ctx.fill();
          }

          // Abajo: «BPM · key» + punto amarillo que parpadea al tempo
          const metaParts: string[] = [];
          if (beatBpm) metaParts.push(`${Math.round(beatBpm)} BPM`);
          if (beatKey) metaParts.push(beatKey);
          const tempoBpm = beatBpm && beatBpm > 30 ? beatBpm : 120;
          const beatPhase = (currentTotalSec * (tempoBpm / 60)) % 1;
          const tempoPulse = Math.pow(1 - beatPhase, 3);
          const metaX = 64 + layoutOff("timecode").x;
          const metaY = 1620 + layoutOff("timecode").y;

          ctx.save();
          // Punto amarillo parpadeando al tempo
          ctx.globalAlpha = 0.22 + tempoPulse * 0.78;
          ctx.fillStyle = accentHex;
          ctx.beginPath();
          ctx.arc(metaX + 12, metaY, 9 + tempoPulse * 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;

          if (metaParts.length > 0) {
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 30px ${MONO_VISUAL_FONT}`;
            ctx.fillText(metaParts.join(" · "), metaX + 38, metaY + 1);
          }
          ctx.restore();
          return;
        }

        if (template === "pasos") {
          // 4. Pasos: fila de 16 cuadraditos tipo secuenciador + onda exacta debajo
          const barCount = 84;
          const clipWave = sampleClipWave(
            waveformPeaks,
            startOffset,
            clipDuration,
            audioDuration,
            barCount
          );

          const tempoBpm = beatBpm && beatBpm > 30 ? beatBpm : 120;
          const activeStep = Math.floor(Math.max(0, currentTotalSec) * (tempoBpm / 60) * 4) % 16;

          const marginX = 72;
          const totalW = CANVAS_W - marginX * 2;
          const stepGap = 12;
          const baseSize = (totalW - stepGap * 15) / 16;
          const seqY = 680 + layoutOff("controls").y;
          const seqStartX = marginX + layoutOff("controls").x;

          for (let s = 0; s < 16; s++) {
            const isCurrent = s === activeStep;
            const isBeatHead = s % 4 === 0;
            const size = isCurrent ? baseSize + 10 : baseSize;
            const cx = seqStartX + s * (baseSize + stepGap) + baseSize / 2;
            ctx.fillStyle = isCurrent
              ? accentHex
              : isBeatHead
                ? "#4a4a50"
                : "#2b2b2e";
            ctx.beginPath();
            ctx.roundRect(cx - size / 2, seqY - size / 2, size, size, 10);
            ctx.fill();
          }

          // Onda exacta debajo (amarillo/gris)
          const barW = 6;
          const gap = (totalW - barCount * barW) / Math.max(1, barCount - 1);
          const waveStartX = marginX + layoutOff("wave").x;
          const waveY = 1040 + layoutOff("wave").y;
          const maxBarH = 240 * Math.max(0.6, intensity);

          for (let i = 0; i < barCount; i++) {
            const barH = Math.max(10, clipWave[i] * maxBarH);
            const bx = waveStartX + i * (barW + gap);
            const played = i / Math.max(1, barCount - 1) <= progress;
            ctx.fillStyle = played ? accentHex : "#343438";
            ctx.beginPath();
            ctx.roundRect(bx, waveY - barH / 2, barW, barH, 3);
            ctx.fill();
          }

          // Nombre y @ abajo a la izquierda
          const tx = 72 + layoutOff("title").x;
          const ty = 1520 + layoutOff("title").y;
          ctx.save();
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          ctx.fillStyle = "#ffffff";
          ctx.font = `700 58px ${activeFont}`;
          ctx.fillText(cleanTitle.slice(0, 28), tx, ty);
          ctx.restore();

          const hy = 1612 + layoutOff("handle").y;
          const hx = 72 + layoutOff("handle").x;
          if (instagramHandles.length > 0) {
            drawInstagramPills(ctx, instagramHandles, activeFont, false, hy, "left", hx);
          } else if (showWatermark) {
            ctx.save();
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillStyle = "#8c8c8c";
            ctx.font = `500 30px ${MONO_VISUAL_FONT}`;
            ctx.fillText(fallbackHandleText, hx, hy);
            ctx.restore();
          }
          return;
        }
      }

      if (template === "gatito") {
        ctx.drawImage(getStaticBackground(), 0, 0);

        // Gatito protagonista: frame de la sprite sheet según el tiempo del
        // clip (mismo cálculo en preview y en export MP4). 640 = 10×64,
        // múltiplo exacto para que el pixel art no se deforme.
        const catCx = CANVAS_W / 2 + layoutOff("cover").x;
        const catCy = 940 + layoutOff("cover").y;
        const ROTATE_EVERY_SEC = 3;
        const activeAnim = mascotRotate
          ? MASCOT_ANIMATIONS[Math.floor(Math.max(0, timeSec) / ROTATE_EVERY_SEC) % MASCOT_ANIMATIONS.length].id
          : mascotAnim;
        const animTimeSec = mascotRotate ? Math.max(0, timeSec) % ROTATE_EVERY_SEC : timeSec;
        const painted = drawMascotFrame(ctx, activeAnim, animTimeSec, catCx, catCy, 640);
        if (!painted) {
          ctx.save();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(catCx - 320, catCy - 320, 640, 640, 24);
          ctx.stroke();
          ctx.restore();
        }

        if (showGatitoWave) {
          // Onda fina con los picos reales del beat; lo ya sonado en blanco
          // (o en el acento elegido) y el resto apagado.
          const barCount = 64;
          const barW = 6;
          const gap = 5;
          const totalW = barCount * (barW + gap) - gap;
          const startX = (CANVAS_W - totalW) / 2 + layoutOff("wave").x;
          const centerY = 1510 + layoutOff("wave").y;
          const progress = Math.min(1, Math.max(0, timeSec / Math.max(1, clipDuration)));
          for (let i = 0; i < barCount; i++) {
            const peak =
              waveformPeaks.length > 0
                ? waveformPeaks[
                    Math.min(
                      waveformPeaks.length - 1,
                      Math.floor((i / barCount) * waveformPeaks.length)
                    )
                  ]
                : 0.2 + 0.4 * Math.abs(Math.sin(i * 0.45));
            const barH = Math.max(6, peak * 72 * intensity);
            ctx.fillStyle =
              i / barCount <= progress
                ? customAccent || "rgba(255, 255, 255, 0.92)"
                : "rgba(255, 255, 255, 0.25)";
            ctx.beginPath();
            ctx.roundRect(startX + i * (barW + gap), centerY - barH / 2, barW, barH, barW / 2);
            ctx.fill();
          }
        }

        if (showTimecode) {
          const currentTotalSec = startOffset + Math.max(0, timeSec);
          const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
          ctx.textAlign = "center";
          ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
          ctx.font = `500 28px ${activeFont}`;
          ctx.fillText(
            `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
            CANVAS_W / 2 + layoutOff("timecode").x,
            1610 + layoutOff("timecode").y
          );
        }
        drawInstagramPills(ctx, instagramHandles, activeFont, false, 460);
        return;
      }

      if (template === "untitled-light" || template === "untitled-dark") {
        const isLight = template === "untitled-light";
        ctx.drawImage(getStaticBackground(), 0, 0);

        let timeSamples: Float32Array;
        if (customTimeDomain) {
          timeSamples = customTimeDomain;
        } else if (analyser && audioElRef.current && !audioElRef.current.paused) {
          analyser.getFloatTimeDomainData(liveTdRef.current);
          timeSamples = liveTdRef.current;
        } else {
          const idle = idleTdRef.current;
          for (let i = 0; i < idle.length; i++) {
            idle[i] = Math.sin((i / idle.length) * Math.PI * 16 + timeSec * 4) * 0.24;
          }
          timeSamples = idle;
        }

        if (showTimecode) {
          const currentTotalSec = startOffset + Math.max(0, timeSec);
          const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
          ctx.textAlign = "center";
          ctx.fillStyle = isLight && !customBg ? "#AEAEB2" : "#6E6E73";
          ctx.font = `500 30px ${activeFont}`;
          ctx.fillText(
            `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
            CANVAS_W / 2 + layoutOff("timecode").x,
            (showCoverInWave && coverImg ? 584 : 574) + layoutOff("timecode").y
          );
        }

        const waveStroke = customAccent || (isLight ? "#DCDCE0" : "#E4E4E7");
        const haloRgb = customAccent ? hexToRgbString(customAccent) : "255, 255, 255";
        drawVerticalRibbonWave(
          ctx,
          timeSamples,
          timeSec,
          waveStroke,
          isLight && !customAccent ? undefined : `rgba(${haloRgb}, 0.14)`,
          intensity,
          strokeScale,
          (showCoverInWave && coverImg ? 690 : 670) + layoutOff("wave").y,
          showCoverInWave && coverImg ? 670 : 700
        );
        drawInstagramPills(ctx, instagramHandles, activeFont, template === "untitled-light", 1680);
        return;
      }

      let bins: Uint8Array;
      if (customBins) {
        bins = customBins;
      } else {
        if (analyser) analyser.getByteFrequencyData(liveBinsRef.current);
        bins = liveBinsRef.current;
      }

      const glowRgb = customAccent ? hexToRgbString(customAccent) : coverGlowRgb;

      if (template === "aura-side") {
        ctx.drawImage(getStaticBackground(), 0, 0);

        let bassSum = 0;
        for (let i = 0; i < 10; i++) bassSum += bins[i] || 0;
        const targetBass = Math.min(1.5, (bassSum / (10 * 255)) * intensity);
        smoothBassRef.current += (targetBass - smoothBassRef.current) * 0.24;
        const smoothBass = smoothBassRef.current;

        const coverSize = 468;
        const cx = (CANVAS_W - coverSize) / 2 + layoutOff("cover").x;
        const cy = (CANVAS_H - coverSize) / 2 - 48 + layoutOff("cover").y;
        const centerY = cy + coverSize / 2;

        // B. Aura de fondo difusa y reactiva al grave
        const auraRadius = 350 + smoothBass * 150;
        const auraGrad = ctx.createRadialGradient(
          CANVAS_W / 2,
          centerY,
          coverSize * 0.28,
          CANVAS_W / 2,
          centerY,
          auraRadius
        );
        auraGrad.addColorStop(0, `rgba(${glowRgb}, ${Math.min(0.72, 0.34 + smoothBass * 0.36)})`);
        auraGrad.addColorStop(0.5, `rgba(${glowRgb}, ${Math.min(0.28, 0.12 + smoothBass * 0.16)})`);
        auraGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = auraGrad;
        ctx.fillRect(0, centerY - auraRadius, CANVAS_W, auraRadius * 2);

        // C. Ondas laterales simétricas (frecuencias medias y agudas suavizadas)
        const barW = Math.max(2, Math.round(4 * strokeScale));
        const barGap = 11;
        const sideMargin = 18;
        const isAudioActive =
          Boolean(customBins) || Boolean(analyser && audioElRef.current && !audioElRef.current.paused);

        for (let i = 0; i < AURA_SIDE_BARS; i++) {
          const t = i / (AURA_SIDE_BARS - 1);
          const binIdx = Math.min(bins.length - 1, 8 + i * 3);
          const rawVal = isAudioActive
            ? (bins[binIdx] || 0) / 255
            : 0.22 + 0.18 * Math.sin(timeSec * 3.2 - i * 0.55);

          const prev = smoothSideBarsRef.current[i] || 0;
          const smoothed = prev + (rawVal - prev) * 0.28;
          smoothSideBarsRef.current[i] = smoothed;

          // Envolvente progresiva que decrece hacia los extremos
          const envelope = (1 - t * 0.76) * (0.65 + 0.35 * Math.sin((1 - t) * Math.PI * 0.85));
          const barH = Math.max(10, smoothed * 310 * intensity * envelope);
          const alpha = Math.max(0.14, (1 - t * 0.8) * 0.9);

          ctx.fillStyle = `rgba(${glowRgb}, ${alpha.toFixed(3)})`;
          const rightX = cx + coverSize + sideMargin + i * (barW + barGap) + layoutOff("wave").x;
          const leftX = cx - sideMargin - barW - i * (barW + barGap) - layoutOff("wave").x;
          const barY = centerY - barH / 2 + layoutOff("wave").y;

          ctx.beginPath();
          ctx.roundRect(rightX, barY, barW, barH, barW / 2);
          ctx.roundRect(leftX, barY, barW, barH, barW / 2);
          ctx.fill();
        }

        // A. Portada cuadrada centrada con sombra sutil + halo
        ctx.save();
        ctx.shadowColor = `rgba(${glowRgb}, ${Math.min(0.65, 0.28 + smoothBass * 0.32)})`;
        ctx.shadowBlur = 70 + smoothBass * 55;
        ctx.beginPath();
        ctx.roundRect(cx, cy, coverSize, coverSize, 18);
        ctx.fillStyle = "#0A0A0B";
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(cx, cy, coverSize, coverSize, 18);
        ctx.clip();
        if (coverImg) {
          ctx.drawImage(coverImg, cx, cy, coverSize, coverSize);
        } else {
          ctx.fillStyle = "#14171f";
          ctx.fillRect(cx, cy, coverSize, coverSize);
          ctx.strokeStyle = "rgba(255,255,255,0.1)";
          ctx.lineWidth = 3;
          ctx.strokeRect(cx, cy, coverSize, coverSize);
        }
        ctx.restore();

        // 4. Barra de progreso minimalista + minutero + título
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const progress =
          totalDurationSec > 0 ? Math.min(1, Math.max(0, currentTotalSec / totalDurationSec)) : 0;

        const barY = cy + coverSize + 36;
        ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
        ctx.beginPath();
        ctx.roundRect(cx, barY, coverSize, 4, 2);
        ctx.fill();

        if (progress > 0) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
          ctx.beginPath();
          ctx.roundRect(cx, barY, Math.max(4, coverSize * progress), 4, 2);
          ctx.fill();
        }

        if (showTimecode) {
          ctx.textAlign = "left";
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.font = `500 24px ${activeFont}`;
          ctx.fillText(
            `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
            cx + layoutOff("timecode").x,
            barY + 38 + layoutOff("timecode").y
          );
        }

        ctx.save();
        ctx.textAlign = "center";
        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.font = `500 34px ${activeFont}`;
        if ("letterSpacing" in ctx) {
          (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "6px";
        }
        ctx.fillText(title.slice(0, 26), CANVAS_W / 2 + layoutOff("title").x, barY + 108 + layoutOff("title").y);
        ctx.restore();
        drawInstagramPills(ctx, instagramHandles, activeFont, false, 1660);
        return;
      }

      if (template === "untitled-player") {
        ctx.fillStyle = customBg || "#09090b";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        const glowRgb = customAccent ? hexToRgbString(customAccent) : coverGlowRgb;
        let bassSum = 0;
        for (let i = 0; i < 6; i++) bassSum += bins[i] || 0;
        const bassLevel = bassSum / (6 * 255);
        smoothBassRef.current = smoothBassRef.current + (bassLevel - smoothBassRef.current) * 0.24;
        const smoothBass = smoothBassRef.current;

        const coverSize = 640;
        const cx = (CANVAS_W - coverSize) / 2 + layoutOff("cover").x;
        const cy = 280 + layoutOff("cover").y;
        const centerY = cy + coverSize / 2;

        // Aura suave detrás de la portada
        const auraGrad = ctx.createRadialGradient(
          CANVAS_W / 2,
          centerY,
          coverSize * 0.2,
          CANVAS_W / 2,
          centerY,
          560 + smoothBass * 120
        );
        auraGrad.addColorStop(0, `rgba(${glowRgb}, ${Math.min(0.45, 0.22 + smoothBass * 0.22)})`);
        auraGrad.addColorStop(0.6, `rgba(${glowRgb}, 0.08)`);
        auraGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = auraGrad;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        // Grabber superior estilo sheet [untitled]
        ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
        ctx.beginPath();
        ctx.roundRect(CANVAS_W / 2 - 44, 110, 88, 8, 4);
        ctx.fill();

        // Portada cuadrada grande con sombra
        ctx.save();
        ctx.shadowColor = `rgba(${glowRgb}, ${Math.min(0.55, 0.25 + smoothBass * 0.28)})`;
        ctx.shadowBlur = 64 + smoothBass * 40;
        ctx.beginPath();
        ctx.roundRect(cx, cy, coverSize, coverSize, 32);
        ctx.fillStyle = "#141418";
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(cx, cy, coverSize, coverSize, 32);
        ctx.clip();
        if (coverImg) {
          ctx.drawImage(coverImg, cx, cy, coverSize, coverSize);
        } else {
          const fallbackGrad = ctx.createLinearGradient(cx, cy, cx + coverSize, cy + coverSize);
          fallbackGrad.addColorStop(0, "#1e1b4b");
          fallbackGrad.addColorStop(0.5, "#312e81");
          fallbackGrad.addColorStop(1, "#0f172a");
          ctx.fillStyle = fallbackGrad;
          ctx.fillRect(cx, cy, coverSize, coverSize);
        }
        ctx.restore();

        // Título y subtítulo estilo desplegable del beat
        const textY = cy + coverSize + 105;
        ctx.textAlign = "left";
        ctx.fillStyle = "#ffffff";
        ctx.font = `600 44px ${activeFont}`;
        ctx.fillText(title.slice(0, 26), cx + layoutOff("title").x, textY + layoutOff("title").y);

        const showPlayerHandle =
          !(effectiveAuthorInstagram &&
            signatureHandle.toLowerCase() === effectiveAuthorInstagram.toLowerCase());
        if (showPlayerHandle) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.font = `400 26px ${activeFont}`;
          ctx.fillText(handle.slice(0, 32), cx + layoutOff("handle").x, textY + 46 + layoutOff("handle").y);
        }

        // Onda interactiva animada estilo [untitled]
        const waveY = textY + (showPlayerHandle ? 150 : 104) + layoutOff("wave").y;
        const barCount = 64;
        const barGap = 5;
        const barW = (coverSize - (barCount - 1) * barGap) / barCount;
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const progress =
          totalDurationSec > 0 ? Math.min(1, Math.max(0, currentTotalSec / totalDurationSec)) : 0;
        const accentColor = customAccent || "#ffffff";

        for (let i = 0; i < barCount; i++) {
          const peakIdx =
            waveformPeaks.length > 0
              ? Math.min(waveformPeaks.length - 1, Math.floor((i / barCount) * waveformPeaks.length))
              : -1;
          const baseAmp =
            peakIdx >= 0
              ? waveformPeaks[peakIdx]
              : 0.25 + 0.55 * Math.abs(Math.sin(i * 0.42 + 0.8));
          const liveBoost = ((bins[i % bins.length] || 0) / 255) * 0.28 * intensity;
          const barH = Math.max(14, Math.min(130, (baseAmp + liveBoost) * 115));
          const bx = cx + i * (barW + barGap) + layoutOff("wave").x;
          const isPlayed = (i + 0.5) / barCount <= progress;

          ctx.fillStyle = isPlayed ? accentColor : "rgba(255, 255, 255, 0.22)";
          ctx.beginPath();
          ctx.roundRect(bx, waveY - barH / 2, barW, barH, barW / 2);
          ctx.fill();
        }

        // Minutero izquierda / derecha
        if (showTimecode) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.font = `500 22px ${activeFont}`;
          ctx.textAlign = "left";
          ctx.fillText(formatTimecodeShort(currentTotalSec), cx + layoutOff("timecode").x, waveY + 102 + layoutOff("timecode").y);
          ctx.textAlign = "right";
          ctx.fillText(formatTimecodeShort(totalDurationSec), cx + coverSize + layoutOff("timecode").x, waveY + 102 + layoutOff("timecode").y);
        }

        // Controles de reproductor centrados abajo
        const ctrlY = waveY + 230 + layoutOff("controls").y;
        const centerX = CANVAS_W / 2 + layoutOff("controls").x;

        // Botón central Play/Pause (círculo blanco con barras de pausa)
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(centerX, ctrlY, 54, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#09090b";
        ctx.beginPath();
        ctx.roundRect(centerX - 15, ctrlY - 18, 10, 36, 3);
        ctx.roundRect(centerX + 5, ctrlY - 18, 10, 36, 3);
        ctx.fill();

        // SkipBack izquierda
        ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
        ctx.beginPath();
        ctx.moveTo(centerX - 165, ctrlY);
        ctx.lineTo(centerX - 135, ctrlY - 18);
        ctx.lineTo(centerX - 135, ctrlY + 18);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(centerX - 172, ctrlY - 18, 6, 36, 2);
        ctx.fill();

        // SkipForward derecha
        ctx.beginPath();
        ctx.moveTo(centerX + 165, ctrlY);
        ctx.lineTo(centerX + 135, ctrlY - 18);
        ctx.lineTo(centerX + 135, ctrlY + 18);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(centerX + 166, ctrlY - 18, 6, 36, 2);
        ctx.fill();

        drawInstagramPills(ctx, instagramHandles, activeFont, false, 1680);
        return;
      }

      if (template === "preview-movil") {
        // Aspecto de la preview NO seleccionada del carrusel móvil: la
        // miniatura estática (título + @handle arriba, 24 barras con perfil
        // senoidal en el centro y píldora con el nombre abajo, sin portada).
        // Aquí reproducido como tipo real en canvas 1080x1920, con las
        // barras reactivas al audio pero conservando ese mismo perfil.
        ctx.fillStyle = customBg || "#0b0b0d";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        const accentColor = customAccent || "#e4e4e7";

        ctx.textAlign = "center";
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 46px ${activeFont}`;
        ctx.fillText(title.slice(0, 32), CANVAS_W / 2 + layoutOff("title").x, 180 + layoutOff("title").y);

        if (showLooseHandle) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.font = `500 32px ${activeFont}`;
          ctx.fillText(handle.slice(0, 32) || "@monchihub", CANVAS_W / 2 + layoutOff("handle").x, 232 + layoutOff("handle").y);
        }

        // Mismo perfil de alturas que la miniatura: 14 + |sin(i * 0.65)| * 34
        const barCount = 24;
        const barW = Math.max(6, Math.round(12 * strokeScale));
        const gap = 14;
        const totalW = barCount * (barW + gap) - gap;
        const startX = (CANVAS_W - totalW) / 2 + layoutOff("wave").x;
        const centerY = 960 + layoutOff("wave").y;
        for (let i = 0; i < barCount; i++) {
          const profile = (14 + Math.abs(Math.sin(i * 0.65)) * 34) / 48;
          const liveBoost = ((bins[i % bins.length] || 0) / 255) * 0.25 * intensity;
          const barH = Math.max(56, Math.min(300, (profile + liveBoost) * 220 * intensity));
          ctx.fillStyle = accentColor;
          ctx.beginPath();
          ctx.roundRect(startX + i * (barW + gap), centerY - barH / 2, barW, barH, barW / 2);
          ctx.fill();
        }

        if (showTimecode) {
          const currentTotalSec = startOffset + Math.max(0, timeSec);
          const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
          ctx.textAlign = "center";
          ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
          ctx.font = `500 26px ${activeFont}`;
          ctx.fillText(
            `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
            CANVAS_W / 2 + layoutOff("timecode").x,
            1180 + layoutOff("timecode").y
          );
        }

        // Píldora con el nombre del tipo, como en la miniatura
        const pillLabel = "Preview Móvil";
        ctx.font = `500 28px ${activeFont}`;
        const pillW = ctx.measureText(pillLabel).width + 72;
        const pillH = 64;
        const pillX = (CANVAS_W - pillW) / 2 + layoutOff("pill").x;
        const pillY = 1700 + layoutOff("pill").y;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.25)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, pillH / 2);
        ctx.stroke();
        ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
        ctx.textAlign = "center";
        ctx.fillText(pillLabel, CANVAS_W / 2 + layoutOff("pill").x, pillY + 42);
        drawInstagramPills(ctx, instagramHandles, activeFont, false, 1420);
        return;
      }

      ctx.drawImage(getStaticBackground(), 0, 0);

      const barCount = 48;
      const barWidth = Math.max(6, Math.round(12 * strokeScale));
      const gap = 8;
      const totalW = barCount * (barWidth + gap) - gap;
      const startX = (CANVAS_W - totalW) / 2 + layoutOff("wave").x;
      const baseY = 1230 + layoutOff("wave").y;

      for (let i = 0; i < barCount; i++) {
        const val = (bins[i % bins.length] || 22) / 255;
        const barH = Math.max(12, val * 220 * intensity);
        ctx.fillStyle = customAccent || "#e4e4e7";
        ctx.beginPath();
        ctx.roundRect(startX + i * (barWidth + gap), baseY - barH / 2, barWidth, barH, 6);
        ctx.fill();
      }

      if (showTimecode) {
        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        ctx.textAlign = "center";
        ctx.fillStyle = "#71717a";
        ctx.font = `500 26px ${activeFont}`;
        ctx.fillText(
          `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
          CANVAS_W / 2 + layoutOff("timecode").x,
          1530 + layoutOff("timecode").y
        );
      }
      drawInstagramPills(ctx, instagramHandles, activeFont, false, 1720);
    },
    [
      instagramHandles,
      effectiveAuthorInstagram,
      signatureHandle,
      showLooseHandle,
      activeFont,
      audioDuration,
      clipDuration,
      coverGlowRgb,
      coverImg,
      customAccent,
      customBg,
      getStaticBackground,
      intensity,
      mascotAnim,
      mascotRotate,
      showCoverInWave,
      showGatitoWave,
      showTimecode,
      startOffset,
      layout,
      strokeScale,
      beatBpm,
      beatKey,
      handle,
      showWatermark,
      template,
      title,
      waveformPeaks,
    ]
  );

  drawFrameRef.current = drawFrame;

  useEffect(() => {
    if (!isPreviewing) {
      drawFrame(0);
    }
  }, [drawFrame, isPreviewing]);

  // Gatito: precargar la sprite sheet al elegir animación (y recordar la
  // elección), para que la preview pinte desde el primer frame.
  useEffect(() => {
    try {
      window.localStorage.setItem("monchihub-visuals-mascot-anim", mascotAnim);
    } catch {
      /* almacenamiento no disponible */
    }
    try { window.localStorage.setItem("monchihub-visuals-mascot-rotate", mascotRotate ? "1" : "0"); } catch { /* sin almacenamiento */ }
    let active = true;
    void (mascotRotate ? Promise.all(MASCOT_ANIMATIONS.map((a) => loadMascotSprite(a.id))) : loadMascotSprite(mascotAnim))
      .then(() => {
        if (active) drawFrameRef.current(0);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mascotAnim, mascotRotate]);

  // Gatito en reposo: animar la preview aunque no suene el beat (a ~30 fps,
  // suficiente para frames de 50-750 ms). Al previsualizar con audio o al
  // exportar manda el tiempo del clip, no este bucle.
  useEffect(() => {
    if (template !== "gatito" || isPreviewing || isExporting) return;
    let raf = 0;
    let lastDraw = 0;
    const start = performance.now();
    const tick = (now: number) => {
      if (now - lastDraw >= 33) {
        lastDraw = now;
        drawFrameRef.current((now - start) / 1000);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [template, isPreviewing, isExporting]);

  function stopPlayback() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioElRef.current?.pause();
    setIsPreviewing(false);
    setPreviewElapsed(0);
  }

  async function togglePreview() {
    if (!audioElRef.current || !audioUrl) return;
    if (isPreviewing) {
      stopPlayback();
      return;
    }

    const graph = ensureAudioGraph();
    if (graph && graph.ctx.state === "suspended") {
      await graph.ctx.resume();
    }

    audioElRef.current.currentTime = startOffsetRef.current;
    await audioElRef.current.play();
    setIsPreviewing(true);
    setPreviewElapsed(0);

    const tick = () => {
      if (!audioElRef.current) return;
      const elapsed = audioElRef.current.currentTime - startOffsetRef.current;
      if (elapsed >= clipDurationRef.current || audioElRef.current.ended) {
        stopPlayback();
        return;
      }
      setPreviewElapsed(Math.round(elapsed * 20) / 20);
      drawFrameRef.current(elapsed);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  async function exportReelVideo() {
    if (!canvasRef.current || !audioElRef.current || !audioFile) return;
    // Dentro del gesto de tocar Exportar (antes de cualquier await):
    // iOS solo deja arrancar/resumir el AudioContext y fijar la sesión
    // de audio con activación del usuario. Sin esto, el respaldo
    // MediaRecorder puede encontrarse el contexto suspendido y grabar
    // silencio, y el interruptor de silencio puede mutar la salida.
    try {
      const nav = navigator as Navigator & {
        audioSession?: { type: string };
      };
      if (nav.audioSession) nav.audioSession.type = "playback";
    } catch {
      // audioSession no disponible (no es iOS 17+): sin efecto.
    }
    const primedGraph = ensureAudioGraph();
    if (primedGraph && primedGraph.ctx.state === "suspended") {
      void primedGraph.ctx.resume().catch(() => undefined);
    }
    stopPlayback();
    setExportNote(null);
    setIsExporting(true);
    setExportProgress(0);
    setExportStage("Inicializando motor MP4...");

    try {
      // Gatito: esperar a la sprite sheet para que ningún frame exportado
      // salga sin gato. Si falla la carga, el error se muestra y no se
      // genera un MP4 a medias.
      if (template === "gatito") {
        setExportStage("Cargando animación del gatito...");
        if (mascotRotate) { await Promise.all(MASCOT_ANIMATIONS.map((a) => loadMascotSprite(a.id))); } else { await loadMascotSprite(mascotAnim); }
      }
      const needsFft =
        template !== "gatito" && template !== "untitled-light" && template !== "untitled-dark";
      const videoBitrate =
        exportFps === 60
          ? needsFft
            ? 5_200_000
            : 4_000_000
          : needsFft
            ? 3_400_000
            : 2_600_000;

      const { blob, engine, audio, attempts } = await exportAlwaysMp4(
        {
          canvas: canvasRef.current,
          audioFile,
          startOffset,
          clipDuration,
          fps: exportFps,
          videoBitrate,
          needsFft,
          renderFrame: (elapsed, customBins, customTimeDomain) =>
            drawFrame(elapsed, customBins, customTimeDomain),
          onProgress: (pct, stage) => {
            setExportProgress(pct);
            setExportStage(stage);
          },
        },
        audioElRef.current,
        async () => {
          const graph = ensureAudioGraph();
          if (!graph) throw new Error("No se pudo inicializar el grafo de audio");
          if (graph.ctx.state === "suspended") {
            await graph.ctx.resume();
          }
          return graph.dest.stream;
        }
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/gi, "_") || "reel"}_9x16.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);

      if (attempts.length > 0) {
        console.warn("[Visuales] motores descartados:", attempts);
      }
      const engineLabel =
        engine === "webcodecs"
          ? "WebCodecs"
          : engine === "mediarecorder-mp4"
            ? "grabación MP4 nativa"
            : "ffmpeg.wasm";
      const audioLabel = audio.ascSampleRate
        ? `audio AAC ${Math.round(audio.ascSampleRate / 100) / 10} kHz ${
            audio.ascChannels === 1 ? "mono" : "estéreo"
          } verificado`
        : "audio AAC verificado";
      setExportNote({
        tone: "success",
        text: `Vídeo exportado en .mp4 (${exportFps} FPS, ${(blob.size / (1024 * 1024)).toFixed(1)} MB, ${engineLabel}, ${audioLabel}) listo para subir a Instagram.`,
      });
    } catch (err) {
      setExportNote({
        tone: "error",
        text: `No se pudo crear el vídeo: ${err instanceof Error ? err.message : "error inesperado"}`,
      });
    } finally {
      setIsExporting(false);
      setExportStage("");
      drawFrame(0);
    }
  }

  const dragModeRef = useRef<"move" | "start" | "end">("move");
  const mobileWaveRef = useRef<HTMLDivElement | null>(null);
  const desktopWaveRef = useRef<HTMLDivElement | null>(null);

  function updateRangeFromPointer(
    clientX: number,
    el: HTMLDivElement,
    mode: "move" | "start" | "end" = dragModeRef.current
  ) {
    if (!audioDuration) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const pointerSec = Math.round(ratio * audioDuration * 2) / 2;

    if (mode === "start") {
      const currentEnd = Math.min(audioDuration, startOffset + clipDuration);
      const minStart = Math.max(0, currentEnd - MAX_CLIP_SEC);
      const maxStart = Math.max(0, currentEnd - MIN_CLIP_SEC);
      const nextStart = Math.max(minStart, Math.min(maxStart, pointerSec));
      const nextDur = Math.max(MIN_CLIP_SEC, Math.round((currentEnd - nextStart) * 2) / 2);
      setStartOffset(nextStart);
      setClipDuration(nextDur);
      if (isPreviewing && audioElRef.current) {
        audioElRef.current.currentTime = nextStart;
      }
      return;
    }

    if (mode === "end") {
      const minEnd = Math.min(audioDuration, startOffset + MIN_CLIP_SEC);
      const maxEnd = Math.min(audioDuration, startOffset + MAX_CLIP_SEC);
      const nextEnd = Math.max(minEnd, Math.min(maxEnd, pointerSec));
      const nextDur = Math.max(MIN_CLIP_SEC, Math.round((nextEnd - startOffset) * 2) / 2);
      setClipDuration(nextDur);
      return;
    }

    const maxStart = Math.max(0, audioDuration - Math.min(clipDuration, audioDuration));
    const next = Math.max(0, Math.min(maxStart, pointerSec));
    setStartOffset(next);
    if (isPreviewing && audioElRef.current) {
      audioElRef.current.currentTime = next;
    }
  }

  const startPct = audioDuration > 0 ? Math.min(100, (startOffset / audioDuration) * 100) : 0;
  const endSec = Math.min(audioDuration || clipDuration, startOffset + clipDuration);
  const windowWidthPct =
    audioDuration > 0
      ? Math.min(100 - startPct, ((endSec - startOffset) / audioDuration) * 100)
      : 0;

  const MOBILE_TEMPLATES: { id: TemplateId; label: string }[] = [
    { id: "gatito", label: "Gatito" },
    { id: "punto", label: "Punto" },
    { id: "linea", label: "Línea" },
    { id: "tipografia", label: "Tipografía" },
    { id: "pasos", label: "Pasos" },
    { id: "untitled-light", label: "Onda Claro" },
    { id: "untitled-dark", label: "Onda Oscuro" },
    { id: "untitled-player", label: "Desplegable Beat" },
    { id: "aura-side", label: "Aura & Ondas" },
    { id: "minimal", label: "Minimalista" },
    { id: "preview-movil", label: "Preview Móvil" },
  ];

  const playheadPct =
    audioDuration > 0
      ? Math.min(
          100,
          startPct +
            (windowWidthPct || 100) *
              Math.min(1, Math.max(0, previewElapsed / Math.max(1, clipDuration)))
        )
      : 0;

  // --- Mover elementos: etiquetas arrastrables sobre el lienzo 9:16 ---
  const layoutAnchors = LAYOUT_ANCHORS[template];
  const layoutHandles = moveMode ? (
    <div className="pointer-events-none absolute inset-0 z-20">
      {(Object.keys(layoutAnchors) as LayoutElementId[]).map((elId) => {
        const anchor = layoutAnchors[elId];
        if (!anchor) return null;
        if (elId === "handle" && !showLooseHandle && template !== "untitled-player") return null;
        if (elId === "handle" && template === "untitled-player" && effectiveAuthorInstagram && signatureHandle.toLowerCase() === effectiveAuthorInstagram.toLowerCase()) return null;
        if (elId === "timecode" && !showTimecode) return null;
        if (
          elId === "cover" &&
          (template === "untitled-light" || template === "untitled-dark") &&
          !(showCoverInWave && coverImg)
        )
          return null;
        const off = layoutOff(elId);
        const label = LAYOUT_ELEMENTS.find((e) => e.id === elId)?.label || elId;
        return (
          <button
            key={elId}
            type="button"
            aria-label={`Mover ${label}`}
            onClick={() => setSelectedLayoutEl(elId)}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setSelectedLayoutEl(elId);
              const container = e.currentTarget.parentElement as HTMLElement | null;
              if (!container) return;
              const rect = container.getBoundingClientRect();
              const scale = CANVAS_W / Math.max(1, rect.width);
              const startX = e.clientX;
              const startY = e.clientY;
              const orig = layoutOff(elId);
              const onMove = (ev: PointerEvent) => {
                updateLayoutEl(elId, {
                  x: orig.x + (ev.clientX - startX) * scale,
                  y: orig.y + (ev.clientY - startY) * scale,
                });
              };
              const onUp = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", onUp);
              };
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", onUp);
            }}
            className={`pointer-events-auto absolute flex min-h-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center rounded-full border px-3 text-[11px] font-semibold whitespace-nowrap ${
              selectedLayoutEl === elId
                ? "border-[#f5c518] bg-[#f5c518] text-black"
                : "border-white/60 bg-black/60 text-white"
            }`}
            style={{
              left: `${(((anchor.x + off.x) / CANVAS_W) * 100).toFixed(2)}%`,
              top: `${(((anchor.y + off.y) / CANVAS_H) * 100).toFixed(2)}%`,
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  ) : null;

  const layoutPanel = (
    <div className="mt-3 space-y-2.5 rounded-xl border border-white/10 bg-[var(--bg-canvas)]/55 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
          <Move className="h-3.5 w-3.5 text-[var(--accent)]" />
          Mover elementos del lienzo
        </span>
        <button
          type="button"
          onClick={() => setMoveMode((v) => !v)}
          className={`${isMobile ? "min-h-11 px-4 text-xs" : "h-7 px-3 text-[11px]"} rounded-full font-semibold transition-colors ${
            moveMode
              ? "bg-[#f5c518] text-black"
              : "border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]"
          }`}
        >
          {moveMode ? "Terminar" : "Mover"}
        </button>
      </div>
      {moveMode && (
        <>
          <p className="text-[11px] leading-snug text-[var(--text-muted)]">
            Arrastra las etiquetas sobre el lienzo con el ratón o con el dedo. Las posiciones se
            guardan por plantilla y beat, y se respetan al exportar el MP4.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(layoutAnchors) as LayoutElementId[]).map((elId) => {
              const label = LAYOUT_ELEMENTS.find((e) => e.id === elId)?.label || elId;
              return (
                <button
                  key={elId}
                  type="button"
                  onClick={() => setSelectedLayoutEl(elId)}
                  className={`${isMobile ? "min-h-11 px-3.5 text-xs" : "h-7 px-2.5 text-[11px]"} rounded-full border font-medium transition-colors ${
                    selectedLayoutEl === elId
                      ? "border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <label className="inline-flex items-center gap-1">
              X
              <input
                type="number"
                aria-label="Posición horizontal del elemento seleccionado"
                value={Math.round(layoutOff(selectedLayoutEl).x)}
                onChange={(e) =>
                  updateLayoutEl(selectedLayoutEl, { x: Number(e.target.value) || 0 })
                }
                className={`${isMobile ? "min-h-11 w-20 text-base" : "w-16 py-1 text-[11px]"} rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 font-mono text-[var(--text-primary)] outline-none`}
              />
            </label>
            <label className="inline-flex items-center gap-1">
              Y
              <input
                type="number"
                aria-label="Posición vertical del elemento seleccionado"
                value={Math.round(layoutOff(selectedLayoutEl).y)}
                onChange={(e) =>
                  updateLayoutEl(selectedLayoutEl, { y: Number(e.target.value) || 0 })
                }
                className={`${isMobile ? "min-h-11 w-20 text-base" : "w-16 py-1 text-[11px]"} rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 font-mono text-[var(--text-primary)] outline-none`}
              />
            </label>
            <span className="inline-flex items-center gap-1" aria-label="Flechas para mover">
              <button
                type="button"
                aria-label="Mover arriba"
                onClick={() => nudgeLayoutEl(selectedLayoutEl, 0, -10)}
                className={`flex ${isMobile ? "h-11 w-11 text-base" : "h-7 w-7"} items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]`}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label="Mover abajo"
                onClick={() => nudgeLayoutEl(selectedLayoutEl, 0, 10)}
                className={`flex ${isMobile ? "h-11 w-11 text-base" : "h-7 w-7"} items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]`}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label="Mover a la izquierda"
                onClick={() => nudgeLayoutEl(selectedLayoutEl, -10, 0)}
                className={`flex ${isMobile ? "h-11 w-11 text-base" : "h-7 w-7"} items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]`}
              >
                ←
              </button>
              <button
                type="button"
                aria-label="Mover a la derecha"
                onClick={() => nudgeLayoutEl(selectedLayoutEl, 10, 0)}
                className={`flex ${isMobile ? "h-11 w-11 text-base" : "h-7 w-7"} items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]`}
              >
                →
              </button>
            </span>
            <button
              type="button"
              onClick={resetLayout}
              className={`inline-flex ${isMobile ? "min-h-11 px-4 text-xs" : "h-7 px-2.5 text-[11px]"} items-center gap-1 rounded-full border border-[var(--border-subtle)] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]`}
            >
              <RotateCcw className="h-3 w-3" />
              Restablecer posiciones
            </button>
          </div>
        </>
      )}
    </div>
  );

  // Selector de animación del gatito: los 11 GIF como miniaturas animadas.
  const mascotSelector = template === "gatito" && (
    <div className="mt-4">
      <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
        Animación del gatito
      </span>
      <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
        {MASCOT_ANIMATIONS.map((anim) => (
          <button
            key={anim.id}
            type="button"
            aria-pressed={mascotAnim === anim.id}
            onClick={() => setMascotAnim(anim.id)}
            className={`flex min-h-[76px] flex-col items-center justify-center gap-1 rounded-[14px] border px-1 py-2 transition-colors ${
              mascotAnim === anim.id
                ? "border-white bg-white/10"
                : "border-[var(--border-subtle)] hover:border-white/40"
            }`}
          >
            <img
              src={anim.gifSrc}
              alt=""
              width={48}
              height={48}
              draggable={false}
              style={{ imageRendering: "pixelated" }}
              className="h-12 w-12 object-contain select-none"
            />
            <span className="text-[10px] leading-none text-[var(--text-secondary)]">
              {anim.label}
            </span>
          </button>
        ))}
      </div>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-[var(--text-secondary)]">
        <span>{mascotRotate ? "Gatito rotando (cada 3 s)" : "Gatito fijo"}</span>
        <input type="checkbox" checked={mascotRotate} onChange={(e) => setMascotRotate(e.target.checked)} className="h-6 w-6 shrink-0 accent-white" />
      </label>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-[var(--text-secondary)]">
        <span>Onda fina bajo el gatito</span>
        <input
          type="checkbox"
          checked={showGatitoWave}
          onChange={(e) => setShowGatitoWave(e.target.checked)}
          className="h-6 w-6 shrink-0 accent-white"
        />
      </label>
    </div>
  );

  return (
    <>
      <audio
        ref={audioElRef}
        src={audioUrl ?? undefined}
        onLoadedMetadata={(e) => setAudioDuration(e.currentTarget.duration || 0)}
        className="hidden"
      />
      <input
        id="visuals-audio-input"
        type="file"
        accept="audio/*"
        className="hidden"
        onChange={(e) => handleAudioSelect(e.target.files?.[0])}
      />
      <input
        id="visuals-cover-input"
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleCoverSelect(e.target.files?.[0])}
      />

      {isMobile ? (
        <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-md flex-col bg-[var(--bg-canvas)] text-white">
          {/* Cabecera mínima: cerrar + título. Exportar vive en la barra inferior fija. */}
          <header className="flex items-center gap-2 px-3 pt-2">
            <button
              type="button"
              onClick={() => {
                stopPlayback();
                navigate(-1);
              }}
              aria-label="Cerrar"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/80 transition-colors active:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight">Nuevo visual</h1>
              <p className="truncate text-xs text-white/45">
                {MOBILE_TEMPLATES.find((t) => t.id === template)?.label} · 9:16 · {exportFps} FPS
              </p>
            </div>
          </header>

          {/* Preview protagonista: siempre montada y visible, sea cual sea el paso.
              Ancho limitado por alto (52dvh) para que quepan pestañas y barra inferior. */}
          <section className="flex justify-center px-4 pt-2" aria-label="Previsualización 9:16">
            <div className="relative aspect-[9/16] w-[min(84vw,320px,calc(52dvh*9/16))] overflow-hidden rounded-3xl border border-white/10 bg-black">
              <canvas
                ref={canvasRef}
                width={CANVAS_W}
                height={CANVAS_H}
                className="absolute inset-0 h-full w-full object-cover"
              />
              {layoutHandles}
              {moveMode && (
                <button
                  type="button"
                  onClick={() => setMoveMode(false)}
                  className="absolute right-2 bottom-2 z-30 flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-semibold text-black"
                >
                  Terminar
                </button>
              )}
              {!audioFile && !moveMode && (
                <p className="absolute inset-x-3 bottom-3 rounded-full bg-black/65 px-3 py-2 text-center text-xs font-medium text-white/90">
                  Elige un beat en el paso 1 para empezar
                </p>
              )}
            </div>
          </section>

          {/* Pasos: un panel cada vez, botones grandes */}
          <nav className="grid grid-cols-3 gap-2 px-4 pt-3" aria-label="Pasos del visual">
            {(
              [
                { id: "beat", label: audioFile ? "1 · Beat ✓" : "1 · Beat" },
                { id: "estilo", label: "2 · Estilo" },
                { id: "ajustes", label: "3 · Ajustes" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={mobileTab === tab.id}
                onClick={() => setMobileTab(tab.id)}
                className={`min-h-11 rounded-full text-sm font-semibold transition-colors ${
                  mobileTab === tab.id ? "bg-white text-black" : "bg-white/10 text-white/75 active:bg-white/20"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="flex-1 px-4 pt-4 pb-4">
            {mobileTab === "beat" && (
              <section className="space-y-4" aria-label="Paso 1: beat y recorte">
                {/* Fuente: proyecto de Beats */}
                <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-semibold">
                      <Disc3 className="h-4 w-4 text-white/60" />
                      Beat de tus proyectos
                    </span>
                    {loadingBeatSource && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-white/60">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Cargando…
                      </span>
                    )}
                  </div>
                  {beatProjects.length > 0 ? (
                    <div className="mt-3 space-y-2">
                      <select
                        aria-label="Proyecto de Beats"
                        value={selectedProjectId}
                        onChange={(e) => {
                          setSelectedProjectId(e.target.value);
                          setSelectedTrackId("");
                        }}
                        className="min-h-12 w-full rounded-xl border border-white/10 bg-[var(--bg-canvas)] px-3 text-base text-white focus:border-white/40 focus:outline-none"
                      >
                        <option value="">Selecciona carpeta / proyecto…</option>
                        {beatProjects.map((proj) => (
                          <option key={proj.id} value={proj.id}>
                            {proj.title} ({proj.track_count})
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Beat del proyecto"
                        value={selectedTrackId}
                        onChange={(e) => {
                          const nextTrackId = e.target.value;
                          setSelectedTrackId(nextTrackId);
                          const track = projectTracks.find((t) => t.id === nextTrackId);
                          const proj = beatProjects.find((p) => p.id === selectedProjectId);
                          const ver = track?.active_version;
                          if (!track || !ver) return;
                          const url =
                            ver.stream_url || (ver.drive_file_id ? getBeatVersionDownloadUrl(ver.id) : "");
                          if (!url) return;
                          void loadBeatPreset({
                            trackId: track.id,
                            projectId: selectedProjectId,
                            title: track.title,
                            audioUrl: url,
                            filename: ver.original_filename || `${track.title}.mp3`,
                            coverUrl: proj?.cover_url ?? null,
                          });
                        }}
                        disabled={!selectedProjectId || projectTracks.length === 0 || loadingBeatSource}
                        className="min-h-12 w-full rounded-xl border border-white/10 bg-[var(--bg-canvas)] px-3 text-base text-white focus:border-white/40 focus:outline-none disabled:opacity-45"
                      >
                        <option value="">
                          {selectedProjectId
                            ? projectTracks.length > 0
                              ? "Selecciona beat…"
                              : "Sin beats en este proyecto"
                            : "Primero elige un proyecto"}
                        </option>
                        {projectTracks.map((tr) => (
                          <option key={tr.id} value={tr.id}>
                            {tr.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm text-white/50">
                      No hay proyectos en Beats todavía. Carga un beat externo abajo.
                    </p>
                  )}
                  {beatSourceError && (
                    <p className="mt-2 text-sm text-[var(--untitled-red)]">{beatSourceError}</p>
                  )}
                </div>

                {/* Fuente: archivo externo + portada */}
                <div className="grid grid-cols-2 gap-2.5">
                  <label
                    htmlFor="visuals-audio-input"
                    className="flex min-h-16 cursor-pointer items-center gap-2.5 rounded-2xl border border-white/10 bg-[var(--bg-surface)] px-3 py-3 active:bg-white/5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
                      <Music className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {audioFile ? audioFile.name : "Beat externo"}
                      </span>
                      <span className="block text-xs text-white/45">MP3, WAV, FLAC</span>
                    </span>
                  </label>
                  <label
                    htmlFor="visuals-cover-input"
                    className="flex min-h-16 cursor-pointer items-center gap-2.5 rounded-2xl border border-white/10 bg-[var(--bg-surface)] px-3 py-3 active:bg-white/5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
                      <ImageIcon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {coverImg ? "Portada lista" : "Portada (opc.)"}
                      </span>
                      <span className="block text-xs text-white/45">PNG, JPG, WebP</span>
                    </span>
                  </label>
                </div>

                {/* Recorte: duración + onda arrastrable con tiradores de 44px */}
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Recorte</h2>
                    <span className="font-mono text-sm text-white/70 tabular-nums">
                      {formatTimecodeShort(startOffset)} – {formatTimecodeShort(endSec)} ·{" "}
                      {Math.round(endSec - startOffset)}s
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Duración del clip">
                    {[15, 30, 60].map((dur) => (
                      <button
                        key={dur}
                        type="button"
                        aria-pressed={Math.round(clipDuration) === dur}
                        onClick={() => setClipDuration(dur)}
                        className={`min-h-11 rounded-full font-mono text-sm font-semibold transition-colors ${
                          Math.round(clipDuration) === dur
                            ? "bg-white text-black"
                            : "bg-white/10 text-white/70 active:bg-white/20"
                        }`}
                      >
                        {dur}s
                      </button>
                    ))}
                  </div>
                  <div
                    ref={mobileWaveRef}
                    role="slider"
                    aria-label="Selector de recorte sobre la onda"
                    aria-valuemin={0}
                    aria-valuemax={Math.max(0, Math.round(audioDuration))}
                    aria-valuenow={Math.round(startOffset)}
                    onPointerDown={(e) => {
                      if (!audioDuration) return;
                      dragModeRef.current = "move";
                      draggingWaveRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      updateRangeFromPointer(e.clientX, e.currentTarget, "move");
                    }}
                    onPointerMove={(e) => {
                      if (!draggingWaveRef.current || !audioDuration) return;
                      updateRangeFromPointer(e.clientX, e.currentTarget);
                    }}
                    onPointerUp={(e) => {
                      draggingWaveRef.current = false;
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onPointerCancel={() => {
                      draggingWaveRef.current = false;
                    }}
                    className={`relative mt-2 flex h-20 w-full touch-none items-center overflow-hidden rounded-2xl bg-[var(--bg-surface)] px-1 select-none ${
                      audioDuration ? "" : "opacity-45"
                    }`}
                  >
                    <div className="flex h-12 w-full items-center justify-between gap-[2px]">
                      {(waveformPeaks.length > 0
                        ? waveformPeaks
                        : Array.from({ length: 64 }, (_, i) => 0.2 + 0.4 * Math.abs(Math.sin(i * 0.45)))
                      ).map((peak, idx) => (
                        <span
                          key={idx}
                          style={{ height: `${Math.max(14, Math.round(peak * 100))}%` }}
                          className="w-[2px] flex-1 rounded-full bg-white/45"
                        />
                      ))}
                    </div>
                    {audioDuration > 0 && (
                      <>
                        <div
                          className="pointer-events-none absolute inset-y-0 left-0 bg-black/55"
                          style={{ width: `${startPct}%` }}
                        />
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
                          style={{ width: `${Math.max(0, 100 - startPct - windowWidthPct)}%` }}
                        />
                        <div
                          className="pointer-events-none absolute inset-y-1 rounded-[12px] border-2 border-white"
                          style={{ left: `${startPct}%`, width: `${Math.max(6, windowWidthPct)}%` }}
                        />
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragModeRef.current = "start";
                            draggingWaveRef.current = true;
                            mobileWaveRef.current?.setPointerCapture(e.pointerId);
                          }}
                          aria-label="Ajustar inicio del recorte"
                          style={{ left: `calc(${startPct}% - 22px)` }}
                          className="absolute inset-y-0 z-20 flex w-11 cursor-ew-resize touch-none items-center justify-center"
                        >
                          <span className="h-10 w-1.5 rounded-full bg-white shadow" />
                        </div>
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragModeRef.current = "end";
                            draggingWaveRef.current = true;
                            mobileWaveRef.current?.setPointerCapture(e.pointerId);
                          }}
                          aria-label="Ajustar fin del recorte"
                          style={{
                            left: `calc(${Math.min(100, startPct + Math.max(6, windowWidthPct))}% - 22px)`,
                          }}
                          className="absolute inset-y-0 z-20 flex w-11 cursor-ew-resize touch-none items-center justify-center"
                        >
                          <span className="h-10 w-1.5 rounded-full bg-white shadow" />
                        </div>
                        <div
                          className="pointer-events-none absolute inset-y-1 z-10 w-[2px] rounded-full bg-white"
                          style={{ left: `${playheadPct}%` }}
                        />
                      </>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-white/45">
                    {decodingPeaks
                      ? "Analizando la onda…"
                      : audioDuration
                        ? "Arrastra la ventana o sus bordes para elegir el trozo."
                        : "La onda aparecerá al cargar un beat."}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!audioFile}
                  onClick={() => setMobileTab("estilo")}
                  className="min-h-12 w-full rounded-full bg-white text-base font-semibold text-black transition-opacity disabled:opacity-35"
                >
                  {audioFile ? "Siguiente: estilo →" : "Elige un beat para seguir"}
                </button>
              </section>
            )}

            {mobileTab === "estilo" && (
              <section className="space-y-4" aria-label="Paso 2: estilo">
                <div>
                  <h2 className="text-sm font-semibold">Plantilla</h2>
                  <div className="-mx-4 mt-2 flex snap-x gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {MOBILE_TEMPLATES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={template === item.id}
                        onClick={() => setTemplate(item.id)}
                        className={`min-h-11 shrink-0 snap-start rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors ${
                          template === item.id
                            ? "bg-white text-black"
                            : "bg-white/10 text-white/75 active:bg-white/20"
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {template === "gatito" && mascotSelector}

                {(template === "untitled-light" || template === "untitled-dark") && (
                  <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm text-white/80">
                    <span>Portada dentro de la onda</span>
                    <input
                      type="checkbox"
                      checked={showCoverInWave}
                      onChange={(e) => setShowCoverInWave(e.target.checked)}
                      className="h-6 w-6 shrink-0 accent-white"
                    />
                  </label>
                )}

                <div className="space-y-3">
                  <div>
                    <label htmlFor="visuals-title-mobile" className="mb-1.5 block text-sm text-white/60">
                      Título en pantalla
                    </label>
                    <input
                      id="visuals-title-mobile"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="min-h-12 w-full rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 text-base text-white focus:border-white/40 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="visuals-handle-mobile" className="mb-1.5 block text-sm text-white/60">
                      Firma / @handle
                    </label>
                    <input
                      id="visuals-handle-mobile"
                      type="text"
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                      className="min-h-12 w-full rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 text-base text-white focus:border-white/40 focus:outline-none"
                    />
                  </div>
                </div>

                <p className="text-center text-xs text-white/45">
                  Cuando te guste, pulsa Exportar MP4 abajo. Lo fino está en Ajustes.
                </p>
              </section>
            )}

            {mobileTab === "ajustes" && (
              <section className="space-y-5" aria-label="Paso 3: ajustes finos">
                <div>
                  <label htmlFor="visuals-font-mobile" className="mb-1.5 block text-sm font-semibold">
                    Tipografía
                  </label>
                  <select
                    id="visuals-font-mobile"
                    value={fontPreset}
                    onChange={(e) => setFontPreset(e.target.value as FontPresetId)}
                    className="min-h-12 w-full rounded-xl border border-white/10 bg-[var(--bg-surface)] px-3 text-base text-white focus:border-white/40 focus:outline-none"
                  >
                    {FONT_PRESETS.map((fp) => (
                      <option key={fp.id} value={fp.id}>
                        {fp.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <h2 className="text-sm font-semibold">Calidad del MP4</h2>
                  <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="FPS de exportación">
                    {([30, 60] as ExportFps[]).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        aria-pressed={exportFps === fps}
                        onClick={() => setExportFps(fps)}
                        className={`min-h-11 rounded-full font-mono text-sm font-semibold transition-colors ${
                          exportFps === fps ? "bg-white text-black" : "bg-white/10 text-white/70 active:bg-white/20"
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <h2 className="text-sm font-semibold">Color de onda / acento</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-label={`Color de onda: ${preset.label}`}
                        aria-pressed={customAccent === preset.hex}
                        onClick={() => setCustomAccent(preset.hex)}
                        style={preset.hex ? { backgroundColor: preset.hex } : undefined}
                        className={`flex min-h-11 min-w-11 items-center justify-center rounded-full border-2 px-3 text-xs font-semibold ${
                          customAccent === preset.hex ? "border-white" : "border-white/20"
                        } ${preset.hex ? "text-black/70" : "bg-white/10 text-white"}`}
                      >
                        {preset.hex ? "" : "Auto"}
                      </button>
                    ))}
                    <input
                      type="color"
                      aria-label="Color de onda personalizado"
                      value={customAccent || "#f5c518"}
                      onChange={(e) => setCustomAccent(e.target.value)}
                      className="h-11 w-11 cursor-pointer rounded-full border border-white/20 bg-transparent p-1"
                    />
                  </div>
                </div>

                <div>
                  <h2 className="text-sm font-semibold">Color de fondo</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {BG_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-label={`Color de fondo: ${preset.label}`}
                        aria-pressed={customBg === preset.hex}
                        onClick={() => setCustomBg(preset.hex)}
                        style={preset.hex ? { backgroundColor: preset.hex } : undefined}
                        className={`flex min-h-11 min-w-11 items-center justify-center rounded-full border-2 px-3 text-xs font-semibold ${
                          customBg === preset.hex ? "border-white" : "border-white/20"
                        } ${preset.hex ? "text-black/0" : "bg-white/10 text-white"}`}
                      >
                        {preset.hex ? "·" : "Auto"}
                      </button>
                    ))}
                    <input
                      type="color"
                      aria-label="Color de fondo personalizado"
                      value={customBg || "#121215"}
                      onChange={(e) => setCustomBg(e.target.value)}
                      className="h-11 w-11 cursor-pointer rounded-full border border-white/20 bg-transparent p-1"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold">Reactividad</span>
                    <span className="font-mono text-white/70 tabular-nums">{intensity.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Reactividad"
                    min={0.4}
                    max={1.8}
                    step={0.1}
                    value={intensity}
                    onChange={(e) => setIntensity(Number(e.target.value))}
                    className="h-11 w-full cursor-pointer accent-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-semibold">Grosor de trazo</span>
                    <span className="font-mono text-white/70 tabular-nums">{strokeScale.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Grosor de trazo"
                    min={0.6}
                    max={1.6}
                    step={0.1}
                    value={strokeScale}
                    onChange={(e) => setStrokeScale(Number(e.target.value))}
                    className="h-11 w-full cursor-pointer accent-white"
                  />
                </div>

                <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[var(--bg-surface)] px-3.5">
                  <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>Minutero</span>
                    <input
                      type="checkbox"
                      checked={showTimecode}
                      onChange={(e) => setShowTimecode(e.target.checked)}
                      className="h-6 w-6 shrink-0 accent-white"
                    />
                  </label>
                  <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>Marca de agua</span>
                    <input
                      type="checkbox"
                      checked={showWatermark}
                      onChange={(e) => setShowWatermark(e.target.checked)}
                      className="h-6 w-6 shrink-0 accent-white"
                    />
                  </label>
                  <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>Portada en onda</span>
                    <input
                      type="checkbox"
                      checked={showCoverInWave}
                      onChange={(e) => setShowCoverInWave(e.target.checked)}
                      className="h-6 w-6 shrink-0 accent-white"
                    />
                  </label>
                </div>

                {layoutPanel}

                <button
                  type="button"
                  onClick={() => {
                    setCustomAccent("");
                    setCustomBg("");
                    setIntensity(1.0);
                    setStrokeScale(1.0);
                    setShowCoverInWave(false);
                    setShowTimecode(true);
                    setShowWatermark(true);
                    setFontPreset("untitled");
                  }}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 text-sm font-medium text-white/80 active:bg-white/10"
                >
                  <RotateCcw className="h-4 w-4" />
                  Restablecer ajustes
                </button>
              </section>
            )}

            {(isExporting || exportNote) && (
              <div className="mt-4">
                {isExporting ? (
                  <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] px-3.5 py-3">
                    <div className="flex items-center justify-between text-sm text-white/85">
                      <span>{exportStage || "Generando MP4…"}</span>
                      <span className="font-mono tabular-nums">{Math.round(exportProgress)}%</span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full bg-white transition-all duration-150"
                        style={{ width: `${exportProgress}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  exportNote && <AlertBanner tone={exportNote.tone}>{exportNote.text}</AlertBanner>
                )}
              </div>
            )}
          </div>

          {/* Barra inferior fija: previsualizar y exportar siempre al alcance del pulgar.
              El offset la deja por encima de la barra de navegación flotante del
              shell (.yt-tabbar: ~58px de alto + max(10px, safe-area) de margen),
              que si no la taparía (z-40). */}
          <footer className="sticky bottom-[calc(72px+max(10px,env(safe-area-inset-bottom)))] z-30 border-t border-white/10 bg-[var(--bg-canvas)]/95 px-4 pt-3 pb-3 backdrop-blur">
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => void togglePreview()}
                disabled={!audioUrl || isExporting}
                className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 text-base font-semibold text-white transition-opacity disabled:opacity-35"
              >
                {isPreviewing ? <Square className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                {isPreviewing ? "Detener" : "Escuchar"}
              </button>
              <button
                type="button"
                onClick={() => void exportReelVideo()}
                disabled={!audioFile || isExporting}
                className="flex min-h-14 flex-[1.35] items-center justify-center gap-2 rounded-full bg-white text-base font-semibold text-black transition-opacity disabled:opacity-35"
              >
                {isExporting ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Download className="h-5 w-5" />
                )}
                {isExporting ? `Exportando ${Math.round(exportProgress)}%` : "Exportar MP4"}
              </button>
            </div>
            {!audioFile && (
              <p className="pt-2 text-center text-xs text-white/45">
                Elige un beat en el paso 1 para poder exportar
              </p>
            )}
          </footer>
        </main>
      ) : (
        <main className="yt-enter mx-auto max-w-6xl px-4 pt-4 pb-10 sm:px-6">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <CatMascot variant="ovillo" size={64} />
              <div>
                <div className="yt-eyebrow">Exportador local · 9:16</div>
                <h1 className="yt-h1 mt-1">Visuales para Reels</h1>
                <p className="yt-sub mt-1">
                  Vídeos verticales 9:16 ({exportFps} FPS) listos para descargar en .mp4
                </p>
              </div>
            </div>
            <EngineBadge mode="local" />
          </header>

          {/* Split View: Controles a la izquierda, Lienzo 9:16 empotrado a la derecha */}
          <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_380px]">
            <SurfaceCard padding="lg" className="space-y-6">
              {/* Paso 1. Beat: fuentes y recorte */}
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  1 · Beat
                </h2>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label
                    htmlFor="visuals-audio-input"
                    className="oled-well flex cursor-pointer items-center gap-3 rounded-[16px] p-3.5 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <span className="studio-control flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--accent)]">
                      <Music className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {audioFile ? audioFile.name : "Seleccionar Beat / Master"}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">WAV, FLAC, MP3 o AIFF</p>
                    </div>
                  </label>

                  <label
                    htmlFor="visuals-cover-input"
                    className="oled-well flex cursor-pointer items-center gap-3 rounded-[16px] p-3.5 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <span className="studio-control flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)]">
                      <ImageIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {coverImg ? "Portada cargada" : "Portada cuadrada (opcional)"}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">PNG, JPG o WebP</p>
                    </div>
                  </label>
                </div>

                {beatProjects.length > 0 && (
              <div className="mt-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                    <Disc3 className="h-3.5 w-3.5 text-[var(--accent)]" />
                    O elegir un beat subido en Beats
                  </span>
                  {loadingBeatSource && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Cargando audio...
                    </span>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label="Proyecto de Beats"
                    value={selectedProjectId}
                    onChange={(e) => {
                      setSelectedProjectId(e.target.value);
                      setSelectedTrackId("");
                    }}
                    className="h-9 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  >
                    {beatProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.title} ({proj.track_count})
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Beat del proyecto"
                    value={selectedTrackId}
                    disabled={loadingBeatSource || projectTracks.length === 0}
                    onChange={(e) => {
                      const trackId = e.target.value;
                      setSelectedTrackId(trackId);
                      const track = projectTracks.find((t) => t.id === trackId);
                      const proj = beatProjects.find((p) => p.id === selectedProjectId);
                      const ver = track?.active_version;
                      if (!track || !ver) return;
                      const url = ver.stream_url || (ver.drive_file_id ? getBeatVersionDownloadUrl(ver.id) : "");
                      if (!url) return;
                      void loadBeatPreset({
                        trackId: track.id,
                        projectId: selectedProjectId,
                        title: track.title,
                        audioUrl: url,
                        filename: ver.original_filename || `${track.title}.mp3`,
                        coverUrl: proj?.cover_url ?? null,
                      });
                    }}
                    className="h-9 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)] disabled:opacity-50"
                  >
                    <option value="">
                      {projectTracks.length === 0 ? "Sin pistas listas" : "Seleccionar beat..."}
                    </option>
                    {projectTracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                        {t.bpm ? ` • ${t.bpm} BPM` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                {beatSourceError && (
                  <p className="mt-2 text-[11px] text-[var(--untitled-red)]">{beatSourceError}</p>
                )}
              </div>
            )}
          </div>

          {/* Paso 1 (cont.). Recorte temporal viendo la onda real */}
          <div className="border-t border-[var(--border-subtle)] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Recorte del clip
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <OledDisplay className="flex items-center gap-1 p-1">
                  {[15, 30, 60].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setClipDuration(sec)}
                      className={`h-7 rounded-full px-3 font-mono text-xs font-medium tabular-nums transition-colors ${
                        Math.round(clipDuration) === sec
                          ? "studio-control text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </OledDisplay>
              </div>
            </div>

            <OledDisplay className="mt-3 space-y-2.5 p-3.5">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {decodingPeaks ? "ANALIZANDO ONDA..." : "ARRASTRA LA ONDA O LOS BORDES"}
                </span>
                <span className="tabular-nums text-[var(--text-primary)]">
                  {formatTimecodeShort(startOffset)} – {formatTimecodeShort(endSec)} (
                  {Math.round(endSec - startOffset)}s) / {formatTimecodeShort(audioDuration)}
                </span>
              </div>

              <div
                ref={desktopWaveRef}
                role="slider"
                aria-label="Selector visual de recorte sobre la onda"
                aria-valuemin={0}
                aria-valuemax={Math.max(0, Math.round(audioDuration))}
                aria-valuenow={Math.round(startOffset)}
                tabIndex={0}
                onPointerDown={(e) => {
                  if (!audioUrl) return;
                  dragModeRef.current = "move";
                  draggingWaveRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  updateRangeFromPointer(e.clientX, e.currentTarget, "move");
                }}
                onPointerMove={(e) => {
                  if (!draggingWaveRef.current || !audioUrl) return;
                  updateRangeFromPointer(e.clientX, e.currentTarget);
                }}
                onPointerUp={(e) => {
                  draggingWaveRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                onPointerCancel={() => {
                  draggingWaveRef.current = false;
                }}
                className={`relative flex h-16 items-center gap-[2px] overflow-hidden rounded-[12px] bg-black/35 px-1.5 select-none ${
                  audioUrl ? "cursor-grab active:cursor-grabbing" : "opacity-45"
                }`}
              >
                {/* Ventana seleccionada [startOffset .. endSec] con tiradores izquierdo/derecho */}
                {audioDuration > 0 && (
                  <>
                    <div
                      className="pointer-events-none absolute inset-y-0 border-x-2 border-[var(--accent)] bg-[var(--accent)]/15 transition-[left,width] duration-75"
                      style={{
                        left: `${startPct}%`,
                        width: `${Math.max(2, windowWidthPct)}%`,
                      }}
                    />
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragModeRef.current = "start";
                        draggingWaveRef.current = true;
                        desktopWaveRef.current?.setPointerCapture(e.pointerId);
                      }}
                      title="Ajustar inicio"
                      style={{ left: `calc(${startPct}% - 8px)` }}
                      className="absolute inset-y-0 z-20 flex w-4 cursor-ew-resize items-center justify-center"
                    >
                      <span className="h-8 w-1 rounded-full bg-[var(--accent)] shadow" />
                    </div>
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragModeRef.current = "end";
                        draggingWaveRef.current = true;
                        desktopWaveRef.current?.setPointerCapture(e.pointerId);
                      }}
                      title="Ajustar fin"
                      style={{
                        left: `calc(${Math.min(100, startPct + Math.max(2, windowWidthPct))}% - 8px)`,
                      }}
                      className="absolute inset-y-0 z-20 flex w-4 cursor-ew-resize items-center justify-center"
                    >
                      <span className="h-8 w-1 rounded-full bg-[var(--accent)] shadow" />
                    </div>
                  </>
                )}

                {(waveformPeaks.length > 0
                  ? waveformPeaks
                  : Array.from({ length: 84 }, (_, i) => 0.2 + ((i * 17) % 65) / 100)
                ).map((amp, idx, arr) => {
                  const barPct = ((idx + 0.5) / arr.length) * 100;
                  const inside =
                    audioDuration > 0 && barPct >= startPct && barPct <= startPct + windowWidthPct;
                  return (
                    <span
                      key={idx}
                      style={{ height: `${Math.max(12, Math.round(amp * 88))}%` }}
                      className={`relative z-10 flex-1 rounded-full transition-colors ${
                        inside ? "bg-[var(--accent)]" : "bg-white/20"
                      }`}
                    />
                  );
                })}
              </div>
            </OledDisplay>
          </div>

          {/* Paso 2. Estilo / animación */}
          <div className="border-t border-[var(--border-subtle)] pt-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                2 · Estilo / animación
              </h2>
              {(customAccent ||
                customBg ||
                intensity !== 1 ||
                strokeScale !== 1 ||
                showCoverInWave ||
                !showTimecode ||
                !showWatermark ||
                fontPreset !== "jetbrains") && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomAccent("");
                    setCustomBg("");
                    setIntensity(1.0);
                    setStrokeScale(1.0);
                    setShowCoverInWave(false);
                    setShowTimecode(true);
                    setShowWatermark(true);
                    setFontPreset("jetbrains");
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restablecer
                </button>
              )}
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Input
                id="visuals-title-input"
                label="Título en pantalla"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Input
                id="visuals-handle-input"
                label="Firma / @handle"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
            </div>

            <div className="mt-4">
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                Plantilla visual
              </span>
              <OledDisplay className="flex flex-wrap gap-1 p-1">
                {(
                  [
                    { id: "gatito", label: "Gatito" },
                    { id: "punto", label: "Punto" },
                    { id: "linea", label: "Línea" },
                    { id: "tipografia", label: "Tipografía" },
                    { id: "pasos", label: "Pasos" },
                    { id: "untitled-light", label: "Onda Claro" },
                    { id: "untitled-dark", label: "Onda Oscuro" },
                    { id: "untitled-player", label: "Desplegable" },
                    { id: "aura-side", label: "Aura & Ondas" },
                    { id: "minimal", label: "Minimalista" },
                    { id: "preview-movil", label: "Preview Móvil" },
                  ] as const
                ).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplate(tpl.id)}
                    className={`h-8 rounded-full px-3 text-xs font-medium transition-colors ${
                      template === tpl.id
                        ? "studio-control text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tpl.label}
                  </button>
                ))}
              </OledDisplay>
            </div>

            {mascotSelector}

            {/* Ajustes finos: escondidos tras «Ajustes» */}
            <button
              type="button"
              onClick={() => setDesktopSettingsOpen((v) => !v)}
              aria-expanded={desktopSettingsOpen}
              className="mt-4 flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 px-3.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Ajustes
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {desktopSettingsOpen ? "Ocultar" : "Abrir"}
              </span>
            </button>
            {desktopSettingsOpen && (
            <div className="mt-3 grid gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 p-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <span className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Tipografía minimalista
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {FONT_PRESETS.map((fp) => (
                    <button
                      key={fp.id}
                      type="button"
                      onClick={() => setFontPreset(fp.id)}
                      style={{ fontFamily: fp.family }}
                      className={`h-7 rounded-full border px-2.5 text-xs transition-colors ${
                        fontPreset === fp.id
                          ? "border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {fp.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">{layoutPanel}</div>

              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Color de onda / acento
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {ACCENT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setCustomAccent(preset.hex)}
                      title={preset.label}
                      className={`h-6 rounded-full border px-2 text-[10px] font-medium transition-colors ${
                        customAccent === preset.hex
                          ? "border-[var(--accent)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                      style={
                        preset.hex
                          ? { backgroundColor: preset.hex, color: "#1a1a1a" }
                          : undefined
                      }
                    >
                      {preset.hex ? "" : "Auto"}
                    </button>
                  ))}
                  <input
                    type="color"
                    aria-label="Color de onda personalizado"
                    value={customAccent || "#f5c518"}
                    onChange={(e) => setCustomAccent(e.target.value)}
                    className="h-6 w-7 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Color de fondo
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BG_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setCustomBg(preset.hex)}
                      title={preset.label}
                      className={`h-6 rounded-full border px-2 text-[10px] font-medium transition-colors ${
                        customBg === preset.hex
                          ? "border-[var(--accent)] text-[var(--text-primary)]"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                      style={preset.hex ? { backgroundColor: preset.hex } : undefined}
                    >
                      {preset.hex ? "" : "Auto"}
                    </button>
                  ))}
                  <input
                    type="color"
                    aria-label="Color de fondo personalizado"
                    value={customBg || "#121215"}
                    onChange={(e) => setCustomBg(e.target.value)}
                    className="h-6 w-7 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Reactividad</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {intensity.toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.4}
                  max={1.8}
                  step={0.1}
                  value={intensity}
                  onChange={(e) => setIntensity(Number(e.target.value))}
                  className="mt-1.5 w-full cursor-pointer accent-[#f5c518]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Grosor de trazo</span>
                  <span className="font-mono tabular-nums text-[var(--text-primary)]">
                    {strokeScale.toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.1}
                  value={strokeScale}
                  onChange={(e) => setStrokeScale(Number(e.target.value))}
                  className="mt-1.5 w-full cursor-pointer accent-[#f5c518]"
                />
              </div>

              <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Mostrar cronómetro</span>
                <input
                  type="checkbox"
                  checked={showTimecode}
                  onChange={(e) => setShowTimecode(e.target.checked)}
                  className="accent-[#f5c518]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Mostrar marca de agua</span>
                <input
                  type="checkbox"
                  checked={showWatermark}
                  onChange={(e) => setShowWatermark(e.target.checked)}
                  className="accent-[#f5c518]"
                />
              </label>

              {(template === "untitled-light" || template === "untitled-dark") && (
                <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Incluir portada en onda</span>
                  <input
                    type="checkbox"
                    checked={showCoverInWave}
                    onChange={(e) => setShowCoverInWave(e.target.checked)}
                    className="accent-[#f5c518]"
                  />
                </label>
              )}
            </div>
            )}
          </div>

          {/* Paso 3. Exportar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              3 · Exportar
            </h2>
            <div className="flex flex-wrap items-center justify-end gap-2">
            <OledDisplay className="flex items-center gap-1 p-1">
              {([30, 60] as ExportFps[]).map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => setExportFps(fps)}
                  className={`h-7 rounded-full px-2.5 font-mono text-xs font-medium tabular-nums transition-colors ${
                    exportFps === fps
                      ? "studio-control text-[var(--accent)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {fps} FPS
                </button>
              ))}
            </OledDisplay>
            <Button
              id="visuals-preview-btn"
              variant="secondary"
              disabled={!audioUrl || isExporting}
              onClick={() => void togglePreview()}
              leftIcon={
                isPreviewing ? (
                  <Square className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )
              }
            >
              {isPreviewing ? "Detener" : "Previsualizar"}
            </Button>

            <Button
              id="visuals-export-btn"
              variant="primary"
              disabled={!audioUrl || isExporting}
              loading={isExporting}
              onClick={() => void exportReelVideo()}
              leftIcon={<Download className="h-3.5 w-3.5" />}
            >
              {isExporting ? `MP4 ${exportProgress}%` : "Exportar MP4 9:16"}
            </Button>
            </div>
          </div>

          {isExporting && (
            <OledDisplay className="space-y-2 p-3.5">
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="text-[var(--accent)]">{exportStage || "Generando MP4..."}</span>
                <span className="tabular-nums text-[var(--text-primary)]">{exportProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{ width: `${exportProgress}%` }}
                />
              </div>
            </OledDisplay>
          )}

          {exportNote && <AlertBanner tone={exportNote.tone}>{exportNote.text}</AlertBanner>}
        </SurfaceCard>

        {/* Visor de previsualización 9:16 empotrado en chasis OLED */}
        <SurfaceCard padding="md" className="flex flex-col items-center">
          <div className="mb-3 flex w-full items-center justify-between gap-2 font-mono text-[11px] text-[var(--text-muted)]">
            <span>MONITOR 9:16</span>
            <button
              type="button"
              onClick={() => setMoveMode((v) => !v)}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2 font-sans text-[10px] font-semibold ${
                moveMode ? "bg-[#f5c518] text-black" : "bg-white/10 text-white hover:bg-white/20"
              }`}
            >
              <Move className="h-3 w-3" />
              Mover
            </button>
            <span>1080×1920 • {exportFps} FPS</span>
          </div>

          <OledDisplay className="relative aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-xl p-1.5">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              className="h-full w-full rounded-[16px] object-contain"
            />
            {layoutHandles}
          </OledDisplay>
        </SurfaceCard>
      </div>
    </main>
      )}
    </>
  );
}
