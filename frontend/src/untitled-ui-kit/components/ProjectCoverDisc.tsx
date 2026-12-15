import React from "react";

/** GIF preset del gato (/mascot/*.gif): se pinta entero, sin recortar. */
const isMascotCover = (url: string) => /\/mascot\/[^/]+\.gif($|\?)/.test(url);

export interface ProjectCoverDiscProps {
  coverUrl: string;
  discUrl: string;
  isPlaying?: boolean;
  size?: number;
  onClick?: () => void;
}

export const ProjectCoverDisc: React.FC<ProjectCoverDiscProps> = ({
  coverUrl,
  discUrl,
  isPlaying = false,
  size = 300,
  onClick,
}) => {
  const discSize = Math.round(size * 0.92);
  const discOffset = Math.round((size - discSize) / 2);

  return (
    <div style={{ position: "relative", width: size, height: size }}>
      <div
        style={{
          position: "absolute",
          top: discOffset,
          right: 0,
          width: discSize,
          height: discSize,
          borderRadius: 999,
          transform: isPlaying ? "translateX(46px)" : "translateX(0px)",
          transition: "transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)",
          zIndex: 1,
          pointerEvents: "none",
        }}
      >
        <img
          src={discUrl}
          alt="CD disc"
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            display: "block",
            animation: "untitledSpinDisc 7s linear infinite",
            animationPlayState: isPlaying ? "running" : "paused",
          }}
        />
      </div>

      <div
        onClick={onClick}
        style={{
          position: "relative",
          zIndex: 2,
          width: size,
          height: size,
          borderRadius: 16,
          overflow: "hidden",
          boxShadow: "0 18px 42px rgba(0, 0, 0, 0.45)",
          cursor: onClick ? "pointer" : "default",
          background: isMascotCover(coverUrl) ? "#000000" : "var(--untitled-bg-surface)",
        }}
      >
        <img
          src={coverUrl}
          alt="Project cover"
          style={{
            width: "100%",
            height: "100%",
            objectFit: isMascotCover(coverUrl) ? "contain" : "cover",
            imageRendering: isMascotCover(coverUrl) ? "pixelated" : undefined,
            display: "block",
          }}
        />
      </div>
    </div>
  );
};
