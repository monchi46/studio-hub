import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Cookie,
  Download,
  Folder,
  FolderCheck,
  ListMusic,
  Loader2,
  Music,
  Plus,
  RotateCcw,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  cancelRekordboxTransfer,
  createOrGetRekordboxJob,
  fetchRekordboxConfig,
  fetchRekordboxTransferStatus,
  getRekordboxZipDownloadUrl,
  parseRekordboxSources,
  startRekordboxTransfer,
  updateRekordboxConfig,
} from "../../lib/api";
import type { RekordboxExportSummary } from "../../lib/types";
import "./dj-cockpit.css";

interface QueueItem {
  uid: string;
  provider: "spotify" | "soundcloud" | "youtube";
  kind: string;
  value: string;
  name: string;
  tracks: number | null;
}

interface RunLogUI {
  n: number;
  msg: string;
  cls: string;
}

interface RunIssueUI {
  n: number;
  artist: string;
  title: string;
  status: "error" | "warn";
  reason: string;
}

interface RunReportUI {
  ok: number;
  warnings: number;
  errors: number;
  sizeMB: number;
  elapsed: number;
  folders: { name: string; count: number | string }[];
  issues: RunIssueUI[];
}

interface ToastItem {
  id: number;
  msg: string;
  type: "info" | "success" | "warn" | "error";
}

type WizardStep = 1 | 2 | 3 | 4;
type OrgMode = "playlist" | "single";
type AudioFormatPreset = "mp3-320" | "mp3-192" | "m4a" | "flac" | "wav";

const FORMAT_PRESETS: { id: AudioFormatPreset; label: string; fmt: string; bitrate: string }[] = [
  { id: "mp3-320", label: "MP3 · 320 kbps", fmt: "mp3", bitrate: "320" },
  { id: "mp3-192", label: "MP3 · 192 kbps", fmt: "mp3", bitrate: "192" },
  { id: "m4a", label: "M4A · AAC", fmt: "m4a", bitrate: "320" },
  { id: "flac", label: "FLAC · Sin pérdida", fmt: "flac", bitrate: "320" },
  { id: "wav", label: "WAV · PCM", fmt: "wav", bitrate: "320" },
];

const fmtClock = (s: number) => {
  const sec = Math.max(0, Math.round(s));
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
};

const classifyLog = (m: string): string => {
  if (/✗|error|fall[óo]/i.test(m)) return "l-err";
  if (/⚠|aviso|advertencia|respaldo|soundcloud/i.test(m)) return "l-warn";
  if (/✓|ok|completad|listo|descargada/i.test(m)) return "l-ok";
  return "";
};

export function RekordboxApp() {
  const [step, setStep] = useState<WizardStep>(1);
  const [jobId, setJobId] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);

  // Paso 1: Links y formato
  const [urlInput, setUrlInput] = useState("");
  const [addingUrl, setAddingUrl] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [formatPreset, setFormatPreset] = useState<AudioFormatPreset>("mp3-320");

  // Paso 2: Organización del ZIP
  const [orgMode, setOrgMode] = useState<OrgMode>("playlist");

  // Paso 3: Cookies (opcional)
  const [cookieConfigured, setCookieConfigured] = useState(false);
  const [cookieFileName, setCookieFileName] = useState("");
  const [serverCookieAvailable, setServerCookieAvailable] = useState(false);
  const [uploadingCookie, setUploadingCookie] = useState(false);

  // Paso 4: Descarga
  const [runState, setRunState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [runPhase, setRunPhase] = useState("resolve");
  const [runPercent, setRunPercent] = useState(0);
  const [runStartTime, setRunStartTime] = useState(0);
  const [nowTick, setNowTick] = useState(Date.now());
  const etaStateRef = useRef<{ activeStart: number; lastPct: number; smoothedRem: number | null }>({
    activeStart: 0,
    lastPct: 0,
    smoothedRem: null,
  });
  const [runCurrent, setRunCurrent] = useState<{ folder: string; song: string }>({
    folder: "",
    song: "",
  });
  const [runLogs, setRunLogs] = useState<RunLogUI[]>([]);
  const [runReport, setRunReport] = useState<RunReportUI | null>(null);
  const [exportSummary, setExportSummary] = useState<RekordboxExportSummary | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const logBoxRef = useRef<HTMLDivElement | null>(null);
  const lastSourcesRef = useRef<{ kind: string; value: string; title: string; target_name: string }[]>([]);

  const toast = useCallback((msg: string, type: ToastItem["type"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, msg, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  // Ticker de 1s para ETA
  useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Inicializar sesión y configuración
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const storedId = window.localStorage.getItem("ytmp3_job_id");
        const jobRes = await createOrGetRekordboxJob(storedId);
        const currentJobId = jobRes.job_id;
        window.localStorage.setItem("ytmp3_job_id", currentJobId);
        if (!active) return;
        setJobId(currentJobId);

        const cfgRes = await fetchRekordboxConfig();
        if (!active) return;
        setCookieConfigured(Boolean(cfgRes.cookie_set));
        setServerCookieAvailable(Boolean(cfgRes.server_cookie_available));
        if (cfgRes.audio_format === "flac") setFormatPreset("flac");
        else if (cfgRes.audio_format === "m4a") setFormatPreset("m4a");
        else if (cfgRes.audio_format === "wav") setFormatPreset("wav");
        else if (String(cfgRes.mp3_bitrate) === "192") setFormatPreset("mp3-192");
        else setFormatPreset("mp3-320");
      } catch (err: unknown) {
        if (active) {
          toast(err instanceof Error ? err.message : "Error conectando con el servidor", "error");
        }
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [toast]);

  // ETA suavizado por fases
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
    if (runPercent >= 0.88) {
      rawRem = Math.max(1, Math.round(((1 - runPercent) / 0.12) * 3));
    } else {
      const workDone = Math.min(0.99, Math.max(0.02, (runPercent - 0.04) / 0.84));
      rawRem = Math.max(2, Math.round(elapsed / workDone - elapsed) + 2);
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

  const handleSelectFormat = async (presetId: AudioFormatPreset) => {
    setFormatPreset(presetId);
    const p = FORMAT_PRESETS.find((x) => x.id === presetId);
    if (!p) return;
    try {
      await updateRekordboxConfig({
        audio_format: p.fmt,
        mp3_bitrate: p.bitrate,
      });
    } catch {
      /* guardado silencioso */
    }
  };

  // Paso 1: Añadir URLs de Spotify o SoundCloud
  const handleAddUrl = async () => {
    const raw = urlInput.trim();
    if (!raw || addingUrl) return;
    setAddingUrl(true);
    try {
      const res = await parseRekordboxSources([raw]);
      const parsed = res.items?.[0];
      if (!parsed || !parsed.value) {
        toast("Enlace no reconocido. Usa un link de Spotify o SoundCloud.", "warn");
        return;
      }
      const provider: "spotify" | "soundcloud" | "youtube" =
        parsed.platform === "soundcloud"
          ? "soundcloud"
          : parsed.platform === "youtube"
          ? "youtube"
          : "spotify";
      const normalizedUrl = parsed.value || raw;
      if (queue.some((q) => q.value === normalizedUrl)) {
        toast("Ese enlace ya está en la lista", "info");
        setUrlInput("");
        return;
      }
      const cleanName = (parsed.title || parsed.kind || "Playlist").trim();
      setQueue((prev) => [
        ...prev,
        {
          uid: `url-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          provider,
          kind: parsed.kind || (provider === "soundcloud" ? "soundcloud_set" : "spotify_playlist"),
          value: normalizedUrl,
          name: cleanName,
          tracks: parsed.track_count ?? null,
        },
      ]);
      setUrlInput("");
      toast(`Añadido: ${cleanName}`, "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "No se pudo leer el enlace", "error");
    } finally {
      setAddingUrl(false);
    }
  };

  // Paso 3: Subir cookies.txt
  const handleCookieFileSelected = async (file: File | null) => {
    if (!file) return;
    setUploadingCookie(true);
    try {
      const txt = await file.text();
      await updateRekordboxConfig({ cookie_text: txt });
      setCookieConfigured(true);
      setCookieFileName(file.name);
      toast(`Archivo ${file.name} guardado correctamente`, "success");
    } catch {
      toast("No se pudo leer o guardar el archivo cookies.txt", "error");
    } finally {
      setUploadingCookie(false);
    }
  };

  const triggerZipDownload = useCallback((currentJobId: string) => {
    const url = getRekordboxZipDownloadUrl(currentJobId);
    const a = document.createElement("a");
    a.href = url;
    a.download = "YT_to_MP3.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  // Paso 4: Iniciar descarga + polling
  const handleStartDownload = async (
    overrideSources?: { kind: string; value: string; title: string; target_name: string }[]
  ) => {
    if (!jobId) return;
    const sources =
      overrideSources ||
      queue.map((q) => ({
        kind: q.kind,
        value: q.value,
        title: q.name,
        target_name: orgMode === "single" ? "YT_to_MP3" : q.name || "Playlist",
      }));

    if (!sources.length) return;
    lastSourcesRef.current = sources;

    setStep(4);
    setRunState("running");
    setRunPhase("download");
    setRunPercent(0.03);
    setRunStartTime(Date.now());
    etaStateRef.current = { activeStart: 0, lastPct: 0, smoothedRem: null };
    setRunCurrent({ folder: sources[0].target_name, song: "Preparando descarga..." });
    setRunLogs([]);
    setRunReport(null);
    setExportSummary(null);

    try {
      await startRekordboxTransfer(jobId, {
        sources,
        destination_mode: "local",
        keep_pioneer: false,
        auto_cues: false,
      });
    } catch (err: unknown) {
      setRunState("error");
      toast(err instanceof Error ? err.message : "No se pudo iniciar la descarga", "error");
    }
  };

  useEffect(() => {
    if (runState !== "running" || !jobId) return;
    let active = true;
    const poll = async () => {
      try {
        const st = await fetchRekordboxTransferStatus(jobId);
        if (!active) return;
        const p = st.progress;
        setRunPhase(p.phase || "download");
        setRunPercent(Math.max(0.03, Math.min(1, p.fraction || 0)));
        setRunCurrent({
          folder: p.playlist || "",
          song: p.song || "",
        });
        setRunLogs(
          (st.logs || []).slice(-180).map((l, idx) => ({
            n: idx + 1,
            msg: l.msg,
            cls: classifyLog(l.msg),
          }))
        );
        if (logBoxRef.current) {
          logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
        }

        if (!st.busy && (p.status === "completed" || p.status === "error")) {
          setExportSummary(st.export_summary || null);
          const elapsedSec = Math.max(1, Math.round((Date.now() - runStartTime) / 1000));
          const failedList = p.failed_tracks || st.export_summary?.failed_tracks || [];
          const fallbackList = p.fallback_tracks || st.export_summary?.fallback_tracks || [];

          const issues: RunIssueUI[] = [
            ...failedList.map((f, idx) => ({
              n: idx + 1,
              artist: f.artist || "Pista",
              title: f.title || f.name || "Desconocida",
              status: "error" as const,
              reason: f.reason || p.error || "No se pudo descargar",
            })),
            ...fallbackList.map((f, idx) => ({
              n: failedList.length + idx + 1,
              artist: f.artist || "Pista",
              title: f.title || f.name || "Desconocida",
              status: "warn" as const,
              reason: f.reason || `Descargada desde fuente alternativa (${f.source || "respaldo"})`,
            })),
          ];

          if (p.status === "completed" && st.export_summary) {
            const sum = st.export_summary;
            setRunPercent(1);
            setRunState("done");
            setRunReport({
              ok: sum.exported_tracks,
              warnings: fallbackList.length,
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
                `¡Descarga lista! (${fallbackList.length} pista(s) salieron de fuente alternativa)`,
                "warn"
              );
            } else {
              toast("¡Descarga completada! Guardando .ZIP…", "success");
            }
            triggerZipDownload(jobId);
          } else {
            if (!issues.length && p.error) {
              issues.push({
                n: 1,
                artist: "Descargador",
                title: "Proceso",
                status: "error",
                reason: p.error,
              });
            }
            setRunState("error");
            setRunReport({
              ok: 0,
              warnings: fallbackList.length,
              errors: issues.filter((i) => i.status === "error").length || 1,
              sizeMB: 0,
              elapsed: elapsedSec,
              folders: [],
              issues,
            });
          }
        }
      } catch {
        /* reintenta en el siguiente ciclo */
      }
    };

    void poll();
    const timer = window.setInterval(poll, 900);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [runState, jobId, runStartTime, toast, triggerZipDownload]);

  const handleCancelDownload = async () => {
    if (!jobId) return;
    try {
      await cancelRekordboxTransfer(jobId);
      toast("Cancelando descarga…", "warn");
    } catch {
      /* noop */
    }
  };

  const totalEstimatedTracks = useMemo(
    () => queue.reduce((acc, q) => acc + (q.tracks ?? 1), 0),
    [queue]
  );

  return (
    <div className="dj-cockpit min-h-[calc(100vh-56px)] text-zinc-200 flex flex-col">
      {/* Cabecera */}
      <header className="border-b border-white/10 bg-[#0d0e11]/90 backdrop-blur px-4 md:px-7 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent)]/15 border border-[var(--accent)]/40 grid place-items-center text-[var(--accent)]">
            <Music className="w-4 h-4" />
          </div>
          <div>
            <h1 className="font-display text-[17px] font-semibold text-white leading-tight">
              YT to MP3
            </h1>
            <p className="text-[11.5px] text-zinc-400">
              Spotify y SoundCloud → ZIP directo a Descargas
            </p>
          </div>
        </div>

        {/* Indicador de pasos */}
        <nav className="flex items-center gap-1.5 flex-wrap" aria-label="Pasos">
          {[
            { n: 1 as WizardStep, label: "1 · Links" },
            { n: 2 as WizardStep, label: "2 · Carpetas" },
            { n: 3 as WizardStep, label: "3 · Cookies" },
            { n: 4 as WizardStep, label: "4 · Descarga" },
          ].map((s) => {
            const active = step === s.n;
            const done = step > s.n || (s.n === 4 && runState === "done");
            const clickable =
              runState !== "running" &&
              (s.n === 1 || (queue.length > 0 && s.n <= 3));
            return (
              <button
                key={s.n}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && setStep(s.n)}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors flex items-center gap-1.5 ${
                  active
                    ? "bg-[var(--accent)] text-black font-semibold"
                    : done
                    ? "bg-white/10 text-white hover:bg-white/15"
                    : "bg-white/5 text-zinc-500"
                }`}
              >
                {done && !active && <Check className="w-3 h-3" />}
                <span>{s.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Contenido principal */}
      <main className="flex-1 max-w-[920px] w-full mx-auto px-4 md:px-6 py-7 flex flex-col gap-6">
        {booting ? (
          <div className="card p-10 flex items-center justify-center gap-3 text-zinc-400">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
            <span>Iniciando descargador…</span>
          </div>
        ) : (
          <>
            {/* ===============================================================
                PASO 1 · AÑADE LINKS DE SPOTIFY Y SOUNDCLOUD
                =============================================================== */}
            {step === 1 && (
              <section className="card p-6 md:p-7 flex flex-col gap-5 anim-pop">
                <div>
                  <p className="eyebrow">Paso 1 de 4</p>
                  <h2 className="font-display text-[24px] font-semibold text-white mt-1">
                    Añade links de Spotify y SoundCloud
                  </h2>
                  <p className="text-[13.5px] text-zinc-400 mt-1">
                    Pega enlaces de playlists, álbumes o canciones sueltas de Spotify o SoundCloud.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAddUrl();
                    }}
                    placeholder="https://open.spotify.com/playlist/... o https://soundcloud.com/..."
                    className="input flex-1"
                  />
                  <button
                    type="button"
                    disabled={addingUrl || !urlInput.trim()}
                    onClick={() => void handleAddUrl()}
                    className="btn btn-primary shrink-0"
                  >
                    {addingUrl ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    Añadir enlace
                  </button>
                </div>

                {/* Selector de formato */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[12px] text-zinc-400 mr-1">Formato:</span>
                  {FORMAT_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void handleSelectFormat(p.id)}
                      className={`px-3 py-1.5 rounded-full text-[12px] border transition-colors ${
                        formatPreset === p.id
                          ? "border-[var(--accent)] bg-[var(--accent)]/15 text-white font-semibold"
                          : "border-white/10 bg-white/5 text-zinc-400 hover:text-white"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* Cola de enlaces */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <p className="eyebrow">Cola de descarga ({queue.length})</p>
                    {queue.length > 0 && (
                      <span className="text-[12px] text-zinc-400 font-num">
                        ~{totalEstimatedTracks} pista(s)
                      </span>
                    )}
                  </div>

                  {queue.length === 0 ? (
                    <div className="card-inner p-8 text-center text-zinc-500 text-[13.5px]">
                      Aún no has añadido ningún enlace. Pega arriba una URL de Spotify o SoundCloud.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {queue.map((q) => (
                        <div
                          key={q.uid}
                          className="card-inner px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold uppercase tracking-wide shrink-0 ${
                                q.provider === "spotify"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : q.provider === "youtube"
                                  ? "bg-red-500/15 text-red-300"
                                  : "bg-orange-500/15 text-orange-300"
                              }`}
                            >
                              {q.provider}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13.5px] text-white font-medium truncate">
                                {q.name}
                              </p>
                              <p className="text-[11.5px] text-zinc-500 truncate">{q.value}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {q.tracks !== null && (
                              <span className="badge font-num">{q.tracks} pistas</span>
                            )}
                            <button
                              type="button"
                              className="icon-btn icon-btn-sm text-zinc-400 hover:text-red-300"
                              title="Quitar de la cola"
                              onClick={() =>
                                setQueue((prev) => prev.filter((item) => item.uid !== q.uid))
                              }
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={queue.length === 0}
                    onClick={() => setStep(2)}
                    className="btn btn-primary"
                  >
                    Siguiente: Carpetas
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </section>
            )}

            {/* ===============================================================
                PASO 2 · ORGANIZACIÓN DENTRO DEL .ZIP
                =============================================================== */}
            {step === 2 && (
              <section className="card p-6 md:p-7 flex flex-col gap-5 anim-pop">
                <div>
                  <p className="eyebrow">Paso 2 de 4</p>
                  <h2 className="font-display text-[24px] font-semibold text-white mt-1">
                    ¿Cómo quieres organizar las canciones en el .ZIP?
                  </h2>
                  <p className="text-[13.5px] text-zinc-400 mt-1">
                    Al terminar se descargará automáticamente un archivo{" "}
                    <span className="font-num text-white">.ZIP</span> en tu carpeta{" "}
                    <strong className="text-white">Descargas</strong>.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    onClick={() => setOrgMode("playlist")}
                    className={`card-inner p-5 text-left flex flex-col gap-2.5 border transition-all ${
                      orgMode === "playlist"
                        ? "border-[var(--accent)] bg-[var(--accent)]/10"
                        : "border-white/10 hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <ListMusic className="w-5 h-5 text-[var(--accent)]" />
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--accent)]/20 text-[var(--accent)]">
                        Recomendada
                      </span>
                    </div>
                    <p className="text-[15px] font-semibold text-white">
                      Carpetas separadas por playlist
                    </p>
                    <p className="text-[12.5px] text-zinc-400 leading-relaxed">
                      Cada playlist o enlace se guarda en su propia carpeta dentro del .ZIP con el
                      nombre original de la playlist.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOrgMode("single")}
                    className={`card-inner p-5 text-left flex flex-col gap-2.5 border transition-all ${
                      orgMode === "single"
                        ? "border-[var(--accent)] bg-[var(--accent)]/10"
                        : "border-white/10 hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Folder className="w-5 h-5 text-zinc-300" />
                    </div>
                    <p className="text-[15px] font-semibold text-white">
                      Todo junto en una misma carpeta
                    </p>
                    <p className="text-[12.5px] text-zinc-400 leading-relaxed">
                      Todas las canciones de todos los enlaces mezcladas dentro de una única carpeta
                      en el .ZIP.
                    </p>
                  </button>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button type="button" onClick={() => setStep(1)} className="btn btn-ghost">
                    <ArrowLeft className="w-4 h-4" />
                    Atrás
                  </button>
                  <button type="button" onClick={() => setStep(3)} className="btn btn-primary">
                    Siguiente: Cookies
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </section>
            )}

            {/* ===============================================================
                PASO 3 · COOKIES DE YOUTUBE (OPCIONAL)
                =============================================================== */}
            {step === 3 && (
              <section className="card p-6 md:p-7 flex flex-col gap-5 anim-pop">
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-xl bg-amber-400/15 text-amber-300 grid place-items-center shrink-0">
                    <Cookie className="w-5 h-5" />
                  </span>
                  <div>
                    <p className="eyebrow">Paso 3 de 4 · Opcional</p>
                    <h2 className="font-display text-[24px] font-semibold text-white mt-0.5">
                      Cookies de YouTube (cookies.txt)
                    </h2>
                    <p className="text-[13.5px] text-zinc-400 mt-1">
                      Recomendado para evitar bloqueos de YouTube y tener mejor rendimiento. Si no
                      tienes uno, puedes saltar este paso.
                    </p>
                  </div>
                </div>

                {cookieConfigured ? (
                  <div className="card-inner p-4 border border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Check className="w-5 h-5 text-emerald-400 shrink-0" />
                      <div>
                        <p className="text-[14px] font-medium text-white">
                          Tu cookies.txt está configurado ({cookieFileName || "activo"})
                        </p>
                        <p className="text-[12px] text-zinc-400">
                          Se usará automáticamente para descargar con máxima fiabilidad.
                        </p>
                      </div>
                    </div>
                    <label className="btn btn-ghost btn-sm cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      Cambiar archivo
                      <input
                        type="file"
                        accept=".txt,text/plain"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.currentTarget.value = "";
                          void handleCookieFileSelected(f);
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="card-inner p-5 flex flex-col gap-3 text-[13px] text-zinc-300">
                    <p className="eyebrow !text-[10px] text-amber-300">
                      Cómo conseguir tu cookies.txt (opcional, 30 segundos)
                    </p>
                    <ol className="list-decimal list-inside flex flex-col gap-1.5 leading-relaxed">
                      <li>
                        Abre <strong className="text-white">youtube.com</strong> en Chrome, Edge o
                        Brave con tu sesión iniciada.
                      </li>
                      <li>
                        Instala la extensión gratuita{" "}
                        <strong className="text-white">Get cookies.txt LOCALLY</strong>.
                      </li>
                      <li>
                        Estando en YouTube, abre la extensión y pulsa{" "}
                        <strong className="text-white">Export</strong> para guardar{" "}
                        <span className="font-num text-white">cookies.txt</span>.
                      </li>
                      <li>Súbelo aquí abajo (se guarda solo para tu cuenta).</li>
                    </ol>

                    <div className="pt-2 flex flex-wrap items-center gap-3">
                      <label className="btn btn-white btn-sm cursor-pointer">
                        {uploadingCookie ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Upload className="w-4 h-4" />
                        )}
                        Subir cookies.txt (Opcional)
                        <input
                          type="file"
                          accept=".txt,text/plain"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            e.currentTarget.value = "";
                            void handleCookieFileSelected(f);
                          }}
                        />
                      </label>
                      {serverCookieAvailable && (
                        <span className="text-[12px] text-zinc-400">
                          Si saltas este paso, se usarán las cookies generales del servidor.
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button type="button" onClick={() => setStep(2)} className="btn btn-ghost">
                    <ArrowLeft className="w-4 h-4" />
                    Atrás
                  </button>

                  {cookieConfigured ? (
                    <button
                      type="button"
                      onClick={() => void handleStartDownload()}
                      className="btn btn-primary"
                    >
                      <Download className="w-4 h-4" />
                      Iniciar descarga
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStartDownload()}
                      className="btn btn-primary"
                    >
                      <SkipForward className="w-4 h-4" />
                      {serverCookieAvailable
                        ? "Saltar y descargar (cookies generales)"
                        : "Saltar y descargar"}
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* ===============================================================
                PASO 4 · DESCARGA EN PROGRESO Y RESULTADO
                =============================================================== */}
            {step === 4 && (
              <section className="flex flex-col gap-5 anim-pop">
                {runState === "running" && (
                  <div className="card p-6 md:p-7 flex flex-col gap-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="eyebrow">Paso 4 de 4 · {runPhase}</p>
                        <h2 className="font-display text-[24px] font-semibold text-white mt-0.5">
                          Descargando canciones…
                        </h2>
                        <p className="text-[13px] text-zinc-400 mt-0.5">
                          {runCurrent.folder ? `${runCurrent.folder} · ` : ""}
                          {runCurrent.song || "Procesando…"}
                        </p>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="badge font-num">ETA {runEta}</span>
                        <button
                          type="button"
                          onClick={() => void handleCancelDownload()}
                          className="btn btn-ghost btn-sm text-red-300 hover:text-red-200"
                        >
                          <X className="w-4 h-4" />
                          Cancelar
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <div className="flex justify-between text-[12.5px]">
                        <span className="text-zinc-400">Progreso</span>
                        <span className="font-num text-white">
                          {Math.round(runPercent * 100)}%
                        </span>
                      </div>
                      <div className="bar">
                        <div style={{ width: `${Math.round(runPercent * 100)}%` }} />
                      </div>
                    </div>

                    <div
                      ref={logBoxRef}
                      className="card-inner p-3.5 max-h-[280px] overflow-y-auto scroll-thin font-mono text-[11.5px] leading-relaxed flex flex-col gap-1"
                    >
                      {runLogs.length === 0 ? (
                        <span className="text-zinc-500">Conectando con el motor…</span>
                      ) : (
                        runLogs.map((l) => (
                          <div key={l.n} className={l.cls || "text-zinc-400"}>
                            {l.msg}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {(runState === "done" || runState === "error") && runReport && (
                  <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-5">
                    <div className="card p-6 flex flex-col gap-5">
                      <div className="flex items-center gap-3.5">
                        <span
                          className={`w-11 h-11 rounded-2xl grid place-items-center shrink-0 ${
                            runState === "done"
                              ? "bg-emerald-400/15 text-emerald-300"
                              : "bg-red-400/15 text-red-300"
                          }`}
                        >
                          {runState === "done" ? (
                            <Sparkles className="w-5 h-5" />
                          ) : (
                            <AlertTriangle className="w-5 h-5" />
                          )}
                        </span>
                        <div>
                          <p className="eyebrow">
                            {runState === "done" ? "Descarga lista" : "Descarga interrumpida"}
                          </p>
                          <h2 className="font-display text-[26px] font-semibold text-white leading-tight">
                            {runState === "done" ? "¡ZIP listo en Descargas!" : "No se completó"}
                          </h2>
                          <p className="text-[13px] text-zinc-400">
                            {runReport.ok} pistas · {fmtClock(runReport.elapsed)}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="card-inner p-3.5">
                          <p className="eyebrow !text-[10px]">Descargadas</p>
                          <p className="font-num text-[24px] text-white">{runReport.ok}</p>
                        </div>
                        <div className="card-inner p-3.5">
                          <p className="eyebrow !text-[10px]">Otra fuente</p>
                          <p className="font-num text-[24px] text-amber-300">
                            {runReport.warnings}
                          </p>
                        </div>
                        <div className="card-inner p-3.5">
                          <p className="eyebrow !text-[10px]">Errores</p>
                          <p className="font-num text-[24px] text-red-300">{runReport.errors}</p>
                        </div>
                        <div className="card-inner p-3.5">
                          <p className="eyebrow !text-[10px]">Tamaño .ZIP</p>
                          <p className="font-num text-[24px] text-white">
                            {runReport.sizeMB} MB
                          </p>
                        </div>
                      </div>

                      <div>
                        <p className="eyebrow mb-2.5">Carpetas dentro del .ZIP</p>
                        <div className="flex flex-col gap-2">
                          {runReport.folders.map((f) => (
                            <div
                              key={f.name}
                              className="card-inner px-4 py-2.5 flex items-center gap-3"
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
                              No se generó ninguna carpeta.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex gap-2.5 flex-wrap pt-1">
                        {runState === "done" && jobId && exportSummary && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => triggerZipDownload(jobId)}
                          >
                            <Download className="w-4 h-4" />
                            Descargar .ZIP
                          </button>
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
                          Nueva descarga
                        </button>
                        {runReport.errors > 0 && lastSourcesRef.current.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-warn"
                            onClick={() => void handleStartDownload(lastSourcesRef.current)}
                          >
                            Reintentar
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Incidencias y avisos de fuentes alternativas */}
                    <div className="card p-6 flex flex-col gap-4">
                      <div className="flex items-center justify-between">
                        <h2 className="card-title">Incidencias y fuentes</h2>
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
                                <AlertTriangle className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13px] text-white truncate">
                                {t.artist} — {t.title}
                              </p>
                              <p className="text-[11.5px] text-zinc-400">{t.reason}</p>
                            </div>
                          </div>
                        ))}
                        {runReport.issues.length === 0 && (
                          <div className="py-8 text-center text-zinc-500 text-[13px]">
                            Todas descargadas directamente de YouTube Music 🎉
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Toasts */}
      <div className="fixed bottom-5 right-5 z-[80] flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div key={t.id} className="toast anim-pop pointer-events-auto">
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}

export default RekordboxApp;
