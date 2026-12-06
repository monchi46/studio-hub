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

const CANVAS_W = 1080;
const CANVAS_H = 1920;

function formatTimecodeShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Dibuja la onda vertical continua estilo [untitled] / [membership]:
 * Toma muestras reales en el dominio del tiempo (PCM [-1..1]) y las suaviza
 * con curvas cuadráticas sobre un eje vertical central con envolvente orgánica.
 */
function drawVerticalRibbonWave(
  ctx: CanvasRenderingContext2D,
  samples: Float32Array,
  timeSec: number,
  strokeColor: string,
  glowColor?: string
) {
  const centerX = CANVAS_W / 2;
  const topY = 670;
  const height = 700;
  const pointCount = 64;
  const step = Math.max(1, Math.floor(samples.length / pointCount));

  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < pointCount; i++) {
    const progress = i / (pointCount - 1);
    const y = topY + progress * height;
    // Envolvente gradual: sutil arriba, más expresiva hacia la base (como la referencia)
    const envelope = 0.28 + Math.pow(progress, 1.15) * 0.92;
    // Pico de entrada suave en los extremos
    const edgeFade = Math.sin(Math.min(1, progress * 8) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (1 - progress) * 10) * (Math.PI / 2));

    const sampleIdx = Math.min(samples.length - 1, i * step);
    const rawSample = samples[sampleIdx] || 0;
    // Suave modulación portadora para que incluso en pasajes graves mantenga ritmo sinuoso
    const carrier = Math.sin(progress * Math.PI * 16 - timeSec * 7.5) * 0.12;
    const displacement = (rawSample * 240 + carrier * 95) * envelope * edgeFade;
    points.push({ x: centerX + displacement, y });
  }

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 18;
  ctx.strokeStyle = strokeColor;
  if (glowColor) {
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = 24;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const xc = (points[i].x + points[i + 1].x) / 2;
    const yc = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

export default function VisualsApp() {
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [startOffset, setStartOffset] = useState(0);
  const [clipDuration, setClipDuration] = useState<ClipDuration>(15);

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
    const img = new Image();
    img.onload = () => setCoverImg(img);
    img.src = URL.createObjectURL(file);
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

  // Renderizado a 60 FPS en Canvas 1080x1920
  const drawFrame = useCallback(
    (timeSec: number, customBins?: Uint8Array, customTimeDomain?: Float32Array) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const analyser = analyserRef.current;
      let bins: Uint8Array;
      if (customBins) {
        bins = customBins;
      } else {
        const liveBins = new Uint8Array(analyser ? analyser.frequencyBinCount : 128);
        if (analyser) analyser.getByteFrequencyData(liveBins);
        bins = liveBins;
      }

      let timeSamples: Float32Array;
      if (customTimeDomain) {
        timeSamples = customTimeDomain;
      } else if (analyser && audioElRef.current && !audioElRef.current.paused) {
        const liveTd = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(liveTd);
        timeSamples = liveTd;
      } else {
        // Onda de reposo elegante para previsualización inicial antes de pulsar Play
        const idle = new Float32Array(256);
        for (let i = 0; i < idle.length; i++) {
          const p = i / idle.length;
          idle[i] = Math.sin(p * Math.PI * 16 + timeSec * 4) * 0.24;
        }
        timeSamples = idle;
      }

      if (template === "untitled-light" || template === "untitled-dark") {
        const isLight = template === "untitled-light";
        // Marco exterior sutil como en la referencia
        ctx.fillStyle = isLight ? "#141416" : "#050507";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

        // Tarjeta galería redondeada 9:16
        const pad = 28;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2, 54);
        ctx.fillStyle = isLight ? "#F5F5F7" : "#121215";
        ctx.fill();
        ctx.restore();

        // Etiqueta superior derecha estilo [membership] / [studio]
        const rawTag = (handle || "[studio]").trim();
        const tagLabel =
          rawTag.startsWith("[") && rawTag.endsWith("]")
            ? rawTag
            : `[${rawTag.replace(/^@/, "")}]`;
        ctx.textAlign = "right";
        ctx.fillStyle = isLight ? "#1D1D1F" : "#F5F5F7";
        ctx.font = "700 46px Inter, -apple-system, sans-serif";
        ctx.fillText(tagLabel, CANVAS_W - 88, 138);

        // Título y timecode centrado en monospace sutil
        const currentTotalSec = startOffset + Math.max(0, timeSec);
        const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
        ctx.textAlign = "center";
        ctx.fillStyle = isLight ? "#AEAEB2" : "#8E8E93";
        ctx.font = "500 32px 'JetBrains Mono', monospace";
        ctx.fillText(title.slice(0, 32), CANVAS_W / 2, 510);

        ctx.fillStyle = isLight ? "#AEAEB2" : "#6E6E73";
        ctx.font = "500 30px 'JetBrains Mono', monospace";
        ctx.fillText(
          `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
          CANVAS_W / 2,
          574
        );

        // Onda vertical continua real del tema
        drawVerticalRibbonWave(
          ctx,
          timeSamples,
          timeSec,
          isLight ? "#DCDCE0" : "#E4E4E7",
          isLight ? undefined : "rgba(255,255,255,0.18)"
        );
        return;
      }

      let bassSum = 0;
      for (let i = 0; i < 12; i++) bassSum += bins[i] || 0;
      const bassNorm = bassSum / (12 * 255);

      if (template === "vhs") {
        ctx.fillStyle = "#0a0a0c";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      } else if (template === "minimal") {
        ctx.fillStyle = "#09090b";
        ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      } else {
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
      }

      const coverSize = 560 + (template === "reactive" ? bassNorm * 44 : 0);
      const cx = (CANVAS_W - coverSize) / 2;
      const cy = 420 - (coverSize - 560) / 2;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cx, cy, coverSize, coverSize, template === "minimal" ? 12 : 28);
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

      ctx.textAlign = "center";
      ctx.fillStyle = "#f4f4f6";
      ctx.font = "700 54px Inter, sans-serif";
      ctx.fillText(title.slice(0, 26), CANVAS_W / 2, 1410);

      ctx.fillStyle = "#a0a6b2";
      ctx.font = "500 32px 'JetBrains Mono', monospace";
      ctx.fillText(handle, CANVAS_W / 2, 1470);

      if (template === "vhs") {
        ctx.fillStyle = "rgba(255,255,255,0.03)";
        for (let y = 0; y < CANVAS_H; y += 6) {
          ctx.fillRect(0, y, CANVAS_W, 2);
        }
        ctx.textAlign = "left";
        ctx.fillStyle = "#e4e4e7";
        ctx.font = "600 28px 'JetBrains Mono', monospace";
        ctx.fillText(`REC • ${timeSec.toFixed(1)}s`, 84, 150);
      }
    },
    [audioDuration, clipDuration, coverImg, handle, startOffset, template, title]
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
      const { blob, engine } = await exportAlwaysMp4(
        {
          canvas: canvasRef.current,
          audioFile,
          startOffset,
          clipDuration,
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
      a.click();
      URL.revokeObjectURL(url);

      setExportNote({
        tone: "success",
        text: `Reel exportado en .mp4 (H.264 + AAC, 1080×1920 @ 60 FPS) mediante ${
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
            Renderizado 1080×1920 a 60 FPS en el navegador • Exportación garantizada en .mp4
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
