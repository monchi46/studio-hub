import { Disc3, Loader2, Pause, Play } from "lucide-react";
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
    togglePlayPause,
    seekTo,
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

        {/* Barra de progreso visible e interactiva */}
        <div
          role="slider"
          aria-label="Progreso del beat"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDur)}
          aria-valuenow={Math.round(currentTime)}
          onClick={handleSeekClick}
          className="mt-2.5 cursor-pointer py-1"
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
