import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Eye, EyeOff, Image as ImageIcon, Music, Play, Square } from "lucide-react";
import {
  AlertBanner,
  Button,
  EngineBadge,
  Input,
  OledDisplay,
  SurfaceCard,
} from "../../core/ui";
import { exportAlwaysMp4 } from "./mp4Exporter";

type TemplateId = "reactive" | "minimal" | "vhs" | "untitled-light" | "untitled-dark";
type ClipDuration = 15 | 30 | 60;
type ExportFps = 30 | 60;

const CANVAS_W = 1080;
const CANVAS_H = 1920;
const RIBBON_POINTS = 64;
const RIBBON_X = new Float32Array(RIBBON_POINTS);
const RIBBON_Y = new Float32Array(RIBBON_POINTS);

function formatTimecodeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Dibuja la onda vertical continua estilo [untitled] / [membership] sin asignaciones por frame
 * ni shadowBlur costoso (usa doble trazo para halo luminoso en modo oscuro).
 */
function drawVerticalRibbonWave(
  ctx: CanvasRenderingContext2D,
  samples: Float32Array,
  timeSec: number,
  strokeColor: string,
  haloColor?: string
) {
  const centerX = CANVAS_W / 2;
  const topY = 670;
  const height = 700;
  const step = Math.max(1, Math.floor(samples.length / RIBBON_POINTS));

  for (let i = 0; i < RIBBON_POINTS; i++) {
    const progress = i / (RIBBON_POINTS - 1);
    const y = topY + progress * height;
    const envelope = 0.28 + Math.pow(progress, 1.15) * 0.92;
    const edgeFade =
      Math.sin(Math.min(1, progress * 8) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (1 - progress) * 10) * (Math.PI / 2));

    const sampleIdx = Math.min(samples.length - 1, i * step);
    const rawSample = samples[sampleIdx] || 0;
    const carrier = Math.sin(progress * Math.PI * 16 - timeSec * 7.5) * 0.12;
    RIBBON_X[i] = centerX + (rawSample * 240 + carrier * 95) * envelope * edgeFade;
    RIBBON_Y[i] = y;
  }

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(RIBBON_X[0], RIBBON_Y[0]);
    for (let i = 1; i < RIBBON_POINTS - 1; i++) {
      const xc = (RIBBON_X[i] + RIBBON_X[i + 1]) / 2;
      const yc = (RIBBON_Y[i] + RIBBON_Y[i + 1]) / 2;
      ctx.quadraticCurveTo(RIBBON_X[i], RIBBON_Y[i], xc, yc);
    }
    ctx.lineTo(RIBBON_X[RIBBON_POINTS - 1], RIBBON_Y[RIBBON_POINTS - 1]);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (haloColor) {
    ctx.lineWidth = 34;
    ctx.strokeStyle = haloColor;
    tracePath();
    ctx.stroke();
  }

  ctx.lineWidth = 18;
  ctx.strokeStyle = strokeColor;
  tracePath();
  ctx.stroke();
  ctx.restore();
}

export default function VisualsApp() {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [startOffset, setStartOffset] = useState(0);
  const [clipDuration, setClipDuration] = useState<ClipDuration>(15);
  const [exportFps, setExportFps] = useState<ExportFps>(30);

  const [title, setTitle] = useState("MIDNIGHT SESSION");
  const [handle, setHandle] = useState("@studiohub");
  const [template, setTemplate] = useState<TemplateId>("untitled-light");
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [coverImg, setCoverImg] = useState<HTMLImageElement | null>(null);

  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStage, setExportStage] = useState("");
  const [exportNote, setExportNote] = useState<{ tone: "success" | "error"; text: string } | null>(
    null
  );

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgCacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCacheKeyRef = useRef<string>("");
  const liveBinsRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(128));
  const liveTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));
  const idleTdRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(256));

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const rafRef = useRef<number | null>(null);

  function handleAudioSelect(file: File | undefined) {
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    const url = URL.createObjectURL(file);
    setAudioFile(file);
    setAudioUrl(url);
    setTitle(file.name.replace(/\.[^.]+$/, ""));
    setStartOffset(0);
  }

  function handleCoverSelect(file: File | undefined) {
    if (!file) return;
    const imgUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(imgUrl);
      setCoverImg(img);
    };
    img.onerror = () => URL.revokeObjectURL(imgUrl);
    img.src = imgUrl;
  }

  const ensureAudioGraph = useCallback(() => {
    const audioEl = audioElRef.current;
    if (!audioEl) return null;

    if (!audioCtxRef.current) {
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      const source = ctx.createMediaElementSource(audioEl);
      const dest = ctx.createMediaStreamDestination();

      source.connect(analyser);
      analyser.connect(ctx.destination);
      source.connect(dest);

      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceNodeRef.current = source;
      streamDestRef.current = dest;
    }
    return {
      ctx: audioCtxRef.current,
      analyser: analyserRef.current!,
      dest: streamDestRef.current!,
    };
  }, []);

  /** Pre-renderiza la capa estática de cada plantilla para evitar draw calls repetidos por frame. */
  const getStaticBackground = useCallback((): HTMLCanvasElement => {
    const cacheKey = `${template}|${title}|${handle}|${coverImg?.src || ""}`;
    if (bgCacheCanvasRef.current && bgCacheKeyRef.current === cacheKey) {
      return bgCacheCanvasRef.current;
    }

    const bg = bgCacheCanvasRef.current || document.createElement("canvas");
    bg.width = CANVAS_W;
    bg.height = CANVAS_H;
    const bctx = bg.getContext("2d")!;

    if (template === "untitled-light" || template === "untitled-dark") {
      const isLight = template === "untitled-light";
      bctx.fillStyle = isLight ? "#141416" : "#050507";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      const pad = 28;
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2, 54);
      bctx.fillStyle = isLight ? "#F5F5F7" : "#121215";
      bctx.fill();
      bctx.restore();

      const rawTag = (handle || "[studio]").trim();
      const tagLabel =
        rawTag.startsWith("[") && rawTag.endsWith("]")
          ? rawTag
          : `[${rawTag.replace(/^@/, "")}]`;
      bctx.textAlign = "right";
      bctx.fillStyle = isLight ? "#1D1D1F" : "#F5F5F7";
      bctx.font = "700 46px Inter, -apple-system, sans-serif";
      bctx.fillText(tagLabel, CANVAS_W - 88, 138);

      bctx.textAlign = "center";
      bctx.fillStyle = isLight ? "#AEAEB2" : "#8E8E93";
      bctx.font = "500 32px 'JetBrains Mono', monospace";
      bctx.fillText(title.slice(0, 32), CANVAS_W / 2, 510);
    } else if (template === "vhs") {
      bctx.fillStyle = "#0a0a0c";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      bctx.fillStyle = "rgba(255,255,255,0.03)";
      for (let y = 0; y < CANVAS_H; y += 6) {
        bctx.fillRect(0, y, CANVAS_W, 2);
      }
    } else if (template === "minimal") {
      bctx.fillStyle = "#09090b";
      bctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    }

    if (template === "vhs" || template === "minimal") {
      const coverSize = 560;
      const cx = (CANVAS_W - coverSize) / 2;
      const cy = 420;
      bctx.save();
      bctx.beginPath();
      bctx.roundRect(cx, cy, coverSize, coverSize, template === "minimal" ? 12 : 28);
      bctx.clip();
      if (coverImg) {
        bctx.drawImage(coverImg, cx, cy, coverSize, coverSize);
      } else {
        bctx.fillStyle = "#14171f";
        bctx.fillRect(cx, cy, coverSize, coverSize);
        bctx.strokeStyle = "rgba(255,255,255,0.1)";
        bctx.lineWidth = 4;
        bctx.strokeRect(cx, cy, coverSize, coverSize);
      }
      bctx.restore();

      bctx.textAlign = "center";
      bctx.fillStyle = "#f4f4f6";
      bctx.font = "700 54px Inter, sans-serif";
      bctx.fillText(title.slice(0, 26), CANVAS_W / 2, 1410);

      bctx.fillStyle = "#a0a6b2";
      bctx.font = "500 32px 'JetBrains Mono', monospace";
      bctx.fillText(handle, CANVAS_W / 2, 1470);
    }

    bgCacheCanvasRef.current = bg;
    bgCacheKeyRef.current = cacheKey;
    return bg;
  }, [coverImg, handle, template, title]);

  // Renderizado optimizado en Canvas 1080x1920
  const drawFrame = useCallback(
    (timeSec: number, customBins?: Uint8Array, customTimeDomain?: Float32Array) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const analyser = analyserRef.current;

      if (template === "untitled-light" || template === "untitled-dark") {
        const isLight = template === "untitled-light";
        ctx.drawImage(getStaticBackground(), 0, 0);

        let timeSamples: Float32Array;
        if (customTimeDomain) {
          timeSamples = customTimeDomain;
        } else if (analyser && audioElRef.current && !audioElRef.current.paused) {
          analyser.getFloatTimeDomainData(liveTdRef.current);
          timeSamples = liveTdRef.current;
        } else {
          const idle = idleTdRef.current;
          for (let i = 0; i < idle.length; i++) {
            idle[i] = Math.sin((i / idle.length) * Math.PI * 16 + timeSec * 4) * 0.24;
          }
          timeSamples = idle;
        }

        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        ctx.textAlign = "center";
        ctx.fillStyle = isLight ? "#AEAEB2" : "#6E6E73";
        ctx.font = "500 30px 'JetBrains Mono', monospace";
        ctx.fillText(
          `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
          CANVAS_W / 2,
          574
        );

        drawVerticalRibbonWave(
          ctx,
          timeSamples,
          timeSec,
          isLight ? "#DCDCE0" : "#E4E4E7",
          isLight ? undefined : "rgba(255,255,255,0.12)"
        );
        return;
      }

      let bins: Uint8Array;
      if (customBins) {
        bins = customBins;
      } else {
        if (analyser) analyser.getByteFrequencyData(liveBinsRef.current);
        bins = liveBinsRef.current;
      }

      if (template === "reactive") {
        let bassSum = 0;
        for (let i = 0; i < 12; i++) bassSum += bins[i] || 0;
        const bassNorm = bassSum / (12 * 255);

        const grad = ctx.createRadialGradient(
          CANVAS_W / 2,
          CANVAS_H * 0.42,
          80,
          CANVAS_W / 2,
          CANVAS_H * 0.42,
          900
        );
        grad.addColorStop(0, `rgba(245, 158, 11, ${0.18 + bassNorm * 0.25})`);
        grad.addColorStop(1, "#09090b");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        const coverSize = 560 + bassNorm * 44;
        const cx = (CANVAS_W - coverSize) / 2;
        const cy = 420 - (coverSize - 560) / 2;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(cx, cy, coverSize, coverSize, 28);
        ctx.clip();
        if (coverImg) {
          ctx.drawImage(coverImg, cx, cy, coverSize, coverSize);
        } else {
          ctx.fillStyle = "#14171f";
          ctx.fillRect(cx, cy, coverSize, coverSize);
          ctx.strokeStyle = "rgba(255,255,255,0.1)";
          ctx.lineWidth = 4;
          ctx.strokeRect(cx, cy, coverSize, coverSize);
        }
        ctx.restore();

        ctx.textAlign = "center";
        ctx.fillStyle = "#f4f4f6";
        ctx.font = "700 54px Inter, sans-serif";
        ctx.fillText(title.slice(0, 26), CANVAS_W / 2, 1410);

        ctx.fillStyle = "#a0a6b2";
        ctx.font = "500 32px 'JetBrains Mono', monospace";
        ctx.fillText(handle, CANVAS_W / 2, 1470);
      } else {
        ctx.drawImage(getStaticBackground(), 0, 0);
      }

      const barCount = 48;
      const barWidth = 12;
      const gap = 8;
      const totalW = barCount * (barWidth + gap) - gap;
      const startX = (CANVAS_W - totalW) / 2;
      const baseY = 1230;

      for (let i = 0; i < barCount; i++) {
        const val = (bins[i % bins.length] || 22) / 255;
        const barH = Math.max(12, val * 220);
        ctx.fillStyle =
          template === "vhs"
            ? i % 2 === 0
              ? "#38bdf8"
              : "#f43f5e"
            : template === "minimal"
              ? "#e4e4e7"
              : "#f59e0b";
        ctx.beginPath();
        ctx.roundRect(startX + i * (barWidth + gap), baseY - barH / 2, barWidth, barH, 6);
        ctx.fill();
      }

      if (template === "vhs") {
        ctx.textAlign = "left";
        ctx.fillStyle = "#e4e4e7";
        ctx.font = "600 28px 'JetBrains Mono', monospace";
        ctx.fillText(`REC • ${timeSec.toFixed(1)}s`, 84, 150);
      }
    },
    [audioDuration, clipDuration, coverImg, getStaticBackground, handle, startOffset, template, title]
  );

  useEffect(() => {
    drawFrame(0);
  }, [drawFrame]);

  function stopPlayback() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioElRef.current?.pause();
    setIsPreviewing(false);
  }

  async function togglePreview() {
    if (!audioElRef.current || !audioUrl) return;
    if (isPreviewing) {
      stopPlayback();
      return;
    }

    const graph = ensureAudioGraph();
    if (graph && graph.ctx.state === "suspended") {
      await graph.ctx.resume();
    }

    audioElRef.current.currentTime = startOffset;
    await audioElRef.current.play();
    setIsPreviewing(true);

    const tick = () => {
      if (!audioElRef.current) return;
      const elapsed = audioElRef.current.currentTime - startOffset;
      if (elapsed >= clipDuration || audioElRef.current.ended) {
        stopPlayback();
        return;
      }
      drawFrame(elapsed);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  async function exportReelVideo() {
    if (!canvasRef.current || !audioElRef.current || !audioFile) return;
    stopPlayback();
    setExportNote(null);
    setIsExporting(true);
    setExportProgress(0);
    setExportStage("Inicializando motor MP4...");

    try {
      const needsFft = template !== "untitled-light" && template !== "untitled-dark";
      const videoBitrate =
        exportFps === 60
          ? needsFft
            ? 5_200_000
            : 4_000_000
          : needsFft
            ? 3_400_000
            : 2_600_000;

      const { blob, engine } = await exportAlwaysMp4(
        {
          canvas: canvasRef.current,
          audioFile,
          startOffset,
          clipDuration,
          fps: exportFps,
          videoBitrate,
          needsFft,
          renderFrame: (elapsed, customBins, customTimeDomain) =>
            drawFrame(elapsed, customBins, customTimeDomain),
          onProgress: (pct, stage) => {
            setExportProgress(pct);
            setExportStage(stage);
          },
        },
        audioElRef.current,
        async () => {
          const graph = ensureAudioGraph();
          if (!graph) throw new Error("No se pudo inicializar el grafo de audio");
          if (graph.ctx.state === "suspended") {
            await graph.ctx.resume();
          }
          return graph.dest.stream;
        }
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/gi, "_") || "reel"}_9x16.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);

      setExportNote({
        tone: "success",
        text: `Reel exportado en .mp4 (H.264 + AAC, 1080×1920 @ ${exportFps} FPS, ${(blob.size / (1024 * 1024)).toFixed(1)} MB) mediante ${
          engine === "webcodecs" ? "WebCodecs acelerado por hardware" : "FFmpeg.wasm"
        }.`,
      });
    } catch (err) {
      setExportNote({
        tone: "error",
        text: `Error al exportar MP4: ${err instanceof Error ? err.message : "fallo desconocido"}`,
      });
    } finally {
      setIsExporting(false);
      setExportStage("");
      drawFrame(0);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Visuals 9:16 para Instagram
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Renderizado 1080×1920 ({exportFps} FPS) en el navegador • Exportación directa en .mp4
          </p>
        </div>
        <EngineBadge mode="local" />
      </header>

      <audio
        ref={audioElRef}
        src={audioUrl ?? undefined}
        onLoadedMetadata={(e) => setAudioDuration(e.currentTarget.duration || 0)}
        className="hidden"
      />

      {/* Split View: Controles a la izquierda, Lienzo 9:16 empotrado a la derecha */}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[1fr_380px]">
        <SurfaceCard padding="lg" className="space-y-6">
          {/* 1. Archivos de entrada */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              1. Fuentes locales
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label
                htmlFor="visuals-audio-input"
                className="oled-well flex cursor-pointer items-center gap-3 rounded-lg p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <span className="studio-control flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--accent)]">
                  <Music className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {audioFile ? audioFile.name : "Seleccionar Beat / Master"}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">WAV, FLAC, MP3 o AIFF</p>
                </div>
                <input
                  id="visuals-audio-input"
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => handleAudioSelect(e.target.files?.[0])}
                />
              </label>

              <label
                htmlFor="visuals-cover-input"
                className="oled-well flex cursor-pointer items-center gap-3 rounded-lg p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <span className="studio-control flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)]">
                  <ImageIcon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {coverImg ? "Portada cargada" : "Portada cuadrada (opcional)"}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">PNG, JPG o WebP</p>
                </div>
                <input
                  id="visuals-cover-input"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleCoverSelect(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          {/* 2. Recorte y duración */}
          <div className="border-t border-[var(--border-subtle)] pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                2. Recorte temporal
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <OledDisplay className="flex items-center gap-1 p-1">
                  {([30, 60] as ExportFps[]).map((fps) => (
                    <button
                      key={fps}
                      type="button"
                      onClick={() => setExportFps(fps)}
                      className={`h-7 rounded-md px-2.5 font-mono text-xs font-medium tabular-nums transition-colors ${
                        exportFps === fps
                          ? "studio-control text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {fps} FPS
                    </button>
                  ))}
                </OledDisplay>
                <OledDisplay className="flex items-center gap-1 p-1">
                  {([15, 30, 60] as ClipDuration[]).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setClipDuration(sec)}
                      className={`h-7 rounded-md px-3 font-mono text-xs font-medium tabular-nums transition-colors ${
                        clipDuration === sec
                          ? "studio-control text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </OledDisplay>
              </div>
            </div>

            <OledDisplay className="mt-3 p-3.5">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="text-[var(--text-muted)]">PUNTO DE ENTRADA</span>
                <span className="tabular-nums text-[var(--text-primary)]">
                  {startOffset.toFixed(1)}s / {audioDuration.toFixed(1)}s
                </span>
              </div>
              <input
                id="visuals-offset-slider"
                type="range"
                min={0}
                max={Math.max(0, audioDuration - 1)}
                step={0.5}
                value={startOffset}
                disabled={!audioUrl}
                aria-label="Punto de inicio del recorte"
                onChange={(e) => setStartOffset(Number(e.target.value))}
                className="mt-2.5 w-full cursor-pointer accent-[#F59E0B] disabled:opacity-40"
              />
            </OledDisplay>
          </div>

          {/* 3. Metadatos en pantalla y plantilla */}
          <div className="border-t border-[var(--border-subtle)] pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              3. Estilo y créditos
            </h2>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Input
                id="visuals-title-input"
                label="Título en pantalla"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Input
                id="visuals-handle-input"
                label="Firma / @handle"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
              />
            </div>

            <div className="mt-4">
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                Plantilla visual
              </span>
              <OledDisplay className="grid grid-cols-2 gap-1 p-1 sm:grid-cols-5">
                {(
                  [
                    { id: "untitled-light", label: "Onda Claro" },
                    { id: "untitled-dark", label: "Onda Oscuro" },
                    { id: "reactive", label: "Portada Reactiva" },
                    { id: "minimal", label: "Minimalista" },
                    { id: "vhs", label: "VHS Tape" },
                  ] as const
                ).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplate(tpl.id)}
                    className={`h-8 rounded-md px-2 text-xs font-medium transition-colors ${
                      template === tpl.id
                        ? "studio-control text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tpl.label}
                  </button>
                ))}
              </OledDisplay>
            </div>
          </div>

          {/* 4. Barra de transporte y exportación MP4 */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-5">
            <Button
              id="visuals-safezones-btn"
              variant="oled"
              size="md"
              onClick={() => setShowSafeZones((v) => !v)}
              leftIcon={
                showSafeZones ? (
                  <Eye className="h-3.5 w-3.5 text-[var(--accent)]" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                )
              }
            >
              Safe Zones {showSafeZones ? "ON" : "OFF"}
            </Button>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                id="visuals-preview-btn"
                variant="secondary"
                disabled={!audioUrl || isExporting}
                onClick={() => void togglePreview()}
                leftIcon={
                  isPreviewing ? (
                    <Square className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )
                }
              >
                {isPreviewing ? "Detener" : "Previsualizar"}
              </Button>

              <Button
                id="visuals-export-btn"
                variant="primary"
                disabled={!audioUrl || isExporting}
                loading={isExporting}
                onClick={() => void exportReelVideo()}
                leftIcon={<Download className="h-3.5 w-3.5" />}
              >
                {isExporting ? `MP4 ${exportProgress}%` : "Exportar MP4 9:16"}
              </Button>
            </div>
          </div>

          {isExporting && (
            <OledDisplay className="space-y-2 p-3.5">
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="text-[var(--accent)]">{exportStage || "Generando MP4..."}</span>
                <span className="tabular-nums text-[var(--text-primary)]">{exportProgress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{ width: `${exportProgress}%` }}
                />
              </div>
            </OledDisplay>
          )}

          {exportNote && <AlertBanner tone={exportNote.tone}>{exportNote.text}</AlertBanner>}
        </SurfaceCard>

        {/* Visor de previsualización 9:16 empotrado en chasis OLED */}
        <SurfaceCard padding="md" className="flex flex-col items-center">
          <div className="mb-3 flex w-full items-center justify-between font-mono text-[11px] text-[var(--text-muted)]">
            <span>MONITOR 9:16</span>
            <span>1080×1920 • 60 FPS</span>
          </div>

          <OledDisplay className="relative aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-xl p-1.5">
            <canvas
              ref={canvasRef}
              width={CANVAS_W}
              height={CANVAS_H}
              className="h-full w-full rounded-lg object-contain"
            />

            {showSafeZones && (
              <div className="pointer-events-none absolute inset-1.5 flex flex-col justify-between p-2.5 font-mono text-[10px] text-amber-200/85">
                <div className="rounded border border-dashed border-amber-400/45 bg-black/45 px-2 py-1 text-center">
                  SAFE ZONE SUPERIOR IG
                </div>
                <div className="flex justify-end">
                  <div className="w-9 rounded border border-dashed border-amber-400/45 bg-black/45 py-7 text-center">
                    UI
                  </div>
                </div>
                <div className="rounded border border-dashed border-amber-400/45 bg-black/45 px-2 py-2.5 text-center">
                  CAPTION • AUDIO • CTA
                </div>
              </div>
            )}
          </OledDisplay>
        </SurfaceCard>
      </div>
    </main>
  );
}
