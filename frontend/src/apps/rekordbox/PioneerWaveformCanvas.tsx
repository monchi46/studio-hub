import { useCallback, useEffect, useRef, useState } from "react";
import type { RekordboxHotCue } from "../../lib/types";

const CUE_COLORS: Record<number, { hex: string; letter: string }> = {
  1: { hex: "#28E214", letter: "A" },
  2: { hex: "#FF9614", letter: "B" },
  3: { hex: "#3296FF", letter: "C" },
  4: { hex: "#DC2828", letter: "D" },
};

interface PioneerWaveformCanvasProps {
  peaks: number[];
  durationMs: number;
  bpm: number;
  firstBeatMs: number;
  playheadMs: number;
  cues: RekordboxHotCue[];
  onSeek: (timeMs: number) => void;
}

export function PioneerWaveformCanvas({
  peaks,
  durationMs,
  bpm,
  firstBeatMs,
  playheadMs,
  cues,
  onSeek,
}: PioneerWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [viewStartMs, setViewStartMs] = useState(0);
  const dragRef = useRef<{ active: boolean; startX: number; startViewMs: number; moved: boolean }>({
    active: false,
    startX: 0,
    startViewMs: 0,
    moved: false,
  });

  const safeDuration = Math.max(1000, durationMs);
  const visibleMs = safeDuration / Math.max(1, zoom);

  // Mantener viewStartMs dentro de los límites
  const clampedStartMs = Math.max(0, Math.min(safeDuration - visibleMs, viewStartMs));

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    const cw = rect.width;
    const ch = rect.height;
    const midY = ch / 2;

    // Fondo estilo OLED Rekordbox
    ctx.fillStyle = "#090a0f";
    ctx.fillRect(0, 0, cw, ch);

    // Línea central
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(cw, midY);
    ctx.stroke();

    const startMs = clampedStartMs;
    const endMs = startMs + visibleMs;

    // 1. Beatgrid (líneas de beat y compás cada 4 beats)
    if (bpm > 20 && bpm < 260) {
      const beatMs = 60000 / bpm;
      const firstIdx = Math.floor((startMs - firstBeatMs) / beatMs);
      const lastIdx = Math.ceil((endMs - firstBeatMs) / beatMs);
      for (let i = firstIdx; i <= lastIdx; i++) {
        const tMs = firstBeatMs + i * beatMs;
        if (tMs < startMs || tMs > endMs) continue;
        const x = ((tMs - startMs) / visibleMs) * cw;
        const isBar = ((i % 4) + 4) % 4 === 0;
        ctx.strokeStyle = isBar ? "rgba(239, 68, 68, 0.45)" : "rgba(255, 255, 255, 0.12)";
        ctx.lineWidth = isBar ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, ch);
        ctx.stroke();
      }
    }

    // 2. Barras de waveform
    if (peaks.length > 0) {
      const startRatio = startMs / safeDuration;
      const endRatio = endMs / safeDuration;
      const startIdx = Math.max(0, Math.floor(startRatio * peaks.length));
      const endIdx = Math.min(peaks.length - 1, Math.ceil(endRatio * peaks.length));
      const visibleCount = Math.max(1, endIdx - startIdx + 1);
      const step = Math.max(1, Math.floor(visibleCount / cw));

      for (let px = 0; px < cw; px++) {
        const idx = startIdx + Math.floor((px / cw) * visibleCount);
        let peakVal = 0;
        for (let k = 0; k < step && idx + k < peaks.length; k++) {
          const val = peaks[idx + k] || 0;
          if (val > peakVal) peakVal = val;
        }
        const barH = Math.max(2, peakVal * (ch * 0.42));
        const tAtPx = startMs + (px / cw) * visibleMs;
        const isPlayed = tAtPx <= playheadMs;
        ctx.fillStyle = isPlayed ? "#38bdf8" : "#60a5fa";
        ctx.fillRect(px, midY - barH, 1.5, barH * 2);
      }
    }

    // 3. Marcadores Hot Cue (A, B, C, D)
    for (const cue of cues) {
      if (cue.time_ms < startMs || cue.time_ms > endMs) continue;
      const x = ((cue.time_ms - startMs) / visibleMs) * cw;
      const meta = CUE_COLORS[cue.slot] || { hex: "#facc15", letter: String(cue.slot) };

      ctx.strokeStyle = meta.hex;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ch);
      ctx.stroke();

      // Badge arriba
      ctx.fillStyle = meta.hex;
      ctx.beginPath();
      ctx.roundRect(x - 10, 4, 20, 18, 4);
      ctx.fill();

      ctx.fillStyle = "#090a0f";
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(meta.letter, x, 13);
    }

    // 4. Playhead
    if (playheadMs >= startMs && playheadMs <= endMs) {
      const px = ((playheadMs - startMs) / visibleMs) * cw;
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, ch);
      ctx.stroke();
    }

    ctx.restore();
  }, [bpm, clampedStartMs, cues, firstBeatMs, peaks, playheadMs, safeDuration, visibleMs]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [draw]);

  function handleWheel(e: React.WheelEvent<HTMLCanvasElement>) {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const cursorRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const cursorTimeMs = clampedStartMs + cursorRatio * visibleMs;

    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    const nextZoom = Math.max(1, Math.min(24, zoom * factor));
    const nextVisible = safeDuration / nextZoom;
    const nextStart = Math.max(0, Math.min(safeDuration - nextVisible, cursorTimeMs - cursorRatio * nextVisible));
    setZoom(nextZoom);
    setViewStartMs(nextStart);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>Rueda del ratón: Zoom ({zoom.toFixed(1)}x) · Arrastrar: Desplazar · Clic: Posicionar</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const nextZoom = Math.max(1, zoom / 1.5);
              setZoom(nextZoom);
              if (nextZoom === 1) setViewStartMs(0);
            }}
            className="rounded border border-[var(--border-subtle)] px-2 py-0.5 font-mono hover:bg-[var(--bg-surface)]"
          >
            -
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(24, z * 1.5))}
            className="rounded border border-[var(--border-subtle)] px-2 py-0.5 font-mono hover:bg-[var(--bg-surface)]"
          >
            +
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onPointerDown={(e) => {
          dragRef.current = {
            active: true,
            startX: e.clientX,
            startViewMs: clampedStartMs,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.startX;
          if (Math.abs(dx) > 4) dragRef.current.moved = true;
          if (dragRef.current.moved && zoom > 1) {
            const rect = e.currentTarget.getBoundingClientRect();
            const msPerPx = visibleMs / Math.max(1, rect.width);
            const nextStart = dragRef.current.startViewMs - dx * msPerPx;
            setViewStartMs(Math.max(0, Math.min(safeDuration - visibleMs, nextStart)));
          }
        }}
        onPointerUp={(e) => {
          if (!dragRef.current.moved) {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            onSeek(Math.round(clampedStartMs + ratio * visibleMs));
          }
          dragRef.current.active = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        className="h-44 w-full cursor-crosshair touch-none rounded-xl border border-[var(--border-subtle)]"
      />
    </div>
  );
}
