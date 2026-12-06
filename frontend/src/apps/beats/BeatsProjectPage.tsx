import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Layers,
  Lock,
  MessageSquare,
  Pause,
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
  const [theme] = useBeatsTheme();
  const { currentSample, isPlaying, playSample, togglePlayPause } = useGlobalPlayer();

  const [project, setProject] = useState<BeatProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const trackInputRef = useRef<HTMLInputElement>(null);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  const [versionTarget, setVersionTarget] = useState<BeatTrack | null>(null);
  const [versionNotes, setVersionNotes] = useState("");
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const versionInputRef = useRef<HTMLInputElement>(null);

  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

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

  const loadDetail = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBeatProjectDetail(projectId);
      setProject(data);
      setIsPublic(data.is_public);
      setAllowDownloads(data.allow_downloads);
      setAllowGuestComments(data.allow_guest_comments);
      setExpandedTrack((prev) =>
        prev ? data.tracks.find((t) => t.id === prev.id) ?? null : null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el proyecto");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleUploadTrack(files: FileList | null) {
    if (!projectId || !files || files.length === 0) return;
    setUploadingTrack(true);
    setError(null);
    setNotice(null);
    try {
      await uploadBeatTrack(projectId, files[0]);
      setNotice("Pista subida con stream Opus, picos de onda y original en Drive.");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la pista");
    } finally {
      setUploadingTrack(false);
      if (trackInputRef.current) trackInputRef.current.value = "";
    }
  }

  async function handleUploadVersion(files: FileList | null) {
    if (!versionTarget || !files || files.length === 0) return;
    setUploadingVersion(true);
    setError(null);
    try {
      await uploadBeatTrackVersion(versionTarget.id, files[0], versionNotes);
      setNotice(`Nueva versión subida para "${versionTarget.title}".`);
      setVersionTarget(null);
      setVersionNotes("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la versión");
    } finally {
      setUploadingVersion(false);
      if (versionInputRef.current) versionInputRef.current.value = "";
    }
  }

  async function handleSwitchVersion(trackId: string, versionId: string) {
    await updateBeatTrack(trackId, { active_version_id: versionId });
    await loadDetail();
  }

  async function handleDeleteTrack(track: BeatTrack) {
    if (!window.confirm(`¿Eliminar "${track.title}" y todas sus versiones?`)) return;
    await deleteBeatTrack(track.id);
    if (expandedTrack?.id === track.id) setExpandedTrack(null);
    await loadDetail();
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
      await loadDetail();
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
    await loadDetail();
  }

  async function handleSelectSavedCover(coverId: string) {
    if (!project) return;
    await updateBeatProject(project.id, { cover_id: coverId });
    setCoverModalOpen(false);
    await loadDetail();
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
      await loadDetail();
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
    const sample = beatTrackToSampleItem(track, project.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const queue = project.tracks.map((t) => beatTrackToSampleItem(t, project.title));
      void playSample(sample, queue);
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
    <div className="beats-theme min-h-screen pb-44" data-beats-theme={theme}>
      <header
        className="sticky top-[54px] z-20 border-b border-[var(--beats-hairline)]/30 backdrop-blur-[20px]"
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
        {/* Cabecera blanca del proyecto */}
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pb-12 pt-10 sm:flex-row sm:items-end sm:px-6">
          <button
            type="button"
            onClick={() => void openCoverModal()}
            title="Cambiar portada"
            className="beats-card group relative h-44 w-44 shrink-0 overflow-hidden"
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

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-[36px] font-bold leading-tight tracking-tight text-[var(--beats-ink)] sm:text-[44px]">
                {project.title}
              </h1>
              {project.has_password && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--beats-mist)] px-2.5 py-1 text-xs font-medium text-[var(--beats-slate)]">
                  <Lock className="h-3 w-3" /> Protegido
                </span>
              )}
            </div>
            {project.description && (
              <p className="mt-2 max-w-xl text-[16px] text-[var(--beats-slate)]">{project.description}</p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <input
                ref={trackInputRef}
                type="file"
                accept=".wav,.mp3,.flac,.aiff,.m4a,.ogg"
                className="hidden"
                onChange={(e) => void handleUploadTrack(e.target.files)}
              />
              <button
                type="button"
                disabled={uploadingTrack}
                onClick={() => trackInputRef.current?.click()}
                className="beats-btn-blue"
              >
                <Upload className="h-4 w-4" />
                {uploadingTrack ? "Procesando audio..." : "Subir pista"}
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
                  Sube un archivo .wav, .mp3 o .flac para empezar.
                </p>
              </div>
            ) : (
              <div
                className="beats-card divide-y divide-[var(--beats-hairline)]/40 overflow-hidden"
                style={{ backgroundColor: "var(--beats-canvas)" }}
              >
                {project.tracks.map((track, index) => {
                  const ver = track.active_version;
                  const sampleId = `beat-${track.id}-${ver?.id || "none"}`;
                  const isCurrent = currentSample?.id === sampleId;
                  const rowPlaying = isCurrent && isPlaying;

                  return (
                    <div
                      key={track.id}
                      onClick={() => handlePlayTrack(track)}
                      className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-[var(--beats-mist)]/60"
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <span className="w-5 text-center text-xs font-medium text-[var(--beats-steel)] tabular-nums">
                          {index + 1}
                        </span>
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                            isCurrent
                              ? "bg-[var(--beats-accent)] text-white"
                              : "bg-[var(--beats-mist)] text-[var(--beats-ink)]"
                          }`}
                        >
                          {rowPlaying ? (
                            <Pause className="h-4 w-4" />
                          ) : (
                            <Play className="h-4 w-4 translate-x-[1px]" />
                          )}
                        </span>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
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
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--beats-slate)] tabular-nums">
                            {formatDuration(ver?.duration_ms ?? 0)}
                            {track.bpm ? ` · ${track.bpm} BPM` : ""}
                            {track.musical_key ? ` · ${track.musical_key}` : ""}
                          </p>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedTrack(track)}
                          title="Waveform y comentarios"
                          className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>{track.comment_count}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setVersionTarget(track)}
                          title="Subir nueva versión"
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                        >
                          <Layers className="h-3.5 w-3.5" />
                        </button>

                        {ver?.drive_file_id && (
                          <a
                            href={getBeatVersionDownloadUrl(ver.id)}
                            download={ver.original_filename || track.title}
                            title="Descargar original"
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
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
        allTracks={project.tracks}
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

      {/* Modal Nueva Versión */}
      {versionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Nueva versión: {versionTarget.title}</h2>
              <button type="button" onClick={() => setVersionTarget(null)} className="rounded-full p-1.5 hover:bg-[var(--beats-control)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <input
                type="text"
                value={versionNotes}
                onChange={(e) => setVersionNotes(e.target.value)}
                placeholder="Notas (ej: Master final -14 LUFS)"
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
                {uploadingVersion ? "Subiendo..." : "Seleccionar archivo de audio"}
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
              <button type="button" onClick={() => setCoverModalOpen(false)} className="rounded-full p-1.5 hover:bg-[var(--beats-control)]">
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
              <button type="button" onClick={() => setShareModalOpen(false)} className="rounded-full p-1.5 hover:bg-[var(--beats-control)]">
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
                <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="accent-[var(--beats-accent)]" />
              </label>
              <label className="flex items-center justify-between text-sm">
                <span>Permitir descargas originales</span>
                <input type="checkbox" checked={allowDownloads} onChange={(e) => setAllowDownloads(e.target.checked)} className="accent-[var(--beats-accent)]" />
              </label>
              <label className="flex items-center justify-between text-sm">
                <span>Permitir comentarios de invitados</span>
                <input type="checkbox" checked={allowGuestComments} onChange={(e) => setAllowGuestComments(e.target.checked)} className="accent-[var(--beats-accent)]" />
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
                    <input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                    Quitar contraseña
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShareModalOpen(false)} className="beats-pill-outline">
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

      <BeatsBottomNav />
    </div>
  );
}
