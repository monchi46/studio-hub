import React from "react";

/** GIF preset del gato (/mascot/*.gif): entero y sin girar como un disco. */
const isMascotCover = (url: string) => /\/mascot\/[^/]+\.gif($|\?)/.test(url);

export interface FloatingPlayerProps {
  coverUrl: string;
  trackTitle: string;
  projectTitle: string;
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  peaks?: number[];
  onTogglePlay: () => void;
  onSeek: (ratio: number) => void;
  onPrev?: () => void;
  onNext?: () => void;
  onTitleClick?: () => void;
}

const DEFAULT_PEAKS = [
  28, 54, 82, 45, 92, 64, 38, 76, 88, 52, 30, 68, 95, 48, 22, 42, 35, 28, 20, 30, 18, 24, 16, 20,
];

const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
};

export const FloatingPlayer: React.FC<FloatingPlayerProps> = ({
  coverUrl,
  trackTitle,
  projectTitle,
  currentTimeSec,
  durationSec,
  isPlaying,
  isBuffering = false,
  peaks = DEFAULT_PEAKS,
  onTogglePlay,
  onSeek,
  onPrev,
  onNext,
  onTitleClick,
}) => {
  const progress = durationSec > 0 ? Math.min(1, Math.max(0, currentTimeSec / durationSec)) : 0;

  return (
    <div
      className="yt-floating-player"
      style={{
        height: 60,
        maxWidth: "calc(100vw - 20px)",
        padding: "0 16px 0 10px",
        borderRadius: 999,
        background: "rgba(34, 34, 34, 0.94)",
        backdropFilter: "blur(18px)",
        border: "1px solid rgba(255, 255, 255, 0.1)",
        boxShadow: "0 14px 36px rgba(0, 0, 0, 0.55)",
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        color: "#fff",
        fontFamily: "var(--font-sans)",
      }}
    >
      <button
        type="button"
        onClick={onTitleClick}
        disabled={!onTitleClick}
        title={onTitleClick ? "Abrir reproductor y comentarios" : undefined}
        aria-label={onTitleClick ? `Abrir reproductor: ${trackTitle}` : trackTitle}
        className="yt-floating-head"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          minWidth: 0,
          cursor: onTitleClick ? "pointer" : "default",
          background: "none",
          border: "none",
          color: "inherit",
          font: "inherit",
          textAlign: "left",
          padding: 0,
        }}
      >
        <img
          src={coverUrl}
          alt=""
          style={{
            width: 40,
            height: 40,
            borderRadius: 999,
            objectFit: isMascotCover(coverUrl) ? "contain" : "cover",
            imageRendering: isMascotCover(coverUrl) ? "pixelated" : undefined,
            background: isMascotCover(coverUrl) ? "#000000" : undefined,
            flexShrink: 0,
            animation: isMascotCover(coverUrl)
              ? undefined
              : "untitledSpinDisc 9s linear infinite",
            animationPlayState: isPlaying ? "running" : "paused",
          }}
        />

        <div
          className="yt-floating-title"
          style={{ minWidth: 84, maxWidth: 160, overflow: "hidden" }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 500,
              lineHeight: "16px",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {trackTitle}
          </div>
          <div
            style={{
              fontSize: 11,
              color: "#8c8c8c",
              lineHeight: "15px",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {projectTitle}
          </div>
        </div>
      </button>

      <div
        className="yt-floating-wave"
        role="slider"
        tabIndex={0}
        aria-label="Posición de reproducción"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationSec)}
        aria-valuenow={Math.round(currentTimeSec)}
        aria-valuetext={`${fmtTime(currentTimeSec)} de ${fmtTime(durationSec)}`}
        onPointerDown={(e) => {
          // Arrastrar para buscar, igual que en el reproductor expandido;
          // touch-action none para que el dedo no haga scroll de la lista
          e.currentTarget.setPointerCapture(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          onSeek(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const rect = e.currentTarget.getBoundingClientRect();
          onSeek(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
        }}
        onKeyDown={(e) => {
          if (durationSec <= 0) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            onSeek(Math.min(1, (currentTimeSec + 5) / durationSec));
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            onSeek(Math.max(0, (currentTimeSec - 5) / durationSec));
          }
        }}
        style={{
          width: 136,
          height: 32,
          display: "flex",
          alignItems: "center",
          gap: 2,
          position: "relative",
          cursor: "pointer",
          flexShrink: 1,
          touchAction: "none",
        }}
      >
        {peaks.map((h, i) => (
          <div
            key={i}
            style={{
              flex: 1,
              height: `${Math.max(16, Math.min(100, h))}%`,
              borderRadius: 2,
              background: i / peaks.length <= progress ? "#d4d4d4" : "#555",
            }}
          />
        ))}
        <div
          style={{
            position: "absolute",
            top: 2,
            bottom: 2,
            left: `${progress * 100}%`,
            width: 2,
            background: "var(--untitled-yellow, #f5c518)",
            borderRadius: 2,
            pointerEvents: "none",
          }}
        />
      </div>

      <div
        className="hidden sm:block"
        style={{
          fontFamily: "var(--font-sans)",
          fontVariantNumeric: "tabular-nums",
          fontSize: 11,
          color: "#d4d4d4",
          whiteSpace: "nowrap",
        }}
      >
        {fmtTime(currentTimeSec)} / {fmtTime(durationSec)}
      </div>

      <div className="yt-floating-controls" style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        {onPrev && (
          <button
            type="button"
            onClick={onPrev}
            aria-label="Anterior"
            style={{
              background: "none",
              border: "none",
              color: "#e5e5e5",
              cursor: "pointer",
              fontSize: 14,
              padding: "4px",
            }}
          >
            ⏮
          </button>
        )}
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? "Pausar" : "Reproducir"}
          style={{
            width: 34,
            height: 34,
            borderRadius: 999,
            background: "rgba(255,255,255,0.12)",
            border: "none",
            color: "#fff",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 13,
          }}
        >
          {isBuffering ? "…" : isPlaying ? "❚❚" : "▶"}
        </button>
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            aria-label="Siguiente"
            style={{
              background: "none",
              border: "none",
              color: "#e5e5e5",
              cursor: "pointer",
              fontSize: 14,
              padding: "4px",
            }}
          >
            ⏭
          </button>
        )}
      </div>
    </div>
  );
};
