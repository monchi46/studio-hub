import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Loader2, Lock, MessageSquare, Pause, Play } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import {
  fetchSharedProject,
  getSharedVersionDownloadUrl,
  unlockSharedProject,
} from "../../lib/api";
import type { BeatTrack, SharedProjectResponse } from "../../lib/types";
import { BeatExpandablePlayer, beatTrackToSampleItem } from "./BeatExpandablePlayer";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";
import { DownloadBeatMenu } from "./DownloadBeatMenu";
import { finishFor, projectInitials } from "./coverFinishes";
import { useBeatsTheme } from "./theme";

export default function BeatsSharedPage() {
  const { slug } = useParams<{ slug: string }>();
  const [theme] = useBeatsTheme();
  const { currentSample, isPlaying, isBuffering, playSample, togglePlayPause } = useGlobalPlayer();

  const [shareToken, setShareToken] = useState<string | null>(() =>
    slug ? sessionStorage.getItem(`beats_share_${slug}`) : null
  );
  const [data, setData] = useState<SharedProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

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
        const res = await fetchSharedProject(slug, tok);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo cargar el enlace compartido");
      } finally {
        setLoading(false);
      }
    },
    [slug, shareToken]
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

  function handlePlayTrack(track: BeatTrack) {
    if (!data?.tracks) return;
    const ver = track.active_version;
    if (!ver?.stream_url || ver.status === "processing") return;
    const sample = beatTrackToSampleItem(track, data.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const queue = data.tracks
        .filter((t) => t.active_version?.stream_url && t.active_version?.status !== "processing")
        .map((t) => beatTrackToSampleItem(t, data.title));
      void playSample(sample, queue, {
        projectId: data.id,
        projectTitle: data.title,
        coverUrl: data.cover_url,
        coverFinish: data.cover_finish,
        versionNumber: ver.version_number,
      });
    }
  }

  if (loading) {
    return (
      <div className="beats-theme min-h-screen px-4 py-12" data-beats-theme={theme}>
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="beats-card h-40 w-full animate-pulse" style={{ backgroundColor: "var(--beats-mist)" }} />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="beats-theme min-h-screen px-4 py-12" data-beats-theme={theme}>
        <div className="mx-auto max-w-xl rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-700">
          {error || "Enlace compartido no disponible"}
        </div>
      </div>
    );
  }

  const finish = finishFor(data.id || data.title, data.cover_finish);

  if (data.requires_password) {
    return (
      <div className="beats-theme min-h-screen px-4 py-16" data-beats-theme={theme}>
        <div
          className="beats-card mx-auto max-w-md space-y-5 p-8 text-center shadow-sm"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <div
            className="beats-card mx-auto flex h-24 w-24 items-center justify-center overflow-hidden"
            style={data.cover_url ? undefined : { backgroundColor: finish.bg, color: finish.fg }}
          >
            {data.cover_url ? (
              <img src={data.cover_url} alt={data.title} className="h-full w-full object-cover" />
            ) : (
              <Lock className="h-8 w-8" />
            )}
          </div>
          <div>
            <h1 className="text-[24px] font-bold text-[var(--beats-ink)]">{data.title}</h1>
            <p className="mt-1 text-sm text-[var(--beats-slate)]">
              Proyecto privado de {data.owner_username}. Introduce la contraseña.
            </p>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3">
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Contraseña"
              className="w-full rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-center text-sm text-[var(--beats-ink)] focus:outline-none"
            />
            <button type="submit" disabled={unlocking} className="beats-btn-blue w-full">
              {unlocking ? "Comprobando..." : "Desbloquear"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const tracks = data.tracks ?? [];

  return (
    <div className="beats-theme min-h-screen pb-28" data-beats-theme={theme}>
      <main>
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 pb-10 pt-12 sm:flex-row sm:items-end sm:px-6">
          <div
            className="beats-card h-40 w-40 shrink-0 overflow-hidden"
            style={data.cover_url ? undefined : { backgroundColor: finish.bg, color: finish.fg }}
          >
            {data.cover_url ? (
              <img src={data.cover_url} alt={data.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <span className="text-[36px] font-bold opacity-70">{projectInitials(data.title)}</span>
              </div>
            )}
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--beats-accent)]">
              {data.owner_username}
            </p>
            <h1 className="mt-1 text-[36px] font-bold tracking-tight text-[var(--beats-ink)]">
              {data.title}
            </h1>
            {data.description && (
              <p className="mt-2 text-[15px] text-[var(--beats-slate)]">{data.description}</p>
            )}
          </div>
        </div>

        <section className="min-h-[45vh] py-10" style={{ backgroundColor: "var(--beats-mist)" }}>
          <div className="mx-auto max-w-4xl px-4 sm:px-6">
            <div
              className="beats-card divide-y divide-[var(--beats-hairline)]/40 overflow-hidden"
              style={{ backgroundColor: "var(--beats-canvas)" }}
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
                    className="flex cursor-pointer items-center justify-between gap-3 px-5 py-4 hover:bg-[var(--beats-mist)]/60"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span className="w-5 text-center text-xs text-[var(--beats-steel)] tabular-nums">
                        {idx + 1}
                      </span>
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          isCurrent
                            ? "bg-[var(--beats-accent)] text-white"
                            : "bg-[var(--beats-mist)] text-[var(--beats-ink)]"
                        }`}
                      >
                        {rowBuffering ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : rowPlaying ? (
                          <Pause className="h-4 w-4" />
                        ) : (
                          <Play className="h-4 w-4 translate-x-[1px]" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold text-[var(--beats-ink)]">
                          {track.title}
                        </p>
                        <p className="text-xs text-[var(--beats-slate)]">
                          {track.bpm ? `${track.bpm} BPM` : ""}
                          {track.musical_key ? ` · ${track.musical_key}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setExpandedTrack(track)}
                        className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-[var(--beats-slate)] hover:bg-[var(--beats-mist)]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>{track.comment_count}</span>
                      </button>
                      {(data.allow_downloads && slug && ver && (!ver.status || ver.status === "ready") && (ver.stream_url || ver.drive_file_id)) && (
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
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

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
            coverUrl: data.cover_url,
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
