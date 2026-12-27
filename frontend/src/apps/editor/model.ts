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
  | "gross-clip";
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

export interface EffectKeyframe {
  /** Tiempo relativo dentro del clip (segundos) */
  time: number;
  intensity: number; // 0..100
  paramB?: number; // 0..100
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
  label: string;
  start: number; // seconds on timeline
  duration: number; // seconds on timeline (after speed)
  trimStart: number; // offset inside source media (seconds)
  sourceDuration: number; // full source media duration
  speed: 0.5 | 1 | 2;
  reversed: boolean;
  volume: number; // 0..1.5 (1 = 100%)
  muted?: boolean;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  fitMode: FitMode;
  bgMode: BgMode;
  effect: EffectKind;
  transitionIn: TransitionKind;
  motion?: MotionKind;
  /** Transformación interactiva sobre el reproductor (en fracción normalizada del canvas) */
  posX?: number; // -1..1 (0 = centrado)
  posY?: number; // -1..1 (0 = centrado)
  scale?: number; // 0.15..3 (default 1)
  rotation?: number; // grados -180..180
  opacity?: number; // 0..1 (default 1)
  brightness?: number; // 50..150 (default 100)
  contrast?: number; // 50..150 (default 100)
  saturation?: number; // 0..200 (default 100)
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
  const sorted = [...kfs].sort((a, b) => a.time - b.time);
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
export function snapTime(
  rawTime: number,
  opts: {
    enabled: boolean;
    clips: TimelineClip[];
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

/** Split clip at timeline position `cutSec`. Returns updated clips + new right clip id. */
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
  const left: TimelineClip = {
    ...c,
    duration: rel,
    fadeOut: Math.min(c.fadeOut, rel / 2),
  };
  const rightId = uid("clip");
  const right: TimelineClip = {
    ...c,
    id: rightId,
    start: cutSec,
    duration: c.duration - rel,
    trimStart: c.trimStart + rel * c.speed,
    fadeIn: 0,
    transitionIn: "none",
  };
  const next = [...clips];
  next.splice(idx, 1, left, right);
  return { clips: next, rightId };
}

/** Ripple trim left (CapCut Q): cuts start of clip at playhead and shifts track left. */
export function rippleTrimLeft(
  clips: TimelineClip[],
  clipId: string,
  cutSec: number
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const rel = cutSec - target.start;
  if (rel <= 0.05 || target.duration - rel < MIN_CLIP_DUR) return clips;
  return clips.map((c) => {
    if (c.id === clipId) {
      return {
        ...c,
        duration: c.duration - rel,
        trimStart: c.trimStart + rel * c.speed,
      };
    }
    if (c.track === target.track && c.start > target.start) {
      return { ...c, start: Math.max(0, c.start - rel) };
    }
    return c;
  });
}

/** Ripple trim right (CapCut W): cuts end of clip at playhead and pulls later clips on same track left. */
export function rippleTrimRight(
  clips: TimelineClip[],
  clipId: string,
  cutSec: number
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const rel = cutSec - target.start;
  const removed = target.duration - rel;
  if (rel < MIN_CLIP_DUR || removed <= 0.05) return clips;
  return clips.map((c) => {
    if (c.id === clipId) {
      return { ...c, duration: rel };
    }
    if (c.track === target.track && c.start >= target.start + target.duration - 0.01) {
      return { ...c, start: Math.max(0, c.start - removed) };
    }
    return c;
  });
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
  };
  return { clips: [...clips, copy], newId };
}

export function getCutPoints(clips: TimelineClip[]): number[] {
  const set = new Set<number>([0]);
  for (const c of clips) {
    set.add(Number(c.start.toFixed(3)));
    set.add(Number((c.start + c.duration).toFixed(3)));
  }
  return Array.from(set).sort((a, b) => a - b);
}

/** Change clip speed while keeping timeline duration consistent with available source length. */
export function changeClipSpeed(clip: TimelineClip, nextSpeed: 0.5 | 1 | 2): TimelineClip {
  if (clip.speed === nextSpeed) return clip;
  const sourceUsed = clip.duration * clip.speed;
  const nextDur = Math.max(MIN_CLIP_DUR, sourceUsed / nextSpeed);
  return {
    ...clip,
    speed: nextSpeed,
    duration: nextDur,
  };
}

/** Cierra huecos negros en una pista colocando todos sus clips seguidos desde 0. */
export function closeTrackGaps(clips: TimelineClip[], track: TrackKind = "video"): TimelineClip[] {
  const trackClips = clips
    .filter((c) => c.track === track)
    .sort((a, b) => a.start - b.start);
  const posMap = new Map<string, number>();
  let cursor = 0;
  for (const c of trackClips) {
    posMap.set(c.id, cursor);
    cursor += c.duration;
  }
  return clips.map((c) =>
    posMap.has(c.id) ? { ...c, start: posMap.get(c.id)! } : c
  );
}

/** Ajusta todos los clips de vídeo/foto seguidos para que cada uno dure exactamente `barsPerClip` compases del BPM. */
export function alignVideoClipsToBars(
  clips: TimelineClip[],
  bpm: number,
  barsPerClip: number
): TimelineClip[] {
  const barSec = getBarDuration(bpm);
  const targetDur = Math.max(MIN_CLIP_DUR, barSec * barsPerClip);
  const videoClips = clips
    .filter((c) => c.track === "video")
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
