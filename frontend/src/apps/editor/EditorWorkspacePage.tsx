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
  Diamond,
  Download,
  Film,
  FolderPlus,
  Gauge,
  Layers,
  Magnet,
  MousePointer2,
  Music,
  PanelLeft,
  PanelRight,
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
  VolumeX,
  X,
} from "lucide-react";
import { fetchBeatProjectDetail, fetchBeatProjects } from "../../lib/api";
import type { BeatProject, BeatProjectDetail, BeatTrack } from "../../lib/types";
import { AlertBanner, Button, CatMascot, Modal } from "../../core/ui";
import { MASCOT_COVERS } from "../beats/mascotCovers";
import {
  clearCanvasRendererCaches,
  renderEditorFrame,
  type LoadedVisualSources,
} from "./canvasRenderer";
import { DatamoshLiveModal } from "./DatamoshLiveModal";
import { DatamoshStudioModal } from "./DatamoshStudioModal";
import {
  datamoshPacketsNativeDesktop,
  downloadYoutubeMp4Desktop,
  isMonchiEditorDesktop,
  reverseVideoNativeDesktop,
} from "./desktopBridge";
import { EffectPreviewThumb, getEffectDescription } from "./EffectPreviewCard";
import { FontPicker, ensureGoogleFontLoaded } from "./FontPicker";
import {
  decodeAnimatedGifStrip,
  precomputeDepthMaps,
  precomputePersonMasks,
  releaseHeavyEffectCaches,
} from "./heavyEffectsEngine";
import { clearTrackingCaches } from "./trackingEngine";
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
  createEffectClip,
  createEmptyProject,
  createTextClip,
  duplicateClip,
  evalEffectKeyframes,
  formatTimecode,
  getBarDuration,
  getCutPoints,
  getNextFreeLane,
  getProjectDuration,
  rippleTrimLeft,
  rippleTrimRight,
  snapTime,
  splitClipAt,
  type AspectRatio,
  type BeatOverlayMeta,
  type BgMode,
  type DatamoshCutMode,
  type DatamoshRegion,
  type DatamoshTimelineMode,
  type EditorProject,
  type EffectKind,
  type FitMode,
  type GrossClipGateSlot,
  type GrossClipTimeSlot,
  type MediaAsset,
  type MotionKind,
  type PersonMaskBlendMode,
  type PersonMaskFillKind,
  type TimelineClip,
  type TrackingBgMode,
  type TrackingDetectMode,
  type TrackingInsideMode,
  type TrackingLabelMode,
  type TrackingLinkMode,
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
  { id: "gross-clip", label: "Corte rítmico" },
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
  { id: "person-mask", label: "Máscara persona" },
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
  "pixel-person": {
    intensityLabel: "Tamaño de píxel",
    variantLabel: "Pulso al BPM",
    paramBLabel: "Ajuste silueta (holgado ↔ ceñido)",
  },
  "person-mask": {
    intensityLabel: "Opacidad relleno",
    paramBLabel: "Ajuste silueta (holgado ↔ ceñido)",
  },
  depth: {
    intensityLabel: "Contraste 3D",
    variantLabel: "Invertir",
    paramBLabel: "Corte de fondo negro",
  },
  "gross-clip": {
    intensityLabel: "Intensidad rítmica",
  },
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

interface ExtraVisualBeatItem {
  id: string;
  title: string;
  bpm: number;
  source: "beats" | "device";
  streamUrl?: string;
  file?: File;
  beatMeta?: BeatOverlayMeta;
}

interface ExportBatchResultItem {
  url: string;
  filename: string;
  sizeMb: string;
  title: string;
  bpm: number;
  audioSummary: string;
  engine: string;
}

function guessBpmFromFilename(name: string, fallback: number): number {
  const m = name.match(/(?:^|[\s_\-.(\[])(\d{2,3})(?:\s*bpm)?(?:$|[\s_\-.)\]])/i);
  if (m) {
    const n = Number(m[1]);
    if (n >= 55 && n <= 230) return Math.round(n);
  }
  return fallback;
}

export function EditorWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<EditorProject | null>(null);
  const [loadingProject, setLoadingProject] = useState(true);
  const [missingFiles, setMissingFiles] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving">("saved");
  const [toast, setToast] = useState<string | null>(null);
  const [ytImportUrl, setYtImportUrl] = useState("");
  const [ytImporting, setYtImporting] = useState(false);

  // Undo / Redo stacks of clips + project visual settings
  const [undoStack, setUndoStack] = useState<EditorProject[]>([]);
  const [redoStack, setRedoStack] = useState<EditorProject[]>([]);

  // Workspace UI state
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [videoTrackCount, setVideoTrackCount] = useState(2);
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

  // Export modal + long task overlay + Datamosh live & studio
  const [datamoshOpen, setDatamoshOpen] = useState(false);
  const [datamoshStudioOpen, setDatamoshStudioOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportRes, setExportRes] = useState<"720p" | "1080p" | "4k">("1080p");
  const [exportDone, setExportDone] = useState<{
    url: string;
    filename: string;
    sizeMb: string;
    audioSummary: string;
    engine: string;
  } | null>(null);
  const [exportVisualsMode, setExportVisualsMode] = useState(false);
  const [extraVisualBeats, setExtraVisualBeats] = useState<ExtraVisualBeatItem[]>([]);
  const [exportBatchDone, setExportBatchDone] = useState<ExportBatchResultItem[]>([]);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busyTask, setBusyTask] = useState<BusyTask | null>(null);

  // Refs for media sources, canvas, timeline scroll, playhead DOM, and Web Audio playback
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadElRef = useRef<HTMLDivElement | null>(null);
  const videoPoolRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const visualBeatInputRef = useRef<HTMLInputElement | null>(null);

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
      if (blob.type.includes("gif") || asset.name.toLowerCase().endsWith(".gif")) {
        const gifStrip = await decodeAnimatedGifStrip(blob);
        if (gifStrip) {
          if (!sourcesRef.current.gifStrips) sourcesRef.current.gifStrips = new Map();
          sourcesRef.current.gifStrips.set(asset.id, gifStrip);
        }
      }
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
      for (const vid of sourcesRef.current.videos.values()) {
        try {
          vid.pause();
          vid.removeAttribute("src");
          vid.load();
          if (vid.parentNode) vid.parentNode.removeChild(vid);
        } catch {
          /* ignore */
        }
      }
      sourcesRef.current.videos.clear();
      sourcesRef.current.images.clear();
      sourcesRef.current.reversedFrames.clear();
      sourcesRef.current.trackingData?.clear();
      sourcesRef.current.personMasks?.clear();
      sourcesRef.current.depthMaps?.clear();
      sourcesRef.current.gifStrips?.clear();
      blobsRef.current.clear();
      audioBuffersRef.current.clear();
      reversedAudioBuffersRef.current.clear();
      for (const u of objectUrlsRef.current.values()) URL.revokeObjectURL(u);
      objectUrlsRef.current.clear();
      clearCanvasRendererCaches();
      releaseHeavyEffectCaches();
      clearTrackingCaches();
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

  // Sync ALL active <video> elements (multi-track V1, V2, V3...) for smooth playback or scrubbing
  const syncActiveVideo = useCallback((t: number, playing: boolean) => {
    const proj = projectRef.current;
    if (!proj) return;
    const activeVidClips = proj.clips.filter(
      (c) => c.track === "video" && !c.reversed && t >= c.start && t < c.start + c.duration
    );
    const activeMediaIds = new Set(
      activeVidClips.map((c) => c.mediaId).filter((id): id is string => Boolean(id))
    );

    for (const [mid, vid] of sourcesRef.current.videos.entries()) {
      if (!activeMediaIds.has(mid)) {
        if (!vid.paused) vid.pause();
        vid.muted = true;
      }
    }

    for (const activeVidClip of activeVidClips) {
      if (!activeVidClip.mediaId) continue;
      const vid = sourcesRef.current.videos.get(activeVidClip.mediaId);
      if (!vid) continue;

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
        const hasWebAudio = audioBuffersRef.current.has(activeVidClip.mediaId);
        vid.muted = hasWebAudio || Boolean(activeVidClip.muted) || activeVidClip.volume <= 0.01;
        vid.volume = Math.max(0, Math.min(1, activeVidClip.volume));

        if (Math.abs(vid.currentTime - srcTime) > 0.35 && !vid.seeking) {
          try {
            vid.currentTime = srcTime;
          } catch {
            // ignore
          }
        }
        if (vid.paused) {
          void vid.play().catch(() => {
            vid.muted = true;
            void vid.play().catch(() => undefined);
          });
        }
      } else {
        if (!vid.paused) vid.pause();
        vid.muted = true;
        // Evitar cancelar seeks en curso durante scrubbing rápido para que los frames decodifiquen de verdad
        if (Math.abs(vid.currentTime - srcTime) > 0.04 && !vid.seeking) {
          try {
            vid.currentTime = srcTime;
          } catch {
            // ignore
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

  // Start real playback (canvas + active <video> + synced Web Audio clips + 60fps DOM playhead)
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

    isPlayingRef.current = true;
    setIsPlaying(true);
    syncActiveVideo(startAt, true);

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
        if (
          clip.track === "text" ||
          clip.track === "effect" ||
          !clip.mediaId ||
          clip.muted ||
          clip.volume <= 0.001
        )
          continue;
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
        gain.gain.setValueAtTime(targetVol, whenStart);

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
    let lastReactSync = 0;

    const tick = (now: number) => {
      if (!isPlayingRef.current) return;
      const elapsed = (now - playStartWallRef.current) / 1000;
      const t = playStartSecRef.current + elapsed;
      const headOffset = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;

      if (t >= dur) {
        playheadRef.current = dur;
        if (playheadElRef.current) {
          playheadElRef.current.style.left = `${headOffset + dur * pxPerSec}px`;
        }
        setPlayhead(dur);
        stopPlayback();
        paintPreviewAt(dur);
        syncMobileScrollToTime(dur);
        return;
      }

      playheadRef.current = t;
      // Mover el deslizador directo en el DOM a 60fps sin ahogar a React
      if (playheadElRef.current) {
        playheadElRef.current.style.left = `${headOffset + t * pxPerSec}px`;
      }
      if (now - lastReactSync >= 66) {
        lastReactSync = now;
        setPlayhead(t);
      }
      paintPreviewAt(t);
      syncMobileScrollToTime(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [isMobileView, paintPreviewAt, pxPerSec, showToast, stopPlayback, syncActiveVideo, syncMobileScrollToTime]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) stopPlayback();
    else startPlayback();
  }, [startPlayback, stopPlayback]);

  // Add a MediaAsset onto the timeline (creating a new free channel by default or at dropped position)
  const addMediaToTimeline = useCallback(
    (asset: MediaAsset, startOverride?: number, laneOverride?: number) => {
      commitProject((prev) => {
        const track = asset.kind === "audio" ? "audio" : "video";
        const videoCount = prev.clips.filter((c) => c.track === "video").length;
        const lane = laneOverride ?? getNextFreeLane(prev.clips);
        const startPos =
          typeof startOverride === "number"
            ? Math.max(0, startOverride)
            : track === "audio" && prev.clips.every((c) => c.track !== "audio")
              ? 0
              : Math.max(0, playheadRef.current);
        const clip = createClipFromMedia(asset, startPos, track === "video" ? videoCount : 0, lane);
        setSelectedClipId(clip.id);
        return {
          ...prev,
          bpm: asset.beatMeta?.bpm ? Math.round(asset.beatMeta.bpm) : prev.bpm,
          beatMeta: asset.beatMeta ?? prev.beatMeta,
          clips: [...prev.clips, clip],
        };
      });
      setMobileSheet(null);
      showToast(`Añadido en nuevo canal: ${asset.name}`);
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
              const videoCount = nextClips.filter((c) => c.track === "video").length;
              const lane = getNextFreeLane(nextClips);
              const startPos = track === "audio" ? 0 : 0;
              const clip = createClipFromMedia(asset, startPos, track === "video" ? videoCount : 0, lane);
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

  // Descargador 1080p MP4 de YouTube (solo en app de escritorio Windows, sin cookies.txt)
  const handleDownloadYoutubeDesktop = useCallback(async () => {
    const url = ytImportUrl.trim();
    if (!url || ytImporting) return;
    setYtImporting(true);
    const ac = new AbortController();
    setBusyTask({
      title: "Descargando de YouTube (1080p)",
      stage: "Obteniendo vídeo H.264 + audio AAC desde tu PC…",
      progress: 35,
      showCat: true,
      abortController: ac,
    });
    try {
      const res = await downloadYoutubeMp4Desktop(url);
      if (!res) {
        showToast("Disponible solo en la app de escritorio Windows");
        return;
      }
      const file = new File([res.blob], res.filename, { type: "video/mp4" });
      setYtImportUrl("");
      setBusyTask(null);
      await handleImportFiles([file]);
    } catch (err) {
      setBusyTask(null);
      showToast(err instanceof Error ? err.message : "Error descargando vídeo de YouTube");
    } finally {
      setYtImporting(false);
    }
  }, [ytImportUrl, ytImporting, handleImportFiles, showToast]);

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

  const updateProjectBpm = useCallback(
    (raw: number) => {
      const safe = Math.max(50, Math.min(240, Math.round(raw) || 140));
      commitProject(
        (p) => ({
          ...p,
          bpm: safe,
          beatMeta: p.beatMeta ? { ...p.beatMeta, bpm: safe } : p.beatMeta,
        }),
        false
      );
    },
    [commitProject]
  );

  const handleToggleVisualBeatTrack = useCallback(
    (track: BeatTrack) => {
      const url = track.active_version?.stream_url;
      if (!url) {
        showToast("Este beat no tiene audio disponible");
        return;
      }
      const key = `beat_${track.id}`;
      setExtraVisualBeats((prev) => {
        if (prev.some((b) => b.id === key)) {
          return prev.filter((b) => b.id !== key);
        }
        return [
          ...prev,
          {
            id: key,
            title: track.title,
            bpm: track.bpm ? Math.round(track.bpm) : projectRef.current?.bpm ?? 140,
            source: "beats",
            streamUrl: url,
            beatMeta: {
              title: track.title,
              authorHandle: "808monchi",
              collaborators: track.collaborators_instagram || [],
              bpm: track.bpm,
              musicalKey: track.musical_key,
            },
          },
        ];
      });
    },
    [showToast]
  );

  const handleAddVisualBeatFiles = useCallback((files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fallbackBpm = projectRef.current?.bpm ?? 140;
    const items: ExtraVisualBeatItem[] = [];
    for (const file of Array.from(files)) {
      const title = file.name.replace(/\.[^.]+$/, "");
      items.push({
        id: `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        title,
        bpm: guessBpmFromFilename(title, fallbackBpm),
        source: "device",
        file,
      });
    }
    setExtraVisualBeats((prev) => [...prev, ...items]);
  }, []);

  useEffect(() => {
    if (
      mediaSourceTab === "beats" ||
      railTab === "audio" ||
      mobileSheet === "audio" ||
      (exportModalOpen && exportVisualsMode)
    ) {
      void loadBeatsList();
    }
  }, [mediaSourceTab, railTab, mobileSheet, exportModalOpen, exportVisualsMode, loadBeatsList]);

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
        const lane = getNextFreeLane(prev.clips);
        const clip = createClipFromMedia(asset, 0, 0, lane);
        setSelectedClipId(clip.id);
        return {
          ...prev,
          bpm: track.bpm ? Math.round(track.bpm) : prev.bpm,
          beatMeta: asset.beatMeta ?? prev.beatMeta,
          showBeatOverlay: false,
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

  // Toggle Reverse on a clip (FFmpeg nativo en escritorio, o tira de fotogramas DOM-mounted en web)
  const handleToggleReverse = useCallback(
    async (clip: TimelineClip) => {
      if (clip.track === "text" || clip.track === "effect" || !clip.mediaId) return;
      const nextRev = !clip.reversed;
      if (!nextRev) {
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, reversed: false } : c)),
        }));
        showToast("Reversa desactivada");
        return;
      }

      const proj = projectRef.current;
      const asset = proj?.media.find((m) => m.id === clip.mediaId);
      const blob = blobsRef.current.get(clip.mediaId);
      if (!proj || !asset || !blob) {
        showToast("Falta el archivo original para calcular la reversa");
        return;
      }

      if (asset.kind === "video") {
        // En la app de escritorio Windows, invertir con FFmpeg nativo (60fps real, audio invertido)
        if (isMonchiEditorDesktop()) {
          const ac = new AbortController();
          setBusyTask({
            title: "Invirtiendo vídeo (FFmpeg)",
            stage: "Generando clip en reversa a máxima calidad…",
            progress: 35,
            showCat: true,
            abortController: ac,
          });
          try {
            const revBlob = await reverseVideoNativeDesktop(blob);
            if (revBlob && !ac.signal.aborted) {
              const { asset: revAsset, audioBuffer } = await probeMediaFile(
                revBlob,
                `${asset.name.replace(/\.[^.]+$/, "")}_rev.mp4`,
                "device"
              );
              await saveMediaBlob(proj.id, revAsset.id, revBlob);
              await hydrateMediaBlob(revAsset, revBlob);
              if (audioBuffer) audioBuffersRef.current.set(revAsset.id, audioBuffer);
              commitProject((prev) => ({
                ...prev,
                media: [...prev.media, revAsset],
                clips: prev.clips.map((c) =>
                  c.id === clip.id
                    ? { ...c, mediaId: revAsset.id, reversed: false, label: `${c.label} (REV)` }
                    : c
                ),
              }));
              setBusyTask(null);
              showToast("Vídeo invertido con FFmpeg");
              return;
            }
          } catch {
            // Si FFmpeg falla por cualquier motivo, cae automáticamente al motor de frames
          }
          setBusyTask(null);
        }

        if (!sourcesRef.current.reversedFrames.has(asset.id)) {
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
    [commitProject, hydrateMediaBlob, showToast]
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

  const runDesktopPacketDatamosh = useCallback(
    async (mode: "bloom" | "transfer") => {
      if (!isMonchiEditorDesktop()) {
        showToast("El datamosh de paquetes reales requiere la app de Windows Monchi Editor");
        return;
      }
      const proj = projectRef.current;
      if (!proj) return;
      const videoClips = proj.clips
        .filter((c) => c.track === "video" && c.mediaId)
        .sort((a, b) => a.start - b.start);
      if (!videoClips.length) {
        showToast("Añade primero al menos un vídeo a la línea de tiempo");
        return;
      }
      const activeIdx = Math.max(
        0,
        videoClips.findIndex(
          (c) => playheadRef.current >= c.start && playheadRef.current < c.start + c.duration
        )
      );
      const clipA = videoClips[activeIdx] ?? videoClips[0];
      const clipB = mode === "transfer" ? videoClips[activeIdx + 1] ?? videoClips[1] : undefined;
      if (mode === "transfer" && !clipB) {
        showToast("Necesitas al menos 2 clips de vídeo en la línea de tiempo para transferir movimiento");
        return;
      }
      const blobA = clipA.mediaId ? blobsRef.current.get(clipA.mediaId) : undefined;
      const blobB = clipB?.mediaId ? blobsRef.current.get(clipB.mediaId) : undefined;
      if (!blobA) {
        showToast("No se encontró el archivo del clip A");
        return;
      }
      setBusyTask({
        title: mode === "transfer" ? "Transfiriendo movimiento (FFmpeg)" : "Datamosh de paquetes (FFmpeg)",
        stage: "Manipulando paquetes MPEG-4 I/P reales…",
        progress: 35,
        showCat: true,
        abortController: new AbortController(),
      });
      try {
        const outBlob = await datamoshPacketsNativeDesktop(blobA, mode, {
          clipBBlob: blobB ?? null,
          bloomFrames: 7,
        });
        setBusyTask(null);
        if (!outBlob) {
          showToast("No se pudo generar el clip de datamosh");
          return;
        }
        const file = new File(
          [outBlob],
          mode === "transfer" ? `mosh-transfer-${Date.now()}.mp4` : `mosh-packets-${Date.now()}.mp4`,
          { type: "video/mp4" }
        );
        await handleImportFiles([file]);
        showToast(
          mode === "transfer"
            ? "Clip con movimiento transferido añadido al proyecto"
            : "Clip de datamosh real añadido al proyecto"
        );
      } catch (err) {
        setBusyTask(null);
        showToast(err instanceof Error ? err.message : "Error en datamosh de paquetes");
      }
    },
    [handleImportFiles, showToast]
  );

  const handleInsertBakedDatamoshClip = useCallback(
    async (blob: Blob, label: string, insertAtSec: number) => {
      const proj = projectRef.current;
      if (!proj) return;
      const safeName = `${label.toLowerCase().replace(/[^a-z0-9]+/gi, "_")}_${Date.now()}.mp4`;
      const { asset, audioBuffer } = await probeMediaFile(blob, safeName, "device");
      asset.name = label;
      await saveMediaBlob(proj.id, asset.id, blob);
      await hydrateMediaBlob(asset, blob);
      if (audioBuffer) audioBuffersRef.current.set(asset.id, audioBuffer);

      commitProject((prev) => {
        const videoCount = prev.clips.filter((c) => c.track === "video").length;
        const lane = getNextFreeLane(prev.clips);
        const clip = createClipFromMedia(asset, Math.max(0, insertAtSec), videoCount, lane);
        clip.label = label;
        setSelectedClipId(clip.id);
        return {
          ...prev,
          media: [...prev.media, asset],
          clips: [...prev.clips, clip],
        };
      });
      showToast(`${label} añadido a la línea de tiempo`);
    },
    [commitProject, hydrateMediaBlob, showToast]
  );

  const handleSelectEffect = useCallback(
    (effect: EffectKind, forceAddTrack = false, startOverride?: number, laneOverride?: number) => {
      const proj = projectRef.current;
      if (!proj) return;
      const meta = EFFECTS.find((e) => e.id === effect);
      const label = meta?.label ?? effect;
      const sel = proj.clips.find((c) => c.id === selectedClipId);

      // Si hay un bloque de la pista de Efectos seleccionado (y no forzamos nuevo), cambiarle el tipo
      if (!forceAddTrack && sel && sel.track === "effect") {
        if (effect === "none") {
          commitProject((prev) => ({
            ...prev,
            clips: prev.clips.filter((c) => c.id !== sel.id),
          }));
          setSelectedClipId(null);
          showToast("Bloque de efecto eliminado");
          return;
        }
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === sel.id ? { ...c, effect, label } : c)),
        }));
        showToast(`Efecto cambiado a ${label}`);
        return;
      }

      if (effect === "none") {
        if (sel && sel.track === "video") {
          commitProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) => (c.id === sel.id ? { ...c, effect: "none" } : c)),
          }));
        }
        return;
      }

      // Crear canal libre para el nuevo efecto (o usar el canal/tiempo donde el usuario lo soltó)
      const startPos = typeof startOverride === "number" ? Math.max(0, startOverride) : playheadRef.current;
      const dur = Math.min(4, Math.max(1.5, getProjectDuration(proj.clips) - startPos || 3.5));
      const lane = laneOverride ?? getNextFreeLane(proj.clips);
      const fxClip = createEffectClip(effect, label, startPos, dur, lane);
      if (effect === "pixel-person") fxClip.effectVariant = true;
      if (effect === "person-mask") {
        fxClip.effectIntensity = 100;
        fxClip.effectParamB = 78;
      }
      commitProject((prev) => ({ ...prev, clips: [...prev.clips, fxClip] }));
      setSelectedClipId(fxClip.id);
      setRightPanelOpen(true);
      showToast(`Efecto «${label}» añadido en nuevo canal`);

      // Precalcular máscaras/profundidad sobre el vídeo activo (o el primero del proyecto si el cursor no está encima)
      const baseVid =
        proj.clips.find(
          (c) => c.track === "video" && startPos >= c.start && startPos < c.start + c.duration
        ) ?? proj.clips.find((c) => c.track === "video");
      if (baseVid) {
        if (effect === "pixel-person" || effect === "person-mask") void ensurePersonMasksForClip(baseVid);
        else if (effect === "depth") void ensureDepthForClip(baseVid);
      }
    },
    [selectedClipId, commitProject, ensurePersonMasksForClip, ensureDepthForClip, showToast]
  );

  const handleAddEffectKeyframe = useCallback(() => {
    const proj = projectRef.current;
    if (!proj || !selectedClipId) return;
    const clip = proj.clips.find((c) => c.id === selectedClipId);
    if (!clip || (clip.track !== "effect" && clip.effect === "none")) return;
    const rel = Math.max(0, Math.min(clip.duration, playheadRef.current - clip.start));
    const cur = evalEffectKeyframes(clip, rel);
    const existing = clip.effectKeyframes ?? [];
    const filtered = existing.filter((k) => Math.abs(k.time - rel) > 0.08);
    const nextKfs = [
      ...filtered,
      {
        time: Number(rel.toFixed(2)),
        intensity: cur.intensity,
        paramB: cur.paramB,
      },
    ].sort((a, b) => a.time - b.time);
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, effectKeyframes: nextKfs } : c)),
    }));
    showToast(`Keyframe guardado en ${rel.toFixed(1)}s`);
  }, [commitProject, selectedClipId, showToast]);

  // Actualiza Intensidad / ParamB y, si ya hay keyframes en el clip, actualiza o inserta automáticamente el keyframe en el cursor actual
  const updateEffectParamWithKeyframes = useCallback(
    (field: "effectIntensity" | "effectParamB", value: number) => {
      if (!selectedClipId) return;
      commitProject(
        (prev) => ({
          ...prev,
          clips: prev.clips.map((c) => {
            if (c.id !== selectedClipId) return c;
            const kfs = c.effectKeyframes ?? [];
            if (kfs.length === 0) {
              return { ...c, [field]: value };
            }
            const rel = Math.max(0, Math.min(c.duration, playheadRef.current - c.start));
            const cur = evalEffectKeyframes(c, rel);
            const filtered = kfs.filter((k) => Math.abs(k.time - rel) > 0.08);
            const nextKf = {
              time: Number(rel.toFixed(2)),
              intensity: field === "effectIntensity" ? value : cur.intensity,
              paramB: field === "effectParamB" ? value : cur.paramB,
            };
            const nextKfs = [...filtered, nextKf].sort((a, b) => a.time - b.time);
            return { ...c, [field]: value, effectKeyframes: nextKfs };
          }),
        }),
        false
      );
    },
    [commitProject, selectedClipId]
  );

  const startPreviewTransformDrag = (
    e: ReactPointerEvent,
    clip: TimelineClip,
    mode: "move" | "scale"
  ) => {
    e.stopPropagation();
    const canvas = previewCanvasRef.current;
    const proj = projectRef.current;
    if (!canvas || !proj) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const targetEl = e.currentTarget as HTMLElement;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = clip.posX ?? 0;
    const origY = clip.posY ?? 0;
    const origScale = clip.scale ?? 1;
    const snapBefore = proj;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;

      if (mode === "move") {
        let nx = Math.max(-1, Math.min(1, origX + dx / rect.width));
        let ny = Math.max(-1, Math.min(1, origY + dy / rect.height));
        if (Math.abs(nx) < 0.025) nx = 0;
        if (Math.abs(ny) < 0.025) ny = 0;
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id ? { ...c, posX: nx, posY: ny } : c
                ),
              }
            : prev
        );
      } else {
        const delta = (dx + dy) / Math.max(120, rect.width);
        const nextScale = Math.max(0.15, Math.min(3, origScale + delta * 1.6));
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id ? { ...c, scale: Number(nextScale.toFixed(2)) } : c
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
      if (moved) {
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), snapBefore]);
        setRedoStack([]);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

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

  const handleAddText = useCallback(
    (startOverride?: number, laneOverride?: number) => {
      const startPos =
        typeof startOverride === "number" ? Math.max(0, startOverride) : playheadRef.current;
      let createdId = "";
      commitProject((prev) => {
        const lane = laneOverride ?? getNextFreeLane(prev.clips);
        const clip = createTextClip(startPos, "Tu texto", lane);
        createdId = clip.id;
        return { ...prev, clips: [...prev.clips, clip] };
      });
      if (createdId) setSelectedClipId(createdId);
      setRightPanelOpen(true);
      if (isMobileView) setMobileSheet("text");
      showToast("Texto añadido en nuevo canal");
    },
    [commitProject, isMobileView, showToast]
  );

  // Ctrl + Rueda del ratón siempre activo para hacer zoom en la línea de tiempo (sin botón)
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY > 0 ? 0.88 : 1.14;
      setPxPerSec((prev) => Math.max(12, Math.min(240, Math.round(prev * factor))));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [project?.id]);

  // Cargar automáticamente las Google Fonts usadas por los clips de texto del proyecto
  useEffect(() => {
    if (!project) return;
    for (const c of project.clips) {
      if (c.track === "text" && c.fontFamily) {
        ensureGoogleFontLoaded(c.fontFamily);
      }
    }
  }, [project]);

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

  // Export MP4 handler (proyecto actual + lote opcional "¿Son visuales?" para otros beats)
  async function handleStartExport() {
    const proj = projectRef.current;
    if (!proj) return;
    stopPlayback();
    setExportError(null);
    if (exportDone?.url) URL.revokeObjectURL(exportDone.url);
    for (const prevItem of exportBatchDone) {
      URL.revokeObjectURL(prevItem.url);
    }
    setExportDone(null);
    setExportBatchDone([]);

    const extraQueue = exportVisualsMode ? extraVisualBeats : [];
    const totalJobs = 1 + extraQueue.length;
    const ac = new AbortController();

    const triggerDownload = (url: string, filename: string) => {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };

    const makeSafeFile = (rawTitle: string, aspect: AspectRatio) => {
      const safeName =
        (rawTitle || "monchihub_video")
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/gi, "_")
          .replace(/^_+|_+$/g, "") || "monchihub_video";
      return `${safeName}_${aspect.replace(":", "x")}.mp4`;
    };

    setBusyTask({
      title: totalJobs > 1 ? `Exportando visuales (1/${totalJobs})` : "Exportando MP4",
      stage: "Preparando vídeo y audio…",
      progress: 2,
      showCat: true,
      abortController: ac,
    });

    const completed: ExportBatchResultItem[] = [];

    try {
      // 1. Exportar el proyecto actual
      const firstRes = await exportEditorProjectToMp4({
        project: proj,
        sources: sourcesRef.current,
        audioBuffers: audioBuffersRef.current,
        mediaBlobs: blobsRef.current,
        resolution: exportRes,
        fps: 30,
        onProgress: (pct, stage) => {
          const overall = totalJobs > 1 ? Math.round(pct / totalJobs) : pct;
          setBusyTask((b) =>
            b
              ? {
                  ...b,
                  title:
                    totalJobs > 1
                      ? `Visual 1/${totalJobs} · ${proj.title || "Actual"} (${proj.bpm} BPM)`
                      : "Exportando MP4",
                  progress: overall,
                  stage,
                }
              : b
          );
        },
        signal: ac.signal,
      });

      const firstUrl = URL.createObjectURL(firstRes.blob);
      const firstFilename = makeSafeFile(proj.title || "monchihub_video", proj.aspectRatio);
      const firstItem: ExportBatchResultItem = {
        url: firstUrl,
        filename: firstFilename,
        sizeMb: (firstRes.blob.size / (1024 * 1024)).toFixed(2),
        title: proj.title || "Proyecto actual",
        bpm: proj.bpm,
        audioSummary: `${firstRes.audioReport.sampleRate ?? 48000} Hz · ${
          firstRes.audioReport.channels ?? 2
        } canales AAC verificados`,
        engine: firstRes.engine,
      };
      completed.push(firstItem);
      setExportDone(firstItem);
      setExportBatchDone([...completed]);
      triggerDownload(firstUrl, firstFilename);

      // 2. Exportar el mismo visual adaptado al audio y BPM de cada beat extra
      if (extraQueue.length > 0) {
        const nonAudioClips = proj.clips.filter((c) => c.track !== "audio");
        const firstExistingAudio = proj.clips.find((c) => c.track === "audio");
        const visualDuration = nonAudioClips.reduce(
          (maxEnd, c) => Math.max(maxEnd, c.start + c.duration),
          0
        );
        const audioLane = firstExistingAudio?.lane ?? getNextFreeLane(nonAudioClips);

        for (let i = 0; i < extraQueue.length; i++) {
          if (ac.signal.aborted) {
            throw new DOMException("Exportación cancelada", "AbortError");
          }
          const beat = extraQueue[i];
          const jobNum = i + 2;
          const jobBasePct = Math.round(((jobNum - 1) / totalJobs) * 100);

          setBusyTask((b) =>
            b
              ? {
                  ...b,
                  title: `Visual ${jobNum}/${totalJobs} · ${beat.title} (${beat.bpm} BPM)`,
                  stage: `Cargando audio de «${beat.title}»…`,
                  progress: Math.max(2, jobBasePct),
                }
              : b
          );

          let blob: Blob;
          if (beat.file) {
            blob = beat.file;
          } else if (beat.streamUrl) {
            const resp = await fetch(beat.streamUrl, { signal: ac.signal });
            if (!resp.ok) throw new Error(`No se pudo descargar «${beat.title}» (HTTP ${resp.status})`);
            blob = await resp.blob();
          } else {
            throw new Error(`El beat «${beat.title}» no tiene audio disponible`);
          }

          const probed = await probeMediaFile(blob, `${beat.title}.mp3`, beat.source);
          if (!probed.audioBuffer) {
            throw new Error(`No se pudo decodificar el audio de «${beat.title}»`);
          }

          const batchBlobs = new Map(blobsRef.current);
          batchBlobs.set(probed.asset.id, blob);
          const batchAudioBuffers = new Map(audioBuffersRef.current);
          batchAudioBuffers.set(probed.asset.id, probed.audioBuffer);

          const beatClip = createClipFromMedia(probed.asset, 0, 0, audioLane);
          if (visualDuration > 0.25) {
            beatClip.duration = Math.min(probed.asset.duration, visualDuration);
          }
          if (firstExistingAudio) {
            beatClip.volume = firstExistingAudio.volume;
            beatClip.fadeIn = firstExistingAudio.fadeIn;
            beatClip.fadeOut = firstExistingAudio.fadeOut;
          }

          const beatBpm = Math.max(50, Math.min(240, Math.round(beat.bpm) || proj.bpm || 140));
          const clonedProject: EditorProject = {
            ...proj,
            title: beat.title,
            bpm: beatBpm,
            beatMeta: beat.beatMeta
              ? { ...beat.beatMeta, bpm: beatBpm }
              : proj.beatMeta
                ? { ...proj.beatMeta, title: beat.title, bpm: beatBpm }
                : null,
            media: [...proj.media, probed.asset],
            clips: [
              ...nonAudioClips.map((c) =>
                c.grossBpm !== undefined ? { ...c, grossBpm: undefined } : c
              ),
              beatClip,
            ],
          };

          const beatRes = await exportEditorProjectToMp4({
            project: clonedProject,
            sources: sourcesRef.current,
            audioBuffers: batchAudioBuffers,
            mediaBlobs: batchBlobs,
            resolution: exportRes,
            fps: 30,
            onProgress: (pct, stage) => {
              const overall = Math.round(((jobNum - 1 + pct / 100) / totalJobs) * 100);
              setBusyTask((b) =>
                b
                  ? {
                      ...b,
                      title: `Visual ${jobNum}/${totalJobs} · ${beat.title} (${beatBpm} BPM)`,
                      progress: overall,
                      stage,
                    }
                  : b
              );
            },
            signal: ac.signal,
          });

          const beatUrl = URL.createObjectURL(beatRes.blob);
          const beatFilename = makeSafeFile(beat.title, proj.aspectRatio);
          const beatDoneItem: ExportBatchResultItem = {
            url: beatUrl,
            filename: beatFilename,
            sizeMb: (beatRes.blob.size / (1024 * 1024)).toFixed(2),
            title: beat.title,
            bpm: beatBpm,
            audioSummary: `${beatRes.audioReport.sampleRate ?? 48000} Hz · ${
              beatRes.audioReport.channels ?? 2
            } canales AAC verificados`,
            engine: beatRes.engine,
          };
          completed.push(beatDoneItem);
          setExportBatchDone([...completed]);
          triggerDownload(beatUrl, beatFilename);
        }
      }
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
    e.preventDefault();
    const sc = timelineScrollRef.current;
    if (!sc) return;
    stopPlayback();
    setIsScrubbingPlayhead(true);

    const targetEl = e.currentTarget as HTMLElement;
    try {
      targetEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }

    const calcTimeFromClientX = (clientX: number) => {
      const rect = sc.getBoundingClientRect();
      const x = clientX - rect.left + sc.scrollLeft - headPx;
      const maxT = Math.max(totalDuration, 0);
      return Math.max(0, Math.min(maxT > 0 ? maxT : timelineEndSec, x / pxPerSec));
    };

    const applyScrubTime = (t: number) => {
      playheadRef.current = t;
      if (playheadElRef.current) {
        playheadElRef.current.style.left = `${headPx + t * pxPerSec}px`;
      }
      setPlayhead(t);
      paintPreviewAt(t);
    };

    if (jumpToClick) {
      applyScrubTime(calcTimeFromClientX(e.clientX));
    }

    const onMove = (ev: PointerEvent) => {
      applyScrubTime(calcTimeFromClientX(ev.clientX));
    };

    const onUp = () => {
      setIsScrubbingPlayhead(false);
      // Forzar seek exacto al soltar para mostrar el fotograma final nítido
      paintPreviewAt(playheadRef.current);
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

            {isMonchiEditorDesktop() && (
              <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--label-2)]">
                  <span>Importar vídeo de YouTube</span>
                  <span className="font-mono text-[10px] text-[#f5c518]">1080p MP4</span>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    placeholder="Pega enlace de YouTube..."
                    value={ytImportUrl}
                    onChange={(e) => setYtImportUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleDownloadYoutubeDesktop();
                    }}
                    className="min-w-0 flex-1 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[var(--label-3)] focus:border-[#f5c518] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={ytImporting || !ytImportUrl.trim()}
                    onClick={() => void handleDownloadYoutubeDesktop()}
                    className="flex shrink-0 items-center justify-center rounded-[9px] bg-[#f5c518] px-2.5 text-[11.5px] font-bold text-black disabled:opacity-40"
                    title="Descargar MP4 1080p con audio"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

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
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        "application/x-monchi-editor",
                        JSON.stringify({ kind: "media", assetId: asset.id })
                      );
                      e.dataTransfer.effectAllowed = "copy";
                    }}
                    title="Clic para añadir o arrastra a la línea de tiempo"
                    className="group relative flex cursor-grab flex-col overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--group)] text-left transition-colors hover:border-[var(--border-hi)] active:cursor-grabbing"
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
              <span>BPM general</span>
              <input
                type="number"
                min={50}
                max={240}
                value={project.bpm}
                onChange={(e) => updateProjectBpm(Number(e.target.value))}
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
      const fontPx = selectedClip.fontSizePx ?? 64;
      const curColor = selectedClip.textColor || "#ffffff";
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
            rows={2}
            value={selectedClip.text ?? ""}
            onChange={(e) =>
              updateSelectedClip({ text: e.target.value, label: e.target.value || "Texto" }, false)
            }
            className="w-full rounded-[12px] border border-[var(--border)] bg-[var(--fill)] p-2.5 text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
          />

          {/* Selector de fuente (instaladas en PC + Google Fonts gratis con preview real) */}
          <div>
            <span className="mb-1 block text-[11px] text-[var(--label-3)]">Fuente</span>
            <FontPicker
              value={selectedClip.fontFamily || "UntitledSans"}
              onChange={(fontFamily) => updateSelectedClip({ fontFamily })}
            />
          </div>

          {/* Color libre + accesos rápidos */}
          <div>
            <span className="mb-1 block text-[11px] text-[var(--label-3)]">Color</span>
            <div className="flex items-center gap-1.5">
              {["#ffffff", "#f5c518", "#ff4f9a", "#00f0ff", "#000000"].map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => updateSelectedClip({ textColor: col })}
                  className={`h-6 w-6 rounded-full border ${
                    curColor.toLowerCase() === col
                      ? "border-white ring-2 ring-[#f5c518]"
                      : "border-white/25"
                  }`}
                  style={{ background: col }}
                  title={col}
                />
              ))}
              <label
                title="Escoger cualquier color"
                className="ml-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] font-mono text-[var(--label-2)]"
              >
                <input
                  type="color"
                  value={curColor}
                  onChange={(e) => updateSelectedClip({ textColor: e.target.value }, false)}
                  className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                />
                <span>{curColor.toUpperCase()}</span>
              </label>
            </div>
          </div>

          {/* Tamaño libre en px */}
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--label-3)]">
              <span>Tamaño (px)</span>
              <input
                type="number"
                min={16}
                max={240}
                value={fontPx}
                onChange={(e) =>
                  updateSelectedClip(
                    { fontSizePx: Math.max(16, Math.min(240, Number(e.target.value) || 64)) },
                    false
                  )
                }
                className="w-16 rounded-[6px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
              />
            </div>
            <input
              type="range"
              min={16}
              max={220}
              value={fontPx}
              onChange={(e) => updateSelectedClip({ fontSizePx: Number(e.target.value) }, false)}
              className="w-full accent-[#f5c518]"
            />
          </div>

          {/* Posición libre X / Y (también arrastrable en el reproductor) */}
          <details className="ed-acc" open>
            <summary>Posición y borde</summary>
            <div className="ed-acc-body">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Pos X</span>
                    <span className="font-mono">{Math.round((selectedClip.posX ?? 0) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    value={Math.round((selectedClip.posX ?? 0) * 100)}
                    onChange={(e) =>
                      updateSelectedClip({ posX: Number(e.target.value) / 100 }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Pos Y</span>
                    <span className="font-mono">{Math.round((selectedClip.posY ?? 0.24) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    value={Math.round((selectedClip.posY ?? 0.24) * 100)}
                    onChange={(e) =>
                      updateSelectedClip({ posY: Number(e.target.value) / 100 }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-[11.5px] text-[var(--label-2)]">
                  <input
                    type="checkbox"
                    checked={selectedClip.textStroke !== false}
                    onChange={(e) => updateSelectedClip({ textStroke: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#f5c518]"
                  />
                  <span>Contorno negro</span>
                </label>
                <button
                  type="button"
                  onClick={() => updateSelectedClip({ posX: 0, posY: 0, scale: 1, rotation: 0 })}
                  className="text-[11px] font-medium text-[#f5c518] hover:underline"
                >
                  Centrar
                </button>
              </div>
              <p className="text-[10.5px] text-[var(--label-3)]">
                También puedes arrastrar el texto directamente sobre el reproductor.
              </p>
            </div>
          </details>

          {/* Fundido opcional (0s por defecto, totalmente personalizable) */}
          <details className="ed-acc">
            <summary>Fundido entrada / salida (opcional)</summary>
            <div className="ed-acc-body">
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Fade in</span>
                  <span className="font-mono">{(selectedClip.fadeIn ?? 0).toFixed(2)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={Math.round((selectedClip.fadeIn ?? 0) * 100)}
                  onChange={(e) =>
                    updateSelectedClip({ fadeIn: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Fade out</span>
                  <span className="font-mono">{(selectedClip.fadeOut ?? 0).toFixed(2)}s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={200}
                  value={Math.round((selectedClip.fadeOut ?? 0) * 100)}
                  onChange={(e) =>
                    updateSelectedClip({ fadeOut: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>
            </div>
          </details>
        </div>
      );
    }

    // Effect Track Block Inspector (CapCut-style automatizable + TouchDesigner params)
    if (selectedClip.track === "effect") {
      const kfs = selectedClip.effectKeyframes ?? [];
      const shUi = SHADER_EFFECT_UI[selectedClip.effect];
      const liveRel = Math.max(0, Math.min(selectedClip.duration, playhead - selectedClip.start));
      const liveFx = evalEffectKeyframes(selectedClip, liveRel);
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 truncate text-[13px] font-bold text-[#f5c518]">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              {selectedClip.label}
            </span>
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="text-[11.5px] font-semibold text-[#ff453a] hover:underline"
            >
              Quitar
            </button>
          </div>

          {/* Automatización por Keyframes */}
          <details className="ed-acc" open>
            <summary>Automatización (Keyframes)</summary>
            <div className="ed-acc-body">
              <button
                type="button"
                onClick={handleAddEffectKeyframe}
                className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-full bg-[#f5c518] px-3 text-[11.5px] font-bold text-black hover:bg-[#ffd542]"
              >
                <Diamond className="h-3.5 w-3.5" />
                <span>Guardar keyframe en el cursor</span>
              </button>
              {kfs.length === 0 ? (
                <p className="text-[11px] text-[var(--label-3)]">
                  Mueve el cursor dentro del bloque, cambia la intensidad y pulsa guardar para automatizar el efecto.
                </p>
              ) : (
                <div className="space-y-1">
                  {kfs.map((kf, idx) => (
                    <div
                      key={`${kf.time}-${idx}`}
                      className="flex items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedClip.start + kf.time;
                          setPlayhead(target);
                          playheadRef.current = target;
                          paintPreviewAt(target);
                        }}
                        className="font-mono text-[#f5c518] hover:underline"
                      >
                        {kf.time.toFixed(1)}s · {kf.intensity}%
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedClip({
                            effectKeyframes: kfs.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-[var(--label-3)] hover:text-[#ff453a]"
                        aria-label="Borrar keyframe"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </details>

          {/* Parámetros de Datamosh */}
          {selectedClip.effect === "datamosh" && (
            <details className="ed-acc" open>
              <summary>Datamosh (MOSH)</summary>
              <div className="ed-acc-body">
                <button
                  type="button"
                  onClick={() => setDatamoshStudioOpen(true)}
                  className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-[9px] bg-[#f5c518] px-3 text-[12px] font-bold text-black hover:brightness-105"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Abrir Datamosh Studio (Paquetes reales)
                </button>
                <span className="text-[11px] text-[var(--label-2)]">Modo vista previa</span>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: "stretch", label: "Estirar" },
                      { id: "glide", label: "Deslizar" },
                      { id: "break", label: "Congelar" },
                      { id: "melt", label: "Derretir" },
                    ] as Array<{ id: DatamoshTimelineMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateSelectedClip({ datamoshMode: m.id })}
                      className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                        (selectedClip.datamoshMode ?? "stretch") === m.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                    <span>Fuerza</span>
                    <span className="font-mono">{liveFx.intensity}%</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={liveFx.intensity}
                    onChange={(e) =>
                      updateEffectParamWithKeyframes("effectIntensity", Number(e.target.value))
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] text-[var(--label-2)]">Región MOSH</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: "full", label: "Todo" },
                        { id: "subject", label: "Sujeto" },
                        { id: "background", label: "Fondo" },
                        { id: "top", label: "Arriba" },
                        { id: "bottom", label: "Abajo" },
                        { id: "center", label: "Centro" },
                        { id: "left", label: "Izquierda" },
                        { id: "right", label: "Derecha" },
                      ] as Array<{ id: DatamoshRegion; label: string }>
                    ).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          updateSelectedClip({ datamoshRegion: r.id });
                          if (r.id === "subject" || r.id === "background") {
                            const baseVid =
                              project.clips.find(
                                (c) =>
                                  c.track === "video" &&
                                  playheadRef.current >= c.start &&
                                  playheadRef.current < c.start + c.duration
                              ) ?? project.clips.find((c) => c.track === "video");
                            if (baseVid && baseVid.mediaId && !sourcesRef.current.personMasks?.has(baseVid.mediaId)) {
                              void ensurePersonMasksForClip(baseVid);
                            }
                          }
                        }}
                        className={`min-h-[28px] rounded-[7px] border text-[10.5px] font-semibold ${
                          (selectedClip.datamoshRegion ?? "full") === r.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[11px] text-[var(--label-2)]">Cortes de escena (cruzar corte)</span>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: "off", label: "Continuo" },
                        { id: "everyN", label: "Cada N" },
                        { id: "auto", label: "Auto" },
                        { id: "manual", label: "Manual" },
                      ] as Array<{ id: DatamoshCutMode; label: string }>
                    ).map((cm) => (
                      <button
                        key={cm.id}
                        type="button"
                        onClick={() => updateSelectedClip({ datamoshCutMode: cm.id })}
                        className={`min-h-[28px] rounded-[7px] border text-[10px] font-semibold ${
                          (selectedClip.datamoshCutMode ?? "off") === cm.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {cm.label}
                      </button>
                    ))}
                  </div>
                  {(selectedClip.datamoshCutMode ?? "off") === "everyN" && (
                    <div className="mt-1.5">
                      <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                        <span>Intervalo</span>
                        <span className="font-mono">{selectedClip.datamoshCutEveryN ?? 24} fr</span>
                      </div>
                      <input
                        type="range"
                        min={6}
                        max={90}
                        value={selectedClip.datamoshCutEveryN ?? 24}
                        onChange={(e) =>
                          updateSelectedClip({ datamoshCutEveryN: Number(e.target.value) }, false)
                        }
                        className="w-full accent-[#f5c518]"
                      />
                    </div>
                  )}
                  {(selectedClip.datamoshCutMode ?? "off") === "manual" && (
                    <div className="mt-1.5 space-y-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const t = Number(playheadRef.current.toFixed(2));
                          const prev = selectedClip.datamoshManualCuts ?? [];
                          if (!prev.some((x) => Math.abs(x - t) < 0.05)) {
                            updateSelectedClip({
                              datamoshManualCuts: [...prev, t].sort((a, b) => a - b),
                            });
                          }
                        }}
                        className="flex min-h-[28px] w-full items-center justify-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] text-[11px] font-semibold text-white hover:border-[#f5c518]"
                      >
                        <Scissors className="h-3 w-3" />
                        <span>Marcar corte aquí ({playhead.toFixed(2)}s)</span>
                      </button>
                      {(selectedClip.datamoshManualCuts ?? []).length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {(selectedClip.datamoshManualCuts ?? []).map((ct) => (
                            <button
                              key={ct}
                              type="button"
                              onClick={() =>
                                updateSelectedClip({
                                  datamoshManualCuts: (selectedClip.datamoshManualCuts ?? []).filter(
                                    (x) => x !== ct
                                  ),
                                })
                              }
                              className="rounded-full border border-[var(--border)] bg-[var(--fill)] px-2 py-0.5 font-mono text-[10px] text-[var(--label-2)] hover:border-[#ff453a] hover:text-[#ff453a]"
                              title="Quitar corte"
                            >
                              {ct.toFixed(2)}s ×
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="border-t border-[var(--border)] pt-2">
                  <span className="mb-1 block text-[10.5px] font-semibold text-[var(--label-2)]">
                    Paquetes reales (Escritorio Windows)
                  </span>
                  {isMonchiEditorDesktop() ? (
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => void runDesktopPacketDatamosh("bloom")}
                        className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                      >
                        Bloom paquetes
                      </button>
                      <button
                        type="button"
                        onClick={() => void runDesktopPacketDatamosh("transfer")}
                        className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                      >
                        Transferir A → B
                      </button>
                    </div>
                  ) : (
                    <p className="text-[10.5px] leading-snug text-[var(--label-2)]">
                      El datamosh de paquetes reales y la transferencia de movimiento entre clips usan FFmpeg nativo en la app de Windows.
                    </p>
                  )}
                </div>
              </div>
            </details>
          )}

          {/* Parámetros completos de Tracking (TouchDesigner Blob Track TOP) */}
          {selectedClip.effect === "tracking" && (
            <details className="ed-acc" open>
              <summary>Tracking (TouchDesigner)</summary>
              <div className="ed-acc-body">
                <div>
                  <span className="mb-1 block text-[11px] text-[var(--label-2)]">Presets rápidos</span>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedClip({
                          trackingMode: "contrast",
                          trackingInside: "none",
                          trackingBg: "original",
                          trackingMaxBoxes: 28,
                          trackingMinSize: 2,
                          trackingMaxSize: 11,
                          trackingSmoothing: 14,
                          trackingSensitivity: 72,
                          effectIntensity: 72,
                          trackingLinks: "nearest",
                          trackingLabelMode: "id",
                          trackingLineWidth: 1.2,
                        })
                      }
                      className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                    >
                      Rápido · Micro
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedClip({
                          trackingMode: "movement",
                          trackingInside: "none",
                          trackingBg: "original",
                          trackingMaxBoxes: 14,
                          trackingMinSize: 3,
                          trackingMaxSize: 18,
                          trackingSmoothing: 46,
                          trackingSensitivity: 58,
                          effectIntensity: 58,
                          trackingLinks: "nearest",
                          trackingLabelMode: "id-xy",
                          trackingLineWidth: 1.5,
                        })
                      }
                      className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                    >
                      Velocidad media
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedClip({
                          trackingMode: "contrast",
                          trackingInside: "none",
                          trackingBg: "dim",
                          trackingMaxBoxes: 8,
                          trackingMinSize: 4,
                          trackingMaxSize: 24,
                          trackingSmoothing: 76,
                          trackingSensitivity: 46,
                          effectIntensity: 46,
                          trackingLinks: "two",
                          trackingLabelMode: "id-xy",
                          trackingLineWidth: 1.5,
                        })
                      }
                      className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                    >
                      Suave · Limpio
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedClip({
                          trackingMode: "contrast",
                          trackingInside: "invert",
                          trackingBg: "original",
                          trackingMaxBoxes: 12,
                          trackingMinSize: 3,
                          trackingMaxSize: 20,
                          trackingSmoothing: 42,
                          trackingSensitivity: 60,
                          effectIntensity: 60,
                          trackingLinks: "nearest",
                          trackingLabelMode: "id",
                          trackingLineWidth: 1.4,
                        })
                      }
                      className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                    >
                      Invertido · TD
                    </button>
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[11px] text-[var(--label-2)]">Detectar por</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: "contrast", label: "Contraste" },
                        { id: "movement", label: "Movimiento" },
                        { id: "bright", label: "Zonas claras" },
                        { id: "dark", label: "Zonas oscuras" },
                      ] as Array<{ id: TrackingDetectMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateSelectedClip({ trackingMode: m.id })}
                        className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                          (selectedClip.trackingMode ?? "contrast") === m.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-[11px] text-[var(--label-2)]">Interior de cajas</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: "none", label: "Normal" },
                        { id: "invert", label: "Invertido" },
                        { id: "threshold", label: "Umbral B/N" },
                        { id: "zoom", label: "Zoom Blob" },
                      ] as Array<{ id: TrackingInsideMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateSelectedClip({ trackingInside: m.id })}
                        className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                          (selectedClip.trackingInside ?? "none") === m.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Fondo</span>
                    <select
                      value={selectedClip.trackingBg ?? "original"}
                      onChange={(e) =>
                        updateSelectedClip({ trackingBg: e.target.value as TrackingBgMode })
                      }
                      className="h-8 w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] text-white"
                    >
                      <option value="original">Original</option>
                      <option value="gray">Blanco y negro</option>
                      <option value="dim">Atenuado</option>
                    </select>
                  </div>
                  <div>
                    <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Etiquetas</span>
                    <select
                      value={selectedClip.trackingLabelMode ?? "id-xy"}
                      onChange={(e) =>
                        updateSelectedClip({ trackingLabelMode: e.target.value as TrackingLabelMode })
                      }
                      className="h-8 w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] text-white"
                    >
                      <option value="id-xy">ID + X/Y</option>
                      <option value="id">Solo ID</option>
                      <option value="none">Ocultar</option>
                    </select>
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Líneas conectoras</span>
                  <div className="grid grid-cols-4 gap-1">
                    {(
                      [
                        { id: "none", label: "No" },
                        { id: "nearest", label: "1 vec." },
                        { id: "two", label: "2 vec." },
                        { id: "all", label: "Red" },
                      ] as Array<{ id: TrackingLinkMode; label: string }>
                    ).map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => updateSelectedClip({ trackingLinks: l.id })}
                        className={`min-h-[28px] rounded-[7px] border text-[10.5px] font-semibold ${
                          (selectedClip.trackingLinks ?? "nearest") === l.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                    <span>Sensibilidad</span>
                    <span className="font-mono">{selectedClip.trackingSensitivity ?? 58}</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={95}
                    value={selectedClip.trackingSensitivity ?? 58}
                    onChange={(e) =>
                      updateSelectedClip(
                        {
                          trackingSensitivity: Number(e.target.value),
                          effectIntensity: Number(e.target.value),
                        },
                        false
                      )
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Cajas máx.</span>
                      <span className="font-mono">{selectedClip.trackingMaxBoxes ?? 14}</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={40}
                      value={selectedClip.trackingMaxBoxes ?? 14}
                      onChange={(e) =>
                        updateSelectedClip({ trackingMaxBoxes: Number(e.target.value) }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Tamaño máx.</span>
                      <span className="font-mono">{selectedClip.trackingMaxSize ?? 20}%</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={45}
                      value={selectedClip.trackingMaxSize ?? 20}
                      onChange={(e) =>
                        updateSelectedClip({ trackingMaxSize: Number(e.target.value) }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Tamaño mín.</span>
                    <span className="font-mono">{selectedClip.trackingMinSize ?? 3}%</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={15}
                    value={selectedClip.trackingMinSize ?? 3}
                    onChange={(e) =>
                      updateSelectedClip({ trackingMinSize: Number(e.target.value) }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Suavizado</span>
                      <span className="font-mono">{selectedClip.trackingSmoothing ?? 55}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={90}
                      value={selectedClip.trackingSmoothing ?? 55}
                      onChange={(e) =>
                        updateSelectedClip({ trackingSmoothing: Number(e.target.value) }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Grosor</span>
                      <span className="font-mono">{(selectedClip.trackingLineWidth ?? 1.5).toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={40}
                      value={Math.round((selectedClip.trackingLineWidth ?? 1.5) * 10)}
                      onChange={(e) =>
                        updateSelectedClip({ trackingLineWidth: Number(e.target.value) / 10 }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-[var(--label-2)]">Color</span>
                  <div className="flex items-center gap-1.5">
                    {(["#ffffff", "#f5c518", "#ff4f9a", "#00f0ff"] as const).map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => updateSelectedClip({ trackingColor: col })}
                        className={`h-5 w-5 rounded-full border ${
                          (selectedClip.trackingColor ?? "#ffffff").toLowerCase() === col
                            ? "border-white ring-2 ring-[#f5c518]"
                            : "border-white/25"
                        }`}
                        style={{ background: col }}
                      />
                    ))}
                    <label
                      title="Elegir cualquier color"
                      className="flex h-6 cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5"
                    >
                      <input
                        type="color"
                        value={selectedClip.trackingColor || "#ffffff"}
                        onChange={(e) =>
                          updateSelectedClip({ trackingColor: e.target.value }, false)
                        }
                        className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                      />
                    </label>
                  </div>
                </div>
              </div>
            </details>
          )}

          {/* Parámetros personalizables para todos los demás efectos */}
          {selectedClip.effect !== "tracking" && selectedClip.effect !== "datamosh" && (
            <details className="ed-acc" open>
              <summary>Parámetros del efecto</summary>
              <div className="ed-acc-body">
                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                    <span>{shUi?.intensityLabel ?? "Intensidad"}</span>
                    <span className="font-mono">{liveFx.intensity}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={liveFx.intensity}
                    onChange={(e) =>
                      updateEffectParamWithKeyframes("effectIntensity", Number(e.target.value))
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
                {shUi?.paramBLabel && (
                  <div>
                    <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                      <span>{shUi.paramBLabel}</span>
                      <span className="font-mono">{liveFx.paramB}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={liveFx.paramB}
                      onChange={(e) =>
                        updateEffectParamWithKeyframes("effectParamB", Number(e.target.value))
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                )}
                {shUi?.variantLabel && (
                  <label className="flex items-center justify-between pt-0.5 text-[11.5px] text-[var(--label-2)]">
                    <span>{shUi.variantLabel}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedClip.effectVariant)}
                      onChange={(e) => updateSelectedClip({ effectVariant: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[#f5c518]"
                    />
                  </label>
                )}
                {selectedClip.effect === "gross-clip" && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <span className="mb-0.5 block text-[10.5px] text-[var(--label-2)]">BPM general</span>
                        <input
                          type="number"
                          min={50}
                          max={240}
                          value={project.bpm}
                          onChange={(e) => updateProjectBpm(Number(e.target.value))}
                          className="w-full rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 font-mono text-[11px] text-white"
                        />
                      </div>
                      <div>
                        <span className="mb-0.5 block text-[10.5px] text-[var(--label-2)]">Downbeat (s)</span>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            step={0.01}
                            value={selectedClip.grossDownbeat ?? 0}
                            onChange={(e) =>
                              updateSelectedClip({ grossDownbeat: Number(e.target.value) || 0 })
                            }
                            className="w-full min-w-0 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-1 font-mono text-[11px] text-white"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateSelectedClip({ grossDownbeat: Number(playheadRef.current.toFixed(2)) })
                            }
                            title="Marcar golpe 1 aquí"
                            className="shrink-0 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5 text-[10px] font-semibold text-white hover:border-[#f5c518]"
                          >
                            1 aquí
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] text-[var(--label-2)]">Slot Tiempo (Time)</span>
                      <div className="grid grid-cols-2 gap-1">
                        {(
                          [
                            { id: "off", label: "Ninguno" },
                            { id: "halftime", label: "Half-Time" },
                            { id: "beat1x4", label: "Beat 1 ×4" },
                            { id: "stutter", label: "Stutter 1/8" },
                            { id: "tapestop", label: "Tape Stop" },
                            { id: "tapestart", label: "Tape Start" },
                            { id: "freeze4", label: "Freeze beat 4" },
                            { id: "freezedown", label: "Freeze beat 1" },
                            { id: "shuffle", label: "Glitch Shuffle" },
                            { id: "scratch", label: "Scratch" },
                          ] as Array<{ id: GrossClipTimeSlot; label: string }>
                        ).map((ts) => (
                          <button
                            key={ts.id}
                            type="button"
                            onClick={() => updateSelectedClip({ grossTimeSlot: ts.id })}
                            className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                              (selectedClip.grossTimeSlot ?? "stutter") === ts.id
                                ? "border-[#f5c518] bg-[#f5c518] text-black"
                                : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                            }`}
                          >
                            {ts.label}
                          </button>
                        ))}
                      </div>
                      <div className="mt-1.5">
                        <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                          <span>Time mix</span>
                          <span className="font-mono">{selectedClip.grossTimeMix ?? 100}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={selectedClip.grossTimeMix ?? 100}
                          onChange={(e) =>
                            updateSelectedClip({ grossTimeMix: Number(e.target.value) }, false)
                          }
                          className="w-full accent-[#f5c518]"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="mb-1 block text-[11px] text-[var(--label-2)]">Slot Gate (combinable)</span>
                      <div className="grid grid-cols-2 gap-1">
                        {(
                          [
                            { id: "off", label: "Ninguno" },
                            { id: "eighth", label: "Corcheas 1/8" },
                            { id: "sixteenth", label: "Semicorcheas" },
                            { id: "offbeat", label: "Contratiempos" },
                            { id: "beats13", label: "Beats 1 y 3" },
                            { id: "tranceA", label: "Trance A" },
                            { id: "black4", label: "Negro beat 4" },
                          ] as Array<{ id: GrossClipGateSlot; label: string }>
                        ).map((gs) => (
                          <button
                            key={gs.id}
                            type="button"
                            onClick={() => updateSelectedClip({ grossGateSlot: gs.id })}
                            className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                              (selectedClip.grossGateSlot ?? "off") === gs.id
                                ? "border-[#f5c518] bg-[#f5c518] text-black"
                                : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                            }`}
                          >
                            {gs.label}
                          </button>
                        ))}
                      </div>
                      {(selectedClip.grossGateSlot ?? "off") !== "off" && (
                        <div className="mt-1.5">
                          <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                            <span>Profundidad Gate</span>
                            <span className="font-mono">{selectedClip.grossGateDepth ?? 100}%</span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={100}
                            value={selectedClip.grossGateDepth ?? 100}
                            onChange={(e) =>
                              updateSelectedClip({ grossGateDepth: Number(e.target.value) }, false)
                            }
                            className="w-full accent-[#f5c518]"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {selectedClip.effect === "person-mask" && (
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <span className="mb-1 block text-[11px] text-[var(--label-2)]">
                        Relleno de ejemplo o archivo propio
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        {(
                          [
                            { id: "tv-static", label: "Estática TV" },
                            { id: "liquid-chrome", label: "Cromo líquido" },
                            { id: "galaxy", label: "Galaxia" },
                            { id: "matrix", label: "Matrix" },
                            { id: "plasma", label: "Plasma" },
                            { id: "grid-3d", label: "Rejilla 3D" },
                            { id: "solid", label: "Color sólido" },
                            { id: "media", label: "Foto / Vídeo / GIF" },
                          ] as Array<{ id: PersonMaskFillKind; label: string }>
                        ).map((fm) => (
                          <button
                            key={fm.id}
                            type="button"
                            onClick={() => updateSelectedClip({ personMaskFill: fm.id })}
                            className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                              (selectedClip.personMaskFill ?? "tv-static") === fm.id
                                ? "border-[#f5c518] bg-[#f5c518] text-black"
                                : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                            }`}
                          >
                            {fm.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {((selectedClip.personMaskFill ?? "tv-static") === "solid" ||
                      (selectedClip.personMaskFill ?? "tv-static") === "grid-3d") && (
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-[var(--label-2)]">Color</span>
                        <div className="flex items-center gap-1.5">
                          {(["#f5c518", "#ffffff", "#ff4f9a", "#00f0ff", "#000000"] as const).map((col) => (
                            <button
                              key={col}
                              type="button"
                              onClick={() => updateSelectedClip({ personMaskColor: col })}
                              className={`h-5 w-5 rounded-full border ${
                                (selectedClip.personMaskColor ?? "#f5c518").toLowerCase() === col
                                  ? "border-white ring-2 ring-[#f5c518]"
                                  : "border-white/25"
                              }`}
                              style={{ background: col }}
                            />
                          ))}
                          <label className="flex h-6 cursor-pointer items-center rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5">
                            <input
                              type="color"
                              value={selectedClip.personMaskColor || "#f5c518"}
                              onChange={(e) =>
                                updateSelectedClip({ personMaskColor: e.target.value }, false)
                              }
                              className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] p-2">
                      <label className="flex min-h-[30px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-[#f5c518]/60 bg-[#f5c518]/10 px-2 text-[11px] font-semibold text-[#f5c518] hover:bg-[#f5c518]/20">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Subir foto, vídeo o GIF</span>
                        <input
                          type="file"
                          accept="image/*,video/*,.gif"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file || !projectRef.current) return;
                            try {
                              const { asset, normalizedBlob } = await probeMediaFile(file, file.name, "device");
                              const storedBlob = normalizedBlob ?? file;
                              await saveMediaBlob(projectRef.current.id, asset.id, storedBlob);
                              await hydrateMediaBlob(asset, storedBlob);
                              commitProject((prev) => ({
                                ...prev,
                                media: [...prev.media, asset],
                                clips: prev.clips.map((c) =>
                                  c.id === selectedClip.id
                                    ? { ...c, personMaskFill: "media", personMaskMediaId: asset.id }
                                    : c
                                ),
                              }));
                              showToast(`Relleno «${file.name}» aplicado`);
                            } catch {
                              showToast("No se pudo cargar el archivo de máscara");
                            }
                          }}
                        />
                      </label>
                      {project.media.filter((m) => m.kind === "image" || m.kind === "video").length > 0 && (
                        <div>
                          <span className="mb-0.5 block text-[10px] text-[var(--label-2)]">
                            O elegir medio del proyecto
                          </span>
                          <select
                            value={selectedClip.personMaskMediaId ?? ""}
                            onChange={(e) => {
                              const id = e.target.value;
                              if (!id) return;
                              updateSelectedClip({ personMaskFill: "media", personMaskMediaId: id });
                            }}
                            className="w-full rounded-[7px] border border-[var(--border)] bg-[#141416] px-2 py-1 text-[11px] text-white"
                          >
                            <option value="">Seleccionar foto / vídeo / GIF…</option>
                            {project.media
                              .filter((m) => m.kind === "image" || m.kind === "video")
                              .map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      )}
                    </div>

                    <label className="flex cursor-pointer items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[11px] text-white">
                      <span>Invertir (aplicar al fondo)</span>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedClip.personMaskInvert)}
                        onChange={(e) =>
                          updateSelectedClip({ personMaskInvert: e.target.checked })
                        }
                        className="accent-[#f5c518]"
                      />
                    </label>

                    <div>
                      <span className="mb-1 block text-[11px] text-[var(--label-2)]">Fusión</span>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: "source-over", label: "Normal" },
                            { id: "screen", label: "Pantalla" },
                            { id: "overlay", label: "Superponer" },
                          ] as Array<{ id: PersonMaskBlendMode; label: string }>
                        ).map((bm) => (
                          <button
                            key={bm.id}
                            type="button"
                            onClick={() => updateSelectedClip({ personMaskBlend: bm.id })}
                            className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                              (selectedClip.personMaskBlend ?? "source-over") === bm.id
                                ? "border-[#f5c518] bg-[#f5c518] text-black"
                                : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                            }`}
                          >
                            {bm.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                {(selectedClip.effect === "depth" ||
                  selectedClip.effect === "pixel-person" ||
                  selectedClip.effect === "person-mask") && (
                  <button
                    type="button"
                    onClick={() => {
                      const baseVid =
                        project.clips.find(
                          (c) =>
                            c.track === "video" &&
                            playheadRef.current >= c.start &&
                            playheadRef.current < c.start + c.duration
                        ) ?? project.clips.find((c) => c.track === "video");
                      if (!baseVid) {
                        showToast("Añade primero un vídeo o foto al proyecto");
                        return;
                      }
                      if (selectedClip.effect === "depth") void ensureDepthForClip(baseVid);
                      else void ensurePersonMasksForClip(baseVid);
                    }}
                    className="mt-1 flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {selectedClip.effect === "depth"
                        ? "Calcular mapa 3D con IA"
                        : "Recalcular recorte de persona"}
                    </span>
                  </button>
                )}
              </div>
            </details>
          )}
        </div>
      );
    }

    // Video / Image / Audio Clip Inspector (con menús desplegables, botón Silenciar y SIN Fundido in/out)
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-semibold text-[var(--text)]">
            {selectedClip.label}
          </span>
          <span className="font-mono text-[11px] text-[var(--label-3)]">
            {formatTimecode(selectedClip.duration)}
          </span>
        </div>

        {/* Velocidad, Reversa y Silenciar */}
        <details className="ed-acc" open>
          <summary>Audio y velocidad</summary>
          <div className="ed-acc-body">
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
                  className={`min-h-[32px] rounded-[9px] border font-mono text-[11.5px] font-semibold ${
                    selectedClip.speed === sp
                      ? "border-[#f5c518] bg-[#f5c518] text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {sp}×
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleReverse(selectedClip)}
                className={`flex min-h-[36px] items-center justify-center gap-1.5 rounded-[10px] border px-2 text-[11.5px] font-semibold transition-colors ${
                  selectedClip.reversed
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:border-[var(--border-hi)]"
                }`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reversa</span>
              </button>

              <button
                type="button"
                onClick={() => updateSelectedClip({ muted: !selectedClip.muted })}
                className={`flex min-h-[36px] items-center justify-center gap-1.5 rounded-[10px] border px-2 text-[11.5px] font-semibold transition-colors ${
                  selectedClip.muted
                    ? "border-[#ff453a] bg-[#ff453a]/20 text-[#ff7b72]"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:border-[var(--border-hi)]"
                }`}
              >
                {selectedClip.muted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                <span>{selectedClip.muted ? "Silenciado" : "Silenciar"}</span>
              </button>
            </div>

            {!selectedClip.muted && (
              <div>
                <div className="mb-0.5 flex items-center justify-between text-[11px] text-[var(--label-2)]">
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
                  className="w-full accent-[#f5c518]"
                />
              </div>
            )}
          </div>
        </details>

        {/* Capa multipista, Encuadre y Transformación en reproductor (solo vídeo/foto) */}
        {selectedClip.track === "video" && (
          <>
            <details className="ed-acc" open>
              <summary>Capa y tamaño</summary>
              <div className="ed-acc-body">
                <div>
                  <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">
                    Pista de vídeo (superposición)
                  </span>
                  <div className="flex gap-1">
                    {Array.from({ length: Math.max(videoTrackCount, (selectedClip.trackIndex ?? 0) + 1) }).map(
                      (_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            updateSelectedClip({
                              trackIndex: idx,
                              ...(idx > 0 && (selectedClip.scale ?? 1) === 1
                                ? { scale: 0.55, fitMode: "fit" }
                                : {}),
                            })
                          }
                          className={`min-h-[30px] flex-1 rounded-[8px] border font-mono text-[11px] font-bold ${
                            (selectedClip.trackIndex ?? 0) === idx
                              ? "border-[#f5c518] bg-[#f5c518] text-black"
                              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                          }`}
                        >
                          V{idx + 1}
                        </button>
                      )
                    )}
                  </div>
                </div>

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
                      className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                        selectedClip.fitMode === m.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {selectedClip.fitMode === "fit" && (selectedClip.trackIndex ?? 0) === 0 && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: "black", label: "Fondo negro" },
                        { id: "blur", label: "Desenfocado" },
                      ] as Array<{ id: BgMode; label: string }>
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => updateSelectedClip({ bgMode: b.id })}
                        className={`min-h-[28px] rounded-[8px] border text-[10.5px] font-semibold ${
                          selectedClip.bgMode === b.id
                            ? "border-white bg-white text-black"
                            : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                    <span>Escala (o arrastra en vídeo)</span>
                    <span className="font-mono">{Math.round((selectedClip.scale ?? 1) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={250}
                    value={Math.round((selectedClip.scale ?? 1) * 100)}
                    onChange={(e) =>
                      updateSelectedClip({ scale: Number(e.target.value) / 100 }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Rotación</span>
                      <span className="font-mono">{Math.round(selectedClip.rotation ?? 0)}°</span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      value={Math.round(selectedClip.rotation ?? 0)}
                      onChange={(e) =>
                        updateSelectedClip({ rotation: Number(e.target.value) }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Opacidad</span>
                      <span className="font-mono">{Math.round((selectedClip.opacity ?? 1) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round((selectedClip.opacity ?? 1) * 100)}
                      onChange={(e) =>
                        updateSelectedClip({ opacity: Number(e.target.value) / 100 }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>

                {((selectedClip.posX ?? 0) !== 0 ||
                  (selectedClip.posY ?? 0) !== 0 ||
                  (selectedClip.scale ?? 1) !== 1 ||
                  (selectedClip.rotation ?? 0) !== 0) && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelectedClip({ posX: 0, posY: 0, scale: 1, rotation: 0, opacity: 1 })
                    }
                    className="text-left text-[11px] text-[#f5c518] hover:underline"
                  >
                    Centrar y restablecer tamaño
                  </button>
                )}
              </div>
            </details>

            <details className="ed-acc">
              <summary>Color y movimiento</summary>
              <div className="ed-acc-body">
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
                <div className="grid grid-cols-3 gap-1 pt-1">
                  {MOTIONS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateSelectedClip({ motion: m.id })}
                      className={`min-h-[28px] rounded-[8px] border px-1 text-[10.5px] font-semibold ${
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
            </details>

            <details className="ed-acc">
              <summary>Transición y BPM ({project.bpm})</summary>
              <div className="ed-acc-body">
                <div className="grid grid-cols-2 gap-1">
                  {TRANSITIONS.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => updateSelectedClip({ transitionIn: tr.id })}
                      className={`min-h-[30px] rounded-[8px] border px-2 text-[11px] font-semibold ${
                        selectedClip.transitionIn === tr.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {tr.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1 pt-1">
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
                      className="min-h-[28px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] font-mono text-[11px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
                    >
                      {opt.label}c
                    </button>
                  ))}
                </div>
              </div>
            </details>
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
          <span className="hidden font-mono text-[11px] text-[var(--label-3)] lg:inline">
            {saveState === "saving" ? "Guardando…" : "Guardado"}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Selector de resolución / formato recomendado (escritorio) */}
          <select
            aria-label="Formato y resolución"
            value={project.aspectRatio}
            onChange={(e) => {
              const next = e.target.value as AspectRatio;
              commitProject((p) => ({ ...p, aspectRatio: next }));
              showToast(`Formato: ${ASPECT_DIMENSIONS[next].label}`);
            }}
            className="ed-desktop-only h-8 rounded-full border border-[var(--border)] bg-[var(--group)] px-2.5 text-[11.5px] font-semibold text-white outline-none hover:border-[var(--border-hi)]"
          >
            {(Object.keys(ASPECT_DIMENSIONS) as AspectRatio[]).map((ar) => (
              <option key={ar} value={ar} className="bg-[#1a1a1a] text-white">
                {ASPECT_DIMENSIONS[ar].label} ({ASPECT_DIMENSIONS[ar].w}×{ASPECT_DIMENSIONS[ar].h})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setMobileSheet("format")}
            className="ed-icon-btn ed-mobile-only font-mono text-[11.5px]"
            title="Formato de vídeo"
          >
            {project.aspectRatio}
          </button>

          {/* Botones desplegables para ocultar/mostrar paneles y despejar la pantalla */}
          <button
            type="button"
            onClick={() => setLeftPanelOpen((v) => !v)}
            title={leftPanelOpen ? "Ocultar panel izquierdo" : "Mostrar panel izquierdo"}
            aria-label="Alternar panel izquierdo"
            className={`ed-icon-btn ed-desktop-only !px-2 ${leftPanelOpen ? "active" : ""}`}
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setRightPanelOpen((v) => !v)}
            title={rightPanelOpen ? "Ocultar inspector derecho" : "Mostrar inspector derecho"}
            aria-label="Alternar inspector derecho"
            className={`ed-icon-btn ed-desktop-only !px-2 ${rightPanelOpen ? "active" : ""}`}
          >
            <PanelRight className="h-4 w-4" />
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

      {/* ÁREA PRINCIPAL (Escritorio: paneles plegables; Móvil: Preview arriba) */}
      <div
        className={`ed-main ${!leftPanelOpen ? "hide-left" : ""} ${
          !rightPanelOpen ? "hide-right" : ""
        }`}
      >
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
                onClick={() => {
                  if (railTab === item.id && leftPanelOpen) {
                    setLeftPanelOpen(false);
                  } else {
                    setRailTab(item.id);
                    setLeftPanelOpen(true);
                  }
                }}
                className={`ed-rail-btn ${railTab === item.id && leftPanelOpen ? "active" : ""}`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Panel lateral izquierdo (Escritorio, desplegable) */}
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
                <div
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-monchi-editor",
                      JSON.stringify({ kind: "text" })
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  title="Clic o arrastra a la línea de tiempo"
                >
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    className="w-full cursor-grab active:cursor-grabbing"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => handleAddText()}
                  >
                    Añadir texto (clic o arrastra)
                  </Button>
                </div>
              </div>
            )}
            {railTab === "effects" && (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setDatamoshStudioOpen(true)}
                  className="flex w-full items-center gap-2.5 rounded-[12px] border border-[#f5c518]/50 bg-[#f5c518]/10 p-2 text-left transition-colors hover:bg-[#f5c518]/20"
                >
                  <video
                    src="/datamosh-samples/cut.mp4"
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="h-10 w-14 shrink-0 rounded-[7px] border border-white/15 bg-black object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[12px] font-bold text-[#f5c518]">
                      <Sparkles className="h-3 w-3 shrink-0" />
                      <span className="truncate">Estudio de Datamosh</span>
                    </div>
                    <p className="mt-0.5 text-[10.5px] leading-tight text-[var(--label-2)]">
                      Abre el estudio con ejemplos reales, presets y vista previa en vivo.
                    </p>
                  </div>
                </button>
                <p className="text-[11px] text-[var(--label-2)]">
                  Pulsa o <strong className="text-[#f5c518]">arrastra</strong> cualquier efecto a la línea de tiempo para crear un nuevo canal donde lo sueltes.
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {EFFECTS.filter((ef) => ef.id !== "none").map((ef) => {
                    const isSelectedFx =
                      selectedClip?.track === "effect" && selectedClip.effect === ef.id;
                    return (
                      <button
                        key={ef.id}
                        type="button"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(
                            "application/x-monchi-editor",
                            JSON.stringify({ kind: "effect", effect: ef.id })
                          );
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => handleSelectEffect(ef.id, true)}
                        className={`flex cursor-grab items-center gap-2.5 rounded-[11px] border p-1.5 text-left transition-colors active:cursor-grabbing ${
                          isSelectedFx
                            ? "border-[#f5c518] bg-[#f5c518]/15 text-white"
                            : "border-[var(--border)] bg-[var(--group)] text-[var(--text)] hover:border-[var(--border-hi)]"
                        }`}
                      >
                        <EffectPreviewThumb effect={ef.id} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12px] font-semibold leading-tight">
                            {ef.label}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--label-3)]">
                            {getEffectDescription(ef.id)}
                          </div>
                        </div>
                        <Plus className="h-3.5 w-3.5 shrink-0 text-[#f5c518]" />
                      </button>
                    );
                  })}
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

        {/* CENTRO: Vista previa + Transformación interactiva + Transporte */}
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
              <div className="relative flex max-h-full max-w-full items-center justify-center">
                <canvas
                  ref={previewCanvasRef}
                  onClick={togglePlay}
                  title="Toca para reproducir o pausar"
                  className="ed-preview-canvas cursor-pointer"
                />
                {/* Marco interactivo para mover y redimensionar vídeo o texto directamente sobre el reproductor */}
                {!isPlaying &&
                  (selectedClip?.track === "video" || selectedClip?.track === "text") &&
                  playhead >= selectedClip.start &&
                  playhead <= selectedClip.start + selectedClip.duration && (
                    <div
                      onPointerDown={(e) => startPreviewTransformDrag(e, selectedClip, "move")}
                      title="Arrastra para mover · Esquina amarilla para cambiar tamaño"
                      className="absolute cursor-move rounded-[6px] border-2 border-[#f5c518]/85 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
                      style={
                        selectedClip.track === "text"
                          ? {
                              width: `${Math.min(92, Math.max(28, 42 * (selectedClip.scale ?? 1)))}%`,
                              height: `${Math.min(50, Math.max(12, 15 * (selectedClip.scale ?? 1)))}%`,
                              left: `${50 + (selectedClip.posX ?? 0) * 100}%`,
                              top: `${50 + (selectedClip.posY ?? 0.24) * 100}%`,
                              transform: "translate(-50%, -50%)",
                            }
                          : {
                              width: `${Math.min(100, Math.max(18, (selectedClip.scale ?? 1) * 100))}%`,
                              height: `${Math.min(100, Math.max(18, (selectedClip.scale ?? 1) * 100))}%`,
                              left: `${50 + (selectedClip.posX ?? 0) * 100}%`,
                              top: `${50 + (selectedClip.posY ?? 0) * 100}%`,
                              transform: "translate(-50%, -50%)",
                            }
                      }
                    >
                      <span className="pointer-events-none absolute -top-5 left-0 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-[#f5c518]">
                        {selectedClip.track === "text"
                          ? `Texto · ${Math.round((selectedClip.fontSizePx ?? 64) * (selectedClip.scale ?? 1))}px`
                          : `V${(selectedClip.trackIndex ?? 0) + 1} · ${Math.round((selectedClip.scale ?? 1) * 100)}%`}
                      </span>
                      <div
                        onPointerDown={(e) => startPreviewTransformDrag(e, selectedClip, "scale")}
                        title="Arrastra para redimensionar"
                        className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-black bg-[#f5c518]"
                      />
                    </div>
                  )}
              </div>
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

            <div className="flex items-center gap-1.5">
              <span className="hidden rounded-full border border-[var(--border)] bg-[var(--group)] px-2 py-0.5 font-mono text-[11px] text-[var(--label-2)] sm:inline-flex">
                {project.aspectRatio}
              </span>
              <label
                title="BPM general del proyecto (afecta a todos los efectos y la rejilla)"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--group)] px-2 py-0.5 font-mono text-[11px] text-[var(--label-2)] focus-within:border-[#f5c518]"
              >
                <input
                  type="number"
                  min={50}
                  max={240}
                  aria-label="BPM general del proyecto"
                  value={project.bpm}
                  onChange={(e) => updateProjectBpm(Number(e.target.value))}
                  className="w-10 bg-transparent text-right font-mono text-[11px] font-semibold text-white outline-none"
                />
                <span>BPM</span>
              </label>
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
              onClick={() => setDatamoshStudioOpen(true)}
              title="Abrir Datamosh Studio (paquetes reales I/P y vectores)"
              className="ed-icon-btn !min-h-[32px] !border-[#f5c518]/40 !px-2.5 text-[12px] !text-[#f5c518]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Datamosh</span>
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

            <button
              type="button"
              onClick={() => {
                setVideoTrackCount((n) => Math.min(4, n + 1));
                showToast("Nueva capa de vídeo añadida");
              }}
              title="Añadir nueva capa de vídeo (superposición)"
              className="ed-icon-btn !min-h-[32px] !px-2.5 text-[12px]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Capa</span>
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
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/x-monchi-editor")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            const raw = e.dataTransfer.getData("application/x-monchi-editor");
            if (!raw) return;
            e.preventDefault();
            const sc = timelineScrollRef.current;
            let dropSec = playheadRef.current;
            if (sc) {
              const rect = sc.getBoundingClientRect();
              const x = e.clientX - rect.left + sc.scrollLeft - headPx;
              dropSec = Math.max(0, x / pxPerSec);
            }
            try {
              const payload = JSON.parse(raw) as
                | { kind: "effect"; effect: EffectKind }
                | { kind: "media"; assetId: string }
                | { kind: "text" };
              const nextLane = getNextFreeLane(project.clips);
              if (payload.kind === "effect") {
                handleSelectEffect(payload.effect, true, dropSec, nextLane);
              } else if (payload.kind === "text") {
                handleAddText(dropSec, nextLane);
              } else if (payload.kind === "media") {
                const asset = project.media.find((m) => m.id === payload.assetId);
                if (asset) addMediaToTimeline(asset, dropSec, nextLane);
              }
            } catch {
              /* ignore invalid drop payload */
            }
          }}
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

            {/* Canales dinámicos libres: cada vídeo, foto, efecto, texto o audio vive en su propio canal */}
            {(() => {
              const laneMap = new Map<number, TimelineClip[]>();
              const resolveLane = (c: TimelineClip): number => {
                if (typeof c.lane === "number") return c.lane;
                if (c.track === "audio") return 0;
                if (c.track === "video") return 1 + (c.trackIndex ?? 0);
                if (c.track === "effect") return 10;
                return 20;
              };
              for (const clip of project.clips) {
                const l = resolveLane(clip);
                const arr = laneMap.get(l) ?? [];
                arr.push(clip);
                laneMap.set(l, arr);
              }
              const sortedLanes = Array.from(laneMap.keys()).sort((a, b) => b - a);
              return sortedLanes.map((laneKey, lanePosIdx) => {
                const clipsInLane = laneMap.get(laneKey) ?? [];
                const isCompact = clipsInLane.every(
                  (c) => c.track === "text" || c.track === "effect"
                );
                const channelNum = sortedLanes.length - lanePosIdx;
                return (
                  <div
                    key={`lane-${laneKey}`}
                    className={`ed-track-row ${isCompact ? "compact" : ""}`}
                  >
                    <div className="ed-track-head">C{channelNum}</div>
                    {clipsInLane.map((clip) => {
                      if (clip.track === "text") {
                        return (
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
                            <span className="truncate px-5 text-[11px] font-medium">
                              {clip.text || clip.label}
                            </span>
                            <div
                              className="ed-trim-handle right"
                              onPointerDown={(e) => startClipDrag(e, clip, "trim-r")}
                            />
                          </div>
                        );
                      }

                      if (clip.track === "effect") {
                        return (
                          <div
                            key={clip.id}
                            onPointerDown={(e) => startClipDrag(e, clip, "move")}
                            style={{
                              left: `${mobilePadLeft + headPx + clip.start * pxPerSec}px`,
                              width: `${Math.max(30, clip.duration * pxPerSec)}px`,
                            }}
                            className={`ed-clip track-effect ${
                              selectedClipId === clip.id ? "selected" : ""
                            } ${tool === "blade" ? "blade-cursor" : ""}`}
                          >
                            <div
                              className="ed-trim-handle left"
                              onPointerDown={(e) => startClipDrag(e, clip, "trim-l")}
                            />
                            {(clip.effectKeyframes ?? []).map((kf, idx) => (
                              <span
                                key={idx}
                                className="ed-kf-diamond"
                                style={{
                                  left: `${Math.max(6, Math.min(94, (kf.time / Math.max(0.05, clip.duration)) * 100))}%`,
                                }}
                              />
                            ))}
                            <div className="relative z-[2] flex min-w-0 items-center gap-1 px-4">
                              <Sparkles className="h-3 w-3 shrink-0" />
                              <span className="truncate text-[11px] font-bold">{clip.label}</span>
                            </div>
                            <div
                              className="ed-trim-handle right"
                              onPointerDown={(e) => startClipDrag(e, clip, "trim-r")}
                            />
                          </div>
                        );
                      }

                      if (clip.track === "audio") {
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
                      }

                      // Video / Photo clip
                      const asset = project.media.find((m) => m.id === clip.mediaId);
                      const strip =
                        asset?.filmstrip && asset.filmstrip.length > 0
                          ? asset.filmstrip
                          : asset?.thumbDataUrl
                            ? [asset.thumbDataUrl]
                            : [];
                      return (
                        <div
                          key={clip.id}
                          onPointerDown={(e) => startClipDrag(e, clip, "move")}
                          style={{
                            left: `${mobilePadLeft + headPx + clip.start * pxPerSec}px`,
                            width: `${Math.max(30, clip.duration * pxPerSec)}px`,
                          }}
                          className={`ed-clip ${selectedClipId === clip.id ? "selected" : ""} ${
                            tool === "blade" ? "blade-cursor" : ""
                          }`}
                        >
                          {strip.length > 0 && (
                            <div className="ed-filmstrip">
                              {strip.map((src, sIdx) => (
                                <img key={sIdx} src={src} alt="" draggable={false} />
                              ))}
                            </div>
                          )}
                          <div
                            className="ed-trim-handle left"
                            onPointerDown={(e) => startClipDrag(e, clip, "trim-l")}
                          />
                          <div className="relative z-[2] ml-3 flex min-w-0 items-center gap-1.5 rounded bg-black/55 px-2 py-0.5">
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                commitProject((prev) => ({
                                  ...prev,
                                  clips: prev.clips.map((c) =>
                                    c.id === clip.id ? { ...c, muted: !c.muted } : c
                                  ),
                                }));
                              }}
                              title={clip.muted ? "Activar audio del vídeo" : "Silenciar vídeo"}
                              className={`shrink-0 rounded p-0.5 transition-colors ${
                                clip.muted
                                  ? "bg-[#ff453a]/80 text-white"
                                  : "text-white/80 hover:text-white"
                              }`}
                            >
                              {clip.muted ? (
                                <VolumeX className="h-3 w-3" />
                              ) : (
                                <Volume2 className="h-3 w-3" />
                              )}
                            </button>
                            <span className="truncate text-[11px] font-semibold text-white">
                              {clip.label}
                            </span>
                            {clip.reversed && (
                              <span className="shrink-0 rounded bg-[#f5c518] px-1 font-mono text-[8.5px] font-bold text-black">
                                REV
                              </span>
                            )}
                            {clip.speed !== 1 && (
                              <span className="shrink-0 rounded bg-black/80 px-1 font-mono text-[8.5px] text-white">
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
                );
              });
            })()}

            {/* Zona de arrastre para crear un nuevo canal libre */}
            <div className="ed-track-row compact border-dashed opacity-70">
              <div className="ed-track-head text-[#f5c518]">+</div>
              <div
                className="pointer-events-none flex h-full items-center text-[11px] text-[var(--label-3)]"
                style={{ paddingLeft: `${headPx + 14}px` }}
              >
                Arrastra aquí vídeos, fotos, efectos, texto o audio para crear un nuevo canal
              </div>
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

            {/* Cursor arrastrable 60fps (escritorio y móvil) */}
            <div
              ref={playheadElRef}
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
            <button type="button" onClick={() => handleAddText()} className="ed-mbar-btn">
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
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSheet(null);
                      setDatamoshStudioOpen(true);
                    }}
                    className="flex w-full items-center gap-3 rounded-[14px] border border-[#f5c518]/50 bg-[#f5c518]/10 p-2.5 text-left"
                  >
                    <video
                      src="/datamosh-samples/cut.mp4"
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="h-11 w-16 shrink-0 rounded-[8px] border border-white/15 bg-black object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 text-[13px] font-bold text-[#f5c518]">
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        <span>Estudio de Datamosh</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--label-2)]">
                        Genera clips con datamosh real, presets y vista previa.
                      </p>
                    </div>
                  </button>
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
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: "720p", label: "720p", desc: "Rápido móvil" },
                { id: "1080p", label: "1080p", desc: "Recomendado" },
                { id: "4k", label: "4K", desc: "Máxima nitidez" },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setExportRes(r.id)}
                className={`flex flex-col items-start rounded-[12px] border p-3 text-left ${
                  exportRes === r.id
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)]"
                }`}
              >
                <span className="font-mono text-[14px] font-bold">{r.label}</span>
                <span className="text-[11px] opacity-75">{r.desc}</span>
              </button>
            ))}
          </div>

          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 font-mono text-[12px] text-[var(--label-2)]">
            Formato: {project.aspectRatio} · {project.bpm} BPM · Duración: {formatTimecode(totalDuration)} · 30 FPS · H.264 + AAC
          </div>

          {/* ¿Son visuales? Generar el mismo visual para varios beats adaptando su BPM */}
          <div className="space-y-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5">
            <label className="flex cursor-pointer items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-white">
                  <Sparkles className="h-3.5 w-3.5 text-[#f5c518]" />
                  ¿Son visuales? Generar el mismo visual para otros beats
                </div>
                <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--label-2)]">
                  Usa este mismo vídeo y efectos para otros beats, cambiando el audio y adaptando el BPM de todos los efectos a cada beat.
                </p>
              </div>
              <input
                type="checkbox"
                checked={exportVisualsMode}
                onChange={(e) => setExportVisualsMode(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#f5c518]"
              />
            </label>

            {exportVisualsMode && (
              <div className="space-y-3 border-t border-[var(--border)] pt-3">
                <input
                  ref={visualBeatInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleAddVisualBeatFiles(e.target.files);
                    e.currentTarget.value = "";
                  }}
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                    Añadir otros beats
                  </span>
                  <button
                    type="button"
                    onClick={() => visualBeatInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--fill)] px-3 py-1 text-[11.5px] font-medium text-white hover:bg-[#2e2e2e]"
                  >
                    <Upload className="h-3 w-3" />
                    Añadir MP3 / WAV
                  </button>
                </div>

                {/* Selector rápido desde Mis Beats */}
                <div className="space-y-1.5 rounded-[10px] border border-[var(--border)] bg-[#161616] p-2">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--label-2)]">
                      <Music className="h-3 w-3" />
                      {activeBeatProject ? activeBeatProject.title : "Mis beats en MonchiHub"}
                    </span>
                    {activeBeatProject && (
                      <button
                        type="button"
                        onClick={() => setActiveBeatProject(null)}
                        className="text-[11px] text-[var(--label-2)] hover:text-white"
                      >
                        ← Carpetas
                      </button>
                    )}
                  </div>

                  {beatsLoading ? (
                    <p className="py-2 text-center text-[11.5px] text-[var(--label-2)]">
                      Cargando beats…
                    </p>
                  ) : beatsError ? (
                    <p className="py-1.5 text-[11.5px] text-[#ff453a]">{beatsError}</p>
                  ) : !activeBeatProject ? (
                    <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                      {beatProjects.length === 0 ? (
                        <p className="py-1.5 text-[11.5px] text-[var(--label-3)]">
                          No hay carpetas de beats o usa «Añadir MP3 / WAV».
                        </p>
                      ) : (
                        beatProjects.map((bp) => (
                          <button
                            key={bp.id}
                            type="button"
                            onClick={() => void handleOpenBeatProject(bp)}
                            className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-[var(--text)] hover:bg-[var(--fill)]"
                          >
                            <span className="truncate">{bp.title}</span>
                            <span className="font-mono text-[10.5px] text-[var(--label-3)]">
                              Abrir →
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  ) : (
                    <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                      {(activeBeatProject.tracks || []).map((tr) => {
                        const selected = extraVisualBeats.some((b) => b.id === `beat_${tr.id}`);
                        return (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => handleToggleVisualBeatTrack(tr)}
                            className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] ${
                              selected
                                ? "bg-[#f5c518]/15 text-white ring-1 ring-[#f5c518]/50"
                                : "text-[var(--text)] hover:bg-[var(--fill)]"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {selected ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-[#f5c518]" />
                              ) : (
                                <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--label-3)]" />
                              )}
                              <span className="truncate">{tr.title}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10.5px] text-[var(--label-2)]">
                              {tr.bpm ? `${Math.round(tr.bpm)} BPM` : "Sin BPM"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Cola de beats extra seleccionados con BPM editable */}
                {extraVisualBeats.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-semibold text-[var(--label-2)]">
                      Beats en cola ({extraVisualBeats.length}) · BPM editable por beat
                    </span>
                    <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                      {extraVisualBeats.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between gap-2 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5"
                        >
                          <span className="min-w-0 flex-1 truncate text-[12px] text-white">
                            {b.title}
                          </span>
                          <label className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-[var(--label-2)]">
                            <input
                              type="number"
                              min={50}
                              max={240}
                              value={b.bpm}
                              onChange={(e) => {
                                const val = Math.max(50, Math.min(240, Number(e.target.value) || 140));
                                setExtraVisualBeats((prev) =>
                                  prev.map((it) => (it.id === b.id ? { ...it, bpm: val } : it))
                                );
                              }}
                              className="w-14 rounded-[6px] border border-[var(--border)] bg-[#161616] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                            />
                            <span>BPM</span>
                          </label>
                          <button
                            type="button"
                            aria-label={`Quitar ${b.title}`}
                            onClick={() =>
                              setExtraVisualBeats((prev) => prev.filter((it) => it.id !== b.id))
                            }
                            className="rounded-full p-1 text-[var(--label-2)] hover:bg-white/10 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-[var(--label-3)]">
                      Se exportará primero el actual ({project.bpm} BPM) y luego 1 MP4 por cada beat de la cola.
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {exportError && <AlertBanner tone="error">{exportError}</AlertBanner>}

          {exportBatchDone.length > 0 && (
            <div className="space-y-2 rounded-[14px] border border-[var(--ok)]/40 bg-[rgba(143,214,164,0.10)] p-3.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ok)]">
                <Film className="h-4 w-4" />
                {exportBatchDone.length === 1
                  ? `MP4 listo (${exportBatchDone[0].sizeMb} MB)`
                  : `${exportBatchDone.length} visuales MP4 listos`}
              </div>
              {exportBatchDone.length === 1 ? (
                <>
                  <p className="font-mono text-[11px] text-[var(--label-2)]">
                    {exportBatchDone[0].audioSummary} · Motor: {exportBatchDone[0].engine}
                  </p>
                  <a
                    href={exportBatchDone[0].url}
                    download={exportBatchDone[0].filename}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-full bg-white px-4 text-[12.5px] font-bold text-black"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Descargar de nuevo
                  </a>
                </>
              ) : (
                <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
                  {exportBatchDone.map((item) => (
                    <div
                      key={item.url}
                      className="flex items-center justify-between gap-2 rounded-[9px] bg-black/30 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium text-white">
                          {item.title}
                        </div>
                        <div className="font-mono text-[10.5px] text-[var(--label-2)]">
                          {item.bpm} BPM · {item.sizeMb} MB
                        </div>
                      </div>
                      <a
                        href={item.url}
                        download={item.filename}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11.5px] font-bold text-black"
                      >
                        <Download className="h-3 w-3" />
                        Descargar
                      </a>
                    </div>
                  ))}
                </div>
              )}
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
              {exportVisualsMode && extraVisualBeats.length > 0
                ? `Exportar ${1 + extraVisualBeats.length} visuales`
                : "Exportar MP4"}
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
      <DatamoshStudioModal
        open={datamoshStudioOpen}
        onClose={() => setDatamoshStudioOpen(false)}
        project={project}
        playhead={playhead}
        mediaBlobs={blobsRef.current}
        onInsertBakedClip={handleInsertBakedDatamoshClip}
      />
    </div>
  );
}

export default EditorWorkspacePage;
