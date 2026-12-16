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

/** Iconos SVG del transporte (antes glifos emoji, azules en iOS). */
const SkipBackIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M6 5h2v14H6zM20 5.8v12.4c0 .8-.9 1.3-1.6.9L9.6 13a1.15 1.15 0 0 1 0-2L18.4 4.9c.7-.4 1.6.1 1.6.9Z" />
  </svg>
);
const SkipForwardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M16 5h2v14h-2zM4 5.8v12.4c0 .8.9 1.3 1.6.9l8.8-6.1a1.15 1.15 0 0 0 0-2L5.6 4.9C4.9 4.5 4 5 4 5.8Z" />
  </svg>
);
const PlayIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M8 5.5v13c0 .8.9 1.3 1.6.9l10-6.5a1.15 1.15 0 0 0 0-1.8l-10-6.5C8.9 4.2 8 4.7 8 5.5Z" />
  </svg>
);
const PauseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z" />
  </svg>
);
const BufferingIcon = () => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    aria-hidden="true"
    style={{ animation: "untitledSpinDisc 0.9s linear infinite" }}
  >
    <path d="M12 3a9 9 0 1 0 9 9" />
  </svg>
);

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
          className="yt-floating-playhead"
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
            className="yt-floating-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              background: "none",
              border: "none",
              color: "#e5e5e5",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              flexShrink: 0,
            }}
          >
            <SkipBackIcon />
          </button>
        )}
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? "Pausar" : "Reproducir"}
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            background: "#f5f5f5",
            border: "none",
            color: "#111",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            flexShrink: 0,
          }}
        >
          {isBuffering ? <BufferingIcon /> : isPlaying ? <PauseIcon /> : <PlayIcon />}
        </button>
        {onNext && (
          <button
            type="button"
            onClick={onNext}
            aria-label="Siguiente"
            className="yt-floating-btn"
            style={{
              width: 44,
              height: 44,
              borderRadius: 999,
              background: "none",
              border: "none",
              color: "#e5e5e5",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              flexShrink: 0,
            }}
          >
            <SkipForwardIcon />
          </button>
        )}
      </div>
    </div>
  );
};
