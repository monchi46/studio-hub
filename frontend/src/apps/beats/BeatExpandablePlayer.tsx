import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Clock,
  Download,
  Film,
  MessageSquare,
  Pause,
  Play,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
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
  return {
    id: `beat-${track.id}-${ver?.id || "none"}`,
    filename: track.title,
    pack_name: projectTitle,
    format: ver?.original_filename?.split(".").pop()?.toLowerCase() || "opus",
    category: "loop",
    duration_ms: ver?.duration_ms ?? 0,
    bpm: track.bpm,
    musical_key: track.musical_key,
    size_bytes: ver?.size_bytes ?? 0,
    sha256_hash: track.id,
    drive_file_id: ver?.drive_file_id ?? null,
    b2_preview_url: ver?.stream_url ?? null,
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
  allTracks,
  shareMode,
  onSwitchVersion,
  onCommentCountChange,
}: BeatExpandablePlayerProps) {
  const [theme] = useBeatsTheme();
  const { currentSample, isPlaying, currentTime, duration, playSample, togglePlayPause, seekTo } =
    useGlobalPlayer();

  const [comments, setComments] = useState<BeatComment[]>([]);
  const [loadingComments, setLoadingComments] = useState(false);
  const [commentBody, setCommentBody] = useState("");
  const [guestName, setGuestName] = useState("");
  const [pinTimestamp, setPinTimestamp] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const activeVer: BeatVersion | null = track?.active_version ?? null;
  const targetSampleId = track ? `beat-${track.id}-${activeVer?.id || "none"}` : "";
  const isThisTrackLoaded = Boolean(track && currentSample?.id === targetSampleId);
  const isThisPlaying = isThisTrackLoaded && isPlaying;

  const trackDurationSec =
    (isThisTrackLoaded && duration > 0 ? duration : (activeVer?.duration_ms ?? 0) / 1000) || 1;
  const trackTimeSec = isThisTrackLoaded ? currentTime : 0;
  const progressPct = Math.max(0, Math.min(100, (trackTimeSec / trackDurationSec) * 100));

  const loadComments = useCallback(async () => {
    if (!track || !open) return;
    setLoadingComments(true);
    try {
      const res = shareMode
        ? await fetchSharedComments(shareMode.slug, track.id, shareMode.shareToken)
        : await fetchBeatComments(track.id);
      setComments(res.items);
      onCommentCountChange?.(track.id, res.items.length);
    } catch {
      setComments([]);
    } finally {
      setLoadingComments(false);
    }
  }, [track, open, shareMode, onCommentCountChange]);

  useEffect(() => {
    void loadComments();
  }, [loadComments]);

  if (!open || !track) return null;

  function handlePlayOrToggle() {
    if (!track) return;
    if (isThisTrackLoaded) {
      togglePlayPause();
    } else {
      const queue = allTracks.map((t) => beatTrackToSampleItem(t, projectTitle));
      void playSample(beatTrackToSampleItem(track, projectTitle), queue);
    }
  }

  function handleWaveformClick(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = ratio * trackDurationSec;
    if (!isThisTrackLoaded) {
      const queue = allTracks.map((t) => beatTrackToSampleItem(t, projectTitle));
      void playSample(beatTrackToSampleItem(track!, projectTitle), queue).then(() => {
        setTimeout(() => seekTo(targetSec), 120);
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

  const peaks = activeVer?.peaks?.length
    ? activeVer.peaks
    : Array.from({ length: 80 }, (_, i) => 0.25 + ((i * 17) % 65) / 100);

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
        className="beats-card w-full max-w-2xl p-6 shadow-2xl"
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-full p-2 text-[var(--beats-slate)] hover:bg-[var(--beats-control)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Controles + Versión */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handlePlayOrToggle}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--beats-ink)] text-[var(--beats-canvas)] transition-transform active:scale-95"
              aria-label={isThisPlaying ? "Pausar" : "Reproducir"}
            >
              {isThisPlaying ? (
                <Pause className="h-5 w-5" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px]" />
              )}
            </button>
            <span className="text-[13px] text-[var(--beats-slate)] tabular-nums">
              <strong className="text-[var(--beats-ink)]">{formatTimeSec(trackTimeSec)}</strong> /{" "}
              {formatTimeSec(trackDurationSec)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {track.versions.length > 1 && onSwitchVersion && (
              <select
                aria-label="Seleccionar versión"
                value={activeVer?.id || ""}
                onChange={(e) => void onSwitchVersion(track.id, e.target.value)}
                className="rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-3 py-1.5 text-xs font-medium text-[var(--beats-ink)] focus:outline-none"
              >
                {track.versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version_number} {v.notes ? `— ${v.notes}` : ""}
                  </option>
                ))}
              </select>
            )}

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

            {!shareMode && (
              <Link to="/visuals" className="beats-pill-outline">
                <Film className="h-3.5 w-3.5" />
                Visuals 9:16
              </Link>
            )}
          </div>
        </div>

        {/* Waveform */}
        <div
          className="mt-4 rounded-2xl p-4"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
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
                    backgroundColor: passed ? "var(--beats-accent)" : "var(--beats-hairline)",
                  }}
                  className="flex-1 rounded-full transition-colors"
                />
              );
            })}
          </div>
          {activeVer?.notes && (
            <p className="mt-2 text-xs text-[var(--beats-slate)]">
              v{activeVer.version_number}: {activeVer.notes}
            </p>
          )}
        </div>

        {/* Comentarios */}
        <div className="mt-5 space-y-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--beats-slate)]">
            <MessageSquare className="h-3.5 w-3.5" />
            Comentarios ({comments.length})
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
                            setTimeout(() => seekTo(c.timestamp_sec ?? 0), 120);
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
