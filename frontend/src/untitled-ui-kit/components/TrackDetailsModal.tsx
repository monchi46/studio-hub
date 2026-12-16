import React from "react";

export interface TrackDetailsModalProps {
  open: boolean;
  title: string;
  durationLabel: string;
  musicalKey?: string;
  bpmLabel?: string;
  filename?: string;
  coverUrl?: string;
  accessLabel?: string;
  readOnly?: boolean;
  allowExport?: boolean;
  hasOriginalExport?: boolean;
  commentCount?: number;
  versionNumber?: number;
  onClose: () => void;
  onAction?: (action: string) => void;
}

export const TrackDetailsModal: React.FC<TrackDetailsModalProps> = ({
  open,
  title,
  durationLabel,
  musicalKey,
  bpmLabel,
  filename = "track.mp3",
  coverUrl,
  accessLabel = "Private",
  readOnly = false,
  allowExport = true,
  hasOriginalExport = false,
  commentCount,
  versionNumber,
  onClose,
  onAction,
}) => {
  if (!open) return null;

  const rowStyle: React.CSSProperties = {
    width: "100%",
    padding: "12px 14px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    fontSize: 13,
    fontWeight: 500,
    background: "transparent",
    color: "inherit",
    border: "none",
    borderBottom: "1px solid var(--untitled-border-subtle)",
    cursor: "pointer",
    textAlign: "left",
  };

  const metaParts = [durationLabel, bpmLabel, musicalKey].filter(Boolean);

  const primaryActions = readOnly
    ? ["Comments", "Add to queue"]
    : ["Notes", "Comments", "Replace audio", "Split stems", "Add to queue"];

  const secondaryActions = readOnly
    ? allowExport
      ? hasOriginalExport
        ? ["Export", "Export Original"]
        : ["Export"]
      : []
    : [
        ...(allowExport
          ? hasOriginalExport
            ? ["Export", "Export Original"]
            : ["Export"]
          : []),
        "Move",
        "Duplicate",
      ];

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(0,0,0,0.62)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "var(--font-sans)",
      }}
    >
      <div
        className="yt-track-modal grid grid-cols-1 md:grid-cols-[260px_1fr]"
        style={{
          width: "100%",
          maxWidth: 700,
          maxHeight: "calc(100dvh - 32px)",
          background: "var(--untitled-bg-primary)",
          color: "var(--untitled-label-primary)",
          border: "1px solid var(--untitled-border-subtle)",
          borderRadius: 20,
          boxShadow: "0 32px 64px rgba(0,0,0,0.7)",
          overflowY: "auto",
          overscrollBehavior: "contain",
        }}
      >
        <div
          className="border-b md:border-b-0 md:border-r"
          style={{
            padding: 20,
            borderColor: "var(--untitled-border-subtle)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
          }}
        >
          <div style={{ width: "100%", display: "flex", justifyContent: "flex-start" }}>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="yt-modal-close"
              style={{
                width: 32,
                height: 32,
                borderRadius: 999,
                background: "var(--untitled-bg-surface)",
                color: "var(--untitled-label-primary)",
                border: "none",
                cursor: "pointer",
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
            </button>
          </div>

          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              style={{
                width: 112,
                height: 112,
                borderRadius: 14,
                objectFit: "cover",
                marginTop: 14,
                boxShadow: "0 12px 28px rgba(0,0,0,0.35)",
              }}
            />
          )}

          <div
            style={{
              marginTop: coverUrl ? 18 : 28,
              fontSize: 19,
              fontWeight: 500,
              wordBreak: "break-word",
            }}
          >
            {title}
          </div>
          <div style={{ marginTop: 4, fontSize: 12, color: "var(--untitled-label-secondary)" }}>
            {metaParts.join(" · ")}
            {versionNumber ? ` · v${versionNumber}` : ""}
          </div>
          <div
            style={{
              marginTop: 18,
              fontFamily: "var(--font-sans)",
              fontVariantNumeric: "tabular-nums",
              fontSize: 11,
              color: "var(--untitled-label-secondary)",
              wordBreak: "break-all",
            }}
          >
            {filename}
          </div>
        </div>

        <div style={{ padding: 22, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 20, fontWeight: 500 }}>Details</div>

          <div
            style={{
              background: "var(--untitled-bg-surface)",
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              className="yt-track-row"
              style={{ ...rowStyle, borderBottom: "none" }}
              onClick={() => onAction?.("share")}
            >
              <span>Share</span>
              <span style={{ color: "var(--untitled-label-secondary)", fontSize: 12 }}>
                {accessLabel} ›
              </span>
            </button>
          </div>

          <div
            style={{
              background: "var(--untitled-bg-surface)",
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            {primaryActions.map((label, i, arr) => (
              <button
                key={label}
                type="button"
                className="yt-track-row"
                style={{
                  ...rowStyle,
                  borderBottom: i === arr.length - 1 ? "none" : rowStyle.borderBottom,
                }}
                onClick={() => onAction?.(label)}
              >
                <span>
                  {label === "Split stems" ? "Split stems / Pioneer DJ" : label}
                </span>
                {label === "Comments" && commentCount != null && (
                  <span style={{ color: "var(--untitled-label-secondary)", fontSize: 12 }}>
                    {commentCount} ›
                  </span>
                )}
              </button>
            ))}
          </div>

          {secondaryActions.length > 0 && (
            <div
              style={{
                background: "var(--untitled-bg-surface)",
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              {secondaryActions.map((label, i, arr) => (
                <button
                  key={label}
                  type="button"
                  className="yt-track-row"
                  style={{
                    ...rowStyle,
                    borderBottom: i === arr.length - 1 ? "none" : rowStyle.borderBottom,
                  }}
                  onClick={() => onAction?.(label)}
                >
                  <span>
                    {label === "Export"
                      ? "Export MP3"
                      : label === "Move"
                        ? "Editar beat · tags, BPM, key, Instagram"
                        : label === "Duplicate"
                          ? "Create 9:16 Visual"
                          : label}
                  </span>
                </button>
              ))}
            </div>
          )}

          {!readOnly && (
            <div
              style={{
                background: "var(--untitled-bg-surface)",
                borderRadius: 12,
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                className="yt-track-row"
                style={{ ...rowStyle, borderBottom: "none", color: "var(--untitled-red)" }}
                onClick={() => onAction?.("delete")}
              >
                <span>Delete</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
