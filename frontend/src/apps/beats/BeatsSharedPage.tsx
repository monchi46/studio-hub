import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Disc, Download, Lock, MessageSquare, Pause, Play } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import {
  AlertBanner,
  BpmBadge,
  Button,
  KeyBadge,
  Skeleton,
  SurfaceCard,
} from "../../core/ui";
import {
  fetchSharedProject,
  getSharedVersionDownloadUrl,
  unlockSharedProject,
} from "../../lib/api";
import type { BeatTrack, SharedProjectResponse } from "../../lib/types";
import { BeatExpandablePlayer, beatTrackToSampleItem } from "./BeatExpandablePlayer";
import { resolveCoverGradient } from "./coverFinishes";

export default function BeatsSharedPage() {
  const { slug } = useParams<{ slug: string }>();
  const { currentSample, isPlaying, playSample, togglePlayPause } = useGlobalPlayer();

  const [shareToken, setShareToken] = useState<string | null>(() =>
    slug ? sessionStorage.getItem(`beats_share_${slug}`) : null
  );
  const [data, setData] = useState<SharedProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [expandedTrack, setExpandedTrack] = useState<BeatTrack | null>(null);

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
    const sample = beatTrackToSampleItem(track, data.title);
    if (currentSample?.id === sample.id) {
      togglePlayPause();
    } else {
      const queue = data.tracks.map((t) => beatTrackToSampleItem(t, data.title));
      void playSample(sample, queue);
    }
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8 sm:px-6">
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </main>
    );
  }

  if (!data) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <AlertBanner tone="error">{error || "Enlace compartido no disponible"}</AlertBanner>
      </main>
    );
  }

  if (data.requires_password) {
    return (
      <main className="mx-auto max-w-md px-4 py-14 sm:px-6">
        <SurfaceCard padding="md" className="space-y-4 text-center">
          <div
            className="mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)]"
            style={
              data.cover_url
                ? undefined
                : { background: resolveCoverGradient(data.cover_finish, data.title) }
            }
          >
            {data.cover_url ? (
              <img src={data.cover_url} alt={data.title} className="h-full w-full object-cover" />
            ) : (
              <Lock className="h-8 w-8 text-white/70" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[var(--text-primary)]">{data.title}</h1>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Proyecto privado de {data.owner_username}. Introduce la contraseña para escuchar.
            </p>
          </div>
          {error && <AlertBanner tone="error">{error}</AlertBanner>}
          <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3">
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Contraseña del proyecto"
              className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-center text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <Button type="submit" variant="primary" className="w-full" loading={unlocking}>
              Desbloquear
            </Button>
          </form>
        </SurfaceCard>
      </main>
    );
  }

  const tracks = data.tracks ?? [];

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <SurfaceCard padding="md" className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div
          className="h-32 w-32 shrink-0 overflow-hidden rounded-xl border border-[var(--border-subtle)]"
          style={
            data.cover_url
              ? undefined
              : { background: resolveCoverGradient(data.cover_finish, data.id || data.title) }
          }
        >
          {data.cover_url ? (
            <img src={data.cover_url} alt={data.title} className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-black/20">
              <Disc className="h-10 w-10 text-white/40" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--accent)]">
            {data.owner_username}
          </p>
          <h1 className="mt-1 truncate text-2xl font-semibold text-[var(--text-primary)]">
            {data.title}
          </h1>
          {data.description && (
            <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{data.description}</p>
          )}
        </div>
      </SurfaceCard>

      <SurfaceCard padding="none" className="mt-5 overflow-hidden">
        <div className="divide-y divide-[var(--border-subtle)]">
          {tracks.map((track) => {
            const ver = track.active_version;
            const sampleId = `beat-${track.id}-${ver?.id || "none"}`;
            const isCurrent = currentSample?.id === sampleId;
            const rowPlaying = isCurrent && isPlaying;
            const dlUrl =
              data.allow_downloads && ver?.drive_file_id && slug
                ? getSharedVersionDownloadUrl(slug, ver.id, shareToken)
                : null;

            return (
              <div
                key={track.id}
                onClick={() => handlePlayTrack(track)}
                className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 text-xs transition-colors ${
                  isCurrent ? "bg-amber-500/[0.08]" : "hover:bg-white/[0.03]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                      isCurrent
                        ? "border-amber-500/40 bg-amber-500/15 text-[var(--accent)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {rowPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[1px]" />}
                  </span>
                  <div className="min-w-0">
                    <p className={`truncate font-medium ${isCurrent ? "text-[var(--accent)]" : "text-[var(--text-primary)]"}`}>
                      {track.title}
                    </p>
                    <div className="mt-0.5 flex items-center gap-2">
                      <BpmBadge bpm={track.bpm} />
                      <KeyBadge musicalKey={track.musical_key} />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setExpandedTrack(track)}
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--accent)]"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span className="font-mono">{track.comment_count}</span>
                  </button>
                  {dlUrl && (
                    <a
                      href={dlUrl}
                      download={ver?.original_filename || track.title}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-white/[0.06] hover:text-[var(--accent)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </SurfaceCard>

      {slug && (
        <BeatExpandablePlayer
          open={Boolean(expandedTrack)}
          onClose={() => setExpandedTrack(null)}
          track={expandedTrack}
          projectTitle={data.title}
          allTracks={tracks}
          shareMode={{
            slug,
            shareToken,
            allowDownloads: Boolean(data.allow_downloads),
            allowGuestComments: Boolean(data.allow_guest_comments),
          }}
        />
      )}
    </main>
  );
}
