import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FolderPlus,
  Gauge,
  Grid3x3,
  Layers,
  Music,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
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
import { fetchBeatProjectDetail, fetchBeatProjects, getToken } from "../../lib/api";
import type { BeatProject, BeatProjectDetail, BeatTrack } from "../../lib/types";
import { AlertBanner, Button, CatMascot, Modal } from "../../core/ui";
import {
  clearCanvasRendererCaches,
  clearClipFrameCache,
  renderEditorFrame,
  type LoadedVisualSources,
} from "./canvasRenderer";
import {
  datamoshPacketsNativeDesktop,
  deleteTempFile,
  downloadYoutubeMp4Desktop,
  isMonchiEditorDesktop,
  pickExportFolderDesktop,
  reverseVideoNativeDesktop,
  saveMp4NativeDesktop,
  saveMp4ToFolderDesktop,
  stageBlobToTempFile,
} from "./desktopBridge";
import { EffectPreviewThumb, getEffectDescription } from "./EffectPreviewCard";
import { ensureGoogleFontLoaded } from "./FontPicker";
import {
  CAPCUT_SHORTCUTS,
  DESKTOP_HEAD_PX,
  EFFECTS,
  MAX_HISTORY,
  MOBILE_HEAD_PX,
  TRANSITIONS,
  guessBpmFromFilename,
  type BusyTask,
  type ExportBatchResultItem,
  type ExtraVisualBeatItem,
  type MediaSourceTab,
  type MobileSheet,
  type RailTab,
} from "./editorConstants";
import { EditorExportModal } from "./EditorExportModal";
import { EditorInspector } from "./EditorInspector";
import { EditorMediaPanel } from "./EditorMediaPanel";
import { EditorTimeline } from "./EditorTimeline";
import {
  decodeAnimatedGifStrip,
  disposeAiModels,
  precomputeDepthMaps,
  precomputePersonMasks,
  releaseHeavyEffectCaches,
} from "./heavyEffectsEngine";
import { releaseShaderCaches } from "./shaderEffectsEngine";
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
  applyClipAttributes,
  createClipFromMedia,
  createEffectClip,
  createEmptyProject,
  createTextClip,
  deleteClipsWithOptionalRipple,
  duplicateClip,
  evalEffectKeyframes,
  evalSpeedCurveProgress,
  evalTransformKeyframes,
  extractClipAttributes,
  formatTimecode,
  getAudioClipSourceOffset,
  getBarDuration,
  getClipLane,
  getClipSourceRange,
  getCutPoints,
  getNextFreeLane,
  getProjectDuration,
  getReversedStripKey,
  isNativeReversedClip,
  makeId,
  rippleTrimLeft,
  rippleTrimRight,
  snapTime,
  splitClipAt,
  type AspectRatio,
  type ClipAttributeSnapshot,
  type EditorProject,
  type EffectKind,
  type KeyframeEasing,
  type MediaAsset,
  type TimelineClip,
} from "./model";
import {
  getEditorProject,
  loadAllProjectBlobs,
  pruneUnusedProjectBlobs,
  saveEditorProject,
  saveMediaBlob,
} from "./storage";
import "./editor.css";

const DatamoshLiveModal = lazy(() =>
  import("./DatamoshLiveModal").then((m) => ({ default: m.DatamoshLiveModal }))
);
const DatamoshStudioModal = lazy(() =>
  import("./DatamoshStudioModal").then((m) => ({ default: m.DatamoshStudioModal }))
);

type ProjectHistorySnapshot = Omit<EditorProject, "media">;

function toHistorySnapshot(p: EditorProject): ProjectHistorySnapshot {
  const { media: _media, ...rest } = p;
  return rest;
}

export interface EditorWorkspacePageProps {
  userInstagramHandle?: string;
}

export function EditorWorkspacePage({ userInstagramHandle }: EditorWorkspacePageProps = {}) {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<EditorProject | null>(null);
  const [loadingProject, setLoadingProject] = useState(true);
  const [missingFiles, setMissingFiles] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [toast, setToast] = useState<string | null>(null);
  const [ytImportUrl, setYtImportUrl] = useState("");
  const [ytImporting, setYtImporting] = useState(false);

  // Undo / Redo stacks (ligeros: sin clonar el array media con filmstrips/waveforms)
  const [undoStack, setUndoStack] = useState<ProjectHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<ProjectHistorySnapshot[]>([]);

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
  const [rippleMagnet, setRippleMagnet] = useState(true);
  const [linkage, setLinkage] = useState(true);
  const [hoverScrub, setHoverScrub] = useState(false);
  const [pxPerSec, setPxPerSec] = useState(56);
  const [timelineHeight, setTimelineHeight] = useState(288);
  const [previewZoom, setPreviewZoom] = useState<"fit" | 0.5 | 1 | 1.5 | 2>("fit");
  const [showSafeGrid, setShowSafeGrid] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set());
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [dropTargetLane, setDropTargetLane] = useState<number | "new-top" | "new-bottom" | null>(null);
  const [dragHud, setDragHud] = useState<{ text: string; x: number; y: number } | null>(null);
  const [previewSnap, setPreviewSnap] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clipId: string;
  } | null>(null);

  // Playback state
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [shuttleRate, setShuttleRate] = useState(1);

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
  const [exportRangeOnly, setExportRangeOnly] = useState(false);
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
  const stageRef = useRef<HTMLElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadElRef = useRef<HTMLDivElement | null>(null);
  const timecodeElRef = useRef<HTMLSpanElement | null>(null);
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
  const selectedClipIdRef = useRef<string | null>(null);
  selectedClipIdRef.current = selectedClipId;
  const selectedClipIdsRef = useRef<Set<string>>(selectedClipIds);
  selectedClipIdsRef.current = selectedClipIds;
  const shuttleRateRef = useRef(1);
  const prevMediaCountRef = useRef<number>(-1);
  const clipboardClipsRef = useRef<TimelineClip[]>([]);
  const clipboardAttrsRef = useRef<ClipAttributeSnapshot | null>(null);
  const hoverScrubRafRef = useRef<number | null>(null);

  const blobsRef = useRef<Map<string, Blob>>(new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const audioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const reversedAudioBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const reversedStripBuildingRef = useRef<Set<string>>(new Set());
  const stagedMediaPathsRef = useRef<Map<string, string>>(new Map());
  const sourcesRef = useRef<LoadedVisualSources>({
    images: new Map(),
    videos: new Map(),
    clipVideos: new Map(),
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
        prevMediaCountRef.current = loaded.media.length;
        setProject(loaded);

        const { blobs, missingNames } = await loadAllProjectBlobs(loaded);
        if (cancelled) return;
        const failedNames = [...missingNames];
        for (const asset of loaded.media) {
          const b = blobs.get(asset.id);
          if (b) {
            try {
              await hydrateMediaBlob(asset, b);
            } catch {
              failedNames.push(asset.name);
            }
          }
        }
        if (!cancelled) setMissingFiles(failedNames);
      } finally {
        if (!cancelled) setLoadingProject(false);
      }
    }
    void init();

    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (hoverScrubRafRef.current) cancelAnimationFrame(hoverScrubRafRef.current);
      const disposeVid = (vid: HTMLVideoElement) => {
        try {
          vid.pause();
          vid.removeAttribute("src");
          vid.load();
          if (vid.parentNode) vid.parentNode.removeChild(vid);
        } catch {
          /* ignore */
        }
      };
      for (const vid of sourcesRef.current.videos.values()) disposeVid(vid);
      sourcesRef.current.videos.clear();
      if (sourcesRef.current.clipVideos) {
        for (const vid of sourcesRef.current.clipVideos.values()) disposeVid(vid);
        sourcesRef.current.clipVideos.clear();
      }
      sourcesRef.current.images.clear();
      sourcesRef.current.reversedFrames.clear();
      sourcesRef.current.trackingData?.clear();
      sourcesRef.current.personMasks?.clear();
      sourcesRef.current.depthMaps?.clear();
      sourcesRef.current.gifStrips?.clear();
      blobsRef.current.clear();
      audioBuffersRef.current.clear();
      reversedAudioBuffersRef.current.clear();
      for (const p of stagedMediaPathsRef.current.values()) void deleteTempFile(p);
      stagedMediaPathsRef.current.clear();
      for (const u of objectUrlsRef.current.values()) URL.revokeObjectURL(u);
      objectUrlsRef.current.clear();
      clearCanvasRendererCaches();
      releaseHeavyEffectCaches();
      releaseShaderCaches();
      disposeAiModels();
      clearTrackingCaches();
      if (liveAudioCtxRef.current) {
        void liveAudioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [projectId, hydrateMediaBlob]);

  // Auto-save debounced to IndexedDB (reporta errores reales y solo poda blobs si cambia media)
  useEffect(() => {
    if (!project || loadingProject) return;
    setSaveState("saving");
    const shouldPrune = prevMediaCountRef.current !== project.media.length;
    const timer = window.setTimeout(() => {
      void saveEditorProject(project)
        .then(() => {
          if (shouldPrune) {
            prevMediaCountRef.current = project.media.length;
            return pruneUnusedProjectBlobs(project);
          }
          return undefined;
        })
        .then(() => setSaveState("saved"))
        .catch((err) => {
          setSaveState("error");
          const isQuota =
            err instanceof DOMException &&
            (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED");
          showToast(
            isQuota
              ? "Sin espacio en el navegador para guardar cambios"
              : "No se pudo guardar el proyecto en local"
          );
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [project, loadingProject, showToast]);

  // Mutate project with lightweight Undo history (sin duplicar project.media)
  const commitProject = useCallback(
    (updater: (prev: EditorProject) => EditorProject, recordHistory = true) => {
      setProject((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        if (next === prev) return prev;
        if (recordHistory) {
          setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), toHistorySnapshot(prev)]);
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
        if (!curr) return curr;
        setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), toHistorySnapshot(curr)]);
        return { ...last, media: curr.media };
      });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setProject((curr) => {
        if (!curr) return curr;
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), toHistorySnapshot(curr)]);
        return { ...next, media: curr.media };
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

  // Obtener o clonar <video> independiente si 2+ clips activos comparten el mismo mediaId (Bug 3.8)
  const getOrCreateVideoForClip = useCallback(
    (clip: TimelineClip, usedMediaIds: Set<string>): HTMLVideoElement | null => {
      if (!clip.mediaId) return null;
      const baseVid = sourcesRef.current.videos.get(clip.mediaId);
      if (!baseVid) return null;
      if (!usedMediaIds.has(clip.mediaId)) {
        usedMediaIds.add(clip.mediaId);
        return baseVid;
      }
      if (!sourcesRef.current.clipVideos) {
        sourcesRef.current.clipVideos = new Map();
      }
      let clone = sourcesRef.current.clipVideos.get(clip.id);
      if (!clone) {
        const url = objectUrlsRef.current.get(clip.mediaId);
        if (!url) return baseVid;
        clone = document.createElement("video");
        clone.src = url;
        clone.muted = true;
        clone.playsInline = true;
        clone.preload = "auto";
        clone.setAttribute("playsinline", "");
        clone.setAttribute("webkit-playsinline", "");
        if (videoPoolRef.current) videoPoolRef.current.appendChild(clone);
        sourcesRef.current.clipVideos.set(clip.id, clone);
      }
      return clone;
    },
    []
  );

  // Sync ALL active <video> elements (multi-track V1, V2, V3... + person-mask videos)
  const syncActiveVideo = useCallback(
    (t: number, playing: boolean) => {
      const proj = projectRef.current;
      if (!proj) return;
      const hiddenLanes = new Set(proj.hiddenLanes ?? []);
      const mutedLanes = new Set(proj.mutedLanes ?? []);

      const activeVidClips = proj.clips.filter(
        (c) =>
          c.track === "video" &&
          (!c.reversed || isNativeReversedClip(c)) &&
          !c.disabled &&
          !hiddenLanes.has(getClipLane(c)) &&
          t >= c.start &&
          t < c.start + c.duration
      );
      const activeMaskClips = proj.clips.filter(
        (c) =>
          c.track === "effect" &&
          c.effect === "person-mask" &&
          !c.disabled &&
          !hiddenLanes.has(getClipLane(c)) &&
          c.personMaskMediaId &&
          t >= c.start &&
          t < c.start + c.duration
      );

      const usedMediaIds = new Set<string>();
      const activeClipVidIds = new Set<string>();
      const activeVidElements = new Set<HTMLVideoElement>();

      const shuttle = Math.abs(shuttleRateRef.current) || 1;
      const isReverseShuttle = shuttleRateRef.current < 0;

      for (const activeVidClip of activeVidClips) {
        if (!activeVidClip.mediaId) continue;
        const vid = getOrCreateVideoForClip(activeVidClip, usedMediaIds);
        if (!vid) continue;
        activeVidElements.add(vid);
        if (sourcesRef.current.clipVideos?.get(activeVidClip.id) === vid) {
          activeClipVidIds.add(activeVidClip.id);
        }

        const rel = Math.max(0, t - activeVidClip.start);
        const rawSrcTime = activeVidClip.isFreezeFrame
          ? activeVidClip.trimStart
          : activeVidClip.speedCurve && activeVidClip.speedCurve !== "none"
            ? activeVidClip.trimStart +
              evalSpeedCurveProgress(
                activeVidClip.speedCurve,
                rel / Math.max(0.01, activeVidClip.duration)
              ) *
                Math.min(
                  activeVidClip.sourceDuration - activeVidClip.trimStart,
                  activeVidClip.duration * (activeVidClip.speed || 1)
                )
            : activeVidClip.trimStart + rel * (activeVidClip.speed || 1);

        const srcTime = Math.max(0, Math.min(Math.max(0, (vid.duration || 0) - 0.02), rawSrcTime));

        if (playing && !activeVidClip.isFreezeFrame && !isReverseShuttle) {
          const hasCurve = activeVidClip.speedCurve && activeVidClip.speedCurve !== "none";
          const targetRate = Math.min(16, Math.max(0.0625, (activeVidClip.speed || 1) * shuttle));
          if (Math.abs(vid.playbackRate - targetRate) > 0.01) {
            try {
              vid.playbackRate = targetRate;
            } catch {
              vid.playbackRate = Math.min(4, Math.max(0.25, targetRate));
            }
          }
          const hasWebAudio = audioBuffersRef.current.has(activeVidClip.mediaId);
          vid.muted =
            hasWebAudio ||
            Boolean(activeVidClip.muted) ||
            mutedLanes.has(getClipLane(activeVidClip)) ||
            activeVidClip.volume <= 0.01 ||
            shuttle !== 1;
          vid.volume = Math.max(0, Math.min(1, activeVidClip.volume));

          const driftThresh = hasCurve ? 0.12 : 0.35;
          if (Math.abs(vid.currentTime - srcTime) > driftThresh && !vid.seeking) {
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
          if (Math.abs(vid.currentTime - srcTime) > 0.04 && !vid.seeking) {
            try {
              vid.currentTime = srcTime;
            } catch {
              // ignore
            }
          }
        }
      }

      // Sincronizar también vídeos usados como relleno en Máscara Persona (Bug 3.6)
      for (const maskClip of activeMaskClips) {
        const mid = maskClip.personMaskMediaId;
        if (!mid) continue;
        const vid = sourcesRef.current.videos.get(mid);
        if (!vid) continue;
        activeVidElements.add(vid);
        const dur = vid.duration || 1;
        const maskTime = ((t - maskClip.start) % dur + dur) % dur;
        vid.muted = true;
        if (playing && !isReverseShuttle) {
          if (Math.abs(vid.currentTime - maskTime) > 0.35 && !vid.seeking) {
            try {
              vid.currentTime = maskTime;
            } catch {
              // ignore
            }
          }
          if (vid.paused) void vid.play().catch(() => undefined);
        } else {
          if (!vid.paused) vid.pause();
          if (Math.abs(vid.currentTime - maskTime) > 0.05 && !vid.seeking) {
            try {
              vid.currentTime = maskTime;
            } catch {
              // ignore
            }
          }
        }
      }

      // Pausar todos los <video> inactivos
      for (const vid of sourcesRef.current.videos.values()) {
        if (!activeVidElements.has(vid)) {
          if (!vid.paused) vid.pause();
          vid.muted = true;
        }
      }
      if (sourcesRef.current.clipVideos) {
        for (const [cid, vid] of sourcesRef.current.clipVideos.entries()) {
          if (!activeClipVidIds.has(cid)) {
            if (!vid.paused) vid.pause();
            vid.muted = true;
          }
        }
      }
    },
    [getOrCreateVideoForClip]
  );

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
    shuttleRateRef.current = 1;
    setShuttleRate(1);
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const finalT = playheadRef.current;
    if (timecodeElRef.current) {
      timecodeElRef.current.textContent = formatTimecode(finalT);
    }
    setPlayhead(finalT);
    for (const vid of sourcesRef.current.videos.values()) {
      try {
        if (!vid.paused) vid.pause();
        vid.muted = true;
      } catch {
        // ignore
      }
    }
    if (sourcesRef.current.clipVideos) {
      for (const vid of sourcesRef.current.clipVideos.values()) {
        try {
          if (!vid.paused) vid.pause();
          vid.muted = true;
        } catch {
          // ignore
        }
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

  // Start real playback (canvas + active <video> + synced Web Audio clips + 60fps DOM playhead + J/K/L shuttle)
  const startPlayback = useCallback(
    (rate = 1) => {
      const proj = projectRef.current;
      if (!proj) return;
      const dur = getProjectDuration(proj.clips);
      if (dur <= 0.05) {
        showToast("Añade un clip para reproducir");
        return;
      }

      stopPlayback();
      const clampedRate = rate === 0 ? 1 : Math.max(-4, Math.min(4, rate));
      shuttleRateRef.current = clampedRate;
      setShuttleRate(clampedRate);

      const startAt =
        clampedRate > 0 && playheadRef.current >= dur - 0.05
          ? 0
          : clampedRate < 0 && playheadRef.current <= 0.05
            ? dur
            : playheadRef.current;
      setPlayhead(startAt);
      playheadRef.current = startAt;

      isPlayingRef.current = true;
      setIsPlaying(true);
      syncActiveVideo(startAt, true);

      const hiddenLanes = new Set(proj.hiddenLanes ?? []);
      const mutedLanes = new Set(proj.mutedLanes ?? []);

      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx && clampedRate > 0) {
        if (!liveAudioCtxRef.current || liveAudioCtxRef.current.state === "closed") {
          liveAudioCtxRef.current = new Ctx();
        }
        const ctx = liveAudioCtxRef.current;
        if (ctx.state === "suspended") void ctx.resume();
        const baseWhen = ctx.currentTime + 0.03;

        for (const clip of proj.clips) {
          const lane = getClipLane(clip);
          if (
            clip.track === "text" ||
            clip.track === "effect" ||
            !clip.mediaId ||
            clip.muted ||
            clip.disabled ||
            clip.isFreezeFrame ||
            mutedLanes.has(lane) ||
            hiddenLanes.has(lane) ||
            clip.volume <= 0.001
          )
            continue;
          const clipEnd = clip.start + clip.duration;
          if (clipEnd <= startAt) continue;

          let buf = audioBuffersRef.current.get(clip.mediaId);
          if (!buf) continue;
          if (clip.reversed && !isNativeReversedClip(clip)) {
            let rev = reversedAudioBuffersRef.current.get(clip.mediaId);
            if (!rev) {
              rev = reverseAudioBuffer(buf);
              reversedAudioBuffersRef.current.set(clip.mediaId, rev);
            }
            buf = rev;
          }

          const src = ctx.createBufferSource();
          src.buffer = buf;
          const playbackRate = Math.min(16, Math.max(0.0625, (clip.speed || 1) * clampedRate));
          src.playbackRate.value = playbackRate;
          const gain = ctx.createGain();
          const targetVol = Math.max(0.0001, Math.min(1.5, clip.volume));
          src.connect(gain);
          gain.connect(ctx.destination);

          const delayFromNow = Math.max(0, (clip.start - startAt) / clampedRate);
          const alreadyIntoClip = Math.max(0, startAt - clip.start);
          const offsetInSource = getAudioClipSourceOffset(clip, buf.duration, alreadyIntoClip);
          const remainTimeline = clip.duration - alreadyIntoClip;
          const playDurSource = Math.max(0.02, remainTimeline * (clip.speed || 1));
          const realPlayDur = Math.max(0.02, remainTimeline / clampedRate);

          const whenStart = baseWhen + delayFromNow;
          const fadeIn = Math.min(clip.fadeIn || 0, clip.duration * 0.45);
          const fadeOut = Math.min(clip.fadeOut || 0, clip.duration * 0.45);

          if (fadeIn > 0.01 && alreadyIntoClip < fadeIn) {
            const startRatio = alreadyIntoClip / fadeIn;
            gain.gain.setValueAtTime(Math.max(0.0001, targetVol * startRatio), whenStart);
            gain.gain.linearRampToValueAtTime(
              targetVol,
              whenStart + (fadeIn - alreadyIntoClip) / clampedRate
            );
          } else {
            gain.gain.setValueAtTime(targetVol, whenStart);
          }
          if (fadeOut > 0.01) {
            const fadeOutStartRel = Math.max(alreadyIntoClip, clip.duration - fadeOut);
            const fadeOutAt = whenStart + Math.max(0, (fadeOutStartRel - alreadyIntoClip) / clampedRate);
            gain.gain.setValueAtTime(targetVol, fadeOutAt);
            gain.gain.linearRampToValueAtTime(0.0001, whenStart + realPlayDur);
          }

          try {
            src.start(whenStart, offsetInSource, Math.min(buf.duration - offsetInSource, playDurSource));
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
        const elapsed = ((now - playStartWallRef.current) / 1000) * shuttleRateRef.current;
        const t = playStartSecRef.current + elapsed;
        const headOffset = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;

        if ((shuttleRateRef.current > 0 && t >= dur) || (shuttleRateRef.current < 0 && t <= 0)) {
          const endT = shuttleRateRef.current > 0 ? dur : 0;
          playheadRef.current = endT;
          if (playheadElRef.current) {
            playheadElRef.current.style.left = `${headOffset + endT * pxPerSec}px`;
          }
          if (timecodeElRef.current) {
            timecodeElRef.current.textContent = formatTimecode(endT);
          }
          stopPlayback();
          paintPreviewAt(endT);
          syncMobileScrollToTime(endT);
          return;
        }

        playheadRef.current = t;
        if (playheadElRef.current) {
          playheadElRef.current.style.left = `${headOffset + t * pxPerSec}px`;
        }
        if (timecodeElRef.current) {
          timecodeElRef.current.textContent = formatTimecode(t);
        }
        if (now - lastReactSync >= 66) {
          lastReactSync = now;
          const selId = selectedClipIdRef.current;
          if (selId) {
            const sel = projectRef.current?.clips.find((c) => c.id === selId);
            if (
              sel &&
              ((sel.effectKeyframes?.length ?? 0) > 0 || (sel.transformKeyframes?.length ?? 0) > 0)
            ) {
              setPlayhead(t);
            }
          }
        }
        paintPreviewAt(t);
        syncMobileScrollToTime(t);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [isMobileView, paintPreviewAt, pxPerSec, showToast, stopPlayback, syncActiveVideo, syncMobileScrollToTime]
  );

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) stopPlayback();
    else startPlayback(1);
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
  const loadBeatsList = useCallback(
    async (force = false, promptLogin = false) => {
      if (!force && (beatProjects.length > 0 || beatsLoading)) return;
      if (!getToken()) {
        setBeatsError("Inicia sesión para usar tus beats de Beats.");
        if (promptLogin) {
          window.dispatchEvent(new CustomEvent("studiohub:auth-required"));
        }
        return;
      }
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
    },
    [beatProjects.length, beatsLoading]
  );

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
              authorHandle: userInstagramHandle || "808monchi",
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
    const wantsBeats =
      mediaSourceTab === "beats" || railTab === "audio" || mobileSheet === "audio";
    if (wantsBeats || (exportModalOpen && exportVisualsMode)) {
      // Solo pedir login al abrir Beats/audio, nunca al exportar trabajo local.
      void loadBeatsList(false, wantsBeats);
    }
  }, [mediaSourceTab, railTab, mobileSheet, exportModalOpen, exportVisualsMode, loadBeatsList]);

  useEffect(() => {
    const onAuthSuccess = () => {
      if (mediaSourceTab === "beats" || railTab === "audio" || mobileSheet === "audio") {
        void loadBeatsList(true);
      }
    };
    window.addEventListener("studiohub:auth-success", onAuthSuccess);
    return () => window.removeEventListener("studiohub:auth-success", onAuthSuccess);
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
        authorHandle: userInstagramHandle || "808monchi",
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

  // Tiras invertidas por rango: reconstruir si trim/split/reapertura cambian el rango.
  const reversedClipsSig = (project?.clips ?? [])
    .filter((c) => c.reversed && c.mediaId && !isNativeReversedClip(c))
    .map((c) => getReversedStripKey(c))
    .join("|");
  useEffect(() => {
    if (!reversedClipsSig) return;
    const timer = window.setTimeout(() => {
      const proj = projectRef.current;
      if (!proj) return;
      for (const clip of proj.clips) {
        if (!clip.reversed || !clip.mediaId || isNativeReversedClip(clip)) continue;
        const key = getReversedStripKey(clip);
        if (sourcesRef.current.reversedFrames.has(key)) continue;
        if (reversedStripBuildingRef.current.has(key)) continue;
        const blob = blobsRef.current.get(clip.mediaId);
        const asset = proj.media.find((m) => m.id === clip.mediaId);
        if (!blob || asset?.kind !== "video") continue;
        const range = getClipSourceRange(clip);
        reversedStripBuildingRef.current.add(key);
        void buildReversedVideoStrip(blob, {
          rangeStart: range.start,
          rangeEnd: range.end,
          onProgress: () => undefined,
        })
          .then((strip) => {
            sourcesRef.current.reversedFrames.set(key, strip);
            const canvas = previewCanvasRef.current;
            const cur = projectRef.current;
            if (canvas && cur) {
              const ctx = canvas.getContext("2d");
              if (ctx) renderEditorFrame(ctx, cur, sourcesRef.current, playheadRef.current);
            }
          })
          .catch(() => undefined)
          .finally(() => reversedStripBuildingRef.current.delete(key));
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [reversedClipsSig]);

  // Toggle Reverse on a clip (reversible sin duplicar MP4 en escritorio; tira de frames en web)
  const handleToggleReverse = useCallback(
    async (clip: TimelineClip) => {
      if (clip.track === "text" || clip.track === "effect" || !clip.mediaId) return;
      const proj = projectRef.current;
      if (!proj) return;

      const clearClipCachesAndRepaint = (clipId: string) => {
        const oldVid = sourcesRef.current.clipVideos?.get(clipId);
        if (oldVid) {
          try {
            oldVid.pause();
            oldVid.remove();
          } catch {
            // ignore
          }
          sourcesRef.current.clipVideos?.delete(clipId);
        }
        clearClipFrameCache(clipId);
        requestAnimationFrame(() => {
          paintPreviewAt(playheadRef.current);
        });
      };

      const computeMirroredTrim = (c: TimelineClip) =>
        Math.max(
          0,
          Math.min(
            c.sourceDuration - MIN_CLIP_DUR,
            c.sourceDuration - (c.trimStart + c.duration * (c.speed || 1))
          )
        );

      // Si ya está invertido con MP4 nativo de escritorio (reversedMediaId), restaurar originalMediaId al instante
      if (clip.reversed && clip.originalMediaId && clip.mediaId === clip.reversedMediaId) {
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            c.id === clip.id
              ? {
                  ...c,
                  mediaId: c.originalMediaId!,
                  reversed: false,
                  trimStart:
                    c.originalTrimStart !== undefined ? c.originalTrimStart : computeMirroredTrim(c),
                  sourceDuration:
                    c.originalSourceDuration !== undefined
                      ? c.originalSourceDuration
                      : c.sourceDuration,
                }
              : c
          ),
        }));
        clearClipCachesAndRepaint(clip.id);
        showToast("Reversa desactivada");
        return;
      }

      const nextRev = !clip.reversed;
      if (!nextRev) {
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, reversed: false } : c)),
        }));
        clearClipCachesAndRepaint(clip.id);
        showToast("Reversa desactivada");
        return;
      }

      const rangeKey = getReversedStripKey(clip);
      const clipRange = getClipSourceRange(clip);

      // Si ya existe un MP4 invertido cacheado en escritorio para ESTE MISMO rango del clip, reutilizarlo al instante
      if (
        clip.reversedMediaId &&
        clip.reversedRangeKey === rangeKey &&
        blobsRef.current.has(clip.reversedMediaId)
      ) {
        const cachedAsset = proj.media.find((m) => m.id === clip.reversedMediaId);
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            c.id === clip.id
              ? {
                  ...c,
                  originalMediaId: c.originalMediaId ?? c.mediaId,
                  originalTrimStart: c.trimStart,
                  originalSourceDuration: c.sourceDuration,
                  mediaId: c.reversedMediaId!,
                  reversed: true,
                  trimStart: 0,
                  sourceDuration: Math.max(
                    MIN_CLIP_DUR,
                    cachedAsset?.duration || clipRange.used || c.duration
                  ),
                }
              : c
          ),
        }));
        clearClipCachesAndRepaint(clip.id);
        showToast("Reversa activada");
        return;
      }

      const origMediaId = clip.originalMediaId ?? clip.mediaId;
      const asset = proj.media.find((m) => m.id === origMediaId);
      const blob = blobsRef.current.get(origMediaId);
      if (!asset || !blob) {
        showToast("Falta el archivo original para calcular la reversa");
        return;
      }

      if (asset.kind === "video") {
        // En la app de escritorio Windows, invertir SOLO el rango del clip con FFmpeg nativo
        if (isMonchiEditorDesktop()) {
          const ac = new AbortController();
          const clipDur = Math.max(0.05, clipRange.end - clipRange.start);
          setBusyTask({
            title: "Invirtiendo clip (FFmpeg)",
            stage: `Invirtiendo ${clipDur.toFixed(1)}s del clip…`,
            progress: 35,
            showCat: true,
            abortController: ac,
          });
          try {
            let stagedPath = stagedMediaPathsRef.current.get(origMediaId) ?? null;
            if (!stagedPath) {
              stagedPath = await stageBlobToTempFile(blob, `rev_src_${origMediaId}.mp4`);
              stagedMediaPathsRef.current.set(origMediaId, stagedPath);
            }
            const revBlob = await reverseVideoNativeDesktop(blob, {
              startSec: clipRange.start,
              durationSec: clipDur,
              stagedPath,
            });
            if (revBlob && !ac.signal.aborted) {
              const { asset: revAssetRaw, audioBuffer } = await probeMediaFile(
                revBlob,
                `${asset.name.replace(/\.[^.]+$/, "")}_rev.mp4`,
                "device"
              );
              const revAsset: MediaAsset = { ...revAssetRaw, internal: true };
              await saveMediaBlob(proj.id, revAsset.id, revBlob);
              await hydrateMediaBlob(revAsset, revBlob);
              if (audioBuffer) audioBuffersRef.current.set(revAsset.id, audioBuffer);
              commitProject((prev) => ({
                ...prev,
                media: [...prev.media, revAsset],
                clips: prev.clips.map((c) =>
                  c.id === clip.id
                    ? {
                        ...c,
                        originalMediaId: origMediaId,
                        originalTrimStart: c.trimStart,
                        originalSourceDuration: c.sourceDuration,
                        reversedMediaId: revAsset.id,
                        reversedRangeKey: rangeKey,
                        mediaId: revAsset.id,
                        reversed: true,
                        trimStart: 0,
                        sourceDuration: Math.max(MIN_CLIP_DUR, revAsset.duration || clipDur),
                      }
                    : c
                ),
              }));
              setBusyTask(null);
              clearClipCachesAndRepaint(clip.id);
              showToast("Clip invertido con FFmpeg");
              return;
            }
          } catch {
            // Si el archivo staged dejó de existir o FFmpeg falló, limpiar caché y caer al motor de frames
            stagedMediaPathsRef.current.delete(origMediaId);
          }
          setBusyTask(null);
        }

        const stripKey = rangeKey;
        if (!sourcesRef.current.reversedFrames.has(stripKey)) {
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
              rangeStart: clipRange.start,
              rangeEnd: clipRange.end,
              onProgress: (p) =>
                setBusyTask((b) =>
                  b ? { ...b, progress: p, stage: `Invirtiendo fotogramas (${p}%)…` } : b
                ),
              signal: ac.signal,
            });
            sourcesRef.current.reversedFrames.set(stripKey, strip);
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
      clearClipCachesAndRepaint(clip.id);
      showToast("Reversa activada");
    },
    [commitProject, hydrateMediaBlob, paintPreviewAt, showToast]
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

      const precomputeOverlappingVideos = (startSec: number, durSec: number, fx: EffectKind) => {
        if (fx !== "pixel-person" && fx !== "person-mask" && fx !== "depth") return;
        const endSec = startSec + durSec;
        const overlapping = proj.clips.filter(
          (c) =>
            c.track === "video" &&
            !c.disabled &&
            c.start < endSec &&
            c.start + c.duration > startSec
        );
        const targets =
          overlapping.length > 0 ? overlapping : proj.clips.filter((c) => c.track === "video").slice(0, 1);
        const seenMedia = new Set<string>();
        for (const vidClip of targets) {
          if (!vidClip.mediaId || seenMedia.has(vidClip.mediaId)) continue;
          seenMedia.add(vidClip.mediaId);
          if (fx === "pixel-person" || fx === "person-mask") void ensurePersonMasksForClip(vidClip);
          else if (fx === "depth") void ensureDepthForClip(vidClip);
        }
      };

      // Si hay un bloque de la pista de Efectos seleccionado (y no forzamos nuevo), cambiarle el tipo
      if (!forceAddTrack && sel && sel.track === "effect") {
        if (effect === "none") {
          commitProject((prev) => ({
            ...prev,
            clips: prev.clips.filter((c) => c.id !== sel.id),
          }));
          setSelectedClipId(null);
          setSelectedClipIds(new Set());
          showToast("Bloque de efecto eliminado");
          return;
        }
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => (c.id === sel.id ? { ...c, effect, label } : c)),
        }));
        precomputeOverlappingVideos(sel.start, sel.duration, effect);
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
      setSelectedClipIds(new Set([fxClip.id]));
      setRightPanelOpen(true);
      showToast(`Efecto «${label}» añadido en nuevo canal`);
      precomputeOverlappingVideos(startPos, dur, effect);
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

  const handleAddTransformKeyframe = useCallback(
    (easing: KeyframeEasing = "ease") => {
      const proj = projectRef.current;
      if (!proj || !selectedClipId) return;
      const clip = proj.clips.find((c) => c.id === selectedClipId);
      if (!clip || (clip.track !== "video" && clip.track !== "text")) return;
      const rel = Math.max(0, Math.min(clip.duration, playheadRef.current - clip.start));
      const cur = evalTransformKeyframes(clip, rel);
      const existing = clip.transformKeyframes ?? [];
      const filtered = existing.filter((k) => Math.abs(k.time - rel) > 0.06);
      const nextKfs = [
        ...filtered,
        {
          time: Number(rel.toFixed(2)),
          posX: cur.posX,
          posY: cur.posY,
          scale: cur.scale,
          rotation: cur.rotation,
          opacity: cur.opacity,
          easing,
        },
      ].sort((a, b) => a.time - b.time);
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clip.id ? { ...c, transformKeyframes: nextKfs } : c
        ),
      }));
      showToast(`Keyframe de transformación en ${rel.toFixed(2)}s`);
    },
    [commitProject, selectedClipId, showToast]
  );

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

  const handleSelectClip = useCallback(
    (id: string | null, opts?: { shift?: boolean }) => {
      setContextMenu(null);
      if (!id) {
        setSelectedClipId(null);
        setSelectedClipIds(new Set());
        return;
      }
      if (opts?.shift) {
        setSelectedClipIds((prev) => {
          const next = new Set(prev);
          if (selectedClipIdRef.current) next.add(selectedClipIdRef.current);
          if (next.has(id) && next.size > 1) next.delete(id);
          else next.add(id);
          return next;
        });
        setSelectedClipId(id);
      } else {
        setSelectedClipId(id);
        setSelectedClipIds(new Set([id]));
      }
    },
    []
  );

  const handleSetSelection = useCallback((ids: Set<string>, primaryId: string | null) => {
    setContextMenu(null);
    setSelectedClipIds(ids);
    setSelectedClipId(primaryId);
  }, []);

  const handleToggleDisabled = useCallback(
    (clipId: string) => {
      const multi = selectedClipIdsRef.current;
      const targetIds = multi.size > 1 && multi.has(clipId) ? new Set(multi) : new Set([clipId]);
      commitProject((prev) => {
        const anyEnabled = prev.clips.some((c) => targetIds.has(c.id) && !c.disabled);
        return {
          ...prev,
          clips: prev.clips.map((c) =>
            targetIds.has(c.id)
              ? { ...c, disabled: targetIds.size > 1 ? anyEnabled : !c.disabled }
              : c
          ),
        };
      });
      showToast(
        targetIds.size > 1
          ? `Visibilidad alternada en ${targetIds.size} clips (V)`
          : "Visibilidad del clip alternada (V)"
      );
    },
    [commitProject, showToast]
  );

  const handleFreezeFrame = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const t = playheadRef.current;
    const target =
      (selectedClipId &&
        proj.clips.find(
          (c) =>
            c.id === selectedClipId &&
            c.track === "video" &&
            t >= c.start &&
            t <= c.start + c.duration
        )) ||
      proj.clips.find(
        (c) => c.track === "video" && !c.disabled && t >= c.start && t <= c.start + c.duration
      );
    if (!target) {
      showToast("Coloca el cursor sobre un clip de vídeo para congelar el fotograma");
      return;
    }
    const freezeDur = 3;
    const rel = Math.max(0, t - target.start);
    const freezeSrcTime = Math.max(
      0,
      Math.min(target.sourceDuration - 0.04, target.trimStart + rel * (target.speed || 1))
    );
    const lane = getClipLane(target);
    let nextClips = proj.clips;
    let insertAt = target.start + target.duration;
    if (t > target.start + MIN_CLIP_DUR && t < target.start + target.duration - MIN_CLIP_DUR) {
      const splitRes = splitClipAt(proj.clips, target.id, t);
      nextClips = splitRes.clips.map((c) =>
        getClipLane(c) === lane && c.start >= t - 0.01 ? { ...c, start: c.start + freezeDur } : c
      );
      insertAt = t;
    } else {
      nextClips = proj.clips.map((c) =>
        getClipLane(c) === lane && c.start >= insertAt - 0.01
          ? { ...c, start: c.start + freezeDur }
          : c
      );
    }
    const freezeClip: TimelineClip = {
      ...target,
      id: makeId("clip"),
      label: `${target.label} (Congelado)`,
      start: insertAt,
      duration: freezeDur,
      trimStart: freezeSrcTime,
      speed: 1,
      speedCurve: "none",
      reversed: false,
      muted: true,
      isFreezeFrame: true,
      transformKeyframes: undefined,
      effectKeyframes: undefined,
    };
    commitProject((prev) => ({ ...prev, clips: [...nextClips, freezeClip] }));
    setSelectedClipId(freezeClip.id);
    setSelectedClipIds(new Set([freezeClip.id]));
    showToast("Fotograma congelado (3s)");
  }, [commitProject, selectedClipId, showToast]);

  const handleExtractAudio = useCallback(
    (clip: TimelineClip) => {
      const proj = projectRef.current;
      if (!proj || clip.track !== "video" || !clip.mediaId) return;
      if (!audioBuffersRef.current.has(clip.mediaId)) {
        showToast("Este clip no tiene pista de audio extraíble");
        return;
      }
      const audioLane = Math.min(0, ...proj.clips.map((c) => getClipLane(c))) - 1;
      const extracted: TimelineClip = {
        ...clip,
        id: makeId("clip"),
        track: "audio",
        lane: audioLane,
        label: `${clip.label} (Audio)`,
        muted: false,
        volume: clip.volume || 1,
        isFreezeFrame: false,
        effect: "none",
        transitionIn: "none",
        transformKeyframes: undefined,
        effectKeyframes: undefined,
      };
      commitProject((prev) => ({
        ...prev,
        clips: [
          ...prev.clips.map((c) => (c.id === clip.id ? { ...c, muted: true } : c)),
          extracted,
        ],
      }));
      setSelectedClipId(extracted.id);
      setSelectedClipIds(new Set([extracted.id]));
      showToast("Audio extraído a una pista independiente");
    },
    [commitProject, showToast]
  );

  const handleSplitAllUnlocked = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const t = playheadRef.current;
    const locked = new Set(proj.lockedLanes ?? []);
    let clips = proj.clips;
    let count = 0;
    for (const c of proj.clips) {
      if (locked.has(getClipLane(c))) continue;
      if (t > c.start + MIN_CLIP_DUR && t < c.start + c.duration - MIN_CLIP_DUR) {
        const res = splitClipAt(clips, c.id, t);
        if (res.rightId) {
          clips = res.clips;
          count++;
        }
      }
    }
    if (count === 0) {
      showToast("No hay clips desbloqueados bajo el cursor para dividir");
      return;
    }
    commitProject((prev) => ({ ...prev, clips }));
    showToast(`${count} ${count === 1 ? "clip dividido" : "clips divididos"}`);
  }, [commitProject, showToast]);

  const handleCopyClips = useCallback(
    (cut = false) => {
      const proj = projectRef.current;
      if (!proj) return;
      const ids = new Set(selectedClipIdsRef.current);
      if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
      if (ids.size === 0) return;
      const picked = proj.clips.filter((c) => ids.has(c.id));
      if (picked.length === 0) return;
      clipboardClipsRef.current = picked.map((c) => ({ ...c }));
      if (cut) {
        commitProject((prev) => ({
          ...prev,
          clips: deleteClipsWithOptionalRipple(prev.clips, ids, rippleMagnet),
        }));
        setSelectedClipId(null);
        setSelectedClipIds(new Set());
        showToast(picked.length > 1 ? `${picked.length} clips cortados` : "Clip cortado");
      } else {
        showToast(picked.length > 1 ? `${picked.length} clips copiados` : "Clip copiado");
      }
    },
    [commitProject, rippleMagnet, showToast]
  );

  const handlePasteClips = useCallback(() => {
    const copied = clipboardClipsRef.current;
    if (!copied.length) {
      showToast("No hay clips copiados");
      return;
    }
    const minStart = Math.min(...copied.map((c) => c.start));
    const t = playheadRef.current;
    const newClips = copied.map((c) => ({
      ...c,
      id: makeId("clip"),
      start: Math.max(0, t + (c.start - minStart)),
      groupId: undefined,
    }));
    commitProject((prev) => ({ ...prev, clips: [...prev.clips, ...newClips] }));
    setSelectedClipId(newClips[0].id);
    setSelectedClipIds(new Set(newClips.map((c) => c.id)));
    showToast(newClips.length > 1 ? `${newClips.length} clips pegados` : "Clip pegado en el cursor");
  }, [commitProject, showToast]);

  const handleCopyAttributes = useCallback(() => {
    const proj = projectRef.current;
    if (!proj || !selectedClipIdRef.current) return;
    const clip = proj.clips.find((c) => c.id === selectedClipIdRef.current);
    if (!clip) return;
    clipboardAttrsRef.current = extractClipAttributes(clip);
    showToast("Atributos copiados (escala, posición, color, fusión)");
  }, [showToast]);

  const handlePasteAttributes = useCallback(() => {
    const attrs = clipboardAttrsRef.current;
    if (!attrs) {
      showToast("Primero copia atributos de un clip (Ctrl+Mayús+C)");
      return;
    }
    const ids = new Set(selectedClipIdsRef.current);
    if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
    if (ids.size === 0) return;
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (ids.has(c.id) ? applyClipAttributes(c, attrs) : c)),
    }));
    showToast("Atributos pegados");
  }, [commitProject, showToast]);

  const handleToggleGroup = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const ids = new Set(selectedClipIdsRef.current);
    if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
    if (ids.size === 0) return;
    const selected = proj.clips.filter((c) => ids.has(c.id));
    const allGrouped = selected.length > 0 && selected.every((c) => Boolean(c.groupId));
    if (allGrouped) {
      const gids = new Set(selected.map((c) => c.groupId));
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.groupId && gids.has(c.groupId) ? { ...c, groupId: undefined } : c
        ),
      }));
      showToast("Clips desagrupados");
      return;
    }
    if (selected.length < 2) {
      showToast("Selecciona 2 o más clips con Mayús+Clic para agrupar (Ctrl+G)");
      return;
    }
    const newGroupId = makeId("grp");
    commitProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (ids.has(c.id) ? { ...c, groupId: newGroupId } : c)),
    }));
    showToast(`${selected.length} clips agrupados`);
  }, [commitProject, showToast]);

  const handleAddMarkerAtPlayhead = useCallback(() => {
    const t = Number(playheadRef.current.toFixed(2));
    commitProject((prev) => {
      const existing = prev.markers ?? [];
      if (existing.some((m) => Math.abs(m.time - t) < 0.08)) return prev;
      return {
        ...prev,
        markers: [...existing, { id: makeId("mk"), time: t, label: `Golpe ${existing.length + 1}` }].sort(
          (a, b) => a.time - b.time
        ),
      };
    });
    showToast(`Marcador en ${formatTimecode(t)}`);
  }, [commitProject, showToast]);

  const handleRemoveMarker = useCallback(
    (markerId: string) => {
      commitProject((prev) => ({
        ...prev,
        markers: (prev.markers ?? []).filter((m) => m.id !== markerId),
      }));
      showToast("Marcador eliminado");
    },
    [commitProject, showToast]
  );

  const handleJumpMarker = useCallback(
    (dir: -1 | 1) => {
      const proj = projectRef.current;
      const markers = proj?.markers ?? [];
      if (markers.length === 0) {
        showToast("Añade marcadores con la tecla M");
        return;
      }
      const t = playheadRef.current;
      const target =
        dir > 0
          ? markers.find((m) => m.time > t + 0.05)?.time ?? markers[0].time
          : [...markers].reverse().find((m) => m.time < t - 0.05)?.time ??
            markers[markers.length - 1].time;
      stopPlayback();
      setPlayhead(target);
      syncMobileScrollToTime(target);
    },
    [showToast, stopPlayback, syncMobileScrollToTime]
  );

  const handleToggleLaneLock = useCallback(
    (lane: number) => {
      commitProject((prev) => {
        const cur = new Set(prev.lockedLanes ?? []);
        if (cur.has(lane)) cur.delete(lane);
        else cur.add(lane);
        return { ...prev, lockedLanes: Array.from(cur) };
      }, false);
    },
    [commitProject]
  );

  const handleToggleLaneHidden = useCallback(
    (lane: number) => {
      commitProject((prev) => {
        const cur = new Set(prev.hiddenLanes ?? []);
        if (cur.has(lane)) cur.delete(lane);
        else cur.add(lane);
        return { ...prev, hiddenLanes: Array.from(cur) };
      }, false);
    },
    [commitProject]
  );

  const handleToggleLaneMuted = useCallback(
    (lane: number) => {
      commitProject((prev) => {
        const cur = new Set(prev.mutedLanes ?? []);
        if (cur.has(lane)) cur.delete(lane);
        else cur.add(lane);
        return { ...prev, mutedLanes: Array.from(cur) };
      }, false);
    },
    [commitProject]
  );

  const handleSetInPoint = useCallback(() => {
    const t = Number(playheadRef.current.toFixed(2));
    commitProject((prev) => ({
      ...prev,
      inPoint: t,
      outPoint: prev.outPoint != null && prev.outPoint <= t ? undefined : prev.outPoint,
    }), false);
    setExportRangeOnly(true);
    showToast(`Entrada (I) marcada en ${formatTimecode(t)}`);
  }, [commitProject, showToast]);

  const handleSetOutPoint = useCallback(() => {
    const t = Number(playheadRef.current.toFixed(2));
    commitProject((prev) => ({
      ...prev,
      outPoint: t,
      inPoint: prev.inPoint != null && prev.inPoint >= t ? 0 : prev.inPoint,
    }), false);
    setExportRangeOnly(true);
    showToast(`Salida (O) marcada en ${formatTimecode(t)}`);
  }, [commitProject, showToast]);

  const handleClearInOut = useCallback(() => {
    commitProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }), false);
    setExportRangeOnly(false);
    showToast("Rango Entrada/Salida limpiado");
  }, [commitProject, showToast]);

  const handleShuttle = useCallback(
    (dir: -1 | 0 | 1) => {
      if (dir === 0) {
        stopPlayback();
        return;
      }
      const cur = isPlayingRef.current ? shuttleRateRef.current : 0;
      let nextRate: number = dir;
      if (dir > 0) {
        nextRate = cur <= 0 ? 1 : cur === 1 ? 2 : cur === 2 ? 4 : 4;
      } else {
        nextRate = cur >= 0 ? -1 : cur === -1 ? -2 : cur === -2 ? -4 : -4;
      }
      startPlayback(nextRate);
      showToast(`Velocidad ${nextRate > 0 ? `+${nextRate}×` : `${nextRate}×`}`);
    },
    [showToast, startPlayback, stopPlayback]
  );

  const handleHoverScrubMove = useCallback(
    (sec: number) => {
      if (isPlayingRef.current || isScrubbingPlayhead) return;
      if (hoverScrubRafRef.current) cancelAnimationFrame(hoverScrubRafRef.current);
      hoverScrubRafRef.current = requestAnimationFrame(() => {
        hoverScrubRafRef.current = null;
        paintPreviewAt(sec);
      });
    },
    [isScrubbingPlayhead, paintPreviewAt]
  );

  const handleContextMenuClip = useCallback((e: ReactMouseEvent, clip: TimelineClip) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedClipId(clip.id);
    if (!selectedClipIdsRef.current.has(clip.id)) {
      setSelectedClipIds(new Set([clip.id]));
    }
    const x = Math.min(window.innerWidth - 236, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - 445, Math.max(8, e.clientY));
    setContextMenu({ x, y, clipId: clip.id });
  }, []);

  const handleToggleRippleMagnet = useCallback(() => {
    setRippleMagnet((v) => {
      const next = !v;
      showToast(next ? "Imán de pista principal activado (P)" : "Imán de pista principal desactivado");
      return next;
    });
  }, [showToast]);

  const handleToggleHoverScrub = useCallback(() => {
    setHoverScrub((v) => {
      const next = !v;
      showToast(next ? "Vista previa al pasar el ratón activada (S)" : "Vista previa al pasar el ratón desactivada");
      return next;
    });
  }, [showToast]);

  const handleToggleLinkage = useCallback(() => {
    setLinkage((v) => {
      const next = !v;
      showToast(
        next
          ? "Enlace de pistas activado (~): overlays y texto se mueven con su vídeo"
          : "Enlace de pistas desactivado (~)"
      );
      return next;
    });
  }, [showToast]);

  const handleToggleCompound = useCallback(
    (forceUncompound = false) => {
      const proj = projectRef.current;
      if (!proj) return;
      const ids = new Set(selectedClipIdsRef.current);
      if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
      if (ids.size === 0) return;
      const selected = proj.clips.filter((c) => ids.has(c.id));
      const existingCompIds = new Set(
        selected.map((c) => c.compoundId).filter((x): x is string => Boolean(x))
      );
      if (forceUncompound || (existingCompIds.size > 0 && selected.every((c) => Boolean(c.compoundId)))) {
        if (existingCompIds.size === 0) {
          showToast("Los clips seleccionados no forman un clip compuesto");
          return;
        }
        commitProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) =>
            c.compoundId && existingCompIds.has(c.compoundId)
              ? { ...c, compoundId: undefined, compoundLabel: undefined }
              : c
          ),
        }));
        showToast("Clip compuesto deshecho");
        return;
      }
      if (selected.length < 2) {
        showToast("Selecciona 2 o más clips para crear un clip compuesto (Alt+G)");
        return;
      }
      const existingCount = new Set(
        proj.clips.map((c) => c.compoundId).filter((x): x is string => Boolean(x))
      ).size;
      const compId = makeId("comp");
      const compLabel = `Compuesto ${existingCount + 1}`;
      commitProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          ids.has(c.id) ? { ...c, compoundId: compId, compoundLabel: compLabel } : c
        ),
      }));
      showToast(`${compLabel} creado (${selected.length} clips)`);
    },
    [commitProject, showToast]
  );

  const handleAddAdjustmentLayer = useCallback(() => {
    const startPos = playheadRef.current;
    let createdId = "";
    commitProject((prev) => {
      const lane = getNextFreeLane(prev.clips);
      const base = createEffectClip("adjustment", "Capa de ajuste", startPos, 5, lane);
      const clip: TimelineClip = {
        ...base,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        temperature: 0,
        vignette: 0,
        grain: 0,
      };
      createdId = clip.id;
      return { ...prev, clips: [...prev.clips, clip] };
    });
    if (createdId) {
      setSelectedClipId(createdId);
      setSelectedClipIds(new Set([createdId]));
    }
    setRightPanelOpen(true);
    showToast("Capa de ajuste añadida");
  }, [commitProject, showToast]);

  const startPreviewTransformDrag = (
    e: ReactPointerEvent,
    clip: TimelineClip,
    mode: "move" | "scale" | "rotate"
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
    const origRot = clip.rotation ?? 0;
    const centerX = rect.left + rect.width * (0.5 + origX);
    const centerY =
      rect.top +
      rect.height *
        (0.5 +
          (clip.track === "text" && typeof clip.posY !== "number"
            ? clip.textPos === "top"
              ? -0.34
              : clip.textPos === "center"
                ? 0
                : 0.28
            : origY));
    const startAngle = Math.atan2(startY - centerY, startX - centerX) * (180 / Math.PI);
    const snapBefore = toHistorySnapshot(proj);
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;

      if (mode === "move") {
        let nx = Math.max(-1, Math.min(1, origX + dx / rect.width));
        let ny = Math.max(-1, Math.min(1, origY + dy / rect.height));
        const snappedX = Math.abs(nx) < 0.025;
        const snappedY = Math.abs(ny) < 0.025;
        if (snappedX) nx = 0;
        if (snappedY) ny = 0;
        setPreviewSnap({ x: snappedX, y: snappedY });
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
      } else if (mode === "rotate") {
        const curAngle = Math.atan2(ev.clientY - centerY, ev.clientX - centerX) * (180 / Math.PI);
        let nextRot = origRot + (curAngle - startAngle);
        while (nextRot > 180) nextRot -= 360;
        while (nextRot < -180) nextRot += 360;
        for (const snapDeg of [-180, -90, 0, 90, 180]) {
          if (Math.abs(nextRot - snapDeg) < 4) {
            nextRot = snapDeg;
            break;
          }
        }
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === clip.id ? { ...c, rotation: Math.round(nextRot) } : c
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
      setPreviewSnap({ x: false, y: false });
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
    const locked = new Set(proj.lockedLanes ?? []);
    const target =
      (selectedClipId &&
        proj.clips.find((c) => c.id === selectedClipId && !locked.has(getClipLane(c)))) ||
      proj.clips.find(
        (c) =>
          !locked.has(getClipLane(c)) &&
          t > c.start + MIN_CLIP_DUR &&
          t < c.start + c.duration - MIN_CLIP_DUR
      );
    if (!target) {
      showToast("Coloca el cursor dentro de un clip desbloqueado para dividir");
      return;
    }
    const res = splitClipAt(proj.clips, target.id, t);
    if (!res.rightId) {
      showToast("El cursor está demasiado cerca del borde del clip");
      return;
    }
    commitProject((prev) => ({ ...prev, clips: res.clips }));
    setSelectedClipId(res.rightId);
    setSelectedClipIds(new Set([res.rightId]));
    showToast("Clip dividido");
  }, [commitProject, selectedClipId, showToast]);

  const handleDeleteSelected = useCallback(() => {
    const ids = new Set(selectedClipIdsRef.current);
    if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
    if (ids.size === 0) return;
    const proj = projectRef.current;
    const locked = new Set(proj?.lockedLanes ?? []);
    const deletable = new Set(
      (proj?.clips ?? [])
        .filter((c) => ids.has(c.id) && !locked.has(getClipLane(c)))
        .map((c) => c.id)
    );
    if (deletable.size === 0) {
      showToast("La pista está bloqueada");
      return;
    }
    commitProject((prev) => ({
      ...prev,
      clips: deleteClipsWithOptionalRipple(prev.clips, deletable, rippleMagnet),
    }));
    setSelectedClipId(null);
    setSelectedClipIds(new Set());
    showToast(
      deletable.size > 1
        ? `${deletable.size} clips eliminados (Ctrl+Z para deshacer)`
        : "Clip eliminado (Ctrl+Z para deshacer)"
    );
  }, [commitProject, rippleMagnet, showToast]);

  const handleDuplicateSelected = useCallback(() => {
    const ids = new Set(selectedClipIdsRef.current);
    if (selectedClipIdRef.current) ids.add(selectedClipIdRef.current);
    if (ids.size === 0) return;

    if (ids.size === 1) {
      const onlyId = Array.from(ids)[0];
      commitProject((prev) => {
        const res = duplicateClip(prev.clips, onlyId);
        if (res.newId) {
          setSelectedClipId(res.newId);
          setSelectedClipIds(new Set([res.newId]));
        }
        return { ...prev, clips: res.clips };
      });
      showToast("Clip duplicado");
      return;
    }

    const createdIds: string[] = [];
    commitProject((prev) => {
      const picked = prev.clips.filter((c) => ids.has(c.id));
      if (picked.length === 0) return prev;
      const minStart = Math.min(...picked.map((c) => c.start));
      const maxEnd = Math.max(...picked.map((c) => c.start + c.duration));
      const shift = Math.max(0.25, maxEnd - minStart);
      const clones = picked.map((c) => {
        const newId = makeId("clip");
        createdIds.push(newId);
        return {
          ...c,
          id: newId,
          start: c.start + shift,
          groupId: undefined,
          compoundId: undefined,
          compoundLabel: undefined,
        };
      });
      return { ...prev, clips: [...prev.clips, ...clones] };
    });
    if (createdIds.length > 0) {
      setSelectedClipId(createdIds[0]);
      setSelectedClipIds(new Set(createdIds));
      showToast(`${createdIds.length} clips duplicados`);
    }
  }, [commitProject, showToast]);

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
      if (createdId) {
        setSelectedClipId(createdId);
        setSelectedClipIds(new Set([createdId]));
      }
      setRightPanelOpen(true);
      if (isMobileView) setMobileSheet("text");
      showToast("Texto añadido en nuevo canal");
    },
    [commitProject, isMobileView, showToast]
  );

  // Cargar automáticamente las Google Fonts usadas y repintar preview al terminar (Bug 3.11)
  const usedFontsKey = useMemo(() => {
    if (!project) return "";
    const seen = new Set<string>();
    for (const c of project.clips) {
      if (c.track === "text" && c.fontFamily) seen.add(c.fontFamily);
    }
    return Array.from(seen).join("|");
  }, [project]);

  useEffect(() => {
    if (!usedFontsKey) return;
    let active = true;
    const fonts = usedFontsKey.split("|").filter(Boolean);
    void Promise.all(fonts.map((font) => ensureGoogleFontLoaded(font))).then(() => {
      if (active) paintPreviewAt(playheadRef.current);
    });
    return () => {
      active = false;
    };
  }, [usedFontsKey, paintPreviewAt]);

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

  // Cerrar menú contextual al hacer clic fuera
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [contextMenu]);

  // Desktop CapCut keyboard shortcuts (completo)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === "Escape") {
        setContextMenu(null);
        setShortcutsOpen(false);
        return;
      }

      if (e.key === "?" || (e.shiftKey && e.key === "/")) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (mod && key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((mod && key === "z" && e.shiftKey) || (mod && key === "y")) {
        e.preventDefault();
        handleRedo();
      } else if (mod && e.shiftKey && key === "b") {
        e.preventDefault();
        handleSplitAllUnlocked();
      } else if (mod && key === "b") {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (mod && e.shiftKey && key === "s") {
        e.preventDefault();
        const sel = projectRef.current?.clips.find((c) => c.id === selectedClipIdRef.current);
        if (sel && sel.track === "video") handleExtractAudio(sel);
      } else if (mod && e.shiftKey && key === "c") {
        e.preventDefault();
        handleCopyAttributes();
      } else if (mod && e.shiftKey && key === "v") {
        e.preventDefault();
        handlePasteAttributes();
      } else if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        const el = stageRef.current;
        if (el) {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
          else void el.requestFullscreen?.().catch(() => undefined);
        }
      } else if (mod && key === "c") {
        e.preventDefault();
        handleCopyClips(false);
      } else if (mod && key === "x") {
        e.preventDefault();
        handleCopyClips(true);
      } else if (mod && key === "v") {
        e.preventDefault();
        handlePasteClips();
      } else if (mod && key === "g") {
        e.preventDefault();
        handleToggleGroup();
      } else if (!mod && e.altKey && key === "g") {
        e.preventDefault();
        handleToggleCompound(e.shiftKey);
      } else if (!mod && (e.key === "~" || e.key === "`" || e.key === "º" || e.key === "ª")) {
        e.preventDefault();
        handleToggleLinkage();
      } else if (mod && key === "a") {
        e.preventDefault();
        const clips = projectRef.current?.clips ?? [];
        if (clips.length > 0) {
          setSelectedClipId(clips[0].id);
          setSelectedClipIds(new Set(clips.map((c) => c.id)));
          showToast(`${clips.length} clips seleccionados`);
        }
      } else if (mod && key === "d") {
        e.preventDefault();
        handleDuplicateSelected();
      } else if (!mod && key === "a") {
        setTool("select");
      } else if (!mod && key === "b") {
        setTool("blade");
      } else if (!mod && key === "n") {
        setMagnet((m) => !m);
      } else if (!mod && key === "p") {
        handleToggleRippleMagnet();
      } else if (!mod && key === "s") {
        handleToggleHoverScrub();
      } else if (!mod && key === "v" && selectedClipId) {
        e.preventDefault();
        handleToggleDisabled(selectedClipId);
      } else if (!mod && !e.shiftKey && key === "m") {
        e.preventDefault();
        handleAddMarkerAtPlayhead();
      } else if (!mod && e.shiftKey && key === "m") {
        e.preventDefault();
        handleJumpMarker(e.altKey ? -1 : 1);
      } else if (!mod && key === "i") {
        e.preventDefault();
        handleSetInPoint();
      } else if (!mod && key === "o") {
        e.preventDefault();
        handleSetOutPoint();
      } else if (!mod && key === "j") {
        e.preventDefault();
        handleShuttle(-1);
      } else if (!mod && key === "k") {
        e.preventDefault();
        handleShuttle(0);
      } else if (!mod && key === "l") {
        e.preventDefault();
        handleShuttle(1);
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
        if (selectedClipId || selectedClipIdsRef.current.size > 0) {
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
          const fit = Math.max(6, Math.min(400, (sc.clientWidth - 110) / totalDuration));
          setPxPerSec(Math.round(fit));
        }
      } else if (mod && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setPxPerSec((p) => {
          const next = Math.min(400, Math.round(p * 1.25));
          const sc = timelineScrollRef.current;
          if (sc && next !== p) {
            const ph = playheadRef.current;
            const head = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;
            const viewOffset = head + ph * p - sc.scrollLeft;
            requestAnimationFrame(() => {
              sc.scrollLeft = Math.max(0, head + ph * next - viewOffset);
            });
          }
          return next;
        });
      } else if (mod && e.key === "-") {
        e.preventDefault();
        setPxPerSec((p) => {
          const next = Math.max(6, Math.round(p * 0.8));
          const sc = timelineScrollRef.current;
          if (sc && next !== p) {
            const ph = playheadRef.current;
            const head = isMobileView ? MOBILE_HEAD_PX : DESKTOP_HEAD_PX;
            const viewOffset = head + ph * p - sc.scrollLeft;
            requestAnimationFrame(() => {
              sc.scrollLeft = Math.max(0, head + ph * next - viewOffset);
            });
          }
          return next;
        });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    commitProject,
    handleAddMarkerAtPlayhead,
    handleCopyAttributes,
    handleCopyClips,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleExtractAudio,
    handleJumpMarker,
    handlePasteAttributes,
    handlePasteClips,
    handleRedo,
    handleSetInPoint,
    handleSetOutPoint,
    handleShuttle,
    handleSplitAllUnlocked,
    handleSplitAtPlayhead,
    handleToggleCompound,
    handleToggleDisabled,
    handleToggleGroup,
    handleToggleHoverScrub,
    handleToggleLinkage,
    handleToggleRippleMagnet,
    handleUndo,
    isMobileView,
    jumpCut,
    selectedClipId,
    showToast,
    stopPlayback,
    syncMobileScrollToTime,
    togglePlay,
    totalDuration,
  ]);

  // Export MP4 handler (proyecto actual + lote opcional "¿Son visuales?" + rango I/O + guardado nativo en Windows)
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
    const isDesktop = isMonchiEditorDesktop();

    // En Windows escritorio con exportación por lote, elegir carpeta destino antes de empezar
    let desktopBatchFolder: string | null = null;
    if (isDesktop && totalJobs > 1) {
      desktopBatchFolder = await pickExportFolderDesktop();
      if (!desktopBatchFolder) {
        showToast("Exportación cancelada (no se eligió carpeta)");
        return;
      }
    }

    const ac = new AbortController();

    const triggerDownload = (url: string, filename: string) => {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    };

    const saveResultBlob = async (blob: Blob, url: string, filename: string) => {
      if (isDesktop) {
        if (desktopBatchFolder) {
          await saveMp4ToFolderDesktop(blob, desktopBatchFolder, filename);
          return;
        }
        const savedPath = await saveMp4NativeDesktop(blob, filename);
        if (savedPath) return;
      }
      triggerDownload(url, filename);
    };

    const makeSafeFile = (rawTitle: string, aspect: AspectRatio) => {
      const safeName =
        (rawTitle || "monchihub_video")
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/gi, "_")
          .replace(/^_+|_+$/g, "") || "monchihub_video";
      return `${safeName}_${aspect.replace(":", "x")}.mp4`;
    };

    // Rango In/Out opcional
    const projDur = getProjectDuration(proj.clips);
    const hasValidRange =
      exportRangeOnly &&
      (proj.inPoint != null || proj.outPoint != null) &&
      (proj.outPoint ?? projDur) > (proj.inPoint ?? 0) + 0.1;
    const rangeStartSec = hasValidRange ? Math.max(0, proj.inPoint ?? 0) : undefined;
    const rangeEndSec = hasValidRange ? Math.min(projDur, proj.outPoint ?? projDur) : undefined;

    setBusyTask({
      title: totalJobs > 1 ? `Exportando visuales (1/${totalJobs})` : "Exportando MP4",
      stage: "Preparando tipografías, vídeo y audio…",
      progress: 2,
      showCat: true,
      abortController: ac,
    });

    const completed: ExportBatchResultItem[] = [];

    try {
      // Esperar a que las fuentes Google Fonts estén listas antes de renderizar el primer frame (Bug 3.11)
      if (document.fonts?.ready) {
        await document.fonts.ready.catch(() => undefined);
      }

      // 1. Exportar el proyecto actual
      const firstRes = await exportEditorProjectToMp4({
        project: proj,
        sources: sourcesRef.current,
        audioBuffers: audioBuffersRef.current,
        mediaBlobs: blobsRef.current,
        resolution: exportRes,
        fps: 30,
        rangeStartSec,
        rangeEndSec,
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
      await saveResultBlob(firstRes.blob, firstUrl, firstFilename);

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
            rangeStartSec,
            rangeEndSec,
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
          await saveResultBlob(beatRes.blob, beatUrl, beatFilename);
        }
      }
      if (desktopBatchFolder) {
        showToast(`${completed.length} MP4 guardados en la carpeta elegida`);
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

  // Timeline drag, trim & fade pointer interaction (Alt+Drag duplicar, Shift+Clic multiselección, vertical lanes, Linkage, Compound, Fade handles y drag HUD)
  const startClipDrag = (
    e: ReactPointerEvent,
    clip: TimelineClip,
    mode: "move" | "trim-l" | "trim-r" | "fade-l" | "fade-r"
  ) => {
    if (e.button === 2) return; // El clic derecho abre menú contextual, no arrastra
    e.stopPropagation();
    setContextMenu(null);
    const proj = projectRef.current;
    if (!proj) return;

    const lockedLanes = new Set(proj.lockedLanes ?? []);
    if (lockedLanes.has(getClipLane(clip))) {
      showToast("Esta pista está bloqueada");
      return;
    }

    if (tool === "blade" && mode === "move") {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const relPx = e.clientX - rect.left;
      const cutSec = clip.start + relPx / pxPerSec;
      const res = splitClipAt(proj.clips, clip.id, cutSec);
      if (res.rightId) {
        commitProject((prev) => ({ ...prev, clips: res.clips }));
        setSelectedClipId(res.rightId);
        setSelectedClipIds(new Set([res.rightId]));
        showToast("Clip dividido");
      }
      return;
    }

    // Shift+Clic añade o quita de la selección múltiple sin iniciar arrastre si solo se hace clic
    if (e.shiftKey && mode === "move") {
      handleSelectClip(clip.id, { shift: true });
      stopPlayback();
      return;
    }

    let activeClip = clip;
    let baseClips = proj.clips;
    const snapBefore = toHistorySnapshot(proj);

    // Alt + Arrastrar: duplicar clip instantáneamente y arrastrar el duplicado (estilo CapCut)
    if (e.altKey && mode === "move") {
      const cloned: TimelineClip = {
        ...clip,
        id: makeId("clip"),
        groupId: undefined,
        compoundId: undefined,
        compoundLabel: undefined,
      };
      baseClips = [...proj.clips, cloned];
      activeClip = cloned;
      setProject((prev) => (prev ? { ...prev, clips: baseClips } : prev));
      setSelectedClipId(cloned.id);
      setSelectedClipIds(new Set([cloned.id]));
    } else if (!selectedClipIdsRef.current.has(clip.id)) {
      setSelectedClipId(clip.id);
      setSelectedClipIds(new Set([clip.id]));
    } else {
      setSelectedClipId(clip.id);
    }

    stopPlayback();

    const origLane = getClipLane(activeClip);
    const allLaneNums = baseClips.map((c) => getClipLane(c));
    const minExistingLane = allLaneNums.length ? Math.min(...allLaneNums) : 0;
    const maxExistingLane = allLaneNums.length ? Math.max(...allLaneNums) : 1;

    // Determinar conjunto de clips que se mueven juntos (selección múltiple, groupId, compoundId y Linkage)
    const moveGroupIds = new Set<string>([activeClip.id]);
    const linkedOverlayIds = new Set<string>();
    if (mode === "move" && !e.altKey) {
      if (selectedClipIdsRef.current.has(activeClip.id) && selectedClipIdsRef.current.size > 1) {
        for (const id of selectedClipIdsRef.current) {
          const found = baseClips.find((c) => c.id === id);
          if (found && !lockedLanes.has(getClipLane(found))) moveGroupIds.add(id);
        }
      }
      if (activeClip.groupId) {
        for (const c of baseClips) {
          if (c.groupId === activeClip.groupId && !lockedLanes.has(getClipLane(c))) {
            moveGroupIds.add(c.id);
          }
        }
      }
      if (activeClip.compoundId) {
        for (const c of baseClips) {
          if (c.compoundId === activeClip.compoundId && !lockedLanes.has(getClipLane(c))) {
            moveGroupIds.add(c.id);
          }
        }
      }
      // Track Linkage (~): mover overlays/textos/efectos anclados encima al arrastrar un vídeo principal
      if (linkage && activeClip.track === "video") {
        const spanStart = activeClip.start - 0.05;
        const spanEnd = activeClip.start + activeClip.duration + 0.05;
        for (const c of baseClips) {
          if (moveGroupIds.has(c.id) || lockedLanes.has(getClipLane(c))) continue;
          const cLane = getClipLane(c);
          if (cLane > origLane && c.track !== "audio") {
            const mid = c.start + c.duration * 0.5;
            if ((c.start >= spanStart && c.start <= spanEnd) || (mid >= spanStart && mid <= spanEnd)) {
              moveGroupIds.add(c.id);
              linkedOverlayIds.add(c.id);
            }
          }
        }
      }
    }

    const origStartsById = new Map<string, number>();
    const origLanesById = new Map<string, number>();
    for (const c of baseClips) {
      if (moveGroupIds.has(c.id)) {
        origStartsById.set(c.id, c.start);
        origLanesById.set(c.id, getClipLane(c));
      }
    }
    const minGroupStart = Math.min(...Array.from(origStartsById.values()));

    const startX = e.clientX;
    const startY = e.clientY;
    const origStart = activeClip.start;
    const origDur = activeClip.duration;
    const origTrim = activeClip.trimStart;
    const origFadeIn = activeClip.fadeIn ?? 0;
    const origFadeOut = activeClip.fadeOut ?? 0;
    const origOrigTrimStart = activeClip.originalTrimStart;
    let moved = e.altKey && mode === "move";

    const canVerticalDrag =
      mode === "move" &&
      moveGroupIds.size - linkedOverlayIds.size === 1;

    const hitTestLaneAtClientY = (clientY: number): number | "new-top" | "new-bottom" | null => {
      const sc = timelineScrollRef.current;
      if (!sc) return null;
      const rows = Array.from(sc.querySelectorAll<HTMLElement>("[data-lane-key]"));
      if (rows.length === 0) return null;
      let topMostRect: DOMRect | null = null;
      for (const row of rows) {
        const key = row.dataset.laneKey;
        const r = row.getBoundingClientRect();
        if (key !== "new-bottom" && (!topMostRect || r.top < topMostRect.top)) {
          topMostRect = r;
        }
        if (clientY >= r.top && clientY <= r.bottom) {
          if (key === "new-bottom") return "new-bottom";
          const num = Number(key);
          if (Number.isFinite(num)) return num;
        }
      }
      if (topMostRect && clientY < topMostRect.top - 4) return "new-top";
      return null;
    };

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / pxPerSec;
      if (Math.abs(ev.clientX - startX) > 3 || Math.abs(ev.clientY - startY) > 6) moved = true;
      const thresh = 10 / pxPerSec;

      if (mode === "fade-l") {
        const maxFade = Math.max(0, origDur * 0.5);
        const nextFade = Math.max(0, Math.min(maxFade, Number((origFadeIn + dxSec).toFixed(2))));
        setDragHud({ text: `Fade in ${nextFade.toFixed(2)}s`, x: ev.clientX, y: ev.clientY });
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === activeClip.id ? { ...c, fadeIn: nextFade } : c
                ),
              }
            : prev
        );
        return;
      }

      if (mode === "fade-r") {
        const maxFade = Math.max(0, origDur * 0.5);
        const nextFade = Math.max(0, Math.min(maxFade, Number((origFadeOut - dxSec).toFixed(2))));
        setDragHud({ text: `Fade out ${nextFade.toFixed(2)}s`, x: ev.clientX, y: ev.clientY });
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === activeClip.id ? { ...c, fadeOut: nextFade } : c
                ),
              }
            : prev
        );
        return;
      }

      if (mode === "move") {
        const clampedDx = Math.max(-minGroupStart, dxSec);
        const rawStart = Math.max(0, origStart + clampedDx);
        const s = snapTime(rawStart, {
          enabled: magnet,
          clips: baseClips.filter((c) => !moveGroupIds.has(c.id)),
          ignoreClipId: activeClip.id,
          playhead: playheadRef.current,
          bpm: proj.bpm,
          markers: proj.markers,
          thresholdSec: thresh,
        });
        const appliedDelta = s.time - origStart;
        setSnapGuideSec(s.snappedTo);

        let nextLaneForActive = origLane;
        let visualDropTarget: number | "new-top" | "new-bottom" | null = null;
        if (canVerticalDrag && Math.abs(ev.clientY - startY) > 12) {
          const hit = hitTestLaneAtClientY(ev.clientY);
          if (hit === "new-bottom") {
            visualDropTarget = "new-bottom";
            nextLaneForActive = minExistingLane - 1;
          } else if (hit === "new-top") {
            visualDropTarget = "new-top";
            nextLaneForActive = maxExistingLane + 1;
          } else if (typeof hit === "number" && !lockedLanes.has(hit)) {
            visualDropTarget = hit !== origLane ? hit : null;
            nextLaneForActive = hit;
          }
        }
        setDropTargetLane(visualDropTarget);

        const nextStart = Math.max(0, origStart + appliedDelta);
        const laneHint =
          nextLaneForActive !== origLane
            ? ` · Canal ${nextLaneForActive >= 0 ? nextLaneForActive + 1 : nextLaneForActive}`
            : "";
        setDragHud({
          text: `Inicio ${formatTimecode(nextStart)} · Dur ${origDur.toFixed(2)}s${laneHint}`,
          x: ev.clientX,
          y: ev.clientY,
        });

        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) => {
                  const baseS = origStartsById.get(c.id);
                  if (baseS === undefined) return c;
                  const updatedStart = Math.max(0, baseS + appliedDelta);
                  if (c.id === activeClip.id && canVerticalDrag) {
                    const nextTrackIndex =
                      c.track === "video" ? Math.max(0, nextLaneForActive - 1) : c.trackIndex;
                    return {
                      ...c,
                      start: updatedStart,
                      lane: nextLaneForActive,
                      trackIndex: nextTrackIndex,
                    };
                  }
                  return { ...c, start: updatedStart };
                }),
              }
            : prev
        );
      } else if (mode === "trim-l") {
        const webReversed = activeClip.reversed && !isNativeReversedClip(activeClip);
        const maxShift = origDur - MIN_CLIP_DUR;
        const minShift = webReversed
          ? -Math.max(0, activeClip.sourceDuration - (origTrim + origDur * (activeClip.speed || 1))) /
            (activeClip.speed || 1)
          : -origTrim / (activeClip.speed || 1);
        const rawShift = Math.max(minShift, Math.min(maxShift, dxSec));
        const s = snapTime(origStart + rawShift, {
          enabled: magnet,
          clips: baseClips,
          ignoreClipId: activeClip.id,
          playhead: playheadRef.current,
          bpm: proj.bpm,
          markers: proj.markers,
          thresholdSec: thresh,
        });
        const appliedShift = Math.max(minShift, Math.min(maxShift, s.time - origStart));
        const nextDur = origDur - appliedShift;
        setSnapGuideSec(s.snappedTo);
        setDragHud({
          text: `Recorte izq · Inicio ${formatTimecode(origStart + appliedShift)} · Dur ${nextDur.toFixed(2)}s`,
          x: ev.clientX,
          y: ev.clientY,
        });
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === activeClip.id
                    ? {
                        ...c,
                        start: origStart + appliedShift,
                        duration: nextDur,
                        trimStart: webReversed
                          ? origTrim
                          : Math.max(0, origTrim + appliedShift * (activeClip.speed || 1)),
                      }
                    : c
                ),
              }
            : prev
        );
      } else if (mode === "trim-r") {
        const webReversed = activeClip.reversed && !isNativeReversedClip(activeClip);
        const nativeReversed = isNativeReversedClip(activeClip);
        const maxDur = Math.max(
          MIN_CLIP_DUR,
          webReversed
            ? origDur + origTrim / (activeClip.speed || 1)
            : (activeClip.sourceDuration - origTrim) / (activeClip.speed || 1)
        );
        const rawEnd = origStart + Math.max(MIN_CLIP_DUR, Math.min(maxDur, origDur + dxSec));
        const s = snapTime(rawEnd, {
          enabled: magnet,
          clips: baseClips,
          ignoreClipId: activeClip.id,
          playhead: playheadRef.current,
          bpm: proj.bpm,
          markers: proj.markers,
          thresholdSec: thresh,
        });
        const nextDur = Math.max(MIN_CLIP_DUR, Math.min(maxDur, s.time - origStart));
        setSnapGuideSec(s.snappedTo);
        setDragHud({
          text: `Recorte der · Fin ${formatTimecode(origStart + nextDur)} · Dur ${nextDur.toFixed(2)}s`,
          x: ev.clientX,
          y: ev.clientY,
        });
        setProject((prev) =>
          prev
            ? {
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === activeClip.id
                    ? {
                        ...c,
                        duration: nextDur,
                        trimStart: webReversed
                          ? Math.max(
                              0,
                              origTrim + (origDur - nextDur) * (activeClip.speed || 1)
                            )
                          : c.trimStart,
                        originalTrimStart:
                          nativeReversed && origOrigTrimStart !== undefined
                            ? Math.max(
                                0,
                                origOrigTrimStart + (origDur - nextDur) * (activeClip.speed || 1)
                              )
                            : c.originalTrimStart,
                      }
                    : c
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
      setDropTargetLane(null);
      setDragHud(null);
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
      if (timecodeElRef.current) {
        timecodeElRef.current.textContent = formatTimecode(t);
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

  // Callbacks estables para los subcomponentes memoizados
  const handleOpenFilePicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleOpenAudioPicker = useCallback(() => {
    audioInputRef.current?.click();
  }, []);

  const handleOpenDatamoshLive = useCallback(() => {
    setDatamoshOpen(true);
  }, []);

  const handleOpenDatamoshStudio = useCallback(() => {
    setDatamoshStudioOpen(true);
  }, []);

  const handleBackToBeatProjects = useCallback(() => {
    setActiveBeatProject(null);
  }, []);

  const handleRemoveMediaAsset = useCallback(
    (asset: MediaAsset) => {
      commitProject((p) => ({
        ...p,
        media: p.media.filter((m) => m.id !== asset.id),
        clips: p.clips.filter((c) => c.mediaId !== asset.id),
      }));
      showToast(`Eliminado: ${asset.name}`);
    },
    [commitProject, showToast]
  );

  const handleSelectStickerVariant = useCallback(
    (variant: EditorProject["stickerVariant"]) => {
      commitProject((p) => ({
        ...p,
        stickerVariant: variant === null ? null : p.stickerVariant === variant ? null : variant,
      }));
    },
    [commitProject]
  );

  const handleSeekToTime = useCallback(
    (targetSec: number) => {
      stopPlayback();
      playheadRef.current = targetSec;
      if (timecodeElRef.current) {
        timecodeElRef.current.textContent = formatTimecode(targetSec);
      }
      setPlayhead(targetSec);
      paintPreviewAt(targetSec);
    },
    [paintPreviewAt, stopPlayback]
  );

  const handleEnsurePersonMasksForActiveVideo = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const baseVid =
      proj.clips.find(
        (c) =>
          c.track === "video" &&
          playheadRef.current >= c.start &&
          playheadRef.current < c.start + c.duration
      ) ?? proj.clips.find((c) => c.track === "video");
    if (!baseVid) {
      showToast("Añade primero un vídeo o foto al proyecto");
      return;
    }
    void ensurePersonMasksForClip(baseVid);
  }, [ensurePersonMasksForClip, showToast]);

  const handleEnsureDepthForActiveVideo = useCallback(() => {
    const proj = projectRef.current;
    if (!proj) return;
    const baseVid =
      proj.clips.find(
        (c) =>
          c.track === "video" &&
          playheadRef.current >= c.start &&
          playheadRef.current < c.start + c.duration
      ) ?? proj.clips.find((c) => c.track === "video");
    if (!baseVid) {
      showToast("Añade primero un vídeo o foto al proyecto");
      return;
    }
    void ensureDepthForClip(baseVid);
  }, [ensureDepthForClip, showToast]);

  const handleUploadPersonMaskMedia = useCallback(
    async (clipId: string, file: File) => {
      if (!projectRef.current) return;
      try {
        const { asset, normalizedBlob } = await probeMediaFile(file, file.name, "device");
        const storedBlob = normalizedBlob ?? file;
        await saveMediaBlob(projectRef.current.id, asset.id, storedBlob);
        await hydrateMediaBlob(asset, storedBlob);
        commitProject((prev) => ({
          ...prev,
          media: [...prev.media, asset],
          clips: prev.clips.map((c) =>
            c.id === clipId
              ? { ...c, personMaskFill: "media", personMaskMediaId: asset.id }
              : c
          ),
        }));
        showToast(`Relleno «${file.name}» aplicado`);
      } catch {
        showToast("No se pudo cargar el archivo de máscara");
      }
    },
    [commitProject, hydrateMediaBlob, showToast]
  );

  const handleOpenMediaQuick = useCallback(() => {
    if (isMobileView) setMobileSheet("media");
    else {
      setRailTab("media");
      fileInputRef.current?.click();
    }
  }, [isMobileView]);

  const handleToggleBladeTool = useCallback(() => {
    setTool((t) => (t === "blade" ? "select" : "blade"));
  }, []);

  const handleToggleMagnet = useCallback(() => {
    setMagnet((m) => !m);
  }, []);

  const handleAddVideoTrackLayer = useCallback(() => {
    setVideoTrackCount((n) => Math.min(4, n + 1));
    showToast("Nueva capa de vídeo añadida");
  }, [showToast]);

  const handleDropEffect = useCallback(
    (effect: EffectKind, dropSec: number, lane: number) => {
      handleSelectEffect(effect, true, dropSec, lane);
    },
    [handleSelectEffect]
  );

  const handleDropText = useCallback(
    (dropSec: number, lane: number) => {
      handleAddText(dropSec, lane);
    },
    [handleAddText]
  );

  const handleDropMedia = useCallback(
    (asset: MediaAsset, dropSec: number, lane: number) => {
      addMediaToTimeline(asset, dropSec, lane);
    },
    [addMediaToTimeline]
  );

  const handleToggleClipMuted = useCallback(
    (clipId: string) => {
      const multi = selectedClipIdsRef.current;
      const targetIds = multi.size > 1 && multi.has(clipId) ? new Set(multi) : new Set([clipId]);
      commitProject((p) => {
        const anyUnmuted = p.clips.some((c) => targetIds.has(c.id) && !c.muted);
        return {
          ...p,
          clips: p.clips.map((c) =>
            targetIds.has(c.id)
              ? { ...c, muted: targetIds.size > 1 ? anyUnmuted : !c.muted }
              : c
          ),
        };
      });
    },
    [commitProject]
  );

  const handleChangeVisualBeatBpm = useCallback((id: string, bpm: number) => {
    setExtraVisualBeats((prev) =>
      prev.map((it) => (it.id === id ? { ...it, bpm } : it))
    );
  }, []);

  const handleRemoveVisualBeat = useCallback((id: string) => {
    setExtraVisualBeats((prev) => prev.filter((it) => it.id !== id));
  }, []);

  const handleCloseExportModal = useCallback(() => {
    if (!busyTask) setExportModalOpen(false);
  }, [busyTask]);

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

  const mediaPanelElement = (defaultSource?: MediaSourceTab) => (
    <EditorMediaPanel
      project={project}
      defaultSource={defaultSource}
      mediaSourceTab={mediaSourceTab}
      onChangeMediaSourceTab={setMediaSourceTab}
      onOpenFilePicker={handleOpenFilePicker}
      onOpenAudioPicker={handleOpenAudioPicker}
      onOpenDatamoshLive={handleOpenDatamoshLive}
      ytImportUrl={ytImportUrl}
      ytImporting={ytImporting}
      onChangeYtImportUrl={setYtImportUrl}
      onDownloadYoutubeDesktop={handleDownloadYoutubeDesktop}
      onAddMediaToTimeline={addMediaToTimeline}
      onRemoveMediaAsset={handleRemoveMediaAsset}
      onSelectStickerVariant={handleSelectStickerVariant}
      beatProjects={beatProjects}
      beatsLoading={beatsLoading}
      beatsError={beatsError}
      activeBeatProject={activeBeatProject}
      onBackToBeatProjects={handleBackToBeatProjects}
      onOpenBeatProject={handleOpenBeatProject}
      onImportBeatTrack={handleImportBeatTrack}
    />
  );

  const inspectorElement = (forceProject = false) => (
    <EditorInspector
      project={project}
      selectedClip={selectedClip}
      forceProject={forceProject}
      playhead={playhead}
      videoTrackCount={videoTrackCount}
      onCommitProject={commitProject}
      onUpdateProjectBpm={updateProjectBpm}
      onUpdateSelectedClip={updateSelectedClip}
      onUpdateEffectParamWithKeyframes={updateEffectParamWithKeyframes}
      onAddEffectKeyframe={handleAddEffectKeyframe}
      onAddTransformKeyframe={handleAddTransformKeyframe}
      onSeekToTime={handleSeekToTime}
      onDeleteSelected={handleDeleteSelected}
      onToggleReverse={handleToggleReverse}
      onFreezeFrame={handleFreezeFrame}
      onExtractAudio={handleExtractAudio}
      onToggleDisabled={handleToggleDisabled}
      onOpenDatamoshStudio={handleOpenDatamoshStudio}
      onRunDesktopPacketDatamosh={runDesktopPacketDatamosh}
      onEnsurePersonMasksForActiveVideo={handleEnsurePersonMasksForActiveVideo}
      onEnsureDepthForActiveVideo={handleEnsureDepthForActiveVideo}
      onUploadPersonMaskMedia={handleUploadPersonMaskMedia}
      onShowToast={showToast}
    />
  );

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
          <span
            className={`hidden font-mono text-[11px] lg:inline ${
              saveState === "error" ? "font-semibold text-[#ff6961]" : "text-[var(--label-3)]"
            }`}
          >
            {saveState === "saving"
              ? "Guardando…"
              : saveState === "error"
                ? "Error al guardar"
                : "Guardado"}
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
            {railTab === "media" && mediaPanelElement()}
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
                {mediaPanelElement("beats")}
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
        <section ref={stageRef} className="ed-stage">
          <div className={`ed-canvas-wrap ${previewZoom !== "fit" ? "overflow-auto" : ""}`}>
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
              <div
                className="relative flex max-h-full max-w-full items-center justify-center transition-transform duration-100"
                style={{
                  aspectRatio: `${ASPECT_DIMENSIONS[project.aspectRatio].w} / ${ASPECT_DIMENSIONS[project.aspectRatio].h}`,
                  height:
                    ASPECT_DIMENSIONS[project.aspectRatio].h >= ASPECT_DIMENSIONS[project.aspectRatio].w
                      ? "100%"
                      : "auto",
                  width:
                    ASPECT_DIMENSIONS[project.aspectRatio].w > ASPECT_DIMENSIONS[project.aspectRatio].h
                      ? "100%"
                      : "auto",
                  transform: previewZoom === "fit" ? undefined : `scale(${previewZoom})`,
                  transformOrigin: "center center",
                }}
              >
                <canvas
                  ref={previewCanvasRef}
                  onClick={togglePlay}
                  title="Toca para reproducir o pausar"
                  className="ed-preview-canvas h-full w-full cursor-pointer"
                />
                {showSafeGrid && (
                  <div className="ed-safe-grid" aria-hidden="true">
                    <div className="ed-safe-grid-inner" />
                  </div>
                )}
                {previewSnap.x && <div className="ed-snap-crosshair-v" />}
                {previewSnap.y && <div className="ed-snap-crosshair-h" />}
                {/* Marco interactivo para mover, rotar y redimensionar vídeo o texto directamente sobre el reproductor */}
                {!isPlaying &&
                  (selectedClip?.track === "video" || selectedClip?.track === "text") &&
                  !selectedClip.disabled &&
                  playhead >= selectedClip.start &&
                  playhead <= selectedClip.start + selectedClip.duration && (
                    <div
                      onPointerDown={(e) => startPreviewTransformDrag(e, selectedClip, "move")}
                      title="Arrastra para mover · Tirador superior para rotar · Esquina blanca para escalar"
                      className="absolute cursor-move rounded-[6px] border-2 border-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
                      style={
                        selectedClip.track === "text"
                          ? {
                              width: `${Math.min(92, Math.max(28, 42 * (selectedClip.scale ?? 1)))}%`,
                              height: `${Math.min(50, Math.max(10, 12 * (selectedClip.scale ?? 1)))}%`,
                              left: `${50 + (selectedClip.posX ?? 0) * 100}%`,
                              top: `${
                                50 +
                                (typeof selectedClip.posY === "number"
                                  ? selectedClip.posY
                                  : selectedClip.textPos === "top"
                                    ? -0.34
                                    : selectedClip.textPos === "center"
                                      ? 0
                                      : 0.28) *
                                  100
                              }%`,
                              transform: `translate(-50%, -50%) rotate(${selectedClip.rotation ?? 0}deg)`,
                            }
                          : {
                              width: `${Math.min(100, Math.max(18, (selectedClip.scale ?? 1) * 100))}%`,
                              height: `${Math.min(100, Math.max(18, (selectedClip.scale ?? 1) * 100))}%`,
                              left: `${50 + (selectedClip.posX ?? 0) * 100}%`,
                              top: `${50 + (selectedClip.posY ?? 0) * 100}%`,
                              transform: `translate(-50%, -50%) rotate(${selectedClip.rotation ?? 0}deg)`,
                            }
                      }
                    >
                      <span className="pointer-events-none absolute -top-5 left-0 rounded bg-black/85 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-white">
                        {selectedClip.track === "text"
                          ? `Texto · ${Math.round((selectedClip.fontSizePx ?? 64) * (selectedClip.scale ?? 1))}px${selectedClip.rotation ? ` · ${Math.round(selectedClip.rotation)}°` : ""}`
                          : `V${(selectedClip.trackIndex ?? 0) + 1} · ${Math.round((selectedClip.scale ?? 1) * 100)}%${selectedClip.rotation ? ` · ${Math.round(selectedClip.rotation)}°` : ""}`}
                      </span>
                      {/* Tirador de rotación superior */}
                      <div
                        onPointerDown={(e) => startPreviewTransformDrag(e, selectedClip, "rotate")}
                        title="Arrastra para rotar (imán en 0°, ±90°, ±180°)"
                        className="absolute -top-7 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-black bg-white text-black shadow active:cursor-grabbing"
                      >
                        <RotateCw className="h-3 w-3" />
                      </div>
                      <div
                        onPointerDown={(e) => startPreviewTransformDrag(e, selectedClip, "scale")}
                        title="Arrastra para redimensionar"
                        className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-black bg-white"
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
            <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-[var(--label-2)]">
              <span>
                <span ref={timecodeElRef} className="text-[var(--text)]">{formatTimecode(playhead)}</span>
                <span className="mx-1 opacity-50">/</span>
                <span>{formatTimecode(totalDuration)}</span>
              </span>
              {shuttleRate !== 1 && isPlaying && (
                <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-black">
                  {shuttleRate > 0 ? `+${shuttleRate}×` : `${shuttleRate}×`}
                </span>
              )}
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
                title="Reproducir / Pausar (Espacio · J/K/L)"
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
              <button
                type="button"
                onClick={() => setShowSafeGrid((v) => !v)}
                title="Rejilla de tercios y zona segura"
                aria-label="Rejilla de tercios"
                className={`ed-icon-btn hidden !min-h-[28px] !min-w-[28px] !px-1.5 sm:inline-flex ${
                  showSafeGrid ? "active" : ""
                }`}
              >
                <Grid3x3 className="h-3.5 w-3.5" />
              </button>
              <select
                aria-label="Zoom del reproductor"
                title="Zoom de la vista previa"
                value={String(previewZoom)}
                onChange={(e) => {
                  const val = e.target.value;
                  setPreviewZoom(val === "fit" ? "fit" : (Number(val) as 0.5 | 1 | 1.5 | 2));
                }}
                className="hidden h-[28px] cursor-pointer rounded-full border border-[var(--border)] bg-[var(--group)] px-2 font-mono text-[10.5px] font-semibold text-[var(--label-2)] outline-none hover:border-[var(--border-hi)] hover:text-white sm:inline-flex"
              >
                <option value="fit">Ajustar</option>
                <option value="0.5">50%</option>
                <option value="1">100%</option>
                <option value="1.5">150%</option>
                <option value="2">200%</option>
              </select>
              <span className="hidden rounded-full border border-[var(--border)] bg-[var(--group)] px-2 py-0.5 font-mono text-[11px] text-[var(--label-2)] md:inline-flex">
                {project.aspectRatio}
              </span>
              <label
                title="BPM general del proyecto (afecta a todos los efectos y la rejilla)"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--group)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--label-2)] focus-within:border-white"
              >
                <input
                  type="number"
                  min={50}
                  max={240}
                  aria-label="BPM general del proyecto"
                  value={project.bpm}
                  onChange={(e) => updateProjectBpm(Number(e.target.value))}
                  className="w-8 bg-transparent text-right font-mono text-[11px] font-semibold text-white outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
                <span>BPM</span>
              </label>
            </div>
          </div>
        </section>

        {/* INSPECTOR DERECHO (Escritorio) */}
        <aside className="ed-inspector" aria-label="Inspector del clip">
          {inspectorElement()}
        </aside>
      </div>

      {/* LÍNEA DE TIEMPO */}
      <EditorTimeline
        project={project}
        isMobileView={isMobileView}
        headPx={headPx}
        pxPerSec={pxPerSec}
        timelineHeight={timelineHeight}
        canvasWidthPx={canvasWidthPx}
        rulerBars={rulerBars}
        playhead={playhead}
        totalDuration={totalDuration}
        selectedClipId={selectedClipId}
        selectedClipIds={selectedClipIds}
        tool={tool}
        magnet={magnet}
        rippleMagnet={rippleMagnet}
        linkage={linkage}
        hoverScrub={hoverScrub}
        snapGuideSec={snapGuideSec}
        dropTargetLane={dropTargetLane}
        dragHud={dragHud}
        isScrubbingPlayhead={isScrubbingPlayhead}
        timelineScrollRef={timelineScrollRef}
        playheadElRef={playheadElRef}
        playheadRef={playheadRef}
        onChangeTimelineHeight={setTimelineHeight}
        onOpenMediaQuick={handleOpenMediaQuick}
        onChangeTool={setTool}
        onToggleBladeTool={handleToggleBladeTool}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onOpenDatamoshStudio={handleOpenDatamoshStudio}
        onAddAdjustmentLayer={handleAddAdjustmentLayer}
        onFreezeFrame={handleFreezeFrame}
        onDuplicateSelected={handleDuplicateSelected}
        onDeleteSelected={handleDeleteSelected}
        onToggleMagnet={handleToggleMagnet}
        onToggleRippleMagnet={handleToggleRippleMagnet}
        onToggleLinkage={handleToggleLinkage}
        onToggleHoverScrub={handleToggleHoverScrub}
        onAddMarkerAtPlayhead={handleAddMarkerAtPlayhead}
        onRemoveMarker={handleRemoveMarker}
        onSeekToTime={handleSeekToTime}
        onClearInOut={handleClearInOut}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onAddVideoTrackLayer={handleAddVideoTrackLayer}
        onChangePxPerSec={setPxPerSec}
        onSelectClip={handleSelectClip}
        onSetSelection={handleSetSelection}
        onDropEffect={handleDropEffect}
        onDropText={handleDropText}
        onDropMedia={handleDropMedia}
        onPinchDown={handleTimelinePinchDown}
        onPinchMove={handleTimelinePinchMove}
        onPinchUp={handleTimelinePinchUp}
        onRulerSeek={handleRulerSeek}
        onStartClipDrag={startClipDrag}
        onStartPlayheadDrag={startPlayheadDrag}
        onToggleClipMuted={handleToggleClipMuted}
        onToggleLaneLock={handleToggleLaneLock}
        onToggleLaneHidden={handleToggleLaneHidden}
        onToggleLaneMuted={handleToggleLaneMuted}
        onContextMenuClip={handleContextMenuClip}
        onHoverScrubMove={handleHoverScrubMove}
      />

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
              {mobileSheet === "media" && mediaPanelElement()}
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
                  {mediaPanelElement("beats")}
                </div>
              )}
              {(mobileSheet === "text" ||
                mobileSheet === "adjust" ||
                mobileSheet === "speed" ||
                mobileSheet === "volume" ||
                mobileSheet === "format") &&
                inspectorElement(mobileSheet === "format")}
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
      <EditorExportModal
        open={exportModalOpen}
        onClose={handleCloseExportModal}
        project={project}
        totalDuration={totalDuration}
        exportRes={exportRes}
        onChangeExportRes={setExportRes}
        exportRangeOnly={exportRangeOnly}
        onChangeExportRangeOnly={setExportRangeOnly}
        exportVisualsMode={exportVisualsMode}
        onChangeExportVisualsMode={setExportVisualsMode}
        extraVisualBeats={extraVisualBeats}
        onAddVisualBeatFiles={handleAddVisualBeatFiles}
        onToggleVisualBeatTrack={handleToggleVisualBeatTrack}
        onChangeVisualBeatBpm={handleChangeVisualBeatBpm}
        onRemoveVisualBeat={handleRemoveVisualBeat}
        beatProjects={beatProjects}
        activeBeatProject={activeBeatProject}
        beatsLoading={beatsLoading}
        beatsError={beatsError}
        onBackToBeatProjects={handleBackToBeatProjects}
        onOpenBeatProject={handleOpenBeatProject}
        exportError={exportError}
        exportBatchDone={exportBatchDone}
        onStartExport={handleStartExport}
      />

      {/* MENÚ CONTEXTUAL CLIC DERECHO (estilo CapCut) */}
      {contextMenu &&
        (() => {
          const ctxClip = project.clips.find((c) => c.id === contextMenu.clipId);
          if (!ctxClip) return null;
          const runCtx = (fn: () => void) => {
            setContextMenu(null);
            fn();
          };
          return (
            <div
              className="ed-ctx-menu"
              style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
              onPointerDown={(e) => e.stopPropagation()}
              role="menu"
            >
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(handleSplitAtPlayhead)}>
                <span>Dividir en el cursor</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+B</span>
              </button>
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(handleDuplicateSelected)}>
                <span>Duplicar</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+D</span>
              </button>
              <div className="ed-ctx-sep" />
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(() => handleCopyClips(false))}>
                <span>Copiar</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+C</span>
              </button>
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(() => handleCopyClips(true))}>
                <span>Cortar</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+X</span>
              </button>
              <button
                type="button"
                disabled={clipboardClipsRef.current.length === 0}
                className="ed-ctx-item"
                onClick={() => runCtx(handlePasteClips)}
              >
                <span>Pegar en el cursor</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+V</span>
              </button>
              <div className="ed-ctx-sep" />
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(handleCopyAttributes)}>
                <span>Copiar atributos</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+Mayús+C</span>
              </button>
              <button
                type="button"
                disabled={!clipboardAttrsRef.current}
                className="ed-ctx-item"
                onClick={() => runCtx(handlePasteAttributes)}
              >
                <span>Pegar atributos</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+Mayús+V</span>
              </button>
              <div className="ed-ctx-sep" />
              <button
                type="button"
                className="ed-ctx-item"
                onClick={() => runCtx(() => handleToggleDisabled(ctxClip.id))}
              >
                <span>{ctxClip.disabled ? "Activar clip" : "Desactivar clip"}</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">V</span>
              </button>
              {ctxClip.track === "video" && (
                <>
                  <button type="button" className="ed-ctx-item" onClick={() => runCtx(handleFreezeFrame)}>
                    <span>Congelar fotograma (3s)</span>
                  </button>
                  <button
                    type="button"
                    className="ed-ctx-item"
                    onClick={() => runCtx(() => handleExtractAudio(ctxClip))}
                  >
                    <span>Extraer audio</span>
                    <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+Mayús+S</span>
                  </button>
                  <button
                    type="button"
                    className="ed-ctx-item"
                    onClick={() => runCtx(() => handleToggleClipMuted(ctxClip.id))}
                  >
                    <span>{ctxClip.muted ? "Activar sonido" : "Silenciar vídeo"}</span>
                  </button>
                </>
              )}
              <button type="button" className="ed-ctx-item" onClick={() => runCtx(handleToggleGroup)}>
                <span>{ctxClip.groupId ? "Desagrupar" : "Agrupar selección"}</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Ctrl+G</span>
              </button>
              <button
                type="button"
                className="ed-ctx-item"
                onClick={() => runCtx(() => handleToggleCompound(Boolean(ctxClip.compoundId)))}
              >
                <span>{ctxClip.compoundId ? "Deshacer clip compuesto" : "Crear clip compuesto"}</span>
                <span className="font-mono text-[10px] text-[var(--label-3)]">Alt+G</span>
              </button>
              <div className="ed-ctx-sep" />
              <button type="button" className="ed-ctx-item danger" onClick={() => runCtx(handleDeleteSelected)}>
                <span>Borrar</span>
                <span className="font-mono text-[10px]">Supr</span>
              </button>
            </div>
          );
        })()}

      {/* MODAL ATAJOS DE TECLADO (?) */}
      <Modal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        title="Atajos de teclado (estilo CapCut)"
        subtitle="Pulsa ? en cualquier momento para abrir o cerrar esta guía."
      >
        <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
          {CAPCUT_SHORTCUTS.map((group) => (
            <div key={group.group} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                {group.group}
              </h3>
              <div className="divide-y divide-[var(--separator)] rounded-[12px] border border-[var(--border)] bg-[var(--group)]">
                {group.items.map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]"
                  >
                    <span className="text-[var(--label-2)]">{item.desc}</span>
                    <kbd className="shrink-0 rounded-[6px] border border-[var(--border-hi)] bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-white">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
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
      {datamoshOpen && (
        <Suspense fallback={null}>
          <DatamoshLiveModal
            open={datamoshOpen}
            onClose={() => setDatamoshOpen(false)}
            onRecordedClip={(file) => {
              void handleImportFiles([file]);
            }}
          />
        </Suspense>
      )}
      {datamoshStudioOpen && (
        <Suspense fallback={null}>
          <DatamoshStudioModal
            open={datamoshStudioOpen}
            onClose={() => setDatamoshStudioOpen(false)}
            project={project}
            playhead={playhead}
            mediaBlobs={blobsRef.current}
            onInsertBakedClip={handleInsertBakedDatamoshClip}
          />
        </Suspense>
      )}
    </div>
  );
}

export default EditorWorkspacePage;
