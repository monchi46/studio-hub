import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download } from "lucide-react";

interface DownloadBeatMenuProps {
  trackTitle: string;
  originalFilename?: string | null;
  mp3Url?: string | null;
  originalUrl?: string | null;
  variant?: "icon" | "pill" | "dark-pill" | "dark-icon";
  align?: "left" | "right";
}

export function DownloadBeatMenu({
  trackTitle,
  originalFilename,
  mp3Url,
  originalUrl,
  variant = "icon",
  align = "right",
}: DownloadBeatMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!mp3Url && !originalUrl) return null;

  const baseName = (originalFilename || trackTitle || "beat").replace(/\.[^.]+$/, "");
  const origExt = originalFilename?.split(".").pop()?.toUpperCase() || "ORIGINAL";

  const isDark = variant === "dark-pill" || variant === "dark-icon";
  const isPill = variant === "pill" || variant === "dark-pill";

  return (
    <div ref={rootRef} className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Descargar beat"
        aria-label="Descargar beat"
        aria-expanded={open}
        className={
          variant === "dark-pill"
            ? "inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full border border-white/20 px-4 py-2 text-xs font-medium text-white hover:bg-white/10 md:min-h-0"
            : variant === "dark-icon"
              ? "flex h-11 w-11 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white md:h-9 md:w-9"
              : variant === "pill"
                ? "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-[var(--beats-hairline)] px-4 py-2 text-xs font-medium text-[var(--beats-ink)] hover:bg-[var(--beats-mist)] md:min-h-0"
                : "flex h-11 w-11 items-center justify-center rounded-full text-[var(--beats-slate)] hover:bg-[var(--beats-mist)] hover:text-[var(--beats-ink)] md:h-8 md:w-8"
        }
      >
        <Download className={variant === "dark-icon" ? "h-4 w-4" : "h-3.5 w-3.5"} />
        {isPill && (
          <>
            <span>Descargar</span>
            <ChevronDown className="h-3 w-3 opacity-70" />
          </>
        )}
      </button>

      {open && (
        <div
          className={`absolute bottom-full z-50 mb-2 min-w-[196px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border p-1 shadow-xl backdrop-blur-xl ${
            align === "left" ? "left-0" : "right-0"
          } ${
            isDark
              ? "border-white/15 bg-[#18181b]/95 text-white"
              : "border-[var(--beats-hairline)] bg-[var(--beats-surface)] text-[var(--beats-ink)]"
          }`}
        >
          <p
            className={`px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${
              isDark ? "text-white/45" : "text-[var(--beats-steel)]"
            }`}
          >
            Elegir formato
          </p>

          {mp3Url && (
            <a
              href={mp3Url}
              download={`${baseName}.mp3`}
              onClick={() => setOpen(false)}
              className={`flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors md:min-h-0 ${
                isDark ? "hover:bg-white/10" : "hover:bg-[var(--beats-mist)]"
              }`}
            >
              <span>MP3 (320 kbps)</span>
              <span
                className={`rounded px-1.5 py-0.5 font-sans tabular-nums text-[10px] ${
                  isDark ? "bg-white/10 text-white/75" : "bg-[var(--beats-mist)] text-[var(--beats-slate)]"
                }`}
              >
                MP3
              </span>
            </a>
          )}

          {originalUrl && (
            <a
              href={originalUrl}
              download={originalFilename || trackTitle}
              onClick={() => setOpen(false)}
              className={`flex min-h-[44px] items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors md:min-h-0 ${
                isDark ? "hover:bg-white/10" : "hover:bg-[var(--beats-mist)]"
              }`}
            >
              <span>Calidad original</span>
              <span
                className={`rounded px-1.5 py-0.5 font-sans tabular-nums text-[10px] ${
                  isDark ? "bg-[var(--fill)] text-[var(--label-2)]" : "bg-[var(--beats-mist)] text-[var(--beats-ink)]"
                }`}
              >
                {origExt}
              </span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
