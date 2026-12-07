import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Clock,
  Download,
  Film,
  Gauge,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Send,
  SkipBack,
  SkipForward,
  Trash2,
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
import { useBeatsTheme } from "./theme";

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
    created_at: track.created_at,
  };
}

function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface BeatExpandablePlayerProps {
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
}: BeatExpandablePlayerProps) {
  const [theme] = useBeatsTheme();
  const {
    currentSample,
    isPlaying,
    isBuffering,
    audioError,
    currentTime,
    duration,
    isLooping,
    playbackRate,
    varispeed,
    playSample,
    togglePlayPause,
    seekTo,
    playNext,
    playPrev,
    setIsLooping,
    setPlaybackRate,
    setVarispeed,
  } = useGlobalPlayer();

  const [comments, setComments] = useState<BeatComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentBody, setCommentBody] = useState("");
  const [guestName, setGuestName] = useState("");
  const [pinTimestamp, setPinTimestamp] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showSpeedPanel, setShowSpeedPanel] = useState(false);

  const activeVer: BeatVersion | null = track?.active_version ?? null;
  const targetSampleId = track ? `beat-${track.id}-${activeVer?.id || "none"}` : "";
  const isThisTrackLoaded = Boolean(track && currentSample?.id === targetSampleId);
  const isThisPlaying = isThisTrackLoaded && isPlaying;

  const trackDurationSec =
    (isThisTrackLoaded && duration > 0 ? duration : (activeVer?.duration_ms ?? 0) / 1000) || 1;
  const trackTimeSec = isThisTrackLoaded ? currentTime : 0;
  const progressPct = Math.max(0, Math.min(100, (trackTimeSec / trackDurationSec) * 100));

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

  if (!open || !track) return null;

  function buildMeta(): BeatPlaybackContextMeta {
    return {
      projectId: projectMeta?.projectId,
      projectTitle,
      coverUrl: projectMeta?.coverUrl ?? null,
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

  function handleWaveformClick(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = ratio * trackDurationSec;
    if (!isThisTrackLoaded) {
      const queue = allTracks.map((t) => beatTrackToSampleItem(t, projectTitle));
      void playSample(beatTrackToSampleItem(track!, projectTitle), queue, buildMeta()).then(() => {
        seekTo(targetSec);
      });
    } else {
      seekTo(targetSec);
    }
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

  const rawPeaks = Array.isArray(activeVer?.peaks) ? activeVer.peaks : [];
  const peaks =
    rawPeaks.length > 0
      ? rawPeaks.map((n) => {
          const val = Number(n);
          return Number.isFinite(val) ? val : 0.3;
        })
      : Array.from({ length: 100 }, (_, i) => 0.22 + ((i * 19) % 68) / 100);

  const readyVersions = (track?.versions ?? []).filter((v) => !v.status || v.status === "ready");

  const downloadUrl =
    activeVer?.drive_file_id &&
    (shareMode
      ? shareMode.allowDownloads
        ? getSharedVersionDownloadUrl(shareMode.slug, activeVer.id, shareMode.shareToken)
        : null
      : getBeatVersionDownloadUrl(activeVer.id));

  return (
    <div
      className="beats-theme fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      data-beats-theme={theme}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="beats-card max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6 shadow-2xl"
        style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate text-[22px] font-semibold text-[var(--beats-ink)]">
              {track.title}
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--beats-slate)]">
              {projectTitle}
              {track.bpm ? ` · ${track.bpm} BPM` : ""}
              {track.musical_key ? ` · ${track.musical_key}` : ""}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {readyVersions.length > 1 && onSwitchVersion && (
              <select
                aria-label="Seleccionar versión"
                value={activeVer?.id || ""}
                onChange={(e) => void onSwitchVersion(track.id, e.target.value)}
                className="rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-3 py-1.5 text-xs font-medium text-[var(--beats-ink)] focus:outline-none"
              >
                {readyVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version_number} {v.notes ? `— ${v.notes}` : ""}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="rounded-full p-2 text-[var(--beats-slate)] hover:bg-[var(--beats-control)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Waveform interactivo con marcadores de comentarios */}
        <div
          className="mt-5 rounded-2xl p-4"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <div className="relative">
            <div
              role="slider"
              aria-label="Línea de tiempo"
              aria-valuenow={Math.round(progressPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              tabIndex={0}
              onClick={handleWaveformClick}
              className="flex h-20 cursor-pointer items-center gap-[2px] select-none"
            >
              {peaks.map((amp, idx) => {
                const barPct = ((idx + 0.5) / peaks.length) * 100;
                const passed = barPct <= progressPct;
                return (
                  <span
                    key={idx}
                    style={{
                      height: `${Math.max(10, Math.round(amp * 100))}%`,
                      backgroundColor: passed ? "var(--beats-ink)" : "var(--beats-hairline)",
                    }}
                    className="flex-1 rounded-full transition-colors"
                  />
                );
              })}
            </div>

            {trackDurationSec > 0 &&
              comments
                .filter((cm) => cm.timestamp_sec !== null)
                .map((cm) => {
                  const leftPct = Math.min(98, Math.max(2, ((cm.timestamp_sec ?? 0) / trackDurationSec) * 100));
                  return (
                    <button
                      key={cm.id}
                      type="button"
                      title={`${cm.author_name}: ${cm.body}`}
                      onClick={() => {
                        if (!isThisTrackLoaded) handlePlayOrToggle();
                        seekTo(cm.timestamp_sec ?? 0);
                      }}
                      style={{ left: `${leftPct}%`, backgroundColor: "var(--beats-accent)" }}
                      aria-label={`Ir al comentario de ${cm.author_name}`}
                      className="absolute -bottom-1.5 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 border-white transition-transform hover:scale-125"
                    />
                  );
                })}
          </div>

          <div className="mt-2.5 flex items-center justify-between text-xs text-[var(--beats-slate)] tabular-nums">
            <span>{formatTimeSec(trackTimeSec)}</span>
            {activeVer?.notes && (
              <span className="max-w-[65%] truncate text-center">
                v{activeVer.version_number}: {activeVer.notes}
              </span>
            )}
            <span>{formatTimeSec(trackDurationSec)}</span>
          </div>
        </div>

        {isThisTrackLoaded && audioError && (
          <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">{audioError}</p>
        )}

        {/* Controles de transporte estilo original: Loop, Prev, Play, Next, Speed/Varispeed */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setIsLooping(!isLooping)}
              aria-label="Bucle"
              title="Repetir en bucle"
              className={`rounded-full p-2 transition-colors ${
                isLooping
                  ? "bg-[var(--beats-accent)]/15 text-[var(--beats-accent)]"
                  : "text-[var(--beats-steel)] hover:text-[var(--beats-ink)]"
              }`}
            >
              <Repeat className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={playPrev}
              aria-label="Anterior"
              className="rounded-full p-2 text-[var(--beats-ink)] transition-transform active:scale-90"
            >
              <SkipBack className="h-5 w-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={handlePlayOrToggle}
              disabled={activeVer?.status === "processing"}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--beats-ink)] text-[var(--beats-canvas)] transition-transform active:scale-95 disabled:opacity-40"
              aria-label={isThisPlaying ? "Pausar" : "Reproducir"}
            >
              {isThisTrackLoaded && isBuffering ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : isThisPlaying ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px] fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={playNext}
              aria-label="Siguiente"
              className="rounded-full p-2 text-[var(--beats-ink)] transition-transform active:scale-90"
            >
              <SkipForward className="h-5 w-5 fill-current" />
            </button>

            <button
              type="button"
              onClick={() => setShowSpeedPanel((s) => !s)}
              aria-label="Velocidad y Varispeed"
              title="Velocidad y Pitch"
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                playbackRate !== 1 || varispeed || showSpeedPanel
                  ? "bg-[var(--beats-accent)]/15 text-[var(--beats-accent)]"
                  : "text-[var(--beats-steel)] hover:text-[var(--beats-ink)]"
              }`}
            >
              <Gauge className="h-4 w-4" />
              <span>{playbackRate.toFixed(2)}x</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={activeVer?.original_filename || track.title}
                className="beats-pill-outline"
              >
                <Download className="h-3.5 w-3.5" />
                Original
              </a>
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
                  },
                }}
                onClick={onClose}
                className="beats-pill-outline"
              >
                <Film className="h-3.5 w-3.5" />
                Crear visual 9:16
              </Link>
            )}
          </div>
        </div>

        {/* Panel de Velocidad y Varispeed */}
        {showSpeedPanel && (
          <div
            className="mt-4 space-y-3 rounded-2xl p-4"
            style={{ backgroundColor: "var(--beats-mist)" }}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--beats-slate)]">
                Velocidad:{" "}
                <strong className="text-[var(--beats-ink)] tabular-nums">
                  {playbackRate.toFixed(2)}x
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setPlaybackRate(1.0)}
                className="beats-pill-outline"
              >
                <RotateCcw className="h-3 w-3" />
                1.0x
              </button>
            </div>
            <input
              type="range"
              min="0.5"
              max="1.5"
              step="0.05"
              value={playbackRate}
              onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
              className="w-full accent-[#0071e3]"
            />
            <label className="flex cursor-pointer items-center justify-between gap-4 text-xs text-[var(--beats-ink)]">
              <span>Varispeed (cambiar tono junto a la velocidad)</span>
              <input
                type="checkbox"
                checked={varispeed}
                onChange={(e) => setVarispeed(e.target.checked)}
                className="h-4 w-4 accent-[#0071e3]"
              />
            </label>
          </div>
        )}

        {/* Comentarios */}
        <div className="mt-5 space-y-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--beats-slate)]">
            <MessageSquare className="h-3.5 w-3.5" />
            Notas ({comments.length})
          </h3>

          <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
            {loadingComments ? (
              <p className="py-3 text-center text-xs text-[var(--beats-slate)]">Cargando...</p>
            ) : comments.length === 0 ? (
              <p className="py-3 text-center text-xs text-[var(--beats-slate)]">
                Sin comentarios todavía.
              </p>
            ) : (
              comments.map((c) => (
                <div
                  key={c.id}
                  className="flex items-start justify-between gap-3 rounded-2xl px-3.5 py-2.5"
                  style={{ backgroundColor: "var(--beats-mist)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--beats-ink)]">
                        {c.author_name}
                      </span>
                      {c.timestamp_sec !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!isThisTrackLoaded) handlePlayOrToggle();
                            seekTo(c.timestamp_sec ?? 0);
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--beats-accent)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--beats-accent)]"
                        >
                          <Clock className="h-2.5 w-2.5" />
                          {formatTimeSec(c.timestamp_sec)}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--beats-deep)]">{c.body}</p>
                  </div>

                  {!shareMode && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteComment(c.id)}
                      className="text-[var(--beats-steel)] hover:text-red-500"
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
                  className="w-full rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2 text-xs text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Escribe feedback o nota..."
                  className="flex-1 rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2 text-xs text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
                <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--beats-slate)]">
                  <input
                    type="checkbox"
                    checked={pinTimestamp}
                    onChange={(e) => setPinTimestamp(e.target.checked)}
                    className="accent-[var(--beats-accent)]"
                  />
                  <span>{isThisTrackLoaded ? formatTimeSec(trackTimeSec) : "Marca"}</span>
                </label>
                <button type="submit" disabled={submitting} className="beats-pill-blue">
                  <Send className="h-3.5 w-3.5" />
                  Enviar
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
