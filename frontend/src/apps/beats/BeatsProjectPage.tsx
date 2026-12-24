import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileAudio,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  MoreHorizontal,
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
import { ConfirmDialog } from "../../core/ui";
import {
  deleteBeatProject,
  deleteBeatTrack,
  fetchBeatProjectDetail,
  fetchUserCovers,
  searchBeatTracks,
  getBeatVersionDownloadUrl,
  updateBeatProject,
  updateBeatTrack,
  uploadBeatProjectCover,
  uploadBeatTrack,
  uploadBeatTrackVersion,
} from "../../lib/api";
import type { BeatProjectDetail, BeatTrack, UserCover } from "../../lib/types";
import {
  CoverModal,
  DEFAULT_DISC_URL,
  FEATURED_COVERS,
  ProjectCoverDisc,
  TrackDetailsModal,
  type CoverVersion,
  type ShaderPresetId,
} from "../../untitled-ui-kit";
import { BeatExpandablePlayer, beatTrackToSampleItem } from "./BeatExpandablePlayer";
import { BeatsBottomNav } from "./BeatsBottomNav";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";
import { DownloadBeatMenu } from "./DownloadBeatMenu";
import {
  BeatMetaFields,
  BeatTagChips,
  CollaboratorsBox,
  bpmFromName,
  draftFromTrack,
  emptyBeatMetaDraft,
  parseBeatMetaDraft,
  type BeatMetaDraft,
  type BeatMetaSuggestions,
} from "./BeatMeta";
import {
  DEFAULT_MASCOT_COVER_ID,
  MASCOT_COVERS,
  parseMascotCoverFinish,
  resolveBeatCoverUrl,
} from "./mascotCovers";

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
  const {
    currentSample,
    beatMeta,
    queue,
    isPlaying,
    isBuffering,
    setQueue,
    playSample,
    togglePlayPause,
  } = useGlobalPlayer();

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
  const [trackMeta, setTrackMeta] = useState<BeatMetaDraft>(emptyBeatMetaDraft);
  const [editMetaTrack, setEditMetaTrack] = useState<BeatTrack | null>(null);
  const [editMetaTitle, setEditMetaTitle] = useState("");
  const [editMeta, setEditMeta] = useState<BeatMetaDraft>(emptyBeatMetaDraft);
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaSuggestions, setMetaSuggestions] = useState<BeatMetaSuggestions>({});

  // Modal Nueva Versión ("Replace audio")
  const [versionTarget, setVersionTarget] = useState<BeatTrack | null>(null);
  const [versionNotes, setVersionNotes] = useState("");
  const [uploadingVersion, setUploadingVersion] = useState(false);
  const versionInputRef = useRef<HTMLInputElement>(null);

  // Reproductor expandido con comentarios y versiones
  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

  // Modal [untitled] TrackDetailsModal (•••)
  const [detailsTrack, setDetailsTrack] = useState<BeatTrack | null>(null);
  // Punto de toque del ••• para que el menú crezca desde ahí.
  const [detailsOrigin, setDetailsOrigin] = useState<{ x: number; y: number } | null>(null);

  // Modal [untitled] CoverModal + WebGLVisualStudio
  const [coverModalOpen, setCoverModalOpen] = useState(false);
  const [userCovers, setUserCovers] = useState<UserCover[]>([]);
  const [capturedCovers, setCapturedCovers] = useState<CoverVersion[]>([]);
  const [selectedCoverId, setSelectedCoverId] = useState<string>("current");
  const [savingCover, setSavingCover] = useState(false);

  // Modal Compartir
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareTargetTrack, setShareTargetTrack] = useState<BeatTrack | null>(null);
  const [isPublic, setIsPublic] = useState(true);
  const [allowDownloads, setAllowDownloads] = useState(false);
  // Toggle squash: solo animar el knob tras tocar el switch, no al abrir.
  const [shareToggleTouched, setShareToggleTouched] = useState(false);
  const [allowGuestComments, setAllowGuestComments] = useState(true);
  const [sharePassword, setSharePassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [manualShareUrl, setManualShareUrl] = useState<string | null>(null);
  const [copyingShare, setCopyingShare] = useState(false);

  // Drag & Drop de audio
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const dragCounterRef = useRef(0);

  // Confirmación de borrado (diálogo propio con gato cansado)
  const [pendingDelete, setPendingDelete] = useState<
    { kind: "track"; track: BeatTrack } | { kind: "project" } | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // Edición de título
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);

  useEffect(() => {
    if (!expandedTrack || !project || !currentSample?.id.startsWith("beat-")) return;
    const playing = project.tracks.find(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample.id
    );
    if (playing && playing.id !== expandedTrack.id) {
      setExpandedTrack(playing);
    }
  }, [currentSample?.id, expandedTrack, project]);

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
        setDetailsTrack((prev) =>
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

  // Sugerencias de tags/colaboraciones ya usados en cualquier beat del
  // usuario (facetas del buscador), con los del proyecto como respaldo.
  useEffect(() => {
    if (!uploadModalOpen && !editMetaTrack) return;
    const localTags = [...new Set((project?.tracks ?? []).flatMap((t) => t.style_tags ?? []))];
    const localCollabs = [...new Set((project?.tracks ?? []).flatMap((t) => t.collaborators_instagram ?? []))];
    setMetaSuggestions((prev) => ({
      tags: prev.tags?.length ? prev.tags : localTags,
      collaborators: prev.collaborators?.length ? prev.collaborators : localCollabs,
    }));
    let active = true;
    void searchBeatTracks({})
      .then((res) => {
        if (!active) return;
        setMetaSuggestions({
          tags: [...new Set([...(res.facets.tags ?? []), ...localTags])],
          collaborators: [...new Set([...(res.facets.collaborators ?? []), ...localCollabs])],
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [uploadModalOpen, editMetaTrack, project]);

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

  // Sondeo ligero cada 2.5s mientras haya alguna versión procesándose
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

  // Portada a pintar: preset GIF del gato > subida > gato por defecto.
  const activeCoverUrl = useMemo(() => {
    if (!project) return resolveBeatCoverUrl({ seed: projectId });
    return resolveBeatCoverUrl({
      cover_url: project.cover_url,
      cover_finish: project.cover_finish,
      seed: project.id,
    });
  }, [project, projectId]);

  const activeMascotVariant = parseMascotCoverFinish(project?.cover_finish);

  const isThisProjectPlaying = useMemo(() => {
    if (!project || !isPlaying || !currentSample?.id.startsWith("beat-")) return false;
    return project.tracks.some(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample.id
    );
  }, [project, isPlaying, currentSample?.id]);

  // Lista combinada para CoverModal: capturas WebGL + subida actual +
  // 11 GIF del gato + guardadas + 48 featured.
  const modalCovers: CoverVersion[] = useMemo(() => {
    const out: CoverVersion[] = [...capturedCovers];
    if (project?.cover_url) {
      out.push({ id: "current", url: project.cover_url, label: "Portada subida actual" });
    }
    out.push(
      ...MASCOT_COVERS.map((cov) => ({ id: cov.id, url: cov.url, label: cov.label }))
    );
    for (const uc of userCovers) {
      if (uc.cover_url && uc.cover_url !== project?.cover_url) {
        out.push({ id: `user:${uc.id}`, url: uc.cover_url, label: "Tu portada" });
      }
    }
    out.push(...FEATURED_COVERS);
    return out;
  }, [capturedCovers, project?.cover_url, userCovers]);

  async function openCoverModal() {
    setSelectedCoverId(
      activeMascotVariant
        ? `mascot:${activeMascotVariant}`
        : project?.cover_url
          ? "current"
          : DEFAULT_MASCOT_COVER_ID
    );
    setCoverModalOpen(true);
    try {
      const res = await fetchUserCovers();
      setUserCovers(res.items);
    } catch {
      setUserCovers([]);
    }
  }

  async function handleCaptureNewCover(blob: Blob, dataUrl: string, shader: ShaderPresetId) {
    if (!project) return;
    const capId = `cap:${Date.now()}`;
    setCapturedCovers((prev) => [{ id: capId, url: dataUrl, label: `Shader ${shader}` }, ...prev]);
    setSelectedCoverId(capId);
    setSavingCover(true);
    try {
      const file = new File([blob], `untitled-${shader}-${Date.now()}.jpg`, {
        type: "image/jpeg",
      });
      await uploadBeatProjectCover(project.id, file);
      await loadDetail(true);
      setNotice(`Portada WebGL (${shader}) aplicada al proyecto.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la captura WebGL");
    } finally {
      setSavingCover(false);
    }
  }

  async function handleUploadCoverFile(file: File) {
    if (!project) return;
    const previewUrl = URL.createObjectURL(file);
    const upId = `up:${Date.now()}`;
    setCapturedCovers((prev) => [{ id: upId, url: previewUrl, label: file.name }, ...prev]);
    setSelectedCoverId(upId);
    setSavingCover(true);
    try {
      await uploadBeatProjectCover(project.id, file);
      await loadDetail(true);
      setNotice("Portada actualizada.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la portada");
    } finally {
      setSavingCover(false);
    }
  }

  async function handleCoverModalDone() {
    if (!project) {
      setCoverModalOpen(false);
      return;
    }
    // Captura/subida ya aplicadas al subirlas (el backend limpia el
    // preset del gato al subir: cover_finish = NULL).
    if (selectedCoverId.startsWith("cap:") || selectedCoverId.startsWith("up:")) {
      setCoverModalOpen(false);
      return;
    }
    // Portada subida actual sin preset activo: nada que guardar.
    if (selectedCoverId === "current" && !activeMascotVariant) {
      setCoverModalOpen(false);
      return;
    }

    setSavingCover(true);
    try {
      if (selectedCoverId === "current") {
        // Volver a la portada subida: quitar el preset ("" = NULL en backend).
        await updateBeatProject(project.id, { cover_finish: "" });
        await loadDetail(true);
      } else if (selectedCoverId.startsWith("mascot:")) {
        // Preset GIF del gato, sin subir nada a B2.
        await updateBeatProject(project.id, { cover_finish: selectedCoverId });
        await loadDetail(true);
        setNotice("Portada del gatito aplicada.");
      } else if (selectedCoverId.startsWith("user:")) {
        const covId = selectedCoverId.slice("user:".length);
        // cover_id no limpia el preset: hay que mandar cover_finish: "".
        await updateBeatProject(project.id, { cover_id: covId, cover_finish: "" });
        await loadDetail(true);
      } else if (selectedCoverId.startsWith("featured:")) {
        const target = FEATURED_COVERS.find((c) => c.id === selectedCoverId);
        if (target) {
          const resp = await fetch(target.url);
          const blob = await resp.blob();
          const file = new File([blob], `${selectedCoverId.replace(":", "-")}.png`, {
            type: blob.type || "image/png",
          });
          await uploadBeatProjectCover(project.id, file);
          await loadDetail(true);
        }
      }
      setCoverModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo aplicar la portada");
    } finally {
      setSavingCover(false);
    }
  }

  function handleExportCover(url: string) {
    const a = document.createElement("a");
    a.href = url;
    const ext = /\.gif($|\?)/.test(url) ? "gif" : "png";
    a.download = `${(project?.title || "untitled").replace(/\s+/g, "_")}_cover.${ext}`;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleDroppedAudioFiles(files: FileList | null) {
    if (!projectId || !files || files.length === 0) return;
    const audioFiles = Array.from(files).filter(
      (f) => f.type.startsWith("audio/") || /\.(wav|mp3|flac|aiff|aif|m4a|ogg|aac)$/i.test(f.name)
    );
    if (audioFiles.length === 0) {
      setError("Arrastra archivos de audio válidos (.wav, .mp3, .flac, .aiff, .m4a).");
      return;
    }

    setUploadingTrack(true);
    setError(null);
    setNotice(`Subiendo ${audioFiles.length} ${audioFiles.length === 1 ? "pista" : "pistas"}…`);
    try {
      for (const file of audioFiles) {
        const cleanTitle = file.name.replace(/\.[^.]+$/, "");
        await uploadBeatTrack(projectId, file, cleanTitle, "");
      }
      setNotice(
        `${audioFiles.length} ${
          audioFiles.length === 1 ? "pista subida" : "pistas subidas"
        }. Optimizando audio y forma de onda…`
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
      await uploadBeatTrack(projectId, trackFile, trackTitle.trim(), trackNotes.trim(), parseBeatMetaDraft(trackMeta));
      setTrackFile(null);
      setTrackTitle("");
      setTrackNotes("");
      setTrackMeta(emptyBeatMetaDraft);
      setUploadModalOpen(false);
      setNotice("Archivo recibido. Optimizando audio y picos de onda en segundo plano…");
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo subir la pista");
    } finally {
      setUploadingTrack(false);
    }
  }

  async function handleSaveTrackMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!editMetaTrack) return;
    setSavingMeta(true);
    setError(null);
    try {
      await updateBeatTrack(editMetaTrack.id, {
        title: editMetaTitle.trim() || editMetaTrack.title,
        ...parseBeatMetaDraft(editMeta),
      });
      setEditMetaTrack(null);
      setNotice("Tags, BPM, key y colaboradores actualizados.");
      await loadDetail(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los datos del beat");
    } finally {
      setSavingMeta(false);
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

  function handleDeleteTrack(track: BeatTrack) {
    setPendingDelete({ kind: "track", track });
  }

  function handleDeleteProject() {
    if (!project) return;
    setPendingDelete({ kind: "project" });
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      if (pendingDelete.kind === "track") {
        const { track } = pendingDelete;
        await deleteBeatTrack(track.id);
        if (expandedTrack?.id === track.id) setExpandedTrack(null);
        if (detailsTrack?.id === track.id) setDetailsTrack(null);
        setPendingDelete(null);
        await loadDetail(true);
      } else {
        if (!project) return;
        await deleteBeatProject(project.id);
        setPendingDelete(null);
        navigate("/beats");
      }
    } catch (err) {
      setPendingDelete(null);
      setError(err instanceof Error ? err.message : "No se pudo eliminar");
    } finally {
      setDeleting(false);
    }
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

  // Copiar el enlace del proyecto: antes de copiar se activa el enlace
  // (público y sin contraseña) para que quien lo reciba pueda ver los
  // beats tal cual, sin cuenta de MonchiHub ni contraseña.
  async function handleCopyShareUrl(targetTrack: BeatTrack | null = null) {
    if (!project || copyingShare) return;
    const suffix = targetTrack ? `?t=${targetTrack.id}` : "";
    const url = `${window.location.origin}/s/${project.share_slug}${suffix}`;
    setCopyingShare(true);
    setError(null);

    let activationError: unknown = null;
    const activation: Promise<void> =
      project.is_public && !project.has_password
        ? Promise.resolve()
        : updateBeatProject(project.id, {
            is_public: true,
            clear_share_password: true,
          }).then(
            () => {
              setIsPublic(true);
              setClearPassword(false);
              setProject((prev) =>
                prev ? { ...prev, is_public: true, has_password: false } : prev
              );
            },
            (err) => {
              activationError = err;
              throw err;
            }
          );

    try {
      // En iOS el portapapeles exige gesto del usuario: se arranca la copia
      // en el mismo toque con una promesa que se resuelve al activar el
      // enlace, en vez de copiar después del await.
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": activation.then(
              () => new Blob([url], { type: "text/plain" })
            ),
          }),
        ]);
      } else {
        await activation;
        await navigator.clipboard.writeText(url);
      }
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 1800);
    } catch {
      if (activationError) {
        setError("No se pudo activar el enlace para compartir.");
      } else {
        // Copiar falló (p. ej. iOS sin permiso): enlace a mano.
        setManualShareUrl(url);
      }
    } finally {
      setCopyingShare(false);
    }
  }

  // Abre Compartir sincronizando los interruptores con el estado actual
  // del enlace. Con beat: mini menú (descarga sí/no + copiar). Sin beat
  // (proyecto): modal completo de ajustes, como antes.
  function openShareModal(target: BeatTrack | null) {
    if (!project) return;
    setIsPublic(project.is_public);
    setAllowDownloads(project.allow_downloads);
    setAllowGuestComments(project.allow_guest_comments);
    setSharePassword("");
    setClearPassword(false);
    setManualShareUrl(null);
    setShareTargetTrack(target);
    setShareToggleTouched(false);
    setShareModalOpen(true);
  }

  // Copiar desde el mini menú Compartir del beat: activa el enlace,
  // aplica el interruptor de descarga tal como lo dejó el usuario y
  // copia el enlace directo a ese beat.
  async function copyBeatShareLink(target: BeatTrack, downloadsAllowed: boolean) {
    if (!project || copyingShare) return;
    const url = `${window.location.origin}/s/${project.share_slug}?t=${target.id}`;
    setManualShareUrl(null);
    setError(null);
    setCopyingShare(true);

    let activationError: unknown = null;
    const activation: Promise<void> =
      project.is_public &&
      !project.has_password &&
      project.allow_downloads === downloadsAllowed
        ? Promise.resolve()
        : updateBeatProject(project.id, {
            is_public: true,
            clear_share_password: true,
            allow_downloads: downloadsAllowed,
          }).then(
            () => {
              setIsPublic(true);
              setAllowDownloads(downloadsAllowed);
              setProject((prev) =>
                prev
                  ? {
                      ...prev,
                      is_public: true,
                      has_password: false,
                      allow_downloads: downloadsAllowed,
                    }
                  : prev
              );
            },
            (err) => {
              activationError = err;
              throw err;
            }
          );

    try {
      // En iOS el portapapeles exige gesto del usuario: se arranca la copia
      // en el mismo toque con una promesa que se resuelve al activar el
      // enlace, en vez de copiar después del await.
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": activation.then(
              () => new Blob([url], { type: "text/plain" })
            ),
          }),
        ]);
      } else {
        await activation;
        await navigator.clipboard.writeText(url);
      }
      setShareModalOpen(false);
      setNotice("Enlace copiado");
      setTimeout(() => {
        setNotice((prev) => (prev === "Enlace copiado" ? null : prev));
      }, 2500);
    } catch {
      if (activationError) {
        setError("No se pudo activar el enlace para compartir.");
      } else {
        // Copiar falló (p. ej. iOS sin permiso): enlace a mano.
        setShareModalOpen(false);
        setManualShareUrl(url);
      }
    } finally {
      setCopyingShare(false);
    }
  }

  function handlePlayTrack(track: BeatTrack) {
    if (!project) return;
    const ver = track.active_version;
    if (ver?.status === "processing" || (!ver?.stream_url && !ver?.drive_file_id)) return;

    const sample = beatTrackToSampleItem(track, project.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const nextQueue = project.tracks
        .filter(
          (t) =>
            (t.active_version?.stream_url || t.active_version?.drive_file_id) &&
            t.active_version?.status !== "processing"
        )
        .map((t) => beatTrackToSampleItem(t, project.title));
      void playSample(sample, nextQueue, {
        projectId: project.id,
        projectTitle: project.title,
        coverUrl: activeCoverUrl,
        coverFinish: project.cover_finish,
        versionNumber: ver?.version_number,
      });
    }
  }

  async function handleTrackDetailsAction(action: string) {
    if (!project || !detailsTrack) return;
    const target = detailsTrack;
    const ver = target.active_version;

    if (action === "share") {
      setDetailsTrack(null);
      openShareModal(target);
      return;
    }
    if (action === "Notes" || action === "Comments") {
      setDetailsTrack(null);
      setExpandedTrack(target);
      return;
    }
    if (action === "Replace audio") {
      setDetailsTrack(null);
      setVersionTarget(target);
      return;
    }
    if (action === "Split stems") {
      setDetailsTrack(null);
      navigate("/rekordbox");
      return;
    }
    if (action === "Add to queue") {
      const sample = beatTrackToSampleItem(target, project.title);
      if (!queue.some((q) => q.id === sample.id)) {
        setQueue([...queue, sample]);
      }
      setNotice(`"${target.title}" añadida a la cola de reproducción.`);
      setDetailsTrack(null);
      return;
    }
    if (action === "Export" && ver) {
      const url = ver.stream_url
        ? getBeatVersionDownloadUrl(ver.id, "mp3")
        : getBeatVersionDownloadUrl(ver.id, "original");
      window.open(url, "_blank", "noopener,noreferrer");
      setDetailsTrack(null);
      return;
    }
    if (action === "Export Original" && ver?.drive_file_id) {
      const url = getBeatVersionDownloadUrl(ver.id, "original");
      window.open(url, "_blank", "noopener,noreferrer");
      setDetailsTrack(null);
      return;
    }
    if (action === "Move") {
      // Editar beat existente: título, tags, BPM, key e Instagram colab.
      setDetailsTrack(null);
      setEditMetaTrack(target);
      setEditMetaTitle(target.title);
      const draft = draftFromTrack(target);
      if (!draft.bpm) {
        const detected = bpmFromName(target.title);
        if (detected) draft.bpm = String(detected);
      }
      setEditMeta(draft);
      return;
    }
    if (action === "Duplicate" && ver) {
      setDetailsTrack(null);
      navigate("/visuals", {
        state: {
          beatPreset: {
            trackId: target.id,
            projectId: project.id,
            title: target.title,
            audioUrl: ver.stream_url || getBeatVersionDownloadUrl(ver.id),
            filename: ver.original_filename || `${target.title}.mp3`,
            coverUrl: activeCoverUrl,
            collaboratorsInstagram: target.collaborators_instagram ?? [],
            styleTags: target.style_tags ?? [],
            bpm: target.bpm ?? null,
            musicalKey: target.musical_key ?? null,
          },
        },
      });
      return;
    }
    if (action === "delete") {
      setDetailsTrack(null);
      handleDeleteTrack(target);
    }
  }

  if (loading) {
    return (
      <div
        className="beats-theme min-h-dvh px-4 py-10"
        data-theme="dark"
        data-beats-theme="dark"
      >
        <div className="mx-auto max-w-4xl space-y-4">
          <div
            className="h-8 w-40 animate-pulse rounded-full"
            style={{ backgroundColor: "var(--untitled-bg-surface)" }}
          />
          <div
            className="h-52 w-full animate-pulse rounded-[16px]"
            style={{ backgroundColor: "var(--untitled-bg-surface)" }}
          />
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div
        className="beats-theme min-h-dvh px-4 py-10"
        data-theme="dark"
        data-beats-theme="dark"
      >
        <div className="mx-auto max-w-2xl rounded-[14px] border border-red-500/30 bg-red-500/10 p-4 text-sm text-[var(--untitled-red)]">
          {error || "Proyecto no encontrado"}
        </div>
      </div>
    );
  }

  const sharePath = shareTargetTrack
    ? `/s/${project.share_slug}?t=${shareTargetTrack.id}`
    : `/s/${project.share_slug}`;
  const shareUrl = `${window.location.origin}${sharePath}`;

  return (
    <div
      className="beats-theme relative min-h-dvh pb-40"
      data-theme="dark"
      data-beats-theme="dark"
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
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div
            className="mx-4 flex max-w-md flex-col items-center gap-3 rounded-[20px] border-2 border-dashed border-[var(--untitled-yellow)] px-10 py-10 text-center shadow-2xl"
            style={{ backgroundColor: "var(--untitled-bg-primary)" }}
          >
            <Upload className="h-9 w-9 text-[var(--untitled-yellow)]" />
            <p className="text-lg font-medium text-[var(--untitled-label-primary)]">
              Drop audio files here
            </p>
            <p className="text-xs text-[var(--untitled-label-secondary)]">
              Se subirán directamente a “{project.title}” (.wav, .mp3, .flac, .aiff)
            </p>
          </div>
        </div>
      )}

      {/* Barra superior: en móvil no hay barra (sin sticky, fondo, línea ni
          blur que difumine el contenido al hacer scroll); solo el botón de
          volver, bajado bajo el safe-area. En escritorio, como siempre. */}
      <header className="beats-project-topbar">
        <div className="beats-project-topbar-inner mx-auto flex min-h-12 max-w-4xl items-center justify-between gap-3 px-4">
          <Link
            to="/beats"
            className="inline-flex min-h-[44px] items-center gap-1.5 pr-2 text-[13.5px] font-medium text-[var(--untitled-label-secondary)] hover:text-[var(--untitled-label-primary)] md:min-h-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Library
          </Link>

          <div className="hidden items-center gap-2 md:flex">
            <button
              type="button"
              onClick={() => void openCoverModal()}
              className="beats-pill-outline"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cover / Shaders</span>
            </button>
            <button
              type="button"
              onClick={() => {
                openShareModal(null);
              }}
              className="beats-pill-outline"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </button>
            <button
              type="button"
              onClick={handleDeleteProject}
              aria-label="Eliminar proyecto"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--untitled-label-secondary)] hover:bg-[var(--untitled-bg-surface)] hover:text-[var(--untitled-red)] md:h-8 md:w-8"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-12 pt-4 sm:px-6 md:pt-12">
        {/* Cabecera estilo [untitled] con ProjectCoverDisc y CD animado */}
        <div className="flex flex-col items-center gap-8 pb-10 text-center sm:flex-row sm:items-end sm:gap-14 sm:text-left">
          <div className="shrink-0 pr-6 sm:pr-8" title="Haz clic para cambiar portada o abrir WebGL Shaders">
            <ProjectCoverDisc
              coverUrl={activeCoverUrl}
              discUrl={DEFAULT_DISC_URL}
              isPlaying={isThisProjectPlaying}
              size={220}
              onClick={() => void openCoverModal()}
            />
          </div>

          <div className="w-full min-w-0 flex-1">
            {editingTitle ? (
              <form
                onSubmit={(e) => void handleSaveProjectTitle(e)}
                className="flex flex-wrap items-center justify-center gap-2 sm:justify-start"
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
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="min-w-0 max-w-md flex-1 rounded-[12px] border px-3.5 py-2 text-xl font-medium focus:outline-none"
                  placeholder="Project title"
                />
                <button type="submit" disabled={savingTitle} className="beats-pill-blue">
                  <Check className="h-3.5 w-3.5" />
                  {savingTitle ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTitle(false)}
                  className="beats-pill-outline"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
                <h1 className="truncate text-[32px] font-medium leading-tight tracking-[-0.02em] text-[var(--untitled-label-primary)] sm:text-[40px]">
                  {project.title}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftTitle(project.title);
                    setEditingTitle(true);
                  }}
                  title="Editar nombre del proyecto"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--untitled-label-secondary)] transition-colors hover:bg-[var(--untitled-bg-surface)] hover:text-[var(--untitled-label-primary)] md:h-8 md:w-8"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                {project.has_password && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--untitled-label-secondary)]"
                    style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                  >
                    <Lock className="h-3 w-3" /> Private
                  </span>
                )}
              </div>
            )}

            <p
              className="mt-1.5 text-[13px] text-[var(--untitled-label-secondary)]"
              style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
            >
              {project.tracks.length} {project.tracks.length === 1 ? "track" : "tracks"} ·{" "}
              {project.is_public ? "Link active" : "Private"}
            </p>

            {project.description && (
              <p className="mt-3 max-w-xl text-[14.5px] text-[var(--untitled-label-secondary)]">
                {project.description}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 sm:justify-start">
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="beats-btn-blue"
              >
                <Upload className="h-4 w-4" />
                Add tracks
              </button>

              {/* En móvil Share ya no vive en la barra superior: aquí,
                  junto a Add tracks. Portada: tocando el disco. Borrar:
                  papelera en la biblioteca. */}
              <button
                type="button"
                onClick={() => {
                  openShareModal(null);
                }}
                className="beats-btn-ghost md:hidden"
              >
                <Share2 className="h-4 w-4" />
                Share
              </button>

              {project.is_public && (
                <button type="button" onClick={() => void handleCopyShareUrl(null)} className="beats-btn-ghost">
                  {copiedSlug ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  {copiedSlug ? "Copied link" : "Copy link"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Avisos */}
        {notice && (
          <div
            className="mb-4 rounded-[12px] border px-4 py-3 text-xs font-medium"
            style={{
              backgroundColor: "var(--untitled-bg-surface)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            {notice}
          </div>
        )}
        {manualShareUrl && (
          <div
            className="mb-4 rounded-[12px] border px-4 py-3"
            style={{
              backgroundColor: "var(--untitled-bg-surface)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <p className="text-xs font-medium">
              No se pudo copiar solo. Copia el enlace a mano:
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                readOnly
                value={manualShareUrl}
                onFocus={(e) => e.target.select()}
                ref={(el) => el?.select()}
                className="min-h-[44px] min-w-0 flex-1 rounded-[10px] border px-3 text-xs"
                style={{
                  backgroundColor: "var(--untitled-bg-primary)",
                  borderColor: "var(--untitled-border-subtle)",
                  color: "var(--untitled-label-primary)",
                }}
              />
              <button
                type="button"
                onClick={() => setManualShareUrl(null)}
                className="beats-pill-outline shrink-0"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-[12px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-[var(--untitled-red)]">
            {error}
          </div>
        )}

        {/* Lista de pistas estilo [untitled] */}
        {project.tracks.length === 0 ? (
          <div
            className="rounded-[20px] border px-6 py-16 text-center"
            style={{
              backgroundColor: "var(--untitled-bg-surface)",
              borderColor: "var(--untitled-border-subtle)",
            }}
          >
            <p className="text-[19px] font-medium text-[var(--untitled-label-primary)]">
              No tracks yet
            </p>
            <p className="mt-2 text-[14px] text-[var(--untitled-label-secondary)]">
              Drag and drop .wav, .mp3, or .flac files anywhere on this page.
            </p>
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="beats-btn-blue mt-6"
            >
              <Plus className="h-4 w-4" />
              Add first track
            </button>
          </div>
        ) : (
          <div
            className="overflow-hidden rounded-[16px] border"
            style={{
              backgroundColor: "var(--untitled-bg-surface)",
              borderColor: "var(--untitled-border-subtle)",
            }}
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
                  style={{
                    borderBottom:
                      index === project.tracks.length - 1
                        ? "none"
                        : "1px solid var(--untitled-border-subtle)",
                  }}
                  className={`group flex items-center justify-between gap-3 px-4 py-3.5 transition-colors sm:px-5 ${
                    isProcessing || isError
                      ? "cursor-default opacity-75"
                      : "cursor-pointer hover:bg-[var(--untitled-bg-surface-hover)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center">
                      {isProcessing || rowBuffering ? (
                        <Loader2 className="h-4 w-4 animate-spin text-[var(--untitled-yellow)]" />
                      ) : isError ? (
                        <AlertCircle className="h-4 w-4 text-[var(--untitled-red)]" />
                      ) : rowPlaying ? (
                        <Pause className="h-4 w-4 fill-current text-[var(--untitled-yellow)]" />
                      ) : (
                        <>
                          <span
                            className={`text-xs tabular-nums group-hover:hidden ${
                              isCurrent
                                ? "font-semibold text-[var(--untitled-yellow)]"
                                : "text-[var(--untitled-label-secondary)]"
                            }`}
                            style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
                          >
                            {index + 1}
                          </span>
                          <Play className="hidden h-4 w-4 translate-x-[1px] fill-current text-[var(--untitled-label-primary)] group-hover:block" />
                        </>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p
                          className={`truncate text-[15px] font-medium ${
                            isCurrent
                              ? "text-[var(--untitled-yellow)]"
                              : "text-[var(--untitled-label-primary)]"
                          }`}
                        >
                          {track.title}
                        </p>
                        {ver && ver.version_number > 1 && (
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[var(--untitled-label-secondary)]"
                            style={{
                              backgroundColor: "var(--untitled-bg-primary)",
                              fontFamily: "var(--font-sans)",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            v{ver.version_number}
                          </span>
                        )}
                        {isProcessing && (
                          <span className="text-[11px] text-[var(--untitled-yellow)]">
                            Processing…
                          </span>
                        )}
                      </div>
                      <p
                        className="mt-0.5 truncate text-[12px] text-[var(--untitled-label-secondary)] tabular-nums"
                        style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
                      >
                        {isError
                          ? ver?.error_message || "Audio processing error"
                          : ver?.error_message
                            ? ver.error_message
                            : isProcessing
                            ? "Generating waveform…"
                            : `${formatDuration(ver?.duration_ms ?? 0)}${
                                track.bpm ? ` · ${track.bpm} BPM` : ""
                              }${track.musical_key ? ` · ${track.musical_key}` : ""}`}
                      </p>
                      {(track.style_tags?.length || track.collaborators_instagram?.length) ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <BeatTagChips track={track} />
                          <CollaboratorsBox handles={track.collaborators_instagram} compact />
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Acciones derechas: comentarios, descarga rápida y menú ••• [untitled] */}
                  <div
                    className="flex shrink-0 items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!isProcessing && !isError && (
                      <button
                        type="button"
                        onClick={() => setExpandedTrack(track)}
                        title="Comentarios y notas en la onda"
                        className="inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-[10px] px-2.5 text-xs text-[var(--untitled-label-secondary)] hover:bg-[var(--untitled-bg-primary)] hover:text-[var(--untitled-label-primary)] md:h-8 md:min-w-0"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        {track.comment_count > 0 && <span>{track.comment_count}</span>}
                      </button>
                    )}

                    {ver &&
                      (!ver.status || ver.status === "ready") &&
                      (ver.stream_url || ver.drive_file_id) && (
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
                      onClick={(e) => {
                        setDetailsOrigin({ x: e.clientX, y: e.clientY });
                        setDetailsTrack(track);
                      }}
                      title="Track details (•••)"
                      aria-label="Detalles de pista"
                      className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[var(--untitled-label-secondary)] hover:bg-[var(--untitled-bg-primary)] hover:text-[var(--untitled-label-primary)] md:h-8 md:w-8"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* [untitled] CoverModal + WebGLVisualStudio (6 shaders GLSL + 48 featured covers) */}
      <CoverModal
        open={coverModalOpen}
        covers={modalCovers}
        selectedId={selectedCoverId}
        saving={savingCover}
        onSelect={setSelectedCoverId}
        onCaptureNew={(blob, dataUrl, shader) => {
          void handleCaptureNewCover(blob, dataUrl, shader);
        }}
        onUploadFile={(file) => {
          void handleUploadCoverFile(file);
        }}
        onExport={handleExportCover}
        onDone={() => {
          void handleCoverModalDone();
        }}
        onClose={() => setCoverModalOpen(false)}
      />

      {/* [untitled] TrackDetailsModal (tarjetas agrupadas) */}
      <TrackDetailsModal
        open={Boolean(detailsTrack)}
        originPoint={detailsOrigin}
        title={detailsTrack?.title || ""}
        durationLabel={formatDuration(detailsTrack?.active_version?.duration_ms ?? 0)}
        bpmLabel={detailsTrack?.bpm ? `${detailsTrack.bpm} BPM` : undefined}
        musicalKey={detailsTrack?.musical_key || undefined}
        filename={
          detailsTrack?.active_version?.original_filename ||
          `${detailsTrack?.title || "track"}.mp3`
        }
        coverUrl={activeCoverUrl}
        accessLabel={project.is_public ? (project.has_password ? "Password" : "Link active") : "Private"}
        hasOriginalExport={Boolean(detailsTrack?.active_version?.drive_file_id)}
        commentCount={detailsTrack?.comment_count}
        versionNumber={detailsTrack?.active_version?.version_number}
        onClose={() => setDetailsTrack(null)}
        onAction={(act) => {
          void handleTrackDetailsAction(act);
        }}
      />

      {/* Reproductor expandido (comentarios con marca de tiempo + selector de versiones) */}
      <BeatExpandablePlayer
        open={Boolean(expandedTrack)}
        onClose={() => setExpandedTrack(null)}
        track={expandedTrack}
        projectTitle={project.title}
        projectMeta={{
          projectId: project.id,
          projectTitle: project.title,
          coverUrl: activeCoverUrl,
          coverFinish: project.cover_finish,
        }}
        allTracks={project.tracks}
        onSelectTrack={(t) => setExpandedTrack(t)}
        onShareBeat={(t) => {
          setExpandedTrack(null);
          openShareModal(t);
        }}
        onSwitchVersion={handleSwitchVersion}
        onCommentCountChange={(tid, cnt) => {
          setProject((prev) =>
            prev
              ? {
                  ...prev,
                  tracks: prev.tracks.map((t) => (t.id === tid ? { t, ...t, comment_count: cnt } : t)),
                }
              : null
          );
        }}
      />

      {/* Modal Subir Nueva Pista */}
      {uploadModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setUploadModalOpen(false);
          }}
        >
          <div
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[20px] border p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] shadow-2xl sm:rounded-[20px] sm:pb-6"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[19px] font-medium">Add track</h2>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-7 md:w-7"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmitNewTrack(e)} className="mt-4 space-y-4">
              <label
                className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed px-4 py-6 text-center transition-colors"
                style={{
                  backgroundColor: "var(--untitled-bg-surface)",
                  borderColor: "var(--untitled-border-subtle)",
                }}
              >
                <FileAudio className="h-7 w-7 text-[var(--untitled-yellow)]" />
                <span className="text-sm font-medium">
                  {trackFile ? trackFile.name : "Select .wav, .mp3, .flac, .m4a"}
                </span>
                <span className="text-xs text-[var(--untitled-label-secondary)]">
                  Background streaming & waveform optimization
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
                    if (f) {
                      const detected = bpmFromName(f.name);
                      if (detected) {
                        setTrackMeta((prev) =>
                          prev.bpm ? prev : { ...prev, bpm: String(detected) }
                        );
                      }
                    }
                  }}
                />
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Track title
                </label>
                <input
                  type="text"
                  required
                  value={trackTitle}
                  onChange={(e) => {
                    setTrackTitle(e.target.value);
                    const detected = bpmFromName(e.target.value);
                    if (detected) {
                      setTrackMeta((prev) =>
                        prev.bpm ? prev : { ...prev, bpm: String(detected) }
                      );
                    }
                  }}
                  placeholder="sample-track"
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-sm focus:outline-none"
                />
              </div>

              <BeatMetaFields draft={trackMeta} onChange={setTrackMeta} suggestions={metaSuggestions} />

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Version notes (optional)
                </label>
                <input
                  type="text"
                  value={trackNotes}
                  onChange={(e) => setTrackNotes(e.target.value)}
                  placeholder="First bounce / mix v1"
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-sm focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="beats-pill-outline"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!trackFile || uploadingTrack}
                  aria-busy={uploadingTrack}
                  className={`beats-pill-blue mh-btn-progress disabled:opacity-50 ${
                    uploadingTrack ? "is-busy !opacity-100" : ""
                  }`}
                >
                  {uploadingTrack && (
                    <span className="mh-btn-progress-fill" aria-hidden="true" />
                  )}
                  <span className="mh-btn-progress-label">
                    {uploadingTrack ? "Uploading…" : "Upload"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}


      {/* Modal editar beat existente: tags/BPM/key/Instagram colab */}
      {editMetaTrack && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditMetaTrack(null);
          }}
        >
          <div
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[20px] border p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] shadow-2xl sm:rounded-[20px] sm:pb-6"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[19px] font-medium">Editar beat</h2>
              <button
                type="button"
                onClick={() => setEditMetaTrack(null)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-7 md:w-7"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveTrackMeta(e)} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Título
                </label>
                <input
                  type="text"
                  required
                  value={editMetaTitle}
                  onChange={(e) => {
                    setEditMetaTitle(e.target.value);
                    const detected = bpmFromName(e.target.value);
                    if (detected) {
                      setEditMeta((prev) =>
                        prev.bpm ? prev : { ...prev, bpm: String(detected) }
                      );
                    }
                  }}
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-base focus:outline-none sm:text-sm"
                />
              </div>
              <BeatMetaFields draft={editMeta} onChange={setEditMeta} suggestions={metaSuggestions} />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setEditMetaTrack(null)} className="beats-pill-outline">
                  Cancelar
                </button>
                <button type="submit" disabled={savingMeta} className="beats-pill-blue disabled:opacity-50">
                  {savingMeta ? "Guardando…" : "Guardar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Replace Audio / Nueva Versión */}
      {versionTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setVersionTarget(null);
          }}
        >
          <div
            className="max-h-[calc(100dvh_-_2rem_-_env(safe-area-inset-top,0px)_-_env(safe-area-inset-bottom,0px))] w-full max-w-md overflow-y-auto overscroll-contain rounded-[20px] border p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[var(--untitled-yellow)]" />
                <h2 className="text-[18px] font-medium">Replace audio · {versionTarget.title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setVersionTarget(null)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-7 md:w-7"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <input
                type="text"
                value={versionNotes}
                onChange={(e) => setVersionNotes(e.target.value)}
                placeholder="Version notes (e.g. Final Master -9 LUFS)"
                style={{
                  backgroundColor: "var(--untitled-bg-surface)",
                  borderColor: "var(--untitled-border-subtle)",
                  color: "var(--untitled-label-primary)",
                }}
                className="w-full rounded-[12px] border px-3.5 py-2.5 text-sm focus:outline-none"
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
                {uploadingVersion ? "Uploading version…" : "Select new audio file"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Compartir */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShareModalOpen(false);
          }}
        >
          <div
            className="max-h-[calc(100dvh_-_2rem_-_env(safe-area-inset-top,0px)_-_env(safe-area-inset-bottom,0px))] w-full max-w-md overflow-y-auto overscroll-contain rounded-[20px] border p-6 shadow-2xl"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-[19px] font-medium">
                  {shareTargetTrack ? "Compartir" : "Compartir proyecto"}
                </h2>
                {shareTargetTrack ? (
                  <p className="mt-0.5 truncate text-xs text-[var(--untitled-label-secondary)]">
                    Solo se compartirá “{shareTargetTrack.title}”
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-[var(--untitled-label-secondary)]">
                    Quien tenga el enlace puede verlo sin cuenta.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-7 md:w-7"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {shareTargetTrack ? (
              <div className="mt-4 space-y-4">
                <div
                  className="flex items-center justify-between gap-3 rounded-[12px] px-3.5 py-3"
                  style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                >
                  <span className="text-sm font-medium">Permitir descarga</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allowDownloads}
                    aria-label="Permitir descarga"
                    onClick={() => {
                      setShareToggleTouched(true);
                      setAllowDownloads((v) => !v);
                    }}
                    className="relative h-8 w-[52px] shrink-0 rounded-full transition-colors"
                    style={{
                      backgroundColor: allowDownloads
                        ? "var(--untitled-yellow)"
                        : "var(--untitled-border-subtle)",
                    }}
                  >
                    <span
                      key={String(allowDownloads)}
                      data-on={allowDownloads}
                      data-anim={
                        shareToggleTouched ? (allowDownloads ? "on" : "off") : undefined
                      }
                      className="mh-toggle-knob absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow"
                    />
                  </button>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShareModalOpen(false)}
                    className="beats-pill-outline"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={copyingShare}
                    onClick={() =>
                      void copyBeatShareLink(shareTargetTrack, allowDownloads)
                    }
                    className="beats-pill-blue"
                  >
                    {copyingShare ? "Copiando…" : "Copiar enlace"}
                  </button>
                </div>
              </div>
            ) : (
            <form onSubmit={(e) => void handleSaveShareSettings(e)} className="mt-4 space-y-4">
              <div
                className="flex items-center justify-between gap-2 rounded-[12px] px-3.5 py-2.5 text-xs"
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
              >
                <span
                  className="truncate"
                  style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
                >
                  {shareUrl}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyShareUrl(shareTargetTrack)}
                    className="inline-flex min-h-[44px] items-center px-2 text-xs font-medium text-[var(--untitled-yellow)] md:min-h-0"
                  >
                    {copiedSlug ? "Copied" : "Copy"}
                  </button>
                  <a href={sharePath} target="_blank" rel="noopener noreferrer" aria-label="Abrir enlace compartido" className="flex h-11 w-11 items-center justify-center md:h-auto md:w-auto">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              <div
                className="divide-y rounded-[12px] px-3.5"
                style={{
                  backgroundColor: "var(--untitled-bg-surface)",
                  borderColor: "var(--untitled-border-subtle)",
                }}
              >
                <label className="flex items-center justify-between py-3 text-sm">
                  <span>Link active (Public)</span>
                  <input
                    type="checkbox"
                    checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                    className="accent-[var(--untitled-yellow)]"
                  />
                </label>
                <label className="flex items-center justify-between py-3 text-sm">
                  <span>Allow audio exports / downloads</span>
                  <input
                    type="checkbox"
                    checked={allowDownloads}
                    onChange={(e) => setAllowDownloads(e.target.checked)}
                    className="accent-[var(--untitled-yellow)]"
                  />
                </label>
                <label className="flex items-center justify-between py-3 text-sm">
                  <span>Allow guest comments</span>
                  <input
                    type="checkbox"
                    checked={allowGuestComments}
                    onChange={(e) => setAllowGuestComments(e.target.checked)}
                    className="accent-[var(--untitled-yellow)]"
                  />
                </label>
              </div>

              <div>
                <input
                  type="password"
                  value={sharePassword}
                  onChange={(e) => setSharePassword(e.target.value)}
                  placeholder={
                    project.has_password ? "New password (optional)" : "Password protection (optional)"
                  }
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-sm focus:outline-none"
                />
                {project.has_password && (
                  <label className="mt-2 flex items-center gap-2 text-xs text-[var(--untitled-label-secondary)]">
                    <input
                      type="checkbox"
                      checked={clearPassword}
                      onChange={(e) => setClearPassword(e.target.checked)}
                    />
                    Remove password
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShareModalOpen(false)}
                  className="beats-pill-outline"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingShare} className="beats-pill-blue">
                  {savingShare ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={pendingDelete?.kind === "track" ? "Eliminar pista" : "Eliminar proyecto"}
        message={
          pendingDelete?.kind === "track"
            ? `¿Eliminar "${pendingDelete.track.title}" y todas sus versiones?`
            : project
              ? `¿Eliminar el proyecto "${project.title}" completo, con todas sus pistas?`
              : ""
        }
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onClose={() => setPendingDelete(null)}
      />

      {/* [untitled] FloatingPlayer */}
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
