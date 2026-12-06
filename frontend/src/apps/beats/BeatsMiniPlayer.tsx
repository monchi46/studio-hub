import { Disc3, Loader2, Pause, Play } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { finishFor, projectInitials } from "./coverFinishes";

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
  } = useGlobalPlayer();

  if (!currentSample || !currentSample.id.startsWith("beat-")) {
    return null;
  }

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const projectTitle = beatMeta?.projectTitle || currentSample.pack_name || "Beats";
  const finish = finishFor(beatMeta?.projectId || projectTitle, beatMeta?.coverFinish);
  const verLabel = beatMeta?.versionNumber
    ? ` · v${beatMeta.versionNumber}`
    : currentSample.tags[0]
      ? ` · ${currentSample.tags[0]}`
      : "";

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
        className={`beats-card relative mx-auto flex max-w-2xl items-center justify-between gap-3 overflow-hidden border border-[var(--beats-hairline)]/40 px-3.5 py-2.5 shadow-lg backdrop-blur-[20px] ${
          onExpand ? "cursor-pointer" : ""
        }`}
      >
        {/* Barra de progreso superior de 2px */}
        <div
          className="absolute inset-x-0 top-0 h-[2px]"
          style={{ backgroundColor: "var(--beats-control)" }}
        >
          <div
            className="h-full transition-[width] duration-150"
            style={{ width: `${progressPct}%`, backgroundColor: "var(--beats-ink)" }}
          />
        </div>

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
    </div>
  );
}
