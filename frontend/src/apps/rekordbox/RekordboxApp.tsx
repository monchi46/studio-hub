import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  AudioWaveform,
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Cloud,
  Copy,
  Disc3,
  Download,
  Eraser,
  EyeOff,
  FileText,
  Filter,
  Folder,
  FolderCheck,
  FolderDown,
  FolderSearch,
  Gauge,
  Hand,
  HardDrive,
  Heart,
  Keyboard,
  KeyRound,
  Link2,
  ListChecks,
  ListMusic,
  ListPlus,
  Loader2,
  LocateFixed,
  Maximize2,
  Monitor,
  Music,
  Music2,
  Palette,
  Pause,
  PencilRuler,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  Settings2,
  ShieldCheck,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Upload,
  Usb,
  UserRound,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  autoRekordboxHotCues,
  cancelRekordboxTransfer,
  createOrGetRekordboxJob,
  exchangeRekordboxSpotifyCode,
  exportRekordboxPioneer,
  fetchBeatProjects,
  fetchRekordboxConfig,
  fetchRekordboxSpotifyStatus,
  fetchRekordboxStagingFile,
  fetchRekordboxTransferStatus,
  fetchRekordboxWaveform,
  getRekordboxAudioUrl,
  getRekordboxCoverUrl,
  getRekordboxSpotifyAuthUrl,
  getRekordboxZipDownloadUrl,
  logoutRekordboxSpotify,
  parseRekordboxSources,
  saveRekordboxHotCues,
  startRekordboxTransfer,
  updateRekordboxConfig,
  uploadRekordboxFolderBatch,
  uploadRekordboxTracks,
} from "../../lib/api";
import type {
  BeatProject,
  RekordboxExportSummary,
  RekordboxHotCue,
  RekordboxLiveTrack,
  RekordboxStagingFile,
  RekordboxTrack,
  RekordboxUploadedBatch,
  RekordboxWaveformData,
} from "../../lib/types";
import {
  PioneerWaveformCanvas,
  type CueSlotUI,
  type PioneerWaveformHandle,
} from "./PioneerWaveformCanvas";
import "./dj-cockpit.css";

interface FsWritable {
  write: (data: ArrayBuffer) => Promise<void>;
  close: () => Promise<void>;
}

interface FsFileHandle {
  createWritable: () => Promise<FsWritable>;
}

interface FsDirectoryHandle {
  name: string;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FsDirectoryHandle>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>;
}

const ACCENTS = [
  { id: "lime", name: "Lima Studio", rgb: "198 255 61" },
  { id: "cyan", name: "Cian", rgb: "34 211 238" },
  { id: "emerald", name: "Esmeralda", rgb: "52 211 153" },
  { id: "violet", name: "Violeta", rgb: "167 139 250" },
  { id: "amber", name: "Ámbar", rgb: "251 191 36" },
];

const CUE_COLORS = [
  "#10b981", // A
  "#f59e0b", // B
  "#ef4444", // C
  "#38bdf8", // D
  "#34d399", // E
  "#ec4899", // F
  "#22d3ee", // G
  "#a78bfa", // H
];

const CAMELOT_TO_MUSICAL: Record<string, string> = {
  "1A": "Abm",
  "1B": "B",
  "2A": "Ebm",
  "2B": "F#",
  "3A": "Bbm",
  "3B": "Db",
  "4A": "Fm",
  "4B": "Ab",
  "5A": "Cm",
  "5B": "Eb",
  "6A": "Gm",
  "6B": "Bb",
  "7A": "Dm",
  "7B": "F",
  "8A": "Am",
  "8B": "C",
  "9A": "Em",
  "9B": "G",
  "10A": "Bm",
  "10B": "D",
  "11A": "F#m",
  "11B": "A",
  "12A": "C#m",
  "12B": "E",
};

interface AppSettings {
  format: "mp3" | "aiff" | "wav" | "flac";
  bitrate: 128 | 192 | 256 | 320;
  cleanMetadata: boolean;
  durationTolerance: number;
  onlyVerified: boolean;
  autoBackup: boolean;
  bpmRange: "70-140" | "88-175" | "100-200";
  export3BandWaveforms: boolean;
  keyNotation: "camelot" | "musical";
  quantize: boolean;
  metronome: boolean;
  spotifyConnected: boolean;
  spotifyClientId: string;
  spotifyClientSecret: string;
  cookieFileName: string;
  accent: string;
  reduceMotion: boolean;
}

const DEFAULT_SETTINGS: AppSettings = {
  format: "mp3",
  bitrate: 320,
  cleanMetadata: true,
  durationTolerance: 15,
  onlyVerified: true,
  autoBackup: true,
  bpmRange: "88-175",
  export3BandWaveforms: true,
  keyNotation: "camelot",
  quantize: true,
  metronome: false,
  spotifyConnected: false,
  spotifyClientId: "",
  spotifyClientSecret: "",
  cookieFileName: "",
  accent: "lime",
  reduceMotion: false,
};

interface QueueItem {
  uid: string;
  id: string;
  provider: "spotify" | "soundcloud" | "local" | "beats";
  kind: string;
  name: string;
  value: string;
  tracks: number;
  duration: number;
  hue: number;
}

interface SpotifyPlaylistCard {
  id: string;
  kind: string;
  name: string;
  value: string;
  tracks: number;
  duration: number;
  hue: number;
}

interface EditableTrack extends RekordboxTrack {
  hue: number;
  dirty: boolean;
  cues8: (CueSlotUI | null)[];
}

interface RunLogUI {
  t: string;
  msg: string;
  cls: string;
}

interface RunReportUI {
  ok: number;
  skipped: number;
  errors: number;
  sizeMB: number;
  elapsed: number;
  folders: { name: string; count: number | string }[];
  issues: { n: number; artist: string; title: string; status: "error" | "skipped"; reason: string }[];
}

interface ToastItem {
  id: number;
  msg: string;
  type: "info" | "success" | "warn" | "error";
}

function hashHue(str: string): number {
  let h = 0;
  const s = String(str || "track");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return Math.abs(h);
}

function mapCuesTo8Slots(rawCues: RekordboxHotCue[] | undefined): (CueSlotUI | null)[] {
  const arr: (CueSlotUI | null)[] = new Array(8).fill(null);
  if (!Array.isArray(rawCues)) return arr;
  for (const c of rawCues) {
    const idx = Number(c.slot) - 1;
    if (idx >= 0 && idx < 8) {
      arr[idx] = {
        time: Math.max(0, Number(c.time_ms || 0) / 1000),
        label: c.label || `Cue ${"ABCDEFGH"[idx]}`,
        color: CUE_COLORS[idx],
      };
    }
  }
  return arr;
}

function slots8ToPayload(cues8: (CueSlotUI | null)[]): RekordboxHotCue[] {
  const out: RekordboxHotCue[] = [];
  cues8.forEach((c, idx) => {
    if (!c) return;
    out.push({
      slot: idx + 1,
      time_ms: Math.max(0, Math.round(c.time * 1000)),
      label: c.label || `Cue ${"ABCDEFGH"[idx]}`,
    });
  });
  return out;
}

function toEditableTrack(t: RekordboxTrack): EditableTrack {
  return {
    ...t,
    hue: hashHue(`${t.artist}-${t.title}`),
    dirty: false,
    cues8: mapCuesTo8Slots(t.hot_cues),
  };
}

function classifyLogLine(m: string): string {
  if (/error|fallo|falló|✗/i.test(m)) return "l-err";
  if (/advertencia|omitid|caché/i.test(m)) return "l-warn";
  if (/✓|ok|completad|exportad|listo|guardada/i.test(m)) return "l-ok";
  return "";
}

const JOB_STORAGE_KEY = "studio_hub_rekordbox_job_id";

export function RekordboxApp() {
  // Navegación y vistas
  const [view, setView] = useState<"sync" | "hotcues">("sync");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [clock, setClock] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Sesión backend
  const [jobId, setJobId] = useState<string | null>(null);
  const [stagingFiles, setStagingFiles] = useState<RekordboxStagingFile[]>([]);
  const [exportSummary, setExportSummary] = useState<RekordboxExportSummary | null>(null);

  // Paso 1 · Orígenes
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [spotifyRedirectUri, setSpotifyRedirectUri] = useState("");
  const [spotifySecretSet, setSpotifySecretSet] = useState(false);
  const [spotifyUserName, setSpotifyUserName] = useState("Cuenta Spotify");
  const [spotifyManualCode, setSpotifyManualCode] = useState("");
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<SpotifyPlaylistCard[]>([]);
  const [connectingSpotify, setConnectingSpotify] = useState(false);
  const [cookieConfigured, setCookieConfigured] = useState(false);
  const [serverCookieAvailable, setServerCookieAvailable] = useState(false);
  const [cookieWarningOpen, setCookieWarningOpen] = useState(false);
  const [pendingTransferSources, setPendingTransferSources] = useState<
    { kind: string; value: string; title: string; target_name: string }[] | null
  >(null);

  const [localFolders, setLocalFolders] = useState<RekordboxUploadedBatch[]>([]);
  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [uploadingLocal, setUploadingLocal] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);

  // Paso 2 · Destino y Organización
  const [destType, setDestType] = useState<"usb" | "pc">("usb");
  const [usbDirHandle, setUsbDirHandle] = useState<FsDirectoryHandle | null>(null);
  const [pcDirHandle, setPcDirHandle] = useState<FsDirectoryHandle | null>(null);
  const [pcPath, setPcPath] = useState("Pioneer_Music");
  const [pcKeepPioneer, setPcKeepPioneer] = useState(true);
  const [orgMode, setOrgMode] = useState<"auto" | "custom">("auto");
  const [customNames, setCustomNames] = useState<Record<string, string>>({});

  // Paso 3 · Ejecución y Reporte
  const [runState, setRunState] = useState<"idle" | "running" | "done" | "cancelled">("idle");
  const [runPhase, setRunPhase] = useState("resolve");
  const [runPercent, setRunPercent] = useState(0);
  const [runStartTime, setRunStartTime] = useState(0);
  const etaStateRef = useRef<{ activeStart: number; lastPct: number; smoothedRem: number | null }>({
    activeStart: 0,
    lastPct: 0,
    smoothedRem: null,
  });
  const [runCurrent, setRunCurrent] = useState<{ folder: string; artist: string; title: string } | null>(null);
  const [runTracks, setRunTracks] = useState<RekordboxLiveTrack[]>([]);
  const [runLogs, setRunLogs] = useState<RunLogUI[]>([]);
  const [runReport, setRunReport] = useState<RunReportUI | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [writingToFolder, setWritingToFolder] = useState(false);
  const [writeProgressPct, setWriteProgressPct] = useState(0);
  const lastSourcesRef = useRef<{ kind: string; value: string; title: string; target_name: string }[]>([]);
  const logBoxRef = useRef<HTMLDivElement | null>(null);

  // Vista 2 · Gestor de Hot Cues
  const [library, setLibrary] = useState<EditableTrack[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playlistFilter, setPlaylistFilter] = useState("all");
  const [trackSearch, setTrackSearch] = useState("");
  const [trackFilter, setTrackFilter] = useState<"all" | "cdj" | "unexported" | "dirty">("all");
  const [cueMode, setCueMode] = useState<"auto" | "manual">("auto");
  const [analyzing, setAnalyzing] = useState(false);
  const [waveLoading, setWaveLoading] = useState(false);
  const [waveformData, setWaveformData] = useState<RekordboxWaveformData | null>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [cuePoint, setCuePoint] = useState(0);
  const [follow, setFollow] = useState(true);
  const [zoomSpan, setZoomSpan] = useState(16);
  const [zoomSlider, setZoomSlider] = useState(50);
  const [flashPad, setFlashPad] = useState(-1);
  const [uploadingDirectTracks, setUploadingDirectTracks] = useState(false);

  // Modales y Ajustes
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"audio" | "filters" | "analysis" | "accounts" | "appearance">("audio");
  const [settings, setSettings] = useState<AppSettings>(() => ({ ...DEFAULT_SETTINGS }));
  const [configLoaded, setConfigLoaded] = useState(false);
  const [overwriteOpen, setOverwriteOpen] = useState(false);
  const [overwriteScope, setOverwriteScope] = useState<"current" | "dirty">("current");
  const [overwriting, setOverwriting] = useState(false);
  const [overwriteStep, setOverwriteStep] = useState("");
  const [overwriteProgress, setOverwriteProgress] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Refs de audio, metrónomo y visor de onda
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wfRef = useRef<PioneerWaveformHandle | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastMetroBeatRef = useRef<number | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const cookieInputRef = useRef<HTMLInputElement | null>(null);
  const directHotcueUploadRef = useRef<HTMLInputElement | null>(null);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && "showDirectoryPicker" in window;

  const toast = useCallback((msg: string, type: ToastItem["type"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, msg, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Reloj en vivo + ticker de ETA
  useEffect(() => {
    const update = () => {
      const d = new Date();
      setClock(d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }));
      setNowTick(Date.now());
    };
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, []);

  // Cargar sesión, config, estado Spotify y proyectos Beats al montar
  const refreshSpotifyState = useCallback(async () => {
    try {
      const st = await fetchRekordboxSpotifyStatus();
      if (st.redirect_uri) setSpotifyRedirectUri(st.redirect_uri);
      setSettings((prev) => ({ ...prev, spotifyConnected: Boolean(st.connected) }));
      if (st.user_name) setSpotifyUserName(st.user_name);
      if (st.connected && st.playlists) {
        setSpotifyPlaylists(
          st.playlists.map((p) => ({
            id: p.id,
            kind:
              p.kind === "spotify_liked"
                ? "likes"
                : p.kind.includes("album")
                  ? "album"
                  : "playlist",
            name: p.name,
            value: p.url || p.id,
            tracks: p.track_count || 0,
            duration: (p.track_count || 0) * 210,
            hue: hashHue(p.name),
          }))
        );
      } else {
        setSpotifyPlaylists([]);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const storedJobId = localStorage.getItem(JOB_STORAGE_KEY);
        const [jobRes, cfgRes, beatsRes] = await Promise.all([
          createOrGetRekordboxJob(storedJobId),
          fetchRekordboxConfig().catch(() => null),
          fetchBeatProjects().catch(() => ({ items: [] as BeatProject[] })),
        ]);
        if (!active) return;

        localStorage.setItem(JOB_STORAGE_KEY, jobRes.job_id);
        setJobId(jobRes.job_id);
        setLocalFolders(jobRes.uploaded_batches || []);
        setStagingFiles(jobRes.staging_files || []);
        setExportSummary(jobRes.export_summary || null);
        const mapped = (jobRes.tracks || []).map(toEditableTrack);
        setLibrary(mapped);
        if (mapped.length > 0) {
          setSelectedId(mapped[0].id);
        }

        if (cfgRes) {
          const rangeStr = `${Math.round(cfgRes.bpm_min)}-${Math.round(cfgRes.bpm_max)}`;
          const validRange = (
            ["70-140", "88-175", "100-200"].includes(rangeStr) ? rangeStr : "88-175"
          ) as AppSettings["bpmRange"];
          const fmt = (
            ["mp3", "aiff", "wav", "flac"].includes(cfgRes.audio_format)
              ? cfgRes.audio_format
              : "mp3"
          ) as AppSettings["format"];
          const br = ([128, 192, 256, 320].includes(Number(cfgRes.mp3_bitrate))
            ? Number(cfgRes.mp3_bitrate)
            : 320) as AppSettings["bitrate"];

          setSpotifyRedirectUri(cfgRes.spotify_redirect_uri || "");
          setSpotifySecretSet(Boolean(cfgRes.spotify_client_secret_set));
          setCookieConfigured(Boolean(cfgRes.cookie_set));
          setServerCookieAvailable(Boolean(cfgRes.server_cookie_available));
          setSettings((prev) => ({
            ...prev,
            format: fmt,
            bitrate: br,
            cleanMetadata: Boolean(cfgRes.clean_metadata),
            durationTolerance: Number(cfgRes.duration_tolerance_sec || 15),
            onlyVerified: Boolean(cfgRes.only_verified_results),
            autoBackup: Boolean(cfgRes.auto_backup),
            bpmRange: validRange,
            export3BandWaveforms: Boolean(cfgRes.export_3band_waveforms),
            quantize: Boolean(cfgRes.hotcue_quantize),
            spotifyClientId: cfgRes.spotify_client_id || "",
          }));
        }
        setBeatProjects(beatsRes.items || []);
        setConfigLoaded(true);
        await refreshSpotifyState();
      } catch (err: unknown) {
        if (active) {
          toast(err instanceof Error ? err.message : "Error cargando Pioneer USB Sync", "error");
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshSpotifyState, toast]);

  // Escuchar callback popup de Spotify OAuth
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data && typeof ev.data === "object" && ev.data.type === "spotify_connected") {
        setConnectingSpotify(false);
        void refreshSpotifyState().then(() => {
          toast("Spotify conectado correctamente", "success");
        });
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [refreshSpotifyState, toast]);

  // Auto-guardado de configuración al cambiar settings
  useEffect(() => {
    if (!configLoaded) return;
    const timer = window.setTimeout(() => {
      const [bMin, bMax] = settings.bpmRange.split("-").map(Number);
      const payload: Parameters<typeof updateRekordboxConfig>[0] = {
        audio_format: settings.format,
        mp3_bitrate: String(settings.bitrate),
        bpm_min: bMin || 88,
        bpm_max: bMax || 175,
        clean_metadata: settings.cleanMetadata,
        duration_tolerance_sec: settings.durationTolerance,
        only_verified_results: settings.onlyVerified,
        auto_backup: settings.autoBackup,
        export_3band_waveforms: settings.export3BandWaveforms,
        hotcue_quantize: settings.quantize,
      };
      if (settings.spotifyClientId.trim()) {
        payload.spotify_client_id = settings.spotifyClientId.trim();
      }
      if (settings.spotifyClientSecret.trim()) {
        payload.spotify_client_secret = settings.spotifyClientSecret.trim();
      }
      void updateRekordboxConfig(payload).catch(() => {});
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    configLoaded,
    settings.format,
    settings.bitrate,
    settings.bpmRange,
    settings.cleanMetadata,
    settings.durationTolerance,
    settings.onlyVerified,
    settings.autoBackup,
    settings.export3BandWaveforms,
    settings.quantize,
    settings.spotifyClientId,
    settings.spotifyClientSecret,
  ]);

  // Color de acento CSS dinámico
  const activeAccentRgb = useMemo(() => {
    return (ACCENTS.find((a) => a.id === settings.accent) || ACCENTS[0]).rgb;
  }, [settings.accent]);

  // ---------------------------------------------------------------------------
  // Derivados / Getters
  // ---------------------------------------------------------------------------
  const qualityLabel =
    settings.format === "mp3" ? `MP3 ${settings.bitrate}` : settings.format.toUpperCase();

  const mbPerTrack = useMemo(() => {
    if (settings.format === "mp3") return +(settings.bitrate * 0.045).toFixed(1);
    if (settings.format === "flac") return 26.0;
    return 42.0;
  }, [settings.format, settings.bitrate]);

  const queueTracks = useMemo(
    () => queue.reduce((sum, q) => sum + Math.max(1, q.tracks || 1), 0),
    [queue]
  );
  const queueDuration = useMemo(
    () => queue.reduce((sum, q) => sum + (q.duration || Math.max(1, q.tracks || 1) * 210), 0),
    [queue]
  );
  const queueSizeMB = useMemo(
    () => Math.round(queueTracks * mbPerTrack),
    [queueTracks, mbPerTrack]
  );

  const defaultFolder = useCallback((q: QueueItem) => {
    return String(q.kind || "").includes("track") ? "Canciones sueltas" : q.name || "Playlist";
  }, []);

  const folderPlan = useMemo(() => {
    const map = new Map<string, { name: string; tracks: number; sources: string[] }>();
    for (const q of queue) {
      const target = (
        orgMode === "custom" ? (customNames[q.uid] ?? defaultFolder(q)) : defaultFolder(q)
      ).trim() || "Playlist";
      if (!map.has(target)) {
        map.set(target, { name: target, tracks: 0, sources: [] });
      }
      const entry = map.get(target)!;
      entry.tracks += Math.max(1, q.tracks || 1);
      entry.sources.push(q.name);
    }
    return Array.from(map.values());
  }, [queue, orgMode, customNames, defaultFolder]);

  const mergedWith = useCallback(
    (q: QueueItem) => {
      const target = (customNames[q.uid] ?? defaultFolder(q)).trim();
      return queue
        .filter((o) => o.uid !== q.uid && (customNames[o.uid] ?? defaultFolder(o)).trim() === target)
        .map((o) => o.name);
    },
    [queue, customNames, defaultFolder]
  );

  const destRoot =
    destType === "usb"
      ? usbDirHandle
        ? `${usbDirHandle.name}/`
        : "USB_PIONEER/"
      : `${pcDirHandle ? pcDirHandle.name : pcPath || "Carpeta_PC"}/`;

  const destLabel =
    destType === "usb"
      ? usbDirHandle
        ? `${usbDirHandle.name} (USB directo)`
        : "Paquete USB Pioneer (.zip)"
      : pcDirHandle
        ? pcDirHandle.name
        : pcPath || "Carpeta PC";

  const canStart = queue.length > 0 && runState !== "running";

  // Progreso y ETA
  const runDone = useMemo(() => runTracks.filter((t) => t.status === "done").length, [runTracks]);
  const runSkipped = useMemo(
    () => runTracks.filter((t) => t.status === "skipped").length,
    [runTracks]
  );
  const runErrors = useMemo(() => runTracks.filter((t) => t.status === "error").length, [runTracks]);
  const runWrittenMB = Math.round((runDone + runSkipped) * mbPerTrack);
  const runSpeedMBs = useMemo(() => {
    if (runState !== "running" || !runStartTime || runWrittenMB <= 0) return 0;
    const elapsedSec = Math.max(1, (nowTick - runStartTime) / 1000);
    return runWrittenMB / elapsedSec;
  }, [runState, runStartTime, runWrittenMB, nowTick]);

  const runEta = useMemo(() => {
    if (runState !== "running" || runPercent < 0.06 || !runStartTime) return "Calculando…";
    const st = etaStateRef.current;
    if (st.activeStart === 0) {
      st.activeStart = nowTick;
      st.lastPct = runPercent;
    }
    const elapsed = Math.max(1, (nowTick - st.activeStart) / 1000);
    if (elapsed < 2 || runPercent < 0.07) return "Calculando…";

    let rawRem: number;
    if (runPercent >= 0.78) {
      // Fase final de empaquetado/exportación (suele tardar 2-5 s)
      rawRem = Math.max(1, Math.round(((1 - runPercent) / 0.22) * 5));
    } else {
      // Fases pesadas: descarga (0.04..0.48) + análisis DSP (0.50..0.76)
      const workDone = Math.min(0.99, Math.max(0.02, (runPercent - 0.04) / 0.74));
      rawRem = Math.max(2, Math.round(elapsed / workDone - elapsed) + 3);
    }

    if (st.smoothedRem === null) {
      st.smoothedRem = rawRem;
      st.lastPct = runPercent;
    } else if (Math.abs(runPercent - st.lastPct) > 0.005) {
      st.smoothedRem = st.smoothedRem * 0.65 + rawRem * 0.35;
      st.lastPct = runPercent;
    } else {
      st.smoothedRem = Math.max(1, st.smoothedRem - 1);
    }

    const rem = Math.max(1, Math.round(st.smoothedRem));
    return rem <= 5 ? "< 5 s" : fmtClock(rem);
  }, [runState, runPercent, nowTick, runStartTime]);

  const runWindow = useMemo(() => runTracks.slice(-9), [runTracks]);

  // Biblioteca de Hot Cues
  const libraryPlaylists = useMemo(() => {
    const s = new Set(library.map((t) => t.playlist_name || "Biblioteca"));
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [library]);

  const filteredLibrary = useMemo(() => {
    const q = trackSearch.trim().toLowerCase();
    return library.filter((t) => {
      if (playlistFilter !== "all" && (t.playlist_name || "Biblioteca") !== playlistFilter) {
        return false;
      }
      if (trackFilter === "cdj" && !t.exported_cdj) return false;
      if (trackFilter === "unexported" && t.exported_cdj) return false;
      if (trackFilter === "dirty" && !t.dirty) return false;
      if (!q) return true;
      return `${t.title} ${t.artist} ${t.bpm} ${t.key} ${t.playlist_name}`
        .toLowerCase()
        .includes(q);
    });
  }, [library, playlistFilter, trackFilter, trackSearch]);

  const activeTrack = useMemo(
    () => library.find((t) => t.id === selectedId) || null,
    [library, selectedId]
  );

  const dirtyCount = useMemo(() => library.filter((t) => t.dirty).length, [library]);

  const beatInfo = useMemo(() => {
    if (!activeTrack || !activeTrack.bpm) return { bar: 1, beat: 1 };
    const firstBeatSec = (activeTrack.first_beat_ms || 0) / 1000;
    const spb = 60 / activeTrack.bpm;
    const beats = Math.max(0, Math.floor((position - firstBeatSec) / spb));
    return { bar: Math.floor(beats / 4) + 1, beat: (beats % 4) + 1 };
  }, [activeTrack, position]);

  // ---------------------------------------------------------------------------
  // Paso 1 · Handlers (URLs, Spotify OAuth, Cookies, Carpetas locales, Beats)
  // ---------------------------------------------------------------------------
  const isQueued = useCallback(
    (id: string) => queue.some((q) => q.id === id || q.uid === id),
    [queue]
  );

  const toggleSource = useCallback(
    (
      item: {
        id: string;
        name: string;
        kind: string;
        value: string;
        tracks: number;
        duration?: number;
        hue?: number;
      },
      provider: QueueItem["provider"]
    ) => {
      const uid = `${provider}:${item.id}`;
      setQueue((prev) => {
        const exists = prev.some((q) => q.uid === uid || q.id === item.id);
        if (exists) return prev.filter((q) => q.uid !== uid && q.id !== item.id);
        return [
          ...prev,
          {
            uid,
            id: item.id,
            provider,
            kind: item.kind,
            name: item.name,
            value: item.value,
            tracks: Math.max(1, item.tracks || 1),
            duration: item.duration || Math.max(1, item.tracks || 1) * 210,
            hue: item.hue ?? hashHue(item.name),
          },
        ];
      });
    },
    []
  );

  const handleResolveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw || resolving) return;
    const urls = raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!urls.length) return;

    setResolving(true);
    setUrlError(false);
    try {
      const res = await parseRekordboxSources(urls);
      if (!res.items.length) {
        setUrlError(true);
        toast("No se reconoció ningún enlace válido de Spotify o SoundCloud", "error");
        return;
      }
      setQueue((prev) => {
        const next = [...prev];
        for (const it of res.items) {
          const uid = `${it.platform}:${it.value}`;
          if (!next.some((q) => q.uid === uid)) {
            const count =
              it.track_count != null
                ? Math.max(1, Number(it.track_count))
                : it.kind.includes("track")
                  ? 1
                  : 12;
            next.push({
              uid,
              id: it.value,
              provider: it.platform === "soundcloud" ? "soundcloud" : "spotify",
              kind: it.kind || "spotify_playlist",
              name: it.title || it.value,
              value: it.value,
              tracks: count,
              duration: count * 210,
              hue: hashHue(it.title || it.value),
            });
          }
        }
        return next;
      });
      setUrlInput("");
      toast(
        res.items.length > 1
          ? `${res.items.length} orígenes añadidos a la cola`
          : `Añadido a la cola: ${res.items[0].title}`,
        "success"
      );
    } catch (err: unknown) {
      setUrlError(true);
      toast(err instanceof Error ? err.message : "Error al resolver el enlace", "error");
    } finally {
      setResolving(false);
    }
  };

  const handleSaveAndConnectSpotify = async () => {
    setConnectingSpotify(true);
    try {
      await updateRekordboxConfig({
        spotify_client_id: settings.spotifyClientId.trim(),
        ...(settings.spotifyClientSecret.trim()
          ? { spotify_client_secret: settings.spotifyClientSecret.trim() }
          : {}),
      });
      if (settings.spotifyClientSecret.trim()) {
        setSpotifySecretSet(true);
      }
      const { auth_url } = await getRekordboxSpotifyAuthUrl();
      const popup = window.open(auth_url, "spotify_oauth", "width=540,height=720");
      if (!popup) {
        window.open(auth_url, "_blank", "noopener,noreferrer");
      }
      toast("Autoriza Spotify en la ventana emergente", "info");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "No se pudo iniciar Spotify OAuth", "error");
    } finally {
      window.setTimeout(() => setConnectingSpotify(false), 1500);
    }
  };

  const handleExchangeManualSpotifyCode = async () => {
    if (!spotifyManualCode.trim()) return;
    setConnectingSpotify(true);
    try {
      await exchangeRekordboxSpotifyCode(spotifyManualCode.trim());
      setSpotifyManualCode("");
      await refreshSpotifyState();
      toast("Spotify conectado correctamente", "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Código o URL de Spotify no válido", "error");
    } finally {
      setConnectingSpotify(false);
    }
  };

  const handleDisconnectSpotify = async () => {
    await logoutRekordboxSpotify().catch(() => {});
    setSettings((prev) => ({ ...prev, spotifyConnected: false }));
    setSpotifyPlaylists([]);
    toast("Spotify desconectado", "info");
  };

  const handleCookieFileSelected = async (file: File | null) => {
    if (!file) return;
    try {
      const txt = await file.text();
      await updateRekordboxConfig({ cookie_text: txt });
      setCookieConfigured(true);
      setSettings((prev) => ({ ...prev, cookieFileName: file.name }));
      toast(`Archivo ${file.name} cargado correctamente`, "success");
    } catch {
      toast("No se pudo leer el archivo cookies.txt", "error");
    }
  };

  const handleUploadLocalBatch = async (fileList: FileList | File[] | null, customName?: string) => {
    if (!fileList || !jobId) return;
    const arr = Array.from(fileList).filter((f) =>
      /\.(mp3|wav|flac|aiff|aif|m4a)$/i.test(f.name)
    );
    if (!arr.length) {
      toast("Selecciona archivos MP3, WAV, FLAC, AIFF o M4A", "warn");
      return;
    }
    const relPath = (arr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || "";
    const inferredFolder =
      customName ||
      (relPath.includes("/") ? relPath.split("/")[0] : arr.length === 1 ? "Canciones locales" : "Carpeta local");

    setUploadingLocal(true);
    try {
      const res = await uploadRekordboxFolderBatch(jobId, arr, inferredFolder);
      setLocalFolders(res.uploaded_batches);
      const b = res.batch;
      setQueue((prev) => {
        const uid = `local:${b.id}`;
        if (prev.some((q) => q.uid === uid)) return prev;
        return [
          ...prev,
          {
            uid,
            id: b.id,
            provider: "local",
            kind: "local_folder",
            name: b.name,
            value: b.id,
            tracks: b.track_count,
            duration: b.track_count * 210,
            hue: hashHue(b.name),
          },
        ];
      });
      toast(`${b.track_count} pista(s) añadidas desde "${b.name}"`, "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Error subiendo archivos locales", "error");
    } finally {
      setUploadingLocal(false);
    }
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleUploadLocalBatch(e.dataTransfer.files);
    }
  };

  // ---------------------------------------------------------------------------
  // Paso 2 · Selección de carpeta USB / PC en navegador + Copia directa
  // ---------------------------------------------------------------------------
  const handlePickUsbFolder = async () => {
    if (!supportsDirectoryPicker) {
      toast("Tu navegador descargará el paquete USB como .zip listo para descomprimir en el Pen", "info");
      return;
    }
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: string }) => Promise<FsDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const handle = await picker({ mode: "readwrite" });
      setUsbDirHandle(handle);
      toast(`Unidad vinculada: ${handle.name}`, "success");
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast("No se pudo abrir la carpeta del USB", "warn");
    }
  };

  const handlePickPcFolder = async () => {
    if (!supportsDirectoryPicker) {
      toast("Se descargará como .zip con tus carpetas organizadas", "info");
      return;
    }
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: string }) => Promise<FsDirectoryHandle>;
        }
      ).showDirectoryPicker;
      const handle = await picker({ mode: "readwrite" });
      setPcDirHandle(handle);
      setPcPath(handle.name);
      toast(`Carpeta destino: ${handle.name}`, "success");
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  };

  const copyStagingFilesToHandle = useCallback(
    async (
      targetHandle: FsDirectoryHandle,
      filesToCopy: RekordboxStagingFile[],
      currentJobId: string
    ) => {
      if (!filesToCopy.length) return;
      setWritingToFolder(true);
      setWriteProgressPct(0);
      try {
        for (let i = 0; i < filesToCopy.length; i++) {
          const item = filesToCopy[i];
          const bytes = await fetchRekordboxStagingFile(currentJobId, item.path);
          const segments = item.path.split("/").filter(Boolean);
          const fileName = segments.pop()!;
          let dir = targetHandle;
          for (const seg of segments) {
            dir = await dir.getDirectoryHandle(seg, { create: true });
          }
          const fh = await dir.getFileHandle(fileName, { create: true });
          const writable = await fh.createWritable();
          await writable.write(bytes);
          await writable.close();
          setWriteProgressPct(Math.round(((i + 1) / filesToCopy.length) * 100));
        }
        toast(`Archivos copiados directamente a ${targetHandle.name}`, "success");
      } catch (err: unknown) {
        toast(
          err instanceof Error
            ? `Error escribiendo en carpeta: ${err.message}`
            : "Error copiando archivos al USB",
          "error"
        );
      } finally {
        setWritingToFolder(false);
      }
    },
    [toast]
  );

  // ---------------------------------------------------------------------------
  // Paso 3 · Ejecución de Transferencia + Polling en tiempo real
  // ---------------------------------------------------------------------------
  const triggerZipDownload = useCallback((currentJobId: string) => {
    const url = getRekordboxZipDownloadUrl(currentJobId);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Pioneer_USB_Export.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  const handleStartTransfer = async (
    overrideSources?: { kind: string; value: string; title: string; target_name: string }[],
    skipCookieWarning = false
  ) => {
    if (!jobId) return;
    const sources =
      overrideSources ||
      queue.map((q) => {
        let backendKind = q.kind;
        if (q.provider === "beats") backendKind = "beats_project";
        else if (q.provider === "local") backendKind = "local_folder";
        else if (q.provider === "spotify" && q.kind === "likes") backendKind = "spotify_liked";
        else if (
          q.provider === "spotify" &&
          !q.kind.startsWith("spotify_")
        ) {
          backendKind = settings.spotifyConnected ? "spotify_account_playlist" : "spotify_playlist";
        }
        return {
          kind: backendKind,
          value: q.value || q.id,
          title: q.name,
          target_name:
            (orgMode === "custom" ? customNames[q.uid] ?? defaultFolder(q) : defaultFolder(q)).trim() ||
            "Playlist",
        };
      });

    if (!sources.length) return;
    const hasOnlineSources = sources.some(
      (s) => s.kind.startsWith("spotify") || s.kind.startsWith("soundcloud")
    );
    if (!skipCookieWarning && !cookieConfigured && hasOnlineSources) {
      setPendingTransferSources(sources);
      setCookieWarningOpen(true);
      return;
    }
    lastSourcesRef.current = sources;

    setRunState("running");
    setRunPhase("resolve");
    setRunPercent(0.02);
    setRunStartTime(Date.now());
    etaStateRef.current = { activeStart: 0, lastPct: 0, smoothedRem: null };
    setRunTracks([]);
    setRunLogs([]);
    setRunReport(null);
    setRunCurrent({
      folder: sources[0].target_name,
      artist: "Iniciando",
      title: sources[0].title,
    });
    setStep(3);

    try {
      await startRekordboxTransfer(jobId, {
        sources,
        destination_mode: destType === "usb" ? "usb" : "local",
        keep_pioneer: destType === "usb" || pcKeepPioneer,
        auto_cues: true,
      });
    } catch (err: unknown) {
      setRunState("idle");
      setStep(2);
      toast(err instanceof Error ? err.message : "No se pudo iniciar la transferencia", "error");
    }
  };

  // Polling del estado del worker mientras runState === "running"
  useEffect(() => {
    if (runState !== "running" || !jobId) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const st = await fetchRekordboxTransferStatus(jobId);
        if (cancelled) return;

        const p = st.progress;
        setRunPercent(Math.max(0.02, Math.min(1, Number(p.fraction || 0))));
        setRunPhase(p.phase || "download");

        const rawSong = String(p.song || "").trim();
        const cleanedSong = rawSong.replace(/^\(\d+\/\d+\)\s*/, "");
        const parts = cleanedSong.includes(" - ") ? cleanedSong.split(" - ") : ["", cleanedSong];
        setRunCurrent({
          folder: p.playlist || "",
          artist: parts[0] || p.playlist || "Procesando",
          title: parts.slice(1).join(" - ") || rawSong || "Preparando…",
        });

        setRunLogs(
          (st.logs || []).map((l) => ({
            t: l.t,
            msg: l.msg,
            cls: classifyLogLine(l.msg),
          }))
        );
        setRunTracks(st.tracks_live || []);

        if (logBoxRef.current) {
          logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
        }

        if (!st.busy && (p.status === "completed" || p.status === "error")) {
          const mappedLibrary = (st.tracks || []).map(toEditableTrack);
          setLibrary(mappedLibrary);
          if (mappedLibrary.length && !selectedId) {
            setSelectedId(mappedLibrary[0].id);
          }
          setStagingFiles(st.staging_files || []);
          setExportSummary(st.export_summary || null);

          const elapsedSec = Math.max(1, Math.round((Date.now() - runStartTime) / 1000));
          const skippedCount = (st.tracks_live || []).filter((t) => t.status === "skipped").length;
          const failedList = p.failed_tracks || st.export_summary?.failed_tracks || [];
          const fallbackList = p.fallback_tracks || st.export_summary?.fallback_tracks || [];
          const issues = [
            ...failedList.map((f, idx) => ({
              n: idx + 1,
              artist: f.artist || "Pista",
              title: f.title || f.name || "Desconocida",
              status: "error" as const,
              reason: f.reason || p.error || "No se pudo descargar o procesar",
            })),
            ...fallbackList.map((f, idx) => ({
              n: failedList.length + idx + 1,
              artist: f.artist || "Pista",
              title: f.title || f.name || "Desconocida",
              status: "skipped" as const,
              reason: f.reason || `Descargada desde fuente alternativa (${f.source || "respaldo"})`,
            })),
          ];

          if (p.status === "completed" && st.export_summary) {
            const sum = st.export_summary;
            setRunPercent(1);
            setRunState("done");
            setRunReport({
              ok: sum.exported_tracks,
              skipped: skippedCount,
              errors: failedList.length,
              sizeMB: Math.max(1, Math.round((sum.zip_size_bytes || 0) / (1024 * 1024))),
              elapsed: elapsedSec,
              folders:
                sum.folders && sum.folders.length
                  ? sum.folders
                  : (sum.playlists || []).map((name) => ({ name, count: "—" })),
              issues,
            });
            if (fallbackList.length > 0) {
              toast(
                `Transferencia completada (${fallbackList.length} pista(s) descargadas desde fuente alternativa)`,
                "warn"
              );
            } else {
              toast("¡Transferencia completada!", "success");
            }

            const activeHandle = destType === "usb" ? usbDirHandle : pcDirHandle;
            if (activeHandle && st.staging_files?.length) {
              void copyStagingFilesToHandle(activeHandle, st.staging_files, jobId);
            } else {
              // Descargar automáticamente el .zip listo para USB / PC
              triggerZipDownload(jobId);
            }
          } else {
            if (!issues.length && p.error) {
              issues.push({
                n: 1,
                artist: "Motor",
                title: "Transferencia",
                status: "error",
                reason: p.error,
              });
            }
            setRunState("cancelled");
            setRunReport({
              ok: 0,
              skipped: skippedCount,
              errors: issues.length,
              sizeMB: 0,
              elapsed: elapsedSec,
              folders: [],
              issues,
            });
            toast(p.error || "Transferencia interrumpida", "error");
          }
        }
      } catch {
        // continuar polling ante fallo de red puntual
      }
    };

    void poll();
    const interval = window.setInterval(poll, 900);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    runState,
    jobId,
    runStartTime,
    selectedId,
    destType,
    usbDirHandle,
    pcDirHandle,
    copyStagingFilesToHandle,
    triggerZipDownload,
    toast,
  ]);

  const handleCancelTransfer = async () => {
    if (!jobId) return;
    await cancelRekordboxTransfer(jobId).catch(() => {});
    toast("Cancelando transferencia…", "warn");
  };

  // ---------------------------------------------------------------------------
  // Vista 2 · Gestor de Hot Cues + Audio + Metrónomo WebAudio
  // ---------------------------------------------------------------------------
  const pausePlayback = useCallback(() => {
    if (audioRef.current) audioRef.current.pause();
    setPlaying(false);
    lastMetroBeatRef.current = null;
  }, []);

  // Cargar forma de onda 3-bandas al cambiar de pista seleccionada
  useEffect(() => {
    if (!jobId || !selectedId) {
      setWaveformData(null);
      return;
    }
    let active = true;
    pausePlayback();
    setPosition(0);
    setCuePoint(0);
    setWaveLoading(true);

    if (audioRef.current) {
      audioRef.current.src = getRekordboxAudioUrl(jobId, selectedId);
      audioRef.current.currentTime = 0;
    }

    fetchRekordboxWaveform(jobId, selectedId)
      .then((wf) => {
        if (!active) return;
        setWaveformData(wf);
      })
      .catch(() => {
        if (!active) return;
        setWaveformData(null);
      })
      .finally(() => {
        if (active) setWaveLoading(false);
      });

    return () => {
      active = false;
    };
  }, [jobId, selectedId, pausePlayback]);

  const playMetronomeClick = useCallback((isDownbeat: boolean) => {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctx();
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") void ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = isDownbeat ? 1320 : 880;
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch {
      // ignore
    }
  }, []);

  // Bucle RAF de reproducción a 60fps + Metrónomo
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el && !Number.isNaN(el.currentTime)) {
        const cur = el.currentTime;
        setPosition(cur);

        if (settings.metronome && activeTrack && activeTrack.bpm > 30) {
          const fbSec = (activeTrack.first_beat_ms || 0) / 1000;
          const spb = 60 / activeTrack.bpm;
          const beatIdx = Math.floor((cur - fbSec) / spb);
          if (cur >= fbSec && beatIdx !== lastMetroBeatRef.current) {
            if (lastMetroBeatRef.current !== null && beatIdx === lastMetroBeatRef.current + 1) {
              playMetronomeClick(((beatIdx % 4) + 4) % 4 === 0);
            }
            lastMetroBeatRef.current = beatIdx;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, settings.metronome, activeTrack, playMetronomeClick]);

  const togglePlay = useCallback(() => {
    if (!activeTrack || !audioRef.current) return;
    if (playing) {
      pausePlayback();
    } else {
      lastMetroBeatRef.current = null;
      audioRef.current
        .play()
        .then(() => setPlaying(true))
        .catch(() => toast("No se pudo reproducir el audio", "error"));
    }
  }, [activeTrack, playing, pausePlayback, toast]);

  const seekTo = useCallback(
    (sec: number) => {
      if (!activeTrack) return;
      const dur = Math.max(1, activeTrack.duration_sec || (activeTrack.duration_ms || 0) / 1000);
      const clamped = Math.max(0, Math.min(dur, sec));
      setPosition(clamped);
      lastMetroBeatRef.current = null;
      if (audioRef.current && !Number.isNaN(clamped)) {
        audioRef.current.currentTime = clamped;
      }
    },
    [activeTrack]
  );

  const snap = useCallback(
    (sec: number) => {
      if (!settings.quantize || !activeTrack || !activeTrack.bpm) return sec;
      const firstBeat = (activeTrack.first_beat_ms || 0) / 1000;
      const spb = 60 / activeTrack.bpm;
      const idx = Math.round((sec - firstBeat) / spb);
      return Math.max(0, firstBeat + idx * spb);
    },
    [settings.quantize, activeTrack]
  );

  const cueButton = useCallback(() => {
    if (!activeTrack) return;
    if (playing) {
      pausePlayback();
      seekTo(cuePoint);
    } else {
      const pt = snap(position);
      setCuePoint(pt);
      toast(`CUE fijado en ${fmtClock(pt, true)}`, "info");
    }
  }, [activeTrack, playing, pausePlayback, seekTo, cuePoint, snap, position, toast]);

  const nudge = useCallback(
    (beats: number) => {
      if (!activeTrack || !activeTrack.bpm) return;
      const spb = 60 / activeTrack.bpm;
      seekTo(position + beats * spb);
    },
    [activeTrack, position, seekTo]
  );

  const updateActiveTrack = useCallback(
    (updater: (tr: EditableTrack) => EditableTrack) => {
      if (!selectedId) return;
      setLibrary((prev) => prev.map((t) => (t.id === selectedId ? updater(t) : t)));
    },
    [selectedId]
  );

  const scaleBpm = (factor: number) => {
    updateActiveTrack((t) => ({
      ...t,
      bpm: Number((t.bpm * factor).toFixed(2)),
      dirty: true,
    }));
  };

  const shiftBeatgrid = (deltaMs: number) => {
    updateActiveTrack((t) => ({
      ...t,
      first_beat_ms: Math.max(0, (t.first_beat_ms || 0) + deltaMs),
      dirty: true,
    }));
  };

  const anchorBeatOne = () => {
    if (!activeTrack) return;
    const ms = Math.max(0, Math.round(position * 1000));
    updateActiveTrack((t) => ({
      ...t,
      first_beat_ms: ms,
      dirty: true,
    }));
    toast(`Pulso 1.1 fijado en ${fmtClock(position, true)}`, "success");
  };

  const handleRunAutoAnalysis = async () => {
    if (!jobId || !activeTrack || analyzing) return;
    setAnalyzing(true);
    try {
      const [bMin, bMax] = settings.bpmRange.split("-").map(Number);
      const res = await autoRekordboxHotCues(jobId, {
        trackIds: [activeTrack.id],
        overwrite: true,
        quantize: settings.quantize,
        bpmMin: bMin || 88,
        bpmMax: bMax || 175,
      });
      const updated = res.tracks.find((t) => t.id === activeTrack.id);
      if (updated) {
        updateActiveTrack((prev) => ({
          ...prev,
          hot_cues: updated.hot_cues,
          cues8: mapCuesTo8Slots(updated.hot_cues),
          dirty: false,
        }));
        toast("Hot Cues detectados y cuantizados automáticamente", "success");
      }
    } catch {
      toast("Error al analizar Hot Cues", "error");
    } finally {
      setAnalyzing(false);
    }
  };

  const clearAllCues = () => {
    updateActiveTrack((t) => ({
      ...t,
      cues8: new Array(8).fill(null),
      dirty: true,
    }));
  };

  const padClick = useCallback(
    (idx: number) => {
      if (!activeTrack) return;
      const cue = activeTrack.cues8[idx];
      if (cue) {
        setFlashPad(idx);
        window.setTimeout(() => setFlashPad((cur) => (cur === idx ? -1 : cur)), 240);
        seekTo(cue.time);
        if (!playing && audioRef.current) {
          audioRef.current
            .play()
            .then(() => setPlaying(true))
            .catch(() => {});
        }
      } else if (cueMode === "manual") {
        const tSec = snap(position);
        updateActiveTrack((tr) => {
          const next = tr.cues8.slice();
          next[idx] = {
            time: tSec,
            label: `Cue ${"ABCDEFGH"[idx]}`,
            color: CUE_COLORS[idx],
          };
          return { ...tr, cues8: next, dirty: true };
        });
      }
    },
    [activeTrack, cueMode, playing, position, seekTo, snap, updateActiveTrack]
  );

  const deleteCue = useCallback(
    (idx: number) => {
      if (!activeTrack || cueMode !== "manual" || !activeTrack.cues8[idx]) return;
      updateActiveTrack((tr) => {
        const next = tr.cues8.slice();
        next[idx] = null;
        return { ...tr, cues8: next, dirty: true };
      });
    },
    [activeTrack, cueMode, updateActiveTrack]
  );

  const renameCue = (idx: number) => {
    if (!activeTrack || !activeTrack.cues8[idx]) return;
    const current = activeTrack.cues8[idx]!;
    const nextLabel = window.prompt(`Nombre del Hot Cue ${"ABCDEFGH"[idx]}:`, current.label);
    if (nextLabel !== null && nextLabel.trim()) {
      updateActiveTrack((tr) => {
        const next = tr.cues8.slice();
        next[idx] = { ...current, label: nextLabel.trim() };
        return { ...tr, cues8: next, dirty: true };
      });
    }
  };

  const handleCueMove = useCallback(
    (idx: number, newTimeSec: number) => {
      updateActiveTrack((tr) => {
        const prev = tr.cues8[idx];
        if (!prev) return tr;
        const next = tr.cues8.slice();
        next[idx] = { ...prev, time: snap(newTimeSec) };
        return { ...tr, cues8: next, dirty: true };
      });
    },
    [snap, updateActiveTrack]
  );

  // Zoom sincronizado con el slider
  const syncZoomSliderFromSpan = useCallback(
    (span: number) => {
      setZoomSpan(span);
      const dur = Math.max(16, activeTrack?.duration_sec || 180);
      const minS = 1.5;
      const ratio = Math.log(span / dur) / Math.log(minS / dur);
      setZoomSlider(Math.max(0, Math.min(100, Math.round(ratio * 100))));
    },
    [activeTrack?.duration_sec]
  );

  const handleZoomSliderInput = (val: number) => {
    setZoomSlider(val);
    const dur = Math.max(16, activeTrack?.duration_sec || 180);
    const minS = 1.5;
    const span = dur * Math.pow(minS / dur, val / 100);
    wfRef.current?.setSpan(span);
  };

  // Guardar y Sobrescribir Hot Cues en export.pdb + ANLZ
  const openOverwriteModal = () => {
    if (!activeTrack) return;
    setOverwriteScope(dirtyCount > 1 ? "dirty" : "current");
    setOverwriteOpen(true);
  };

  const handleDoOverwrite = async () => {
    if (!jobId) return;
    const targets =
      overwriteScope === "dirty"
        ? library.filter((t) => t.dirty)
        : activeTrack
          ? [activeTrack]
          : [];
    if (!targets.length) {
      setOverwriteOpen(false);
      return;
    }

    setOverwriting(true);
    setOverwriteProgress(0.05);
    try {
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        setOverwriteStep(`Guardando cues de ${t.title}…`);
        await saveRekordboxHotCues(jobId, {
          track_id: t.id,
          bpm: t.bpm,
          first_beat_ms: t.first_beat_ms,
          cues: slots8ToPayload(t.cues8),
        });
        setOverwriteProgress(0.1 + ((i + 1) / targets.length) * 0.5);
      }

      setOverwriteStep("Regenerando export.pdb + ANLZ (.DAT/.EXT)…");
      const exp = await exportRekordboxPioneer(jobId, settings.export3BandWaveforms);
      setExportSummary(exp.export_summary);
      setStagingFiles(exp.staging_files);
      setOverwriteProgress(0.9);

      const savedIds = new Set(targets.map((t) => t.id));
      setLibrary((prev) =>
        prev.map((t) => (savedIds.has(t.id) ? { ...t, dirty: false, exported_cdj: true } : { ...t, exported_cdj: true }))
      );

      if (usbDirHandle && exp.staging_files.length) {
        setOverwriteStep(`Escribiendo en ${usbDirHandle.name}…`);
        await copyStagingFilesToHandle(usbDirHandle, exp.staging_files, jobId);
      }
      setOverwriteProgress(1);
      setOverwriteOpen(false);
      toast(`${targets.length} pista(s) actualizadas en la base de datos Pioneer`, "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Error guardando Hot Cues", "error");
    } finally {
      setOverwriting(false);
    }
  };

  const handleDirectHotcueUpload = async (files: FileList | null) => {
    if (!files || !files.length || !jobId) return;
    setUploadingDirectTracks(true);
    try {
      const res = await uploadRekordboxTracks(
        jobId,
        Array.from(files),
        playlistFilter !== "all" ? playlistFilter : "Mi USB",
        true,
        settings.quantize
      );
      const mapped = res.tracks.map(toEditableTrack);
      setLibrary(mapped);
      if (res.added.length > 0) {
        setSelectedId(res.added[0].id);
        toast(`${res.added.length} pista(s) cargadas en la biblioteca`, "success");
      }
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "Error subiendo pistas", "error");
    } finally {
      setUploadingDirectTracks(false);
    }
  };

  // Atajos de teclado globales para el Gestor de Hot Cues
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSettingsOpen(false);
        if (!overwriting) setOverwriteOpen(false);
        setShortcutsOpen(false);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      if (view !== "hotcues" || ["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "c" || e.key === "C") {
        cueButton();
      } else if (e.key === "f" || e.key === "F") {
        setFollow((f) => !f);
      } else if (e.key === "+" || e.key === "=") {
        wfRef.current?.zoomBy(0.7);
      } else if (e.key === "-" || e.key === "_") {
        wfRef.current?.zoomBy(1.4);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        nudge(e.shiftKey ? -4 : -1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        nudge(e.shiftKey ? 4 : 1);
      } else if (e.key >= "1" && e.key <= "8") {
        const idx = Number(e.key) - 1;
        if (e.shiftKey) deleteCue(idx);
        else padClick(idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, overwriting, togglePlay, cueButton, nudge, deleteCue, padClick]);

  // ---------------------------------------------------------------------------
  // Helpers de formato visual
  // ---------------------------------------------------------------------------
  const keyLabel = (k?: string) => {
    const clean = k || "8A";
    return settings.keyNotation === "musical" ? CAMELOT_TO_MUSICAL[clean] || clean : clean;
  };
  const keyColor = (k?: string) => `hsla(${hashHue(k || "8A")}, 75%, 58%, 0.85)`;

  const viewTitle =
    view === "sync" ? "Sincronizar a USB Pioneer" : "Gestor de Hot Cues";
  const viewSubtitle =
    view === "sync"
      ? "Asistente en 3 pasos: elige origen, destino y deja que el motor haga el resto."
      : "Forma de onda 3-bandas, Beatgrid Zero-Drift y 8 pads cuantizados al pulso.";

  const canGoStep = (n: 1 | 2 | 3) => {
    if (n === 1) return runState !== "running";
    if (n === 2) return queue.length > 0 && runState !== "running";
    if (n === 3) return runState !== "idle";
    return false;
  };

  return (
    <div
      className={`dj-cockpit font-sans antialiased text-[14px] ${
        settings.reduceMotion ? "reduce-motion" : ""
      }`}
      style={{ ["--accent-rgb" as string]: activeAccentRgb }}
    >
      <div className="dj-cockpit-bg" />

      {/* Audio oculto + selectores de archivo */}
      <audio
        ref={audioRef}
        preload="auto"
        onEnded={() => {
          setPlaying(false);
          setPosition(0);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory soportado en navegadores Chromium/Safari/Firefox
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          void handleUploadLocalBatch(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".mp3,.wav,.flac,.aiff,.aif,.m4a"
        className="hidden"
        onChange={(e) => {
          void handleUploadLocalBatch(e.target.files, "Archivos locales");
          e.target.value = "";
        }}
      />
      <input
        ref={cookieInputRef}
        type="file"
        accept=".txt"
        className="hidden"
        onChange={(e) => {
          void handleCookieFileSelected(e.target.files?.[0] || null);
          e.target.value = "";
        }}
      />
      <input
        ref={directHotcueUploadRef}
        type="file"
        multiple
        accept=".mp3,.wav,.flac,.aiff,.aif,.m4a"
        className="hidden"
        onChange={(e) => {
          void handleDirectHotcueUpload(e.target.files);
          e.target.value = "";
        }}
      />

      {/* =====================================================================
          SIDEBAR FLOTANTE EN PÍLDORA
          ===================================================================== */}
      <aside className="sidebar">
        <div className="sidebar-logo" title="DJ Studio Sync">
          <Disc3 className="w-6 h-6" />
        </div>

        <button
          type="button"
          className={`nav-item ${view === "sync" && !settingsOpen ? "is-active" : ""}`}
          onClick={() => {
            setView("sync");
            setSettingsOpen(false);
          }}
        >
          <ArrowDownToLine className="w-5 h-5" />
          {runState === "running" && <span className="nav-dot" />}
          <span className="nav-tip">Sincronizar / Descargar</span>
        </button>

        <button
          type="button"
          className={`nav-item ${view === "hotcues" && !settingsOpen ? "is-active" : ""}`}
          onClick={() => {
            setView("hotcues");
            setSettingsOpen(false);
          }}
        >
          <AudioWaveform className="w-5 h-5" />
          {dirtyCount > 0 && <span className="nav-dot" />}
          <span className="nav-tip">Gestor de Hot Cues</span>
        </button>

        <button
          type="button"
          className={`nav-item ${settingsOpen ? "is-active" : ""}`}
          onClick={() => setSettingsOpen(true)}
        >
          <Settings2 className="w-5 h-5" />
          <span className="nav-tip">Ajustes</span>
        </button>

        <div className="sidebar-sep" />

        <button type="button" className="nav-item" onClick={() => setShortcutsOpen(true)}>
          <Keyboard className="w-5 h-5" />
          <span className="nav-tip">Atajos de teclado</span>
        </button>
      </aside>

      {/* =====================================================================
          CONTENEDOR PRINCIPAL
          ===================================================================== */}
      <div className="relative z-10 pl-4 md:pl-[116px] pr-4 md:pr-6 py-5 pb-24 md:pb-8 min-h-[calc(100vh-56px)] flex flex-col gap-5">
        {/* TOPBAR */}
        <header className="flex items-center justify-between gap-6 flex-wrap">
          <div className="min-w-0">
            <p className="eyebrow">DJ Studio Sync</p>
            <h1 className="font-display text-[26px] font-semibold text-white tracking-tight leading-tight">
              {viewTitle}
            </h1>
            <p className="text-[13px] text-zinc-500 mt-0.5">{viewSubtitle}</p>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {/* Píldora USB */}
            <button
              type="button"
              onClick={() => void handlePickUsbFolder()}
              className="pill"
              title="Haz clic para vincular la carpeta raíz de tu USB Pioneer"
            >
              <svg className="gauge w-6 h-6" viewBox="0 0 24 24">
                <circle className="g-track" cx="12" cy="12" r="9" fill="none" strokeWidth="3" />
                <circle
                  className="g-value"
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  strokeWidth="3"
                  style={gaugeDashObj(9, usbDirHandle ? 0.35 : exportSummary ? 1 : 0)}
                />
              </svg>
              {usbDirHandle ? (
                <span>
                  <strong>{usbDirHandle.name}</strong>{" "}
                  <span className="text-zinc-600 mx-1">·</span>
                  <span className="font-num text-emerald-300">USB conectado</span>
                </span>
              ) : (
                <span>{exportSummary ? "ZIP USB listo" : "Vincular USB"}</span>
              )}
            </button>

            {/* Píldora Spotify */}
            <button
              type="button"
              className="pill"
              onClick={() => {
                setSettingsTab("accounts");
                setSettingsOpen(true);
              }}
            >
              <span className={`status-dot ${settings.spotifyConnected ? "is-live" : ""}`} />
              <span>Spotify</span>
              <strong>{settings.spotifyConnected ? "Conectado" : "Público / OAuth"}</strong>
            </button>

            {/* Píldora Motor */}
            <div className="pill">
              <span className="pill-icon">
                <Activity className="w-3.5 h-3.5" />
              </span>
              {runState === "running" ? (
                <span>
                  Sincronizando{" "}
                  <strong className="font-num">{Math.round(runPercent * 100)}%</strong>
                </span>
              ) : (
                <span>
                  Motor <strong>listo</strong>
                </span>
              )}
            </div>

            {/* Píldora Calidad */}
            <div className="pill hidden xl:inline-flex">
              <span className="pill-icon">
                <Gauge className="w-3.5 h-3.5" />
              </span>
              <strong className="font-num">{qualityLabel}</strong>
            </div>

            {/* Reloj */}
            <div className="pill font-num">
              <strong>{clock || "00:00"}</strong>
            </div>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title="Ajustes"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0">
          {/* =================================================================
              VISTA 1 · ASISTENTE DE 3 PASOS (SINCRONIZAR / DESCARGAR)
              ================================================================= */}
          {view === "sync" && (
            <section className="flex flex-col gap-5 anim-fade-up">
              {/* STEPPER */}
              <div className="card p-2 flex items-center gap-1">
                {(
                  [
                    { n: 1, title: "Origen" },
                    { n: 2, title: "Organización" },
                    { n: 3, title: "Progreso" },
                  ] as const
                ).map((s, i) => (
                  <div key={s.n} className={`flex items-center gap-1 ${i < 2 ? "flex-1" : ""}`}>
                    <button
                      type="button"
                      className={`step-chip ${step === s.n ? "is-active" : ""} ${
                        step > s.n ? "is-done" : ""
                      }`}
                      disabled={!canGoStep(s.n)}
                      onClick={() => canGoStep(s.n) && setStep(s.n)}
                    >
                      <span className="step-num">
                        {step > s.n ? <Check className="w-4 h-4" /> : s.n}
                      </span>
                      <span className="hidden md:block">
                        <span className="block text-[10.5px] uppercase tracking-wider text-zinc-500">
                          Paso {s.n}
                        </span>
                        <span className="block text-[13.5px] font-medium text-white">
                          {s.title}
                        </span>
                      </span>
                    </button>
                    {i < 2 && (
                      <div className="step-line">
                        <div style={{ width: `${step > s.n ? 100 : 0}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* ===================== PASO 1 · ORIGEN ===================== */}
              {step === 1 && (
                <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-5 anim-fade-up">
                  <div className="card p-6 flex flex-col gap-5 min-w-0">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div>
                        <h2 className="card-title">¿De dónde sacamos la música?</h2>
                        <p className="card-sub">
                          Pega cualquier enlace de Spotify o SoundCloud, añade una carpeta del PC o
                          elige tus playlists y proyectos.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setAccountsOpen((v) => !v)}
                      >
                        {accountsOpen ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <KeyRound className="w-4 h-4" />
                        )}
                        <span>{accountsOpen ? "Ocultar cuentas" : "Conectar cuentas"}</span>
                      </button>
                    </div>

                    {/* Barra unificada de enlaces */}
                    <div className="flex flex-col gap-2">
                      <form className="flex gap-2 flex-wrap sm:flex-nowrap" onSubmit={handleResolveUrl}>
                        <div className="relative flex-1 min-w-[220px]">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500">
                            <Link2 className="w-4 h-4" />
                          </span>
                          <input
                            className={`input has-icon ${urlError ? "input-error" : ""}`}
                            value={urlInput}
                            onChange={(e) => {
                              setUrlInput(e.target.value);
                              if (urlError) setUrlError(false);
                            }}
                            placeholder="Pega cualquier enlace de Spotify o SoundCloud (playlist, álbum, set, likes o canción)…"
                            disabled={resolving}
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-primary min-w-[132px]"
                          disabled={!urlInput.trim() || resolving}
                        >
                          {resolving ? (
                            <>
                              <Loader2 className="w-4 h-4 spin" />
                              Resolviendo
                            </>
                          ) : (
                            <>
                              <Plus className="w-4 h-4" />
                              Añadir
                            </>
                          )}
                        </button>
                      </form>
                      {resolving && <div className="h-[64px] rounded-[18px] shimmer" />}
                    </div>

                    {/* Panel plegable de conexión de cuentas */}
                    {accountsOpen && (
                      <div className="card-inner p-5 flex flex-col gap-4 anim-fade-up">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-full grid place-items-center bg-[#1ed760]/15 text-[#1ed760] shrink-0">
                              <Music2 className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-white font-medium flex items-center gap-2 flex-wrap">
                                Spotify (playlists privadas y Likes)
                                <span className="badge badge-warn">Solo Spotify Premium</span>
                                <span
                                  className={`badge ${
                                    settings.spotifyConnected ? "badge-ok" : ""
                                  }`}
                                >
                                  {settings.spotifyConnected ? "Conectado" : "No conectado"}
                                </span>
                              </p>
                              <p className="text-[12px] text-zinc-400">
                                Los enlaces públicos de Spotify y SoundCloud funcionan arriba sin
                                conectar cuenta. Conecta OAuth para cargar tus Likes y playlists
                                privadas.
                              </p>
                            </div>
                          </div>
                          {settings.spotifyConnected && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => void handleDisconnectSpotify()}
                            >
                              Desconectar
                            </button>
                          )}
                        </div>

                        {!settings.spotifyConnected && (
                          <div className="flex flex-col gap-3 pt-2 border-t border-white/5">
                            <p className="text-[12px] text-zinc-400">
                              1. Crea una app en{" "}
                              <span className="text-white">developer.spotify.com/dashboard</span> ·
                              2. Añade esta Redirect URI · 3. Introduce tus credenciales:
                            </p>
                            <div className="flex items-center gap-2 bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-[12px]">
                              <span className="text-zinc-400">Redirect URI:</span>
                              <code className="font-num text-[var(--accent)] flex-1 truncate">
                                {spotifyRedirectUri || "Cargando…"}
                              </code>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm !h-7"
                                onClick={() => {
                                  if (spotifyRedirectUri) {
                                    void navigator.clipboard.writeText(spotifyRedirectUri);
                                    toast("Redirect URI copiada", "info");
                                  }
                                }}
                              >
                                <Copy className="w-3.5 h-3.5" />
                                Copiar
                              </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div>
                                <label className="text-[11.5px] text-zinc-400 block mb-1">
                                  Spotify Client ID
                                </label>
                                <input
                                  className="input input-sm font-num"
                                  value={settings.spotifyClientId}
                                  onChange={(e) =>
                                    setSettings((s) => ({ ...s, spotifyClientId: e.target.value }))
                                  }
                                  placeholder="Pega tu Client ID…"
                                />
                              </div>
                              <div>
                                <label className="text-[11.5px] text-zinc-400 block mb-1">
                                  Spotify Client Secret
                                </label>
                                <input
                                  type="password"
                                  className="input input-sm font-num"
                                  value={settings.spotifyClientSecret}
                                  onChange={(e) =>
                                    setSettings((s) => ({
                                      ...s,
                                      spotifyClientSecret: e.target.value,
                                    }))
                                  }
                                  placeholder={
                                    spotifySecretSet
                                      ? "•••••••• (guardado)"
                                      : "Pega tu Client Secret…"
                                  }
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                                <input
                                  className="input input-sm font-num"
                                  value={spotifyManualCode}
                                  onChange={(e) => setSpotifyManualCode(e.target.value)}
                                  placeholder="Opcional: pega URL de redirección si usas callback manual…"
                                />
                                {spotifyManualCode.trim() && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => void handleExchangeManualSpotifyCode()}
                                  >
                                    Validar
                                  </button>
                                )}
                              </div>
                              <button
                                type="button"
                                className="btn btn-spotify btn-sm"
                                onClick={() => void handleSaveAndConnectSpotify()}
                                disabled={connectingSpotify}
                              >
                                {connectingSpotify ? (
                                  <>
                                    <Loader2 className="w-4 h-4 spin" />
                                    Autorizando…
                                  </>
                                ) : (
                                  "Guardar y conectar Spotify"
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="pt-3 border-t border-white/5 flex flex-col gap-2">
                          <p className="text-[12px] text-zinc-400">
                            <strong className="text-white">SoundCloud / Cookies:</strong>{" "}
                            la descarga prueba primero varias vías sin cookies. Solo si YouTube
                            bloquea (error 403 o &quot;confirma que no eres un bot&quot;) hace falta
                            el archivo <span className="font-num text-zinc-300">cookies.txt</span>:
                            es una llave que se saca de tu navegador con la extensión gratuita
                            &quot;Get cookies.txt LOCALLY&quot; mientras tienes YouTube abierto, y
                            se sube aquí. También sirve para sets privados o pistas con
                            restricción de edad:
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="badge">
                              {cookieConfigured
                                ? `✓ ${settings.cookieFileName || "cookies.txt activo"}`
                                : "Sin cookies.txt"}
                            </span>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => cookieInputRef.current?.click()}
                            >
                              <FileText className="w-4 h-4" />
                              Seleccionar cookies.txt
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Rejilla de playlists de Spotify conectado */}
                    {settings.spotifyConnected && spotifyPlaylists.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <p className="eyebrow">Tus playlists de Spotify</p>
                          <span className="text-[12px] text-zinc-500">
                            {spotifyPlaylists.length} disponibles
                          </span>
                        </div>
                        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 max-h-[300px] overflow-y-auto scroll-thin pr-1">
                          {spotifyPlaylists.map((p) => {
                            const queued = isQueued(p.id);
                            return (
                              <button
                                type="button"
                                key={p.id}
                                className={`select-card p-3 flex flex-col gap-3 group ${
                                  queued ? "is-selected" : ""
                                }`}
                                onClick={() =>
                                  toggleSource(
                                    {
                                      id: p.id,
                                      name: p.name,
                                      kind:
                                        p.kind === "likes"
                                          ? "likes"
                                          : "spotify_account_playlist",
                                      value: p.value,
                                      tracks: p.tracks,
                                      duration: p.duration,
                                      hue: p.hue,
                                    },
                                    "spotify"
                                  )
                                }
                              >
                                <div
                                  className="cover w-full aspect-square rounded-[14px]"
                                  style={{ ["--h" as string]: p.hue }}
                                >
                                  <span className="relative z-10 opacity-85">
                                    {p.kind === "likes" ? (
                                      <Heart className="w-8 h-8" />
                                    ) : p.kind === "album" ? (
                                      <Disc3 className="w-8 h-8" />
                                    ) : (
                                      <ListMusic className="w-8 h-8" />
                                    )}
                                  </span>
                                  <span
                                    className={`absolute top-2 right-2 z-10 w-7 h-7 rounded-full grid place-items-center transition ${
                                      queued
                                        ? "bg-[var(--accent)] text-black"
                                        : "bg-black/45 text-white opacity-0 group-hover:opacity-100"
                                    }`}
                                  >
                                    {queued ? (
                                      <Check className="w-4 h-4" />
                                    ) : (
                                      <Plus className="w-4 h-4" />
                                    )}
                                  </span>
                                </div>
                                <div className="min-w-0">
                                  <p className="text-[13px] font-medium text-white truncate">
                                    {p.name}
                                  </p>
                                  <p className="text-[11.5px] text-zinc-500 truncate">
                                    {kindLabel(p.kind)}
                                    {p.tracks > 0 && (
                                      <span className="font-num"> · {p.tracks} pistas</span>
                                    )}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Carpetas y archivos locales */}
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="eyebrow">Carpetas locales de tu equipo</p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={uploadingLocal}
                            onClick={() => filesInputRef.current?.click()}
                          >
                            <Upload className="w-4 h-4" />
                            Añadir archivos…
                          </button>
                          <button
                            type="button"
                            className="btn btn-white btn-sm"
                            disabled={uploadingLocal}
                            onClick={() => folderInputRef.current?.click()}
                          >
                            {uploadingLocal ? (
                              <>
                                <Loader2 className="w-4 h-4 spin" />
                                Subiendo…
                              </>
                            ) : (
                              <>
                                <FolderSearch className="w-4 h-4" />
                                Añadir carpeta…
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div
                        className={`dropzone p-5 flex items-center justify-between gap-4 flex-wrap cursor-pointer ${
                          dropOver ? "is-over" : ""
                        }`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropOver(true);
                        }}
                        onDragLeave={() => setDropOver(false)}
                        onDrop={(e) => void handleDropFiles(e)}
                        onClick={() => filesInputRef.current?.click()}
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-full grid place-items-center bg-white/5 text-zinc-300 shrink-0">
                            <FolderDown className="w-5 h-5" />
                          </div>
                          <div>
                            <p className="text-white text-[13.5px] font-medium">
                              Arrastra archivos o una carpeta aquí, o pulsa “Añadir carpeta…”
                            </p>
                            <p className="text-[12px] text-zinc-500">
                              MP3, AIFF, WAV, FLAC o M4A · análisis automático de BPM y Beatgrid
                            </p>
                          </div>
                        </div>
                      </div>

                      {localFolders.length > 0 && (
                        <div className="flex flex-col gap-2">
                          {localFolders.map((f) => {
                            const queued = isQueued(f.id);
                            return (
                              <button
                                type="button"
                                key={f.id}
                                className={`select-card px-4 py-3 flex items-center gap-4 ${
                                  queued ? "is-selected" : ""
                                }`}
                                onClick={() =>
                                  toggleSource(
                                    {
                                      id: f.id,
                                      name: f.name,
                                      kind: "local_folder",
                                      value: f.id,
                                      tracks: f.track_count,
                                    },
                                    "local"
                                  )
                                }
                              >
                                <div className="w-10 h-10 rounded-xl grid place-items-center bg-white/5 text-zinc-300">
                                  <Folder className="w-5 h-5" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[13.5px] font-medium text-white truncate">
                                    {f.name}
                                  </p>
                                  <p className="text-[11.5px] text-zinc-500 font-num truncate">
                                    {f.track_count} pista(s) ·{" "}
                                    {fmtSize(Math.max(1, Math.round(f.size_bytes / (1024 * 1024))))}
                                  </p>
                                </div>
                                <span
                                  className={`w-7 h-7 rounded-full grid place-items-center ${
                                    queued
                                      ? "bg-[var(--accent)] text-black"
                                      : "bg-white/5 text-zinc-400"
                                  }`}
                                >
                                  {queued ? (
                                    <Check className="w-4 h-4" />
                                  ) : (
                                    <Plus className="w-4 h-4" />
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Proyectos de Beats (Studio Hub) */}
                    {beatProjects.length > 0 && (
                      <div className="flex flex-col gap-3 pt-2 border-t border-white/5">
                        <div className="flex items-center justify-between">
                          <p className="eyebrow">Tus proyectos de Beats (Studio Hub)</p>
                          <span className="text-[12px] text-zinc-500">
                            {beatProjects.length} proyectos
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {beatProjects.map((bp) => {
                            const bid = `beats:${bp.id}`;
                            const queued = isQueued(bid);
                            return (
                              <button
                                type="button"
                                key={bp.id}
                                className={`select-card px-3.5 py-2.5 flex items-center gap-3 ${
                                  queued ? "is-selected" : ""
                                }`}
                                onClick={() =>
                                  toggleSource(
                                    {
                                      id: bid,
                                      name: bp.title,
                                      kind: "beats_project",
                                      value: bid,
                                      tracks: Math.max(1, bp.track_count || 1),
                                    },
                                    "beats"
                                  )
                                }
                              >
                                <div
                                  className="cover w-9 h-9 rounded-xl shrink-0"
                                  style={{ ["--h" as string]: hashHue(bp.title) }}
                                >
                                  <Disc3 className="w-4 h-4 relative z-10" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[13px] font-medium text-white truncate">
                                    {bp.title}
                                  </p>
                                  <p className="text-[11px] text-zinc-500 font-num">
                                    {bp.track_count || 0} pistas
                                  </p>
                                </div>
                                <span
                                  className={`w-6 h-6 rounded-full grid place-items-center ${
                                    queued
                                      ? "bg-[var(--accent)] text-black"
                                      : "bg-white/5 text-zinc-400"
                                  }`}
                                >
                                  {queued ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : (
                                    <Plus className="w-3.5 h-3.5" />
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cola de orígenes */}
                  <div className="card p-6 flex flex-col gap-4 lg:sticky lg:top-5 self-start w-full">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <h2 className="card-title">Cola de orígenes</h2>
                        <span className="badge font-num">{queue.length}</span>
                      </div>
                      {queue.length > 0 && (
                        <button
                          type="button"
                          className="text-[12px] text-zinc-500 hover:text-white transition"
                          onClick={() => setQueue([])}
                        >
                          Vaciar
                        </button>
                      )}
                    </div>

                    {queue.length === 0 ? (
                      <div className="py-10 flex flex-col items-center text-center gap-3">
                        <div className="w-16 h-16 rounded-full grid place-items-center border border-dashed border-white/15 text-zinc-500">
                          <ListPlus className="w-7 h-7" />
                        </div>
                        <p className="text-zinc-400 text-[13px] max-w-[230px]">
                          Aún no hay nada. Pega un enlace de Spotify o SoundCloud, añade una carpeta
                          o elige un proyecto.
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 max-h-[46vh] overflow-y-auto scroll-thin -mr-2 pr-2">
                        {queue.map((q) => {
                          const pColor = providerColor(q.provider);
                          return (
                            <div
                              key={q.uid}
                              className="card-inner px-3 py-2.5 flex items-center gap-3 list-enter"
                            >
                              <div
                                className="w-9 h-9 rounded-xl grid place-items-center shrink-0"
                                style={{
                                  background: `color-mix(in srgb, ${pColor} 16%, transparent)`,
                                  color: pColor,
                                }}
                              >
                                <ProviderIcon provider={q.provider} />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-[13px] text-white font-medium truncate">
                                  {q.name}
                                </p>
                                <p className="text-[11.5px] text-zinc-500">
                                  <span>{kindLabel(q.kind)}</span>
                                  {q.tracks > 0 && (
                                    <span className="font-num"> · {q.tracks} pistas</span>
                                  )}
                                </p>
                              </div>
                              <button
                                type="button"
                                className="icon-btn icon-btn-sm is-danger"
                                onClick={() =>
                                  setQueue((prev) => prev.filter((item) => item.uid !== q.uid))
                                }
                                title="Quitar"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/5">
                      <div>
                        <p className="eyebrow !text-[10px]">Pistas</p>
                        <p className="font-num text-white text-lg">{queueTracks}</p>
                      </div>
                      <div>
                        <p className="eyebrow !text-[10px]">Duración</p>
                        <p className="font-num text-white text-lg">{fmtLong(queueDuration)}</p>
                      </div>
                      <div>
                        <p className="eyebrow !text-[10px]">Tamaño est.</p>
                        <p className="font-num text-white text-lg">{fmtSize(queueSizeMB)}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary w-full"
                      disabled={!queue.length}
                      onClick={() => setStep(2)}
                    >
                      Siguiente
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* ===================== PASO 2 · DESTINO Y ORGANIZACIÓN ===================== */}
              {step === 2 && (
                <div className="flex flex-col gap-5 anim-fade-up">
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    {/* Destino */}
                    <div className="card p-6 flex flex-col gap-5">
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div>
                          <h2 className="card-title">¿Dónde lo guardamos?</h2>
                          <p className="card-sub">
                            USB listo para CDJ / XDJ o una carpeta limpia de tu PC.
                          </p>
                        </div>
                        <div className="seg">
                          <button
                            type="button"
                            className={destType === "usb" ? "is-active" : ""}
                            onClick={() => setDestType("usb")}
                          >
                            <Usb className="w-4 h-4" />
                            USB Pioneer
                          </button>
                          <button
                            type="button"
                            className={destType === "pc" ? "is-active" : ""}
                            onClick={() => setDestType("pc")}
                          >
                            <Monitor className="w-4 h-4" />
                            Carpeta del PC
                          </button>
                        </div>
                      </div>

                      {destType === "usb" ? (
                        <div className="flex flex-col gap-3">
                          <div className="flex items-center justify-between">
                            <p className="eyebrow">Destino USB Pioneer</p>
                            {supportsDirectoryPicker && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => void handlePickUsbFolder()}
                              >
                                <FolderSearch className="w-3.5 h-3.5" />
                                {usbDirHandle ? "Cambiar USB…" : "Vincular unidad USB…"}
                              </button>
                            )}
                          </div>

                          {usbDirHandle && (
                            <div className="select-card is-selected p-4 flex items-center gap-4">
                              <div className="relative w-[62px] h-[62px] shrink-0">
                                <svg className="gauge w-full h-full" viewBox="0 0 68 68">
                                  <circle
                                    className="g-track"
                                    cx="34"
                                    cy="34"
                                    r="28"
                                    fill="none"
                                    strokeWidth="6"
                                  />
                                  <circle
                                    className="g-value"
                                    cx="34"
                                    cy="34"
                                    r="28"
                                    fill="none"
                                    strokeWidth="6"
                                    style={gaugeDashObj(28, 0.35)}
                                  />
                                </svg>
                                <span className="absolute inset-0 grid place-items-center font-num text-[11px] text-white">
                                  USB
                                </span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <p className="text-white font-semibold">{usbDirHandle.name}</p>
                                  <span className="badge badge-ok">Escritura directa activa</span>
                                </div>
                                <p className="text-[12px] text-zinc-400 mt-1">
                                  Al terminar el análisis se copiarán automáticamente{" "}
                                  <span className="font-num">PIONEER/</span> y{" "}
                                  <span className="font-num">Contents/</span> a tu USB.
                                </p>
                              </div>
                              <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-black grid place-items-center shrink-0">
                                <Check className="w-3.5 h-3.5" />
                              </span>
                            </div>
                          )}

                          <div
                            className={`select-card p-4 flex items-center gap-4 ${
                              !usbDirHandle ? "is-selected" : ""
                            }`}
                            onClick={() => setUsbDirHandle(null)}
                            role="button"
                            tabIndex={0}
                          >
                            <div className="w-12 h-12 rounded-2xl grid place-items-center bg-[var(--accent)]/15 text-[var(--accent)] shrink-0">
                              <HardDrive className="w-6 h-6" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-white font-semibold">
                                  Paquete USB Pioneer (.zip universal)
                                </p>
                                <span className="badge badge-accent">FAT32 / exFAT</span>
                              </div>
                              <p className="text-[12px] text-zinc-400 mt-1">
                                Genera <span className="font-num">export.pdb</span>,{" "}
                                <span className="font-num">ANLZ0000.DAT/.EXT/.2EX</span>,{" "}
                                <span className="font-num">rekordbox.xml</span> y{" "}
                                <span className="font-num">Contents/</span> listos para descargar o
                                volcar al Pen.
                              </p>
                            </div>
                            {!usbDirHandle && (
                              <span className="w-6 h-6 rounded-full bg-[var(--accent)] text-black grid place-items-center shrink-0">
                                <Check className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-4">
                          <div>
                            <p className="eyebrow mb-2">Accesos rápidos</p>
                            <div className="flex gap-2 flex-wrap">
                              {["Música_DJ", "Descargas_Sets", "Escritorio_Club"].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  className={`btn btn-sm ${
                                    pcPath === preset ? "btn-white" : "btn-ghost"
                                  }`}
                                  onClick={() => setPcPath(preset)}
                                >
                                  <Music className="w-3.5 h-3.5" />
                                  {preset.replace("_", " ")}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex gap-2">
                            <div className="relative flex-1">
                              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500">
                                <Folder className="w-4 h-4" />
                              </span>
                              <input
                                className="input has-icon font-num text-[13px]"
                                value={pcPath}
                                onChange={(e) => setPcPath(e.target.value)}
                              />
                            </div>
                            {supportsDirectoryPicker && (
                              <button
                                type="button"
                                className="btn btn-white"
                                onClick={() => void handlePickPcFolder()}
                              >
                                <FolderSearch className="w-4 h-4" />
                                Examinar…
                              </button>
                            )}
                          </div>

                          <label
                            className="card-inner p-4 flex items-center gap-4 cursor-pointer"
                            onClick={() => setPcKeepPioneer((v) => !v)}
                          >
                            <div className="flex-1">
                              <p className="text-white text-[13.5px] font-medium">
                                Crear estructura PIONEER / Contents
                              </p>
                              <p className="card-sub">
                                Desactívalo si solo quieres carpetas limpias con los archivos de
                                audio descargados.
                              </p>
                            </div>
                            <span className={`toggle ${pcKeepPioneer ? "is-on" : ""}`} />
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Organización */}
                    <div className="card p-6 flex flex-col gap-5">
                      <div>
                        <h2 className="card-title">¿Cómo lo organizamos?</h2>
                        <p className="card-sub">
                          Se crea una carpeta en <span className="font-num">/Contents</span> y una
                          playlist en rekordbox por cada destino.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          className={`select-card p-4 flex flex-col gap-2 ${
                            orgMode === "auto" ? "is-selected" : ""
                          }`}
                          onClick={() => setOrgMode("auto")}
                        >
                          <div className="flex items-center justify-between">
                            <span className="w-9 h-9 rounded-xl grid place-items-center bg-[var(--accent)]/15 text-[var(--accent)]">
                              <Sparkles className="w-4 h-4" />
                            </span>
                            <span className="badge badge-accent">Recomendado</span>
                          </div>
                          <p className="text-white font-semibold">Automático</p>
                          <p className="text-[12px] text-zinc-500">
                            Respeta el nombre de cada playlist/carpeta. Canciones sueltas →
                            “Canciones sueltas”.
                          </p>
                        </button>

                        <button
                          type="button"
                          className={`select-card p-4 flex flex-col gap-2 ${
                            orgMode === "custom" ? "is-selected" : ""
                          }`}
                          onClick={() => setOrgMode("custom")}
                        >
                          <span className="w-9 h-9 rounded-xl grid place-items-center bg-white/5 text-zinc-300">
                            <PencilRuler className="w-4 h-4" />
                          </span>
                          <p className="text-white font-semibold">Personalizado</p>
                          <p className="text-[12px] text-zinc-500">
                            Elige el nombre destino de cada origen. Nombres iguales se combinan.
                          </p>
                        </button>
                      </div>

                      {orgMode === "custom" && (
                        <div className="card-inner p-2 flex flex-col gap-1 max-h-[250px] overflow-y-auto scroll-thin">
                          {queue.map((q) => {
                            const merged = mergedWith(q);
                            return (
                              <div
                                key={q.uid}
                                className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/[.03]"
                              >
                                <span
                                  className="w-7 h-7 rounded-lg grid place-items-center shrink-0"
                                  style={{ color: providerColor(q.provider) }}
                                >
                                  <ProviderIcon provider={q.provider} />
                                </span>
                                <span className="text-[12.5px] text-zinc-300 w-[36%] truncate">
                                  {q.name}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
                                <div className="flex-1 min-w-0">
                                  <input
                                    className="input input-sm"
                                    list="rb-dest-names"
                                    value={customNames[q.uid] ?? defaultFolder(q)}
                                    onChange={(e) =>
                                      setCustomNames((prev) => ({
                                        ...prev,
                                        [q.uid]: e.target.value,
                                      }))
                                    }
                                  />
                                  {merged.length > 0 && (
                                    <p className="text-[11px] text-[var(--accent)] mt-1 truncate">
                                      Se combinará con: {merged.join(", ")}
                                    </p>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          <datalist id="rb-dest-names">
                            {folderPlan.map((f) => (
                              <option key={f.name} value={f.name} />
                            ))}
                          </datalist>
                        </div>
                      )}

                      {/* Vista previa del árbol */}
                      <div className="card-inner p-4">
                        <p className="eyebrow mb-2">Vista previa en destino</p>
                        <div className="tree">
                          <div className="t-dir">{destRoot}</div>
                          {(destType === "usb" || pcKeepPioneer) && (
                            <div>
                              <span className="t-branch">├─ </span>
                              <span className="t-dir">PIONEER/</span>
                              <span className="text-zinc-600">
                                {" "}
                                rekordbox/export.pdb · USBANLZ/
                              </span>
                            </div>
                          )}
                          {(destType === "usb" || pcKeepPioneer) && (
                            <div>
                              <span className="t-branch">└─ </span>
                              <span className="t-dir">Contents/</span>
                            </div>
                          )}
                          {folderPlan.map((f, i) => (
                            <div
                              key={f.name}
                              className={`${
                                destType === "usb" || pcKeepPioneer ? "pl-6" : "pl-2"
                              } flex items-center gap-2`}
                            >
                              <span className="t-branch">
                                {i === folderPlan.length - 1 ? "└─" : "├─"}
                              </span>
                              <span className="t-dir truncate">{f.name}/</span>
                              <span className="text-zinc-600">
                                ({f.tracks} pistas
                                {f.sources.length > 1
                                  ? ` · ${f.sources.length} orígenes combinados`
                                  : ""}
                                )
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Barra de acciones inferior */}
                  <div className="card p-3 pl-4 flex items-center justify-between gap-4 flex-wrap">
                    <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>
                      <ArrowLeft className="w-4 h-4" />
                      Atrás
                    </button>
                    <p className="text-[13px] text-zinc-400 flex-1 text-center">
                      <span className="font-num text-white">{queueTracks}</span> pistas ·{" "}
                      <span className="font-num text-white">{fmtSize(queueSizeMB)}</span> →{" "}
                      <span className="text-white">{destLabel}</span> ·{" "}
                      <span className="font-num">{qualityLabel}</span>
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canStart}
                      onClick={() => void handleStartTransfer()}
                    >
                      <Zap className="w-4 h-4" />
                      Comenzar descarga y pasar al {destType === "usb" ? "Pen" : "PC"}
                    </button>
                  </div>
                </div>
              )}

              {/* ===================== PASO 3 · PROGRESO + REPORTE ===================== */}
              {step === 3 && (
                <div className="anim-fade-up">
                  {runState === "running" && (
                    <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-5">
                      {/* Medidor circular 230px */}
                      <div className="card p-6 flex flex-col items-center gap-5">
                        <div className="relative w-[230px] h-[230px]">
                          <svg className="gauge w-full h-full" viewBox="0 0 230 230">
                            <circle
                              className="gauge-ticks"
                              cx="115"
                              cy="115"
                              r="108"
                              fill="none"
                              strokeWidth="4"
                              strokeDasharray="1.5 9.8"
                            />
                            <circle
                              className="g-track"
                              cx="115"
                              cy="115"
                              r="92"
                              fill="none"
                              strokeWidth="14"
                            />
                            <circle
                              className="g-value"
                              cx="115"
                              cy="115"
                              r="92"
                              fill="none"
                              strokeWidth="14"
                              style={gaugeDashObj(92, runPercent)}
                            />
                          </svg>
                          <div className="absolute inset-0 flex flex-col items-center justify-center">
                            <span className="font-display text-[52px] font-semibold text-white leading-none font-num">
                              {Math.floor(runPercent * 100)}%
                            </span>
                            <span className="text-[12px] text-zinc-400 mt-2">
                              {phaseLabel(runPhase)}
                            </span>
                            <span className="font-num text-[12px] text-[var(--accent)] mt-1">
                              ETA {runEta}
                            </span>
                          </div>
                        </div>

                        {/* Pista actual */}
                        <div className="card-inner w-full p-4 flex items-center gap-3">
                          <span className="eq">
                            <span />
                            <span />
                            <span />
                            <span />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] text-zinc-500 truncate">
                              {runPhase === "export"
                                ? "Base de datos Pioneer"
                                : runCurrent?.folder || ""}
                            </p>
                            <p className="text-[13.5px] text-white font-medium truncate">
                              {runPhase === "export"
                                ? "export.pdb + ANLZ (.DAT / .EXT / .2EX)"
                                : runCurrent
                                  ? `${runCurrent.artist} — ${runCurrent.title}`
                                  : "Preparando…"}
                            </p>
                          </div>
                        </div>

                        {/* Telemetría */}
                        <div className="grid grid-cols-2 gap-2 w-full">
                          <div className="card-inner p-3">
                            <p className="eyebrow !text-[10px]">Completadas</p>
                            <p className="font-num text-white text-lg">
                              <span>{runDone + runSkipped}</span>
                              <span className="text-zinc-600">
                                {" "}
                                / {Math.max(queueTracks, runTracks.length || 1)}
                              </span>
                            </p>
                          </div>
                          <div className="card-inner p-3">
                            <p className="eyebrow !text-[10px]">Velocidad</p>
                            <p className="font-num text-white text-lg">
                              {runSpeedMBs > 0 ? `${runSpeedMBs.toFixed(1)} MB/s` : "—"}
                            </p>
                          </div>
                          <div className="card-inner p-3">
                            <p className="eyebrow !text-[10px]">Restante</p>
                            <p className="font-num text-white text-lg">{runEta}</p>
                          </div>
                          <div className="card-inner p-3">
                            <p className="eyebrow !text-[10px]">Escrito</p>
                            <p className="font-num text-white text-lg">{fmtSize(runWrittenMB)}</p>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="btn btn-danger w-full"
                          onClick={() => void handleCancelTransfer()}
                        >
                          <Square className="w-4 h-4" />
                          Cancelar transferencia
                        </button>
                      </div>

                      {/* Lista de pistas en vivo + Registro técnico */}
                      <div className="card p-6 flex flex-col gap-4 min-w-0">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <h2 className="card-title">Pistas</h2>
                          <div className="flex gap-2">
                            <span className="badge badge-ok font-num">{runDone} ok</span>
                            <span className="badge badge-warn font-num">{runSkipped} omitidas</span>
                            <span className="badge badge-err font-num">{runErrors} errores</span>
                          </div>
                        </div>

                        <div className="bar">
                          <div style={{ width: `${runPercent * 100}%` }} />
                        </div>

                        <div className="flex flex-col gap-1 min-h-[300px]">
                          {runWindow.length === 0 ? (
                            <div className="py-12 text-center text-zinc-500 text-[13px] flex flex-col items-center gap-2">
                              <Loader2 className="w-5 h-5 spin text-[var(--accent)]" />
                              <span>{phaseLabel(runPhase)}</span>
                            </div>
                          ) : (
                            runWindow.map((t) => (
                              <div
                                key={t.n}
                                className="flex items-center gap-3 px-3 py-2 rounded-xl transition"
                              >
                                <span className="w-7 text-right font-num text-[11px] text-zinc-600">
                                  {t.n}
                                </span>
                                <span
                                  className={`w-6 h-6 rounded-full grid place-items-center shrink-0 ${
                                    t.status === "done"
                                      ? "bg-emerald-400/15 text-emerald-300"
                                      : t.status === "skipped"
                                        ? "bg-amber-400/15 text-amber-300"
                                        : "bg-red-400/15 text-red-300"
                                  }`}
                                >
                                  {t.status === "done" ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : t.status === "skipped" ? (
                                    <SkipForward className="w-3.5 h-3.5" />
                                  ) : (
                                    <X className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[13px] text-white truncate">
                                    {t.artist} — {t.title}
                                  </p>
                                  <p
                                    className={`text-[11px] truncate ${
                                      t.status === "skipped"
                                        ? "text-amber-300/80"
                                        : t.status === "error"
                                          ? "text-red-300/80"
                                          : "text-zinc-500"
                                    }`}
                                  >
                                    {t.reason || t.folder}
                                  </p>
                                </div>
                                <span className="font-num text-[11px] text-zinc-500 w-12 text-right">
                                  {fmtClock(t.duration)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>

                        {/* Registro técnico desplegable */}
                        <div className="card-inner">
                          <button
                            type="button"
                            className="w-full flex items-center justify-between px-4 py-3 text-[12.5px] text-zinc-400 hover:text-white transition"
                            onClick={() => setShowLog((v) => !v)}
                          >
                            <span className="flex items-center gap-2">
                              <Terminal className="w-4 h-4" />
                              Registro técnico{" "}
                              <span className="font-num text-zinc-600">({runLogs.length})</span>
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition ${showLog ? "rotate-180" : ""}`}
                            />
                          </button>
                          {showLog && (
                            <div
                              ref={logBoxRef}
                              className="log px-4 pb-3 max-h-[220px] overflow-y-auto scroll-thin"
                            >
                              {runLogs.map((l, idx) => (
                                <div key={idx} className="whitespace-pre-wrap break-words">
                                  <span className="l-time">{l.t}</span>{" "}
                                  <span className={l.cls}>{l.msg}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 3b · Reporte final */}
                  {(runState === "done" || runState === "cancelled") && runReport && (
                    <div className="grid grid-cols-1 lg:grid-cols-[1fr_420px] gap-5">
                      <div className="card p-8 flex flex-col gap-6">
                        <div className="flex items-center gap-5">
                          <div
                            className={`w-20 h-20 rounded-full grid place-items-center shrink-0 ${
                              runState === "done" ? "bg-[var(--accent)]/15" : "bg-amber-400/15"
                            }`}
                          >
                            <svg
                              viewBox="0 0 40 40"
                              className="w-11 h-11"
                              fill="none"
                              stroke={runState === "done" ? "var(--accent)" : "var(--warn)"}
                              strokeWidth="3.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              {runState === "done" ? (
                                <path className="check-draw" d="M10 21l7 7 14-15" />
                              ) : (
                                <path className="check-draw" d="M20 11v12M20 29v.5" />
                              )}
                            </svg>
                          </div>
                          <div>
                            <p className="eyebrow">
                              {runState === "done"
                                ? "Todo listo para pinchar"
                                : "Transferencia interrumpida"}
                            </p>
                            <h2 className="font-display text-[30px] font-semibold text-white leading-tight">
                              {runState === "done"
                                ? "Transferencia completada"
                                : "Transferencia cancelada"}
                            </h2>
                            <p className="card-sub">
                              {runReport.ok} pistas en {destLabel} · {fmtClock(runReport.elapsed)}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Copiadas</p>
                            <p className="font-num text-[26px] text-white">{runReport.ok}</p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Omitidas</p>
                            <p className="font-num text-[26px] text-amber-300">
                              {runReport.skipped}
                            </p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Errores</p>
                            <p className="font-num text-[26px] text-red-300">{runReport.errors}</p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Escrito</p>
                            <p className="font-num text-[26px] text-white">
                              {fmtSize(runReport.sizeMB)}
                            </p>
                          </div>
                        </div>

                        {writingToFolder && (
                          <div className="card-inner p-4 flex flex-col gap-2">
                            <div className="flex justify-between text-[12.5px]">
                              <span className="text-zinc-300">
                                Escribiendo archivos directamente en la unidad…
                              </span>
                              <span className="font-num text-white">{writeProgressPct}%</span>
                            </div>
                            <div className="bar">
                              <div style={{ width: `${writeProgressPct}%` }} />
                            </div>
                          </div>
                        )}

                        <div>
                          <p className="eyebrow mb-3">Carpetas y playlists creadas</p>
                          <div className="flex flex-col gap-2">
                            {runReport.folders.map((f) => (
                              <div
                                key={f.name}
                                className="card-inner px-4 py-3 flex items-center gap-3"
                              >
                                <FolderCheck className="w-4 h-4 text-[var(--accent)]" />
                                <span className="text-white text-[13.5px] flex-1 truncate">
                                  {f.name}
                                </span>
                                <span className="font-num text-[12px] text-zinc-400">
                                  {f.count} pistas
                                </span>
                              </div>
                            ))}
                            {runReport.folders.length === 0 && (
                              <p className="text-zinc-500 text-[13px]">
                                No se llegó a exportar ninguna pista.
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex gap-2 flex-wrap pt-2">
                          {runState === "done" && jobId && (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => triggerZipDownload(jobId)}
                              >
                                <Download className="w-4 h-4" />
                                Descargar paquete .ZIP
                              </button>
                              {supportsDirectoryPicker && stagingFiles.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-white"
                                  disabled={writingToFolder}
                                  onClick={async () => {
                                    let handle = usbDirHandle || pcDirHandle;
                                    if (!handle) {
                                      try {
                                        const picker = (
                                          window as unknown as {
                                            showDirectoryPicker: (opts?: {
                                              mode?: string;
                                            }) => Promise<FsDirectoryHandle>;
                                          }
                                        ).showDirectoryPicker;
                                        handle = await picker({ mode: "readwrite" });
                                        setUsbDirHandle(handle);
                                      } catch {
                                        return;
                                      }
                                    }
                                    await copyStagingFilesToHandle(handle, stagingFiles, jobId);
                                  }}
                                >
                                  <Usb className="w-4 h-4" />
                                  Copiar directo al USB
                                </button>
                              )}
                            </>
                          )}

                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => {
                              setRunState("idle");
                              setStep(1);
                            }}
                          >
                            <RotateCcw className="w-4 h-4" />
                            Hacer otra transferencia
                          </button>

                          {runReport.issues.some((i) => i.status === "error") && (
                            <button
                              type="button"
                              className="btn btn-warn"
                              onClick={() => void handleStartTransfer(lastSourcesRef.current)}
                            >
                              <RefreshCw className="w-4 h-4" />
                              Reintentar fallidas
                            </button>
                          )}

                          {library.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              onClick={() => setView("hotcues")}
                            >
                              <AudioWaveform className="w-4 h-4" />
                              Revisar Hot Cues
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Incidencias + Log */}
                      <div className="card p-6 flex flex-col gap-4">
                        <div className="flex items-center justify-between">
                          <h2 className="card-title">Incidencias</h2>
                          <span className="badge font-num">{runReport.issues.length}</span>
                        </div>
                        <div className="flex flex-col gap-2 max-h-[52vh] overflow-y-auto scroll-thin -mr-2 pr-2">
                          {runReport.issues.map((t) => (
                            <div
                              key={t.n}
                              className="card-inner px-3 py-2.5 flex items-start gap-3"
                            >
                              <span
                                className={`w-6 h-6 rounded-full grid place-items-center shrink-0 mt-0.5 ${
                                  t.status === "error"
                                    ? "bg-red-400/15 text-red-300"
                                    : "bg-amber-400/15 text-amber-300"
                                }`}
                              >
                                {t.status === "error" ? (
                                  <X className="w-3.5 h-3.5" />
                                ) : (
                                  <SkipForward className="w-3.5 h-3.5" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <p className="text-[13px] text-white truncate">
                                  {t.artist} — {t.title}
                                </p>
                                <p className="text-[11.5px] text-zinc-500">{t.reason}</p>
                              </div>
                            </div>
                          ))}
                          {runReport.issues.length === 0 && (
                            <div className="py-8 text-center text-zinc-500 text-[13px]">
                              Sin incidencias 🎉
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm self-start"
                          onClick={() => setShowLog((v) => !v)}
                        >
                          <Terminal className="w-4 h-4" />
                          <span>{showLog ? "Ocultar registro" : "Ver registro técnico"}</span>
                        </button>
                        {showLog && (
                          <div className="log card-inner p-3 max-h-[210px] overflow-y-auto scroll-thin">
                            {runLogs.map((l, idx) => (
                              <div key={idx} className="whitespace-pre-wrap break-words">
                                <span className="l-time">{l.t}</span>{" "}
                                <span className={l.cls}>{l.msg}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* =================================================================
              VISTA 2 · GESTOR DE HOT CUES
              ================================================================= */}
          {view === "hotcues" && (
            <section className="grid grid-cols-1 lg:grid-cols-[350px_1fr] gap-5 lg:min-h-[660px] xl:h-[calc(100vh-148px)] anim-fade-up">
              {/* Biblioteca izquierda */}
              <div className="card p-4 flex flex-col gap-3 min-h-0">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <h2 className="card-title">Biblioteca</h2>
                    <span className="badge font-num">{filteredLibrary.length}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {dirtyCount > 0 && (
                      <span className="badge badge-warn font-num">{dirtyCount} sin guardar</span>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm !h-7 !px-2.5 !text-[11.5px]"
                      disabled={uploadingDirectTracks}
                      onClick={() => directHotcueUploadRef.current?.click()}
                      title="Añadir pistas de audio a la biblioteca"
                    >
                      {uploadingDirectTracks ? (
                        <Loader2 className="w-3.5 h-3.5 spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      Subir
                    </button>
                  </div>
                </div>

                {/* Selector de Playlist y salto rápido */}
                <div className="grid grid-cols-1 gap-2">
                  <select
                    className="input input-sm"
                    value={playlistFilter}
                    onChange={(e) => setPlaylistFilter(e.target.value)}
                    aria-label="Filtrar por playlist"
                  >
                    <option value="all">Todas las playlists</option>
                    {libraryPlaylists.map((pl) => (
                      <option key={pl} value={pl}>
                        {pl}
                      </option>
                    ))}
                  </select>

                  <select
                    className="input input-sm"
                    value={selectedId || ""}
                    onChange={(e) => setSelectedId(e.target.value)}
                    aria-label="Seleccionar canción específica"
                  >
                    <option value="" disabled>
                      Ir a una canción específica…
                    </option>
                    {filteredLibrary.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.artist} — {t.title} ({t.playlist_name})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Buscador */}
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500">
                    <Search className="w-4 h-4" />
                  </span>
                  <input
                    className="input input-sm has-icon !pl-10"
                    value={trackSearch}
                    onChange={(e) => setTrackSearch(e.target.value)}
                    placeholder="Buscar título, artista, BPM, tonalidad…"
                  />
                </div>

                {/* Filtros de estado CDJ */}
                <div className="flex gap-1.5 flex-wrap">
                  {(
                    [
                      ["all", "Todas"],
                      ["cdj", "Exportadas CDJ"],
                      ["unexported", "Sin exportar"],
                      ["dirty", "Modificadas"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      type="button"
                      key={val}
                      className={`badge transition hover:text-white ${
                        trackFilter === val ? "!bg-white !text-black !border-white" : ""
                      }`}
                      onClick={() => setTrackFilter(val)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* Lista de pistas */}
                <div className="flex-1 min-h-0 overflow-y-auto scroll-thin -mr-2 pr-2 flex flex-col gap-1">
                  {filteredLibrary.map((t) => (
                    <button
                      type="button"
                      key={t.id}
                      className={`track-row ${selectedId === t.id ? "is-selected" : ""}`}
                      onClick={() => setSelectedId(t.id)}
                    >
                      <div
                        className="cover w-10 h-10 rounded-xl shrink-0"
                        style={{ ["--h" as string]: t.hue }}
                      >
                        {jobId && (
                          <img
                            src={getRekordboxCoverUrl(jobId, t.id)}
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                            className="w-full h-full object-cover absolute inset-0 z-10"
                            alt=""
                          />
                        )}
                        {selectedId === t.id && playing && (
                          <span className="relative z-20">
                            <span className="eq">
                              <span />
                              <span />
                              <span />
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] text-white font-medium truncate flex items-center gap-1.5">
                          {t.dirty && (
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-amber-300 shrink-0"
                              title="Cambios sin guardar"
                            />
                          )}
                          <span className="truncate">{t.title}</span>
                        </p>
                        <p className="text-[11.5px] text-zinc-500 truncate">
                          {t.artist} · {t.playlist_name}
                        </p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <div className="cue-dots">
                            {t.cues8.map((c, idx) => (
                              <span
                                key={idx}
                                style={c ? { background: CUE_COLORS[idx] } : undefined}
                              />
                            ))}
                          </div>
                          <span
                            className={`text-[9.5px] font-semibold px-1.5 py-0.5 rounded ${
                              t.exported_cdj
                                ? "bg-emerald-400/15 text-emerald-300"
                                : "bg-white/5 text-zinc-500"
                            }`}
                          >
                            {t.exported_cdj ? "CDJ" : "Local"}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="font-num text-[12px] text-white">{t.bpm.toFixed(1)}</span>
                        <span className="key-badge" style={{ background: keyColor(t.key) }}>
                          {keyLabel(t.key)}
                        </span>
                      </div>
                    </button>
                  ))}

                  {filteredLibrary.length === 0 && (
                    <div className="py-10 text-center text-[13px] text-zinc-500 flex flex-col items-center gap-3">
                      <p>
                        {library.length === 0
                          ? "Aún no hay pistas en esta sesión."
                          : "Sin canciones en este filtro."}
                      </p>
                      {library.length === 0 && (
                        <button
                          type="button"
                          className="btn btn-white btn-sm"
                          onClick={() => directHotcueUploadRef.current?.click()}
                        >
                          <Upload className="w-4 h-4" />
                          Subir pistas ahora
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="card-inner px-3 py-2.5 flex items-center justify-between gap-2 text-[12px] text-zinc-400">
                  <span className="flex items-center gap-2 truncate">
                    <Usb className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {usbDirHandle
                        ? `${usbDirHandle.name} · ${library.length} pistas`
                        : `Sesión activa · ${library.length} pistas`}
                    </span>
                  </span>
                  {exportSummary && jobId && (
                    <button
                      type="button"
                      className="text-[var(--accent)] hover:underline font-medium shrink-0"
                      onClick={() => triggerZipDownload(jobId)}
                    >
                      Descargar .ZIP
                    </button>
                  )}
                </div>
              </div>

              {/* Columna derecha: Cabecera + Visor 3-bandas + 8 Pads */}
              {activeTrack ? (
                <div className="flex flex-col gap-5 min-h-0 min-w-0">
                  {/* Cabecera de la pista */}
                  <div className="card p-4 flex items-center gap-4 flex-wrap">
                    <div
                      className="cover w-16 h-16 rounded-2xl shrink-0"
                      style={{ ["--h" as string]: activeTrack.hue }}
                    >
                      {jobId && (
                        <img
                          key={activeTrack.id}
                          src={getRekordboxCoverUrl(jobId, activeTrack.id)}
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                          }}
                          className="w-full h-full object-cover absolute inset-0 z-10"
                          alt=""
                        />
                      )}
                      <span className="relative z-0">
                        <Disc3 className="w-7 h-7" />
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] text-zinc-500 truncate">
                        {activeTrack.exported_cdj ? "Rekordbox CDJ" : "Sesión Studio"} ·{" "}
                        {activeTrack.playlist_name}
                      </p>
                      <h2 className="font-display text-[22px] font-semibold text-white truncate leading-tight">
                        {activeTrack.title}
                      </h2>
                      <p className="text-[13px] text-zinc-400 truncate">{activeTrack.artist}</p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="pill !h-9">
                        <span className="text-zinc-500">BPM</span>
                        <strong className="font-num">{activeTrack.bpm.toFixed(2)}</strong>
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[11px] font-num text-zinc-300"
                          onClick={() => scaleBpm(0.5)}
                          title="Mitad de BPM (÷2)"
                        >
                          ÷2
                        </button>
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[11px] font-num text-zinc-300"
                          onClick={() => scaleBpm(2)}
                          title="Doble de BPM (×2)"
                        >
                          ×2
                        </button>
                      </div>

                      <div className="pill !h-9">
                        <span className="text-zinc-500">Grid</span>
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[11px] font-num text-zinc-300"
                          onClick={() => shiftBeatgrid(-10)}
                          title="Mover rejilla -10ms"
                        >
                          &lt; -10ms
                        </button>
                        <button
                          type="button"
                          className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[11px] font-num text-zinc-300"
                          onClick={() => shiftBeatgrid(10)}
                          title="Mover rejilla +10ms"
                        >
                          +10ms &gt;
                        </button>
                        <button
                          type="button"
                          className="px-2 py-0.5 rounded bg-[var(--accent)]/20 hover:bg-[var(--accent)]/30 text-[11px] font-medium text-[var(--accent)]"
                          onClick={anchorBeatOne}
                          title="Fijar primer beat (1.1) en el cabezal"
                        >
                          Fijar 1.1 aquí
                        </button>
                      </div>

                      <div className="pill !h-9">
                        <span className="text-zinc-500">Key</span>
                        <span
                          className="key-badge"
                          style={{ background: keyColor(activeTrack.key) }}
                        >
                          {keyLabel(activeTrack.key)}
                        </span>
                      </div>

                      <div className="pill !h-9">
                        <strong className="font-num">{fmtClock(activeTrack.duration_sec)}</strong>
                      </div>

                      <div className="pill !h-9 hidden 2xl:inline-flex">
                        <span className="font-num">{activeTrack.bitrate || 320} kbps</span>
                      </div>
                    </div>
                  </div>

                  {/* Tarjeta del Visor de Onda */}
                  <div className="card p-4 flex flex-col gap-3 flex-1 min-h-[320px]">
                    {/* Barra de modo */}
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="seg seg-sm">
                          <button
                            type="button"
                            className={cueMode === "auto" ? "is-active" : ""}
                            onClick={() => setCueMode("auto")}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Automático
                          </button>
                          <button
                            type="button"
                            className={cueMode === "manual" ? "is-active" : ""}
                            onClick={() => setCueMode("manual")}
                          >
                            <Hand className="w-3.5 h-3.5" />
                            Manual
                          </button>
                        </div>

                        <label
                          className="flex items-center gap-2 text-[12px] text-zinc-400 cursor-pointer select-none"
                          onClick={() => setSettings((s) => ({ ...s, quantize: !s.quantize }))}
                        >
                          <span
                            className={`toggle scale-90 ${settings.quantize ? "is-on" : ""}`}
                          />
                          Cuantizar
                        </label>

                        <label
                          className="flex items-center gap-2 text-[12px] text-zinc-400 cursor-pointer select-none"
                          onClick={() => setSettings((s) => ({ ...s, metronome: !s.metronome }))}
                        >
                          <span
                            className={`toggle scale-90 ${settings.metronome ? "is-on" : ""}`}
                          />
                          Metrónomo
                        </label>

                        {analyzing && (
                          <span className="badge badge-accent">
                            <Loader2 className="w-3 h-3 spin" />
                            Analizando frases…
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {cueMode === "auto" && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={analyzing}
                            onClick={() => void handleRunAutoAnalysis()}
                          >
                            <ScanLine className="w-4 h-4" />
                            Analizar de nuevo
                          </button>
                        )}
                        {cueMode === "manual" && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={clearAllCues}
                          >
                            <Eraser className="w-4 h-4" />
                            Borrar todos
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={openOverwriteModal}
                        >
                          <Save className="w-4 h-4" />
                          Sobrescribir en USB
                        </button>
                      </div>
                    </div>

                    {/* Dual Canvas 3-Bandas */}
                    <PioneerWaveformCanvas
                      ref={wfRef}
                      trackId={activeTrack.id}
                      durationSec={Math.max(
                        1,
                        activeTrack.duration_sec || (waveformData?.duration_ms || 180000) / 1000
                      )}
                      bpm={activeTrack.bpm}
                      firstBeatMs={activeTrack.first_beat_ms}
                      low={waveformData?.low}
                      mid={waveformData?.mid}
                      high={waveformData?.high}
                      peaks={waveformData?.peaks}
                      positionSec={position}
                      playing={playing}
                      follow={follow}
                      cueMode={cueMode}
                      cues={activeTrack.cues8}
                      loading={waveLoading}
                      analyzing={analyzing}
                      snap={snap}
                      onSeek={seekTo}
                      onFollowChange={setFollow}
                      onZoomSpanChange={syncZoomSliderFromSpan}
                      onCueClick={padClick}
                      onCueMove={handleCueMove}
                    />

                    {/* Transporte + Zoom */}
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className="transport-btn transport-cue"
                          onClick={cueButton}
                          title="CUE (C)"
                        >
                          CUE
                        </button>
                        <button
                          type="button"
                          className={`transport-btn transport-play ${playing ? "is-playing" : ""}`}
                          onClick={togglePlay}
                          title="Play / Pausa (Espacio)"
                        >
                          {playing ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 fill-current" />
                          )}
                        </button>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm"
                            onClick={() => nudge(-4)}
                            title="−1 compás (Shift+←)"
                          >
                            <ChevronsLeft className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm"
                            onClick={() => nudge(4)}
                            title="+1 compás (Shift+→)"
                          >
                            <ChevronsRight className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="pl-2">
                          <p className="font-num text-white text-[20px] leading-none">
                            <span>{fmtClock(position, true)}</span>
                            <span className="text-zinc-600 text-[13px]">
                              {" "}
                              / {fmtClock(activeTrack.duration_sec)}
                            </span>
                          </p>
                          <p className="font-num text-[11px] text-zinc-500 mt-1">
                            Compás <span className="text-white">{beatInfo.bar}</span> · Pulso{" "}
                            <span className="text-white">{beatInfo.beat}</span>
                            <span className="inline-flex gap-1 ml-1.5 align-middle">
                              {[1, 2, 3, 4].map((b) => (
                                <span
                                  key={b}
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    beatInfo.beat === b
                                      ? b === 1
                                        ? "bg-red-400"
                                        : "bg-[var(--accent)]"
                                      : "bg-white/10"
                                  }`}
                                />
                              ))}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="icon-btn icon-btn-sm"
                          onClick={() => wfRef.current?.zoomBy(1.4)}
                          title="Alejar (−)"
                        >
                          <ZoomOut className="w-4 h-4" />
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          className="range w-28 sm:w-32"
                          value={zoomSlider}
                          style={rangeTrackStyle(zoomSlider, 0, 100)}
                          onChange={(e) => handleZoomSliderInput(Number(e.target.value))}
                        />
                        <button
                          type="button"
                          className="icon-btn icon-btn-sm"
                          onClick={() => wfRef.current?.zoomBy(0.7)}
                          title="Acercar (+)"
                        >
                          <ZoomIn className="w-4 h-4" />
                        </button>
                        <span className="font-num text-[11px] text-zinc-500 w-12">
                          {zoomSpan.toFixed(1)} s
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => wfRef.current?.fit()}
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                          Ajustar
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${follow ? "btn-white" : "btn-ghost"}`}
                          onClick={() => setFollow((f) => !f)}
                          title="Seguir cabezal (F)"
                        >
                          <LocateFixed className="w-3.5 h-3.5" />
                          Seguir
                        </button>
                      </div>
                    </div>

                    <p className="text-[11px] text-zinc-600 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <kbd>Rueda</kbd> zoom
                      </span>
                      <span>
                        <kbd>Arrastrar</kbd> desplazar vista
                      </span>
                      <span>
                        <kbd>Doble clic</kbd> saltar
                      </span>
                      {cueMode === "manual" && (
                        <span>
                          <kbd>Arrastrar bandera</kbd> mover cue
                        </span>
                      )}
                      <span>
                        <kbd>1–8</kbd> pads
                      </span>
                    </p>
                  </div>

                  {/* 8 Pads de Hot Cues A–H */}
                  <div className="card p-4">
                    <div className="flex items-center justify-between mb-3 px-1 flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="card-title !text-[15px]">Hot Cues</h3>
                        <span className="badge font-num">
                          {activeTrack.cues8.filter(Boolean).length} / 8
                        </span>
                      </div>
                      <p className="text-[11.5px] text-zinc-500">
                        {cueMode === "manual"
                          ? "Pad vacío = fijar en el cabezal · clic derecho = borrar · doble clic = renombrar"
                          : "Pulsa un pad para saltar y reproducir desde ese punto"}
                      </p>
                    </div>

                    <div className="grid grid-cols-4 xl:grid-cols-8 gap-2.5">
                      {activeTrack.cues8.map((c, i) => (
                        <button
                          type="button"
                          key={i}
                          className={`pad ${c ? "is-set" : ""} ${flashPad === i ? "flash" : ""}`}
                          style={{ ["--c" as string]: CUE_COLORS[i] }}
                          onClick={() => padClick(i)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            deleteCue(i);
                          }}
                          onDoubleClick={() => renameCue(i)}
                        >
                          <div className="flex items-start justify-between">
                            <span className="pad-letter">{"ABCDEFGH"[i]}</span>
                          </div>
                          {c ? (
                            <div className="mt-2">
                              <p className="text-[12px] text-white font-medium truncate">
                                {c.label}
                              </p>
                              <p className="font-num text-[11px] text-zinc-400">
                                {fmtClock(c.time, true)}
                              </p>
                            </div>
                          ) : (
                            <p className="mt-2 text-[11px] text-zinc-600 leading-tight">
                              {cueMode === "manual"
                                ? `+ Fijar en ${fmtClock(snap(position), true)}`
                                : "Vacío"}
                            </p>
                          )}
                          {c && cueMode === "manual" && (
                            <span
                              className="pad-del"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteCue(i);
                              }}
                            >
                              <X className="w-3 h-3" />
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="card p-10 flex flex-col items-center justify-center text-center gap-4">
                  <div className="w-16 h-16 rounded-full grid place-items-center bg-white/5 text-zinc-400">
                    <AudioWaveform className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="card-title">Selecciona o sube una pista</h3>
                    <p className="card-sub max-w-md mt-1">
                      Transfiere música desde Spotify / SoundCloud en el asistente o sube pistas
                      locales para editar su Beatgrid y sus 8 Hot Cues con precisión de club.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setView("sync")}
                    >
                      Ir a Sincronizar / Descargar
                    </button>
                    <button
                      type="button"
                      className="btn btn-white btn-sm"
                      onClick={() => directHotcueUploadRef.current?.click()}
                    >
                      <Upload className="w-4 h-4" />
                      Subir archivos
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* =====================================================================
          VISTA 3 · MODAL DE AJUSTES (5 PESTAÑAS COMPLETAS)
          ===================================================================== */}
      {settingsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div
            className="modal max-w-[880px] flex flex-col md:flex-row anim-pop"
            style={{ height: "min(640px, calc(100vh - 48px))" }}
          >
            <nav className="settings-nav md:w-[220px] shrink-0 p-4 border-b md:border-b-0 md:border-r border-white/5 flex md:flex-col gap-1 overflow-x-auto">
              <p className="eyebrow px-3 py-2 hidden md:block">Ajustes</p>
              {(
                [
                  ["audio", "Calidad de audio", AudioLines],
                  ["filters", "Filtros", Filter],
                  ["analysis", "Análisis", ScanLine],
                  ["accounts", "Cuentas", UserRound],
                  ["appearance", "Apariencia", Palette],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  type="button"
                  key={id}
                  className={settingsTab === id ? "is-active" : ""}
                  onClick={() => setSettingsTab(id)}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
              <div className="mt-auto px-3 text-[11px] text-zinc-600 leading-relaxed hidden md:block">
                Los cambios se guardan automáticamente en tu perfil.
              </div>
            </nav>

            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              <div className="flex items-center justify-between px-7 pt-6 pb-2">
                <h2 className="font-display text-[22px] font-semibold text-white">
                  {
                    {
                      audio: "Calidad de audio",
                      filters: "Filtros de descarga",
                      analysis: "Análisis y Hot Cues",
                      accounts: "Cuentas conectadas",
                      appearance: "Apariencia",
                    }[settingsTab]
                  }
                </h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setSettingsOpen(false)}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto scroll-thin px-7 pb-4">
                {settingsTab === "audio" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Formato de archivo</p>
                        <p className="card-sub">MP3 es el más compatible con CDJ antiguos.</p>
                      </div>
                      <div className="seg seg-sm">
                        {(["mp3", "aiff", "wav", "flac"] as const).map((f) => (
                          <button
                            type="button"
                            key={f}
                            className={settings.format === f ? "is-active" : ""}
                            onClick={() => setSettings((s) => ({ ...s, format: f }))}
                          >
                            {f.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>

                    {settings.format === "mp3" && (
                      <div className="setting-row">
                        <div>
                          <p className="text-white text-[14px]">Bitrate MP3</p>
                          <p className="card-sub">320 kbps recomendado para sistemas de club.</p>
                        </div>
                        <div className="seg seg-sm">
                          {([128, 192, 256, 320] as const).map((b) => (
                            <button
                              type="button"
                              key={b}
                              className={settings.bitrate === b ? "is-active" : ""}
                              onClick={() => setSettings((s) => ({ ...s, bitrate: b }))}
                            >
                              {b}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Limpiar metadatos de YouTube</p>
                        <p className="card-sub">
                          Elimina etiquetas como “(Official Video)” o “(Lyrics)”.
                        </p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.cleanMetadata ? "is-on" : ""}`}
                        onClick={() =>
                          setSettings((s) => ({ ...s, cleanMetadata: !s.cleanMetadata }))
                        }
                      />
                    </div>

                    <div className="mt-4 card-inner p-4 flex items-center gap-3 text-[13px] text-zinc-400">
                      <HardDrive className="w-4 h-4" />
                      Tamaño medio estimado por pista:{" "}
                      <span className="font-num text-white">{mbPerTrack} MB</span>
                    </div>
                  </div>
                )}

                {settingsTab === "filters" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Tolerancia de duración</p>
                        <p className="card-sub">
                          Diferencia máxima permitida frente a la duración original de Spotify.
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-num text-white text-[13px]">
                          {settings.durationTolerance} s
                        </span>
                        <input
                          type="range"
                          className="range w-40"
                          min={5}
                          max={60}
                          step={5}
                          value={settings.durationTolerance}
                          style={rangeTrackStyle(settings.durationTolerance, 5, 60)}
                          onChange={(e) =>
                            setSettings((s) => ({
                              ...s,
                              durationTolerance: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Solo resultados verificados</p>
                        <p className="card-sub">
                          Filtra versiones con baja calidad o cortes espectrales.
                        </p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.onlyVerified ? "is-on" : ""}`}
                        onClick={() =>
                          setSettings((s) => ({ ...s, onlyVerified: !s.onlyVerified }))
                        }
                      />
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">
                          Copia de seguridad automática del USB
                        </p>
                        <p className="card-sub">
                          Guarda un respaldo de <span className="font-num">PIONEER/</span> antes de
                          exportar.
                        </p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.autoBackup ? "is-on" : ""}`}
                        onClick={() => setSettings((s) => ({ ...s, autoBackup: !s.autoBackup }))}
                      />
                    </div>
                  </div>
                )}

                {settingsTab === "analysis" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Rango de BPM</p>
                        <p className="card-sub">Evita lecturas a doble o mitad de tempo.</p>
                      </div>
                      <div className="seg seg-sm">
                        {(["70-140", "88-175", "100-200"] as const).map((r) => (
                          <button
                            type="button"
                            key={r}
                            className={settings.bpmRange === r ? "is-active" : ""}
                            onClick={() => setSettings((s) => ({ ...s, bpmRange: r }))}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Exportar formas de onda 3-bandas</p>
                        <p className="card-sub">Compatible con CDJ-2000NXS2, CDJ-3000 y XDJ.</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.export3BandWaveforms ? "is-on" : ""}`}
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            export3BandWaveforms: !s.export3BandWaveforms,
                          }))
                        }
                      />
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Notación de tonalidad</p>
                        <p className="card-sub">Ej.: 8A ↔ Am</p>
                      </div>
                      <div className="seg seg-sm">
                        <button
                          type="button"
                          className={settings.keyNotation === "camelot" ? "is-active" : ""}
                          onClick={() => setSettings((s) => ({ ...s, keyNotation: "camelot" }))}
                        >
                          Camelot
                        </button>
                        <button
                          type="button"
                          className={settings.keyNotation === "musical" ? "is-active" : ""}
                          onClick={() => setSettings((s) => ({ ...s, keyNotation: "musical" }))}
                        >
                          Musical
                        </button>
                      </div>
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Cuantizar Hot Cues al pulso</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.quantize ? "is-on" : ""}`}
                        onClick={() => setSettings((s) => ({ ...s, quantize: !s.quantize }))}
                      />
                    </div>
                  </div>
                )}

                {settingsTab === "accounts" && (
                  <div className="flex flex-col gap-3 pt-3">
                    <div className="card-inner p-5 flex flex-col gap-3">
                      <div className="flex items-center gap-4 flex-wrap">
                        <div className="w-12 h-12 rounded-full grid place-items-center bg-[#1ed760]/15 text-[#1ed760]">
                          <Music2 className="w-6 h-6" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-white font-medium flex items-center gap-2 flex-wrap">
                            Spotify
                            <span className="badge badge-warn">Solo Premium</span>
                            <span
                              className={`badge ${settings.spotifyConnected ? "badge-ok" : ""}`}
                            >
                              {settings.spotifyConnected ? "Conectado" : "No conectado"}
                            </span>
                          </p>
                          <p className="card-sub truncate">
                            {settings.spotifyConnected
                              ? spotifyUserName
                              : "Requiere cuenta Spotify Premium. Introduce Client ID y Secret."}
                          </p>
                        </div>
                        {settings.spotifyConnected ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => void handleDisconnectSpotify()}
                          >
                            Desconectar
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm btn-spotify"
                            disabled={connectingSpotify}
                            onClick={() => void handleSaveAndConnectSpotify()}
                          >
                            {connectingSpotify ? "Autorizando…" : "Guardar y conectar"}
                          </button>
                        )}
                      </div>

                      {!settings.spotifyConnected && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/5">
                          <div>
                            <label className="text-[11px] text-zinc-400 block mb-1">
                              Client ID
                            </label>
                            <input
                              className="input input-sm font-num"
                              value={settings.spotifyClientId}
                              onChange={(e) =>
                                setSettings((s) => ({ ...s, spotifyClientId: e.target.value }))
                              }
                              placeholder="Client ID…"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] text-zinc-400 block mb-1">
                              Client Secret
                            </label>
                            <input
                              type="password"
                              className="input input-sm font-num"
                              value={settings.spotifyClientSecret}
                              onChange={(e) =>
                                setSettings((s) => ({ ...s, spotifyClientSecret: e.target.value }))
                              }
                              placeholder={spotifySecretSet ? "•••••••• (guardado)" : "Client Secret…"}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="card-inner p-5 flex flex-col gap-3">
                      <div className="flex items-center gap-4 flex-wrap">
                        <div className="w-12 h-12 rounded-full grid place-items-center bg-[#ff5500]/15 text-[#ff5500]">
                          <Cloud className="w-6 h-6" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-white font-medium flex items-center gap-2">
                            SoundCloud / YouTube Cookies{" "}
                            <span className="badge badge-ok">Enlace directo</span>
                          </p>
                          <p className="card-sub">
                            La descarga prueba primero sin cookies. Solo si YouTube bloquea
                            (403 / &quot;confirma que no eres un bot&quot;), sube aquí tu{" "}
                            <span className="font-num">cookies.txt</span>: se saca de tu navegador
                            con la extensión gratuita &quot;Get cookies.txt LOCALLY&quot; mientras
                            tienes YouTube abierto. También vale para sets privados o restringidos.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => cookieInputRef.current?.click()}
                        >
                          Elegir archivo
                        </button>
                      </div>
                      <div className="text-[12px] font-num text-zinc-400">
                        {cookieConfigured
                          ? `✓ Activo (${settings.cookieFileName || "cookies.txt"})`
                          : "Sin cookies.txt configurado"}
                      </div>
                    </div>

                    <p className="text-[12px] text-zinc-500 px-1 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4" />
                      Las credenciales quedan aisladas en tu sesión privada de Studio Hub.
                    </p>
                  </div>
                )}

                {settingsTab === "appearance" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Color de acento</p>
                        <p className="card-sub">
                          Botones principales, medidores y estados activos.
                        </p>
                      </div>
                      <div className="flex gap-2.5">
                        {ACCENTS.map((a) => (
                          <button
                            type="button"
                            key={a.id}
                            title={a.name}
                            className="w-8 h-8 rounded-full transition hover:scale-110"
                            style={{
                              background: `rgb(${a.rgb})`,
                              boxShadow:
                                settings.accent === a.id
                                  ? `0 0 0 3px #101115, 0 0 0 5px rgb(${a.rgb})`
                                  : "none",
                            }}
                            onClick={() => setSettings((s) => ({ ...s, accent: a.id }))}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="setting-row">
                      <div>
                        <p className="text-white text-[14px]">Reducir animaciones</p>
                        <p className="card-sub">Desactiva microanimaciones y transiciones.</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${settings.reduceMotion ? "is-on" : ""}`}
                        onClick={() =>
                          setSettings((s) => ({ ...s, reduceMotion: !s.reduceMotion }))
                        }
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between px-7 py-4 border-t border-white/5">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSettings((prev) => ({
                      ...DEFAULT_SETTINGS,
                      spotifyConnected: prev.spotifyConnected,
                    }));
                    toast("Ajustes restablecidos", "info");
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restablecer
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setSettingsOpen(false);
                    toast("Ajustes guardados", "success");
                  }}
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL · SOBRESCRIBIR HOT CUES EN USB
          ===================================================================== */}
      {overwriteOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !overwriting) setOverwriteOpen(false);
          }}
        >
          <div className="modal max-w-[500px] p-7 flex flex-col gap-5 anim-pop">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-full grid place-items-center bg-amber-400/15 text-amber-300 shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-display text-[20px] font-semibold text-white">
                  Sobrescribir Hot Cues
                </h2>
                <p className="card-sub mt-1">
                  Se actualizarán los Hot Cues y el Beatgrid en{" "}
                  <span className="font-num text-white">export.pdb</span> y{" "}
                  <span className="font-num text-white">ANLZ (.DAT/.EXT)</span>{" "}
                  {usbDirHandle ? `y se copiarán a ${usbDirHandle.name}` : "y en el paquete .ZIP"}.
                </p>
              </div>
            </div>

            {!overwriting ? (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  className={`select-card p-4 flex items-center gap-3 ${
                    overwriteScope === "current" ? "is-selected" : ""
                  }`}
                  onClick={() => setOverwriteScope("current")}
                >
                  <Music className="w-4 h-4 text-zinc-400" />
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-[13.5px]">Solo esta pista</p>
                    <p className="text-[12px] text-zinc-500 truncate">
                      {activeTrack ? `${activeTrack.artist} — ${activeTrack.title}` : ""}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  className={`select-card p-4 flex items-center gap-3 ${
                    overwriteScope === "dirty" ? "is-selected" : ""
                  }`}
                  disabled={dirtyCount === 0}
                  onClick={() => setOverwriteScope("dirty")}
                >
                  <ListChecks className="w-4 h-4 text-zinc-400" />
                  <div className="flex-1">
                    <p className="text-white text-[13.5px]">Todas las pistas modificadas</p>
                    <p className="text-[12px] text-zinc-500 font-num">
                      {dirtyCount} pista(s) con cambios
                    </p>
                  </div>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex justify-between text-[12.5px]">
                  <span className="text-zinc-300">{overwriteStep}</span>
                  <span className="font-num text-white">
                    {Math.round(overwriteProgress * 100)}%
                  </span>
                </div>
                <div className="bar">
                  <div style={{ width: `${overwriteProgress * 100}%` }} />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={overwriting}
                onClick={() => setOverwriteOpen(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={overwriting}
                onClick={() => void handleDoOverwrite()}
              >
                <Save className="w-4 h-4" />
                Sobrescribir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL · ATAJOS DE TECLADO
          ===================================================================== */}
      {shortcutsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div className="modal max-w-[440px] p-7 anim-pop">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-[20px] font-semibold text-white">
                Atajos · Gestor de Hot Cues
              </h2>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => setShortcutsOpen(false)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col text-[13px]">
              {[
                ["Espacio", "Play / Pausa"],
                ["C", "Botón CUE"],
                ["1 – 8", "Saltar al pad / fijar (Manual)"],
                ["Shift + 1 – 8", "Borrar pad (Manual)"],
                ["← / →", "Mover 1 pulso"],
                ["Shift + ← / →", "Mover 1 compás"],
                ["+ / −", "Zoom"],
                ["F", "Seguir cabezal"],
                ["Esc", "Cerrar ventanas"],
              ].map(([k, desc]) => (
                <div
                  key={k}
                  className="flex items-center justify-between py-2.5 border-b border-white/5 last:border-0"
                >
                  <span className="text-zinc-400">{desc}</span>
                  <kbd>{k}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL · ADVERTENCIA RECOMENDADA DE COOKIES.TXT
          ===================================================================== */}
      {cookieWarningOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCookieWarningOpen(false);
          }}
        >
          <div className="modal max-w-[540px] p-7 anim-pop">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-amber-400/15 text-amber-300 grid place-items-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-display text-[20px] font-semibold text-white leading-tight">
                    Recomendado: sube tu propio cookies.txt
                  </h2>
                  <p className="text-[12.5px] text-zinc-400 mt-0.5">
                    Mejor rendimiento y menos bloqueos en YouTube
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => setCookieWarningOpen(false)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[13.5px] text-zinc-300 leading-relaxed mb-4">
              No tienes ningún <span className="font-num text-white">cookies.txt</span> propio
              configurado. Aunque puedes continuar usando las cookies generales del servidor,
              subir el tuyo evita compartir límites con otros usuarios y mejora mucho la tasa de
              acierto en descargas difíciles.
            </p>

            <div className="card-inner p-4 mb-5 flex flex-col gap-2 text-[12.5px] text-zinc-300">
              <p className="eyebrow !text-[10px] text-amber-300">Cómo conseguirlo en 30 segundos</p>
              <ol className="list-decimal list-inside flex flex-col gap-1.5 leading-relaxed">
                <li>
                  Abre <strong className="text-white">youtube.com</strong> en Chrome, Edge o Brave
                  con tu sesión iniciada.
                </li>
                <li>
                  Instala la extensión gratuita{" "}
                  <strong className="text-white">Get cookies.txt LOCALLY</strong> en tu navegador.
                </li>
                <li>
                  Estando en YouTube, abre la extensión y pulsa{" "}
                  <strong className="text-white">Export</strong> para descargar el archivo{" "}
                  <span className="font-num text-white">cookies.txt</span>.
                </li>
                <li>Súbelo aquí abajo (se guarda solo para tu cuenta).</li>
              </ol>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <label className="btn btn-primary btn-sm cursor-pointer">
                <Upload className="w-4 h-4" />
                Subir mi cookies.txt y descargar
                <input
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0] || null;
                    e.currentTarget.value = "";
                    if (!f) return;
                    await handleCookieFileSelected(f);
                    setCookieWarningOpen(false);
                    const srcs = pendingTransferSources;
                    setPendingTransferSources(null);
                    await handleStartTransfer(srcs || undefined, true);
                  }}
                />
              </label>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setCookieWarningOpen(false);
                  const srcs = pendingTransferSources;
                  setPendingTransferSources(null);
                  void handleStartTransfer(srcs || undefined, true);
                }}
              >
                <SkipForward className="w-4 h-4" />
                {serverCookieAvailable
                  ? "Saltar y usar cookies.txt general"
                  : "Saltar y continuar sin cookies"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          TOASTS FLOTANTES
          ===================================================================== */}
      <div className="fixed bottom-5 right-5 z-[80] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div key={t.id} className="toast anim-pop pointer-events-auto">
            <span
              className={`toast-icon ${
                t.type === "success"
                  ? "bg-emerald-400/15 text-emerald-300"
                  : t.type === "error"
                    ? "bg-red-400/15 text-red-300"
                    : t.type === "warn"
                      ? "bg-amber-400/15 text-amber-300"
                      : "bg-white/10 text-white"
              }`}
            >
              {t.type === "success" ? (
                <Check className="w-3.5 h-3.5" />
              ) : t.type === "error" ? (
                <X className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
            </span>
            <p className="text-white leading-snug pt-0.5">{t.msg}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProviderIcon({ provider }: { provider: QueueItem["provider"] }) {
  if (provider === "spotify") return <Music2 className="w-4 h-4" />;
  if (provider === "soundcloud") return <Cloud className="w-4 h-4" />;
  if (provider === "beats") return <Disc3 className="w-4 h-4" />;
  return <Folder className="w-4 h-4" />;
}

function providerColor(p: QueueItem["provider"]): string {
  if (p === "spotify") return "var(--spotify)";
  if (p === "soundcloud") return "var(--soundcloud)";
  return "rgb(var(--accent-rgb))";
}

function kindLabel(k: string): string {
  if (k.includes("liked") || k === "likes") return "Likes";
  if (k.includes("album")) return "Álbum";
  if (k.includes("track")) return "Pista";
  if (k.includes("beats")) return "Proyecto Beats";
  if (k.includes("folder")) return "Carpeta local";
  if (k.includes("soundcloud_playlist")) return "Set / Playlist";
  return "Playlist";
}

function phaseLabel(p: string): string {
  return (
    {
      resolve: "Resolviendo orígenes…",
      download: "Descargando audio…",
      convert: "Convirtiendo audio…",
      analyze: "Analizando BPM y Beatgrid…",
      export: "Escribiendo base de datos rekordbox…",
    }[p] || "Procesando…"
  );
}

function fmtClock(sec?: number, showMs = false): string {
  if (sec == null || Number.isNaN(sec)) return "0:00";
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  const base = `${m}:${String(r).padStart(2, "0")}`;
  if (!showMs) return base;
  const ms = Math.floor((s % 1) * 10);
  return `${base}.${ms}`;
}

function fmtLong(sec: number): string {
  if (!sec) return "0m";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

function fmtSize(mb: number): string {
  if (!mb) return "0 MB";
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

function gaugeDashObj(r: number, pct: number): React.CSSProperties {
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, pct || 0));
  return {
    strokeDasharray: c,
    strokeDashoffset: c * (1 - p),
  };
}

function rangeTrackStyle(val: number, min: number, max: number): React.CSSProperties {
  const p = ((val - min) / Math.max(1, max - min)) * 100;
  return {
    background: `linear-gradient(90deg, rgb(var(--accent-rgb)) ${p}%, rgba(255,255,255,0.12) ${p}%)`,
  };
}

export default RekordboxApp;
