import { useMemo } from "react";
import { createPortal } from "react-dom";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { FloatingPlayer } from "../../untitled-ui-kit";
import { resolveBeatCoverUrl } from "./mascotCovers";

interface BeatsMiniPlayerProps {
  hasBottomNav?: boolean;
  onExpand?: () => void;
}

export function BeatsMiniPlayer({ hasBottomNav = true, onExpand }: BeatsMiniPlayerProps) {
  const {
    currentSample,
    beatMeta,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    togglePlayPause,
    seekTo,
    playPrev,
    playNext,
  } = useGlobalPlayer();

  const normalizedPeaks = useMemo(() => {
    if (!currentSample) return undefined;
    const targetCount = 28;
    const raw = Array.isArray(currentSample.peaks)
      ? currentSample.peaks.map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0.35))
      : [];

    if (raw.length === 0) {
      return Array.from({ length: targetCount }, (_, i) => {
        const seed = (currentSample.id.charCodeAt(i % currentSample.id.length) || 37) + i * 17;
        return 24 + ((seed * 13) % 68);
      });
    }

    const resampled: number[] = [];
    const step = raw.length / targetCount;
    for (let i = 0; i < targetCount; i++) {
      const start = Math.floor(i * step);
      const end = Math.max(start + 1, Math.floor((i + 1) * step));
      let peak = 0;
      for (let j = start; j < end && j < raw.length; j++) {
        if (raw[j] > peak) peak = raw[j];
      }
      resampled.push(peak);
    }
    const maxVal = Math.max(0.01, ...resampled);
    return resampled.map((v) => Math.max(18, Math.min(96, Math.round((v / maxVal) * 95))));
  }, [currentSample]);

  if (!currentSample || !currentSample.id.startsWith("beat-")) {
    return null;
  }

  const totalDur = duration > 0 ? duration : (currentSample.duration_ms || 0) / 1000;
  const projectTitle = beatMeta?.projectTitle || currentSample.pack_name || "untitled project";
  const verLabel = beatMeta?.versionNumber
    ? ` · v${beatMeta.versionNumber}`
    : currentSample.tags[0]
      ? ` · ${currentSample.tags[0]}`
      : "";
  const coverUrl = resolveBeatCoverUrl({
    cover_url: beatMeta?.coverUrl,
    cover_finish: beatMeta?.coverFinish,
    seed: beatMeta?.projectId || projectTitle,
  });

  // Portal a <body>: el reproductor es fixed y no puede vivir dentro de
  // la raíz de Beats (.yt-enter), porque su animación de entrada deja un
  // transform en el ancestro y el fixed se ancla a ese ancestro en vez
  // de al viewport (en iPhone quedaba 47px más bajo, tapado por la nav).
  return createPortal(
    <div
      className={`beats-mini-player ${
        hasBottomNav ? "beats-mini-player--with-nav" : "beats-mini-player--no-nav"
      }`}
    >
      <FloatingPlayer
        coverUrl={coverUrl}
        trackTitle={currentSample.filename}
        projectTitle={`${projectTitle}${verLabel}`}
        currentTimeSec={currentTime}
        durationSec={totalDur}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        peaks={normalizedPeaks}
        onTogglePlay={togglePlayPause}
        onSeek={(ratio) => {
          if (totalDur > 0) seekTo(ratio * totalDur);
        }}
        onPrev={playPrev}
        onNext={playNext}
        onTitleClick={onExpand}
      />
    </div>,
    document.body,
  );
}
