import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Check,
  Clock,
  FileText,
  Film,
  ListMusic,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Send,
  Share,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  useGlobalPlayer,
  type BeatPlaybackContextMeta,
} from "../../core/audio/PlayerContext";
import {
  addBeatComment,
  addSharedComment,
  deleteBeatComment,
  fetchBeatComments,
  fetchSharedComments,
  getBeatVersionDownloadUrl,
  getSharedVersionDownloadUrl,
} from "../../lib/api";
import type { BeatComment, BeatTrack, BeatVersion, SampleItem } from "../../lib/types";
import { DownloadBeatMenu } from "./DownloadBeatMenu";
import { isMascotCoverUrl } from "./mascotCovers";

export function beatTrackToSampleItem(track: BeatTrack, projectTitle: string): SampleItem {
  const ver = track.active_version;
  const isReady = !ver?.status || ver.status === "ready";
  return {
    id: `beat-${track.id}-${ver?.id || "none"}`,
    filename: track.title,
    pack_name: projectTitle,
    format: ver?.original_filename?.split(".").pop()?.toLowerCase() || "mp3",
    category: "loop",
    duration_ms: ver?.duration_ms ?? 0,
    bpm: track.bpm,
    musical_key: track.musical_key,
    size_bytes: ver?.size_bytes ?? 0,
    sha256_hash: track.id,
    drive_file_id: ver?.drive_file_id ?? null,
    b2_preview_url: isReady
      ? (ver?.stream_url ?? (ver?.drive_file_id ? getBeatVersionDownloadUrl(ver.id) : null))
      : null,
    tags: ver ? [`v${ver.version_number}`] : [],
    peaks: ver?.peaks ?? null,
    created_at: track.created_at,
  };
}

function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function downsamplePeaks(peaks: number[], targetCount = 84): number[] {
  let sampled: number[];
  if (peaks.length === 0) {
    sampled = Array.from({ length: targetCount }, (_, i) => 0.22 + ((i * 19) % 68) / 100);
  } else if (peaks.length <= targetCount) {
    sampled = peaks;
  } else {
    sampled = [];
    const step = peaks.length / targetCount;
    for (let i = 0; i < targetCount; i++) {
      const start = Math.floor(i * step);
      const end = Math.max(start + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = start; j < end && j < peaks.length; j++) {
        sum += peaks[j];
      }
      sampled.push(sum / (end - start));
    }
  }
  // Suavizado con media móvil [0.25, 0.5, 0.25]: la onda deja de verse
  // dentada entre barras vecinas sin perder los picos.
  return sampled.map((amp, i) => {
    const prev = sampled[Math.max(0, i - 1)];
    const next = sampled[Math.min(sampled.length - 1, i + 1)];
    return prev * 0.25 + amp * 0.5 + next * 0.25;
  });
}

/**
 * Slider propio gris/blanco (clase .monchi-range en index.css): pista fina
 * con relleno blanco hasta el valor y thumb circular que crece en hover.
 * Sigue siendo un <input type="range"> nativo: teclado y accesibilidad
 * intactos. Se reutiliza en volumen (PC y Edit) y velocidad/varispeed.
 */
function MonchiRange({
  value,
  min,
  max,
  step,
  ariaLabel,
  className = "",
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  ariaLabel: string;
  className?: string;
  onChange: (value: number) => void;
}) {
  const fillPct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className={`monchi-range ${className}`}
      style={{ "--range-fill": `${fillPct}%` } as React.CSSProperties}
    />
  );
}

const ORB_GRADIENTS = [
  "linear-gradient(135deg, #6366f1 0%, #a855f7 50%, #ec4899 100%)",
  "linear-gradient(135deg, #0ea5e9 0%, #6366f1 55%, #8b5cf6 100%)",
  "linear-gradient(135deg, #f59e0b 0%, #ef4444 55%, #ec4899 100%)",
  "linear-gradient(135deg, #10b981 0%, #06b6d4 55%, #3b82f6 100%)",
];

function orbGradientFor(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ORB_GRADIENTS[h % ORB_GRADIENTS.length];
}

type PlayerSheetTab = "player" | "queue" | "info" | "comments" | "edit";

export interface BeatExpandablePlayerProps {
  open: boolean;
  onClose: () => void;
  track: BeatTrack | null;
  projectTitle: string;
  projectMeta?: Omit<BeatPlaybackContextMeta, "versionNumber">;
  allTracks: BeatTrack[];
  shareMode?: {
    slug: string;
    shareToken: string | null;
    allowDownloads: boolean;
    allowGuestComments: boolean;
  };
  onSwitchVersion?: (trackId: string, versionId: string) => Promise<void>;
  onCommentCountChange?: (trackId: string, count: number) => void;
  onSelectTrack?: (track: BeatTrack) => void;
  onShareBeat?: (track: BeatTrack) => void;
}

export function BeatExpandablePlayer({
  open,
  onClose,
  track,
  projectTitle,
  projectMeta,
  allTracks,
  shareMode,
  onSwitchVersion,
  onCommentCountChange,
  onSelectTrack,
  onShareBeat,
}: BeatExpandablePlayerProps) {
  const {
    currentSample,
    isPlaying,
    isBuffering,
    audioError,
    currentTime,
    duration,
    volume,
    isMuted,
    isLooping,
    playbackRate,
    varispeed,
    playSample,
    togglePlayPause,
    seekTo,
    setVolume,
    toggleMute,
    setIsLooping,
    setPlaybackRate,
    setVarispeed,
  } = useGlobalPlayer();

  const [activeTab, setActiveTab] = useState<PlayerSheetTab>("player");
  const [comments, setComments] = useState<BeatComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentBody, setCommentBody] = useState("");
  const [guestName, setGuestName] = useState("");
  const [pinTimestamp, setPinTimestamp] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  // Arrastre en la onda: ratio 0..1 en preview mientras se arrastra
  // (null = sin arrastrar). El seek real se hace al soltar.
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const scrubPointerIdRef = useRef<number | null>(null);

  const activeVer: BeatVersion | null = track?.active_version ?? null;
  const targetSampleId = track ? `beat-${track.id}-${activeVer?.id || "none"}` : "";
  const isThisTrackLoaded = Boolean(track && currentSample?.id === targetSampleId);
  const isThisPlaying = isThisTrackLoaded && isPlaying;

  const trackDurationSec =
    (isThisTrackLoaded && duration > 0 ? duration : (activeVer?.duration_ms ?? 0) / 1000) || 1;
  const trackTimeSec = isThisTrackLoaded ? currentTime : 0;
  const progressPct = Math.max(0, Math.min(100, (trackTimeSec / trackDurationSec) * 100));
  const displayPct = scrubRatio !== null ? scrubRatio * 100 : progressPct;
  const displayTimeSec = scrubRatio !== null ? scrubRatio * trackDurationSec : trackTimeSec;

  const onCommentCountChangeRef = useRef(onCommentCountChange);
  onCommentCountChangeRef.current = onCommentCountChange;
  const trackCommentCountRef = useRef(track?.comment_count ?? 0);
  trackCommentCountRef.current = track?.comment_count ?? 0;

  const trackId = track?.id;
  const shareSlug = shareMode?.slug;
  const shareToken = shareMode?.shareToken ?? null;

  const loadComments = useCallback(async () => {
    if (!trackId || !open) return;
    setLoadingComments(true);
    try {
      const res = shareSlug
        ? await fetchSharedComments(shareSlug, trackId, shareToken)
        : await fetchBeatComments(trackId);
      setComments(res.items);
      if (res.items.length !== trackCommentCountRef.current) {
        onCommentCountChangeRef.current?.(trackId, res.items.length);
      }
    } catch {
      setComments([]);
    } finally {
      setLoadingComments(false);
    }
  }, [trackId, open, shareSlug, shareToken]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  useEffect(() => {
    if (!open) {
      setActiveTab("player");
    }
  }, [open]);

  const bars = useMemo(() => {
    const rawPeaks = Array.isArray(activeVer?.peaks)
      ? activeVer.peaks.map((n) => {
          const val = Number(n);
          return Number.isFinite(val) ? val : 0.3;
        })
      : [];
    return downsamplePeaks(rawPeaks, 84);
  }, [activeVer?.peaks]);

  if (!open || !track) return null;

  const readyVersions = (track.versions ?? []).filter((v) => !v.status || v.status === "ready");
  const canDownload = shareMode ? shareMode.allowDownloads : true;
  const mp3DownloadUrl =
    canDownload && activeVer && (!activeVer.status || activeVer.status === "ready") && activeVer.stream_url
      ? shareMode
        ? getSharedVersionDownloadUrl(shareMode.slug, activeVer.id, shareMode.shareToken, "mp3")
        : getBeatVersionDownloadUrl(activeVer.id, "mp3")
      : null;
  const originalDownloadUrl =
    canDownload && activeVer?.drive_file_id
      ? shareMode
        ? getSharedVersionDownloadUrl(shareMode.slug, activeVer.id, shareMode.shareToken, "original")
        : getBeatVersionDownloadUrl(activeVer.id, "original")
      : null;

  function buildMeta(): BeatPlaybackContextMeta {
    return {
      projectId: projectMeta?.projectId,
      projectTitle,
      coverUrl: projectMeta?.coverUrl ?? null,
                      collaboratorsInstagram: track?.collaborators_instagram ?? [],
                      styleTags: track?.style_tags ?? [],
      coverFinish: projectMeta?.coverFinish ?? null,
      versionNumber: activeVer?.version_number,
    };
  }

  function handlePlayOrToggle() {
    if (!track) return;
    if (isThisTrackLoaded) {
      togglePlayPause();
    } else {
      const queue = allTracks.map((t) => beatTrackToSampleItem(t, projectTitle));
      void playSample(beatTrackToSampleItem(track, projectTitle), queue, buildMeta());
    }
  }

  function handleNextTrack() {
    if (!track) return;
    const playable = allTracks.filter((t) => {
      const v = t.active_version;
      return (!v?.status || v.status === "ready") && Boolean(v?.stream_url || v?.drive_file_id);
    });
    if (playable.length === 0) return;
    const idx = playable.findIndex((t) => t.id === track.id);
    const nextTrack = playable[(idx + 1) % playable.length];
    if (!nextTrack) return;
    onSelectTrack?.(nextTrack);
    const queue = playable.map((t) => beatTrackToSampleItem(t, projectTitle));
    void playSample(beatTrackToSampleItem(nextTrack, projectTitle), queue, {
      projectId: projectMeta?.projectId,
      projectTitle,
      coverUrl: projectMeta?.coverUrl ?? null,
                      collaboratorsInstagram: nextTrack.collaborators_instagram ?? [],
                      styleTags: nextTrack.style_tags ?? [],
      coverFinish: projectMeta?.coverFinish ?? null,
      versionNumber: nextTrack.active_version?.version_number,
    });
  }

  function handlePrevTrack() {
    if (!track) return;
    if (isThisTrackLoaded && currentTime > 3) {
      seekTo(0);
      return;
    }
    const playable = allTracks.filter((t) => {
      const v = t.active_version;
      return (!v?.status || v.status === "ready") && Boolean(v?.stream_url || v?.drive_file_id);
    });
    if (playable.length === 0) return;
    const idx = playable.findIndex((t) => t.id === track.id);
    const prevTrack = playable[(idx - 1 + playable.length) % playable.length];
    if (!prevTrack) return;
    onSelectTrack?.(prevTrack);
    const queue = playable.map((t) => beatTrackToSampleItem(t, projectTitle));
    void playSample(beatTrackToSampleItem(prevTrack, projectTitle), queue, {
      projectId: projectMeta?.projectId,
      projectTitle,
      coverUrl: projectMeta?.coverUrl ?? null,
                      collaboratorsInstagram: prevTrack.collaborators_instagram ?? [],
                      styleTags: prevTrack.style_tags ?? [],
      coverFinish: projectMeta?.coverFinish ?? null,
      versionNumber: prevTrack.active_version?.version_number,
    });
  }

  function commitSeekRatio(ratio: number) {
    const targetSec = Math.max(0, Math.min(1, ratio)) * trackDurationSec;
    if (!isThisTrackLoaded) {
      const queue = allTracks.map((t) => beatTrackToSampleItem(t, projectTitle));
      void playSample(beatTrackToSampleItem(track!, projectTitle), queue, buildMeta()).then(() => {
        seekTo(targetSec);
      });
    } else {
      seekTo(targetSec);
    }
  }

  function ratioFromPointer(e: React.PointerEvent<HTMLDivElement>): number {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }

  // Arrastrar en la onda (PC y móvil, Pointer Events): preview inmediata
  // del playhead y el minutero; seekTo solo al soltar, para no saturar
  // el elemento de audio con seeks en cada movimiento.
  function handleWaveformPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    scrubPointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubRatio(ratioFromPointer(e));
  }

  function handleWaveformPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (scrubPointerIdRef.current !== e.pointerId) return;
    setScrubRatio(ratioFromPointer(e));
  }

  function handleWaveformPointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    if (scrubPointerIdRef.current !== e.pointerId) return;
    scrubPointerIdRef.current = null;
    const ratio = ratioFromPointer(e);
    setScrubRatio(null);
    if (e.type === "pointerup") commitSeekRatio(ratio);
  }

  function handleWaveformKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const stepSec = e.shiftKey ? 10 : 5;
    let targetSec: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") targetSec = displayTimeSec + stepSec;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") targetSec = displayTimeSec - stepSec;
    else if (e.key === "Home") targetSec = 0;
    else if (e.key === "End") targetSec = trackDurationSec;
    if (targetSec === null) return;
    e.preventDefault();
    commitSeekRatio(trackDurationSec > 0 ? targetSec / trackDurationSec : 0);
  }

  async function handleSubmitComment(e: React.FormEvent) {
    e.preventDefault();
    if (!track || !commentBody.trim()) return;
    setSubmitting(true);
    try {
      const ts = pinTimestamp && isThisTrackLoaded ? Math.round(trackTimeSec * 10) / 10 : null;
      if (shareMode) {
        await addSharedComment(
          shareMode.slug,
          track.id,
          {
            body: commentBody.trim(),
            timestamp_sec: ts,
            author_name: guestName.trim() || "Invitado",
            version_id: activeVer?.id ?? null,
          },
          shareMode.shareToken
        );
      } else {
        await addBeatComment(track.id, {
          body: commentBody.trim(),
          timestamp_sec: ts,
          version_id: activeVer?.id ?? null,
        });
      }
      setCommentBody("");
      await loadComments();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    await deleteBeatComment(commentId);
    await loadComments();
  }

  function handleShareBeat() {
    if (onShareBeat && track && !shareMode) {
      onShareBeat(track);
      return;
    }
    const url =
      shareMode && track
        ? `${window.location.origin}/s/${shareMode.slug}?t=${track.id}`
        : window.location.href;
    if (navigator.share) {
      void navigator.share({ title: track?.title || projectTitle, url }).catch(() => undefined);
    } else {
      void navigator.clipboard.writeText(url);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 1800);
    }
  }

  function toggleTab(tab: Exclude<PlayerSheetTab, "player">) {
    setActiveTab((prev) => (prev === tab ? "player" : tab));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-between gap-3 overflow-y-auto overscroll-contain bg-[#0B0B0D]/95 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] pt-[max(1rem,env(safe-area-inset-top,0px))] text-white backdrop-blur-2xl"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Barra superior discreta para cerrar */}
      <div className="flex w-full max-w-[400px] shrink-0 items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-widest text-white/40">
          Reproduciendo
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar reproductor"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white/75 transition-colors hover:bg-white/20 hover:text-white md:h-8 md:w-8"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tarjeta central estilo [untitled] */}
      <div className="my-auto flex w-full max-w-[400px] shrink-0 flex-col justify-between rounded-[28px] border border-white/[0.07] bg-[#1C1C1E]/95 px-6 py-7 shadow-2xl">
        {/* Cabecera centrada */}
        <div className="text-center">
          <h2 className="truncate font-sans text-[18px] font-semibold tracking-tight text-white">
            {track.title}
          </h2>
          <p className="mt-1 truncate text-[13px] text-white/55">
            {projectTitle}
            {activeVer ? ` · v${activeVer.version_number}` : ""}
          </p>
        </div>

        {activeTab === "player" && (
          <>
            {/* Portada circular / Orbe degradado */}
            <div className="my-7 flex justify-center">
              <div
                className="h-52 w-52 overflow-hidden rounded-full shadow-[0_18px_45px_rgba(0,0,0,0.65)] sm:h-56 sm:w-56"
                style={
                  projectMeta?.coverUrl
                    ? {
                        backgroundColor: isMascotCoverUrl(projectMeta.coverUrl)
                          ? "#000000"
                          : "#141416",
                      }
                    : { background: orbGradientFor(track.id) }
                }
              >
                {projectMeta?.coverUrl && (
                  <img
                    src={projectMeta.coverUrl}
                    alt={projectTitle}
                    className={`h-full w-full ${
                      isMascotCoverUrl(projectMeta.coverUrl)
                        ? "object-contain [image-rendering:pixelated]"
                        : "object-cover"
                    }`}
                  />
                )}
              </div>
            </div>

            {/* Onda arrastrable (seek con Pointer Events, PC y móvil) */}
            <div
              role="slider"
              tabIndex={0}
              aria-label="Posición de reproducción"
              aria-valuemin={0}
              aria-valuemax={Math.round(trackDurationSec)}
              aria-valuenow={Math.round(displayTimeSec)}
              aria-valuetext={`${formatTimeSec(displayTimeSec)} de ${formatTimeSec(trackDurationSec)}`}
              onPointerDown={handleWaveformPointerDown}
              onPointerMove={handleWaveformPointerMove}
              onPointerUp={handleWaveformPointerEnd}
              onPointerCancel={handleWaveformPointerEnd}
              onKeyDown={handleWaveformKeyDown}
              className={`relative flex h-14 w-full touch-none select-none items-center justify-between gap-[1.5px] rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                scrubRatio !== null ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              {bars.map((amp, idx) => {
                const barPct = ((idx + 0.5) / bars.length) * 100;
                const played = barPct <= displayPct;
                const heightPct = Math.max(
                  10,
                  Math.min(100, Math.round(Math.pow(Math.max(0, amp), 0.75) * 100))
                );
                return (
                  <span
                    key={idx}
                    style={{ height: `${heightPct}%` }}
                    className={`flex-1 rounded-full ${
                      scrubRatio !== null ? "" : "transition-colors duration-150"
                    } ${played ? "bg-white/95" : "bg-white/25"}`}
                  />
                );
              })}
              {/* Playhead blanco fino; crece un poco mientras se arrastra */}
              <div
                className={`pointer-events-none absolute inset-y-0 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.45)] ${
                  scrubRatio !== null ? "w-[3px]" : "w-[2px]"
                }`}
                style={{ left: `${displayPct}%` }}
              />
            </div>

            {/* Minutero centrado (preview en blanco mientras se arrastra) */}
            <div
              className={`mt-3 text-center font-sans text-xs tabular-nums ${
                scrubRatio !== null ? "text-white" : "text-white/70"
              }`}
            >
              {formatTimeSec(displayTimeSec)} / {formatTimeSec(trackDurationSec)}
            </div>

            {audioError && isThisTrackLoaded && (
              <p className="mt-2 text-center text-xs text-rose-400">{audioError}</p>
            )}

            {/* Controles de transporte */}
            <div className="mt-6 flex items-center justify-around px-2">
              <button
                type="button"
                onClick={handleShareBeat}
                aria-label="Compartir"
                title={copiedShare ? "Enlace copiado" : "Compartir"}
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/75 transition-colors hover:text-white md:h-10 md:w-10"
              >
                {copiedShare ? (
                  <Check className="h-5 w-5 text-emerald-400" />
                ) : (
                  <Share className="h-5 w-5" />
                )}
              </button>

              <button
                type="button"
                onClick={handlePrevTrack}
                aria-label="Anterior"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/85 transition-colors hover:text-white md:h-10 md:w-10"
              >
                <SkipBack className="h-6 w-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={handlePlayOrToggle}
                aria-label={isThisPlaying ? "Pausar" : "Reproducir"}
                className="flex h-12 w-12 items-center justify-center rounded-full text-white transition-transform active:scale-95"
              >
                {isThisTrackLoaded && isBuffering ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : isThisPlaying ? (
                  <Pause className="h-8 w-8 fill-current" />
                ) : (
                  <Play className="h-8 w-8 translate-x-0.5 fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={handleNextTrack}
                aria-label="Siguiente"
                className="flex h-11 w-11 items-center justify-center rounded-full text-white/85 transition-colors hover:text-white md:h-10 md:w-10"
              >
                <SkipForward className="h-6 w-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => setIsLooping(!isLooping)}
                aria-label="Repetir en bucle"
                title="Repetir"
                className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
                  isLooping ? "text-white" : "text-white/55 hover:text-white"
                } md:h-10 md:w-10`}
              >
                <Repeat className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 hidden items-center justify-center gap-2.5 md:flex">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted || volume === 0 ? "Activar sonido" : "Silenciar"}
                className="flex h-7 w-7 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <MonchiRange
                min={0}
                max={1}
                step={0.01}
                ariaLabel="Volumen"
                value={isMuted ? 0 : volume}
                onChange={setVolume}
                className="w-36"
              />
              <span className="w-8 text-right font-sans text-[11px] tabular-nums text-white/50">
                {Math.round((isMuted ? 0 : volume) * 100)}%
              </span>
            </div>
          </>
        )}

        {activeTab === "queue" && (
          <div className="mt-5 max-h-[340px] space-y-1.5 overflow-y-auto overscroll-contain pr-1">
            <div className="mb-2 flex items-center justify-between text-xs text-white/50">
              <span>Pistas del proyecto ({allTracks.length})</span>
              <button
                type="button"
                onClick={() => setActiveTab("player")}
                className="inline-flex min-h-[44px] items-center px-2 text-white/80 hover:text-white md:min-h-0"
              >
                Volver
              </button>
            </div>
            {allTracks.map((t, idx) => {
              const active = t.id === track.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSelectTrack?.(t);
                    const queue = allTracks.map((item) => beatTrackToSampleItem(item, projectTitle));
                    void playSample(beatTrackToSampleItem(t, projectTitle), queue, {
                      projectId: projectMeta?.projectId,
                      projectTitle,
                      coverUrl: projectMeta?.coverUrl ?? null,
                      collaboratorsInstagram: t.collaborators_instagram ?? [],
                      styleTags: t.style_tags ?? [],
                      coverFinish: projectMeta?.coverFinish ?? null,
                      versionNumber: t.active_version?.version_number,
                    });
                    setActiveTab("player");
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs transition-colors ${
                    active ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/[0.06]"
                  }`}
                >
                  <span className="truncate font-medium">
                    {idx + 1}. {t.title}
                  </span>
                  <span className="ml-2 shrink-0 font-sans tabular-nums text-[11px] text-white/45">
                    {formatTimeSec((t.active_version?.duration_ms ?? 0) / 1000)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {activeTab === "info" && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-white/50">
              <span>Detalles y acciones</span>
              <button
                type="button"
                onClick={() => setActiveTab("player")}
                className="inline-flex min-h-[44px] items-center px-2 text-white/80 hover:text-white md:min-h-0"
              >
                Volver
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-white/[0.05] p-3">
                <p className="text-[10px] uppercase text-white/45">BPM</p>
                <p className="mt-0.5 font-sans tabular-nums text-sm font-semibold">
                  {track.bpm || "—"}
                </p>
              </div>
              <div className="rounded-xl bg-white/[0.05] p-3">
                <p className="text-[10px] uppercase text-white/45">Tonalidad</p>
                <p className="mt-0.5 font-sans tabular-nums text-sm font-semibold">
                  {track.musical_key || "—"}
                </p>
              </div>
            </div>

            {readyVersions.length > 1 && onSwitchVersion && (
              <div>
                <label className="mb-1.5 block text-[11px] text-white/55">Versión activa</label>
                <select
                  value={activeVer?.id || ""}
                  onChange={(e) => void onSwitchVersion(track.id, e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-xs text-white focus:outline-none"
                >
                  {readyVersions.map((v) => (
                    <option key={v.id} value={v.id} className="bg-[#1C1C1E]">
                      v{v.version_number}
                      {v.notes ? ` — ${v.notes}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(mp3DownloadUrl || originalDownloadUrl) && (
                <div className="flex-1">
                  <DownloadBeatMenu
                    trackTitle={track.title}
                    originalFilename={activeVer?.original_filename}
                    mp3Url={mp3DownloadUrl}
                    originalUrl={originalDownloadUrl}
                    variant="dark-pill"
                    align="left"
                  />
                </div>
              )}

              {!shareMode && activeVer && (activeVer.stream_url || activeVer.drive_file_id) && (
                <Link
                  to="/visuals"
                  state={{
                    beatPreset: {
                      trackId: track.id,
                      projectId: projectMeta?.projectId || track.project_id,
                      title: track.title,
                      audioUrl: activeVer.stream_url || getBeatVersionDownloadUrl(activeVer.id),
                      filename: activeVer.original_filename || `${track.title}.mp3`,
                      coverUrl: projectMeta?.coverUrl ?? null,
                      collaboratorsInstagram: track.collaborators_instagram ?? [],
                      styleTags: track.style_tags ?? [],
                      bpm: track.bpm ?? null,
                      musicalKey: track.musical_key ?? null,
                    },
                  }}
                  onClick={onClose}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-white/90 md:min-h-0"
                >
                  <Film className="h-3.5 w-3.5" />
                  Crear visual 9:16
                </Link>
              )}
            </div>
          </div>
        )}

        {activeTab === "comments" && (
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between text-xs text-white/50">
              <span>Notas y comentarios ({comments.length})</span>
              <button
                type="button"
                onClick={() => setActiveTab("player")}
                className="inline-flex min-h-[44px] items-center px-2 text-white/80 hover:text-white md:min-h-0"
              >
                Volver
              </button>
            </div>

            <div className="max-h-52 space-y-2 overflow-y-auto overscroll-contain pr-1">
              {loadingComments ? (
                <p className="py-4 text-center text-xs text-white/45">Cargando...</p>
              ) : comments.length === 0 ? (
                <p className="py-4 text-center text-xs text-white/45">
                  Sin notas todavía. Añade la primera abajo.
                </p>
              ) : (
                comments.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-2 rounded-xl bg-white/[0.05] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-white">{c.author_name}</span>
                        {c.timestamp_sec !== null && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isThisTrackLoaded) {
                                seekTo(c.timestamp_sec!);
                                setActiveTab("player");
                              }
                            }}
                            className="relative inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 font-sans tabular-nums text-[10px] text-white/80 after:absolute after:inset-[-12px_-6px] after:content-[''] md:after:hidden"
                          >
                            <Clock className="h-2.5 w-2.5" />
                            {formatTimeSec(c.timestamp_sec)}
                          </button>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-white/80">{c.body}</p>
                    </div>

                    {!shareMode && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteComment(c.id)}
                        className="relative shrink-0 rounded-full p-1 text-white/40 after:absolute after:inset-[-10px] after:content-[''] hover:text-rose-400 md:after:hidden"
                        aria-label="Eliminar comentario"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {(!shareMode || shareMode.allowGuestComments) && (
              <form onSubmit={(e) => void handleSubmitComment(e)} className="space-y-2">
                {shareMode && (
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Tu nombre (opcional)"
                    autoComplete="name"
                    enterKeyHint="next"
                    className="w-full rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-xs text-white placeholder-white/40 focus:outline-none"
                  />
                )}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Escribe una nota..."
                    enterKeyHint="send"
                    className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/[0.06] px-4 py-2 text-xs text-white placeholder-white/40 focus:outline-none"
                  />
                  <label className="flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 text-[11px] text-white/60 md:min-h-0">
                    <input
                      type="checkbox"
                      checked={pinTimestamp}
                      onChange={(e) => setPinTimestamp(e.target.checked)}
                      className="accent-white"
                    />
                    <span>{isThisTrackLoaded ? formatTimeSec(trackTimeSec) : "Marca"}</span>
                  </label>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-black disabled:opacity-40 md:h-8 md:w-8"
                    aria-label="Enviar comentario"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {activeTab === "edit" && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-white/50">
              <span>Velocidad y pitch</span>
              <button
                type="button"
                onClick={() => setActiveTab("player")}
                className="inline-flex min-h-[44px] items-center px-2 text-white/80 hover:text-white md:min-h-0"
              >
                Volver
              </button>
            </div>

            <div className="rounded-2xl bg-white/[0.05] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-white/65">
                  Velocidad:{" "}
                  <strong className="font-sans text-white tabular-nums">
                    {playbackRate.toFixed(2)}x
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => setPlaybackRate(1.0)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/10 md:min-h-0"
                >
                  <RotateCcw className="h-3 w-3" />
                  1.0x
                </button>
              </div>
              <MonchiRange
                min={0.5}
                max={1.5}
                step={0.01}
                ariaLabel="Velocidad de reproducción"
                value={playbackRate}
                onChange={setPlaybackRate}
                className="w-full"
              />
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between text-xs text-white/75 md:min-h-0">
                <span>Modo Varispeed (cambia el tono)</span>
                <input
                  type="checkbox"
                  checked={varispeed}
                  onChange={(e) => setVarispeed(e.target.checked)}
                  className="accent-white"
                />
              </label>

              <div className="border-t border-white/10 pt-3">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-white/65">
                    Volumen:{" "}
                    <strong className="font-sans text-white tabular-nums">
                      {Math.round((isMuted ? 0 : volume) * 100)}%
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/10 md:min-h-0"
                  >
                    {isMuted || volume === 0 ? (
                      <>
                        <VolumeX className="h-3 w-3" />
                        Silenciado
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3 w-3" />
                        Silenciar
                      </>
                    )}
                  </button>
                </div>
                <MonchiRange
                  min={0}
                  max={1}
                  step={0.01}
                  ariaLabel="Volumen"
                  value={isMuted ? 0 : volume}
                  onChange={setVolume}
                  className="w-full"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Barra inferior flotante estilo [untitled] */}
      <div className="flex w-full max-w-[400px] shrink-0 items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1C1C1E]/95 p-1.5 shadow-lg">
          <button
            type="button"
            onClick={() => toggleTab("queue")}
            aria-label="Lista de pistas"
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-9 ${
              activeTab === "queue" ? "bg-white/15 text-white" : "text-white/70 hover:text-white"
            }`}
          >
            <ListMusic className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => toggleTab("info")}
            aria-label="Detalles y versiones"
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-9 ${
              activeTab === "info" ? "bg-white/15 text-white" : "text-white/70 hover:text-white"
            }`}
          >
            <FileText className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => toggleTab("comments")}
            aria-label="Comentarios"
            className={`relative flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-9 ${
              activeTab === "comments" ? "bg-white/15 text-white" : "text-white/70 hover:text-white"
            }`}
          >
            <MessageCircle className="h-4 w-4" />
            {track.comment_count > 0 && (
              <span className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-white" />
            )}
          </button>
          {(mp3DownloadUrl || originalDownloadUrl) && (
            <DownloadBeatMenu
              trackTitle={track.title}
              originalFilename={activeVer?.original_filename}
              mp3Url={mp3DownloadUrl}
              originalUrl={originalDownloadUrl}
              variant="dark-icon"
              align="right"
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => toggleTab("edit")}
          className={`inline-flex h-12 items-center gap-2 rounded-full border border-white/[0.08] px-5 text-xs font-medium shadow-lg transition-colors ${
            activeTab === "edit"
              ? "bg-white text-black"
              : "bg-[#1C1C1E]/95 text-white hover:bg-[#2C2C2E]"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>Edit</span>
        </button>
      </div>
    </div>
  );
}
