import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileAudio,
  Film,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Plus,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import {
  deleteBeatProject,
  deleteBeatTrack,
  fetchBeatProjectDetail,
  fetchUserCovers,
  getBeatVersionDownloadUrl,
  updateBeatProject,
  updateBeatTrack,
  uploadBeatProjectCover,
  uploadBeatTrack,
  uploadBeatTrackVersion,
} from "../../lib/api";
import type { BeatProjectDetail, BeatTrack, UserCover } from "../../lib/types";
import { BeatExpandablePlayer, beatTrackToSampleItem } from "./BeatExpandablePlayer";
import { BeatsBottomNav } from "./BeatsBottomNav";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";
import { DownloadBeatMenu } from "./DownloadBeatMenu";
import { COVER_FINISHES, finishFor, projectInitials } from "./coverFinishes";
import { useBeatsTheme } from "./theme";

function formatDuration(ms: number): string {
  if (!ms) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function BeatsProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [theme] = useBeatsTheme();
  const { currentSample, beatMeta, isPlaying, isBuffering, playSample, togglePlayPause } =
    useGlobalPlayer();

  const [project, setProject] = useState<BeatProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Modal Subir Pista
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [trackTitle, setTrackTitle] = useState("");
  const [trackNotes, setTrackNotes] = useState("");
  const [trackFile, setTrackFile] = useState<File | null>(null);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  // Modal Nueva Versión
  const [versionTarget, setVersionTarget] = useState<BeatTrack | null>(null);
  const [versionNotes, setVersionNotes] = useState("");
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const versionInputRef = useRef<HTMLInputElement>(null);

  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

  useEffect(() => {
    if (!expandedTrack || !project || !currentSample?.id.startsWith("beat-")) return;
    const playing = project.tracks.find(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample.id
    );
    if (playing && playing.id !== expandedTrack.id) {
      setExpandedTrack(playing);
    }
  }, [currentSample?.id, expandedTrack, project]);

  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [userCovers, setUserCovers] = useState<UserCover[]>([]);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);

  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [isPublic, setIsPublic] = useState(true);
  const [allowDownloads, setAllowDownloads] = useState(false);
  const [allowGuestComments, setAllowGuestComments] = useState(true);
  const [sharePassword, setSharePassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);

  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!projectId) return;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const data = await fetchBeatProjectDetail(projectId);
        setProject(data);
        if (!silent) {
          setIsPublic(data.is_public);
          setAllowDownloads(data.allow_downloads);
          setAllowGuestComments(data.allow_guest_comments);
        }
        setExpandedTrack((prev) =>
          prev ? data.tracks.find((t) => t.id === prev.id) ?? null : null
        );
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "No se pudo cargar el proyecto");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadDetail(false);
  }, [loadDetail]);

  useEffect(() => {
    if (!project || searchParams.get("expand") !== "1") return;
    const playingTrack = project.tracks.find(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample?.id
    );
    if (playingTrack) {
      setExpandedTrack(playingTrack);
    }
    setSearchParams({}, { replace: true });
  }, [project, searchParams, setSearchParams, currentSample?.id]);

  // Sondeo ligero cada 2.5s mientras haya alguna versión procesándose en segundo plano
  useEffect(() => {
    if (!project) return;
    const hasProcessing = project.tracks.some((t) =>
      (t.versions ?? []).some((v) => v.status === "processing")
    );
    if (!hasProcessing) return;

    const timer = setInterval(() => {
      void loadDetail(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [project, loadDetail]);

  async function handleDroppedAudioFiles(files: FileList | null) {
    if (!projectId || !files || files.length === 0) return;
    const audioFiles = Array.from(files).filter((f) =>
      f.type.startsWith("audio/") || /\.(wav|mp3|flac|aiff|aif|m4a|ogg|aac)$/i.test(f.name)
    );
    if (audioFiles.length === 0) {
      setError("Arrastra archivos de audio válidos (.wav, .mp3, .flac, .aiff, .m4a).");
      return;
    }

    setUploadingTrack(true);
    setError(null);
    setNotice(`Subiendo ${audioFiles.length} ${audioFiles.length === 1 ? "beat" : "beats"}...`);
    try {
      for (const file of audioFiles) {
        const cleanTitle = file.name.replace(/\.[^.]+$/, "");
        await uploadBeatTrack(projectId, file, cleanTitle, "");
      }
      setNotice(
        `${audioFiles.length} ${audioFiles.length === 1 ? "pista subida" : "pistas subidas"}. Optimizando audio y onda...`
      );
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron subir los archivos");
    } finally {
      setUploadingTrack(false);
    }
  }

  async function handleSubmitNewTrack(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId || !trackFile) return;
    setUploadingTrack(true);
    setError(null);
    setNotice(null);
    try {
      await uploadBeatTrack(projectId, trackFile, trackTitle.trim(), trackNotes.trim());
      setTrackFile(null);
      setTrackTitle("");
      setTrackNotes("");
      setUploadModalOpen(false);
      setNotice("Archivo recibido. Optimizando audio y picos de onda en segundo plano...");
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la pista");
    } finally {
      setUploadingTrack(false);
    }
  }

  async function handleUploadVersion(files: FileList | null) {
    if (!versionTarget || !files || files.length === 0) return;
    setUploadingVersion(true);
    setError(null);
    try {
      await uploadBeatTrackVersion(versionTarget.id, files[0], versionNotes);
      setNotice(`Nueva versión de "${versionTarget.title}" en procesamiento.`);
      setVersionTarget(null);
      setVersionNotes("");
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la versión");
    } finally {
      setUploadingVersion(false);
      if (versionInputRef.current) versionInputRef.current.value = "";
    }
  }

  async function handleSwitchVersion(trackId: string, versionId: string) {
    await updateBeatTrack(trackId, { active_version_id: versionId });
    await loadDetail(true);
  }

  async function handleDeleteTrack(track: BeatTrack) {
    if (!window.confirm(`¿Eliminar "${track.title}" y todas sus versiones?`)) return;
    await deleteBeatTrack(track.id);
    if (expandedTrack?.id === track.id) setExpandedTrack(null);
    await loadDetail(true);
  }

  async function handleDeleteProject() {
    if (!project || !window.confirm(`¿Eliminar el proyecto "${project.title}" completo?`)) return;
    await deleteBeatProject(project.id);
    navigate("/beats");
  }

  async function openCoverModal() {
    setCoverModalOpen(true);
    try {
      const res = await fetchUserCovers();
      setUserCovers(res.items);
    } catch {
      setUserCovers([]);
    }
  }

  async function handleUploadCover(files: FileList | null) {
    if (!project || !files || files.length === 0) return;
    setUploadingCover(true);
    setError(null);
    try {
      await uploadBeatProjectCover(project.id, files[0]);
      setCoverModalOpen(false);
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la portada");
    } finally {
      setUploadingCover(false);
      if (coverInputRef.current) coverInputRef.current.value = "";
    }
  }

  async function handleSelectFinish(finishId: string) {
    if (!project) return;
    await updateBeatProject(project.id, { cover_id: "", cover_finish: finishId });
    setCoverModalOpen(false);
    await loadDetail(true);
  }

  async function handleSelectSavedCover(coverId: string) {
    if (!project) return;
    await updateBeatProject(project.id, { cover_id: coverId });
    setCoverModalOpen(false);
    await loadDetail(true);
  }

  async function handleSaveProjectTitle(e: React.FormEvent) {
    e.preventDefault();
    if (!project || !draftTitle.trim()) return;
    setSavingTitle(true);
    setError(null);
    try {
      const updated = await updateBeatProject(project.id, { title: draftTitle.trim() });
      setProject(updated);
      setEditingTitle(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar el nombre");
    } finally {
      setSavingTitle(false);
    }
  }

  async function handleSaveShareSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    setSavingShare(true);
    try {
      await updateBeatProject(project.id, {
        is_public: isPublic,
        allow_downloads: allowDownloads,
        allow_guest_comments: allowGuestComments,
        share_password: sharePassword.trim() || undefined,
        clear_share_password: clearPassword,
      });
      setSharePassword("");
      setClearPassword(false);
      setShareModalOpen(false);
      setNotice("Enlace compartido actualizado.");
      await loadDetail(true);
    } finally {
      setSavingShare(false);
    }
  }

  function handleCopyShareUrl() {
    if (!project) return;
    const url = `${window.location.origin}/s/${project.share_slug}`;
    void navigator.clipboard.writeText(url);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 1800);
  }

  function handlePlayTrack(track: BeatTrack) {
    if (!project) return;
    const ver = track.active_version;
    if (ver?.status === "processing" || (!ver?.stream_url && !ver?.drive_file_id)) return;

    const sample = beatTrackToSampleItem(track, project.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const queue = project.tracks
        .filter(
          (t) =>
            (t.active_version?.stream_url || t.active_version?.drive_file_id) &&
            t.active_version?.status !== "processing"
        )
        .map((t) => beatTrackToSampleItem(t, project.title));
      void playSample(sample, queue, {
        projectId: project.id,
        projectTitle: project.title,
        coverUrl: project.cover_url,
        coverFinish: project.cover_finish,
        versionNumber: ver.version_number,
      });
    }
  }

  if (loading) {
    return (
      <div className="beats-theme min-h-screen px-4 py-10" data-beats-theme={theme}>
        <div className="mx-auto max-w-4xl space-y-4">
          <div className="h-8 w-40 animate-pulse rounded-full" style={{ backgroundColor: "var(--beats-control)" }} />
          <div className="beats-card h-44 w-full animate-pulse" style={{ backgroundColor: "var(--beats-mist)" }} />
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="beats-theme min-h-screen px-4 py-10" data-beats-theme={theme}>
        <div className="mx-auto max-w-2xl rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {error || "Proyecto no encontrado"}
        </div>
      </div>
    );
  }

  const finish = finishFor(project.id, project.cover_finish);
  const shareUrl = `${window.location.origin}/s/${project.share_slug}`;

  return (
    <div
      className="beats-theme relative min-h-screen pb-36"
      data-beats-theme={theme}
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragCounterRef.current += 1;
        setIsDraggingFiles(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
        if (dragCounterRef.current === 0) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragCounterRef.current = 0;
        setIsDraggingFiles(false);
        void handleDroppedAudioFiles(e.dataTransfer?.files ?? null);
      }}
    >
      {isDraggingFiles && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div
            className="beats-card mx-4 flex max-w-md flex-col items-center gap-3 border-2 border-dashed border-[var(--beats-accent)] px-10 py-10 text-center shadow-2xl"
            style={{ backgroundColor: "var(--beats-canvas)" }}
          >
            <Upload className="h-9 w-9 text-[var(--beats-accent)]" />
            <p className="text-lg font-semibold text-[var(--beats-ink)]">
              Suelta tus beats aquí
            </p>
            <p className="text-xs text-[var(--beats-slate)]">
              Se subirán directamente a “{project.title}” (.wav, .mp3, .flac, .aiff)
            </p>
          </div>
        </div>
      )}

      <header
        className="sticky top-[92px] z-20 border-b border-[var(--beats-hairline)]/30 backdrop-blur-[20px] md:top-[54px]"
        style={{ backgroundColor: "var(--beats-frost)" }}
      >
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-3 px-4">
          <Link
            to="/beats"
            className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--beats-slate)] hover:text-[var(--beats-ink)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Biblioteca
          </Link>

          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setShareModalOpen(true)} className="beats-pill-outline">
              <Share2 className="h-3.5 w-3.5" />
              Compartir
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteProject()}
              aria-label="Eliminar proyecto"
              className="rounded-full p-2 text-[var(--beats-slate)] hover:bg-[var(--beats-control)] hover:text-red-600"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Cabecera del proyecto */}
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-5 px-4 pb-8 pt-6 text-center sm:flex-row sm:items-end sm:gap-6 sm:px-6 sm:pb-12 sm:pt-10 sm:text-left">
          <button
            type="button"
            onClick={() => void openCoverModal()}
            title="Cambiar portada"
            className="beats-card group relative h-36 w-36 shrink-0 overflow-hidden sm:h-44 sm:w-44"
            style={project.cover_url ? { backgroundColor: "var(--beats-control)" } : { backgroundColor: finish.bg }}
          >
            {project.cover_url ? (
              <img src={project.cover_url} alt={project.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center" style={{ color: finish.fg }}>
                <span className="text-[42px] font-bold tracking-tight opacity-70">
                  {projectInitials(project.title)}
                </span>
              </div>
            )}
            <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
              <ImagePlus className="h-6 w-6 text-white" />
            </span>
          </button>

          <div className="w-full min-w-0 flex-1">
            {editingTitle ? (
              <form
                onSubmit={(e) => void handleSaveProjectTitle(e)}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  required
                  autoFocus
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="beats-input max-w-md text-xl font-bold"
                  placeholder="Nombre del proyecto"
                />
                <button type="submit" disabled={savingTitle} className="beats-btn-blue">
                  <Check className="h-4 w-4" />
                  {savingTitle ? "Guardando..." : "Guardar"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTitle(false)}
                  className="beats-pill-outline"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancelar
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="truncate text-[36px] font-bold leading-tight tracking-tight text-[var(--beats-ink)] sm:text-[44px]">
                  {project.title}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftTitle(project.title);
                    setEditingTitle(true);
                  }}
                  title="Editar nombre del proyecto"
                  aria-label="Editar nombre del proyecto"
                  className="rounded-full p-2 text-[var(--beats-slate)] transition-colors hover:bg-[var(--beats-control)] hover:text-[var(--beats-ink)]"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                {project.has_password && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--beats-mist)] px-2.5 py-1 text-xs font-medium text-[var(--beats-slate)]">
                    <Lock className="h-3 w-3" /> Protegido
                  </span>
                )}
              </div>
            )}
            {project.description && (
              <p className="mt-2 max-w-xl text-[16px] text-[var(--beats-slate)]">{project.description}</p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="beats-btn-blue"
              >
                <Upload className="h-4 w-4" />
                Subir pista
              </button>

              {project.is_public && (
                <button type="button" onClick={handleCopyShareUrl} className="beats-pill-outline">
                  {copiedSlug ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSlug ? "Enlace copiado" : "Copiar /s/"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Banda gris con pistas */}
        <section className="min-h-[45vh] py-10" style={{ backgroundColor: "var(--beats-mist)" }}>
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <div className="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-[var(--beats-ink)]">
              <strong>En construcción:</strong> Por favor, sube archivos en formato{" "}
              <strong>.mp3</strong> dentro de lo posible y no subas más de <strong>50 beats</strong>.
            </div>

            {notice && (
              <div className="mb-4 rounded-2xl bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700">
                {notice}
              </div>
            )}
            {error && (
              <div className="mb-4 rounded-2xl bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            {project.tracks.length === 0 ? (
              <div
                className="beats-card px-6 py-16 text-center"
                style={{ backgroundColor: "var(--beats-canvas)" }}
              >
                <p className="text-[20px] font-semibold text-[var(--beats-ink)]">
                  Sin pistas todavía.
                </p>
                <p className="mt-2 text-[15px] text-[var(--beats-slate)]">
                  Arrastra aquí tus archivos .wav, .mp3 o .flac, o súbelos manualmente.
                </p>
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(true)}
                  className="beats-btn-blue mt-6"
                >
                  <Plus className="h-4 w-4" />
                  Subir primera pista
                </button>
              </div>
            ) : (
              <div
                className="beats-card divide-y divide-[var(--beats-hairline)]/40 overflow-hidden"
                style={{ backgroundColor: "var(--beats-canvas)" }}
              >
                {project.tracks.map((track, index) => {
                  const ver = track.active_version;
                  const isProcessing = ver?.status === "processing";
                  const isError = ver?.status === "error";
                  const sampleId = `beat-${track.id}-${ver?.id || "none"}`;
                  const isCurrent = currentSample?.id === sampleId;
                  const rowPlaying = isCurrent && isPlaying;
                  const rowBuffering = isCurrent && isBuffering;

                  return (
                    <div
                      key={track.id}
                      onClick={() => {
                        if (!isProcessing && !isError) handlePlayTrack(track);
                      }}
                      className={`flex flex-col gap-2.5 px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-4 ${
                        isProcessing || isError
                          ? "cursor-default opacity-80"
                          : "cursor-pointer hover:bg-[var(--beats-mist)]/60"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3 sm:gap-3.5">
                        <span className="hidden w-5 text-center text-xs font-medium text-[var(--beats-steel)] tabular-nums sm:inline-block">
                          {index + 1}
                        </span>
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors sm:h-9 sm:w-9 ${
                            isCurrent
                              ? "bg-[var(--beats-accent)] text-white"
                              : "bg-[var(--beats-mist)] text-[var(--beats-ink)]"
                          }`}
                        >
                          {isProcessing || rowBuffering ? (
                            <Loader2 className="h-4 w-4 animate-spin text-[var(--beats-accent)]" />
                          ) : isError ? (
                            <AlertCircle className="h-4 w-4 text-red-500" />
                          ) : rowPlaying ? (
                            <Pause className="h-4 w-4" />
                          ) : (
                            <Play className="h-4 w-4 translate-x-[1px]" />
                          )}
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={`truncate text-[15px] font-semibold ${
                                isCurrent ? "text-[var(--beats-accent)]" : "text-[var(--beats-ink)]"
                              }`}
                            >
                              {track.title}
                            </p>
                            {ver && (
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--beats-slate)]"
                                style={{ backgroundColor: "var(--beats-mist)" }}
                              >
                                v{ver.version_number}
                              </span>
                            )}
                            {isProcessing && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--beats-accent)]/15 px-2.5 py-0.5 text-[11px] font-medium text-[var(--beats-accent)]">
                                Procesando audio...
                              </span>
                            )}
                            {isError && (
                              <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-medium text-red-700">
                                Error
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--beats-slate)] tabular-nums">
                            {isError
                              ? ver?.error_message || "No se pudo procesar el audio"
                              : isProcessing
                                ? "Preparando audio y forma de onda..."
                                : `${formatDuration(ver?.duration_ms ?? 0)}${
                                    track.bpm ? ` · ${track.bpm} BPM` : ""
                                  }${track.musical_key ? ` · ${track.musical_key}` : ""}`}
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex flex-wrap items-center justify-start gap-1.5 pl-13 sm:justify-end sm:gap-1 sm:pl-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!isProcessing && !isError && (
                          <button
                            type="button"
                            onClick={() => setExpandedTrack(track)}
                            title="Abrir reproductor completo y notas"
                            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>{track.comment_count}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setVersionTarget(track)}
                          title="Subir nueva versión"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                        >
                          <Layers className="h-3.5 w-3.5" />
                        </button>

                        {ver && (!ver.status || ver.status === "ready") && (ver.stream_url || ver.drive_file_id) && (
                          <Link
                            to="/visuals"
                            state={{
                              beatPreset: {
                                trackId: track.id,
                                projectId: project.id,
                                title: track.title,
                                audioUrl: ver.stream_url || getBeatVersionDownloadUrl(ver.id),
                                filename: ver.original_filename || `${track.title}.mp3`,
                                coverUrl: project.cover_url,
                              },
                            }}
                            title="Crear visual 9:16"
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                          >
                            <Film className="h-3.5 w-3.5" />
                          </Link>
                        )}

                        {ver && (!ver.status || ver.status === "ready") && (ver.stream_url || ver.drive_file_id) && (
                          <DownloadBeatMenu
                            trackTitle={track.title}
                            originalFilename={ver.original_filename}
                            mp3Url={ver.stream_url ? getBeatVersionDownloadUrl(ver.id, "mp3") : null}
                            originalUrl={
                              ver.drive_file_id ? getBeatVersionDownloadUrl(ver.id, "original") : null
                            }
                            variant="icon"
                          />
                        )}

                        <button
                          type="button"
                          onClick={() => void handleDeleteTrack(track)}
                          title="Eliminar pista"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-steel)] hover:bg-[var(--beats-mist)] hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      <BeatExpandablePlayer
        open={Boolean(expandedTrack)}
        onClose={() => setExpandedTrack(null)}
        track={expandedTrack}
        projectTitle={project.title}
        projectMeta={{
          projectId: project.id,
          projectTitle: project.title,
          coverUrl: project.cover_url,
          coverFinish: project.cover_finish,
        }}
        allTracks={project.tracks}
        onSelectTrack={(t) => setExpandedTrack(t)}
        onSwitchVersion={handleSwitchVersion}
        onCommentCountChange={(tid, cnt) => {
          setProject((prev) =>
            prev
              ? {
                  ...prev,
                  tracks: prev.tracks.map((t) => (t.id === tid ? { ...t, comment_count: cnt } : t)),
                }
              : null
          );
        }}
      />

      {/* Modal Subir Nueva Pista */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[20px] font-semibold">Subir pista</h2>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="rounded-full p-1.5 hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmitNewTrack(e)} className="mt-4 space-y-4">
              <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-6 text-center transition-colors hover:border-[var(--beats-accent)]">
                <FileAudio className="h-7 w-7 text-[var(--beats-accent)]" />
                <span className="text-sm font-medium text-[var(--beats-ink)]">
                  {trackFile ? trackFile.name : "Seleccionar .wav, .mp3, .flac, .m4a"}
                </span>
                <span className="text-xs text-[var(--beats-slate)]">
                  Procesamiento instantáneo en segundo plano
                </span>
                <input
                  type="file"
                  accept=".wav,.mp3,.flac,.aiff,.m4a,.ogg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setTrackFile(f);
                    if (f && !trackTitle.trim()) {
                      setTrackTitle(f.name.replace(/\.[^.]+$/, ""));
                    }
                  }}
                />
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--beats-slate)]">
                  Título de la pista
                </label>
                <input
                  type="text"
                  required
                  value={trackTitle}
                  onChange={(e) => setTrackTitle(e.target.value)}
                  placeholder="Ej: Midnight Bounce 142BPM"
                  className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2.5 text-sm text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--beats-slate)]">
                  Notas de versión v1 (opcional)
                </label>
                <input
                  type="text"
                  value={trackNotes}
                  onChange={(e) => setTrackNotes(e.target.value)}
                  placeholder="Ej: Primera mezcla, falta voz"
                  className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2.5 text-sm text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="beats-pill-outline"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!trackFile || uploadingTrack}
                  className="beats-pill-blue disabled:opacity-50"
                >
                  {uploadingTrack ? "Enviando..." : "Subir pista"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Nueva Versión */}
      {versionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Nueva versión: {versionTarget.title}</h2>
              <button
                type="button"
                onClick={() => setVersionTarget(null)}
                className="rounded-full p-1.5 hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <input
                type="text"
                value={versionNotes}
                onChange={(e) => setVersionNotes(e.target.value)}
                placeholder="Notas (ej: Master final -9 LUFS)"
                className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2.5 text-sm text-[var(--beats-ink)] focus:outline-none"
              />
              <input
                ref={versionInputRef}
                type="file"
                accept=".wav,.mp3,.flac,.aiff,.m4a,.ogg"
                className="hidden"
                onChange={(e) => void handleUploadVersion(e.target.files)}
              />
              <button
                type="button"
                disabled={uploadingVersion}
                onClick={() => versionInputRef.current?.click()}
                className="beats-btn-blue w-full"
              >
                <Plus className="h-4 w-4" />
                {uploadingVersion ? "Enviando archivo..." : "Seleccionar archivo de audio"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Portada */}
      {coverModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Portada del proyecto</h2>
              <button
                type="button"
                onClick={() => setCoverModalOpen(false)}
                className="rounded-full p-1.5 hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <input
                ref={coverInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => void handleUploadCover(e.target.files)}
              />
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
                className="beats-btn-blue w-full"
              >
                <ImagePlus className="h-4 w-4" />
                {uploadingCover ? "Optimizando..." : "Subir imagen (800×800 WebP)"}
              </button>

              {userCovers.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-[var(--beats-slate)]">Tus portadas</p>
                  <div className="grid grid-cols-4 gap-2">
                    {userCovers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void handleSelectSavedCover(c.id)}
                        className="h-16 w-full overflow-hidden rounded-xl border border-[var(--beats-hairline)]"
                      >
                        {c.cover_url && <img src={c.cover_url} alt="" className="h-full w-full object-cover" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="mb-2 text-xs font-medium text-[var(--beats-slate)]">Acabados</p>
                <div className="flex flex-wrap gap-2">
                  {COVER_FINISHES.map((fin) => (
                    <button
                      key={fin.id}
                      type="button"
                      onClick={() => void handleSelectFinish(fin.id)}
                      className="h-8 w-8 rounded-full border border-[var(--beats-hairline)]"
                      style={{ backgroundColor: fin.bg }}
                      title={fin.id}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Compartir */}
      {shareModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Compartir proyecto</h2>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="rounded-full p-1.5 hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveShareSettings(e)} className="mt-4 space-y-4">
              <div
                className="flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: "var(--beats-mist)" }}
              >
                <span className="truncate font-mono text-[var(--beats-link)]">{shareUrl}</span>
                <a href={`/s/${project.share_slug}`} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <label className="flex items-center justify-between text-sm">
                <span>Enlace público activo</span>
                <input
                  type="checkbox"
                  checked={isPublic}
                  onChange={(e) => setIsPublic(e.target.checked)}
                  className="accent-[var(--beats-accent)]"
                />
              </label>
              <label className="flex items-center justify-between text-sm">
                <span>Permitir descargas originales</span>
                <input
                  type="checkbox"
                  checked={allowDownloads}
                  onChange={(e) => setAllowDownloads(e.target.checked)}
                  className="accent-[var(--beats-accent)]"
                />
              </label>
              <label className="flex items-center justify-between text-sm">
                <span>Permitir comentarios de invitados</span>
                <input
                  type="checkbox"
                  checked={allowGuestComments}
                  onChange={(e) => setAllowGuestComments(e.target.checked)}
                  className="accent-[var(--beats-accent)]"
                />
              </label>

              <div>
                <input
                  type="password"
                  value={sharePassword}
                  onChange={(e) => setSharePassword(e.target.value)}
                  placeholder={project.has_password ? "Nueva contraseña (opcional)" : "Contraseña opcional"}
                  className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2 text-sm text-[var(--beats-ink)] focus:outline-none"
                />
                {project.has_password && (
                  <label className="mt-2 flex items-center gap-2 text-xs text-[var(--beats-slate)]">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(e) => setClearPassword(e.target.checked)}
                    />
                    Quitar contraseña
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShareModalOpen(false)}
                  className="beats-pill-outline"
                >
                  Cancelar
                </button>
                <button type="submit" disabled={savingShare} className="beats-pill-blue">
                  {savingShare ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BeatsMiniPlayer
        hasBottomNav
        onExpand={() => {
          const playingTrack = project.tracks.find(
            (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample?.id
          );
          if (playingTrack) {
            setExpandedTrack(playingTrack);
          } else if (beatMeta?.projectId && beatMeta.projectId !== project.id) {
            navigate(`/beats/${beatMeta.projectId}?expand=1`);
          }
        }}
      />
      <BeatsBottomNav />
    </div>
  );
}
