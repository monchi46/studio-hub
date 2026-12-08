import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  AudioWaveform,
  Check,
  Disc3,
  Download,
  Eraser,
  FolderCheck,
  FolderDown,
  FolderSearch,
  Gauge,
  Hand,
  HardDrive,
  Keyboard,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  Monitor,
  Music,
  Palette,
  Pause,
  PencilRuler,
  Play,
  Plus,
  RotateCcw,
  Save,
  ScanLine,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Usb,
  X,
  Zap,
} from "lucide-react";
import {
  addUrlToRekordbox,
  autoRekordboxHotCues,
  createOrGetRekordboxJob,
  deleteRekordboxTrack,
  exportRekordboxPioneer,
  fetchBeatProjects,
  fetchRekordboxStagingFile,
  fetchRekordboxWaveform,
  getRekordboxAudioUrl,
  getRekordboxCoverUrl,
  getRekordboxZipDownloadUrl,
  importBeatsToRekordbox,
  saveRekordboxHotCues,
  uploadRekordboxTracks,
} from "../../lib/api";
import type {
  BeatProject,
  RekordboxExportSummary,
  RekordboxHotCue,
  RekordboxStagingFile,
  RekordboxTrack,
  RekordboxWaveformData,
} from "../../lib/types";
import { PioneerWaveformCanvas } from "./PioneerWaveformCanvas";
import "./dj-cockpit.css";

const JOB_STORAGE_KEY = "studio_hub_rekordbox_job_id";

const ACCENTS = [
  { id: "lime", name: "Lima Studio", rgb: "198 255 61" },
  { id: "cyan", name: "Cian Club", rgb: "56 189 248" },
  { id: "amber", name: "Ámbar CDJ", rgb: "251 191 36" },
  { id: "rose", name: "Neón", rgb: "244 63 94" },
];

const CUE_COLORS: Record<number, { hex: string; letter: string }> = {
  1: { hex: "#28E214", letter: "A" },
  2: { hex: "#FF9614", letter: "B" },
  3: { hex: "#3296FF", letter: "C" },
  4: { hex: "#DC2828", letter: "D" },
};

function fmtClock(sec?: number | null, withMs = false): string {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  if (!withMs) return `${m}:${String(rem).padStart(2, "0")}`;
  const tenths = Math.floor((s - Math.floor(s)) * 10);
  return `${m}:${String(rem).padStart(2, "0")}.${tenths}`;
}

function fmtSize(bytes: number): string {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function keyColor(key: string): string {
  if (!key) return "#71717a";
  const num = parseInt(key, 10) || 1;
  const hue = ((num - 1) * 30) % 360;
  return `hsl(${hue} 78% 62%)`;
}

function hueForId(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function gaugeDash(r: number, frac: number) {
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, frac));
  return {
    strokeDasharray: `${c}`,
    strokeDashoffset: `${c * (1 - clamped)}`,
  };
}

export function RekordboxApp() {
  const [view, setView] = useState<"sync" | "hotcues">("sync");
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"audio" | "analysis" | "appearance">("audio");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Ajustes visuales y motor
  const [accentId, setAccentId] = useState("lime");
  const [export3Band, setExport3Band] = useState(true);
  const [quantizeCues, setQuantizeCues] = useState(true);
  const [autoCuesOnUpload, setAutoCuesOnUpload] = useState(true);

  // Estado de sesión
  const [jobId, setJobId] = useState("");
  const [tracks, setTracks] = useState<RekordboxTrack[]>([]);
  const [loadingJob, setLoadingJob] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(
    null
  );

  // Paso 1: Origen
  const [urlInput, setUrlInput] = useState("");
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [urlError, setUrlError] = useState(false);
  const [cookieText, setCookieText] = useState("");
  const [playlistName, setPlaylistName] = useState("Mi USB");
  const [dropOver, setDropOver] = useState(false);
  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [selectedBeatProjectId, setSelectedBeatProjectId] = useState("");

  // Paso 2: Destino y organización
  const [destType, setDestType] = useState<"usb" | "zip">("usb");
  const [orgMode, setOrgMode] = useState<"auto" | "custom">("auto");
  const [customPlaylistNames, setCustomPlaylistNames] = useState<Record<string, string>>({});

  // Paso 3: Progreso y exportación
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportSummary, setExportSummary] = useState<RekordboxExportSummary | null>(null);
  const [stagingFiles, setStagingFiles] = useState<RekordboxStagingFile[]>([]);
  const [usbWriteProgress, setUsbWriteProgress] = useState<{ done: number; total: number } | null>(
    null
  );

  // Vista 2: Gestor de Hot Cues
  const [trackSearch, setTrackSearch] = useState("");
  const [playlistFilter, setPlaylistFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string>("");
  const [cueMode, setCueMode] = useState<"auto" | "manual">("manual");
  const [waveData, setWaveData] = useState<RekordboxWaveformData | null>(null);
  const [waveLoading, setWaveLoading] = useState(false);
  const [editorCues, setEditorCues] = useState<RekordboxHotCue[]>([]);
  const [editorBpm, setEditorBpm] = useState(120);
  const [editorFirstBeatMs, setEditorFirstBeatMs] = useState(0);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [savingCues, setSavingCues] = useState(false);
  const [dirtyTrackIds, setDirtyTrackIds] = useState<Set<string>>(new Set());
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Reloj Topbar
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
  );

  useEffect(() => {
    const id = setInterval(() => {
      setClock(new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }));
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  const showToast = useCallback((text: string, type: "success" | "error" | "info" = "info") => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  useEffect(() => {
    let active = true;
    const savedId = localStorage.getItem(JOB_STORAGE_KEY);
    createOrGetRekordboxJob(savedId)
      .then((res) => {
        if (!active) return;
        setJobId(res.job_id);
        localStorage.setItem(JOB_STORAGE_KEY, res.job_id);
        setTracks(res.tracks);
        setExportSummary(res.export_summary);
        setStagingFiles(res.staging_files || []);
        if (res.tracks[0]) setSelectedId(res.tracks[0].id);
      })
      .catch((err) => {
        if (active) showToast(err instanceof Error ? err.message : "Error de sesión", "error");
      })
      .finally(() => {
        if (active) setLoadingJob(false);
      });

    fetchBeatProjects()
      .then((res) => {
        if (!active) return;
        setBeatProjects(res.items || []);
        if (res.items?.[0]) setSelectedBeatProjectId(res.items[0].id);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [showToast]);

  const activeAccentRgb = useMemo(
    () => ACCENTS.find((a) => a.id === accentId)?.rgb || "198 255 61",
    [accentId]
  );

  const playlistsSummary = useMemo(() => {
    const map = new Map<string, { name: string; tracks: number; bytes: number; durationMs: number }>();
    for (const tr of tracks) {
      const targetName =
        orgMode === "custom"
          ? customPlaylistNames[tr.playlist_name] || tr.playlist_name
          : tr.playlist_name;
      const cur = map.get(targetName) || { name: targetName, tracks: 0, bytes: 0, durationMs: 0 };
      cur.tracks += 1;
      cur.bytes += tr.size_bytes;
      cur.durationMs += tr.duration_ms;
      map.set(targetName, cur);
    }
    return Array.from(map.values());
  }, [customPlaylistNames, orgMode, tracks]);

  const totalDurationSec = useMemo(
    () => tracks.reduce((acc, t) => acc + t.duration_sec, 0),
    [tracks]
  );
  const totalBytes = useMemo(() => tracks.reduce((acc, t) => acc + t.size_bytes, 0), [tracks]);

  const libraryPlaylists = useMemo(
    () => Array.from(new Set(tracks.map((t) => t.playlist_name))),
    [tracks]
  );

  const filteredLibrary = useMemo(() => {
    const q = trackSearch.trim().toLowerCase();
    return tracks.filter((t) => {
      if (playlistFilter !== "all" && t.playlist_name !== playlistFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.key.toLowerCase().includes(q) ||
        t.bpm.toFixed(1).includes(q)
      );
    });
  }, [playlistFilter, trackSearch, tracks]);

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedId) || filteredLibrary[0] || null,
    [filteredLibrary, selectedId, tracks]
  );

  // Cargar waveform al entrar a Gestor de Hot Cues o cambiar pista
  useEffect(() => {
    if (view !== "hotcues" || !jobId || !selectedTrack) return;
    let active = true;
    setWaveLoading(true);
    audioRef.current?.pause();
    setPlaying(false);
    setPlayheadMs(0);

    fetchRekordboxWaveform(jobId, selectedTrack.id)
      .then((wf) => {
        if (!active) return;
        setWaveData(wf);
        setEditorCues(wf.cues || []);
        setEditorBpm(wf.bpm);
        setEditorFirstBeatMs(wf.first_beat_ms);
      })
      .catch(() => {
        if (active) setWaveData(null);
      })
      .finally(() => {
        if (active) setWaveLoading(false);
      });

    return () => {
      active = false;
    };
  }, [jobId, selectedTrack?.id, view]);

  async function handleFilesUpload(fileList: FileList | File[] | null) {
    if (!fileList || !jobId) return;
    const files = Array.from(fileList);
    if (!files.length) return;
    setBusyMsg(`Analizando ${files.length} pista(s)...`);
    try {
      const res = await uploadRekordboxTracks(
        jobId,
        files,
        playlistName,
        autoCuesOnUpload,
        quantizeCues
      );
      setTracks(res.tracks);
      if (!selectedId && res.tracks[0]) setSelectedId(res.tracks[0].id);
      setExportSummary(null);
      showToast(`${res.added.length} pista(s) analizada(s) con BPM y Beatgrid`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al subir archivos", "error");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleImportBeats() {
    if (!jobId || !selectedBeatProjectId) return;
    setBusyMsg("Importando beats desde tu proyecto...");
    try {
      const res = await importBeatsToRekordbox(
        jobId,
        selectedBeatProjectId,
        autoCuesOnUpload,
        quantizeCues
      );
      setTracks(res.tracks);
      if (!selectedId && res.tracks[0]) setSelectedId(res.tracks[0].id);
      setExportSummary(null);
      showToast(`${res.added.length} beat(s) importados desde Beats`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al importar beats", "error");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleResolveUrl(e?: React.FormEvent) {
    e?.preventDefault();
    const clean = urlInput.trim();
    if (!clean || !jobId || resolvingUrl) return;
    setUrlError(false);
    setResolvingUrl(true);
    setBusyMsg("Resolviendo y descargando desde Spotify / SoundCloud...");
    try {
      const res = await addUrlToRekordbox(jobId, {
        url: clean,
        auto_cues: autoCuesOnUpload,
        quantize: quantizeCues,
        cookie_text: cookieText || undefined,
      });
      setTracks(res.tracks);
      if (!selectedId && res.tracks[0]) setSelectedId(res.tracks[0].id);
      setExportSummary(null);
      setUrlInput("");
      showToast(
        `${res.added.length} pista(s) descargada(s) en "${res.playlist_name}"` +
          (res.failed?.length ? ` (${res.failed.length} fallida(s))` : ""),
        "success"
      );
    } catch (err) {
      setUrlError(true);
      showToast(err instanceof Error ? err.message : "Error al descargar el enlace", "error");
    } finally {
      setResolvingUrl(false);
      setBusyMsg(null);
    }
  }

  async function handleRemoveTrack(id: string) {
    if (!jobId) return;
    try {
      const res = await deleteRekordboxTrack(jobId, id);
      setTracks(res.tracks);
      setExportSummary(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al quitar pista", "error");
    }
  }

  async function handleStartExport() {
    if (!jobId || tracks.length === 0) return;
    setStep(3);
    setExporting(true);
    setExportProgress(0.18);
    setExportSummary(null);
    const timer = setInterval(() => {
      setExportProgress((p) => (p < 0.88 ? p + 0.07 : p));
    }, 550);

    try {
      const res = await exportRekordboxPioneer(jobId, export3Band);
      setExportProgress(1);
      setExportSummary(res.export_summary);
      setStagingFiles(res.staging_files);
      showToast("Estructura Pioneer (PIONEER/ + Contents/) generada", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al exportar librería Pioneer", "error");
      setStep(2);
    } finally {
      clearInterval(timer);
      setExporting(false);
    }
  }

  async function handleWriteDirectToUsb() {
    if (!jobId || stagingFiles.length === 0) return;
    const picker = (
      window as unknown as {
        showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;
    if (!picker) {
      showToast("Usa Descargar .zip en este navegador", "info");
      return;
    }
    try {
      const rootDir = await picker({ mode: "readwrite" });
      setUsbWriteProgress({ done: 0, total: stagingFiles.length });
      for (let i = 0; i < stagingFiles.length; i++) {
        const item = stagingFiles[i];
        const buf = await fetchRekordboxStagingFile(jobId, item.path);
        const parts = item.path.split("/").filter(Boolean);
        let dirHandle = rootDir;
        for (let p = 0; p < parts.length - 1; p++) {
          dirHandle = await dirHandle.getDirectoryHandle(parts[p], { create: true });
        }
        const fileHandle = await dirHandle.getFileHandle(parts[parts.length - 1], { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(buf);
        await writable.close();
        setUsbWriteProgress({ done: i + 1, total: stagingFiles.length });
      }
      showToast(`USB sincronizado (${stagingFiles.length} archivos)`, "success");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        showToast(err instanceof Error ? err.message : "Error al escribir en USB", "error");
      }
    } finally {
      setUsbWriteProgress(null);
    }
  }

  const handlePadClick = useCallback(
    (slot: number) => {
      if (!selectedTrack) return;
      const existing = editorCues.find((c) => c.slot === slot);
      if (existing && cueMode === "auto") {
        setPlayheadMs(existing.time_ms);
        if (audioRef.current) {
          audioRef.current.currentTime = existing.time_ms / 1000;
          void audioRef.current.play();
        }
        return;
      }
      if (existing && cueMode === "manual") {
        setPlayheadMs(existing.time_ms);
        if (audioRef.current) audioRef.current.currentTime = existing.time_ms / 1000;
        return;
      }
      const ms = Math.round(playheadMs);
      setEditorCues((prev) =>
        [...prev.filter((c) => c.slot !== slot), { slot, time_ms: ms, label: `CUE ${CUE_COLORS[slot]?.letter}` }].sort(
          (a, b) => a.slot - b.slot
        )
      );
      setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
    },
    [cueMode, editorCues, playheadMs, selectedTrack]
  );

  async function handleSaveCurrentCues() {
    if (!jobId || !selectedTrack) return;
    setSavingCues(true);
    try {
      const res = await saveRekordboxHotCues(jobId, {
        track_id: selectedTrack.id,
        bpm: editorBpm,
        first_beat_ms: editorFirstBeatMs,
        cues: editorCues,
      });
      setTracks((prev) => prev.map((t) => (t.id === res.track.id ? res.track : t)));
      setDirtyTrackIds((prev) => {
        const next = new Set(prev);
        next.delete(res.track.id);
        return next;
      });
      setExportSummary(null);
      showToast(`Hot Cues guardados en "${res.track.title}"`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error al guardar cues", "error");
    } finally {
      setSavingCues(false);
    }
  }

  async function handleAutoCuesTrack() {
    if (!jobId || !selectedTrack) return;
    setBusyMsg("Calculando Hot Cues A/B/C...");
    try {
      const res = await autoRekordboxHotCues(jobId, {
        trackIds: [selectedTrack.id],
        overwrite: true,
        quantize: quantizeCues,
      });
      setTracks(res.tracks);
      const updated = res.tracks.find((t) => t.id === selectedTrack.id);
      if (updated) setEditorCues(updated.hot_cues);
      showToast("Hot Cues automáticos aplicados", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Error en Auto-Cues", "error");
    } finally {
      setBusyMsg(null);
    }
  }

  // Atajos de teclado en Gestor de Hot Cues
  useEffect(() => {
    if (view !== "hotcues" || !selectedTrack) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        const slot = Number(e.key);
        if (e.shiftKey) {
          setEditorCues((prev) => prev.filter((c) => c.slot !== slot));
          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
        } else {
          handlePadClick(slot);
        }
      } else if (e.code === "Space") {
        e.preventDefault();
        const el = audioRef.current;
        if (!el) return;
        if (el.paused) void el.play();
        else el.pause();
      } else if (e.key === "Escape") {
        setSettingsOpen(false);
        setShortcutsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlePadClick, selectedTrack, view]);

  const beatInfo = useMemo(() => {
    const beatMs = editorBpm > 0 ? 60000 / editorBpm : 500;
    const rel = Math.max(0, playheadMs - editorFirstBeatMs);
    const totalBeats = Math.floor(rel / beatMs);
    return {
      bar: Math.floor(totalBeats / 4) + 1,
      beat: (totalBeats % 4) + 1,
    };
  }, [editorBpm, editorFirstBeatMs, playheadMs]);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && "showDirectoryPicker" in window;

  if (loadingJob) {
    return (
      <div className="dj-cockpit flex items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-[var(--accent)]" />
      </div>
    );
  }

  return (
    <div
      className="dj-cockpit text-[14px] antialiased"
      style={{ "--accent-rgb": activeAccentRgb } as React.CSSProperties}
    >
      <div className="dj-cockpit-bg" />

      {/* SIDEBAR FLOTANTE EN PÍLDORA */}
      <aside className="sidebar">
        <div className="sidebar-logo" title="DJ Studio Sync">
          <Disc3 className="h-6 w-6" />
        </div>

        <button
          type="button"
          className={`nav-item ${view === "sync" && !settingsOpen ? "is-active" : ""}`}
          onClick={() => {
            setView("sync");
            setSettingsOpen(false);
          }}
        >
          <ArrowDownToLine className="h-5 w-5" />
          {exporting && <span className="nav-dot" />}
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
          <AudioWaveform className="h-5 w-5" />
          {dirtyTrackIds.size > 0 && <span className="nav-dot" />}
          <span className="nav-tip">Gestor de Hot Cues</span>
        </button>

        <button
          type="button"
          className={`nav-item ${settingsOpen ? "is-active" : ""}`}
          onClick={() => setSettingsOpen(true)}
        >
          <Settings2 className="h-5 w-5" />
          <span className="nav-tip">Ajustes</span>
        </button>

        <div className="sidebar-sep" />

        <button type="button" className="nav-item" onClick={() => setShortcutsOpen(true)}>
          <Keyboard className="h-5 w-5" />
          <span className="nav-tip">Atajos de teclado</span>
        </button>
      </aside>

      {/* CONTENEDOR PRINCIPAL */}
      <div className="relative z-10 flex min-h-[calc(100vh-56px)] flex-col gap-5 px-4 py-5 pb-24 md:pb-6 md:pl-[116px] md:pr-6">
        {/* TOPBAR */}
        <header className="flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-0">
            <p className="eyebrow">DJ Studio Sync</p>
            <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-white">
              {view === "sync" ? "Sincronizar / Descargar" : "Gestor de Hot Cues"}
            </h1>
            <p className="mt-0.5 text-[13px] text-zinc-500">
              {view === "sync"
                ? "Prepara tu música en estructura nativa Rekordbox (PIONEER/ + Contents/) para CDJ / XDJ"
                : "Analiza el beatgrid Zero-Drift y ajusta tus puntos A–D sobre la forma de onda"}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="pill">
              <svg className="gauge h-6 w-6" viewBox="0 0 24 24">
                <circle className="g-track" cx="12" cy="12" r="9" fill="none" strokeWidth="3" />
                <circle
                  className="g-value"
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  strokeWidth="3"
                  style={gaugeDash(9, tracks.length > 0 ? Math.min(1, tracks.length / 40) : 0)}
                />
              </svg>
              <span>
                <strong>{destType === "usb" ? "USB Pioneer" : "Archivo .zip"}</strong>
                <span className="mx-1 text-zinc-600">·</span>
                <span className="font-num">{tracks.length} pistas</span>
              </span>
            </div>

            <div className="pill">
              <span className="pill-icon">
                <Activity className="h-3.5 w-3.5" />
              </span>
              {exporting ? (
                <span>
                  Exportando <strong className="font-num">{Math.round(exportProgress * 100)}%</strong>
                </span>
              ) : busyMsg ? (
                <span className="text-amber-300">{busyMsg}</span>
              ) : (
                <span>
                  Motor <strong>listo</strong>
                </span>
              )}
            </div>

            <div className="pill hidden xl:inline-flex">
              <span className="pill-icon">
                <Gauge className="h-3.5 w-3.5" />
              </span>
              <strong className="font-num">{export3Band ? "3-Band PWV7" : "Estándar"}</strong>
            </div>

            <div className="pill font-num">
              <strong>{clock}</strong>
            </div>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSettingsOpen(true)}
              title="Ajustes"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* VISTA 1 · SINCRONIZAR / DESCARGAR (ASISTENTE EN 3 PASOS) */}
        {view === "sync" && (
          <section className="flex flex-col gap-5">
            {/* STEPPER */}
            <div className="card flex items-center gap-1 p-2">
              {[
                { n: 1 as const, title: "Origen" },
                { n: 2 as const, title: "Destino y organización" },
                { n: 3 as const, title: "Exportación Pioneer" },
              ].map((s, idx) => {
                const canClick =
                  s.n === 1 || (s.n === 2 && tracks.length > 0) || (s.n === 3 && Boolean(exportSummary));
                return (
                  <div key={s.n} className={`flex items-center gap-1 ${idx < 2 ? "flex-1" : ""}`}>
                    <button
                      type="button"
                      disabled={!canClick}
                      onClick={() => setStep(s.n)}
                      className={`step-chip ${step === s.n ? "is-active" : ""} ${
                        step > s.n ? "is-done" : ""
                      }`}
                    >
                      <span className="step-num">
                        {step > s.n ? <Check className="h-4 w-4" /> : s.n}
                      </span>
                      <span className="hidden md:block">
                        <span className="block text-[10.5px] uppercase tracking-wider text-zinc-500">
                          Paso {s.n}
                        </span>
                        <span className="block text-[13.5px] font-medium text-white">{s.title}</span>
                      </span>
                    </button>
                    {idx < 2 && (
                      <div className="step-line">
                        <div style={{ width: `${step > s.n ? 100 : 0}%` }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* PASO 1 · ORIGEN */}
            {step === 1 && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_380px]">
                <div className="card flex min-w-0 flex-col gap-5 p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h2 className="card-title">¿De dónde sacamos la música?</h2>
                      <p className="card-sub">
                        Pega cualquier enlace de Spotify o SoundCloud, sube archivos de tu equipo o importa tus Beats.
                      </p>
                    </div>
                  </div>

                  {/* Barra unificada de enlaces (Spotify o SoundCloud) */}
                  <div className="flex flex-col gap-2">
                    <form className="flex gap-2" onSubmit={(e) => void handleResolveUrl(e)}>
                      <div className="relative flex-1">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500">
                          <Link2 className="h-4 w-4" />
                        </span>
                        <input
                          className={`input has-icon ${urlError ? "border-red-400/60" : ""}`}
                          value={urlInput}
                          onChange={(e) => {
                            setUrlInput(e.target.value);
                            setUrlError(false);
                          }}
                          placeholder="Pega cualquier enlace de Spotify o SoundCloud (playlist, álbum, set, likes o canción)…"
                          disabled={resolvingUrl}
                        />
                      </div>
                      <button
                        type="submit"
                        className="btn btn-primary min-w-[128px]"
                        disabled={!urlInput.trim() || resolvingUrl}
                      >
                        {resolvingUrl ? (
                          <span className="flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Bajando
                          </span>
                        ) : (
                          <span className="flex items-center gap-2">
                            <Plus className="h-4 w-4" />
                            Añadir
                          </span>
                        )}
                      </button>
                    </form>
                    {resolvingUrl && <div className="h-[54px] animate-pulse rounded-[18px] bg-white/5" />}
                  </div>

                  {/* Nombre de playlist + Dropzone */}
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="min-w-[200px] flex-1">
                        <label className="mb-1 block text-[11.5px] text-zinc-400">
                          Nombre de playlist en el USB
                        </label>
                        <input
                          className="input input-sm"
                          value={playlistName}
                          onChange={(e) => setPlaylistName(e.target.value)}
                          placeholder="Mi USB"
                        />
                      </div>
                      <label className="btn btn-white btn-sm cursor-pointer">
                        <FolderSearch className="h-4 w-4" />
                        Añadir archivos…
                        <input
                          type="file"
                          accept="audio/*"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            void handleFilesUpload(e.target.files);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>

                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDropOver(true);
                      }}
                      onDragLeave={() => setDropOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDropOver(false);
                        void handleFilesUpload(e.dataTransfer.files);
                      }}
                      className={`dropzone flex flex-wrap items-center justify-between gap-4 p-5 ${
                        dropOver ? "is-over" : ""
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/5 text-zinc-300">
                          <FolderDown className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="text-[13.5px] font-medium text-white">
                            Arrastra tus temas aquí o pulsa “Añadir archivos…”
                          </p>
                          <p className="text-[12px] text-zinc-500">
                            MP3, AIFF, WAV, FLAC o M4A · análisis automático de BPM, Camelot y Beatgrid
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Importar desde Proyectos de Beats */}
                  <div className="card-inner flex flex-col gap-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/5 text-[var(--accent)]">
                          <Disc3 className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-[13.5px] font-medium text-white">
                            Importar desde tus proyectos de Beats
                          </p>
                          <p className="text-[11.5px] text-zinc-500">
                            Carga automáticamente las pistas de un proyecto de Studio Hub
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <select
                        className="input input-sm flex-1"
                        value={selectedBeatProjectId}
                        onChange={(e) => setSelectedBeatProjectId(e.target.value)}
                      >
                        {beatProjects.length === 0 && <option value="">Sin proyectos en Beats</option>}
                        {beatProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} ({p.track_count} pistas)
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedBeatProjectId || Boolean(busyMsg)}
                        onClick={() => void handleImportBeats()}
                        className="btn btn-ghost btn-sm"
                      >
                        <Music className="h-3.5 w-3.5" />
                        Importar proyecto
                      </button>
                    </div>
                  </div>
                </div>

                {/* Cola de orígenes */}
                <div className="card flex w-full flex-col gap-4 self-start p-6 lg:sticky lg:top-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <h2 className="card-title">Cola de pistas</h2>
                      <span className="badge font-num">{tracks.length}</span>
                    </div>
                    {tracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setView("hotcues");
                        }}
                        className="text-[12px] text-zinc-400 transition hover:text-white"
                      >
                        Editar Hot Cues →
                      </button>
                    )}
                  </div>

                  {tracks.length === 0 ? (
                    <div className="flex flex-col items-center gap-3 py-10 text-center">
                      <div className="grid h-16 w-16 place-items-center rounded-full border border-dashed border-white/15 text-zinc-500">
                        <ListPlus className="h-7 w-7" />
                      </div>
                      <p className="max-w-[220px] text-[13px] text-zinc-400">
                        Aún no hay nada. Arrastra archivos o importa un proyecto de Beats.
                      </p>
                    </div>
                  ) : (
                    <div className="scroll-thin -mr-2 flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-2">
                      {tracks.map((tr) => (
                        <div key={tr.id} className="card-inner flex items-center gap-3 px-3 py-2.5">
                          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/5 text-[var(--accent)]">
                            <Music className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-white">{tr.title}</p>
                            <p className="truncate text-[11.5px] text-zinc-500">
                              {tr.playlist_name} ·{" "}
                              <span className="font-num">{tr.bpm.toFixed(1)} BPM</span>
                              {tr.key ? ` · ${tr.key}` : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="icon-btn icon-btn-sm is-danger"
                            onClick={() => void handleRemoveTrack(tr.id)}
                            title="Quitar"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 border-t border-white/5 pt-2">
                    <div>
                      <p className="eyebrow !text-[10px]">Pistas</p>
                      <p className="font-num text-lg text-white">{tracks.length}</p>
                    </div>
                    <div>
                      <p className="eyebrow !text-[10px]">Duración</p>
                      <p className="font-num text-lg text-white">{fmtClock(totalDurationSec)}</p>
                    </div>
                    <div>
                      <p className="eyebrow !text-[10px]">Tamaño est.</p>
                      <p className="font-num text-lg text-white">{fmtSize(totalBytes)}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary w-full"
                    disabled={tracks.length === 0}
                    onClick={() => setStep(2)}
                  >
                    Siguiente
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* PASO 2 · DESTINO Y ORGANIZACIÓN */}
            {step === 2 && (
              <div className="flex flex-col gap-5">
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                  {/* Destino */}
                  <div className="card flex flex-col gap-5 p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <h2 className="card-title">¿Dónde lo guardamos?</h2>
                        <p className="card-sub">
                          Escribe directo al USB en Chrome/Edge o descarga un .zip listo para tu pendrive.
                        </p>
                      </div>
                      <div className="seg">
                        <button
                          type="button"
                          className={destType === "usb" ? "is-active" : ""}
                          onClick={() => setDestType("usb")}
                        >
                          <Usb className="h-4 w-4" />
                          USB Pioneer
                        </button>
                        <button
                          type="button"
                          className={destType === "zip" ? "is-active" : ""}
                          onClick={() => setDestType("zip")}
                        >
                          <Monitor className="h-4 w-4" />
                          Archivo .zip
                        </button>
                      </div>
                    </div>

                    <div className="select-card is-selected flex items-center gap-4 p-4">
                      <div className="relative h-[68px] w-[68px] shrink-0">
                        <svg className="gauge h-full w-full" viewBox="0 0 68 68">
                          <circle className="g-track" cx="34" cy="34" r="28" fill="none" strokeWidth="6" />
                          <circle
                            className="g-value"
                            cx="34"
                            cy="34"
                            r="28"
                            fill="none"
                            strokeWidth="6"
                            style={gaugeDash(28, 1)}
                          />
                        </svg>
                        <span className="font-num absolute inset-0 grid place-items-center text-[12px] text-white">
                          100%
                        </span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-white">
                            {destType === "usb"
                              ? "Escritura directa al Pen Drive"
                              : "Paquete .zip universal (Windows / Mac)"}
                          </p>
                          <span className="badge badge-ok">FAT32 / exFAT · compatible</span>
                        </div>
                        <p className="font-num mt-1 text-[12px] text-zinc-500">
                          {tracks.length} pista(s) · {fmtSize(totalBytes)} estimados
                        </p>
                        <p className="mt-0.5 text-[12px] text-zinc-400">
                          {destType === "usb"
                            ? supportsDirectoryPicker
                              ? "Al terminar podrás elegir la raíz de tu USB y copiar PIONEER/ + Contents/ directo."
                              : "Tu navegador usará descarga en .zip (recomendado: Chrome/Edge para copia directa)."
                            : "Descarga un .zip con PIONEER/, Contents/ y rekordbox.xml listo para descomprimir."}
                        </p>
                      </div>
                    </div>

                    <label
                      className="card-inner flex cursor-pointer items-center gap-4 p-4"
                      onClick={() => setExport3Band((v) => !v)}
                    >
                      <div className="flex-1">
                        <p className="text-[13.5px] font-medium text-white">
                          Exportar formas de onda 3-Bandas (PWV7)
                        </p>
                        <p className="card-sub">
                          Compatible con CDJ-3000, CDJ-2000NXS2 y XDJ-RX3 / AZ.
                        </p>
                      </div>
                      <span className={`toggle ${export3Band ? "is-on" : ""}`} />
                    </label>
                  </div>

                  {/* Organización */}
                  <div className="card flex flex-col gap-5 p-6">
                    <div>
                      <h2 className="card-title">¿Cómo lo organizamos?</h2>
                      <p className="card-sub">
                        Se crea una carpeta en <span className="font-num">/Contents</span> y una playlist en rekordbox por cada nombre.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        className={`select-card flex flex-col gap-2 p-4 ${
                          orgMode === "auto" ? "is-selected" : ""
                        }`}
                        onClick={() => setOrgMode("auto")}
                      >
                        <div className="flex items-center justify-between">
                          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/5 text-[var(--accent)]">
                            <Sparkles className="h-4 w-4" />
                          </span>
                          <span className="badge badge-accent">Recomendado</span>
                        </div>
                        <p className="font-semibold text-white">Automático</p>
                        <p className="text-[12px] text-zinc-500">
                          Respeta el nombre de cada playlist o proyecto importado.
                        </p>
                      </button>

                      <button
                        type="button"
                        className={`select-card flex flex-col gap-2 p-4 ${
                          orgMode === "custom" ? "is-selected" : ""
                        }`}
                        onClick={() => setOrgMode("custom")}
                      >
                        <span className="grid h-9 w-9 place-items-center rounded-xl bg-white/5 text-zinc-300">
                          <PencilRuler className="h-4 w-4" />
                        </span>
                        <p className="font-semibold text-white">Personalizado</p>
                        <p className="text-[12px] text-zinc-500">
                          Renombra o combina playlists antes de generar la base Pioneer.
                        </p>
                      </button>
                    </div>

                    {orgMode === "custom" && (
                      <div className="card-inner scroll-thin flex max-h-[200px] flex-col gap-1 overflow-y-auto p-2">
                        {Array.from(new Set(tracks.map((t) => t.playlist_name))).map((pl) => (
                          <div key={pl} className="flex items-center gap-3 rounded-xl p-2 hover:bg-white/[0.03]">
                            <span className="w-[38%] truncate text-[12.5px] text-zinc-300">{pl}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-zinc-600" />
                            <input
                              className="input input-sm flex-1"
                              value={customPlaylistNames[pl] ?? pl}
                              onChange={(e) =>
                                setCustomPlaylistNames((prev) => ({ ...prev, [pl]: e.target.value }))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Vista previa del árbol en destino */}
                    <div className="card-inner p-4">
                      <p className="eyebrow mb-2">Vista previa en destino</p>
                      <div className="tree">
                        <div className="t-dir">{destType === "usb" ? "USB_PIONEER/" : "Pioneer_USB_Export.zip/"}</div>
                        <div>
                          <span className="t-branch">├─ </span>
                          <span className="t-dir">PIONEER/</span>
                          <span className="text-zinc-600"> rekordbox/export.pdb · USBANLZ/</span>
                        </div>
                        <div>
                          <span className="t-branch">└─ </span>
                          <span className="t-dir">Contents/</span>
                        </div>
                        {playlistsSummary.map((f, i) => (
                          <div key={f.name} className="flex items-center gap-2 pl-6">
                            <span className="t-branch">
                              {i === playlistsSummary.length - 1 ? "└─" : "├─"}
                            </span>
                            <span className="t-dir truncate">{f.name}/</span>
                            <span className="text-zinc-600">({f.tracks} pistas)</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Barra de acciones */}
                <div className="card flex flex-wrap items-center justify-between gap-4 p-3 pl-4">
                  <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>
                    <ArrowLeft className="h-4 w-4" />
                    Atrás
                  </button>
                  <p className="flex-1 text-center text-[13px] text-zinc-400">
                    <span className="font-num text-white">{tracks.length}</span> pistas ·{" "}
                    <span className="font-num text-white">{fmtSize(totalBytes)}</span> →{" "}
                    <span className="text-white">
                      {destType === "usb" ? "USB Pioneer" : "Archivo .zip"}
                    </span>{" "}
                    · <span className="font-num">{export3Band ? "3-Band PWV7" : "Estándar"}</span>
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={tracks.length === 0}
                    onClick={() => void handleStartExport()}
                  >
                    <Zap className="h-4 w-4" />
                    Generar librería Pioneer
                  </button>
                </div>
              </div>
            )}

            {/* PASO 3 · PROGRESO + REPORTE */}
            {step === 3 && (
              <div>
                {exporting ? (
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-[400px_1fr]">
                    <div className="card flex flex-col items-center gap-5 p-6">
                      <div className="relative h-[230px] w-[230px]">
                        <svg className="gauge h-full w-full" viewBox="0 0 230 230">
                          <circle
                            className="gauge-ticks"
                            cx="115"
                            cy="115"
                            r="108"
                            fill="none"
                            strokeWidth="4"
                            strokeDasharray="1.5 9.8"
                          />
                          <circle className="g-track" cx="115" cy="115" r="92" fill="none" strokeWidth="14" />
                          <circle
                            className="g-value"
                            cx="115"
                            cy="115"
                            r="92"
                            fill="none"
                            strokeWidth="14"
                            style={gaugeDash(92, exportProgress)}
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                          <span className="font-num text-[52px] font-semibold leading-none text-white">
                            {Math.round(exportProgress * 100)}%
                          </span>
                          <span className="mt-2 text-[12px] text-zinc-400">
                            Generando export.pdb + ANLZ
                          </span>
                        </div>
                      </div>

                      <div className="card-inner flex w-full items-center gap-3 p-4">
                        <span className="eq">
                          <span />
                          <span />
                          <span />
                          <span />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] text-zinc-500">Base de datos Pioneer</p>
                          <p className="truncate text-[13.5px] font-medium text-white">
                            export.pdb + ANLZ0000 (.DAT/.EXT/.2EX)
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="card flex min-w-0 flex-col gap-4 p-6">
                      <div className="flex items-center justify-between">
                        <h2 className="card-title">Pistas en proceso</h2>
                        <span className="badge badge-accent font-num">{tracks.length} pistas</span>
                      </div>
                      <div className="bar">
                        <div style={{ width: `${exportProgress * 100}%` }} />
                      </div>
                      <div className="scroll-thin flex max-h-[300px] flex-col gap-1 overflow-y-auto">
                        {tracks.map((tr, i) => (
                          <div
                            key={tr.id}
                            className="flex items-center gap-3 rounded-xl bg-white/[0.02] px-3 py-2"
                          >
                            <span className="font-num w-6 text-right text-[11px] text-zinc-600">
                              {i + 1}
                            </span>
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                            <span className="flex-1 truncate text-[13px] text-white">
                              {tr.artist} — {tr.title}
                            </span>
                            <span className="font-num text-[11px] text-zinc-500">
                              {tr.bpm.toFixed(1)} BPM
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  exportSummary && (
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_400px]">
                      <div className="card flex flex-col gap-6 p-8">
                        <div className="flex items-center gap-5">
                          <div
                            className="grid h-20 w-20 shrink-0 place-items-center rounded-full"
                            style={{ backgroundColor: "rgb(var(--accent-rgb) / 0.15)" }}
                          >
                            <svg
                              viewBox="0 0 40 40"
                              className="h-11 w-11"
                              fill="none"
                              stroke="var(--accent)"
                              strokeWidth="3.5"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path className="check-draw" d="M10 21l7 7 14-15" />
                            </svg>
                          </div>
                          <div>
                            <p className="eyebrow">Todo listo para pinchar</p>
                            <h2 className="text-[30px] font-semibold leading-tight text-white">
                              Librería Pioneer generada
                            </h2>
                            <p className="card-sub">
                              {exportSummary.exported_tracks} pistas verificadas con Beatgrid Zero-Drift y Hot Cues
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Pistas</p>
                            <p className="font-num text-[26px] text-white">
                              {exportSummary.exported_tracks}
                            </p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Playlists</p>
                            <p className="font-num text-[26px] text-white">
                              {exportSummary.playlists.length}
                            </p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Archivos</p>
                            <p className="font-num text-[26px] text-white">
                              {exportSummary.file_count}
                            </p>
                          </div>
                          <div className="card-inner p-4">
                            <p className="eyebrow !text-[10px]">Tamaño ZIP</p>
                            <p className="font-num text-[26px] text-white">
                              {fmtSize(exportSummary.zip_size_bytes)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2.5 pt-2">
                          <a
                            href={getRekordboxZipDownloadUrl(jobId)}
                            download="Pioneer_USB_Export.zip"
                            className="btn btn-primary"
                          >
                            <Download className="h-4 w-4" />
                            Descargar .zip ({fmtSize(exportSummary.zip_size_bytes)})
                          </a>

                          {supportsDirectoryPicker && (
                            <button
                              type="button"
                              className="btn btn-white"
                              disabled={Boolean(usbWriteProgress)}
                              onClick={() => void handleWriteDirectToUsb()}
                            >
                              <HardDrive className="h-4 w-4" />
                              {usbWriteProgress
                                ? `Copiando (${usbWriteProgress.done}/${usbWriteProgress.total})...`
                                : "Copiar directo al USB (Chrome/Edge)"}
                            </button>
                          )}

                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setView("hotcues")}
                          >
                            <AudioWaveform className="h-4 w-4" />
                            Revisar Hot Cues
                          </button>

                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setStep(1)}
                          >
                            <RotateCcw className="h-4 w-4" />
                            Añadir más pistas
                          </button>
                        </div>
                      </div>

                      <div className="card flex flex-col gap-4 p-6">
                        <div className="flex items-center justify-between">
                          <h2 className="card-title">Playlists creadas</h2>
                          <span className="badge font-num">{exportSummary.playlists.length}</span>
                        </div>
                        <div className="flex flex-col gap-2">
                          {exportSummary.playlists.map((pl) => (
                            <div key={pl} className="card-inner flex items-center gap-3 px-4 py-3">
                              <FolderCheck className="h-4 w-4 text-[var(--accent)]" />
                              <span className="flex-1 truncate text-[13.5px] text-white">{pl}</span>
                              <span className="badge badge-ok">Verificado</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </section>
        )}

        {/* VISTA 2 · GESTOR DE HOT CUES */}
        {view === "hotcues" && (
          <section className="grid grid-cols-1 gap-5 lg:min-h-[640px] lg:grid-cols-[350px_1fr]">
            {/* Biblioteca */}
            <div className="card flex min-h-0 flex-col gap-3 p-4">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <h2 className="card-title">Biblioteca</h2>
                  <span className="badge font-num">{filteredLibrary.length}</span>
                </div>
                {dirtyTrackIds.size > 0 && (
                  <span className="badge badge-warn font-num">
                    {dirtyTrackIds.size} sin guardar
                  </span>
                )}
              </div>

              <select
                className="input input-sm"
                value={playlistFilter}
                onChange={(e) => setPlaylistFilter(e.target.value)}
              >
                <option value="all">Todas las playlists</option>
                {libraryPlaylists.map((pl) => (
                  <option key={pl} value={pl}>
                    {pl}
                  </option>
                ))}
              </select>

              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500">
                  <Search className="h-4 w-4" />
                </span>
                <input
                  className="input input-sm has-icon !pl-10"
                  value={trackSearch}
                  onChange={(e) => setTrackSearch(e.target.value)}
                  placeholder="Buscar título, artista, BPM, tonalidad…"
                />
              </div>

              <div className="scroll-thin -mr-2 flex max-h-[52vh] flex-1 flex-col gap-1 overflow-y-auto pr-2">
                {filteredLibrary.map((t) => {
                  const isSel = selectedTrack?.id === t.id;
                  const isDirty = dirtyTrackIds.has(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`track-row ${isSel ? "is-selected" : ""}`}
                      onClick={() => setSelectedId(t.id)}
                    >
                      <div
                        className="cover h-10 w-10 shrink-0 rounded-xl"
                        style={{ "--h": hueForId(t.id) } as React.CSSProperties}
                      >
                        <img
                          src={getRekordboxCoverUrl(jobId, t.id)}
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          className="absolute inset-0 z-10 h-full w-full object-cover"
                          alt=""
                        />
                        {isSel && playing ? (
                          <span className="eq relative z-20">
                            <span />
                            <span />
                            <span />
                          </span>
                        ) : (
                          <ListMusic className="relative z-0 h-4 w-4 opacity-80" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-[13px] font-medium text-white">
                          {isDirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" />}
                          <span className="truncate">{t.title}</span>
                        </p>
                        <p className="truncate text-[11.5px] text-zinc-500">
                          {t.artist} · {t.playlist_name}
                        </p>
                        <div className="mt-1 flex items-center gap-1.5">
                          <div className="cue-dots">
                            {[1, 2, 3, 4].map((slot) => {
                              const found = t.hot_cues.find((c) => c.slot === slot);
                              return (
                                <span
                                  key={slot}
                                  style={
                                    found ? { background: CUE_COLORS[slot].hex } : undefined
                                  }
                                />
                              );
                            })}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className="font-num text-[12px] text-white">{t.bpm.toFixed(1)}</span>
                        {t.key && (
                          <span className="key-badge" style={{ background: keyColor(t.key) }}>
                            {t.key}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {filteredLibrary.length === 0 && (
                  <div className="py-10 text-center text-[13px] text-zinc-500">
                    Sube pistas en “Sincronizar” para editar sus Hot Cues.
                  </div>
                )}
              </div>
            </div>

            {/* Columna derecha: cabecera + onda + pads */}
            {selectedTrack ? (
              <div className="flex min-h-0 min-w-0 flex-col gap-5">
                <audio
                  ref={audioRef}
                  src={getRekordboxAudioUrl(jobId, selectedTrack.id)}
                  onTimeUpdate={(e) => setPlayheadMs(Math.round(e.currentTarget.currentTime * 1000))}
                  onPlay={() => setPlaying(true)}
                  onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)}
                  className="hidden"
                />

                {/* Cabecera de la pista */}
                <div className="card flex flex-wrap items-center gap-4 p-4">
                  <div
                    className="cover h-16 w-16 shrink-0 rounded-2xl"
                    style={{ "--h": hueForId(selectedTrack.id) } as React.CSSProperties}
                  >
                    <img
                      src={getRekordboxCoverUrl(jobId, selectedTrack.id)}
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                      className="absolute inset-0 z-10 h-full w-full object-cover"
                      alt=""
                    />
                    <Disc3 className="relative z-0 h-7 w-7" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] text-zinc-500">{selectedTrack.playlist_name}</p>
                    <h2 className="truncate text-[22px] font-semibold leading-tight text-white">
                      {selectedTrack.title}
                    </h2>
                    <p className="truncate text-[13px] text-zinc-400">{selectedTrack.artist}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="pill !h-9">
                      <span className="text-zinc-500">BPM</span>
                      <strong className="font-num">{editorBpm.toFixed(2)}</strong>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorBpm((b) => Math.max(40, b / 2));
                          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                        }}
                        className="font-num rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-white/15"
                      >
                        ÷2
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorBpm((b) => Math.min(260, b * 2));
                          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                        }}
                        className="font-num rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-white/15"
                      >
                        ×2
                      </button>
                    </div>
                    <div className="pill !h-9">
                      <span className="text-zinc-500">Grid</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorFirstBeatMs((ms) => Math.max(0, ms - 10));
                          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                        }}
                        className="font-num rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-white/15"
                      >
                        &lt; -10ms
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorFirstBeatMs((ms) => ms + 10);
                          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                        }}
                        className="font-num rounded bg-white/5 px-1.5 py-0.5 text-[11px] text-zinc-300 hover:bg-white/15"
                      >
                        +10ms &gt;
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditorFirstBeatMs(Math.round(playheadMs));
                          setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                        }}
                        className="rounded bg-white/10 px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:bg-white/15"
                      >
                        Fijar 1.1 aquí
                      </button>
                    </div>
                    {selectedTrack.key && (
                      <div className="pill !h-9">
                        <span className="text-zinc-500">Key</span>
                        <span className="key-badge" style={{ background: keyColor(selectedTrack.key) }}>
                          {selectedTrack.key}
                        </span>
                      </div>
                    )}
                    <div className="pill !h-9">
                      <strong className="font-num">{fmtClock(selectedTrack.duration_sec)}</strong>
                    </div>
                  </div>
                </div>

                {/* Visor de onda */}
                <div className="card flex min-h-[280px] flex-1 flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="seg seg-sm">
                        <button
                          type="button"
                          className={cueMode === "auto" ? "is-active" : ""}
                          onClick={() => setCueMode("auto")}
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Automático
                        </button>
                        <button
                          type="button"
                          className={cueMode === "manual" ? "is-active" : ""}
                          onClick={() => setCueMode("manual")}
                        >
                          <Hand className="h-3.5 w-3.5" />
                          Manual
                        </button>
                      </div>
                      <label
                        className="flex cursor-pointer select-none items-center gap-2 text-[12px] text-zinc-400"
                        onClick={() => setQuantizeCues((v) => !v)}
                      >
                        <span className={`toggle scale-90 ${quantizeCues ? "is-on" : ""}`} />
                        Cuantizar
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      {cueMode === "auto" && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void handleAutoCuesTrack()}
                        >
                          <ScanLine className="h-4 w-4" />
                          Analizar de nuevo
                        </button>
                      )}
                      {cueMode === "manual" && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setEditorCues([]);
                            setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                          }}
                        >
                          <Eraser className="h-4 w-4" />
                          Borrar todos
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={savingCues}
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleSaveCurrentCues()}
                      >
                        <Save className="h-4 w-4" />
                        Guardar cambios
                      </button>
                    </div>
                  </div>

                  {waveLoading || !waveData ? (
                    <div className="grid h-44 place-items-center rounded-xl border border-white/10 bg-[#090a0f]">
                      <div className="flex flex-col items-center gap-2 text-xs text-zinc-400">
                        <AudioWaveform className="h-7 w-7 animate-pulse text-[var(--accent)]" />
                        <span>Cargando forma de onda y Beatgrid…</span>
                      </div>
                    </div>
                  ) : (
                    <PioneerWaveformCanvas
                      peaks={waveData.peaks}
                      durationMs={waveData.duration_ms}
                      bpm={editorBpm}
                      firstBeatMs={editorFirstBeatMs}
                      playheadMs={playheadMs}
                      cues={editorCues}
                      onSeek={(ms) => {
                        setPlayheadMs(ms);
                        if (audioRef.current) audioRef.current.currentTime = ms / 1000;
                      }}
                    />
                  )}

                  {/* Transporte */}
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        className="transport-btn transport-cue"
                        onClick={() => {
                          setPlayheadMs(editorFirstBeatMs);
                          if (audioRef.current) {
                            audioRef.current.pause();
                            audioRef.current.currentTime = editorFirstBeatMs / 1000;
                          }
                        }}
                      >
                        CUE
                      </button>
                      <button
                        type="button"
                        className={`transport-btn transport-play ${playing ? "is-playing" : ""}`}
                        onClick={() => {
                          const el = audioRef.current;
                          if (!el) return;
                          if (el.paused) void el.play();
                          else el.pause();
                        }}
                      >
                        {playing ? (
                          <Pause className="h-5 w-5 fill-current" />
                        ) : (
                          <Play className="h-5 w-5 translate-x-[1px] fill-current" />
                        )}
                      </button>
                      <div className="pl-2">
                        <p className="font-num text-[20px] leading-none text-white">
                          <span>{fmtClock(playheadMs / 1000, true)}</span>
                          <span className="text-[13px] text-zinc-600">
                            {" "}
                            / {fmtClock(selectedTrack.duration_sec)}
                          </span>
                        </p>
                        <p className="font-num mt-1 text-[11px] text-zinc-500">
                          Compás <span className="text-white">{beatInfo.bar}</span> · Pulso{" "}
                          <span className="text-white">{beatInfo.beat}</span>
                          <span className="ml-1.5 inline-flex gap-1 align-middle">
                            {[1, 2, 3, 4].map((b) => (
                              <span
                                key={b}
                                className={`h-1.5 w-1.5 rounded-full ${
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

                    <p className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-500">
                      <span>
                        <kbd>Espacio</kbd> Play/Pausa
                      </span>
                      <span>
                        <kbd>1–4</kbd> Pads A–D
                      </span>
                      <span>
                        <kbd>Shift + 1–4</kbd> Borrar
                      </span>
                    </p>
                  </div>
                </div>

                {/* Pads de Hot Cues A-D */}
                <div className="card p-4">
                  <div className="mb-3 flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <h3 className="card-title !text-[15px]">Hot Cues</h3>
                      <span className="badge font-num">{editorCues.length} / 4</span>
                    </div>
                    <p className="text-[11.5px] text-zinc-500">
                      Pad vacío = fijar en el cabezal · clic derecho = borrar
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {[1, 2, 3, 4].map((slot) => {
                      const cue = editorCues.find((c) => c.slot === slot);
                      const meta = CUE_COLORS[slot];
                      return (
                        <button
                          key={slot}
                          type="button"
                          className={`pad ${cue ? "is-set" : ""}`}
                          style={{ "--c": meta.hex } as React.CSSProperties}
                          onClick={() => handlePadClick(slot)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setEditorCues((prev) => prev.filter((c) => c.slot !== slot));
                            setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                          }}
                        >
                          <div className="flex items-start justify-between">
                            <span className="pad-letter">{meta.letter}</span>
                          </div>
                          {cue ? (
                            <div className="mt-2">
                              <p className="truncate text-[12px] font-medium text-white">
                                {cue.label || `CUE ${meta.letter}`}
                              </p>
                              <p className="font-num text-[11px] text-zinc-400">
                                {fmtClock(cue.time_ms / 1000, true)}
                              </p>
                            </div>
                          ) : (
                            <p className="mt-2 text-[11px] leading-tight text-zinc-600">
                              + Fijar en {fmtClock(playheadMs / 1000, true)}
                            </p>
                          )}
                          {cue && (
                            <span
                              className="pad-del"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditorCues((prev) => prev.filter((c) => c.slot !== slot));
                                setDirtyTrackIds((prev) => new Set(prev).add(selectedTrack.id));
                              }}
                            >
                              <X className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="card flex items-center justify-center p-10 text-sm text-zinc-500">
                Selecciona o sube una pista para editar sus Hot Cues.
              </div>
            )}
          </section>
        )}
      </div>

      {/* MODAL DE AJUSTES */}
      {settingsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div className="modal flex max-w-[820px]" style={{ height: "min(560px, calc(100vh - 48px))" }}>
            <nav className="settings-nav flex w-[210px] shrink-0 flex-col gap-1 border-r border-white/5 p-4">
              <p className="eyebrow px-3 py-2">Ajustes</p>
              <button
                type="button"
                className={settingsTab === "audio" ? "is-active" : ""}
                onClick={() => setSettingsTab("audio")}
              >
                <AudioWaveform className="h-4 w-4" />
                <span>Exportación</span>
              </button>
              <button
                type="button"
                className={settingsTab === "analysis" ? "is-active" : ""}
                onClick={() => setSettingsTab("analysis")}
              >
                <ScanLine className="h-4 w-4" />
                <span>Análisis y Cues</span>
              </button>
              <button
                type="button"
                className={settingsTab === "appearance" ? "is-active" : ""}
                onClick={() => setSettingsTab("appearance")}
              >
                <Palette className="h-4 w-4" />
                <span>Apariencia</span>
              </button>
            </nav>

            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex items-center justify-between px-7 pb-2 pt-6">
                <h2 className="text-[22px] font-semibold text-white">
                  {settingsTab === "audio"
                    ? "Exportación Pioneer"
                    : settingsTab === "analysis"
                      ? "Análisis y Hot Cues"
                      : "Apariencia"}
                </h2>
                <button type="button" className="icon-btn" onClick={() => setSettingsOpen(false)}>
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="scroll-thin flex-1 overflow-y-auto px-7 pb-4">
                {settingsTab === "audio" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-[14px] text-white">Exportar formas de onda 3-Bandas</p>
                        <p className="card-sub">Compatible con CDJ-2000NXS2, CDJ-3000 y XDJ.</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${export3Band ? "is-on" : ""}`}
                        onClick={() => setExport3Band((v) => !v)}
                      />
                    </div>
                    <div className="setting-row">
                      <div>
                        <p className="text-[14px] text-white">Cookies para enlaces (opcional)</p>
                        <p className="card-sub">
                          Archivo <span className="font-num">cookies.txt</span> para sets privados o restringidos.
                        </p>
                      </div>
                      <label className="btn btn-ghost btn-sm cursor-pointer">
                        {cookieText ? "Cargado ✓" : "Elegir .txt"}
                        <input
                          type="file"
                          accept=".txt"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            void f.text().then((txt) => {
                              setCookieText(txt);
                              showToast("cookies.txt cargado para esta sesión", "success");
                            });
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {settingsTab === "analysis" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-[14px] text-white">Auto-Cues al añadir pistas</p>
                        <p className="card-sub">Detecta primer beat (A) y drops (B/C) automáticamente.</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${autoCuesOnUpload ? "is-on" : ""}`}
                        onClick={() => setAutoCuesOnUpload((v) => !v)}
                      />
                    </div>
                    <div className="setting-row">
                      <div>
                        <p className="text-[14px] text-white">Cuantizar Hot Cues al pulso</p>
                        <p className="card-sub">Alinea los puntos al transiente del beatgrid.</p>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${quantizeCues ? "is-on" : ""}`}
                        onClick={() => setQuantizeCues((v) => !v)}
                      />
                    </div>
                  </div>
                )}

                {settingsTab === "appearance" && (
                  <div>
                    <div className="setting-row">
                      <div>
                        <p className="text-[14px] text-white">Color de acento</p>
                        <p className="card-sub">Botones principales, medidores y estados activos.</p>
                      </div>
                      <div className="flex gap-2">
                        {ACCENTS.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            title={a.name}
                            onClick={() => setAccentId(a.id)}
                            className="h-8 w-8 rounded-full transition hover:scale-110"
                            style={{
                              background: `rgb(${a.rgb})`,
                              boxShadow:
                                accentId === a.id
                                  ? `0 0 0 3px #101115, 0 0 0 5px rgb(${a.rgb})`
                                  : "none",
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end border-t border-white/5 px-7 py-4">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setSettingsOpen(false)}
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ATAJOS */}
      {shortcutsOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div className="modal max-w-[440px] p-7">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[20px] font-semibold text-white">Atajos · Gestor de Hot Cues</h2>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => setShortcutsOpen(false)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-col text-[13px]">
              {[
                ["Espacio", "Play / Pausa"],
                ["1 – 4", "Saltar al pad / fijar (Manual)"],
                ["Shift + 1 – 4", "Borrar pad"],
                ["Rueda ratón", "Zoom en onda"],
                ["Esc", "Cerrar ventanas"],
              ].map(([k, desc]) => (
                <div
                  key={k}
                  className="flex items-center justify-between border-b border-white/5 py-2.5 last:border-0"
                >
                  <span className="text-zinc-400">{desc}</span>
                  <kbd>{k}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TOAST */}
      {toastMsg && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-[80] flex flex-col items-end gap-2">
          <div className="pointer-events-auto flex min-w-[280px] max-w-[380px] items-center gap-3 rounded-[18px] border border-white/15 bg-[#16171c]/95 px-4 py-3 text-[13px] text-white shadow-2xl backdrop-blur-md">
            <span
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${
                toastMsg.type === "error"
                  ? "bg-red-400/15 text-red-300"
                  : "bg-emerald-400/15 text-emerald-300"
              }`}
            >
              {toastMsg.type === "error" ? (
                <Trash2 className="h-3.5 w-3.5" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
            </span>
            <p className="text-zinc-200">{toastMsg.text}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default RekordboxApp;
