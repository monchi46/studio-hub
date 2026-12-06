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
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { Button, Modal, OledDisplay } from "../../core/ui";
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

  if (!track) return null;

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
    <Modal
      open={open}
      onClose={onClose}
      title={track.title}
      subtitle={`${projectTitle}${track.bpm ? ` • ${track.bpm} BPM` : ""}${track.musical_key ? ` • ${track.musical_key}` : ""}`}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Controles principales + Selector de versión */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handlePlayOrToggle}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--accent)] text-black transition-transform hover:scale-105"
              aria-label={isThisPlaying ? "Pausar" : "Reproducir"}
            >
              {isThisPlaying ? (
                <Pause className="h-5 w-5" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px]" />
              )}
            </button>

            <div className="font-mono text-xs tabular-nums text-[var(--text-secondary)]">
              <span className="text-[var(--text-primary)]">{formatTimeSec(trackTimeSec)}</span>
              {" / "}
              <span>{formatTimeSec(trackDurationSec)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {track.versions.length > 1 && onSwitchVersion && (
              <select
                aria-label="Seleccionar versión"
                value={activeVer?.id || ""}
                onChange={(e) => void onSwitchVersion(track.id, e.target.value)}
                className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
                className="oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Download className="h-3.5 w-3.5" />
                Original
              </a>
            )}

            {!shareMode && (
              <Link
                to="/visuals"
                className="oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <Film className="h-3.5 w-3.5 text-[var(--accent)]" />
                Visuals 9:16
              </Link>
            )}
          </div>
        </div>

        {/* Waveform interactivo con picos reales */}
        <OledDisplay className="p-3">
          <div
            role="slider"
            aria-label="Línea de tiempo del beat"
            aria-valuenow={Math.round(progressPct)}
            aria-valuemin={0}
            aria-valuemax={100}
            tabIndex={0}
            onClick={handleWaveformClick}
            className="relative flex h-20 cursor-pointer items-center gap-[2px] select-none"
          >
            {peaks.map((amp, idx) => {
              const barPct = ((idx + 0.5) / peaks.length) * 100;
              const passed = barPct <= progressPct;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.max(10, Math.round(amp * 100))}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    passed ? "bg-[var(--accent)]" : "bg-[#2E3442]"
                  }`}
                />
              );
            })}
          </div>
          {activeVer?.notes && (
            <p className="mt-2 border-t border-[var(--border-subtle)] pt-2 font-mono text-[11px] text-[var(--text-muted)]">
              v{activeVer.version_number}: {activeVer.notes}
            </p>
          )}
        </OledDisplay>

        {/* Comentarios con marca de tiempo */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
              Comentarios ({comments.length})
            </h3>
          </div>

          <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
            {loadingComments ? (
              <p className="py-3 text-center text-xs text-[var(--text-muted)]">Cargando comentarios...</p>
            ) : comments.length === 0 ? (
              <p className="py-3 text-center text-xs text-[var(--text-muted)]">
                Sin comentarios todavía. Añade notas de mezcla o feedback en un segundo concreto.
              </p>
            ) : (
              comments.map((c) => (
                <div
                  key={c.id}
                  className="oled-well flex items-start justify-between gap-3 rounded-lg px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {c.author_name}
                      </span>
                      {c.timestamp_sec !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!isThisTrackLoaded) handlePlayOrToggle();
                            setTimeout(() => seekTo(c.timestamp_sec ?? 0), 120);
                          }}
                          className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)] hover:bg-amber-500/25"
                        >
                          <Clock className="h-2.5 w-2.5" />
                          {formatTimeSec(c.timestamp_sec)}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{c.body}</p>
                  </div>

                  {!shareMode && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteComment(c.id)}
                      aria-label="Eliminar comentario"
                      className="text-[var(--text-muted)] hover:text-rose-400"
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
                  className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Escribe feedback o nota de mezcla..."
                  className="h-9 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={pinTimestamp}
                    onChange={(e) => setPinTimestamp(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>{isThisTrackLoaded ? formatTimeSec(trackTimeSec) : "Marca"}</span>
                </label>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={submitting}
                  leftIcon={<Send className="h-3.5 w-3.5" />}
                >
                  Enviar
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </Modal>
  );
}
