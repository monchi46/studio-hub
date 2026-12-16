import React, { useEffect, useState } from "react";
import { WebGLVisualStudio } from "./WebGLVisualStudio";
import type { ShaderPresetId } from "../shaders/visualShaders";

/** GIF preset del gato (/mascot/*.gif): se pinta entero, sin recortar. */
const isMascotCover = (url: string) => /\/mascot\/[^/]+\.gif($|\?)/.test(url);

export interface CoverVersion {
  id: string;
  url: string;
  label?: string;
}

export interface CoverModalProps {
  open: boolean;
  covers: CoverVersion[];
  selectedId: string;
  saving?: boolean;
  onSelect: (id: string) => void;
  onCaptureNew: (blob: Blob, dataUrl: string, shader: ShaderPresetId) => void;
  onUploadFile?: (file: File) => void;
  onExport?: (url: string) => void;
  onDone?: () => void;
  onClose: () => void;
}

export const CoverModal: React.FC<CoverModalProps> = ({
  open,
  covers,
  selectedId,
  saving = false,
  onSelect,
  onCaptureNew,
  onUploadFile,
  onExport,
  onDone,
  onClose,
}) => {
  const [studioMode, setStudioMode] = useState(false);
  const [useWebcam, setUseWebcam] = useState(false);
  const [sourceImg, setSourceImg] = useState<HTMLImageElement | null>(null);

  const active = covers.find((c) => c.id === selectedId) ?? covers[0];

  // Cargar la portada seleccionada como textura opcional para los shaders WebGL cuando no se usa cámara
  useEffect(() => {
    if (!open || !active?.url) {
      setSourceImg(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => setSourceImg(img);
    img.onerror = () => setSourceImg(null);
    img.src = active.url;
  }, [open, active?.url]);

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(0,0,0,0.65)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        fontFamily: "var(--font-sans)",
      }}
    >
      <div
        className="yt-cover-modal"
        style={{
          width: "100%",
          maxWidth: 640,
          background: "var(--untitled-bg-primary)",
          color: "var(--untitled-label-primary)",
          border: "1px solid var(--untitled-border-subtle)",
          borderRadius: 20,
          boxShadow: "0 32px 64px rgba(0,0,0,0.7)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "18px 22px 10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3 style={{ fontSize: 18, fontWeight: 500, margin: 0 }}>Cover</h3>
            {studioMode && (
              <button
                type="button"
                onClick={() => setUseWebcam((w) => !w)}
                style={{
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 999,
                  background: useWebcam
                    ? "var(--untitled-label-primary)"
                    : "var(--untitled-bg-surface)",
                  color: useWebcam
                    ? "var(--untitled-bg-primary)"
                    : "var(--untitled-label-primary)",
                  border: "1px solid var(--untitled-border-subtle)",
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {useWebcam ? "● Webcam activa" : "Usar Webcam"}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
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
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
          </button>
        </div>

        <div
          style={{
            padding: "10px 22px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 18,
            minHeight: 360,
          }}
        >
          {/* Vertical ScrollPicker (48 featured covers + user covers + captures) */}
          <div
            style={{
              width: 52,
              height: 332,
              overflowY: "auto",
              overscrollBehavior: "contain",
              WebkitOverflowScrolling: "touch",
              display: "flex",
              flexDirection: "column",
              gap: 6,
              paddingRight: 2,
              flexShrink: 0,
              WebkitMaskImage:
                "linear-gradient(to bottom, transparent 0, black 36px, black calc(100% - 36px), transparent 100%)",
              maskImage:
                "linear-gradient(to bottom, transparent 0, black 36px, black calc(100% - 36px), transparent 100%)",
            }}
          >
            <div style={{ height: 18, flexShrink: 0 }} />
            {covers.map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.label || "Cover"}
                onClick={() => {
                  setStudioMode(false);
                  onSelect(c.id);
                }}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  overflow: "hidden",
                  flexShrink: 0,
                  padding: 0,
                  border:
                    c.id === active?.id
                      ? "2px solid var(--untitled-label-primary)"
                      : "1px solid var(--untitled-border-subtle)",
                  cursor: "pointer",
                  background: isMascotCover(c.url) ? "#000000" : "var(--untitled-bg-surface)",
                }}
              >
                <img
                  src={c.url}
                  alt=""
                  loading="lazy"
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: isMascotCover(c.url) ? "contain" : "cover",
                    imageRendering: isMascotCover(c.url) ? "pixelated" : undefined,
                    display: "block",
                  }}
                />
              </button>
            ))}
            <div style={{ height: 18, flexShrink: 0 }} />
          </div>

          <div
            style={{
              width: "min(332px, calc(100vw - 130px))",
              aspectRatio: "1 / 1",
              borderRadius: 16,
              overflow: "hidden",
              background:
                active && isMascotCover(active.url) ? "#000000" : "var(--untitled-bg-surface)",
              flexShrink: 0,
            }}
          >
            {studioMode ? (
              <WebGLVisualStudio
                useWebcam={useWebcam}
                sourceElement={useWebcam ? null : sourceImg}
                onCapture={(blob, dataUrl, shader) => {
                  onCaptureNew(blob, dataUrl, shader);
                  setStudioMode(false);
                }}
                onClose={() => setStudioMode(false)}
              />
            ) : (
              active && (
                <img
                  src={active.url}
                  alt=""
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: isMascotCover(active.url) ? "contain" : "cover",
                    imageRendering: isMascotCover(active.url) ? "pixelated" : undefined,
                    display: "block",
                  }}
                />
              )
            )}
          </div>
        </div>

        <div
          style={{
            padding: "14px 22px",
            borderTop: "1px solid var(--untitled-border-subtle)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <label
              style={{
                height: 36,
                padding: "0 14px",
                borderRadius: 10,
                background: "var(--untitled-bg-surface)",
                display: "inline-flex",
                alignItems: "center",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Upload
              <input
                type="file"
                accept="image/*,.gif"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f && onUploadFile) onUploadFile(f);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => setStudioMode((s) => !s)}
              style={{
                height: 36,
                padding: "0 14px",
                borderRadius: 10,
                background: "var(--untitled-bg-surface)",
                color: "var(--untitled-label-primary)",
                border: "none",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              {studioMode ? "Preview" : "Camera / Shaders"}
            </button>
            {active && onExport && (
              <button
                type="button"
                onClick={() => onExport(active.url)}
                style={{
                  height: 36,
                  padding: "0 14px",
                  borderRadius: 10,
                  background: "var(--untitled-bg-surface)",
                  color: "var(--untitled-label-primary)",
                  border: "none",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                Export
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => {
              if (onDone) onDone();
              else onClose();
            }}
            style={{
              height: 36,
              padding: "0 16px",
              borderRadius: 10,
              background: "var(--untitled-label-primary)",
              color: "var(--untitled-bg-primary)",
              border: "none",
              fontSize: 13,
              fontWeight: 500,
              cursor: saving ? "wait" : "pointer",
              opacity: saving ? 0.65 : 1,
            }}
          >
            {saving ? "Saving…" : "Done"}
          </button>
        </div>
      </div>
    </div>
  );
};
