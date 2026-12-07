import { Disc3, Loader2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { finishFor, projectInitials } from "./coverFinishes";

interface BeatsMiniPlayerProps {
  hasBottomNav?: boolean;
  onExpand?: () => void;
}

function formatTimeMini(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function BeatsMiniPlayer({ hasBottomNav = true, onExpand }: BeatsMiniPlayerProps) {
  const {
    currentSample,
    beatMeta,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    volume,
    isMuted,
    togglePlayPause,
    seekTo,
    setVolume,
    toggleMute,
  } = useGlobalPlayer();

  if (!currentSample || !currentSample.id.startsWith("beat-")) {
    return null;
  }

  const totalDur = duration > 0 ? duration : (currentSample.duration_ms || 0) / 1000;
  const progressPct = totalDur > 0 ? Math.min(100, (currentTime / totalDur) * 100) : 0;
  const projectTitle = beatMeta?.projectTitle || currentSample.pack_name || "Beats";
  const finish = finishFor(beatMeta?.projectId || projectTitle, beatMeta?.coverFinish);
  const verLabel = beatMeta?.versionNumber
    ? ` · v${beatMeta.versionNumber}`
    : currentSample.tags[0]
      ? ` · ${currentSample.tags[0]}`
      : "";

  function handleSeekClick(e: React.MouseEvent<HTMLDivElement>) {
    e.stopPropagation();
    if (totalDur <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTo(ratio * totalDur);
  }

  const miniPeaks = (() => {
    const targetCount = 52;
    const raw = Array.isArray(currentSample.peaks)
      ? currentSample.peaks.map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0.3))
      : [];
    if (raw.length === 0) {
      return Array.from({ length: targetCount }, (_, i) => {
        const seed = (currentSample.id.charCodeAt(i % currentSample.id.length) || 37) + i * 17;
        return 0.22 + ((seed * 13) % 68) / 100;
      });
    }
    if (raw.length <= targetCount) return raw;
    const out: number[] = [];
    const step = raw.length / targetCount;
    for (let i = 0; i < targetCount; i++) {
      const start = Math.floor(i * step);
      const end = Math.max(start + 1, Math.floor((i + 1) * step));
      let sum = 0;
      for (let j = start; j < end && j < raw.length; j++) sum += raw[j];
      out.push(sum / (end - start));
    }
    return out;
  })();

  return (
    <div
      className={`fixed inset-x-0 z-30 px-3 ${
        hasBottomNav ? "bottom-[calc(64px+env(safe-area-inset-bottom))]" : "bottom-3"
      }`}
    >
      <div
        role={onExpand ? "button" : undefined}
        tabIndex={onExpand ? 0 : undefined}
        onClick={() => onExpand?.()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onExpand) onExpand();
        }}
        style={{ backgroundColor: "var(--beats-frost)" }}
        className={`beats-card relative mx-auto max-w-2xl overflow-hidden border border-[var(--beats-hairline)]/40 px-3.5 pb-2.5 pt-3 shadow-lg backdrop-blur-[20px] ${
          onExpand ? "cursor-pointer" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="h-10 w-10 shrink-0 overflow-hidden rounded-[10px]"
              style={
                beatMeta?.coverUrl
                  ? { backgroundColor: "var(--beats-mist)" }
                  : { backgroundColor: finish.bg, color: finish.fg }
              }
            >
              {beatMeta?.coverUrl ? (
                <img src={beatMeta.coverUrl} alt={projectTitle} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-xs font-bold">
                  {projectTitle ? projectInitials(projectTitle) : <Disc3 className="h-5 w-5" />}
                </div>
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold text-[var(--beats-ink)]">
                {currentSample.filename}
              </p>
              <p className="truncate text-[12px] text-[var(--beats-slate)]">
                {projectTitle}
                {verLabel}
                {totalDur > 0 && (
                  <span className="ml-1.5 font-mono text-[11px] tabular-nums opacity-80">
                    · {formatTimeMini(currentTime)} / {formatTimeMini(totalDur)}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div
              className="hidden items-center gap-1.5 md:flex"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted || volume === 0 ? "Activar sonido" : "Silenciar"}
                title={isMuted || volume === 0 ? "Activar sonido" : "Silenciar"}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--beats-slate)] transition-colors hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)]"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                aria-label="Volumen"
                value={isMuted ? 0 : volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="h-1.5 w-20 cursor-pointer accent-[var(--beats-accent)]"
              />
            </div>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlayPause();
              }}
              aria-label={isPlaying ? "Pausar" : "Reproducir"}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--beats-ink)] text-[var(--beats-canvas)] transition-transform active:scale-95"
            >
              {isBuffering ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5 fill-current" />
              )}
            </button>
          </div>
        </div>

        {/* Móvil: Onda interactiva en vez de línea de progreso */}
        <div
          role="slider"
          aria-label="Onda de progreso del beat"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDur)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleSeekClick}
          className="mt-2.5 flex h-7 w-full cursor-pointer items-center gap-[2px] md:hidden"
        >
          {miniPeaks.map((peak, idx) => {
            const barPct = ((idx + 0.5) / miniPeaks.length) * 100;
            const played = barPct <= progressPct;
            const hPct = Math.max(18, Math.min(100, Math.round(peak * 100)));
            return (
              <span
                key={idx}
                style={{
                  height: `${hPct}%`,
                  backgroundColor: played ? "var(--beats-accent)" : "var(--beats-control)",
                }}
                className="flex-1 rounded-full transition-colors duration-150"
              />
            );
          })}
        </div>

        {/* Desktop: Barra de progreso clásica */}
        <div
          role="slider"
          aria-label="Progreso del beat"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDur)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleSeekClick}
          className="mt-2.5 hidden cursor-pointer py-1 md:block"
        >
          <div
            className="h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--beats-control)" }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-150"
              style={{ width: `${progressPct}%`, backgroundColor: "var(--beats-accent)" }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
