import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Disc3,
  Download,
  FileAudio,
  HardDrive,
  Loader2,
  Music,
  Pause,
  Play,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  EngineBadge,
  Input,
  OledDisplay,
  SurfaceCard,
} from "../../core/ui";
import {
  autoRekordboxHotCues,
  createOrGetRekordboxJob,
  deleteRekordboxTrack,
  exportRekordboxPioneer,
  fetchBeatProjects,
  fetchRekordboxStagingFile,
  fetchRekordboxWaveform,
  getRekordboxAudioUrl,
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

const JOB_STORAGE_KEY = "studio_hub_rekordbox_job_id";

const SLOT_META: Record<number, { letter: string; color: string }> = {
  1: { letter: "A", color: "#28E214" },
  2: { letter: "B", color: "#FF9614" },
  3: { letter: "C", color: "#3296FF" },
  4: { letter: "D", color: "#DC2828" },
};

function formatMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function RekordboxApp() {
  const [jobId, setJobId] = useState<string>("");
  const [tracks, setTracks] = useState<RekordboxTrack[]>([]);
  const [loadingJob, setLoadingJob] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Origen
  const [playlistName, setPlaylistName] = useState("Mi USB");
  const [autoCuesOnUpload, setAutoCuesOnUpload] = useState(true);
  const [quantizeCues, setQuantizeCues] = useState(true);
  const [overwriteCues, setOverwriteCues] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Proyectos de Beats
  const [beatProjects, setBeatProjects] = useState<BeatProject[]>([]);
  const [selectedBeatProjectId, setSelectedBeatProjectId] = useState("");

  // Exportación Pioneer
  const [export3Band, setExport3Band] = useState(true);
  const [exportSummary, setExportSummary] = useState<RekordboxExportSummary | null>(null);
  const [stagingFiles, setStagingFiles] = useState<RekordboxStagingFile[]>([]);
  const [usbWriteProgress, setUsbWriteProgress] = useState<{ done: number; total: number } | null>(
    null
  );

  // Editor de Hot Cues
  const [editorData, setEditorData] = useState<RekordboxWaveformData | null>(null);
  const [editorCues, setEditorCues] = useState<RekordboxHotCue[]>([]);
  const [editorPlayheadMs, setEditorPlayheadMs] = useState(0);
  const [editorPlaying, setEditorPlaying] = useState(false);
  const [savingCues, setSavingCues] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const supportsDirectoryPicker =
    typeof window !== "undefined" && "showDirectoryPicker" in window;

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
      })
      .catch((err) => {
        if (!active) return;
        setErrorMsg(err instanceof Error ? err.message : "No se pudo iniciar la sesión Pioneer");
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
  }, []);

  async function handleFilesUpload(fileList: FileList | File[] | null) {
    if (!fileList || !jobId) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyMsg(`Subiendo y analizando ${files.length} pista(s)...`);
    try {
      const res = await uploadRekordboxTracks(
        jobId,
        files,
        playlistName,
        autoCuesOnUpload,
        quantizeCues
      );
      setTracks(res.tracks);
      setExportSummary(null);
      setStagingFiles([]);
      setSuccessMsg(
        `${res.added.length} pista(s) analizada(s) con BPM, Camelot y Beatgrid${
          res.skipped.length ? ` (${res.skipped.length} omitida(s))` : ""
        }.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al subir archivos");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleImportBeats() {
    if (!jobId || !selectedBeatProjectId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyMsg("Importando beats desde tu proyecto y calculando Beatgrid...");
    try {
      const res = await importBeatsToRekordbox(
        jobId,
        selectedBeatProjectId,
        autoCuesOnUpload,
        quantizeCues
      );
      setTracks(res.tracks);
      setExportSummary(null);
      setStagingFiles([]);
      setSuccessMsg(`Importadas ${res.added.length} pista(s) desde Beats.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al importar desde Beats");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleDeleteTrack(trackId: string) {
    if (!jobId) return;
    try {
      const res = await deleteRekordboxTrack(jobId, trackId);
      setTracks(res.tracks);
      setExportSummary(null);
      setStagingFiles([]);
      if (editorData?.track.id === trackId) {
        closeEditor();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo eliminar la pista");
    }
  }

  async function handleAutoCuesAll() {
    if (!jobId || tracks.length === 0) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyMsg("Detectando Hot Cues A/B/C en todas las pistas...");
    try {
      const res = await autoRekordboxHotCues(jobId, {
        overwrite: overwriteCues,
        quantize: quantizeCues,
      });
      setTracks(res.tracks);
      setExportSummary(null);
      setSuccessMsg(
        `Hot Cues actualizados en ${res.updated} pista(s)` +
          (res.protected > 0 ? ` (${res.protected} protegida(s) con cues previos)` : ".")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al calcular Hot Cues");
    } finally {
      setBusyMsg(null);
    }
  }

  async function openEditor(trackId: string) {
    if (!jobId) return;
    setErrorMsg(null);
    setBusyMsg("Cargando waveform y beatgrid...");
    try {
      const wf = await fetchRekordboxWaveform(jobId, trackId);
      setEditorData(wf);
      setEditorCues(wf.cues || []);
      setEditorPlayheadMs(0);
      setEditorPlaying(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "No se pudo cargar la forma de onda");
    } finally {
      setBusyMsg(null);
    }
  }

  function closeEditor() {
    audioRef.current?.pause();
    setEditorPlaying(false);
    setEditorData(null);
  }

  const toggleCueAtPlayhead = useCallback(
    (slot: number) => {
      if (!editorData) return;
      const ms = Math.round(editorPlayheadMs);
      setEditorCues((prev) => {
        const filtered = prev.filter((c) => c.slot !== slot);
        return [...filtered, { slot, time_ms: ms, label: `CUE ${SLOT_META[slot]?.letter || slot}` }].sort(
          (a, b) => a.slot - b.slot
        );
      });
    },
    [editorData, editorPlayheadMs]
  );

  // Atajos de teclado 1-4 y Espacio en el editor de Hot Cues
  useEffect(() => {
    if (!editorData) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        toggleCueAtPlayhead(Number(e.key));
      } else if (e.code === "Space") {
        e.preventDefault();
        const el = audioRef.current;
        if (!el) return;
        if (el.paused) void el.play();
        else el.pause();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editorData, toggleCueAtPlayhead]);

  async function handleSaveEditorCues() {
    if (!jobId || !editorData) return;
    setSavingCues(true);
    try {
      const res = await saveRekordboxHotCues(jobId, {
        track_id: editorData.track.id,
        bpm: editorData.bpm,
        first_beat_ms: editorData.first_beat_ms,
        cues: editorCues,
      });
      setTracks((prev) => prev.map((t) => (t.id === res.track.id ? res.track : t)));
      setExportSummary(null);
      setSuccessMsg(`Hot Cues guardados en "${res.track.title}".`);
      closeEditor();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al guardar Hot Cues");
    } finally {
      setSavingCues(false);
    }
  }

  async function handleExportPioneer() {
    if (!jobId || tracks.length === 0) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setBusyMsg("Generando base de datos Pioneer (export.pdb + ANLZ + Contents)...");
    try {
      const res = await exportRekordboxPioneer(jobId, export3Band);
      setExportSummary(res.export_summary);
      setStagingFiles(res.staging_files);
      setSuccessMsg(
        `Librería Pioneer generada (${res.export_summary.exported_tracks} pistas, ${res.export_summary.file_count} archivos). Ya puedes descargar el .zip o copiar directo al USB.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al generar la exportación Pioneer");
    } finally {
      setBusyMsg(null);
    }
  }

  async function handleWriteDirectToUsb() {
    if (!jobId || stagingFiles.length === 0) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
        }
      ).showDirectoryPicker;
      if (!picker) {
        setErrorMsg("Tu navegador no soporta escritura directa a USB. Usa el botón Descargar .zip.");
        return;
      }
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
      setSuccessMsg(
        `¡USB sincronizado! Se escribieron ${stagingFiles.length} archivos (PIONEER/ + Contents/) directamente en tu pendrive.`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setErrorMsg(err instanceof Error ? err.message : "Error al escribir en el USB");
    } finally {
      setUsbWriteProgress(null);
    }
  }

  if (loadingJob) {
    return (
      <main className="mx-auto flex max-w-6xl items-center justify-center px-4 py-20">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--accent)]" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Pioneer USB Sync
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Prepara pistas con Beatgrid Zero-Drift, Hot Cues y estructura nativa Rekordbox (PIONEER/ + Contents/) para CDJ / XDJ
          </p>
        </div>
        <EngineBadge mode="cloud" />
      </header>

      {busyMsg && (
        <div className="flex items-center gap-2.5 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-4 py-3 text-xs font-medium text-[var(--text-primary)]">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
          <span>{busyMsg}</span>
        </div>
      )}

      {errorMsg && <AlertBanner tone="error">{errorMsg}</AlertBanner>}
      {successMsg && <AlertBanner tone="success">{successMsg}</AlertBanner>}

      {/* Paso 1: Origen de pistas */}
      <SurfaceCard padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            1. Añadir pistas y playlists
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={autoCuesOnUpload}
                onChange={(e) => setAutoCuesOnUpload(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Auto-Cues al añadir
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={quantizeCues}
                onChange={(e) => setQuantizeCues(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Cuantizar al beatgrid
            </label>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* Subida de archivos locales */}
          <div className="space-y-3">
            <Input
              id="rekordbox-playlist-input"
              label="Nombre de la playlist en el USB"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
            />

            <label
              htmlFor="rekordbox-file-input"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleFilesUpload(e.dataTransfer.files);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                isDragging
                  ? "border-[var(--accent)] bg-[var(--accent)]/10"
                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45 hover:border-[var(--border-strong)]"
              }`}
            >
              <Upload className="h-6 w-6 text-[var(--accent)]" />
              <div>
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Arrastra tus temas aquí o haz clic para seleccionarlos
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  MP3, WAV, FLAC, AIFF o M4A
                </p>
              </div>
              <input
                id="rekordbox-file-input"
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

          {/* Importar desde Proyectos de Beats */}
          <div className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45 p-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <Disc3 className="h-4 w-4 text-[var(--accent)]" />
                <span>Importar desde tus proyectos de Beats</span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Carga todas las pistas de un proyecto de Beats directamente en tu sesión Pioneer USB.
              </p>

              {beatProjects.length > 0 ? (
                <select
                  value={selectedBeatProjectId}
                  onChange={(e) => setSelectedBeatProjectId(e.target.value)}
                  className="mt-2 h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                >
                  {beatProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.track_count} pistas)
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  No tienes proyectos en Beats todavía.
                </p>
              )}
            </div>

            <Button
              type="button"
              variant="secondary"
              disabled={!selectedBeatProjectId || Boolean(busyMsg)}
              onClick={() => void handleImportBeats()}
              className="mt-4 w-full justify-center"
            >
              <Music className="h-3.5 w-3.5" />
              Importar proyecto al USB
            </Button>
          </div>
        </div>
      </SurfaceCard>

      {/* Paso 2: Pistas analizadas y Gestor de Hot Cues */}
      <SurfaceCard padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              2. Pistas analizadas y Hot Cues ({tracks.length})
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              Pulsa «Editar Cues» en cualquier pista para abrir la forma de onda estilo Rekordbox
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={overwriteCues}
                onChange={(e) => setOverwriteCues(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Sobrescribir cues
            </label>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={tracks.length === 0 || Boolean(busyMsg)}
              onClick={() => void handleAutoCuesAll()}
            >
              <Wand2 className="h-3.5 w-3.5" />
              Auto-Cues (A/B/C)
            </Button>
          </div>
        </div>

        {tracks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-10 text-center text-xs text-[var(--text-muted)]">
            Aún no hay pistas en esta sesión. Sube archivos arriba o importa un proyecto de Beats.
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)]">
            {tracks.map((tr) => (
              <div
                key={tr.id}
                className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-canvas)]/35 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--accent)]">
                    <FileAudio className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                      {tr.title}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {tr.artist} · <span className="text-[var(--text-secondary)]">{tr.playlist_name}</span> ·{" "}
                      <span className="font-mono">{tr.bpm.toFixed(1)} BPM</span>
                      {tr.key ? ` · ${tr.key}` : ""} · {formatMs(tr.duration_ms)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4].map((slot) => {
                      const found = tr.hot_cues.find((c) => c.slot === slot);
                      const meta = SLOT_META[slot];
                      return (
                        <span
                          key={slot}
                          title={found ? `${meta.letter}: ${formatMs(found.time_ms)}` : `Cue ${meta.letter} vacío`}
                          style={
                            found
                              ? { backgroundColor: meta.color, color: "#090a0f" }
                              : undefined
                          }
                          className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[10px] font-bold ${
                            found
                              ? ""
                              : "border border-[var(--border-subtle)] text-[var(--text-muted)] opacity-45"
                          }`}
                        >
                          {meta.letter}
                        </span>
                      );
                    })}
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void openEditor(tr.id)}
                  >
                    <Sparkles className="h-3 w-3" />
                    Editar Cues
                  </Button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteTrack(tr.id)}
                    aria-label="Eliminar pista"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Paso 3: Exportar para Pioneer CDJ / XDJ */}
      <SurfaceCard padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              3. Exportar estructura Pioneer (PIONEER/ + Contents/)
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              Genera `export.pdb`, archivos `ANLZ` verificados y audio compatible CDJ en `Contents/`
            </p>
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={export3Band}
              onChange={(e) => setExport3Band(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Waveforms 3-Band (CDJ-3000 / XDJ-RX3)
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="primary"
            disabled={tracks.length === 0 || Boolean(busyMsg)}
            onClick={() => void handleExportPioneer()}
          >
            {busyMsg ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />}
            Generar librería Pioneer USB
          </Button>

          {exportSummary && (
            <>
              <a
                href={getRekordboxZipDownloadUrl(jobId)}
                download="Pioneer_USB_Export.zip"
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <Download className="h-4 w-4 text-[var(--accent)]" />
                Descargar .zip ({formatBytes(exportSummary.zip_size_bytes)})
              </a>

              {supportsDirectoryPicker && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={Boolean(usbWriteProgress)}
                  onClick={() => void handleWriteDirectToUsb()}
                >
                  <HardDrive className="h-4 w-4 text-emerald-400" />
                  {usbWriteProgress
                    ? `Copiando al USB (${usbWriteProgress.done}/${usbWriteProgress.total})...`
                    : "Copiar directo al Pen Drive (Chrome/Edge)"}
                </Button>
              )}
            </>
          )}
        </div>

        {exportSummary && (
          <OledDisplay className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
            <span className="inline-flex items-center gap-2 text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              Listo: {exportSummary.exported_tracks} pista(s) en {exportSummary.playlists.length} playlist(s)
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {exportSummary.file_count} archivos · PIONEER/ + Contents/ + rekordbox.xml
            </span>
          </OledDisplay>
        )}
      </SurfaceCard>

      {/* Modal Editor Visual de Hot Cues */}
      {editorData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Editor de Hot Cues — {editorData.track.title}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {editorData.bpm.toFixed(2)} BPM · Pulsa 1, 2, 3 o 4 en tu teclado para marcar A/B/C/D en la posición actual
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-canvas)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <audio
              ref={audioRef}
              src={getRekordboxAudioUrl(jobId, editorData.track.id)}
              onTimeUpdate={(e) => setEditorPlayheadMs(Math.round(e.currentTarget.currentTime * 1000))}
              onPlay={() => setEditorPlaying(true)}
              onPause={() => setEditorPlaying(false)}
              onEnded={() => setEditorPlaying(false)}
              className="hidden"
            />

            <PioneerWaveformCanvas
              peaks={editorData.peaks}
              durationMs={editorData.duration_ms}
              bpm={editorData.bpm}
              firstBeatMs={editorData.first_beat_ms}
              playheadMs={editorPlayheadMs}
              cues={editorCues}
              onSeek={(ms) => {
                setEditorPlayheadMs(ms);
                if (audioRef.current) {
                  audioRef.current.currentTime = ms / 1000;
                }
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const el = audioRef.current;
                    if (!el) return;
                    if (el.paused) void el.play();
                    else el.pause();
                  }}
                >
                  {editorPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {editorPlaying ? "Pausar" : "Reproducir"}
                </Button>
                <span className="font-mono text-xs text-[var(--text-secondary)]">
                  {formatMs(editorPlayheadMs)} / {formatMs(editorData.duration_ms)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 3, 4].map((slot) => {
                  const cue = editorCues.find((c) => c.slot === slot);
                  const meta = SLOT_META[slot];
                  return (
                    <div
                      key={slot}
                      className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-1"
                    >
                      <button
                        type="button"
                        onClick={() => toggleCueAtPlayhead(slot)}
                        style={{ backgroundColor: meta.color, color: "#090a0f" }}
                        className="rounded px-2 py-1 font-mono text-xs font-bold"
                        title={`Marcar Cue ${meta.letter} aquí (Tecla ${slot})`}
                      >
                        {meta.letter}
                      </button>
                      <button
                        type="button"
                        disabled={!cue}
                        onClick={() => {
                          if (!cue) return;
                          setEditorPlayheadMs(cue.time_ms);
                          if (audioRef.current) audioRef.current.currentTime = cue.time_ms / 1000;
                        }}
                        className="px-1.5 font-mono text-[11px] text-[var(--text-primary)] disabled:opacity-40"
                      >
                        {cue ? formatMs(cue.time_ms) : "--:--"}
                      </button>
                      {cue && (
                        <button
                          type="button"
                          onClick={() => setEditorCues((prev) => prev.filter((c) => c.slot !== slot))}
                          className="px-1 text-[10px] text-[var(--text-muted)] hover:text-red-400"
                          title="Borrar cue"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
              <Button type="button" variant="secondary" onClick={closeEditor}>
                Cancelar
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={savingCues}
                onClick={() => void handleSaveEditorCues()}
              >
                {savingCues ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Guardar Hot Cues
              </Button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

export default RekordboxApp;
