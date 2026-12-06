import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Copy,
  Disc,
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
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import {
  AlertBanner,
  BpmBadge,
  Button,
  EmptyState,
  KeyBadge,
  Modal,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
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
import { COVER_FINISHES, resolveCoverGradient } from "./coverFinishes";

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
  const { currentSample, isPlaying, playSample, togglePlayPause } = useGlobalPlayer();

  const [project, setProject] = useState<BeatProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Subir pista nueva
  const trackInputRef = useRef<HTMLInputElement>(null);
  const [uploadingTrack, setUploadingTrack] = useState(false);

  // Subir nueva versión de una pista
  const [versionTarget, setVersionTarget] = useState<BeatTrack | null>(null);
  const [versionNotes, setVersionNotes] = useState("");
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const versionInputRef = useRef<HTMLInputElement>(null);

  // Reproductor expandible (Waveform + Comentarios)
  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

  // Modal Portada
  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [userCovers, setUserCovers] = useState<UserCover[]>([]);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);

  // Modal Compartir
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
      setNotice("Pista subida con stream Opus en B2, picos de onda y original en Drive.");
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
      setError(err instanceof Error ? err.message : "No se pudo subir la nueva versión");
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
    if (!confirm(`¿Eliminar "${track.title}" y todas sus versiones?`)) return;
    await deleteBeatTrack(track.id);
    if (expandedTrack?.id === track.id) setExpandedTrack(null);
    await loadDetail();
  }

  async function handleDeleteProject() {
    if (!project || !confirm(`¿Eliminar el proyecto "${project.title}" completo?`)) return;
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
      setNotice("Configuración de enlace compartido guardada.");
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
      <main className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </main>
    );
  }

  if (!project) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <AlertBanner tone="error">{error || "Proyecto no encontrado"}</AlertBanner>
      </main>
    );
  }

  const shareUrl = `${window.location.origin}/s/${project.share_slug}`;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link
          to="/beats"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a Beats &amp; Masters
        </Link>

        <Button
          variant="secondary"
          size="sm"
          leftIcon={<Trash2 className="h-3.5 w-3.5 text-rose-400" />}
          onClick={() => void handleDeleteProject()}
        >
          Eliminar Proyecto
        </Button>
      </div>

      {/* Cabecera del proyecto */}
      <SurfaceCard padding="md" className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={() => void openCoverModal()}
          title="Cambiar portada"
          className="group relative h-36 w-36 shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)]"
          style={
            project.cover_url
              ? undefined
              : { background: resolveCoverGradient(project.cover_finish, project.id) }
          }
        >
          {project.cover_url ? (
            <img src={project.cover_url} alt={project.title} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-black/20">
              <Disc className="h-12 w-12 text-white/40" />
            </div>
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100">
            <ImagePlus className="h-5 w-5 text-white" />
          </span>
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
              {project.title}
            </h1>
            {project.has_password && (
              <TagBadge tone="accent">
                <Lock className="h-3 w-3" />
                Protegido
              </TagBadge>
            )}
          </div>
          {project.description && (
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              {project.description}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              ref={trackInputRef}
              type="file"
              accept=".wav,.mp3,.flac,.aiff,.m4a,.ogg"
              className="hidden"
              onChange={(e) => void handleUploadTrack(e.target.files)}
            />
            <Button
              id="beats-upload-track-btn"
              variant="primary"
              loading={uploadingTrack}
              leftIcon={<Upload className="h-3.5 w-3.5" />}
              onClick={() => trackInputRef.current?.click()}
            >
              {uploadingTrack ? "Procesando audio..." : "Subir Beat / Pista"}
            </Button>

            <Button
              variant="secondary"
              leftIcon={<Share2 className="h-3.5 w-3.5 text-[var(--accent)]" />}
              onClick={() => setShareModalOpen(true)}
            >
              Compartir ({project.is_public ? "Activo" : "Privado"})
            </Button>

            {project.is_public && (
              <Button
                variant="oled"
                size="sm"
                leftIcon={copiedSlug ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={handleCopyShareUrl}
              >
                {copiedSlug ? "Copiado" : "Copiar /s/"}
              </Button>
            )}
          </div>
        </div>
      </SurfaceCard>

      {notice && (
        <div className="mt-4">
          <AlertBanner tone="success">{notice}</AlertBanner>
        </div>
      )}
      {error && (
        <div className="mt-4">
          <AlertBanner tone="error">{error}</AlertBanner>
        </div>
      )}

      {/* Lista de pistas */}
      <SurfaceCard padding="none" className="mt-5 overflow-hidden">
        <div className="grid grid-cols-[36px_minmax(0,1fr)_80px_148px] items-center gap-2 border-b border-[var(--border-subtle)] bg-[#14171F] px-4 py-2.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] sm:grid-cols-[36px_minmax(0,1fr)_90px_72px_72px_180px]">
          <span />
          <span>Pista / Versión</span>
          <span className="hidden sm:inline">BPM</span>
          <span className="hidden sm:inline">Key</span>
          <span>Duración</span>
          <span className="text-right">Acciones</span>
        </div>

        {project.tracks.length === 0 ? (
          <EmptyState
            icon={<Upload className="h-5 w-5" />}
            title="Este proyecto no tiene pistas todavía"
            description="Sube un archivo .wav, .mp3 o .flac para generar su stream Opus, waveform y respaldo en Drive."
            action={
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Upload className="h-3.5 w-3.5" />}
                onClick={() => trackInputRef.current?.click()}
              >
                Subir primera pista
              </Button>
            }
          />
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {project.tracks.map((track) => {
              const ver = track.active_version;
              const sampleId = `beat-${track.id}-${ver?.id || "none"}`;
              const isCurrent = currentSample?.id === sampleId;
              const rowPlaying = isCurrent && isPlaying;

              return (
                <div
                  key={track.id}
                  onClick={() => handlePlayTrack(track)}
                  className={`grid cursor-pointer grid-cols-[36px_minmax(0,1fr)_80px_148px] items-center gap-2 px-4 py-3 text-xs transition-colors sm:grid-cols-[36px_minmax(0,1fr)_90px_72px_72px_180px] ${
                    isCurrent ? "bg-amber-500/[0.08]" : "hover:bg-white/[0.03]"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-md border ${
                      isCurrent
                        ? "border-amber-500/40 bg-amber-500/15 text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {rowPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[1px]" />}
                  </span>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className={`truncate font-medium ${isCurrent ? "text-[var(--accent)]" : "text-[var(--text-primary)]"}`}>
                        {track.title}
                      </p>
                      {ver && (
                        <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                          v{ver.version_number}
                        </span>
                      )}
                    </div>
                    {ver?.notes && (
                      <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{ver.notes}</p>
                    )}
                  </div>

                  <div className="hidden sm:block">
                    <BpmBadge bpm={track.bpm} />
                  </div>
                  <div className="hidden sm:block">
                    <KeyBadge musicalKey={track.musical_key} />
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {formatDuration(ver?.duration_ms ?? 0)}
                  </span>

                  <div
                    className="flex items-center justify-end gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTrack(track)}
                      title="Abrir waveform y comentarios"
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--accent)]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span className="font-mono">{track.comment_count}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setVersionTarget(track)}
                      title="Subir nueva versión (v2, v3...)"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--text-primary)]"
                    >
                      <Layers className="h-3.5 w-3.5" />
                    </button>

                    {ver?.drive_file_id && (
                      <a
                        href={getBeatVersionDownloadUrl(ver.id)}
                        download={ver.original_filename || track.title}
                        title="Descargar original"
                        className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--accent)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleDeleteTrack(track)}
                      title="Eliminar pista"
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-white/[0.06] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SurfaceCard>

      {/* Reproductor Expandible con Waveform y Comentarios */}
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

      {/* Modal Subir Nueva Versión */}
      <Modal
        open={Boolean(versionTarget)}
        onClose={() => setVersionTarget(null)}
        title={versionTarget ? `Nueva versión para "${versionTarget.title}"` : ""}
        subtitle="La nueva versión pasará a ser la activa conservando las anteriores."
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              Notas de la versión (opcional)
            </label>
            <input
              type="text"
              value={versionNotes}
              onChange={(e) => setVersionNotes(e.target.value)}
              placeholder="Ej: Master final -14 LUFS / Bajo más limpio"
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <input
            ref={versionInputRef}
            type="file"
            accept=".wav,.mp3,.flac,.aiff,.m4a,.ogg"
            className="hidden"
            onChange={(e) => void handleUploadVersion(e.target.files)}
          />
          <Button
            variant="primary"
            className="w-full"
            loading={uploadingVersion}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => versionInputRef.current?.click()}
          >
            {uploadingVersion ? "Subiendo versión..." : "Seleccionar archivo de audio"}
          </Button>
        </div>
      </Modal>

      {/* Modal Portada */}
      <Modal
        open={coverModalOpen}
        onClose={() => setCoverModalOpen(false)}
        title="Portada del Proyecto"
        subtitle="Sube una imagen (se optimiza a 800×800 WebP) o elige un acabado."
      >
        <div className="space-y-4">
          <input
            ref={coverInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => void handleUploadCover(e.target.files)}
          />
          <Button
            variant="primary"
            className="w-full"
            loading={uploadingCover}
            leftIcon={<ImagePlus className="h-4 w-4" />}
            onClick={() => coverInputRef.current?.click()}
          >
            {uploadingCover ? "Optimizando portada..." : "Subir nueva imagen"}
          </Button>

          {userCovers.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">Tus portadas</p>
              <div className="grid grid-cols-4 gap-2">
                {userCovers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void handleSelectSavedCover(c.id)}
                    className="h-16 w-full overflow-hidden rounded-lg border border-[var(--border-subtle)] hover:border-[var(--accent)]"
                  >
                    {c.cover_url && (
                      <img src={c.cover_url} alt="" className="h-full w-full object-cover" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">Acabados Studio</p>
            <div className="grid grid-cols-3 gap-2">
              {COVER_FINISHES.map((fin) => (
                <button
                  key={fin.id}
                  type="button"
                  onClick={() => void handleSelectFinish(fin.id)}
                  className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] p-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                >
                  <span className="h-4 w-4 shrink-0 rounded" style={{ background: fin.gradient }} />
                  <span className="truncate">{fin.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      {/* Modal Compartir */}
      <Modal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        title="Enlace Compartido"
        subtitle="Controla el acceso público, descargas y comentarios de invitados."
      >
        <form onSubmit={(e) => void handleSaveShareSettings(e)} className="space-y-4">
          <div className="oled-well flex items-center justify-between gap-2 rounded-lg px-3 py-2">
            <span className="truncate font-mono text-xs text-[var(--accent)]">{shareUrl}</span>
            <a
              href={`/s/${project.share_slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              title="Abrir enlace"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>

          <label className="flex items-center justify-between text-xs text-[var(--text-primary)]">
            <span>Enlace público activo</span>
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-[var(--text-primary)]">
            <span>Permitir descargas originales (Drive)</span>
            <input
              type="checkbox"
              checked={allowDownloads}
              onChange={(e) => setAllowDownloads(e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-[var(--text-primary)]">
            <span>Permitir comentarios de invitados</span>
            <input
              type="checkbox"
              checked={allowGuestComments}
              onChange={(e) => setAllowGuestComments(e.target.checked)}
              className="accent-[var(--accent)]"
            />
          </label>

          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">
              {project.has_password ? "Cambiar contraseña (dejar vacío para mantener)" : "Contraseña opcional"}
            </label>
            <input
              type="password"
              value={sharePassword}
              onChange={(e) => setSharePassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            {project.has_password && (
              <label className="mt-2 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={clearPassword}
                  onChange={(e) => setClearPassword(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Quitar contraseña del enlace
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setShareModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={savingShare}>
              Guardar cambios
            </Button>
          </div>
        </form>
      </Modal>
    </main>
  );
}
