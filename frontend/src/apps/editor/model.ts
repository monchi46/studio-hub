import type { MascotVariant } from "../../core/ui/CatMascot";

export type AspectRatio = "9:16" | "4:5" | "1:1" | "16:9";
export type MediaKind = "video" | "image" | "audio";
export type TrackKind = "text" | "effect" | "video" | "audio";
export type FitMode = "fill" | "fit";
export type BgMode = "black" | "blur";
export type EffectKind =
  | "none"
  | "bw"
  | "warm"
  | "cool"
  | "contrast"
  | "vintage"
  | "datamosh"
  | "tracking"
  | "mirror"
  | "thermal"
  | "kaleidoscope"
  | "neon-edge"
  | "ascii"
  | "liquid"
  | "feedback"
  | "pixel-sort"
  | "point-cloud"
  | "slit-scan"
  | "pixel-person"
  | "person-mask"
  | "depth"
  | "gross-clip"
  | "adjustment";

export type ClipAnimKind =
  | "none"
  | "fade"
  | "slide-up"
  | "slide-down"
  | "slide-left"
  | "slide-right"
  | "zoom-in"
  | "zoom-out"
  | "pop";

export type MaskShape = "none" | "circle" | "rect" | "split-h" | "split-v";
export type PersonMaskFillKind =
  | "tv-static"
  | "liquid-chrome"
  | "galaxy"
  | "matrix"
  | "plasma"
  | "grid-3d"
  | "solid"
  | "media";
export type PersonMaskBlendMode = "source-over" | "screen" | "overlay";
export type TransitionKind = "none" | "fade" | "dip-black" | "zoom" | "datamosh";
export type MotionKind = "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right";
export type TextSize = "sm" | "md" | "lg";
export type TextPos = "top" | "center" | "bottom";
export type TrackingDetectMode = "movement" | "contrast" | "bright" | "dark";
export type TrackingInsideMode = "none" | "invert" | "threshold" | "zoom";
export type TrackingBgMode = "original" | "gray" | "dim";
export type TrackingLabelMode = "id-xy" | "id" | "none";
export type TrackingLinkMode = "none" | "nearest" | "two" | "all";
export type DatamoshTimelineMode = "stretch" | "glide" | "break" | "melt";
export type DatamoshRegion =
  | "full"
  | "subject"
  | "background"
  | "top"
  | "bottom"
  | "center"
  | "left"
  | "right";
export type DatamoshCutMode = "off" | "everyN" | "auto" | "manual";
export type GrossClipMode = "stutter" | "halftime" | "scratch" | "freeze" | "gate";
export type GrossClipTimeSlot =
  | "off"
  | "halftime"
  | "stutter"
  | "beat1x4"
  | "tapestop"
  | "tapestart"
  | "freeze4"
  | "freezedown"
  | "shuffle"
  | "scratch";
export type GrossClipGateSlot =
  | "off"
  | "eighth"
  | "sixteenth"
  | "offbeat"
  | "beats13"
  | "tranceA"
  | "black4";

export type BlendMode =
  | "source-over"
  | "screen"
  | "multiply"
  | "overlay"
  | "lighten"
  | "difference";

export type SpeedCurvePreset =
  | "none"
  | "montage"
  | "hero"
  | "bullet"
  | "jump-cut"
  | "flash-in"
  | "flash-out";

export type KeyframeEasing = "linear" | "ease";

export function makeId(prefix = "id"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

export interface EffectKeyframe {
  /** Tiempo relativo dentro del clip (segundos) */
  time: number;
  intensity: number; // 0..100
  paramB?: number; // 0..100
}

export interface TransformKeyframe {
  /** Tiempo relativo dentro del clip (segundos) */
  time: number;
  posX: number;
  posY: number;
  scale: number;
  rotation: number;
  opacity: number;
  easing?: KeyframeEasing;
}

export interface TimelineMarker {
  id: string;
  time: number;
  label?: string;
  color?: string;
}

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  duration: number; // seconds (default 4 for images)
  width?: number;
  height?: number;
  thumbDataUrl?: string;
  /** Tira de fotogramas para mostrar preview real en los clips de la línea de tiempo */
  filmstrip?: string[];
  waveform?: number[]; // normalized 0..1 peaks
  sizeBytes?: number;
  source?: "device" | "beats" | "pinterest";
  beatMeta?: BeatOverlayMeta;
  /** Assets internos (como MP4 invertidos de un clip) ocultos en la biblioteca de Medios */
  internal?: boolean;
}

export interface BeatOverlayMeta {
  title: string;
  authorHandle: string; // e.g. "808monchi"
  collaborators: string[];
  bpm?: number | null;
  musicalKey?: string | null;
}

export interface TimelineClip {
  id: string;
  track: TrackKind;
  /** Canal libre en la línea de tiempo (0, 1, 2...); cualquier tipo de elemento puede ir en su propio canal */
  lane?: number;
  /** Índice de capa para multipista de vídeo (0 = V1 base, 1 = V2 overlay, 2 = V3...) */
  trackIndex?: number;
  mediaId?: string; // undefined for text/effect clips
  /** Referencias para alternar Reversa en escritorio sin duplicar MP4 ni perder el original */
  originalMediaId?: string;
  originalTrimStart?: number;
  originalSourceDuration?: number;
  reversedMediaId?: string;
  reversedRangeKey?: string;
  /** Desactivar temporalmente un clip sin borrarlo (CapCut V) */
  disabled?: boolean;
  /** Agrupación lógica de clips (CapCut Ctrl+G) */
  groupId?: string;
  /** Clip compuesto (CapCut Alt+G) */
  compoundId?: string;
  compoundLabel?: string;
  /** Fotograma congelado (Freeze Frame) */
  isFreezeFrame?: boolean;
  label: string;
  start: number; // seconds on timeline
  duration: number; // seconds on timeline (after speed)
  trimStart: number; // offset inside source media (seconds)
  sourceDuration: number; // full source media duration
  /** Velocidad continua (0.1× .. 10×) */
  speed: number;
  speedCurve?: SpeedCurvePreset;
  reversed: boolean;
  volume: number; // 0..1.5 (1 = 100%)
  muted?: boolean;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  fitMode: FitMode;
  bgMode: BgMode;
  blendMode?: BlendMode;
  effect: EffectKind;
  transitionIn: TransitionKind;
  motion?: MotionKind;
  /** Espejo horizontal / vertical */
  flipX?: boolean;
  flipY?: boolean;
  /** Recorte de bordes en porcentaje (0..45) */
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
  /** Animaciones de entrada y salida (vídeo y texto) */
  animIn?: ClipAnimKind;
  animInDur?: number;
  animOut?: ClipAnimKind;
  animOutDur?: number;
  /** Máscara geométrica (vídeo) */
  maskShape?: MaskShape;
  maskSize?: number; // 10..100
  maskFeather?: number; // 0..50
  maskInvert?: boolean;
  /** Transformación interactiva sobre el reproductor (en fracción normalizada del canvas) */
  posX?: number; // -1..1 (0 = centrado)
  posY?: number; // -1..1 (0 = centrado)
  scale?: number; // 0.15..3 (default 1)
  rotation?: number; // grados -180..180
  opacity?: number; // 0..1 (default 1)
  transformKeyframes?: TransformKeyframe[];
  brightness?: number; // 50..150 (default 100)
  contrast?: number; // 50..150 (default 100)
  saturation?: number; // 0..200 (default 100)
  temperature?: number; // -50..50 (default 0)
  vignette?: number; // 0..100 (default 0)
  grain?: number; // 0..100 (default 0)
  // Parámetros TouchDesigner Blob Track
  trackingMode?: TrackingDetectMode;
  trackingInside?: TrackingInsideMode;
  trackingBg?: TrackingBgMode;
  trackingLabelMode?: TrackingLabelMode;
  trackingLinks?: TrackingLinkMode;
  trackingLineWidth?: number;
  trackingSmoothing?: number;
  trackingSensitivity?: number;
  trackingMaxBoxes?: number;
  trackingMinSize?: number;
  trackingMaxSize?: number;
  trackingColor?: string;
  trackingLines?: boolean;
  // Parámetros Datamosh en línea de tiempo (controles MOSH completos)
  datamoshMode?: DatamoshTimelineMode;
  datamoshRegion?: DatamoshRegion;
  datamoshCutMode?: DatamoshCutMode;
  datamoshCutEveryN?: number; // frames entre cortes cuando cutMode === "everyN"
  datamoshManualCuts?: number[]; // tiempos en segundos para cutMode === "manual"
  // Parámetros Corte rítmico completo (Gross Clip)
  grossClipMode?: GrossClipMode; // legado compatible
  grossTimeSlot?: GrossClipTimeSlot;
  grossGateSlot?: GrossClipGateSlot;
  grossTimeMix?: number; // 0..100
  grossGateDepth?: number; // 0..100
  grossBpm?: number; // si se omite usa project.bpm
  grossDownbeat?: number; // offset del golpe 1 en segundos
  // Parámetros Máscara persona (reemplazar persona o fondo por textura / foto / vídeo / GIF)
  personMaskFill?: PersonMaskFillKind;
  personMaskMediaId?: string;
  personMaskColor?: string;
  personMaskInvert?: boolean;
  personMaskBlend?: PersonMaskBlendMode;
  // Parámetros genéricos + keyframes de automatización
  effectIntensity?: number; // 0..100 (default 60)
  effectVariant?: boolean; // toggle contextual por preset
  effectParamB?: number; // 0..100 (default 50)
  effectKeyframes?: EffectKeyframe[];
  // Text-only fields
  text?: string;
  textColor?: string;
  textSize?: TextSize;
  textPos?: TextPos;
  fontFamily?: string;
  /** Tamaño libre de fuente en px (referencia sobre 1080px de ancho) */
  fontSizePx?: number;
  textStroke?: boolean;
}

export interface EditorProject {
  schemaVersion: 1;
  id: string;
  title: string;
  coverVariant: MascotVariant;
  aspectRatio: AspectRatio;
  bpm: number;
  showBeatOverlay: boolean;
  showWaveformOverlay?: boolean;
  beatMeta: BeatOverlayMeta | null;
  stickerVariant: MascotVariant | null;
  media: MediaAsset[];
  clips: TimelineClip[];
  /** Marcadores de ritmo / escena en la regla (CapCut M) */
  markers?: TimelineMarker[];
  /** Canales bloqueados (candado), ocultos (ojo) o silenciados */
  lockedLanes?: number[];
  hiddenLanes?: number[];
  mutedLanes?: number[];
  /** Rango opcional de exportación In/Out (CapCut I / O) */
  inPoint?: number | null;
  outPoint?: number | null;
  createdAt: number;
  updatedAt: number;
}

export const ASPECT_DIMENSIONS: Record<
  AspectRatio,
  { w: number; h: number; label: string; hint: string }
> = {
  "9:16": { w: 1080, h: 1920, label: "9:16 Historia / Reel", hint: "1080×1920 · Recomendado IG/TikTok" },
  "4:5": { w: 1080, h: 1350, label: "4:5 Post Instagram", hint: "1080×1350 · Recomendado Feed IG" },
  "1:1": { w: 1080, h: 1080, label: "1:1 Cuadrado", hint: "1080×1080 · Post cuadrado" },
  "16:9": { w: 1920, h: 1080, label: "16:9 YouTube 1080p", hint: "1920×1080 · Horizontal HD" },
};

export const MIN_CLIP_DUR = 0.25;
export const FPS_STEP = 1 / 30;

export function evalEffectKeyframes(
  clip: TimelineClip,
  relTime: number
): { intensity: number; paramB: number } {
  const baseI = clip.effectIntensity ?? 60;
  const baseB = clip.effectParamB ?? 50;
  const kfs = clip.effectKeyframes;
  if (!kfs || kfs.length === 0) return { intensity: baseI, paramB: baseB };
  let isSorted = true;
  for (let i = 1; i < kfs.length; i++) {
    if (kfs[i].time < kfs[i - 1].time) {
      isSorted = false;
      break;
    }
  }
  const sorted = isSorted ? kfs : [...kfs].sort((a, b) => a.time - b.time);
  if (relTime <= sorted[0].time) {
    return { intensity: sorted[0].intensity, paramB: sorted[0].paramB ?? baseB };
  }
  const last = sorted[sorted.length - 1];
  if (relTime >= last.time) {
    return { intensity: last.intensity, paramB: last.paramB ?? baseB };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (relTime >= a.time && relTime <= b.time) {
      const span = Math.max(0.001, b.time - a.time);
      const t = (relTime - a.time) / span;
      return {
        intensity: Math.round(a.intensity + (b.intensity - a.intensity) * t),
        paramB: Math.round((a.paramB ?? baseB) + ((b.paramB ?? baseB) - (a.paramB ?? baseB)) * t),
      };
    }
  }
  return { intensity: baseI, paramB: baseB };
}

export function uid(prefix = "id"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createEmptyProject(title = "Nuevo proyecto", coverVariant: MascotVariant = "cascos"): EditorProject {
  const now = Date.now();
  return {
    schemaVersion: 1,
    id: uid("proj"),
    title,
    coverVariant,
    aspectRatio: "9:16",
    bpm: 140,
    showBeatOverlay: false,
    beatMeta: null,
    stickerVariant: null,
    media: [],
    clips: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function getProjectDuration(clips: TimelineClip[]): number {
  let maxEnd = 0;
  for (const c of clips) {
    const end = c.start + c.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function formatTimecode(sec: number, showTenths = true): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  if (!showTenths) {
    const whole = Math.floor(rem);
    return `${mins}:${String(whole).padStart(2, "0")}`;
  }
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
}

export function getBarDuration(bpm: number): number {
  const safeBpm = Math.max(40, Math.min(260, bpm || 140));
  return (60 / safeBpm) * 4;
}

export function getBeatDuration(bpm: number): number {
  const safeBpm = Math.max(40, Math.min(260, bpm || 140));
  return 60 / safeBpm;
}

/** Snap a time value to nearby clip edges, playhead, or BPM beat grid. */
export function getClipLane(clip: TimelineClip): number {
  if (typeof clip.lane === "number") return clip.lane;
  if (clip.track === "audio") return 0;
  if (clip.track === "video") return 1 + (clip.trackIndex ?? 0);
  if (clip.track === "effect") return 10;
  return 20;
}

export function snapTime(
  rawTime: number,
  opts: {
    enabled: boolean;
    clips: TimelineClip[];
    markers?: TimelineMarker[];
    ignoreClipId?: string;
    playhead: number;
    bpm: number;
    thresholdSec: number;
  }
): { time: number; snappedTo: number | null } {
  const clamped = Math.max(0, rawTime);
  if (!opts.enabled) return { time: clamped, snappedTo: null };

  const candidates: number[] = [0, opts.playhead];
  for (const c of opts.clips) {
    if (c.id === opts.ignoreClipId) continue;
    candidates.push(c.start, c.start + c.duration);
  }
  if (opts.markers) {
    for (const m of opts.markers) {
      candidates.push(m.time);
    }
  }
  const beat = getBeatDuration(opts.bpm);
  const nearestBeat = Math.round(clamped / beat) * beat;
  candidates.push(nearestBeat);

  let best = clamped;
  let bestDist = opts.thresholdSec;
  let snappedTo: number | null = null;

  for (const cand of candidates) {
    const d = Math.abs(clamped - cand);
    if (d <= bestDist) {
      bestDist = d;
      best = cand;
      snappedTo = cand;
    }
  }
  return { time: Math.max(0, best), snappedTo };
}

export function getNextFreeLane(clips: TimelineClip[]): number {
  if (clips.length === 0) return 0;
  let maxLane = -1;
  for (let i = 0; i < clips.length; i++) {
    const l = clips[i].lane ?? i;
    if (l > maxLane) maxLane = l;
  }
  return maxLane + 1;
}

export function createClipFromMedia(
  asset: MediaAsset,
  start: number,
  trackIndex = 0,
  lane?: number
): TimelineClip {
  const track: TrackKind = asset.kind === "audio" ? "audio" : "video";
  const dur = asset.kind === "image" ? 4 : Math.max(MIN_CLIP_DUR, asset.duration || 4);
  return {
    id: uid("clip"),
    track,
    lane,
    trackIndex: track === "video" ? trackIndex : 0,
    mediaId: asset.id,
    label: asset.name.replace(/\.[^.]+$/, ""),
    start: Math.max(0, start),
    duration: dur,
    trimStart: 0,
    sourceDuration: asset.kind === "image" ? 60 : Math.max(dur, asset.duration || dur),
    speed: 1,
    reversed: false,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    fitMode: trackIndex > 0 ? "fit" : "fill",
    bgMode: "black",
    effect: "none",
    transitionIn: "none",
    posX: 0,
    posY: 0,
    scale: trackIndex > 0 ? 0.55 : 1,
    rotation: 0,
    opacity: 1,
  };
}

export function createTextClip(start: number, text = "Tu texto", lane?: number): TimelineClip {
  return {
    id: uid("txt"),
    track: "text",
    lane,
    label: text,
    start: Math.max(0, start),
    duration: 3.5,
    trimStart: 0,
    sourceDuration: 120,
    speed: 1,
    reversed: false,
    volume: 0,
    fadeIn: 0,
    fadeOut: 0,
    fitMode: "fit",
    bgMode: "black",
    effect: "none",
    transitionIn: "none",
    posX: 0,
    posY: 0.24,
    scale: 1,
    rotation: 0,
    opacity: 1,
    text,
    textColor: "#ffffff",
    textSize: "md",
    textPos: "bottom",
    fontFamily: "UntitledSans",
    fontSizePx: 64,
    textStroke: true,
  };
}

export function createEffectClip(
  effect: EffectKind,
  label: string,
  start: number,
  duration = 3.5,
  lane?: number
): TimelineClip {
  return {
    id: uid("fx"),
    track: "effect",
    lane,
    label,
    start: Math.max(0, start),
    duration: Math.max(MIN_CLIP_DUR, duration),
    trimStart: 0,
    sourceDuration: 180,
    speed: 1,
    reversed: false,
    volume: 0,
    fadeIn: 0,
    fadeOut: 0,
    fitMode: "fill",
    bgMode: "black",
    effect,
    transitionIn: "none",
    effectIntensity: 65,
    effectParamB: 50,
    effectVariant: false,
    effectKeyframes: [],
    datamoshMode: "stretch",
    datamoshRegion: "full",
    datamoshCutMode: "off",
    datamoshCutEveryN: 24,
    datamoshManualCuts: [],
    grossTimeSlot: "stutter",
    grossGateSlot: "off",
    grossTimeMix: 100,
    grossGateDepth: 100,
    grossDownbeat: 0,
    personMaskFill: "tv-static",
    personMaskColor: "#f5c518",
    personMaskInvert: false,
    personMaskBlend: "source-over",
    trackingMode: "contrast",
    trackingInside: "none",
    trackingBg: "original",
    trackingLabelMode: "id-xy",
    trackingLinks: "nearest",
    trackingLineWidth: 1.5,
    trackingSmoothing: 48,
    trackingSensitivity: 58,
    trackingMaxBoxes: 14,
    trackingMinSize: 3,
    trackingMaxSize: 20,
    trackingColor: "#ffffff",
    trackingLines: true,
  };
}

/** Split clip at timeline position `cutSec`. Properly splits keyframes & manual cuts cleanly. */
/** Clip invertido con MP4 nativo de escritorio: el medio ya está invertido y trimStart ya es espejo. */
export function isNativeReversedClip(clip: TimelineClip): boolean {
  return Boolean(clip.reversed && clip.reversedMediaId && clip.mediaId === clip.reversedMediaId);
}

/** Rango fuente que usa el clip: [trimStart, trimStart + duration*speed]. */
export function getClipSourceRange(clip: TimelineClip): { start: number; end: number; used: number } {
  const used = Math.max(0, clip.duration * (clip.speed || 1));
  const start = Math.max(0, clip.trimStart);
  return { start, end: Math.min(clip.sourceDuration || start + used, start + used), used };
}

/** Clave de la tira invertida: por medio Y rango del clip, nunca solo por medio. */
export function getReversedStripKey(clip: TimelineClip): string {
  const r = getClipSourceRange(clip);
  return `${clip.mediaId ?? ""}:${r.start.toFixed(3)}:${r.end.toFixed(3)}`;
}

export function splitClipAt(
  clips: TimelineClip[],
  clipId: string,
  cutSec: number
): { clips: TimelineClip[]; rightId: string | null } {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return { clips, rightId: null };
  const c = clips[idx];
  const rel = cutSec - c.start;
  if (rel < MIN_CLIP_DUR || c.duration - rel < MIN_CLIP_DUR) {
    return { clips, rightId: null };
  }

  let leftEffectKfs: EffectKeyframe[] | undefined;
  let rightEffectKfs: EffectKeyframe[] | undefined;
  if (c.effectKeyframes && c.effectKeyframes.length > 0) {
    const mid = evalEffectKeyframes(c, rel);
    const relRounded = Math.round(rel * 100) / 100;
    leftEffectKfs = [
      ...c.effectKeyframes.filter((k) => k.time < rel - 0.02).map((k) => ({ ...k })),
      { time: relRounded, intensity: mid.intensity, paramB: mid.paramB },
    ];
    rightEffectKfs = [
      { time: 0, intensity: mid.intensity, paramB: mid.paramB },
      ...c.effectKeyframes
        .filter((k) => k.time > rel + 0.02)
        .map((k) => ({ ...k, time: Math.round((k.time - rel) * 100) / 100 })),
    ];
  }

  let leftTransformKfs: TransformKeyframe[] | undefined;
  let rightTransformKfs: TransformKeyframe[] | undefined;
  if (c.transformKeyframes && c.transformKeyframes.length > 0) {
    const mid = evalTransformKeyframes(c, rel);
    const relRounded = Math.round(rel * 100) / 100;
    leftTransformKfs = [
      ...c.transformKeyframes.filter((k) => k.time < rel - 0.02).map((k) => ({ ...k })),
      { time: relRounded, ...mid },
    ];
    rightTransformKfs = [
      { time: 0, ...mid },
      ...c.transformKeyframes
        .filter((k) => k.time > rel + 0.02)
        .map((k) => ({ ...k, time: Math.round((k.time - rel) * 100) / 100 })),
    ];
  }

  const leftCuts = c.datamoshManualCuts
    ? c.datamoshManualCuts.filter((ct) => ct < cutSec)
    : undefined;
  const rightCuts = c.datamoshManualCuts
    ? c.datamoshManualCuts.filter((ct) => ct >= cutSec)
    : undefined;

  // En reversa web el primer trozo en timeline es la mitad ALTA del rango fuente.
  const nativeRev = isNativeReversedClip(c);
  const webReversed = c.reversed && !nativeRev;
  const left: TimelineClip = {
    ...c,
    trimStart: webReversed ? c.trimStart + (c.duration - rel) * c.speed : c.trimStart,
    originalTrimStart:
      nativeRev && c.originalTrimStart !== undefined
        ? c.originalTrimStart + (c.duration - rel) * c.speed
        : c.originalTrimStart,
    duration: rel,
    fadeOut: Math.min(c.fadeOut, rel / 2),
    effectKeyframes: leftEffectKfs,
    transformKeyframes: leftTransformKfs,
    datamoshManualCuts: leftCuts,
  };
  const rightId = uid("clip");
  const right: TimelineClip = {
    ...c,
    id: rightId,
    start: cutSec,
    duration: c.duration - rel,
    trimStart: webReversed ? c.trimStart : c.trimStart + rel * c.speed,
    originalTrimStart: nativeRev ? c.originalTrimStart : c.originalTrimStart,
    fadeIn: 0,
    transitionIn: "none",
    effectKeyframes: rightEffectKfs,
    transformKeyframes: rightTransformKfs,
    datamoshManualCuts: rightCuts,
  };
  const next = [...clips];
  next.splice(idx, 1, left, right);
  return { clips: next, rightId };
}

/** Ripple trim left (CapCut Q): cuts start of clip at playhead and shifts ONLY same-lane clips left. */
export function rippleTrimLeft(
  clips: TimelineClip[],
  clipId: string,
  cutSec: number
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const targetLane = getClipLane(target);
  const rel = cutSec - target.start;
  if (rel <= 0.05 || target.duration - rel < MIN_CLIP_DUR) return clips;
  return clips.map((c) => {
    if (c.id === clipId) {
      return {
        ...c,
        duration: c.duration - rel,
        // Reversa web: quitar el principio en timeline deja la mitad baja del rango.
        trimStart:
          c.reversed && !isNativeReversedClip(c) ? c.trimStart : c.trimStart + rel * c.speed,
      };
    }
    if (getClipLane(c) === targetLane && c.start > target.start) {
      return { ...c, start: Math.max(0, c.start - rel) };
    }
    return c;
  });
}

/** Ripple trim right (CapCut W): cuts end of clip at playhead and pulls later clips on SAME lane left. */
export function rippleTrimRight(
  clips: TimelineClip[],
  clipId: string,
  cutSec: number
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const targetLane = getClipLane(target);
  const rel = cutSec - target.start;
  const removed = target.duration - rel;
  if (rel < MIN_CLIP_DUR || removed <= 0.05) return clips;
  return clips.map((c) => {
    if (c.id === clipId) {
      const nativeRev = isNativeReversedClip(c);
      return {
        ...c,
        duration: rel,
        // Reversa web: quitar el final en timeline deja la mitad alta del rango.
        trimStart:
          c.reversed && !nativeRev
            ? c.trimStart + removed * c.speed
            : c.trimStart,
        originalTrimStart:
          nativeRev && c.originalTrimStart !== undefined
            ? c.originalTrimStart + removed * c.speed
            : c.originalTrimStart,
      };
    }
    if (getClipLane(c) === targetLane && c.start >= target.start + target.duration - 0.01) {
      return { ...c, start: Math.max(0, c.start - removed) };
    }
    return c;
  });
}

/** Delete clip(s); when `ripple` (CapCut P Main Track Magnet) is true, closes gap on same lane. */
export function deleteClipsWithOptionalRipple(
  clips: TimelineClip[],
  clipIds: Set<string>,
  ripple: boolean
): TimelineClip[] {
  if (!ripple || clipIds.size === 0) {
    return clips.filter((c) => !clipIds.has(c.id));
  }
  const removed = clips.filter((c) => clipIds.has(c.id));
  let remaining = clips.filter((c) => !clipIds.has(c.id));
  // Sort removed clips from right to left per lane to shift cleanly
  removed.sort((a, b) => b.start - a.start);
  for (const rem of removed) {
    const lane = getClipLane(rem);
    const remEnd = rem.start + rem.duration;
    remaining = remaining.map((c) =>
      getClipLane(c) === lane && c.start >= remEnd - 0.02
        ? { ...c, start: Math.max(0, c.start - rem.duration) }
        : c
    );
  }
  return remaining;
}

export function duplicateClip(
  clips: TimelineClip[],
  clipId: string
): { clips: TimelineClip[]; newId: string | null } {
  const c = clips.find((x) => x.id === clipId);
  if (!c) return { clips, newId: null };
  const newId = uid("clip");
  const copy: TimelineClip = {
    ...c,
    id: newId,
    start: c.start + c.duration,
    effectKeyframes: c.effectKeyframes?.map((k) => ({ ...k })),
    transformKeyframes: c.transformKeyframes?.map((k) => ({ ...k })),
    datamoshManualCuts: c.datamoshManualCuts ? [...c.datamoshManualCuts] : undefined,
  };
  return { clips: [...clips, copy], newId };
}

export function getCutPoints(clips: TimelineClip[]): number[] {
  const set = new Set<number>([0]);
  for (const c of clips) {
    set.add(Math.round(c.start * 1000) / 1000);
    set.add(Math.round((c.start + c.duration) * 1000) / 1000);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/** Change clip speed (0.1×..10×) while keeping timeline duration consistent with available source length. */
export function changeClipSpeed(clip: TimelineClip, nextSpeedRaw: number): TimelineClip {
  const nextSpeed = Math.round(Math.max(0.1, Math.min(10, nextSpeedRaw)) * 100) / 100;
  if (Math.abs(clip.speed - nextSpeed) < 0.005) return clip;
  const sourceUsed = clip.duration * (clip.speed || 1);
  const nextDur = Math.max(MIN_CLIP_DUR, sourceUsed / nextSpeed);
  return {
    ...clip,
    speed: nextSpeed,
    duration: nextDur,
  };
}

/** Cierra huecos negros por canal sin aplastar overlays V2/V3 entre sí. */
export function closeTrackGaps(clips: TimelineClip[], track: TrackKind = "video"): TimelineClip[] {
  const byLane = new Map<number, TimelineClip[]>();
  for (const c of clips) {
    if (c.track !== track) continue;
    const lane = getClipLane(c);
    const arr = byLane.get(lane);
    if (arr) arr.push(c);
    else byLane.set(lane, [c]);
  }
  const posMap = new Map<string, number>();
  for (const laneClips of byLane.values()) {
    laneClips.sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const c of laneClips) {
      posMap.set(c.id, cursor);
      cursor += c.duration;
    }
  }
  return clips.map((c) =>
    posMap.has(c.id) ? { ...c, start: posMap.get(c.id)! } : c
  );
}

/** Ajusta los clips de vídeo base (trackIndex 0) para que cada uno dure `barsPerClip` compases sin destruir overlays. */
export function alignVideoClipsToBars(
  clips: TimelineClip[],
  bpm: number,
  barsPerClip: number
): TimelineClip[] {
  const barSec = getBarDuration(bpm);
  const targetDur = Math.max(MIN_CLIP_DUR, barSec * barsPerClip);
  const videoClips = clips
    .filter((c) => c.track === "video" && (c.trackIndex ?? 0) === 0)
    .sort((a, b) => a.start - b.start);
  const updates = new Map<string, { start: number; duration: number }>();
  let cursor = 0;
  for (const c of videoClips) {
    const maxAllowed = Math.max(
      MIN_CLIP_DUR,
      (c.sourceDuration - c.trimStart) / (c.speed || 1)
    );
    const dur = Math.min(targetDur, maxAllowed);
    updates.set(c.id, { start: cursor, duration: dur });
    cursor += dur;
  }
  return clips.map((c) => {
    const u = updates.get(c.id);
    return u ? { ...c, start: u.start, duration: u.duration } : c;
  });
}

/**
 * Calcula el desplazamiento correcto dentro de un AudioBuffer (normal o invertido).
 * En clips invertidos, el tramo [trimStart, trimStart + duration*speed] del original
 * vive al final del buffer invertido: bufDuration - (trimStart + used) + alreadyInto*speed.
 */
export function getAudioClipSourceOffset(
  clip: TimelineClip,
  bufDuration: number,
  alreadyIntoClip = 0
): number {
  const spd = clip.speed || 1;
  const maxOff = Math.max(0, bufDuration - 0.02);
  if (clip.reversed && !isNativeReversedClip(clip)) {
    const sourceUsed = clip.duration * spd;
    const revStart = Math.max(0, bufDuration - (clip.trimStart + sourceUsed));
    return Math.max(0, Math.min(maxOff, revStart + alreadyIntoClip * spd));
  }
  return Math.max(0, Math.min(maxOff, clip.trimStart + alreadyIntoClip * spd));
}

/** Evalúa keyframes de transformación y opacidad (PosX, PosY, Escala, Rotación, Opacidad). */
export function evalTransformKeyframes(
  clip: TimelineClip,
  relTime: number
): { posX: number; posY: number; scale: number; rotation: number; opacity: number } {
  const base = {
    posX: clip.posX ?? 0,
    posY: clip.posY ?? 0,
    scale: clip.scale ?? 1,
    rotation: clip.rotation ?? 0,
    opacity: clip.opacity ?? 1,
  };
  const kfs = clip.transformKeyframes;
  if (!kfs || kfs.length === 0) return base;
  let isSorted = true;
  for (let i = 1; i < kfs.length; i++) {
    if (kfs[i].time < kfs[i - 1].time) {
      isSorted = false;
      break;
    }
  }
  const sorted = isSorted ? kfs : [...kfs].sort((a, b) => a.time - b.time);
  if (relTime <= sorted[0].time) {
    const k = sorted[0];
    return { posX: k.posX, posY: k.posY, scale: k.scale, rotation: k.rotation, opacity: k.opacity };
  }
  const last = sorted[sorted.length - 1];
  if (relTime >= last.time) {
    return {
      posX: last.posX,
      posY: last.posY,
      scale: last.scale,
      rotation: last.rotation,
      opacity: last.opacity,
    };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (relTime >= a.time && relTime <= b.time) {
      const span = Math.max(0.001, b.time - a.time);
      let t = (relTime - a.time) / span;
      if ((b.easing ?? a.easing ?? "ease") === "ease") {
        t = t * t * (3 - 2 * t); // smoothstep ease-in-out
      }
      return {
        posX: a.posX + (b.posX - a.posX) * t,
        posY: a.posY + (b.posY - a.posY) * t,
        scale: a.scale + (b.scale - a.scale) * t,
        rotation: a.rotation + (b.rotation - a.rotation) * t,
        opacity: a.opacity + (b.opacity - a.opacity) * t,
      };
    }
  }
  return base;
}

/**
 * Mapea tiempo relativo dentro del clip (0..duration) según curvas de velocidad estilo CapCut.
 * Devuelve el progreso normalizado 0..1 dentro de la fuente utilizada por el clip.
 */
export function evalSpeedCurveProgress(
  preset: SpeedCurvePreset | undefined,
  uRaw: number
): number {
  const u = Math.max(0, Math.min(1, uRaw));
  if (!preset || preset === "none") return u;
  switch (preset) {
    case "montage":
      // Empieza lento, acelera rápido en el centro y desacelera suave
      return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    case "hero":
      // Entrada rápida, cámara lenta dramática en el medio, salida rápida
      return u + 0.14 * Math.sin(u * Math.PI * 2);
    case "bullet":
      // Rampa rápida al inicio y frenazo lento hasta el final
      return Math.pow(u, 0.55);
    case "jump-cut":
      // Saltos rítmicos en escalones suaves
      return Math.min(1, (Math.floor(u * 4) + Math.pow((u * 4) % 1, 0.45)) / 4);
    case "flash-in":
      // Entrada ultra rápida -> velocidad normal
      return 1 - Math.pow(1 - u, 2.2);
    case "flash-out":
      // Normal -> acelerón final
      return Math.pow(u, 2.2);
    default:
      return u;
  }
}

export type ClipAttributeSnapshot = Partial<
  Pick<
    TimelineClip,
    | "fitMode"
    | "bgMode"
    | "blendMode"
    | "posX"
    | "posY"
    | "scale"
    | "rotation"
    | "opacity"
    | "brightness"
    | "contrast"
    | "saturation"
    | "temperature"
    | "vignette"
    | "grain"
    | "motion"
    | "transitionIn"
    | "speedCurve"
    | "effect"
    | "effectIntensity"
    | "effectParamB"
    | "effectVariant"
    | "trackingMode"
    | "trackingInside"
    | "trackingBg"
    | "trackingLabelMode"
    | "trackingLinks"
    | "trackingColor"
    | "trackingMaxBoxes"
    | "trackingSensitivity"
    | "trackingSmoothing"
    | "textColor"
    | "fontFamily"
    | "fontSizePx"
  >
>;

/** Extrae atributos visuales copiables de un clip (CapCut Ctrl+Shift+C). */
export function extractClipAttributes(clip: TimelineClip): ClipAttributeSnapshot {
  return {
    fitMode: clip.fitMode,
    bgMode: clip.bgMode,
    blendMode: clip.blendMode,
    posX: clip.posX,
    posY: clip.posY,
    scale: clip.scale,
    rotation: clip.rotation,
    opacity: clip.opacity,
    brightness: clip.brightness,
    contrast: clip.contrast,
    saturation: clip.saturation,
    temperature: clip.temperature,
    vignette: clip.vignette,
    grain: clip.grain,
    motion: clip.motion,
    transitionIn: clip.transitionIn,
    speedCurve: clip.speedCurve,
    effect: clip.effect,
    effectIntensity: clip.effectIntensity,
    effectParamB: clip.effectParamB,
    effectVariant: clip.effectVariant,
    trackingMode: clip.trackingMode,
    trackingInside: clip.trackingInside,
    trackingBg: clip.trackingBg,
    trackingLabelMode: clip.trackingLabelMode,
    trackingLinks: clip.trackingLinks,
    trackingColor: clip.trackingColor,
    trackingMaxBoxes: clip.trackingMaxBoxes,
    trackingSensitivity: clip.trackingSensitivity,
    trackingSmoothing: clip.trackingSmoothing,
    textColor: clip.textColor,
    fontFamily: clip.fontFamily,
    fontSizePx: clip.fontSizePx,
  };
}

/** Aplica atributos copiados sobre un clip destino (CapCut Ctrl+Shift+V). */
export function applyClipAttributes(
  clip: TimelineClip,
  attrs: ClipAttributeSnapshot
): TimelineClip {
  const clean: Partial<TimelineClip> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) {
      (clean as Record<string, unknown>)[k] = v;
    }
  }
  return { ...clip, ...clean };
}
