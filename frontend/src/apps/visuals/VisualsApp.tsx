import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Trash2,
  Upload,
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
  getToken,
} from "../../lib/api";
import type { BeatProject, BeatTrack } from "../../lib/types";
import {
  CLIP_WAVE_PEAKS,
  GLOBAL_WAVE_PEAKS,
  buildMonoPcmFromBuffer,
  computeClipWaveformPeaks,
  computeGlobalWaveformPeaks,
  decodeBeatAudioBuffer,
  sampleClipWave,
  sampleStereoWindowAtTime,
  sampleTimeDomainAtTime,
} from "./audioAnalysis";
import {
  MINIMAL_COVER_PRESETS,
  SOLID_COVER_SWATCHES,
  buildPresetCoverImage,
  buildSolidColorCoverImage,
  type MinimalCoverPreset,
} from "./coverPresets";
import {
  ExportAbortError,
  SPECTRUM_BANDS,
  SPECTRUM_FFT_N,
  computeFftBinsAtTime,
  computeHighResSpectrumAtTime,
  exportAlwaysMp4,
  type StereoFrameWindow,
} from "./mp4Exporter";
import NewVisualScreen from "./NewVisualScreen";
import {
  NEUTRAL_PALETTE,
  applyAccentOverride,
  extractCoverPalette,
  type CoverPalette,
} from "./palette";
import {
  DEFAULT_TEMPLATE_ID,
  ORDERED_TEMPLATES,
  getTemplateDef,
} from "./templates/registry";
import {
  CANVAS_H,
  CANVAS_W,
  formatTimecodeShort,
  getInstagramGlyphImg,
  normalizeInstagramHandle,
  stripOwnBrandText,
  type ElementOffset,
  type LayoutElementId,
  type LayoutMap,
  type TemplateId,
  type VisualRenderState,
  type VisualTemplateDef,
} from "./templates/types";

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

type FontPresetId = "untitled" | "jetbrains" | "inter" | "space" | "plex" | "serif" | "system";
type ClipDuration = number;
type ExportFps = 30 | 60;
type ExportQuality = "fast" | "high";
/** 720x1280 = 44% de píxeles que 1080x1920: ~2,25x menos render+encode.
 *  Instagram recomprime la historia igual; 1080 queda como calidad alta. */
const EXPORT_SIZES: Record<ExportQuality, { w: number; h: number; label: string }> = {
  fast: { w: 720, h: 1280, label: "720×1280 rápida" },
  high: { w: 1080, h: 1920, label: "1080×1920 alta" },
};

const MIN_CLIP_SEC = 3;
const MAX_CLIP_SEC = 180;
const MONO_VISUAL_FONT = "'IBM Plex Mono', 'JetBrains Mono', ui-monospace, monospace";
const LAYOUT_STORAGE_KEY = "monchihub-visuals-layout-v1";

const FONT_PRESETS: { id: FontPresetId; label: string; family: string }[] = [
  { id: "untitled", label: "UntitledSans ★ Hub", family: "'UntitledSans', -apple-system, sans-serif" },
  { id: "jetbrains", label: "Mono (Onda)", family: "'JetBrains Mono', monospace" },
  { id: "inter", label: "Inter", family: "'Inter', -apple-system, sans-serif" },
  { id: "space", label: "Space Grotesk", family: "'Space Grotesk', sans-serif" },
  { id: "plex", label: "IBM Plex", family: "'IBM Plex Mono', monospace" },
  { id: "serif", label: "Editorial Serif", family: "'Instrument Serif', Georgia, serif" },
  { id: "system", label: "Sans del sistema", family: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
];

const LAYOUT_ELEMENTS: { id: LayoutElementId; label: string }[] = [
  { id: "title", label: "Título" },
  { id: "handle", label: "@handle" },
  { id: "cover", label: "Portada" },
  { id: "wave", label: "Onda" },
  { id: "timecode", label: "Minutero" },
  { id: "pill", label: "Píldora" },
  { id: "controls", label: "Controles" },
];

const ACCENT_PRESETS = [
  { id: "auto", label: "Portada", hex: "" },
  { id: "amber", label: "Ámbar", hex: "#E5B94C" },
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

const EMPTY_LAYOUT: LayoutMap = {};
const EMPTY_STRINGS: string[] = [];

export default function VisualsApp() {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [clipWavePeaks, setClipWavePeaks] = useState<number[]>([]);
  const [decodingPeaks, setDecodingPeaks] = useState(false);
  const [startOffset, setStartOffset] = useState(0);
  const [clipDuration, setClipDuration] = useState<ClipDuration>(30);
  const [exportFps, setExportFps] = useState<ExportFps>(30);
  const [exportQuality, setExportQuality] = useState<ExportQuality>("high");

  const [title, setTitle] = useState("MIDNIGHT SESSION");
  const [customArtist, setCustomArtist] = useState("");
  const [customProjectName, setCustomProjectName] = useState("");
  const [handle, setHandle] = useState("@808monchi");
  const [template, setTemplate] = useState<TemplateId>(DEFAULT_TEMPLATE_ID);
  const [desktopSettingsOpen, setDesktopSettingsOpen] = useState(false);
  const [desktopCoverMenuOpen, setDesktopCoverMenuOpen] = useState(false);
  const [coverImg, setCoverImg] = useState<HTMLImageElement | null>(null);
  const [activeCoverId, setActiveCoverId] = useState<string | null>(null);
  const [presetCoverUrl, setPresetCoverUrl] = useState<string | null>(null);
  const [basePalette, setBasePalette] = useState<CoverPalette>(NEUTRAL_PALETTE);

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
    FONT_PRESETS.find((f) => f.id === fontPreset)?.family || "'UntitledSans', -apple-system, sans-serif";

  const activePalette = useMemo(
    () => applyAccentOverride(basePalette, customAccent),
    [basePalette, customAccent]
  );

  const activeTemplateDef = useMemo(() => getTemplateDef(template), [template]);

  const location = useLocation();
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  const [isMuted, setIsMuted] = useState(false);
  const mobilePlayheadRef = useRef<HTMLDivElement | null>(null);
  const audioDurationRef = useRef(audioDuration);
  audioDurationRef.current = audioDuration;
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [hasSession, setHasSession] = useState<boolean>(() => Boolean(getToken()));
  const [presetCollaborators, setPresetCollaborators] = useState<string[]>([]);
  const [presetBpm, setPresetBpm] = useState<number | null>(null);
  const [presetKey, setPresetKey] = useState<string | null>(null);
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
  const [exportEtaLabel, setExportEtaLabel] = useState("");
  const [exportPreviewUrl, setExportPreviewUrl] = useState<string | null>(null);
  const [exportedVideo, setExportedVideo] = useState<{
    file: File;
    blob: Blob;
    filename: string;
    summary: string;
  } | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [exportNote, setExportNote] = useState<{ tone: "success" | "error"; text: string } | null>(
    null
  );
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportStartMsRef = useRef<number>(0);
  const exportProgressRef = useRef<number>(0);
  const exportSamplesRef = useRef<{ t: number; pct: number }[]>([]);

  // Cuenta atrás por ritmo RECIENTE (ventana 5 s), no extrapolando desde el
  // arranque: la fórmula anterior (elapsed/pct) incluía el decode y con el
  // progreso casi parado la estimación crecía sola de 3 a 10 minutos.
  useEffect(() => {
    if (!isExporting) return;
    const id = window.setInterval(() => {
      const pct = exportProgressRef.current;
      const now = performance.now();
      if (pct >= 99) {
        setExportEtaLabel("Verificando audio AAC…");
        return;
      }
      const samples = exportSamplesRef.current.filter((x) => now - x.t <= 5000);
      exportSamplesRef.current = samples;
      if (pct < 10 || samples.length < 2) {
        setExportEtaLabel("Estimando tiempo restante…");
        return;
      }
      const first = samples[0];
      const last = samples[samples.length - 1];
      const ratePctPerSec = (last.pct - first.pct) / Math.max(0.001, (last.t - first.t) / 1000);
      if (!(ratePctPerSec > 0.01)) {
        setExportEtaLabel("Codificando… (ritmo muy bajo, prueba 720 rápida)");
        return;
      }
      const remSec = Math.min(3599, Math.max(1, Math.round((100 - pct) / ratePctPerSec)));
      const mm = String(Math.floor(remSec / 60)).padStart(2, "0");
      const ss = String(remSec % 60).padStart(2, "0");
      setExportEtaLabel(`${mm}:${ss} restantes`);
    }, 250);
    return () => window.clearInterval(id);
  }, [isExporting]);

  // Posiciones personalizadas de los elementos del lienzo 9:16 por plantilla y beat
  const [layoutByKey, setLayoutByKey] = useState<Record<string, LayoutMap>>(() => {
    try {
      const parsed: unknown = JSON.parse(
        window.localStorage.getItem(LAYOUT_STORAGE_KEY) || "{}"
      );
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const clean: Record<string, LayoutMap> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!value || typeof value !== "object" || Array.isArray(value)) continue;
        const map: LayoutMap = {};
        for (const [el, off] of Object.entries(value as Record<string, unknown>)) {
          if (!off || typeof off !== "object") continue;
          const { x, y } = off as { x?: unknown; y?: unknown };
          const nx = typeof x === "number" && Number.isFinite(x) ? Math.max(-500, Math.min(500, x)) : 0;
          const ny = typeof y === "number" && Number.isFinite(y) ? Math.max(-800, Math.min(800, y)) : 0;
          map[el as LayoutElementId] = { x: nx, y: ny };
        }
        clean[key] = map;
      }
      return clean;
    } catch {
      return {};
    }
  });
  const layoutKey = `${template}::${selectedTrackId || selectedProjectId || "libre"}`;
  const layout: LayoutMap = layoutByKey[layoutKey] ?? EMPTY_LAYOUT;
  const layoutOff = useCallback(
    (el: LayoutElementId): ElementOffset => layout[el] || { x: 0, y: 0 },
    [layout]
  );
  const [moveMode, setMoveMode] = useState(false);
  const [selectedLayoutEl, setSelectedLayoutEl] = useState<LayoutElementId>("title");

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layoutByKey));
    } catch {
      /* almacenamiento no disponible */
    }
  }, [layoutByKey]);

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
  const decodedAudioRef = useRef<AudioBuffer | null>(null);
  const decodedMonoPcmRef = useRef<Float32Array | null>(null);
  const fftReRef = useRef<Float32Array>(new Float32Array(256));
  const fftImRef = useRef<Float32Array>(new Float32Array(256));
  const specReRef = useRef<Float32Array>(new Float32Array(SPECTRUM_FFT_N));
  const specImRef = useRef<Float32Array>(new Float32Array(SPECTRUM_FFT_N));
  const liveSpectrumRef = useRef<Float32Array>(new Float32Array(SPECTRUM_BANDS));
  const liveBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(128));
  const liveTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));
  const idleTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));
  const stereoLRef = useRef<Float32Array>(new Float32Array(64));
  const stereoRRef = useRef<Float32Array>(new Float32Array(64));
  const draggingWaveRef = useRef(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const drawFrameRef = useRef<
    (
      timeSec: number,
      customBins?: Uint8Array,
      customTimeDomain?: Float32Array,
      customStereo?: StereoFrameWindow,
      isExportFrame?: boolean,
      targetCanvas?: HTMLCanvasElement,
      customSpectrum?: Float32Array
    ) => void
  >(() => {});
  const startOffsetRef = useRef(startOffset);
  const clipDurationRef = useRef(clipDuration);
  const audioUrlRef = useRef<string | null>(audioUrl);
  const loadedPresetTrackRef = useRef<string | null>(null);
  startOffsetRef.current = startOffset;
  clipDurationRef.current = clipDuration;
  audioUrlRef.current = audioUrl;

  // Recalcula la onda exacta del tramo (320 picos estéreo, < 1.5 ms) al mover recorte
  useEffect(() => {
    const buf = decodedAudioRef.current;
    if (buf) {
      setClipWavePeaks(
        computeClipWaveformPeaks(buf, startOffset, clipDuration, CLIP_WAVE_PEAKS)
      );
    } else if (waveformPeaks.length > 0) {
      setClipWavePeaks(
        sampleClipWave(waveformPeaks, startOffset, clipDuration, audioDuration, CLIP_WAVE_PEAKS)
      );
    } else {
      setClipWavePeaks([]);
    }
  }, [audioDuration, clipDuration, startOffset, waveformPeaks]);

  const handleAudioSelect = useCallback((file: File | undefined, customTitle?: string) => {
    if (!file) return;
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(file);
    decodedAudioRef.current = null;
    decodedMonoPcmRef.current = null;
    setAudioFile(file);
    setAudioUrl(url);
    setTitle(customTitle || file.name.replace(/\.[^.]+$/, ""));
    setStartOffset(0);
    setWaveformPeaks([]);
    setClipWavePeaks([]);
    setDecodingPeaks(true);
    void decodeBeatAudioBuffer(file)
      .then((buf) => {
        decodedAudioRef.current = buf;
        decodedMonoPcmRef.current = buildMonoPcmFromBuffer(buf);
        const globalPeaks = computeGlobalWaveformPeaks(buf, GLOBAL_WAVE_PEAKS);
        setWaveformPeaks(globalPeaks);
        setClipWavePeaks(
          computeClipWaveformPeaks(buf, 0, clipDurationRef.current, CLIP_WAVE_PEAKS)
        );
      })
      .catch(() => {
        decodedAudioRef.current = null;
        decodedMonoPcmRef.current = null;
        setWaveformPeaks([]);
        setClipWavePeaks([]);
      })
      .finally(() => setDecodingPeaks(false));
  }, []);

  function applyLoadedCover(img: HTMLImageElement, cacheKey: string) {
    setBasePalette(extractCoverPalette(img, cacheKey));
    // Si la foto es enorme (p.ej. 12MP del carrete del iPhone), pre-escalarla una sola vez
    // a 840x840 reduce memoria GPU 18x y evita downsampling pesado en cada frame.
    const maxDim = Math.max(img.naturalWidth, img.naturalHeight);
    if (maxDim > 960) {
      try {
        const target = 840;
        const c = document.createElement("canvas");
        c.width = target;
        c.height = target;
        const cctx = c.getContext("2d");
        if (cctx) {
          const s = Math.max(target / img.naturalWidth, target / img.naturalHeight);
          const dw = img.naturalWidth * s;
          const dh = img.naturalHeight * s;
          cctx.drawImage(img, (target - dw) / 2, (target - dh) / 2, dw, dh);
          c.toBlob(
            (blob) => {
              if (!blob) {
                setCoverImg(img);
                return;
              }
              const fastUrl = URL.createObjectURL(blob);
              const fastImg = new Image();
              fastImg.onload = () => {
                setCoverImg(fastImg);
              };
              fastImg.onerror = () => {
                URL.revokeObjectURL(fastUrl);
                setCoverImg(img);
              };
              fastImg.src = fastUrl;
            },
            "image/jpeg",
            0.9
          );
          return;
        }
      } catch {
        /* fallback a imagen original */
      }
    }
    setCoverImg(img);
  }

  function handleCoverSelect(file: File | undefined) {
    if (!file) return;
    const imgUrl = URL.createObjectURL(file);
    const cacheKey = `file:${file.name}:${file.size}:${file.lastModified}`;
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(imgUrl);
      setActiveCoverId("upload");
      applyLoadedCover(img, cacheKey);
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
        setActiveCoverId("project");
        applyLoadedCover(img, coverUrl);
      };
      img.onerror = () => URL.revokeObjectURL(objUrl);
      img.src = objUrl;
    } catch {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        setActiveCoverId("project");
        applyLoadedCover(img, coverUrl);
      };
      img.src = coverUrl;
    }
  }, []);

  const handleSelectPresetCover = useCallback((preset: MinimalCoverPreset) => {
    void buildPresetCoverImage(preset)
      .then((img) => {
        setActiveCoverId(`preset:${preset.id}`);
        applyLoadedCover(img, `preset:${preset.id}`);
      })
      .catch(() => undefined);
  }, []);

  const handleSelectSolidCover = useCallback((hex: string) => {
    const cleanHex = hex.toUpperCase();
    void buildSolidColorCoverImage(cleanHex)
      .then((img) => {
        setActiveCoverId(`solid:${cleanHex}`);
        applyLoadedCover(img, `solid:${cleanHex}`);
      })
      .catch(() => undefined);
  }, []);

  const handleClearCover = useCallback(() => {
    setCoverImg(null);
    setActiveCoverId(null);
    setBasePalette(NEUTRAL_PALETTE);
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
      setPresetCoverUrl(preset.coverUrl ?? null);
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

  const loadSessionData = useCallback(() => {
    if (!getToken()) {
      setHasSession(false);
      setBeatProjects([]);
      return;
    }
    setHasSession(true);
    void fetchCurrentUser()
      .then((user) => {
        const author = normalizeInstagramHandle(user.instagram_handle);
        if (!author) return;
        setAuthorInstagram(author);
        setHandle((prev) =>
          prev.trim() === "@monchihub" || prev.trim() === "@808monchi" ? `@${author}` : prev
        );
      })
      .catch(() => {
        /* sin sesión/perfil */
      });
    void fetchBeatProjects()
      .then((res) => {
        setBeatProjects(res.items);
        if (res.items.length > 0) {
          setSelectedProjectId((prev) => prev || res.items[0].id);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const glyph = getInstagramGlyphImg();
    if (!glyph.complete) glyph.onload = () => drawFrameRef.current(0);
    loadSessionData();
    const onAuthSuccess = () => loadSessionData();
    const onUnauthorized = () => {
      setHasSession(false);
      setBeatProjects([]);
      setProjectTracks([]);
    };
    window.addEventListener("studiohub:auth-success", onAuthSuccess);
    window.addEventListener("studiohub:unauthorized", onUnauthorized);
    return () => {
      window.removeEventListener("studiohub:auth-success", onAuthSuccess);
      window.removeEventListener("studiohub:unauthorized", onUnauthorized);
    };
  }, [loadSessionData]);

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

  const selectedBeatProject = beatProjects.find((p) => p.id === selectedProjectId);
  const selectedBeatTrack = projectTracks.find((t) => t.id === selectedTrackId);
  const projectCoverUrl = selectedBeatProject?.cover_url || presetCoverUrl || null;
  const beatBpm = selectedBeatTrack?.bpm ?? presetBpm ?? null;
  const beatKey = selectedBeatTrack?.musical_key ?? presetKey ?? null;

  const handleUseProjectCover = useCallback(() => {
    if (!projectCoverUrl) return;
    void loadRemoteCover(projectCoverUrl);
  }, [loadRemoteCover, projectCoverUrl]);

  const signatureHandle = normalizeInstagramHandle(handle);
  const effectiveAuthorInstagram =
    authorInstagram ||
    (signatureHandle && signatureHandle.toLowerCase() !== "monchihub" ? signatureHandle : "");
  const collaboratorsInstagram = selectedBeatTrack
    ? selectedBeatTrack.collaborators_instagram ?? EMPTY_STRINGS
    : presetCollaborators;
  const instagramHandles = useMemo(
    () =>
      [
        ...new Map(
          [effectiveAuthorInstagram, ...collaboratorsInstagram]
            .map((h) => normalizeInstagramHandle(h))
            .filter(Boolean)
            .map((h) => [h.toLowerCase(), h] as const)
        ).values(),
      ].slice(0, 5),
    [collaboratorsInstagram, effectiveAuthorInstagram]
  );

  // Toggle «Marca 808monchi»: apagado quita al autor de pastillas/marca en
  // todas las plantillas (preview y export usan el mismo renderState);
  // los colaboradores se quedan.
  const brandInstagramHandles = useMemo(
    () =>
      showWatermark
        ? instagramHandles
        : instagramHandles.filter(
            (h) =>
              h.toLowerCase() !== effectiveAuthorInstagram.toLowerCase() &&
              h.toLowerCase() !== signatureHandle.toLowerCase()
          ),
    [showWatermark, instagramHandles, effectiveAuthorInstagram, signatureHandle]
  );

  const showLooseHandle =
    showWatermark &&
    !(
      effectiveAuthorInstagram &&
      signatureHandle.toLowerCase() === effectiveAuthorInstagram.toLowerCase()
    );

  const [renderVersion, setRenderVersion] = useState(0);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.muted = isMuted;
    }
  }, [isMuted, audioUrl]);

  const renderTemplateToContext = useCallback(
    (
      tpl: VisualTemplateDef,
      ctx: CanvasRenderingContext2D,
      _width: number,
      _height: number,
      timeSec: number,
      isPreviewPausedFlag: boolean,
      customBins?: Uint8Array,
      customTimeDomain?: Float32Array,
      customStereo?: StereoFrameWindow,
      isExportFrame = false,
      customSpectrum?: Float32Array
    ) => {
      const absSec = startOffset + Math.max(0, timeSec);
      const decoded = decodedAudioRef.current;
      const monoPcm = decodedMonoPcmRef.current;

      // Time-domain determinista desde PCM (preview = export)
      let timeSamples: Float32Array;
      if (customTimeDomain) {
        timeSamples = customTimeDomain;
      } else if (decoded && (isExportFrame || !isPreviewPausedFlag || audioFile)) {
        timeSamples = sampleTimeDomainAtTime(decoded, absSec, liveTdRef.current);
      } else {
        const idle = idleTdRef.current;
        for (let i = 0; i < idle.length; i++) {
          idle[i] = Math.sin((i / idle.length) * Math.PI * 16 + timeSec * 4) * 0.24;
        }
        timeSamples = idle;
      }

      // FFT-256 compartida + analizador espectral FFT-2048 (64 bandas log 40Hz..14kHz)
      let bins: Uint8Array;
      if (customBins) {
        bins = customBins;
      } else if (tpl.needsFft && decoded && monoPcm) {
        bins = computeFftBinsAtTime(
          monoPcm,
          decoded.sampleRate,
          absSec,
          fftReRef.current,
          fftImRef.current,
          liveBinsRef.current
        );
      } else {
        bins = liveBinsRef.current;
      }

      let spectrumBands: Float32Array | undefined = customSpectrum;
      if (!spectrumBands && tpl.needsFft && decoded && monoPcm) {
        spectrumBands = computeHighResSpectrumAtTime(
          monoPcm,
          decoded.sampleRate,
          absSec,
          specReRef.current,
          specImRef.current,
          liveSpectrumRef.current
        );
      }

      // Ventana estéreo L/R para campo estéreo (vvault-09)
      let stereoLeft: Float32Array | undefined = customStereo?.l;
      let stereoRight: Float32Array | undefined = customStereo?.r;
      if (!customStereo && tpl.needsStereo && decoded) {
        const st = sampleStereoWindowAtTime(decoded, absSec, stereoLRef.current, stereoRRef.current);
        stereoLeft = st.l;
        stereoRight = st.r;
      }

      const renderState: VisualRenderState = {
        elapsedSec: Math.max(0, timeSec),
        startOffset,
        clipDuration,
        audioDuration,
        isPreviewPaused: isPreviewPausedFlag,
        isExport: isExportFrame,
        title,
        // Marca apagada también quita al autor como «artista» por defecto
        // (vvault-01/08, untitled-01 lo pintaban igual); el colaborador ya
        // sale en su pastilla/marca, no duplicarlo como artista.
        artist: stripOwnBrandText(
          customArtist.trim() || (effectiveAuthorInstagram ? `@${effectiveAuthorInstagram}` : handle),
          showWatermark,
          [effectiveAuthorInstagram, signatureHandle],
          ""
        ),
        projectName: customProjectName.trim() || selectedBeatProject?.title || title,
        handle: stripOwnBrandText(
          handle,
          showWatermark,
          [effectiveAuthorInstagram, signatureHandle],
          brandInstagramHandles[0] ?? ""
        ),
        instagramHandles: brandInstagramHandles,
        showLooseHandle,
        showWatermark,
        showTimecode,
        showCoverInWave,
        activeFont,
        monoFont: MONO_VISUAL_FONT,
        bpm: beatBpm,
        musicalKey: beatKey,
        coverImg,
        palette: activePalette,
        customAccent,
        customBg,
        intensity,
        strokeScale,
        clipWavePeaks,
        bins,
        spectrumBands,
        timeDomain: timeSamples,
        stereoLeft,
        stereoRight,
        layoutOff,
      };

      ctx.save();
      tpl.draw(ctx, renderState);
      ctx.restore();
    },
    [
      activeFont,
      activePalette,
      audioDuration,
      audioFile,
      beatBpm,
      beatKey,
      clipDuration,
      clipWavePeaks,
      coverImg,
      customAccent,
      customArtist,
      customBg,
      customProjectName,
      effectiveAuthorInstagram,
      handle,
      brandInstagramHandles,
      intensity,
      layoutOff,
      selectedBeatProject?.title,
      showCoverInWave,
      showLooseHandle,
      showTimecode,
      showWatermark,
      signatureHandle,
      startOffset,
      strokeScale,
      title,
    ]
  );

  // Notifica a las tarjetas vecinas del carrusel móvil cuando cambia contenido o estilo
  useEffect(() => {
    setRenderVersion((v) => v + 1);
  }, [renderTemplateToContext]);

  const drawFrame = useCallback(
    (
      timeSec: number,
      customBins?: Uint8Array,
      customTimeDomain?: Float32Array,
      customStereo?: StereoFrameWindow,
      isExportFrame = false,
      targetCanvas?: HTMLCanvasElement,
      customSpectrum?: Float32Array
    ) => {
      const canvas = targetCanvas ?? canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const tpl = getTemplateDef(template);
      // Las plantillas dibujan en coordenadas 1080x1920; al exportar a
      // 720x1280 se escala el contexto y el rasterizado es a 720 de verdad
      // (44% de píxeles), no un 1080 reescalado al final.
      ctx.save();
      if (canvas.width !== CANVAS_W || canvas.height !== CANVAS_H) {
        ctx.setTransform(canvas.width / CANVAS_W, 0, 0, canvas.height / CANVAS_H, 0, 0);
      }
      renderTemplateToContext(
        tpl,
        ctx,
        CANVAS_W,
        CANVAS_H,
        timeSec,
        !isExportFrame && !isPreviewing,
        customBins,
        customTimeDomain,
        customStereo,
        isExportFrame,
        customSpectrum
      );
      ctx.restore();
    },
    [isPreviewing, renderTemplateToContext, template]
  );

  drawFrameRef.current = drawFrame;

  useEffect(() => {
    if (!isPreviewing && !isMobileRef.current) {
      drawFrame(0);
    }
  }, [drawFrame, isPreviewing]);

  // Al volver de segundo plano iOS puede haber purgado los canvas: repintar.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      setRenderVersion((v) => v + 1);
      if (!isPreviewing && !isMobileRef.current) drawFrame(0);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [drawFrame, isPreviewing]);

  function syncPlayheadDom(elapsedSec: number) {
    const el = mobilePlayheadRef.current;
    const total = audioDurationRef.current;
    if (!el || total <= 0) return;
    const pct = Math.max(0, Math.min(100, ((startOffsetRef.current + elapsedSec) / total) * 100));
    el.style.left = `${pct.toFixed(2)}%`;
  }

  function stopPlayback() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioElRef.current?.pause();
    setIsPreviewing(false);
    syncPlayheadDom(0);
  }

  async function togglePreview() {
    if (!audioElRef.current || !audioUrl) return;
    if (isPreviewing) {
      stopPlayback();
      return;
    }

    // No crear MediaElementAudioSourceNode durante la previsualización (el visual lee PCM
    // determinista y evitar WebAudio en preview mejora la latencia y estabilidad en iOS).
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume().catch(() => undefined);
    }

    audioElRef.current.muted = isMuted;
    audioElRef.current.currentTime = startOffsetRef.current;
    await audioElRef.current.play();
    setIsPreviewing(true);
    syncPlayheadDom(0);

    let lastDrawMs = 0;
    const tick = () => {
      if (!audioElRef.current) return;
      const elapsed = audioElRef.current.currentTime - startOffsetRef.current;
      if (elapsed >= clipDurationRef.current || audioElRef.current.ended) {
        if (isMobileRef.current) {
          audioElRef.current.currentTime = startOffsetRef.current;
          void audioElRef.current.play().catch(() => undefined);
          syncPlayheadDom(0);
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        stopPlayback();
        return;
      }
      syncPlayheadDom(elapsed);
      // Cap a 30 fps: el monitor de escritorio dibuja 1080x1920 por frame.
      const nowMs = performance.now();
      if (!isMobileRef.current && nowMs - lastDrawMs >= 1000 / 30) {
        lastDrawMs = nowMs;
        drawFrameRef.current(elapsed);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  function triggerMp4Download(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function cancelExport() {
    // No anular el ref aquí: el finally de exportReelVideo lo limpia cuando
    // la cancelación realmente termina en el motor.
    exportAbortRef.current?.abort();
  }

  async function shareExportedToInstagram() {
    if (!exportedVideo) return;
    setShareFeedback(null);

    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };

    const shareData: ShareData = {
      files: [exportedVideo.file],
      title: title || "Nuevo visual",
    };

    if (typeof nav.share === "function" && (!nav.canShare || nav.canShare(shareData))) {
      try {
        await nav.share(shareData);
        setShareFeedback("Listo. Elige Instagram → Historia para publicar.");
        return;
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        if (isAbort) {
          triggerMp4Download(exportedVideo.blob, exportedVideo.filename);
          setShareFeedback("Guardado. Súbelo desde tu galería a Historia.");
          return;
        }
      }
    }

    triggerMp4Download(exportedVideo.blob, exportedVideo.filename);
    setShareFeedback("Guardado. Súbelo desde tu galería a Historia.");
  }

  async function exportReelVideo() {
    if (!canvasRef.current || !audioElRef.current || !audioFile) return;
    try {
      const nav = navigator as Navigator & {
        audioSession?: { type: string };
      };
      if (nav.audioSession) nav.audioSession.type = "playback";
    } catch {
      /* sin efecto fuera de iOS 17+ */
    }
    const primedGraph = ensureAudioGraph();
    if (primedGraph && primedGraph.ctx.state === "suspended") {
      void primedGraph.ctx.resume().catch(() => undefined);
    }
    stopPlayback();

    // Capturar el frame congelado representativo para la pantalla Exporting estilo untitled
    drawFrame(Math.min(clipDuration * 0.38, 1.5), undefined, undefined, undefined, true);
    try {
      setExportPreviewUrl(canvasRef.current.toDataURL("image/jpeg", 0.72));
    } catch {
      setExportPreviewUrl(null);
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    exportStartMsRef.current = performance.now();

    setExportedVideo(null);
    setShareFeedback(null);
    setExportNote(null);
    setIsExporting(true);
    exportProgressRef.current = 0;
    exportSamplesRef.current = [];
    setExportProgress(0);
    setExportEtaLabel("Estimando tiempo restante…");
    setExportStage("Inicializando motor MP4...");

    try {
      const tpl = getTemplateDef(template);
      const needsFft = tpl.needsFft;
      const size = EXPORT_SIZES[exportQuality];
      const exportCanvas = document.createElement("canvas");
      exportCanvas.width = size.w;
      exportCanvas.height = size.h;
      // Bitrates HD para degradados limpios, halos Apple Music y texto sin artefactos
      const videoBitrate =
        exportQuality === "fast"
          ? exportFps === 60
            ? 7_500_000
            : 5_500_000
          : exportFps === 60
            ? 12_000_000
            : 8_500_000;

      const { blob, engine, audio, attempts } = await exportAlwaysMp4(
        {
          canvas: exportCanvas,
          audioFile,
          predecodedAudioBuffer: decodedAudioRef.current,
          startOffset,
          clipDuration,
          fps: exportFps,
          videoBitrate,
          needsFft,
          needsStereo: tpl.needsStereo,
          signal: controller.signal,
          renderFrame: (elapsed, customBins, customTimeDomain, customStereo, customSpectrum) =>
            drawFrame(
              elapsed,
              customBins,
              customTimeDomain,
              customStereo,
              true,
              exportCanvas,
              customSpectrum
            ),
          onProgress: (pct, stage) => {
            exportProgressRef.current = pct;
            exportSamplesRef.current.push({ t: performance.now(), pct });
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

      const filename = `${title.toLowerCase().replace(/[^a-z0-9]+/gi, "_") || "visual"}_9x16.mp4`;

      if (attempts.length > 0) {
        console.warn("[Visuales] motores descartados:", attempts);
      }
      const engineLabel =
        engine === "webcodecs"
          ? "WebCodecs"
          : engine === "webcodecs-video+ffmpeg-audio"
            ? "WebCodecs vídeo + AAC"
            : engine === "mediarecorder-mp4"
              ? "grabación MP4 nativa"
              : "ffmpeg.wasm";
      const audioLabel = audio.ascSampleRate
        ? `audio AAC ${Math.round(audio.ascSampleRate / 100) / 10} kHz ${
            audio.ascChannels === 1 ? "mono" : "estéreo"
          } verificado`
        : "audio AAC verificado";
      const summary = `MP4 ${size.w}×${size.h} · ${exportFps} FPS · ${(blob.size / (1024 * 1024)).toFixed(1)} MB · ${engineLabel} · ${audioLabel}`;

      if (isMobileRef.current) {
        const mp4File = new File([blob], filename, { type: "video/mp4" });
        setExportedVideo({ file: mp4File, blob, filename, summary });
      } else {
        triggerMp4Download(blob, filename);
        setExportNote({
          tone: "success",
          text: `Vídeo exportado en .mp4 (${summary}).`,
        });
      }
    } catch (err) {
      if (err instanceof ExportAbortError) {
        setExportedVideo(null);
        setExportPreviewUrl(null);
      } else {
        setExportNote({
          tone: "error",
          text: `No se pudo crear el vídeo: ${err instanceof Error ? err.message : "error inesperado"}`,
        });
      }
    } finally {
      exportAbortRef.current = null;
      setIsExporting(false);
      setExportStage("");
      setExportEtaLabel("");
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
      const currentEnd = Math.min(audioDuration, startOffsetRef.current + clipDurationRef.current);
      const minStart = Math.max(0, currentEnd - MAX_CLIP_SEC);
      const maxStart = Math.max(0, currentEnd - MIN_CLIP_SEC);
      const nextStart = Math.max(minStart, Math.min(maxStart, pointerSec));
      const nextDur = Math.max(MIN_CLIP_SEC, Math.round((currentEnd - nextStart) * 2) / 2);
      if (nextStart === startOffsetRef.current && nextDur === clipDurationRef.current) return;
      setStartOffset(nextStart);
      setClipDuration(nextDur);
      if (isPreviewing && audioElRef.current) {
        audioElRef.current.currentTime = nextStart;
      }
      return;
    }

    if (mode === "end") {
      const minEnd = Math.min(audioDuration, startOffsetRef.current + MIN_CLIP_SEC);
      const maxEnd = Math.min(audioDuration, startOffsetRef.current + MAX_CLIP_SEC);
      const nextEnd = Math.max(minEnd, Math.min(maxEnd, pointerSec));
      const nextDur = Math.max(MIN_CLIP_SEC, Math.round((nextEnd - startOffsetRef.current) * 2) / 2);
      if (nextDur === clipDurationRef.current) return;
      setClipDuration(nextDur);
      return;
    }

    const maxStart = Math.max(0, audioDuration - Math.min(clipDurationRef.current, audioDuration));
    const next = Math.max(0, Math.min(maxStart, pointerSec));
    if (next === startOffsetRef.current) return;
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

  // --- Mover elementos: etiquetas arrastrables sobre el lienzo 9:16 ---
  const layoutAnchors = activeTemplateDef.anchors;
  const layoutHandles = moveMode ? (
    <div className="pointer-events-none absolute inset-0 z-20">
      {(Object.keys(layoutAnchors) as LayoutElementId[]).map((elId) => {
        const anchor = layoutAnchors[elId];
        if (!anchor) return null;
        if (elId === "handle" && !showLooseHandle) return null;
        if (elId === "timecode" && !showTimecode) return null;
        if (elId === "cover" && activeTemplateDef.supportsCoverToggle && !(showCoverInWave && coverImg)) {
          return null;
        }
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
                ? "border-white bg-white text-black"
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
              ? "bg-white text-black"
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

  // Muestreo compacto (84 barras) para dibujar el scrubber DOM sin 480 nodos span
  const scrubberBars = useMemo(() => {
    if (waveformPeaks.length === 0) {
      return Array.from({ length: 84 }, (_, i) => 0.2 + 0.4 * Math.abs(Math.sin(i * 0.45)));
    }
    const target = 84;
    const out = new Array<number>(target);
    const step = waveformPeaks.length / target;
    for (let i = 0; i < target; i++) {
      const s = Math.floor(i * step);
      const e = Math.min(waveformPeaks.length, Math.max(s + 1, Math.floor((i + 1) * step)));
      let mx = 0;
      for (let j = s; j < e; j++) {
        if (waveformPeaks[j] > mx) mx = waveformPeaks[j];
      }
      out[i] = mx;
    }
    return out;
  }, [waveformPeaks]);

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
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.currentTarget.value = "";
          if (f) handleAudioSelect(f);
        }}
      />
      <input
        id="visuals-cover-input"
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.currentTarget.value = "";
          if (f) handleCoverSelect(f);
        }}
      />

      {isMobile ? (
        <>
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="hidden"
            aria-hidden="true"
          />
          <NewVisualScreen
            templates={ORDERED_TEMPLATES}
            activeTemplateId={template}
            onSelectTemplate={setTemplate}
            renderTemplateToContext={renderTemplateToContext}
            renderVersion={renderVersion}
            audioFile={audioFile}
            audioUrl={audioUrl}
            audioDuration={audioDuration}
            audioElRef={audioElRef}
            isPreviewing={isPreviewing}
            isMuted={isMuted}
            onToggleMute={() => setIsMuted((m) => !m)}
            onTogglePreview={() => void togglePreview()}
            onClose={() => {
              cancelExport();
              stopPlayback();
              // navigate(-1) no hace nada si se entró directo a /visuals
              // (recarga, PWA o enlace): salir siempre al hub.
              navigate("/");
            }}
            onPickAudioFile={(f) => handleAudioSelect(f)}
            startOffset={startOffset}
            clipDuration={clipDuration}
            endSec={endSec}
            startPct={startPct}
            windowWidthPct={windowWidthPct}
            playheadRef={mobilePlayheadRef}
            scrubberBars={scrubberBars}
            decodingPeaks={decodingPeaks}
            onSelectClipDuration={setClipDuration}
            onTrimPointerDown={(e, mode) => {
              if (!audioDuration) return;
              dragModeRef.current = mode;
              draggingWaveRef.current = true;
              mobileWaveRef.current?.setPointerCapture(e.pointerId);
              if (mode === "move" && mobileWaveRef.current) {
                updateRangeFromPointer(e.clientX, mobileWaveRef.current, "move");
              }
            }}
            onTrimPointerMove={(e) => {
              if (!draggingWaveRef.current || !audioDuration || !mobileWaveRef.current) return;
              updateRangeFromPointer(e.clientX, mobileWaveRef.current);
            }}
            onTrimPointerUp={(e) => {
              draggingWaveRef.current = false;
              if (mobileWaveRef.current?.hasPointerCapture(e.pointerId)) {
                mobileWaveRef.current.releasePointerCapture(e.pointerId);
              }
            }}
            waveContainerRef={mobileWaveRef}
            beatProjects={beatProjects}
            hasSession={hasSession}
            onRequestLogin={() => window.dispatchEvent(new CustomEvent("studiohub:auth-required"))}
            selectedProjectId={selectedProjectId}
            onSelectProjectId={setSelectedProjectId}
            projectTracks={projectTracks}
            selectedTrackId={selectedTrackId}
            onSelectTrackId={setSelectedTrackId}
            loadingBeatSource={loadingBeatSource}
            beatSourceError={beatSourceError}
            onLoadBeatPreset={(preset) => void loadBeatPreset(preset)}
            coverImg={coverImg}
            activeCoverId={activeCoverId}
            projectCoverUrl={projectCoverUrl}
            activePalette={activePalette}
            onPickCoverFile={(f) => handleCoverSelect(f)}
            onSelectPresetCover={handleSelectPresetCover}
            onSelectSolidCover={handleSelectSolidCover}
            onUseProjectCover={handleUseProjectCover}
            onClearCover={handleClearCover}
            title={title}
            onChangeTitle={setTitle}
            artistName={customArtist}
            onChangeArtistName={setCustomArtist}
            projectName={customProjectName}
            onChangeProjectName={setCustomProjectName}
            handle={handle}
            onChangeHandle={setHandle}
            fontPreset={fontPreset}
            fontPresets={FONT_PRESETS}
            onChangeFontPreset={(id) => setFontPreset(id as FontPresetId)}
            customAccent={customAccent}
            accentPresets={ACCENT_PRESETS}
            onChangeCustomAccent={setCustomAccent}
            customBg={customBg}
            bgPresets={BG_PRESETS}
            onChangeCustomBg={setCustomBg}
            intensity={intensity}
            onChangeIntensity={setIntensity}
            strokeScale={strokeScale}
            onChangeStrokeScale={setStrokeScale}
            exportFps={exportFps}
            onChangeExportFps={setExportFps}
            exportQuality={exportQuality}
            onChangeExportQuality={setExportQuality}
            showTimecode={showTimecode}
            onChangeShowTimecode={setShowTimecode}
            showWatermark={showWatermark}
            onChangeShowWatermark={setShowWatermark}
            showCoverInWave={showCoverInWave}
            onChangeShowCoverInWave={setShowCoverInWave}
            onResetAdjustments={() => {
              setCustomArtist("");
              setCustomProjectName("");
              setCustomAccent("");
              setCustomBg("");
              setIntensity(1.0);
              setStrokeScale(1.0);
              setShowCoverInWave(false);
              setShowTimecode(true);
              setShowWatermark(true);
              setFontPreset("untitled");
            }}
            isExporting={isExporting}
            exportProgress={exportProgress}
            exportStage={exportStage}
            exportEtaLabel={exportEtaLabel}
            exportPreviewUrl={exportPreviewUrl}
            exportedVideo={exportedVideo}
            shareFeedback={shareFeedback}
            exportNote={exportNote}
            onDismissExportNote={() => setExportNote(null)}
            onExportMp4={() => void exportReelVideo()}
            onCancelExport={cancelExport}
            onCloseExportOverlay={() => {
              setExportedVideo(null);
              setExportPreviewUrl(null);
              setShareFeedback(null);
            }}
            onShareToInstagram={() => void shareExportedToInstagram()}
            onDownloadExportedMp4={() => {
              if (!exportedVideo) return;
              triggerMp4Download(exportedVideo.blob, exportedVideo.filename);
              setShareFeedback("Guardado. Súbelo desde tu galería a Historia.");
            }}
          />
        </>
      ) : (
        <main className="yt-enter mx-auto max-w-6xl px-4 pt-4 pb-28 sm:px-6">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <CatMascot variant="ovillo" size={64} />
              <div>
                <div className="yt-eyebrow">Exportador local · 9:16</div>
                <h1 className="yt-h1 mt-1">Visuales para Reels</h1>
                <p className="yt-sub mt-1">
                  Vídeos verticales 9:16 ({exportFps} FPS) con paleta desde portada y MP4 AAC verificado
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  navigate("/");
                }}
                className="yt-pill-btn shrink-0"
                aria-label="Volver al hub"
              >
                ← Hub
              </button>
              <EngineBadge mode="local" />
            </div>
          </header>

          <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_380px]">
            <SurfaceCard padding="lg" className="space-y-6">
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

                  <button
                    type="button"
                    onClick={() => setDesktopCoverMenuOpen((v) => !v)}
                    aria-expanded={desktopCoverMenuOpen}
                    className="oled-well flex cursor-pointer items-center gap-3 rounded-[16px] p-3.5 text-left transition-colors hover:border-[var(--border-strong)]"
                  >
                    <span
                      className="studio-control flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                      style={{
                        color: coverImg ? activePalette.accent : undefined,
                      }}
                    >
                      <ImageIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {coverImg ? `Portada (${activePalette.accent})` : "Portada · elegir o subir"}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {coverImg
                          ? activePalette.mode === "monochrome"
                            ? "Paleta neutra · clic para cambiar"
                            : `OKLCH ${activePalette.contrastOnDark}:1 · clic para cambiar`
                          : "Foto, proyecto, presets o color"}
                      </p>
                    </div>
                  </button>
                </div>

                {desktopCoverMenuOpen && (
                  <div className="mt-3 space-y-3 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          htmlFor="visuals-cover-input"
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 text-xs font-semibold text-black transition-opacity hover:opacity-90"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Subir foto
                        </label>
                        {projectCoverUrl && (
                          <button
                            type="button"
                            onClick={handleUseProjectCover}
                            className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                              activeCoverId === "project"
                                ? "border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            <img
                              src={projectCoverUrl}
                              alt=""
                              className="h-4 w-4 rounded-sm object-cover"
                            />
                            Portada del proyecto
                          </button>
                        )}
                      </div>
                      {coverImg && (
                        <button
                          type="button"
                          onClick={handleClearCover}
                          className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border-subtle)] px-2.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <Trash2 className="h-3 w-3" />
                          Quitar
                        </button>
                      )}
                    </div>

                    <div>
                      <span className="mb-1.5 block text-[11px] font-medium text-[var(--text-secondary)]">
                        Portadas MonchiBeats
                      </span>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                        {MINIMAL_COVER_PRESETS.map((preset) => {
                          const selected = activeCoverId === `preset:${preset.id}`;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleSelectPresetCover(preset)}
                              className={`flex flex-col items-center gap-1 rounded-xl p-1 transition-all ${
                                selected
                                  ? "bg-white/10 ring-2 ring-white"
                                  : "hover:bg-white/5"
                              }`}
                            >
                              <span
                                className="aspect-square w-full rounded-lg border border-white/10"
                                style={{ background: preset.previewBg }}
                              />
                              <span className="w-full truncate text-center text-[10px] text-[var(--text-secondary)]">
                                {preset.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Color plano:
                      </span>
                      {SOLID_COVER_SWATCHES.map((sw) => {
                        const selected = activeCoverId === `solid:${sw.hex.toUpperCase()}`;
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            title={sw.label}
                            aria-label={`Portada color ${sw.label}`}
                            onClick={() => handleSelectSolidCover(sw.hex)}
                            style={{ backgroundColor: sw.hex }}
                            className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                              selected ? "scale-110 border-white" : "border-white/25"
                            }`}
                          />
                        );
                      })}
                      <input
                        type="color"
                        aria-label="Portada de color personalizado"
                        value={activePalette.accent}
                        onChange={(e) => handleSelectSolidCover(e.target.value)}
                        className="h-6 w-7 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0"
                      />
                    </div>
                  </div>
                )}

                {!hasSession && (
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent("studiohub:auth-required"))}
                    className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/55 px-3 text-[12px] font-semibold text-[var(--text-primary)]"
                  >
                    <Disc3 className="h-4 w-4" />
                    Inicia sesión para elegir un beat de Beats
                  </button>
                )}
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

              <div className="border-t border-[var(--border-subtle)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Recorte del clip
                  </span>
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
                    {audioDuration > 0 && (
                      <>
                        <div
                          className="pointer-events-none absolute inset-y-0 border-x-2 border-white bg-white/10 transition-[left,width] duration-75"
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
                          <span className="h-8 w-1 rounded-full bg-white shadow" />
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
                          <span className="h-8 w-1 rounded-full bg-white shadow" />
                        </div>
                      </>
                    )}

                    {scrubberBars.map((amp, idx, arr) => {
                      const barPct = ((idx + 0.5) / arr.length) * 100;
                      const inside =
                        audioDuration > 0 && barPct >= startPct && barPct <= startPct + windowWidthPct;
                      return (
                        <span
                          key={idx}
                          style={{ height: `${Math.max(12, Math.round(amp * 88))}%` }}
                          className={`relative z-10 flex-1 rounded-full transition-colors ${
                            inside ? "bg-white" : "bg-white/20"
                          }`}
                        />
                      );
                    })}
                  </div>
                </OledDisplay>
              </div>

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
                    fontPreset !== "untitled") && (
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
                    id="visuals-artist-input"
                    label="Artista"
                    placeholder={effectiveAuthorInstagram ? `@${effectiveAuthorInstagram}` : handle}
                    value={customArtist}
                    onChange={(e) => setCustomArtist(e.target.value)}
                  />
                  <Input
                    id="visuals-project-input"
                    label="Proyecto / álbum"
                    placeholder={selectedBeatProject?.title || title}
                    value={customProjectName}
                    onChange={(e) => setCustomProjectName(e.target.value)}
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
                    {ORDERED_TEMPLATES.map((tpl) => (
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
                        Tipografía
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
                        Color de acento ({customAccent ? "Manual" : "Portada"})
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
                            {preset.hex ? "" : "Portada"}
                          </button>
                        ))}
                        <input
                          type="color"
                          aria-label="Color de acento personalizado"
                          value={customAccent || activePalette.accent}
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
                        className="mt-1.5 w-full cursor-pointer accent-white"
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
                        className="mt-1.5 w-full cursor-pointer accent-white"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                      <span>Mostrar cronómetro</span>
                      <input
                        type="checkbox"
                        checked={showTimecode}
                        onChange={(e) => setShowTimecode(e.target.checked)}
                        className="accent-white"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                      <span>Mostrar marca 808monchi</span>
                      <input
                        type="checkbox"
                        checked={showWatermark}
                        onChange={(e) => setShowWatermark(e.target.checked)}
                        className="accent-white"
                      />
                    </label>

                    {activeTemplateDef.supportsCoverToggle && (
                      <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                        <span>Incluir portada en onda</span>
                        <input
                          type="checkbox"
                          checked={showCoverInWave}
                          onChange={(e) => setShowCoverInWave(e.target.checked)}
                          className="accent-white"
                        />
                      </label>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  3 · Exportar
                </h2>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <OledDisplay className="flex items-center gap-1 p-1">
                    {(["fast", "high"] as ExportQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setExportQuality(q)}
                        className={`h-7 rounded-full px-2.5 font-mono text-xs font-medium tabular-nums transition-colors ${
                          exportQuality === q
                            ? "studio-control text-[var(--accent)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {q === "fast" ? "720 rápida" : "1080 alta"}
                      </button>
                    ))}
                  </OledDisplay>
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

              {clipDuration > 60 && !isExporting && (
                <p className="text-[11px] text-amber-300/85">
                  Nota: Instagram divide historias de más de 60 s.
                </p>
              )}

              {isExporting && (
                <OledDisplay className="space-y-2 p-3.5">
                  <div className="flex items-center justify-between gap-2 font-mono text-xs">
                    <span className="truncate text-[var(--accent)]">
                      {exportStage || "Generando MP4..."}
                      {exportEtaLabel ? ` · ${exportEtaLabel}` : ""}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular-nums text-[var(--text-primary)]">{exportProgress}%</span>
                      <button
                        type="button"
                        onClick={cancelExport}
                        className="rounded-full border border-white/15 px-2 py-0.5 font-sans text-[10px] font-medium text-white/75 hover:border-white/40 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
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

            <SurfaceCard padding="md" className="flex flex-col items-center lg:sticky lg:top-4">
              <div className="mb-3 flex w-full items-center justify-between gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                <span>MONITOR 9:16</span>
                <button
                  type="button"
                  onClick={() => setMoveMode((v) => !v)}
                  className={`inline-flex h-6 items-center gap-1 rounded-full px-2 font-sans text-[10px] font-semibold ${
                    moveMode ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  <Move className="h-3 w-3" />
                  Mover
                </button>
                <span>{EXPORT_SIZES[exportQuality].label} • {exportFps} FPS</span>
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
