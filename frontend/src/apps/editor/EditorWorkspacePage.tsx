import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Film,
  FolderPlus,
  Gauge,
  Layers,
  Magnet,
  MousePointer2,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { fetchBeatProjectDetail, fetchBeatProjects } from "../../lib/api";
import type { BeatProject, BeatProjectDetail, BeatTrack } from "../../lib/types";
import { AlertBanner, Button, CatMascot, Modal } from "../../core/ui";
import { MASCOT_COVERS } from "../beats/mascotCovers";
import { renderEditorFrame, type LoadedVisualSources } from "./canvasRenderer";
import { DatamoshLiveModal } from "./DatamoshLiveModal";
import { precomputeDepthMaps, precomputePersonMasks } from "./heavyEffectsEngine";
import {
  DEFAULT_TRACKING_SETTINGS,
  precomputeClipTracking,
  trackingSettingsKey,
  type TrackingSettings,
} from "./trackingEngine";
import {
  buildReversedVideoStrip,
  decodeBlobToAudioBuffer,
  exportEditorProjectToMp4,
  probeMediaFile,
  reverseAudioBuffer,
} from "./mediaEngine";
import {
  ASPECT_DIMENSIONS,
  FPS_STEP,
  MIN_CLIP_DUR,
  alignVideoClipsToBars,
  changeClipSpeed,
  closeTrackGaps,
  createClipFromMedia,
  createEmptyProject,
  createTextClip,
  duplicateClip,
  formatTimecode,
  getBarDuration,
  getCutPoints,
  getProjectDuration,
  rippleTrimLeft,
  rippleTrimRight,
  snapTime,
  splitClipAt,
  type AspectRatio,
  type BgMode,
  type EditorProject,
  type EffectKind,
  type FitMode,
  type MediaAsset,
  type MotionKind,
  type TextPos,
  type TextSize,
  type TimelineClip,
  type TransitionKind,
} from "./model";
import {
  getEditorProject,
  loadAllProjectBlobs,
  pruneUnusedProjectBlobs,
  saveEditorProject,
  saveMediaBlob,
} from "./storage";
import "./editor.css";

type RailTab = "media" | "audio" | "text" | "effects" | "transitions";
type MediaSourceTab = "device" | "beats";
type MobileSheet =
  | null
  | "media"
  | "audio"
  | "text"
  | "effects"
  | "transitions"
  | "adjust"
  | "speed"
  | "volume"
  | "format";

interface BusyTask {
  title: string;
  stage: string;
  progress: number;
  showCat: boolean;
  abortController: AbortController;
}

const MAX_HISTORY = 60;
const DESKTOP_HEAD_PX = 58;
const MOBILE_HEAD_PX = 44;

const EFFECTS: Array<{ id: EffectKind; label: string }> = [
  { id: "none", label: "Ninguno" },
  { id: "bw", label: "Blanco y negro" },
  { id: "warm", label: "Cálido" },
  { id: "cool", label: "Frío" },
  { id: "contrast", label: "Contraste" },
  { id: "vintage", label: "Vintage" },
  { id: "datamosh", label: "Datamosh" },
  { id: "tracking", label: "Tracking" },
  { id: "mirror", label: "Espejo" },
  { id: "thermal", label: "Térmico" },
  { id: "kaleidoscope", label: "Caleidoscopio" },
  { id: "neon-edge", label: "Contorno neón" },
  { id: "ascii", label: "ASCII" },
  { id: "liquid", label: "Líquido" },
  { id: "feedback", label: "Feedback" },
  { id: "pixel-sort", label: "Pixel sort" },
  { id: "point-cloud", label: "Nube puntos" },
  { id: "slit-scan", label: "Slit-scan" },
  { id: "pixel-person", label: "Pixel persona" },
  { id: "depth", label: "Profundidad" },
];

const SHADER_EFFECT_UI: Partial<
  Record<
    EffectKind,
    { intensityLabel: string; variantLabel?: string; paramBLabel?: string }
  >
> = {
  mirror: { intensityLabel: "Movimiento eje", variantLabel: "Cruzado (4 lados)", paramBLabel: "Posición del eje" },
  thermal: { intensityLabel: "Contraste térmico", variantLabel: "Invertir paleta" },
  kaleidoscope: { intensityLabel: "Velocidad / Zoom", variantLabel: "Pulso al BPM", paramBLabel: "Segmentos" },
  "neon-edge": { intensityLabel: "Grosor y brillo", variantLabel: "Color original" },
  ascii: { intensityLabel: "Detalle", variantLabel: "En color" },
  liquid: { intensityLabel: "Fuerza", variantLabel: "Pulso al BPM", paramBLabel: "Velocidad" },
  feedback: { intensityLabel: "Estela y zoom", variantLabel: "Giro intenso" },
  "pixel-sort": { intensityLabel: "Umbral brillo", variantLabel: "Vertical", paramBLabel: "Longitud" },
  "point-cloud": { intensityLabel: "Densidad", variantLabel: "Blanco y negro" },
  "slit-scan": { intensityLabel: "Retardo temporal", variantLabel: "Bandas verticales" },
  "pixel-person": { intensityLabel: "Tamaño máximo", variantLabel: "Pulso al BPM" },
  depth: { intensityLabel: "Contraste mapa", variantLabel: "Invertir", paramBLabel: "Brillo cercano" },
};

const TRANSITIONS: Array<{ id: TransitionKind; label: string }> = [
  { id: "none", label: "Corte" },
  { id: "fade", label: "Fundido" },
  { id: "dip-black", label: "Fundido a negro" },
  { id: "zoom", label: "Zoom rápido" },
  { id: "datamosh", label: "Datamosh" },
];

const MOTIONS: Array<{ id: MotionKind; label: string }> = [
  { id: "none", label: "Quieto" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pan-left", label: "Paneo ←" },
  { id: "pan-right", label: "Paneo →" },
];

export function EditorWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<EditorProject | null>(null);
  const [loadingProject, setLoadingProject] = useState(true);
  const [missingFiles, setMissingFiles] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [toast, setToast] = useState<string | null>(null);

  // Undo / Redo stacks of clips + project visual settings
  const [undoStack, setUndoStack] = useState<EditorProject[]>([]);
  const [redoStack, setRedoStack] = useState<EditorProject[]>([]);

  // Workspace UI state
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [railTab, setRailTab] = useState<RailTab>("media");
  const [mediaSourceTab, setMediaSourceTab] = useState<MediaSourceTab>("device");
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null);
  const [tool, setTool] = useState<"select" | "blade">("select");
  const [magnet, setMagnet] = useState(true);
  const [pxPerSec, setPxPerSec] = useState(56);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Playback state
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // Beats browser state
  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [beatsLoading, setBeatsLoading] = useState(false);
  const [beatsError, setBeatsError] = useState<string | null>(null);
  const [activeBeatProject, setActiveBeatProject] = useState<BeatProjectDetail | null>(null);

  // Export modal + long task overlay + Datamosh live studio
  const [datamoshOpen, setDatamoshOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportRes, setExportRes] = useState<"1080p" | "720p">("1080p");
  const [exportDone, setExportDone] = useState<{
    url: string;
    filename: string;
    sizeMb: string;
    audioSummary: string;
    engine: string;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busyTask, setBusyTask] = useState<BusyTask | null>(null);

  // Refs for media sources, canvas, timeline scroll, and Web Audio playback
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoPoolRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const projectRef = useRef<EditorProject | null>(null);
  projectRef.current = project;
  const playheadRef = useRef(0);
  playheadRef.current = playhead;
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;

  const blobsRef = useRef<Map<string, Blob>>(new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const audioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const reversedAudioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const sourcesRef = useRef<LoadedVisualSources>({
    images: new Map(),
    videos: new Map(),
    reversedFrames: new Map(),
    trackingData: new Map(),
    personMasks: new Map(),
    depthMaps: new Map(),
  });

  // Web Audio live playback nodes
  const liveAudioCtxRef = useRef<AudioContext | null>(null);
  const activeNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartSecRef = useRef<number>(0);

  // Pinch-to-zoom pointer tracking
  const pinchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number>(0);
  const pinchStartPpsRef = useRef<number>(56);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // Track responsive breakpoint
  useEffect(() => {
    const onResize = () => setIsMobileView(window.innerWidth <= 900);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Register a loaded media blob into runtime visual/audio caches
  const hydrateMediaBlob = useCallback(async (asset: MediaAsset, blob: Blob) => {
    blobsRef.current.set(asset.id, blob);
    const oldUrl = objectUrlsRef.current.get(asset.id);
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.set(asset.id, url);

    if (asset.kind === "image") {
      const img = new Image();
      img.src = url;
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
      });
      sourcesRef.current.images.set(asset.id, img);
    } else if (asset.kind === "video") {
      const prevVid = sourcesRef.current.videos.get(asset.id);
      if (prevVid && prevVid.parentNode) prevVid.parentNode.removeChild(prevVid);

      const vid = document.createElement("video");
      vid.muted = true;
      vid.playsInline = true;
      vid.setAttribute("playsinline", "");
      vid.setAttribute("webkit-playsinline", "");
      vid.preload = "auto";
      vid.src = url;
      if (videoPoolRef.current) {
        videoPoolRef.current.appendChild(vid);
      }
      vid.load();
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(done, 4000);
        vid.addEventListener("loadedmetadata", done, { once: true });
        vid.addEventListener("loadeddata", done, { once: true });
        vid.addEventListener("error", done, { once: true });
      });
      // Nudge first frame decode so preview is immediately visible on iOS Safari
      try {
        if (vid.readyState < 2 && Number.isFinite(vid.duration) && vid.duration > 0.05) {
          vid.currentTime = 0.01;
        }
      } catch {
        // ignore
      }
      vid.addEventListener("seeked", () => {
        if (!isPlayingRef.current) {
          const canvas = previewCanvasRef.current;
          const proj = projectRef.current;
          if (canvas && proj) {
            const ctx = canvas.getContext("2d");
            if (ctx) renderEditorFrame(ctx, proj, sourcesRef.current, playheadRef.current);
          }
        }
      });
      sourcesRef.current.videos.set(asset.id, vid);
      if (blob.size <= 35 * 1024 * 1024) {
        const abuf = await Promise.race([
          decodeBlobToAudioBuffer(blob).catch(() => null),
          new Promise<null>((r) => window.setTimeout(() => r(null), 5000)),
        ]);
        if (abuf) audioBuffersRef.current.set(asset.id, abuf);
      }
    } else if (asset.kind === "audio") {
      const abuf = await decodeBlobToAudioBuffer(blob);
      if (abuf) audioBuffersRef.current.set(asset.id, abuf);
    }
  }, []);

  // Load project from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoadingProject(true);
      try {
        let loaded = projectId ? await getEditorProject(projectId) : null;
        if (!loaded) {
          loaded = createEmptyProject("Nuevo proyecto");
          if (projectId) loaded.id = projectId;
          await saveEditorProject(loaded);
        }
        if (cancelled) return;
        setProject(loaded);

        const { blobs, missingNames } = await loadAllProjectBlobs(loaded);
        if (cancelled) return;
        setMissingFiles(missingNames);
        for (const asset of loaded.media) {
          const b = blobs.get(asset.id);
          if (b) {
            await hydrateMediaBlob(asset, b);
          }
        }
      } finally {
        if (!cancelled) setLoadingProject(false);
      }
    }
    void init();

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      for (const u of objectUrlsRef.current.values()) URL.revokeObjectURL(u);
      objectUrlsRef.current.clear();
      if (liveAudioCtxRef.current) {
        void liveAudioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [projectId, hydrateMediaBlob]);

  // Auto-save debounced to IndexedDB
  useEffect(() => {
    if (!project || loadingProject) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      void saveEditorProject(project)
        .then(() => pruneUnusedProjectBlobs(project))
        .then(() => setSaveState("saved"))
        .catch(() => setSaveState("saved"));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [project, loadingProject]);

  // Mutate project with Undo history
  const commitProject = useCallback(
    (updater: (prev: EditorProject) => EditorProject, recordHistory = true) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), prev]);
          setRedoStack([]);
        }
        return { ...next, updatedAt: Date.now() };
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setProject((curr) => {
        if (curr) setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), curr]);
        return last;
      });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setProject((curr) => {
        if (curr) setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), curr]);
        return next;
      });
      return r.slice(0, -1);
    });
  }, []);

  const totalDuration = useMemo(
    () => (project ? Math.max(getProjectDuration(project.clips), 0) : 0),
    [project]
  );

  const selectedClip = useMemo(
    () => project?.clips.find((c) => c.id === selectedClipId) ?? null,
    [project, selectedClipId]
  );

  // Sync active <video> element(s) for smooth playback or scrubbing
  const syncActiveVideo = useCallback((t: number, playing: boolean) => {
    const proj = projectRef.current;
    if (!proj) return;
    const activeVidClip = proj.clips.find(
      (c) => c.track === "video" && t >= c.start && t < c.start + c.duration
    );
    const activeMediaId =
      activeVidClip && !activeVidClip.reversed ? activeVidClip.mediaId : undefined;

    for (const [mid, vid] of sourcesRef.current.videos.entries()) {
      if (mid !== activeMediaId) {
        if (!vid.paused) vid.pause();
        vid.muted = true;
      }
    }

    if (activeVidClip && activeMediaId) {
      const vid = sourcesRef.current.videos.get(activeMediaId);
      if (vid) {
        const srcTime = Math.max(
          0,
          Math.min(
            Math.max(0, (vid.duration || 0) - 0.02),
            activeVidClip.trimStart + (t - activeVidClip.start) * (activeVidClip.speed || 1)
          )
        );

        if (playing) {
          const targetRate = activeVidClip.speed || 1;
          if (Math.abs(vid.playbackRate - targetRate) > 0.01) {
            vid.playbackRate = targetRate;
          }
          // Si Web Audio no decodificó el audio de este vídeo, usar el audio nativo del <video>
          const hasWebAudio = audioBuffersRef.current.has(activeMediaId);
          vid.muted = hasWebAudio || activeVidClip.volume <= 0.01;
          vid.volume = Math.max(0, Math.min(1, activeVidClip.volume));

          if (Math.abs(vid.currentTime - srcTime) > 0.32) {
            try {
              vid.currentTime = srcTime;
            } catch {
              // ignore
            }
          }
          if (vid.paused) {
            void vid.play().catch(() => {
              // Si Safari bloquea audio nativo sin mute, reintentar en mute para que al menos el vídeo reproduzca
              vid.muted = true;
              void vid.play().catch(() => undefined);
            });
          }
        } else {
          if (!vid.paused) vid.pause();
          vid.muted = true;
          if (Math.abs(vid.currentTime - srcTime) > 0.04) {
            try {
              vid.currentTime = srcTime;
            } catch {
              // ignore
            }
          }
        }
      }
    }
  }, []);

  // Render preview canvas at current playhead
  const paintPreviewAt = useCallback(
    (t: number) => {
      const canvas = previewCanvasRef.current;
      const proj = projectRef.current;
      if (!canvas || !proj) return;
      const dims = ASPECT_DIMENSIONS[proj.aspectRatio];
      // Preview canvas at half-res (540p) for ultra-smooth 60fps on iPhone
      const pw = Math.round(dims.w / 2);
      const ph = Math.round(dims.h / 2);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      syncActiveVideo(t, isPlayingRef.current);
      renderEditorFrame(ctx, proj, sourcesRef.current, t);
    },
    [syncActiveVideo]
  );

  useEffect(() => {
    if (!isPlayingRef.current) {
      paintPreviewAt(playhead);
    }
  }, [project, playhead, paintPreviewAt]);

  // Stop Web Audio, videos & playback loop
  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    for (const vid of sourcesRef.current.videos.values()) {
      try {
        if (!vid.paused) vid.pause();
        vid.muted = true;
      } catch {
        // ignore
      }
    }
    for (const node of activeNodesRef.current) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // ignore
      }
    }
    activeNodesRef.current = [];
  }, []);

  // Mantener visible el cursor en la línea de tiempo si sale de pantalla al reproducir
  const syncMobileScrollToTime = useCallback(
    (t: number) => {
      const sc = timelineScrollRef.current;
      if (!sc) return;
      const headOffset = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;
      const x = headOffset + t * pxPerSec;
      const viewLeft = sc.scrollLeft + headOffset;
      const viewRight = sc.scrollLeft + sc.clientWidth - 36;
      if (x > viewRight) {
        sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.35);
      } else if (x < viewLeft) {
        sc.scrollLeft = Math.max(0, x - headOffset - 24);
      }
    },
    [isMobileView, pxPerSec]
  );

  // Start real playback (canvas + active <video> + synced Web Audio clips)
  const startPlayback = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const dur = getProjectDuration(proj.clips);
    if (dur <= 0.05) {
      showToast("Añade un clip para reproducir");
      return;
    }

    stopPlayback();
    const startAt = playheadRef.current >= dur - 0.05 ? 0 : playheadRef.current;
    setPlayhead(startAt);
    playheadRef.current = startAt;

    // Iniciar vídeo activo dentro del gesto directo del usuario (obligatorio en iOS Safari)
    isPlayingRef.current = true;
    setIsPlaying(true);
    syncActiveVideo(startAt, true);

    // Schedule Web Audio clips
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      if (!liveAudioCtxRef.current || liveAudioCtxRef.current.state === "closed") {
        liveAudioCtxRef.current = new Ctx();
      }
      const ctx = liveAudioCtxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const baseWhen = ctx.currentTime + 0.03;

      for (const clip of proj.clips) {
        if (clip.track === "text" || !clip.mediaId || clip.volume <= 0.001) continue;
        const clipEnd = clip.start + clip.duration;
        if (clipEnd <= startAt) continue;

        let buf = audioBuffersRef.current.get(clip.mediaId);
        if (!buf) continue;
        if (clip.reversed) {
          let rev = reversedAudioBuffersRef.current.get(clip.mediaId);
          if (!rev) {
            rev = reverseAudioBuffer(buf);
            reversedAudioBuffersRef.current.set(clip.mediaId, rev);
          }
          buf = rev;
        }

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = clip.speed || 1;
        const gain = ctx.createGain();
        const targetVol = Math.max(0.0001, Math.min(1.5, clip.volume));
        src.connect(gain);
        gain.connect(ctx.destination);

        const delayFromNow = Math.max(0, clip.start - startAt);
        const alreadyIntoClip = Math.max(0, startAt - clip.start);
        const offsetInSource = Math.max(
          0,
          Math.min(buf.duration - 0.02, clip.trimStart + alreadyIntoClip * (clip.speed || 1))
        );
        const remainTimeline = clip.duration - alreadyIntoClip;
        const playDur = Math.max(0.02, remainTimeline * (clip.speed || 1));

        const whenStart = baseWhen + delayFromNow;
        const whenEnd = whenStart + remainTimeline;
        if (clip.fadeIn > 0.01 && alreadyIntoClip < clip.fadeIn) {
          const frac = alreadyIntoClip / clip.fadeIn;
          gain.gain.setValueAtTime(Math.max(0.0001, targetVol * frac), whenStart);
          gain.gain.linearRampToValueAtTime(
            targetVol,
            Math.min(whenEnd, whenStart + (clip.fadeIn - alreadyIntoClip))
          );
        } else {
          gain.gain.setValueAtTime(targetVol, whenStart);
        }
        if (clip.fadeOut > 0.01 && remainTimeline > 0.02) {
          const fadeOutStart = Math.max(whenStart, whenEnd - clip.fadeOut);
          gain.gain.setValueAtTime(targetVol, fadeOutStart);
          gain.gain.linearRampToValueAtTime(0.0001, whenEnd);
        }

        try {
          src.start(whenStart, offsetInSource, Math.min(buf.duration - offsetInSource, playDur));
          activeNodesRef.current.push(src);
        } catch {
          // ignore scheduling edge
        }
      }
    }

    playStartWallRef.current = performance.now();
    playStartSecRef.current = startAt;

    const tick = (now: number) => {
      if (!isPlayingRef.current) return;
      const elapsed = (now - playStartWallRef.current) / 1000;
      const t = playStartSecRef.current + elapsed;
      if (t >= dur) {
        setPlayhead(dur);
        playheadRef.current = dur;
        stopPlayback();
        paintPreviewAt(dur);
        syncMobileScrollToTime(dur);
        return;
      }
      setPlayhead(t);
      playheadRef.current = t;
      paintPreviewAt(t);
      syncMobileScrollToTime(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [paintPreviewAt, showToast, stopPlayback, syncActiveVideo, syncMobileScrollToTime]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) stopPlayback();
    else startPlayback();
  }, [startPlayback, stopPlayback]);

  // Add a MediaAsset onto the timeline at playhead (or end of track)
  const addMediaToTimeline = useCallback(
    (asset: MediaAsset) => {
      commitProject((prev) => {
        const track = asset.kind === "audio" ? "audio" : "video";
        const trackClips = prev.clips.filter((c) => c.track === track);
        const endOfTrack = trackClips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
        const startPos = track === "audio" && trackClips.length === 0 ? 0 : endOfTrack;
        const clip = createClipFromMedia(asset, startPos);
        setSelectedClipId(clip.id);
        return {
          ...prev,
          bpm: asset.beatMeta?.bpm ? Math.round(asset.beatMeta.bpm) : prev.bpm,
          beatMeta: asset.beatMeta ?? prev.beatMeta,
          showBeatOverlay: asset.beatMeta ? true : prev.showBeatOverlay,
          clips: [...prev.clips, clip],
        };
      });
      setMobileSheet(null);
      showToast(`Añadido: ${asset.name}`);
    },
    [commitProject, showToast]
  );

  // Import local files from device
  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      const proj = projectRef.current;
      if (!proj || files.length === 0) return;

      const list = Array.from(files);
      const ac = new AbortController();
      const showCatTimer = window.setTimeout(() => {
        setBusyTask((b) => (b ? { ...b, showCat: true } : b));
      }, 1200);
      setBusyTask({
        title: "Importando medios",
        stage: `Leyendo ${list[0].name}…`,
        progress: 10,
        showCat: false,
        abortController: ac,
      });

      try {
        const newAssets: MediaAsset[] = [];
        for (let i = 0; i < list.length; i++) {
          if (ac.signal.aborted) break;
          const file = list[i];
          setBusyTask((b) =>
            b
              ? {
                  ...b,
                  stage: `Procesando ${file.name} (${i + 1}/${list.length})…`,
                  progress: Math.round(((i + 0.5) / list.length) * 90),
                }
              : b
          );
          const { asset, audioBuffer, normalizedBlob } = await probeMediaFile(file, file.name, "device");
          const storedBlob = normalizedBlob ?? file;
          await saveMediaBlob(proj.id, asset.id, storedBlob);
          await hydrateMediaBlob(asset, storedBlob);
          if (audioBuffer) audioBuffersRef.current.set(asset.id, audioBuffer);
          newAssets.push(asset);
        }

        if (newAssets.length > 0) {
          commitProject((prev) => {
            const nextClips = [...prev.clips];
            let lastId: string | null = null;
            for (const asset of newAssets) {
              const track = asset.kind === "audio" ? "audio" : "video";
              const endOfTrack = nextClips
                .filter((c) => c.track === track)
                .reduce((m, c) => Math.max(m, c.start + c.duration), 0);
              const startPos = track === "audio" && endOfTrack === 0 ? 0 : endOfTrack;
              const clip = createClipFromMedia(asset, startPos);
              nextClips.push(clip);
              lastId = clip.id;
            }
            if (lastId) setSelectedClipId(lastId);
            return {
              ...prev,
              media: [...prev.media, ...newAssets],
              clips: nextClips,
            };
          });
          setMobileSheet(null);
          showToast(
            newAssets.length === 1
              ? `Importado: ${newAssets[0].name}`
              : `${newAssets.length} archivos importados`
          );
        }
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") {
          showToast(err instanceof Error ? err.message : "Error al importar archivo");
        }
      } finally {
        window.clearTimeout(showCatTimer);
        setBusyTask(null);
      }
    },
    [commitProject, hydrateMediaBlob, showToast]
  );

  // Load Beats list when opening "Mis beats" tab
  const loadBeatsList = useCallback(async () => {
    if (beatProjects.length > 0 || beatsLoading) return;
    setBeatsLoading(true);
    setBeatsError(null);
    try {
      const res = await fetchBeatProjects();
      setBeatProjects(res.items || []);
    } catch (e) {
      setBeatsError(e instanceof Error ? e.message : "No se pudieron cargar tus beats");
    } finally {
      setBeatsLoading(false);
    }
  }, [beatProjects.length, beatsLoading]);

  useEffect(() => {
    if (mediaSourceTab === "beats" || railTab === "audio" || mobileSheet === "audio") {
      void loadBeatsList();
    }
  }, [mediaSourceTab, railTab, mobileSheet, loadBeatsList]);

  async function handleOpenBeatProject(bp: BeatProject) {
    setBeatsLoading(true);
    setBeatsError(null);
    try {
      const detail = await fetchBeatProjectDetail(bp.id);
      setActiveBeatProject(detail);
    } catch (e) {
      setBeatsError(e instanceof Error ? e.message : "No se pudo abrir el proyecto");
    } finally {
      setBeatsLoading(false);
    }
  }

  async function handleImportBeatTrack(track: BeatTrack) {
    const proj = projectRef.current;
    const url = track.active_version?.stream_url;
    if (!proj || !url) {
      showToast("Este beat no tiene audio disponible");
      return;
    }
    const ac = new AbortController();
    setBusyTask({
      title: "Importando beat",
      stage: `Descargando «${track.title}»…`,
      progress: 25,
      showCat: true,
      abortController: ac,
    });
    try {
      const resp = await fetch(url, { signal: ac.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const filename = `${track.title}.mp3`;
      const { asset, audioBuffer } = await probeMediaFile(blob, filename, "beats");
      asset.beatMeta = {
        title: track.title,
        authorHandle: "808monchi",
        collaborators: track.collaborators_instagram || [],
        bpm: track.bpm,
        musicalKey: track.musical_key,
      };
      await saveMediaBlob(proj.id, asset.id, blob);
      await hydrateMediaBlob(asset, blob);
      if (audioBuffer) audioBuffersRef.current.set(asset.id, audioBuffer);

      commitProject((prev) => {
        const clip = createClipFromMedia(asset, 0);
        setSelectedClipId(clip.id);
        return {
          ...prev,
          bpm: track.bpm ? Math.round(track.bpm) : prev.bpm,
          beatMeta: asset.beatMeta ?? prev.beatMeta,
          showBeatOverlay: true,
          media: [...prev.media, asset],
          clips: [...prev.clips, clip],
        };
      });
      setMobileSheet(null);
      showToast(`Beat añadido: ${track.title}`);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        showToast(err instanceof Error ? err.message : "Error importando beat");
      }
    } finally {
      setBusyTask(null);
    }
  }

  // Toggle Reverse on a clip (builds real reversed video strip & audio buffer in background)
  const handleToggleReverse = useCallback(
    async (clip: TimelineClip) => {
      if (clip.track === "text" || !clip.mediaId) return;
      const nextRev = !clip.reversed;
      if (!nextRev) {
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, reversed: false } : c)),
        }));
        showToast("Reversa desactivada");
        return;
      }

      const asset = projectRef.current?.media.find((m) => m.id === clip.mediaId);
      const blob = blobsRef.current.get(clip.mediaId);
      if (!asset || !blob) {
        showToast("Falta el archivo original para calcular la reversa");
        return;
      }

      if (asset.kind === "video" && !sourcesRef.current.reversedFrames.has(asset.id)) {
        const ac = new AbortController();
        setBusyTask({
          title: "Preparando reversa",
          stage: "Invirtiendo fotogramas del clip…",
          progress: 5,
          showCat: true,
          abortController: ac,
        });
        try {
          const strip = await buildReversedVideoStrip(blob, {
            onProgress: (p) =>
              setBusyTask((b) =>
                b ? { ...b, progress: p, stage: `Invirtiendo fotogramas (${p}%)…` } : b
              ),
            signal: ac.signal,
          });
          sourcesRef.current.reversedFrames.set(asset.id, strip);
        } catch (err) {
          setBusyTask(null);
          if ((err as Error)?.name === "AbortError") {
            showToast("Reversa cancelada");
          } else {
            showToast(err instanceof Error ? err.message : "No se pudo invertir el vídeo");
          }
          return;
        }
        setBusyTask(null);
      }

      const baseAudio = audioBuffersRef.current.get(asset.id);
      if (baseAudio && !reversedAudioBuffersRef.current.has(asset.id)) {
        reversedAudioBuffersRef.current.set(asset.id, reverseAudioBuffer(baseAudio));
      }

      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, reversed: true } : c)),
      }));
      showToast("Reversa activada");
    },
    [commitProject, showToast]
  );

  const ensureTrackingForClip = useCallback(
    async (clip: TimelineClip, override?: Partial<TrackingSettings>) => {
      if (!clip.mediaId) return;
      const asset = projectRef.current?.media.find((m) => m.id === clip.mediaId);
      const blob = blobsRef.current.get(clip.mediaId);
      if (!asset || !blob) {
        showToast("Falta el archivo original para calcular Tracking");
        return;
      }
      if (asset.kind !== "video") {
        showToast("Tracking necesita un clip de vídeo con movimiento");
        return;
      }
      const cfg: Partial<TrackingSettings> = {
        sensitivity: override?.sensitivity ?? clip.trackingSensitivity ?? DEFAULT_TRACKING_SETTINGS.sensitivity,
        maxBoxes: override?.maxBoxes ?? clip.trackingMaxBoxes ?? DEFAULT_TRACKING_SETTINGS.maxBoxes,
        minSize: override?.minSize ?? clip.trackingMinSize ?? DEFAULT_TRACKING_SETTINGS.minSize,
      };
      const wantKey = trackingSettingsKey(cfg);
      const cached = sourcesRef.current.trackingData?.get(asset.id);
      if (cached && cached.settingsKey === wantKey) return;

      const ac = new AbortController();
      setBusyTask({
        title: "Calculando Tracking",
        stage: "Detectando movimiento real del vídeo…",
        progress: 4,
        showCat: true,
        abortController: ac,
      });
      try {
        const data = await precomputeClipTracking(
          blob,
          asset.id,
          asset.duration || clip.sourceDuration || 5,
          cfg,
          (p) =>
            setBusyTask((b) =>
              b ? { ...b, progress: p, stage: `Analizando movimiento (${p}%)…` } : b
            ),
          ac.signal
        );
        if (!sourcesRef.current.trackingData) sourcesRef.current.trackingData = new Map();
        sourcesRef.current.trackingData.set(asset.id, data);
        setBusyTask(null);
        // Redibujar fotograma actual inmediatamente
        const canvas = previewCanvasRef.current;
        const proj = projectRef.current;
        if (canvas && proj) {
          const ctx = canvas.getContext("2d");
          if (ctx) renderEditorFrame(ctx, proj, sourcesRef.current, playheadRef.current);
        }
        showToast("Tracking calculado sobre el vídeo");
      } catch (err) {
        setBusyTask(null);
        if ((err as Error)?.name === "AbortError") {
          showToast("Tracking cancelado");
        } else {
          showToast(err instanceof Error ? err.message : "No se pudo calcular Tracking");
        }
      }
    },
    [showToast]
  );

  const ensurePersonMasksForClip = useCallback(
    async (clip: TimelineClip) => {
      if (!clip.mediaId) return;
      const asset = projectRef.current?.media.find((m) => m.id === clip.mediaId);
      const blob = blobsRef.current.get(clip.mediaId);
      if (!asset || !blob || asset.kind === "audio") return;
      if (sourcesRef.current.personMasks?.has(asset.id)) return;

      const ac = new AbortController();
      setBusyTask({
        title: "Preparando Pixel persona",
        stage: "Segmentando silueta de la persona…",
        progress: 4,
        showCat: true,
        abortController: ac,
      });
      try {
        const strip = await precomputePersonMasks(
          blob,
          asset.kind,
          asset.id,
          asset.duration || clip.sourceDuration || 4,
          (p) =>
            setBusyTask((b) =>
              b ? { ...b, progress: p, stage: `Segmentando persona (${p}%)…` } : b
            ),
          ac.signal
        );
        if (!sourcesRef.current.personMasks) sourcesRef.current.personMasks = new Map();
        sourcesRef.current.personMasks.set(asset.id, strip);
        setBusyTask(null);
        const canvas = previewCanvasRef.current;
        const proj = projectRef.current;
        if (canvas && proj) {
          const ctx = canvas.getContext("2d");
          if (ctx) renderEditorFrame(ctx, proj, sourcesRef.current, playheadRef.current);
        }
        showToast("Pixel persona listo");
      } catch (err) {
        setBusyTask(null);
        if ((err as Error)?.name === "AbortError") showToast("Pixel persona cancelado");
        else showToast(err instanceof Error ? err.message : "No se pudo segmentar la persona");
      }
    },
    [showToast]
  );

  const ensureDepthForClip = useCallback(
    async (clip: TimelineClip) => {
      if (!clip.mediaId) return;
      const asset = projectRef.current?.media.find((m) => m.id === clip.mediaId);
      const blob = blobsRef.current.get(clip.mediaId);
      if (!asset || !blob || asset.kind === "audio") return;
      if (sourcesRef.current.depthMaps?.has(asset.id)) return;

      const ac = new AbortController();
      setBusyTask({
        title: "Calculando Profundidad",
        stage: "Cargando modelo de profundidad…",
        progress: 4,
        showCat: true,
        abortController: ac,
      });
      try {
        const strip = await precomputeDepthMaps(
          blob,
          asset.kind,
          asset.id,
          asset.duration || clip.sourceDuration || 4,
          (p, st) =>
            setBusyTask((b) =>
              b ? { ...b, progress: p, stage: st || `Calculando profundidad (${p}%)…` } : b
            ),
          ac.signal
        );
        if (!sourcesRef.current.depthMaps) sourcesRef.current.depthMaps = new Map();
        sourcesRef.current.depthMaps.set(asset.id, strip);
        setBusyTask(null);
        const canvas = previewCanvasRef.current;
        const proj = projectRef.current;
        if (canvas && proj) {
          const ctx = canvas.getContext("2d");
          if (ctx) renderEditorFrame(ctx, proj, sourcesRef.current, playheadRef.current);
        }
        showToast(`Profundidad lista (${strip.modelUsed})`);
      } catch (err) {
        setBusyTask(null);
        if ((err as Error)?.name === "AbortError") showToast("Profundidad cancelada");
        else showToast(err instanceof Error ? err.message : "No se pudo calcular la profundidad");
      }
    },
    [showToast]
  );

  const handleSelectEffect = useCallback(
    (effect: EffectKind) => {
      const clip = projectRef.current?.clips.find((c) => c.id === selectedClipId);
      if (!clip || clip.track !== "video") return;
      const patch: Partial<TimelineClip> = { effect };
      if (effect === "pixel-person" && clip.effectVariant === undefined) {
        patch.effectVariant = true; // pulso al BPM activado por defecto
      }
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)),
      }));
      const nextClip = { ...clip, ...patch };
      if (effect === "tracking") {
        void ensureTrackingForClip(nextClip);
      } else if (effect === "pixel-person") {
        void ensurePersonMasksForClip(nextClip);
      } else if (effect === "depth") {
        void ensureDepthForClip(nextClip);
      }
    },
    [selectedClipId, commitProject, ensureTrackingForClip, ensurePersonMasksForClip, ensureDepthForClip]
  );

  // Clip actions
  const handleSplitAtPlayhead = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const t = playheadRef.current;
    const target =
      (selectedClipId && proj.clips.find((c) => c.id === selectedClipId)) ||
      proj.clips.find((c) => t > c.start + MIN_CLIP_DUR && t < c.start + c.duration - MIN_CLIP_DUR);
    if (!target) {
      showToast("Coloca el cursor dentro de un clip para dividir");
      return;
    }
    const res = splitClipAt(proj.clips, target.id, t);
    if (!res.rightId) {
      showToast("El cursor está demasiado cerca del borde del clip");
      return;
    }
    commitProject((prev) => ({ ...prev, clips: res.clips }));
    setSelectedClipId(res.rightId);
    showToast("Clip dividido");
  }, [commitProject, selectedClipId, showToast]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedClipId) return;
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.id !== selectedClipId),
    }));
    setSelectedClipId(null);
    showToast("Clip eliminado (Ctrl+Z para deshacer)");
  }, [commitProject, selectedClipId, showToast]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedClipId) return;
    commitProject((prev) => {
      const res = duplicateClip(prev.clips, selectedClipId);
      if (res.newId) setSelectedClipId(res.newId);
      return { ...prev, clips: res.clips };
    });
    showToast("Clip duplicado");
  }, [commitProject, selectedClipId, showToast]);

  const handleAddText = useCallback(() => {
    const clip = createTextClip(playheadRef.current, "Tu texto");
    commitProject((prev) => ({ ...prev, clips: [...prev.clips, clip] }));
    setSelectedClipId(clip.id);
    if (isMobileView) setMobileSheet("text");
    showToast("Texto añadido");
  }, [commitProject, isMobileView, showToast]);

  const updateSelectedClip = useCallback(
    (patch: Partial<TimelineClip>, recordHistory = true) => {
      if (!selectedClipId) return;
      commitProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c)),
        }),
        recordHistory
      );
    },
    [commitProject, selectedClipId]
  );

  const jumpCut = useCallback(
    (dir: -1 | 1) => {
      const proj = projectRef.current;
      if (!proj) return;
      const cuts = getCutPoints(proj.clips);
      const t = playheadRef.current;
      let target = t;
      if (dir < 0) {
        const prev = [...cuts].reverse().find((c) => c < t - 0.04);
        target = prev ?? 0;
      } else {
        const next = cuts.find((c) => c > t + 0.04);
        target = next ?? cuts[cuts.length - 1] ?? 0;
      }
      stopPlayback();
      setPlayhead(target);
      syncMobileScrollToTime(target);
    },
    [stopPlayback, syncMobileScrollToTime]
  );

  // Desktop CapCut keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (mod && key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((mod && key === "z" && e.shiftKey) || (mod && key === "y")) {
        e.preventDefault();
        handleRedo();
      } else if (mod && key === "b") {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (mod && key === "d") {
        e.preventDefault();
        handleDuplicateSelected();
      } else if (!mod && key === "a") {
        setTool("select");
      } else if (!mod && key === "b") {
        setTool("blade");
      } else if (!mod && key === "n") {
        setMagnet((m) => !m);
      } else if (!mod && key === "q" && selectedClipId) {
        e.preventDefault();
        commitProject((prev) => ({
          ...prev,
          clips: rippleTrimLeft(prev.clips, selectedClipId, playheadRef.current),
        }));
      } else if (!mod && key === "w" && selectedClipId) {
        e.preventDefault();
        commitProject((prev) => ({
          ...prev,
          clips: rippleTrimRight(prev.clips, selectedClipId, playheadRef.current),
        }));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedClipId) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stopPlayback();
        const step = e.shiftKey ? FPS_STEP * 5 : FPS_STEP;
        const next = Math.max(0, playheadRef.current - step);
        setPlayhead(next);
        syncMobileScrollToTime(next);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stopPlayback();
        const step = e.shiftKey ? FPS_STEP * 5 : FPS_STEP;
        const next = Math.min(Math.max(totalDuration, 0), playheadRef.current + step);
        setPlayhead(next);
        syncMobileScrollToTime(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        jumpCut(-1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        jumpCut(1);
      } else if (e.key === "Home") {
        e.preventDefault();
        stopPlayback();
        setPlayhead(0);
        syncMobileScrollToTime(0);
      } else if (e.key === "End") {
        e.preventDefault();
        stopPlayback();
        setPlayhead(totalDuration);
        syncMobileScrollToTime(totalDuration);
      } else if (e.shiftKey && key === "z") {
        e.preventDefault();
        const sc = timelineScrollRef.current;
        if (sc && totalDuration > 0.5) {
          const fit = Math.max(20, Math.min(140, (sc.clientWidth - 90) / totalDuration));
          setPxPerSec(Math.round(fit));
        }
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setPxPerSec((p) => Math.min(180, p + 14));
      } else if (mod && e.key === "-") {
        e.preventDefault();
        setPxPerSec((p) => Math.max(18, p - 14));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    commitProject,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleRedo,
    handleSplitAtPlayhead,
    handleUndo,
    jumpCut,
    selectedClipId,
    stopPlayback,
    syncMobileScrollToTime,
    togglePlay,
    totalDuration,
  ]);

  // Export MP4 handler
  async function handleStartExport() {
    const proj = projectRef.current;
    if (!proj) return;
    stopPlayback();
    setExportError(null);
    if (exportDone?.url) URL.revokeObjectURL(exportDone.url);
    setExportDone(null);

    const ac = new AbortController();
    setBusyTask({
      title: "Exportando MP4",
      stage: "Preparando vídeo y audio…",
      progress: 2,
      showCat: true,
      abortController: ac,
    });

    try {
      const res = await exportEditorProjectToMp4({
        project: proj,
        sources: sourcesRef.current,
        audioBuffers: audioBuffersRef.current,
        mediaBlobs: blobsRef.current,
        resolution: exportRes,
        fps: 30,
        onProgress: (pct, stage) => {
          setBusyTask((b) => (b ? { ...b, progress: pct, stage } : b));
        },
        signal: ac.signal,
      });

      const url = URL.createObjectURL(res.blob);
      const safeName =
        (proj.title || "monchihub_video")
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/gi, "_")
          .replace(/^_+|_+$/g, "") || "monchihub_video";
      const filename = `${safeName}_${proj.aspectRatio.replace(":", "x")}.mp4`;

      setExportDone({
        url,
        filename,
        sizeMb: (res.blob.size / (1024 * 1024)).toFixed(2),
        audioSummary: `${res.audioReport.sampleRate ?? 48000} Hz · ${
          res.audioReport.channels ?? 2
        } canales AAC verificados`,
        engine: res.engine,
      });

      // Trigger automatic download
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        showToast("Exportación cancelada");
      } else {
        setExportError(err instanceof Error ? err.message : "Error al exportar el MP4");
      }
    } finally {
      setBusyTask(null);
    }
  }

  // Timeline drag & trim pointer interaction
  const startClipDrag = (
    e: ReactPointerEvent,
    clip: TimelineClip,
    mode: "move" | "trim-l" | "trim-r"
  ) => {
    e.stopPropagation();
    const proj = projectRef.current;
    if (!proj) return;

    if (tool === "blade" && mode === "move") {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const relPx = e.clientX - rect.left;
      const cutSec = clip.start + relPx / pxPerSec;
      const res = splitClipAt(proj.clips, clip.id, cutSec);
      if (res.rightId) {
        commitProject((prev) => ({ ...prev, clips: res.clips }));
        setSelectedClipId(res.rightId);
        showToast("Clip dividido");
      }
      return;
    }

    setSelectedClipId(clip.id);
    stopPlayback();

    const startX = e.clientX;
    const origStart = clip.start;
    const origDur = clip.duration;
    const origTrim = clip.trimStart;
    const snapBefore = proj;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSec;
      if (Math.abs(ev.clientX - startX) > 3) moved = true;
      const thresh = 10 / pxPerSec;

      if (mode === "move") {
        const rawStart = Math.max(0, origStart + dxSec);
        const s = snapTime(rawStart, {
          enabled: magnet,
          clips: snapBefore.clips,
          ignoreClipId: clip.id,
          playhead: playheadRef.current,
          bpm: snapBefore.bpm,
          thresholdSec: thresh,
        });
        setSnapGuideSec(s.snappedTo);
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id ? { ...c, start: s.time } : c
                ),
              }
            : prev
        );
      } else if (mode === "trim-l") {
        const maxShift = origDur - MIN_CLIP_DUR;
        const minShift = -origTrim / (clip.speed || 1);
        const rawShift = Math.max(minShift, Math.min(maxShift, dxSec));
        const s = snapTime(origStart + rawShift, {
          enabled: magnet,
          clips: snapBefore.clips,
          ignoreClipId: clip.id,
          playhead: playheadRef.current,
          bpm: snapBefore.bpm,
          thresholdSec: thresh,
        });
        const appliedShift = Math.max(minShift, Math.min(maxShift, s.time - origStart));
        setSnapGuideSec(s.snappedTo);
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id
                    ? {
                        ...c,
                        start: origStart + appliedShift,
                        duration: origDur - appliedShift,
                        trimStart: Math.max(0, origTrim + appliedShift * (clip.speed || 1)),
                      }
                    : c
                ),
              }
            : prev
        );
      } else if (mode === "trim-r") {
        const maxDur = Math.max(
          MIN_CLIP_DUR,
          (clip.sourceDuration - origTrim) / (clip.speed || 1)
        );
        const rawEnd = origStart + Math.max(MIN_CLIP_DUR, Math.min(maxDur, origDur + dxSec));
        const s = snapTime(rawEnd, {
          enabled: magnet,
          clips: snapBefore.clips,
          ignoreClipId: clip.id,
          playhead: playheadRef.current,
          bpm: snapBefore.bpm,
          thresholdSec: thresh,
        });
        const nextDur = Math.max(MIN_CLIP_DUR, Math.min(maxDur, s.time - origStart));
        setSnapGuideSec(s.snappedTo);
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id ? { ...c, duration: nextDur } : c
                ),
              }
            : prev
        );
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setSnapGuideSec(null);
      if (moved) {
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), snapBefore]);
        setRedoStack([]);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Timeline geometry (playhead arrastrable en escritorio y móvil)
  const headPx = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;
  const mobilePadLeft = 0;
  const timelineEndSec = Math.max(totalDuration + 6, 15);
  const canvasWidthPx = headPx + timelineEndSec * pxPerSec + 120;

  const startPlayheadDrag = (e: ReactPointerEvent, jumpToClick: boolean) => {
    e.stopPropagation();
    const sc = timelineScrollRef.current;
    if (!sc) return;
    stopPlayback();
    setIsScrubbingPlayhead(true);

    const calcTimeFromClientX = (clientX: number) => {
      const rect = sc.getBoundingClientRect();
      const x = clientX - rect.left + sc.scrollLeft - headPx;
      const maxT = Math.max(totalDuration, 0);
      return Math.max(0, Math.min(maxT > 0 ? maxT : timelineEndSec, x / pxPerSec));
    };

    if (jumpToClick) {
      const t0 = calcTimeFromClientX(e.clientX);
      setPlayhead(t0);
      playheadRef.current = t0;
    }

    const onMove = (ev: PointerEvent) => {
      const t = calcTimeFromClientX(ev.clientX);
      setPlayhead(t);
      playheadRef.current = t;
    };

    const onUp = () => {
      setIsScrubbingPlayhead(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleTimelinePinchDown = (e: ReactPointerEvent) => {
    if (!isMobileView) return;
    pinchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPointersRef.current.size === 2) {
      const pts = Array.from(pinchPointersRef.current.values());
      pinchStartDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartPpsRef.current = pxPerSec;
    }
  };
  const handleTimelinePinchMove = (e: ReactPointerEvent) => {
    if (!isMobileView || !pinchPointersRef.current.has(e.pointerId)) return;
    pinchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPointersRef.current.size === 2 && pinchStartDistRef.current > 10) {
      const pts = Array.from(pinchPointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const next = Math.max(20, Math.min(160, Math.round(pinchStartPpsRef.current * (dist / pinchStartDistRef.current))));
      setPxPerSec(next);
    }
  };
  const handleTimelinePinchUp = (e: ReactPointerEvent) => {
    pinchPointersRef.current.delete(e.pointerId);
  };

  const handleRulerSeek = (e: ReactPointerEvent) => {
    startPlayheadDrag(e, true);
  };

  // BPM bar ticks for ruler
  const barSec = getBarDuration(project?.bpm ?? 140);
  const rulerBars = useMemo(() => {
    const out: Array<{ sec: number; barNum: number }> = [];
    for (let i = 0; i * barSec <= timelineEndSec; i++) {
      out.push({ sec: i * barSec, barNum: i + 1 });
    }
    return out;
  }, [barSec, timelineEndSec]);

  if (loadingProject || !project) {
    return (
      <div className="ed-shell items-center justify-center gap-3">
        <CatMascot variant="loading" size={84} interactive={false} />
        <span className="font-mono text-xs text-[var(--label-2)]">Abriendo editor…</span>
      </div>
    );
  }

  // Reusable Media / Beats panel content (used in Desktop side panel AND Mobile bottom sheet)
  const renderMediaPanel = (defaultSource?: MediaSourceTab) => {
    const srcTab = defaultSource ?? mediaSourceTab;
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-1 rounded-[12px] border border-[var(--border)] bg-[var(--fill)] p-1">
          {(
            [
              { id: "device", label: "Dispositivo" },
              { id: "beats", label: "Mis beats" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMediaSourceTab(t.id)}
              className={`min-h-[34px] rounded-[9px] px-2 text-[12px] font-semibold transition-colors ${
                srcTab === t.id
                  ? "bg-[#ffffff] text-[#000000]"
                  : "text-[var(--label-2)] hover:text-[var(--text)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {srcTab === "device" && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border-hi)] bg-[var(--group)] px-2.5 py-2.5 text-[12.5px] font-semibold text-[var(--text)] transition-colors hover:bg-[var(--group-2)]"
              >
                <Upload className="h-4 w-4 shrink-0" />
                <span>Vídeo o foto</span>
              </button>
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="flex min-h-[50px] items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--group)] px-2.5 py-2.5 text-[12.5px] font-semibold text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)]"
              >
                <Music className="h-4 w-4 shrink-0" />
                <span>Audio local</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setMobileSheet(null);
                setDatamoshOpen(true);
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 text-[12.5px] font-semibold text-white transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--fill-2)]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>Datamosh en vivo (cámara o vídeo)</span>
            </button>

            {project.media.length === 0 ? (
              <div className="flex flex-col items-center rounded-[14px] border border-[var(--border)] bg-[var(--group)] px-4 py-6 text-center">
                <CatMascot variant="idle" size={64} interactive={false} />
                <p className="mt-2 text-[12.5px] text-[var(--label-2)]">
                  Importa tu primer vídeo, foto o beat para empezar.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {project.media.map((asset) => (
                  <div
                    key={asset.id}
                    className="group relative flex flex-col overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--group)] text-left transition-colors hover:border-[var(--border-hi)]"
                  >
                    <button
                      type="button"
                      onClick={() => addMediaToTimeline(asset)}
                      className="flex flex-1 flex-col text-left"
                    >
                      <div className="relative flex h-20 w-full items-center justify-center bg-[#000000]">
                        {asset.thumbDataUrl ? (
                          <img
                            src={asset.thumbDataUrl}
                            alt={asset.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Music className="h-6 w-6 text-[var(--ok)]" />
                        )}
                        <span className="absolute right-1.5 bottom-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
                          {formatTimecode(asset.duration, false)}
                        </span>
                        <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-white text-black opacity-90">
                          <Plus className="h-3.5 w-3.5" />
                        </span>
                      </div>
                      <span className="truncate px-2 py-1.5 text-[11.5px] font-medium text-[var(--text)]">
                        {asset.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Quitar ${asset.name}`}
                      title="Quitar archivo"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitProject((p) => ({
                          ...p,
                          media: p.media.filter((m) => m.id !== asset.id),
                          clips: p.clips.filter((c) => c.mediaId !== asset.id),
                        }));
                        showToast(`Eliminado: ${asset.name}`);
                      }}
                      className="absolute top-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-[var(--label-2)] transition-colors hover:bg-[#ff453a] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Sticker opcional del gato exacto */}
            <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--label-2)]">
                  Sticker del gatito
                </span>
                {project.stickerVariant && (
                  <button
                    type="button"
                    onClick={() =>
                      commitProject((p) => ({ ...p, stickerVariant: null }))
                    }
                    className="text-[11px] text-[#ff453a]"
                  >
                    Quitar
                  </button>
                )}
              </div>
              <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                {MASCOT_COVERS.slice(0, 8).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    title={c.label}
                    onClick={() =>
                      commitProject((p) => ({
                        ...p,
                        stickerVariant: p.stickerVariant === c.variant ? null : c.variant,
                      }))
                    }
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border bg-black ${
                      project.stickerVariant === c.variant
                        ? "border-white"
                        : "border-[var(--border)]"
                    }`}
                  >
                    <CatMascot variant={c.variant} size={32} interactive={false} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {srcTab === "beats" && (
          <div className="space-y-2.5">
            {beatsError && <AlertBanner tone="error">{beatsError}</AlertBanner>}
            {activeBeatProject ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setActiveBeatProject(null)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--label-2)] hover:text-[var(--text)]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Todos los proyectos
                </button>
                <p className="text-[13px] font-semibold text-[var(--text)]">
                  {activeBeatProject.title}
                </p>
                {activeBeatProject.tracks.length === 0 ? (
                  <p className="text-[12px] text-[var(--label-3)]">Sin pistas en este proyecto.</p>
                ) : (
                  <div className="space-y-1.5">
                    {activeBeatProject.tracks.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => void handleImportBeatTrack(tr)}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] px-3 py-2 text-left hover:border-[var(--border-hi)]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[12.5px] font-semibold text-[var(--text)]">
                            {tr.title}
                          </div>
                          <div className="font-mono text-[10.5px] text-[var(--label-3)]">
                            {[tr.bpm ? `${tr.bpm} BPM` : "", tr.musical_key || ""]
                              .filter(Boolean)
                              .join(" · ") || "Beat"}
                          </div>
                        </div>
                        <Plus className="h-4 w-4 shrink-0 text-[var(--text)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : beatsLoading ? (
              <div className="flex flex-col items-center py-8">
                <CatMascot variant="loading" size={56} interactive={false} />
                <span className="mt-1 font-mono text-[11px] text-[var(--label-2)]">
                  Cargando beats…
                </span>
              </div>
            ) : beatProjects.length === 0 ? (
              <p className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 text-[12px] text-[var(--label-2)]">
                No se encontraron proyectos en Mis Beats (o el servidor está en reposo). También puedes importar un MP3/WAV desde «Dispositivo».
              </p>
            ) : (
              <div className="space-y-1.5">
                {beatProjects.map((bp) => (
                  <button
                    key={bp.id}
                    type="button"
                    onClick={() => void handleOpenBeatProject(bp)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] px-3 py-2 text-left hover:border-[var(--border-hi)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-[var(--text)]">
                        {bp.title}
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--label-3)]">
                        {bp.track_count} {bp.track_count === 1 ? "beat" : "beats"}
                      </div>
                    </div>
                    <Music className="h-4 w-4 shrink-0 text-[var(--label-2)]" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Contextual Inspector (Desktop right panel & Mobile sheets)
  const renderInspector = (forceProject = false) => {
    if (!selectedClip || forceProject) {
      return (
        <div className="space-y-4">
          <div className="rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5 text-center">
            <SlidersHorizontal className="mx-auto h-5 w-5 text-[var(--label-3)]" />
            <p className="mt-2 text-[12.5px] font-medium text-[var(--label-2)]">
              Selecciona un clip en la línea de tiempo para ver sus ajustes.
            </p>
          </div>

          <div className="space-y-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
              Proyecto
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(["9:16", "1:1", "16:9"] as AspectRatio[]).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => commitProject((p) => ({ ...p, aspectRatio: ar }))}
                  className={`min-h-[34px] rounded-[9px] border text-[12px] font-semibold ${
                    project.aspectRatio === ar
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {ar}
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--label-2)]">
              <span>BPM rejilla</span>
              <input
                type="number"
                min={50}
                max={240}
                value={project.bpm}
                onChange={(e) =>
                  commitProject(
                    (p) => ({ ...p, bpm: Math.max(50, Math.min(240, Number(e.target.value) || 140)) }),
                    false
                  )
                }
                className="w-20 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-right font-mono text-[12px] text-[var(--text)]"
              />
            </label>
            {project.beatMeta && (
              <label className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--label-2)]">
                <span>Título y @ del beat</span>
                <input
                  type="checkbox"
                  checked={project.showBeatOverlay}
                  onChange={(e) =>
                    commitProject((p) => ({ ...p, showBeatOverlay: e.target.checked }))
                  }
                  className="h-4 w-4 accent-white"
                />
              </label>
            )}
            <label className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--label-2)]">
              <span>Onda del beat en vídeo</span>
              <input
                type="checkbox"
                checked={Boolean(project.showWaveformOverlay)}
                onChange={(e) =>
                  commitProject((p) => ({ ...p, showWaveformOverlay: e.target.checked }))
                }
                className="h-4 w-4 accent-white"
              />
            </label>
          </div>

          {/* Ritmo / BPM: alinear todos los clips de vídeo/foto al compás */}
          <div className="space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
              Ritmo · {project.bpm} BPM
            </span>
            <p className="text-[11.5px] text-[var(--label-2)]">
              Ajusta todos los vídeos/fotos seguidos al compás del beat:
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { bars: 0.5, label: "½ comp." },
                  { bars: 1, label: "1 comp." },
                  { bars: 2, label: "2 comp." },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.bars}
                  type="button"
                  onClick={() => {
                    commitProject((p) => ({
                      ...p,
                      clips: alignVideoClipsToBars(p.clips, p.bpm, opt.bars),
                    }));
                    showToast(`Clips ajustados a ${opt.label} (${project.bpm} BPM)`);
                  }}
                  className="min-h-[34px] rounded-[9px] border border-[var(--border)] bg-[var(--fill)] font-mono text-[11.5px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                commitProject((p) => ({ ...p, clips: closeTrackGaps(p.clips, "video") }));
                showToast("Huecos cerrados");
              }}
              className="flex min-h-[34px] w-full items-center justify-center rounded-[9px] border border-[var(--border)] bg-[var(--fill)] text-[12px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-[var(--text)]"
            >
              Cerrar huecos en vídeo
            </button>
          </div>
        </div>
      );
    }

    if (selectedClip.track === "text") {
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
              Texto
            </span>
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="text-[12px] font-medium text-[#ff453a]"
            >
              Borrar
            </button>
          </div>
          <textarea
            rows={3}
            value={selectedClip.text ?? ""}
            onChange={(e) =>
              updateSelectedClip({ text: e.target.value, label: e.target.value || "Texto" }, false)
            }
            className="w-full rounded-[12px] border border-[var(--border)] bg-[var(--fill)] p-2.5 text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
          />
          <div>
            <span className="mb-1 block text-[11px] text-[var(--label-3)]">Color</span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "#ffffff", label: "Blanco" },
                  { id: "#f5c518", label: "Amarillo" },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => updateSelectedClip({ textColor: c.id })}
                  className={`flex min-h-[36px] items-center justify-center gap-2 rounded-[10px] border text-[12px] font-semibold ${
                    (selectedClip.textColor ?? "#ffffff") === c.id
                      ? "border-white bg-[var(--group-2)] text-white"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-full border border-white/30"
                    style={{ background: c.id }}
                  />
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-[var(--label-3)]">Tamaño</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "sm", label: "Pequeño" },
                  { id: "md", label: "Medio" },
                  { id: "lg", label: "Grande" },
                ] as Array<{ id: TextSize; label: string }>
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => updateSelectedClip({ textSize: s.id })}
                  className={`min-h-[34px] rounded-[9px] border text-[11.5px] font-semibold ${
                    (selectedClip.textSize ?? "md") === s.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="mb-1 block text-[11px] text-[var(--label-3)]">Posición</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "top", label: "Arriba" },
                  { id: "center", label: "Centro" },
                  { id: "bottom", label: "Abajo" },
                ] as Array<{ id: TextPos; label: string }>
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => updateSelectedClip({ textPos: p.id })}
                  className={`min-h-[34px] rounded-[9px] border text-[11.5px] font-semibold ${
                    (selectedClip.textPos ?? "bottom") === p.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    // Video / Image / Audio Clip Inspector
    return (
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-semibold text-[var(--text)]">
            {selectedClip.label}
          </span>
          <span className="font-mono text-[11px] text-[var(--label-3)]">
            {formatTimecode(selectedClip.duration)}
          </span>
        </div>

        {/* Velocidad */}
        <div>
          <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
            Velocidad
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {([0.5, 1, 2] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() =>
                  commitProject((prev) => ({
                    ...prev,
                    clips: prev.clips.map((c) =>
                      c.id === selectedClip.id ? changeClipSpeed(c, sp) : c
                    ),
                  }))
                }
                className={`min-h-[36px] rounded-[10px] border font-mono text-[12px] font-semibold ${
                  selectedClip.speed === sp
                    ? "border-white bg-white text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>

        {/* Reversa */}
        <button
          type="button"
          onClick={() => void handleToggleReverse(selectedClip)}
          className={`flex min-h-[40px] w-full items-center justify-between rounded-[12px] border px-3 text-[12.5px] font-semibold transition-colors ${
            selectedClip.reversed
              ? "border-white bg-white text-black"
              : "border-[var(--border)] bg-[var(--group)] text-[var(--text)] hover:border-[var(--border-hi)]"
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <RotateCcw className="h-4 w-4" />
            Reversa
          </span>
          <span className="font-mono text-[11px]">{selectedClip.reversed ? "ACTIVA" : "OFF"}</span>
        </button>

        {/* Volumen */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[11.5px] text-[var(--label-2)]">
            <span>Volumen</span>
            <span className="font-mono">{Math.round(selectedClip.volume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={150}
            value={Math.round(selectedClip.volume * 100)}
            onChange={(e) =>
              updateSelectedClip({ volume: Number(e.target.value) / 100 }, false)
            }
            className="w-full accent-white"
          />
        </div>

        {/* Fundidos */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-[var(--label-2)]">
              <span>Fundido in</span>
              <span className="font-mono">{selectedClip.fadeIn.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              value={Math.round(selectedClip.fadeIn * 10)}
              onChange={(e) =>
                updateSelectedClip({ fadeIn: Number(e.target.value) / 10 }, false)
              }
              className="w-full accent-white"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-[var(--label-2)]">
              <span>Fundido out</span>
              <span className="font-mono">{selectedClip.fadeOut.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0}
              max={20}
              value={Math.round(selectedClip.fadeOut * 10)}
              onChange={(e) =>
                updateSelectedClip({ fadeOut: Number(e.target.value) / 10 }, false)
              }
              className="w-full accent-white"
            />
          </div>
        </div>

        {/* Rellenar / Ajustar + Fondo (solo pista vídeo/foto) */}
        {selectedClip.track === "video" && (
          <>
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Encuadre
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "fill", label: "Rellenar" },
                    { id: "fit", label: "Ajustar" },
                  ] as Array<{ id: FitMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateSelectedClip({ fitMode: m.id })}
                    className={`min-h-[34px] rounded-[9px] border text-[12px] font-semibold ${
                      selectedClip.fitMode === m.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {selectedClip.fitMode === "fit" && (
              <div>
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  Fondo
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "black", label: "Negro" },
                      { id: "blur", label: "Desenfocado" },
                    ] as Array<{ id: BgMode; label: string }>
                  ).map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => updateSelectedClip({ bgMode: b.id })}
                      className={`min-h-[34px] rounded-[9px] border text-[12px] font-semibold ${
                        selectedClip.bgMode === b.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Duración exacta al compás (BPM) */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Duración al compás ({project.bpm} BPM)
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    { bars: 0.5, label: "½" },
                    { bars: 1, label: "1" },
                    { bars: 2, label: "2" },
                    { bars: 4, label: "4" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.bars}
                    type="button"
                    onClick={() => {
                      const target = Math.max(
                        MIN_CLIP_DUR,
                        getBarDuration(project.bpm) * opt.bars
                      );
                      const maxDur = Math.max(
                        MIN_CLIP_DUR,
                        (selectedClip.sourceDuration - selectedClip.trimStart) /
                          (selectedClip.speed || 1)
                      );
                      updateSelectedClip({ duration: Math.min(target, maxDur) });
                      showToast(`Clip a ${opt.label} compás`);
                    }}
                    className="min-h-[34px] rounded-[9px] border border-[var(--border)] bg-[var(--fill)] font-mono text-[11.5px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
                  >
                    {opt.label}c
                  </button>
                ))}
              </div>
            </div>

            {/* Movimiento suave (Ken Burns) */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Movimiento
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {MOTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateSelectedClip({ motion: m.id })}
                    className={`min-h-[34px] rounded-[9px] border px-1 text-[11.5px] font-semibold ${
                      (selectedClip.motion ?? "none") === m.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Zoom manual */}
            <div>
              <div className="mb-1 flex items-center justify-between text-[11.5px] text-[var(--label-2)]">
                <span>Zoom</span>
                <span className="font-mono">{(selectedClip.scale ?? 1).toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={100}
                max={200}
                value={Math.round((selectedClip.scale ?? 1) * 100)}
                onChange={(e) =>
                  updateSelectedClip({ scale: Number(e.target.value) / 100 }, false)
                }
                className="w-full accent-white"
              />
            </div>

            {/* Ajustes de color (Brillo, Contraste, Saturación) */}
            <div className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  Color
                </span>
                {((selectedClip.brightness ?? 100) !== 100 ||
                  (selectedClip.contrast ?? 100) !== 100 ||
                  (selectedClip.saturation ?? 100) !== 100) && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedClip({ brightness: 100, contrast: 100, saturation: 100 })
                    }
                    className="text-[11px] text-[var(--label-2)] underline hover:text-white"
                  >
                    Restablecer
                  </button>
                )}
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>Brillo</span>
                  <span className="font-mono">{selectedClip.brightness ?? 100}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={150}
                  value={selectedClip.brightness ?? 100}
                  onChange={(e) =>
                    updateSelectedClip({ brightness: Number(e.target.value) }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>Contraste</span>
                  <span className="font-mono">{selectedClip.contrast ?? 100}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={150}
                  value={selectedClip.contrast ?? 100}
                  onChange={(e) =>
                    updateSelectedClip({ contrast: Number(e.target.value) }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>Saturación</span>
                  <span className="font-mono">{selectedClip.saturation ?? 100}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={selectedClip.saturation ?? 100}
                  onChange={(e) =>
                    updateSelectedClip({ saturation: Number(e.target.value) }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            {/* Efecto rápido y Transición de entrada (accesible también desde móvil) */}
            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Efecto
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {EFFECTS.map((ef) => (
                  <button
                    key={ef.id}
                    type="button"
                    onClick={() => handleSelectEffect(ef.id)}
                    className={`min-h-[34px] rounded-[9px] border px-1 text-[10.5px] font-semibold leading-tight ${
                      selectedClip.effect === ef.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {ef.label}
                  </button>
                ))}
              </div>
              {selectedClip.effect === "tracking" && (
                <div className="mt-2.5 space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2.5">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                      <span>Sensibilidad</span>
                      <span className="font-mono">{selectedClip.trackingSensitivity ?? 52}</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={90}
                      value={selectedClip.trackingSensitivity ?? 52}
                      onChange={(e) =>
                        updateSelectedClip({ trackingSensitivity: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                      <span>Cantidad de cajas</span>
                      <span className="font-mono">{selectedClip.trackingMaxBoxes ?? 14}</span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={30}
                      value={selectedClip.trackingMaxBoxes ?? 14}
                      onChange={(e) =>
                        updateSelectedClip({ trackingMaxBoxes: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                      <span>Tamaño mínimo</span>
                      <span className="font-mono">{selectedClip.trackingMinSize ?? 3}%</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={selectedClip.trackingMinSize ?? 3}
                      onChange={(e) =>
                        updateSelectedClip({ trackingMinSize: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      {(["#ffffff", "#ff4f9a", "#f5c518"] as const).map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => updateSelectedClip({ trackingColor: col })}
                          className={`h-5 w-5 rounded-full border ${
                            (selectedClip.trackingColor ?? "#ffffff") === col
                              ? "border-white ring-2 ring-white/50"
                              : "border-white/25"
                          }`}
                          style={{ background: col }}
                          aria-label={`Color ${col}`}
                        />
                      ))}
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--label-2)]">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedClip.trackingLines)}
                        onChange={(e) => updateSelectedClip({ trackingLines: e.target.checked })}
                        className="h-3.5 w-3.5 accent-white"
                      />
                      <span>Conectar</span>
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={() => void ensureTrackingForClip(selectedClip)}
                    className="w-full rounded-full bg-white py-1.5 text-[11.5px] font-bold text-black hover:bg-[#e5e5ea]"
                  >
                    Aplicar ajustes de Tracking
                  </button>
                </div>
              )}
              {SHADER_EFFECT_UI[selectedClip.effect] && (
                <div className="mt-2.5 space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2.5">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                      <span>{SHADER_EFFECT_UI[selectedClip.effect]!.intensityLabel}</span>
                      <span className="font-mono">{selectedClip.effectIntensity ?? 60}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={selectedClip.effectIntensity ?? 60}
                      onChange={(e) =>
                        updateSelectedClip({ effectIntensity: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  {SHADER_EFFECT_UI[selectedClip.effect]!.paramBLabel && (
                    <div>
                      <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                        <span>{SHADER_EFFECT_UI[selectedClip.effect]!.paramBLabel}</span>
                        <span className="font-mono">{selectedClip.effectParamB ?? 50}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={selectedClip.effectParamB ?? 50}
                        onChange={(e) =>
                          updateSelectedClip({ effectParamB: Number(e.target.value) }, false)
                        }
                        className="w-full accent-white"
                      />
                    </div>
                  )}
                  {SHADER_EFFECT_UI[selectedClip.effect]!.variantLabel && (
                    <label className="flex items-center justify-between pt-0.5 text-[11.5px] text-[var(--label-2)]">
                      <span>{SHADER_EFFECT_UI[selectedClip.effect]!.variantLabel}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedClip.effectVariant)}
                        onChange={(e) => updateSelectedClip({ effectVariant: e.target.checked })}
                        className="h-3.5 w-3.5 accent-white"
                      />
                    </label>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => navigate("/monchi-editor")}
                className="mt-2.5 flex w-full items-center justify-between gap-2 rounded-[11px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 text-left transition-colors hover:border-[var(--border-hi)]"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-white">
                    Profundidad · Pixel persona · Slit-scan
                  </div>
                  <div className="text-[10.5px] text-[var(--label-3)]">
                    En Monchi Editor (app de Windows con GPU)
                  </div>
                </div>
                <Download className="h-3.5 w-3.5 shrink-0 text-[var(--label-2)]" />
              </button>
            </div>

            <div>
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Transición de entrada
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {TRANSITIONS.map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => updateSelectedClip({ transitionIn: tr.id })}
                    className={`min-h-[34px] rounded-[9px] border px-2 text-[11.5px] font-semibold ${
                      selectedClip.transitionIn === tr.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {tr.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div
      className="ed-shell"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          if (!isDraggingFile) setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        if (e.dataTransfer?.files?.length) {
          void handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {isDraggingFile && (
        <div className="ed-drop-overlay">
          <div className="flex flex-col items-center gap-3 rounded-[20px] border border-dashed border-white/50 bg-[var(--group)] px-8 py-6 text-center">
            <Upload className="h-8 w-8 text-white" />
            <span className="text-[15px] font-bold text-white">
              Suelta aquí tus vídeos, fotos o audios
            </span>
          </div>
        </div>
      )}
      {/* Pool oculto en DOM para que Safari iOS decodifique los <video> al pintarlos en canvas */}
      <div
        ref={videoPoolRef}
        aria-hidden="true"
        style={{
          position: "fixed",
          left: "-9999px",
          top: 0,
          width: "2px",
          height: "2px",
          opacity: 0.001,
          pointerEvents: "none",
          overflow: "hidden",
        }}
      />
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleImportFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept="audio/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleImportFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* BARRA SUPERIOR FINA */}
      <header className="ed-topbar">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              navigate("/editor");
            }}
            aria-label="Volver a proyectos"
            className="ed-icon-btn !px-2.5"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Proyectos</span>
          </button>
          <input
            type="text"
            aria-label="Nombre del proyecto"
            value={project.title}
            onChange={(e) =>
              commitProject((p) => ({ ...p, title: e.target.value }), false)
            }
            className="ed-title-input"
          />
          <span className="hidden font-mono text-[11px] text-[var(--label-3)] md:inline">
            {saveState === "saving" ? "Guardando…" : "Guardado"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMobileSheet("format")}
            className="ed-icon-btn ed-mobile-only font-mono text-[11.5px]"
            title="Formato de vídeo"
          >
            {project.aspectRatio}
          </button>
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Deshacer (Ctrl+Z)"
            aria-label="Deshacer"
            className="ed-icon-btn !px-2.5"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            title="Rehacer (Ctrl+Mayús+Z)"
            aria-label="Rehacer"
            className="ed-icon-btn !px-2.5"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setExportError(null);
              setExportModalOpen(true);
            }}
            className="ed-export-btn"
          >
            <Download className="h-4 w-4" />
            <span>Exportar</span>
          </button>
        </div>
      </header>

      {/* Aviso si algún archivo guardado ya no está en el dispositivo */}
      {missingFiles.length > 0 && (
        <div className="border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
          <AlertBanner tone="warning">
            Faltan archivos locales guardados en este dispositivo ({missingFiles.join(", ")}). Impórtalos de nuevo desde Medios si quieres verlos.
          </AlertBanner>
        </div>
      )}

      {/* ÁREA PRINCIPAL (Escritorio: 4 columnas; Móvil: Preview arriba) */}
      <div className="ed-main">
        {/* Rail izquierdo (Escritorio) */}
        <aside className="ed-rail" aria-label="Herramientas">
          {(
            [
              { id: "media", label: "Medios", icon: FolderPlus },
              { id: "audio", label: "Audio", icon: Music },
              { id: "text", label: "Texto", icon: Type },
              { id: "effects", label: "Efectos", icon: Sparkles },
              { id: "transitions", label: "Transic.", icon: Layers },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setRailTab(item.id)}
                className={`ed-rail-btn ${railTab === item.id ? "active" : ""}`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Panel lateral izquierdo (Escritorio) */}
        <aside className="ed-side">
          <div className="ed-side-scroll">
            {railTab === "media" && renderMediaPanel()}
            {railTab === "audio" && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border-hi)] bg-[var(--group)] px-3 text-[12.5px] font-semibold text-[var(--text)] hover:bg-[var(--group-2)]"
                >
                  <Upload className="h-4 w-4" />
                  Subir MP3 / WAV local
                </button>
                {renderMediaPanel("beats")}
              </div>
            )}
            {railTab === "text" && (
              <div className="space-y-3">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  className="w-full"
                  leftIcon={<Plus className="h-4 w-4" />}
                  onClick={handleAddText}
                >
                  Añadir texto en el cursor
                </Button>
                {project.beatMeta && (
                  <label className="flex items-center justify-between rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 text-[12.5px]">
                    <span>Mostrar título y @808monchi</span>
                    <input
                      type="checkbox"
                      checked={project.showBeatOverlay}
                      onChange={(e) =>
                        commitProject((p) => ({ ...p, showBeatOverlay: e.target.checked }))
                      }
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                )}
              </div>
            )}
            {railTab === "effects" && (
              <div className="space-y-2">
                <p className="text-[11.5px] text-[var(--label-2)]">
                  {selectedClip?.track === "video"
                    ? `Efecto para «${selectedClip.label}»`
                    : "Selecciona un clip de vídeo o foto para aplicar un efecto."}
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {EFFECTS.map((ef) => (
                    <button
                      key={ef.id}
                      type="button"
                      disabled={selectedClip?.track !== "video"}
                      onClick={() => handleSelectEffect(ef.id)}
                      className={`flex min-h-[40px] items-center justify-between rounded-[10px] border px-3 text-[12.5px] font-medium disabled:opacity-40 ${
                        selectedClip?.effect === ef.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--group)] text-[var(--text)]"
                      }`}
                    >
                      <span>{ef.label}</span>
                      {selectedClip?.effect === ef.id && <Check className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {railTab === "transitions" && (
              <div className="space-y-2">
                <p className="text-[11.5px] text-[var(--label-2)]">
                  {selectedClip?.track === "video"
                    ? `Entrada para «${selectedClip.label}»`
                    : "Selecciona un clip de vídeo o foto para añadir transición."}
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {TRANSITIONS.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      disabled={selectedClip?.track !== "video"}
                      onClick={() => updateSelectedClip({ transitionIn: tr.id })}
                      className={`flex min-h-[40px] items-center justify-between rounded-[10px] border px-3 text-[12.5px] font-medium disabled:opacity-40 ${
                        selectedClip?.transitionIn === tr.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--group)] text-[var(--text)]"
                      }`}
                    >
                      <span>{tr.label}</span>
                      {selectedClip?.transitionIn === tr.id && <Check className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* CENTRO: Vista previa + Transporte */}
        <section className="ed-stage">
          <div className="ed-canvas-wrap">
            {project.clips.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-4 text-center">
                <CatMascot variant="idle" size={78} interactive={false} />
                <p className="max-w-xs text-[13px] text-[var(--label-2)]">
                  Añade un vídeo, foto o beat desde <strong className="text-white">Medios</strong> para ver la vista previa.
                </p>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon={<FolderPlus className="h-4 w-4" />}
                  onClick={() => {
                    if (isMobileView) setMobileSheet("media");
                    else fileInputRef.current?.click();
                  }}
                >
                  Añadir medios
                </Button>
              </div>
            ) : (
              <canvas
                ref={previewCanvasRef}
                onClick={togglePlay}
                title="Toca para reproducir o pausar"
                className="ed-preview-canvas cursor-pointer"
              />
            )}

            {toast && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-[var(--border-hi)] bg-[var(--group)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text)]">
                {toast}
              </div>
            )}
          </div>

          {/* Transporte */}
          <div className="ed-transport">
            <div className="font-mono text-[12px] tabular-nums text-[var(--label-2)]">
              <span className="text-[var(--text)]">{formatTimecode(playhead)}</span>
              <span className="mx-1 opacity-50">/</span>
              <span>{formatTimecode(totalDuration)}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => jumpCut(-1)}
                title="Corte anterior (↑)"
                aria-label="Corte anterior"
                className="ed-icon-btn !min-h-[34px] !min-w-[34px] !px-2"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                title="Reproducir / Pausar (Espacio)"
                aria-label={isPlaying ? "Pausar" : "Reproducir"}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ffffff] text-[#000000]"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => jumpCut(1)}
                title="Corte siguiente (↓)"
                aria-label="Corte siguiente"
                className="ed-icon-btn !min-h-[34px] !min-w-[34px] !px-2"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="hidden items-center gap-1.5 sm:flex">
              <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--label-2)]">
                {project.aspectRatio} · {project.bpm} BPM
              </span>
            </div>
          </div>
        </section>

        {/* INSPECTOR DERECHO (Escritorio) */}
        <aside className="ed-inspector" aria-label="Inspector del clip">
          {renderInspector()}
        </aside>
      </div>

      {/* LÍNEA DE TIEMPO */}
      <section className="ed-timeline-wrap" aria-label="Línea de tiempo">
        {/* Fila de herramientas sobre la línea de tiempo */}
        <div className="ed-tl-bar">
          <div className="flex items-center gap-1.5">
            {/* Acceso siempre visible a Medios también sobre la línea de tiempo */}
            <button
              type="button"
              onClick={() => {
                if (isMobileView) setMobileSheet("media");
                else {
                  setRailTab("media");
                  fileInputRef.current?.click();
                }
              }}
              className="ed-icon-btn !min-h-[32px] !px-2.5 text-[12px]"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>Medios</span>
            </button>

            <button
              type="button"
              onClick={() => setTool("select")}
              title="Seleccionar (A)"
              className={`ed-icon-btn ed-desktop-only !min-h-[32px] !px-2.5 ${
                tool === "select" ? "active" : ""
              }`}
            >
              <MousePointer2 className="h-3.5 w-3.5" />
              <span>Seleccionar</span>
            </button>

            <button
              type="button"
              onClick={() => setTool((t) => (t === "blade" ? "select" : "blade"))}
              title="Cuchilla (B)"
              className={`ed-icon-btn ed-desktop-only !min-h-[32px] !px-2.5 ${
                tool === "blade" ? "active" : ""
              }`}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Cuchilla</span>
            </button>

            <button
              type="button"
              onClick={handleSplitAtPlayhead}
              title="Dividir en el cursor (Ctrl+B)"
              className="ed-icon-btn !min-h-[32px] !px-2.5 text-[12px]"
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Dividir</span>
            </button>

            <button
              type="button"
              disabled={!selectedClipId}
              onClick={handleDuplicateSelected}
              title="Duplicar (Ctrl+D)"
              className="ed-icon-btn ed-desktop-only !min-h-[32px] !px-2.5"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={!selectedClipId}
              onClick={handleDeleteSelected}
              title="Borrar (Supr)"
              className="ed-icon-btn ed-desktop-only danger !min-h-[32px] !px-2.5"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setMagnet((m) => !m)}
              title="Imán a compases y bordes (N)"
              className={`ed-icon-btn !min-h-[32px] !px-2.5 text-[12px] ${magnet ? "active" : ""}`}
            >
              <Magnet className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Imán</span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden font-mono text-[10.5px] text-[var(--label-3)] sm:inline">
              Zoom
            </span>
            <input
              type="range"
              aria-label="Zoom de la línea de tiempo"
              min={20}
              max={160}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
              className="w-20 accent-white sm:w-28"
            />
          </div>
        </div>

        {/* Contenedor desplazable de pistas */}
        <div
          ref={timelineScrollRef}
          onPointerDown={(e) => {
            handleTimelinePinchDown(e);
            if (e.target === e.currentTarget) setSelectedClipId(null);
          }}
          onPointerMove={handleTimelinePinchMove}
          onPointerUp={handleTimelinePinchUp}
          onPointerCancel={handleTimelinePinchUp}
          className="ed-tl-scroll"
        >
          <div
            className="ed-tl-canvas"
            style={{ width: `${Math.round(canvasWidthPx)}px` }}
            onClick={(e) => {
              if (
                (e.target as HTMLElement).classList.contains("ed-track-row") ||
                (e.target as HTMLElement).classList.contains("ed-tl-canvas")
              ) {
                setSelectedClipId(null);
              }
            }}
          >
            {/* Regla de compases según BPM */}
            <div className="ed-ruler" onPointerDown={handleRulerSeek}>
              <div
                className="ed-track-head"
                style={{ position: "sticky", left: 0, zIndex: 7 }}
              >
                {project.bpm}
              </div>
              {rulerBars.map((b) => {
                const leftPx = mobilePadLeft + headPx + b.sec * pxPerSec;
                return (
                  <div
                    key={b.barNum}
                    style={{ left: `${leftPx}px` }}
                    className="pointer-events-none absolute top-0 bottom-0 flex items-end border-l border-[var(--border)] pl-1 pb-0.5 font-mono text-[10px] text-[var(--label-3)]"
                  >
                    {b.barNum}
                  </div>
                );
              })}
            </div>

            {/* Pista 1: Texto */}
            <div className="ed-track-row">
              <div className="ed-track-head">Texto</div>
              {project.clips
                .filter((c) => c.track === "text")
                .map((clip) => (
                  <div
                    key={clip.id}
                    onPointerDown={(e) => startClipDrag(e, clip, "move")}
                    style={{
                      left: `${mobilePadLeft + headPx + clip.start * pxPerSec}px`,
                      width: `${Math.max(26, clip.duration * pxPerSec)}px`,
                    }}
                    className={`ed-clip track-text ${
                      selectedClipId === clip.id ? "selected" : ""
                    } ${tool === "blade" ? "blade-cursor" : ""}`}
                  >
                    <div
                      className="ed-trim-handle left"
                      onPointerDown={(e) => startClipDrag(e, clip, "trim-l")}
                    />
                    <span className="truncate px-5 text-[11.5px] font-medium">
                      {clip.text || clip.label}
                    </span>
                    <div
                      className="ed-trim-handle right"
                      onPointerDown={(e) => startClipDrag(e, clip, "trim-r")}
                    />
                  </div>
                ))}
            </div>

            {/* Pista 2: Vídeo / Fotos */}
            <div className="ed-track-row">
              <div className="ed-track-head">Vídeo</div>
              {project.clips
                .filter((c) => c.track === "video")
                .map((clip) => {
                  const asset = project.media.find((m) => m.id === clip.mediaId);
                  return (
                    <div
                      key={clip.id}
                      onPointerDown={(e) => startClipDrag(e, clip, "move")}
                      style={{
                        left: `${mobilePadLeft + headPx + clip.start * pxPerSec}px`,
                        width: `${Math.max(26, clip.duration * pxPerSec)}px`,
                      }}
                      className={`ed-clip ${selectedClipId === clip.id ? "selected" : ""} ${
                        tool === "blade" ? "blade-cursor" : ""
                      }`}
                    >
                      {asset?.thumbDataUrl && (
                        <img
                          src={asset.thumbDataUrl}
                          alt=""
                          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-40"
                        />
                      )}
                      <div
                        className="ed-trim-handle left"
                        onPointerDown={(e) => startClipDrag(e, clip, "trim-l")}
                      />
                      <div className="relative z-[2] flex min-w-0 items-center gap-1.5 px-5">
                        <span className="truncate text-[11.5px] font-semibold">
                          {clip.label}
                        </span>
                        {clip.reversed && (
                          <span className="shrink-0 rounded bg-white/90 px-1 font-mono text-[9px] font-bold text-black">
                            REV
                          </span>
                        )}
                        {clip.speed !== 1 && (
                          <span className="shrink-0 rounded bg-black/75 px-1 font-mono text-[9px] text-white">
                            {clip.speed}×
                          </span>
                        )}
                      </div>
                      <div
                        className="ed-trim-handle right"
                        onPointerDown={(e) => startClipDrag(e, clip, "trim-r")}
                      />
                    </div>
                  );
                })}
            </div>

            {/* Pista 3: Audio con onda real */}
            <div className="ed-track-row">
              <div className="ed-track-head">Audio</div>
              {project.clips
                .filter((c) => c.track === "audio")
                .map((clip) => {
                  const asset = project.media.find((m) => m.id === clip.mediaId);
                  const peaks = asset?.waveform ?? [];
                  return (
                    <div
                      key={clip.id}
                      onPointerDown={(e) => startClipDrag(e, clip, "move")}
                      style={{
                        left: `${mobilePadLeft + headPx + clip.start * pxPerSec}px`,
                        width: `${Math.max(26, clip.duration * pxPerSec)}px`,
                      }}
                      className={`ed-clip track-audio ${
                        selectedClipId === clip.id ? "selected" : ""
                      } ${tool === "blade" ? "blade-cursor" : ""}`}
                    >
                      {peaks.length > 0 && (
                        <div className="pointer-events-none absolute inset-0 flex items-center gap-[1px] px-3 opacity-45">
                          {peaks.map((p, idx) => (
                            <span
                              key={idx}
                              className="flex-1 rounded-full bg-[var(--ok)]"
                              style={{ height: `${Math.max(12, Math.round(p * 82))}%` }}
                            />
                          ))}
                        </div>
                      )}
                      <div
                        className="ed-trim-handle left"
                        onPointerDown={(e) => startClipDrag(e, clip, "trim-l")}
                      />
                      <div className="relative z-[2] flex min-w-0 items-center gap-1.5 px-5">
                        <span className="truncate text-[11.5px] font-semibold">
                          {clip.label}
                        </span>
                        {clip.reversed && (
                          <span className="shrink-0 rounded bg-white/90 px-1 font-mono text-[9px] font-bold text-black">
                            REV
                          </span>
                        )}
                      </div>
                      <div
                        className="ed-trim-handle right"
                        onPointerDown={(e) => startClipDrag(e, clip, "trim-r")}
                      />
                    </div>
                  );
                })}
            </div>

            {/* Guía de imán */}
            {snapGuideSec !== null && (
              <div
                className="ed-snap-line"
                style={{ left: `${mobilePadLeft + headPx + snapGuideSec * pxPerSec}px` }}
              />
            )}

            {/* Líneas sutiles de compás BPM cruzando las pistas */}
            {rulerBars.map((b) => (
              <div
                key={`grid-${b.barNum}`}
                className="ed-bpm-line"
                style={{ left: `${mobilePadLeft + headPx + b.sec * pxPerSec}px` }}
              />
            ))}

            {/* Cursor arrastrable (escritorio y móvil) */}
            <div
              className="ed-playhead"
              style={{ left: `${headPx + playhead * pxPerSec}px` }}
            >
              <div className="ed-playhead-head" />
              {isScrubbingPlayhead && (
                <div className="ed-playhead-tip">{formatTimecode(playhead)}</div>
              )}
              <div
                className="ed-playhead-hit"
                role="slider"
                aria-label="Posición del reproductor"
                aria-valuemin={0}
                aria-valuemax={Math.round(totalDuration * 10) / 10}
                aria-valuenow={Math.round(playhead * 10) / 10}
                onPointerDown={(e) => startPlayheadDrag(e, false)}
              />
              <div
                className="ed-playhead-stem-hit"
                onPointerDown={(e) => startPlayheadDrag(e, false)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* BARRA INFERIOR CONTEXTUAL MÓVIL (Medios SIEMPRE primero y visible) */}
      <nav className="ed-mbar" aria-label="Herramientas del editor">
        <button
          type="button"
          onClick={() => setMobileSheet("media")}
          className="ed-mbar-btn primary"
        >
          <FolderPlus className="h-[18px] w-[18px]" />
          <span>Medios</span>
        </button>

        {selectedClip ? (
          <>
            <button type="button" onClick={handleSplitAtPlayhead} className="ed-mbar-btn">
              <Scissors className="h-[18px] w-[18px]" />
              <span>Dividir</span>
            </button>
            {selectedClip.track === "text" ? (
              <button
                type="button"
                onClick={() => setMobileSheet("text")}
                className="ed-mbar-btn"
              >
                <Type className="h-[18px] w-[18px]" />
                <span>Editar</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMobileSheet("adjust")}
                  className="ed-mbar-btn"
                >
                  <SlidersHorizontal className="h-[18px] w-[18px]" />
                  <span>Ajustes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileSheet("speed")}
                  className="ed-mbar-btn"
                >
                  <Gauge className="h-[18px] w-[18px]" />
                  <span>Velocidad</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleReverse(selectedClip)}
                  className={`ed-mbar-btn ${selectedClip.reversed ? "active" : ""}`}
                >
                  <RotateCcw className="h-[18px] w-[18px]" />
                  <span>Reversa</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileSheet("volume")}
                  className="ed-mbar-btn"
                >
                  <Volume2 className="h-[18px] w-[18px]" />
                  <span>Volumen</span>
                </button>
              </>
            )}
            <button type="button" onClick={handleDuplicateSelected} className="ed-mbar-btn">
              <Copy className="h-[18px] w-[18px]" />
              <span>Duplicar</span>
            </button>
            <button type="button" onClick={handleDeleteSelected} className="ed-mbar-btn danger">
              <Trash2 className="h-[18px] w-[18px]" />
              <span>Borrar</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setMobileSheet("audio")}
              className="ed-mbar-btn"
            >
              <Music className="h-[18px] w-[18px]" />
              <span>Audio</span>
            </button>
            <button type="button" onClick={handleAddText} className="ed-mbar-btn">
              <Type className="h-[18px] w-[18px]" />
              <span>Texto</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileSheet("format")}
              className="ed-mbar-btn"
            >
              <SlidersHorizontal className="h-[18px] w-[18px]" />
              <span>Proyecto</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileSheet("effects")}
              className="ed-mbar-btn"
            >
              <Sparkles className="h-[18px] w-[18px]" />
              <span>Efectos</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileSheet("transitions")}
              className="ed-mbar-btn"
            >
              <Layers className="h-[18px] w-[18px]" />
              <span>Transic.</span>
            </button>
          </>
        )}
      </nav>

      {/* HOJA INFERIOR MÓVIL (Bottom Sheet) */}
      {mobileSheet && (
        <div
          className="ed-sheet-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheet(null);
          }}
        >
          <div className="ed-sheet">
            <div className="ed-sheet-grab" />
            <div className="flex items-center justify-between border-b border-[var(--separator)] px-4 pb-2.5">
              <h2 className="text-[15px] font-semibold text-[var(--text)]">
                {mobileSheet === "media" && "Medios"}
                {mobileSheet === "audio" && "Audio y Mis Beats"}
                {mobileSheet === "text" && "Ajustes de texto"}
                {mobileSheet === "adjust" && "Ajustes del clip"}
                {mobileSheet === "effects" && "Efectos"}
                {mobileSheet === "transitions" && "Transiciones"}
                {mobileSheet === "speed" && "Velocidad del clip"}
                {mobileSheet === "volume" && "Volumen y fundidos"}
                {mobileSheet === "format" && "Proyecto, Formato y BPM"}
              </h2>
              <button
                type="button"
                aria-label="Cerrar panel"
                onClick={() => setMobileSheet(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {mobileSheet === "media" && renderMediaPanel()}
              {mobileSheet === "audio" && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--border-hi)] bg-[var(--fill)] text-[13px] font-semibold"
                  >
                    <Upload className="h-4 w-4" />
                    Importar audio del dispositivo
                  </button>
                  {renderMediaPanel("beats")}
                </div>
              )}
              {(mobileSheet === "text" ||
                mobileSheet === "adjust" ||
                mobileSheet === "speed" ||
                mobileSheet === "volume" ||
                mobileSheet === "format") &&
                renderInspector(mobileSheet === "format")}
              {mobileSheet === "effects" && (
                <div className="space-y-2">
                  {EFFECTS.map((ef) => (
                    <button
                      key={ef.id}
                      type="button"
                      disabled={selectedClip?.track !== "video"}
                      onClick={() => {
                        handleSelectEffect(ef.id);
                        setMobileSheet(null);
                      }}
                      className={`flex min-h-[44px] w-full items-center justify-between rounded-[12px] border px-3.5 text-[13.5px] font-medium disabled:opacity-40 ${
                        selectedClip?.effect === ef.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)]"
                      }`}
                    >
                      <span>{ef.label}</span>
                      {selectedClip?.effect === ef.id && <Check className="h-4 w-4" />}
                    </button>
                  ))}
                  {selectedClip?.track !== "video" && (
                    <p className="text-[12px] text-[var(--label-3)]">
                      Selecciona primero un clip de vídeo o foto en la línea de tiempo.
                    </p>
                  )}
                </div>
              )}
              {mobileSheet === "transitions" && (
                <div className="space-y-2">
                  {TRANSITIONS.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      disabled={selectedClip?.track !== "video"}
                      onClick={() => {
                        updateSelectedClip({ transitionIn: tr.id });
                        setMobileSheet(null);
                      }}
                      className={`flex min-h-[44px] w-full items-center justify-between rounded-[12px] border px-3.5 text-[13.5px] font-medium disabled:opacity-40 ${
                        selectedClip?.transitionIn === tr.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)]"
                      }`}
                    >
                      <span>{tr.label}</span>
                      {selectedClip?.transitionIn === tr.id && <Check className="h-4 w-4" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL EXPORTAR MP4 */}
      <Modal
        open={exportModalOpen}
        onClose={() => {
          if (!busyTask) setExportModalOpen(false);
        }}
        title="Exportar MP4"
        subtitle="Se codifica en tu dispositivo con audio AAC validado, sin necesitar el servidor."
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: "1080p", label: "1080p", desc: "Máxima nitidez" },
                { id: "720p", label: "720p", desc: "Más rápido en móvil" },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setExportRes(r.id)}
                className={`flex flex-col items-start rounded-[12px] border p-3 text-left ${
                  exportRes === r.id
                    ? "border-white bg-white text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)]"
                }`}
              >
                <span className="font-mono text-[14px] font-bold">{r.label}</span>
                <span className="text-[11.5px] opacity-75">{r.desc}</span>
              </button>
            ))}
          </div>

          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 font-mono text-[12px] text-[var(--label-2)]">
            Formato: {project.aspectRatio} · Duración: {formatTimecode(totalDuration)} · 30 FPS · H.264 + AAC
          </div>

          {exportError && <AlertBanner tone="error">{exportError}</AlertBanner>}

          {exportDone && (
            <div className="space-y-2 rounded-[14px] border border-[var(--ok)]/40 bg-[rgba(143,214,164,0.10)] p-3.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ok)]">
                <Film className="h-4 w-4" />
                MP4 listo ({exportDone.sizeMb} MB)
              </div>
              <p className="font-mono text-[11px] text-[var(--label-2)]">
                {exportDone.audioSummary} · Motor: {exportDone.engine}
              </p>
              <a
                href={exportDone.url}
                download={exportDone.filename}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-full bg-white px-4 text-[12.5px] font-bold text-black"
              >
                <Download className="h-3.5 w-3.5" />
                Descargar de nuevo
              </a>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExportModalOpen(false)}
            >
              Cerrar
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              leftIcon={<Download className="h-4 w-4" />}
              onClick={() => void handleStartExport()}
            >
              Exportar MP4
            </Button>
          </div>
        </div>
      </Modal>

      {/* OVERLAY DE PROGRESO CON GATO DE ESPERA Y CANCELACIÓN */}
      {busyTask && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 px-6"
          role="status"
          aria-live="polite"
        >
          <div className="flex w-full max-w-sm flex-col items-center rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-6 text-center">
            {busyTask.showCat && (
              <CatMascot variant="cansado" size={92} interactive={false} />
            )}
            <h3 className="mt-3 text-[16px] font-bold text-[var(--text)]">
              {busyTask.title}
            </h3>
            <p className="mt-1 text-[13px] text-[var(--label-2)]">{busyTask.stage}</p>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--fill)]">
              <div
                className="h-full rounded-full bg-white transition-all duration-150"
                style={{ width: `${Math.max(4, Math.min(100, busyTask.progress))}%` }}
              />
            </div>
            <span className="mt-2 font-mono text-[12px] text-[var(--label-3)] tabular-nums">
              {busyTask.progress}%
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-4"
              onClick={() => busyTask.abortController.abort()}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}
      <DatamoshLiveModal
        open={datamoshOpen}
        onClose={() => setDatamoshOpen(false)}
        onRecordedClip={(file) => {
          void handleImportFiles([file]);
        }}
      />
    </div>
  );
}

export default EditorWorkspacePage;
