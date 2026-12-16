import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import {
  Check,
  Copy,
  Loader2,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Play,
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { CatMascot } from "../../core/ui";
import {
  fetchSharedProject,
  getSharedVersionDownloadUrl,
  unlockSharedProject,
} from "../../lib/api";
import type { BeatTrack, SharedProjectResponse } from "../../lib/types";
import {
  DEFAULT_DISC_URL,
  ProjectCoverDisc,
  TrackDetailsModal,
} from "../../untitled-ui-kit";
import { isMascotCoverUrl, resolveBeatCoverUrl } from "./mascotCovers";
import { BeatExpandablePlayer, beatTrackToSampleItem } from "./BeatExpandablePlayer";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";
import { DownloadBeatMenu } from "./DownloadBeatMenu";
import { BeatTagChips, CollaboratorsBox } from "./BeatMeta";

function formatDuration(ms?: number): string {
  if (!ms) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function BeatsSharedPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const singleTrackId = searchParams.get("t");
  const {
    currentSample,
    queue,
    isPlaying,
    isBuffering,
    setQueue,
    playSample,
    togglePlayPause,
  } = useGlobalPlayer();

  const [shareToken, setShareToken] = useState<string | null>(() =>
    slug ? sessionStorage.getItem(`beats_share_${slug}`) : null
  );
  const [data, setData] = useState<SharedProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);
  const [detailsTrack, setDetailsTrack] = useState<BeatTrack | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!expandedTrack || !data || !currentSample?.id.startsWith("beat-")) return;
    const playing = (data.tracks ?? []).find(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample.id
    );
    if (playing && playing.id !== expandedTrack.id) {
      setExpandedTrack(playing);
    }
  }, [currentSample?.id, data, expandedTrack]);

  const loadShared = useCallback(
    async (tok = shareToken) => {
      if (!slug) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchSharedProject(slug, tok, singleTrackId);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo cargar el enlace compartido");
      } finally {
        setLoading(false);
      }
    },
    [slug, shareToken, singleTrackId]
  );

  useEffect(() => {
    void loadShared();
  }, [loadShared]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!slug || !password.trim()) return;
    setUnlocking(true);
    setError(null);
    try {
      const res = await unlockSharedProject(slug, password);
      sessionStorage.setItem(`beats_share_${slug}`, res.share_token);
      setShareToken(res.share_token);
      await loadShared(res.share_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Contraseña incorrecta");
    } finally {
      setUnlocking(false);
    }
  }

  // Preset GIF del gato > portada subida > gato por defecto (también compartido).
  const sharedCoverUrl = useMemo(() => {
    if (!data) return resolveBeatCoverUrl({ seed: slug });
    return resolveBeatCoverUrl({
      cover_url: data.cover_url,
      cover_finish: data.cover_finish,
      seed: data.id || data.title || slug,
    });
  }, [data, slug]);

  const isSharedProjectPlaying = useMemo(() => {
    if (!data?.tracks || !isPlaying || !currentSample?.id.startsWith("beat-")) return false;
    return data.tracks.some(
      (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample.id
    );
  }, [data?.tracks, isPlaying, currentSample?.id]);

  function handlePlayTrack(track: BeatTrack) {
    if (!data?.tracks) return;
    const ver = track.active_version;
    if (!ver?.stream_url || ver.status === "processing") return;
    const sample = beatTrackToSampleItem(track, data.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const nextQueue = data.tracks
        .filter((t) => t.active_version?.stream_url && t.active_version?.status !== "processing")
        .map((t) => beatTrackToSampleItem(t, data.title));
      void playSample(sample, nextQueue, {
        projectId: data.id,
        projectTitle: data.title,
        coverUrl: sharedCoverUrl,
        coverFinish: data.cover_finish,
        versionNumber: ver.version_number,
      });
    }
  }

  function handleSharedTrackAction(action: string) {
    if (!data || !detailsTrack) return;
    const ver = detailsTrack.active_version;

    if (action === "share") {
      const url = slug
        ? `${window.location.origin}/s/${slug}?t=${detailsTrack.id}`
        : window.location.href;
      void navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
      setDetailsTrack(null);
      return;
    }
    if (action === "Comments") {
      const t = detailsTrack;
      setDetailsTrack(null);
      setExpandedTrack(t);
      return;
    }
    if (action === "Add to queue") {
      const sample = beatTrackToSampleItem(detailsTrack, data.title);
      if (!queue.some((q) => q.id === sample.id)) {
        setQueue([...queue, sample]);
      }
      setDetailsTrack(null);
      return;
    }
    if (action === "Export" && data.allow_downloads && slug && ver) {
      const url = ver.stream_url
        ? getSharedVersionDownloadUrl(slug, ver.id, shareToken, "mp3")
        : getSharedVersionDownloadUrl(slug, ver.id, shareToken, "original");
      window.open(url, "_blank", "noopener,noreferrer");
      setDetailsTrack(null);
      return;
    }
    if (action === "Export Original" && data.allow_downloads && slug && ver?.drive_file_id) {
      const url = getSharedVersionDownloadUrl(slug, ver.id, shareToken, "original");
      window.open(url, "_blank", "noopener,noreferrer");
      setDetailsTrack(null);
    }
  }

  if (loading) {
    return (
      <div
        className="beats-theme flex min-h-dvh flex-col items-center justify-center gap-3 px-4 py-12"
        data-theme="dark"
        data-beats-theme="dark"
      >
        <CatMascot variant="loading" size={84} interactive={false} />
        <p className="text-xs text-[var(--untitled-label-secondary)]">Cargando enlace compartido…</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        className="beats-theme flex min-h-dvh items-center justify-center px-4 py-12"
        data-theme="dark"
        data-beats-theme="dark"
      >
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-[20px] border border-red-500/30 bg-red-500/10 p-6 text-center text-sm text-[var(--untitled-red)]">
          <CatMascot variant="lagrima" size={88} />
          <p>{error || "Enlace compartido no disponible"}</p>
        </div>
      </div>
    );
  }

  if (data.requires_password) {
    return (
      <div
        className="beats-theme flex min-h-dvh items-center justify-center px-4 py-16"
        data-theme="dark"
        data-beats-theme="dark"
      >
        <div
          className="w-full max-w-md space-y-5 rounded-[20px] border p-8 text-center shadow-2xl"
          style={{
            backgroundColor: "var(--untitled-bg-surface)",
            borderColor: "var(--untitled-border-subtle)",
          }}
        >
          <div className="mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-[16px] bg-black">
            {sharedCoverUrl ? (
              <img
                src={sharedCoverUrl}
                alt={data.title}
                className={`h-full w-full ${
                  isMascotCoverUrl(sharedCoverUrl)
                    ? "object-contain [image-rendering:pixelated]"
                    : "object-cover"
                }`}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{ backgroundColor: "var(--untitled-bg-primary)" }}
              >
                <Lock className="h-8 w-8 text-[var(--untitled-label-secondary)]" />
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center justify-center gap-2">
              <h1 className="text-[24px] font-medium text-[var(--untitled-label-primary)]">
                {data.title}
              </h1>
              <CatMascot variant="la_roca" size={40} className="shrink-0" />
            </div>
            <p className="mt-1 text-sm text-[var(--untitled-label-secondary)]">
              Private project by {data.owner_username}. Enter password to listen.
            </p>
          </div>
          {error && <p className="text-xs text-[var(--untitled-red)]">{error}</p>}
          <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3">
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              style={{
                backgroundColor: "var(--untitled-bg-primary)",
                borderColor: "var(--untitled-border-subtle)",
                color: "var(--untitled-label-primary)",
              }}
              className="w-full rounded-[12px] border px-4 py-2.5 text-center text-sm focus:outline-none"
            />
            <button type="submit" disabled={unlocking} className="beats-btn-blue w-full">
              {unlocking ? "Unlocking…" : "Unlock"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const tracks = data.tracks ?? [];

  return (
    <div
      className="beats-theme min-h-dvh pb-32"
      data-theme="dark"
      data-beats-theme="dark"
    >
      <div className="mx-auto flex max-w-4xl justify-end px-4 pt-[calc(env(safe-area-inset-top,0px)+12px)] sm:px-6">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(window.location.href);
            setCopiedLink(true);
            setTimeout(() => setCopiedLink(false), 1800);
          }}
          className="beats-pill-outline"
        >
          {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copiedLink ? "Copied" : "Share"}
        </button>
      </div>

      <main className="mx-auto max-w-4xl px-4 pb-12 pt-6 sm:px-6 sm:pt-10">
        {/* Cabecera [untitled] con ProjectCoverDisc y CD giratorio */}
        <div className="flex flex-col items-center gap-8 pb-10 text-center sm:flex-row sm:items-end sm:gap-14 sm:text-left">
          <div className="shrink-0 pr-6 sm:pr-8">
            <ProjectCoverDisc
              coverUrl={sharedCoverUrl}
              discUrl={DEFAULT_DISC_URL}
              isPlaying={isSharedProjectPlaying}
              size={210}
            />
          </div>

          <div className="min-w-0 flex-1">
            <p
              className="text-xs uppercase tracking-wider text-[var(--untitled-label-secondary)]"
              style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
            >
              {singleTrackId && tracks.length === 1
                ? `${data.owner_username} · ${data.title}`
                : data.owner_username}
            </p>
            <h1 className="mt-1 text-[34px] font-medium tracking-[-0.02em] text-[var(--untitled-label-primary)] sm:text-[42px]">
              {singleTrackId && tracks.length === 1 ? tracks[0].title : data.title}
            </h1>
            <p
              className="mt-1 text-[12.5px] text-[var(--untitled-label-secondary)]"
              style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
            >
              {singleTrackId && tracks.length === 1
                ? [
                    formatDuration(tracks[0].active_version?.duration_ms),
                    tracks[0].bpm ? `${tracks[0].bpm} BPM` : null,
                    tracks[0].musical_key,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`}
            </p>
            {!singleTrackId && data.description && (
              <p className="mt-3 max-w-xl text-[14.5px] text-[var(--untitled-label-secondary)]">
                {data.description}
              </p>
            )}
            {singleTrackId && tracks.length === 1 && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <BeatTagChips track={tracks[0]} />
                <CollaboratorsBox handles={tracks[0].collaborators_instagram} />
              </div>
            )}
          </div>
        </div>

        {/* Lista de pistas [untitled] */}
        <div
          className="overflow-hidden rounded-[16px] border"
          style={{
            backgroundColor: "var(--untitled-bg-surface)",
            borderColor: "var(--untitled-border-subtle)",
          }}
        >
          {tracks.map((track, idx) => {
            const ver = track.active_version;
            const sampleId = `beat-${track.id}-${ver?.id || "none"}`;
            const isCurrent = currentSample?.id === sampleId;
            const rowPlaying = isCurrent && isPlaying;
            const rowBuffering = isCurrent && isBuffering;

            return (
              <div
                key={track.id}
                onClick={() => handlePlayTrack(track)}
                style={{
                  borderBottom:
                    idx === tracks.length - 1
                      ? "none"
                      : "1px solid var(--untitled-border-subtle)",
                }}
                className="group flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--untitled-bg-surface-hover)] sm:px-5"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center">
                    {rowBuffering ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--untitled-yellow)]" />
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
                          {idx + 1}
                        </span>
                        <Play className="hidden h-4 w-4 translate-x-[1px] fill-current text-[var(--untitled-label-primary)] group-hover:block" />
                      </>
                    )}
                  </div>

                  <div className="min-w-0">
                    <p
                      className={`truncate text-[15px] font-medium ${
                        isCurrent
                          ? "text-[var(--untitled-yellow)]"
                          : "text-[var(--untitled-label-primary)]"
                      }`}
                    >
                      {track.title}
                    </p>
                    <p
                      className="mt-0.5 text-[12px] text-[var(--untitled-label-secondary)] tabular-nums"
                      style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
                    >
                      {formatDuration(ver?.duration_ms)}
                      {track.bpm ? ` · ${track.bpm} BPM` : ""}
                      {track.musical_key ? ` · ${track.musical_key}` : ""}
                    </p>
                    {(track.style_tags?.length || track.collaborators_instagram?.length) ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <BeatTagChips track={track} />
                        <CollaboratorsBox handles={track.collaborators_instagram} compact />
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setExpandedTrack(track)}
                    className="inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-[10px] px-2.5 text-xs text-[var(--untitled-label-secondary)] hover:bg-[var(--untitled-bg-primary)] hover:text-[var(--untitled-label-primary)] md:h-8 md:min-w-0"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {track.comment_count > 0 && <span>{track.comment_count}</span>}
                  </button>

                  {data.allow_downloads &&
                    slug &&
                    ver &&
                    (!ver.status || ver.status === "ready") &&
                    (ver.stream_url || ver.drive_file_id) && (
                      <DownloadBeatMenu
                        trackTitle={track.title}
                        originalFilename={ver.original_filename}
                        mp3Url={
                          ver.stream_url
                            ? getSharedVersionDownloadUrl(slug, ver.id, shareToken, "mp3")
                            : null
                        }
                        originalUrl={
                          ver.drive_file_id
                            ? getSharedVersionDownloadUrl(slug, ver.id, shareToken, "original")
                            : null
                        }
                        variant="icon"
                      />
                    )}

                  <button
                    type="button"
                    onClick={() => setDetailsTrack(track)}
                    title="Track details (•••)"
                    className="flex h-11 w-11 items-center justify-center rounded-[10px] text-[var(--untitled-label-secondary)] hover:bg-[var(--untitled-bg-primary)] hover:text-[var(--untitled-label-primary)] md:h-8 md:w-8"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </main>

      {/* [untitled] TrackDetailsModal (modo invitado / lectura) */}
      <TrackDetailsModal
        open={Boolean(detailsTrack)}
        title={detailsTrack?.title || ""}
        durationLabel={formatDuration(detailsTrack?.active_version?.duration_ms)}
        bpmLabel={detailsTrack?.bpm ? `${detailsTrack.bpm} BPM` : undefined}
        musicalKey={detailsTrack?.musical_key || undefined}
        filename={
          detailsTrack?.active_version?.original_filename ||
          `${detailsTrack?.title || "track"}.mp3`
        }
        coverUrl={sharedCoverUrl}
        accessLabel="Shared link"
        readOnly
        allowExport={Boolean(data.allow_downloads)}
        hasOriginalExport={Boolean(detailsTrack?.active_version?.drive_file_id)}
        commentCount={detailsTrack?.comment_count}
        versionNumber={detailsTrack?.active_version?.version_number}
        onClose={() => setDetailsTrack(null)}
        onAction={handleSharedTrackAction}
      />

      {/* [untitled] FloatingPlayer */}
      <BeatsMiniPlayer
        hasBottomNav={false}
        onExpand={() => {
          const playingTrack = tracks.find(
            (t) => `beat-${t.id}-${t.active_version?.id || "none"}` === currentSample?.id
          );
          if (playingTrack) setExpandedTrack(playingTrack);
        }}
      />

      {slug && (
        <BeatExpandablePlayer
          open={Boolean(expandedTrack)}
          onClose={() => setExpandedTrack(null)}
          track={expandedTrack}
          projectTitle={data.title}
          projectMeta={{
            projectId: data.id,
            projectTitle: data.title,
            coverUrl: sharedCoverUrl,
            coverFinish: data.cover_finish,
          }}
          allTracks={tracks}
          onSelectTrack={(t) => setExpandedTrack(t)}
          shareMode={{
            slug,
            shareToken,
            allowDownloads: Boolean(data.allow_downloads),
            allowGuestComments: Boolean(data.allow_guest_comments),
          }}
        />
      )}
    </div>
  );
}
