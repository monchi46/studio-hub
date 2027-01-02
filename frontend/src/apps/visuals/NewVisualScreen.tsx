import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Disc3,
  Download,
  Image as ImageIcon,
  Loader2,
  Music,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";
import { getBeatVersionDownloadUrl } from "../../lib/api";
import type { BeatProject, BeatTrack } from "../../lib/types";
import {
  MINIMAL_COVER_PRESETS,
  SOLID_COVER_SWATCHES,
  type MinimalCoverPreset,
} from "./coverPresets";
import type { CoverPalette } from "./palette";
import {
  CANVAS_H,
  CANVAS_W,
  formatTimecodeShort,
  type TemplateId,
  type VisualTemplateDef,
} from "./templates/types";

const ACTIVE_CANVAS_W = 306;
const ACTIVE_CANVAS_H = 544;
const NEIGHBOR_CANVAS_W = 216;
const NEIGHBOR_CANVAS_H = 384;

export interface MobileBeatPresetInput {
  trackId: string;
  projectId: string;
  title: string;
  audioUrl: string;
  filename: string;
  coverUrl?: string | null;
}

export interface NewVisualScreenProps {
  templates: VisualTemplateDef[];
  activeTemplateId: TemplateId;
  onSelectTemplate: (id: TemplateId) => void;
  renderTemplateToContext: (
    tpl: VisualTemplateDef,
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    elapsedSec: number,
    isPreviewPaused: boolean
  ) => void;
  renderVersion: number;

  // Audio & playback
  audioFile: File | null;
  audioUrl: string | null;
  audioDuration: number;
  audioElRef: React.MutableRefObject<HTMLAudioElement | null>;
  isPreviewing: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  onTogglePreview: () => void;
  onClose: () => void;
  onPickAudioFile: (file: File | undefined) => void;

  // Trim
  startOffset: number;
  clipDuration: number;
  endSec: number;
  startPct: number;
  windowWidthPct: number;
  playheadRef: React.MutableRefObject<HTMLDivElement | null>;
  scrubberBars: number[];
  decodingPeaks: boolean;
  onSelectClipDuration: (sec: number) => void;
  onTrimPointerDown: (e: React.PointerEvent<HTMLDivElement>, mode: "move" | "start" | "end") => void;
  onTrimPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onTrimPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  waveContainerRef: React.MutableRefObject<HTMLDivElement | null>;

  // Beat selector
  beatProjects: BeatProject[];
  hasSession: boolean;
  onRequestLogin: () => void;
  selectedProjectId: string;
  onSelectProjectId: (id: string) => void;
  projectTracks: BeatTrack[];
  selectedTrackId: string;
  onSelectTrackId: (id: string) => void;
  loadingBeatSource: boolean;
  beatSourceError: string | null;
  onLoadBeatPreset: (preset: MobileBeatPresetInput) => void;

  // Cover & palette
  coverImg: HTMLImageElement | null;
  activeCoverId: string | null;
  projectCoverUrl: string | null;
  activePalette: CoverPalette;
  onPickCoverFile: (file: File | undefined) => void;
  onSelectPresetCover: (preset: MinimalCoverPreset) => void;
  onSelectSolidCover: (hex: string) => void;
  onUseProjectCover: () => void;
  onClearCover: () => void;

  // Personalization
  title: string;
  onChangeTitle: (v: string) => void;
  artistName: string;
  onChangeArtistName: (v: string) => void;
  projectName: string;
  onChangeProjectName: (v: string) => void;
  handle: string;
  onChangeHandle: (v: string) => void;
  fontPreset: string;
  fontPresets: { id: string; label: string; family: string }[];
  onChangeFontPreset: (id: string) => void;
  customAccent: string;
  accentPresets: { id: string; label: string; hex: string }[];
  onChangeCustomAccent: (hex: string) => void;
  customBg: string;
  bgPresets: { id: string; label: string; hex: string }[];
  onChangeCustomBg: (hex: string) => void;
  intensity: number;
  onChangeIntensity: (v: number) => void;
  strokeScale: number;
  onChangeStrokeScale: (v: number) => void;
  exportFps: 30 | 60;
  onChangeExportFps: (fps: 30 | 60) => void;
  exportQuality: "fast" | "high";
  onChangeExportQuality: (q: "fast" | "high") => void;
  showTimecode: boolean;
  onChangeShowTimecode: (v: boolean) => void;
  showWatermark: boolean;
  onChangeShowWatermark: (v: boolean) => void;
  showCoverInWave: boolean;
  onChangeShowCoverInWave: (v: boolean) => void;
  onResetAdjustments: () => void;

  // Export & Instagram Stories
  isExporting: boolean;
  exportProgress: number;
  exportStage: string;
  exportEtaLabel: string;
  exportPreviewUrl: string | null;
  exportedVideo: {
    file: File;
    blob: Blob;
    filename: string;
    summary: string;
  } | null;
  shareFeedback: string | null;
  exportNote: { tone: "success" | "error"; text: string } | null;
  onDismissExportNote: () => void;
  onExportMp4: () => void;
  onCancelExport: () => void;
  onCloseExportOverlay: () => void;
  onShareToInstagram: () => void;
  onDownloadExportedMp4: () => void;
}

interface SlideCanvasProps {
  tpl: VisualTemplateDef;
  isActive: boolean;
  isNear: boolean;
  isPreviewing: boolean;
  startOffset: number;
  audioElRef: React.MutableRefObject<HTMLAudioElement | null>;
  renderVersion: number;
  repaintNonce: number;
  renderTemplateToContext: NewVisualScreenProps["renderTemplateToContext"];
}

const CarouselSlideCanvas = memo(function CarouselSlideCanvas({
  tpl,
  isActive,
  isNear,
  isPreviewing,
  startOffset,
  audioElRef,
  renderVersion,
  repaintNonce,
  renderTemplateToContext,
}: SlideCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderFnRef = useRef(renderTemplateToContext);
  renderFnRef.current = renderTemplateToContext;
  const startOffsetRef = useRef(startOffset);
  startOffsetRef.current = startOffset;

  // Vecinas: pintado estático diferido para priorizar la tarjeta activa y la respuesta táctil en iPhone.
  useEffect(() => {
    if (!isNear || isActive) return;
    let cancelled = false;
    const id = window.setTimeout(() => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(NEIGHBOR_CANVAS_W / CANVAS_W, 0, 0, NEIGHBOR_CANVAS_H / CANVAS_H, 0, 0);
      renderFnRef.current(tpl, ctx, CANVAS_W, CANVAS_H, 0, true);
      ctx.restore();
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [isActive, isNear, renderVersion, repaintNonce, tpl]);

  // Tarjeta activa: 1 único loop RAF con cap a 30 fps (suficiente para el visual y mitad/cuarto de trabajo en 60/120 Hz)
  useEffect(() => {
    if (!isActive) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const scaleX = ACTIVE_CANVAS_W / CANVAS_W;
    const scaleY = ACTIVE_CANVAS_H / CANVAS_H;

    const paintAt = (elapsed: number, paused: boolean) => {
      ctx.save();
      ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      renderFnRef.current(tpl, ctx, CANVAS_W, CANVAS_H, elapsed, paused);
      ctx.restore();
    };

    if (!isPreviewing) {
      paintAt(0, true);
      return;
    }

    let rafId = 0;
    let lastPaintMs = 0;
    const tick = (nowMs: number) => {
      if (nowMs - lastPaintMs >= 1000 / 30) {
        lastPaintMs = nowMs;
        const audioEl = audioElRef.current;
        const elapsed = audioEl ? Math.max(0, audioEl.currentTime - startOffsetRef.current) : 0;
        paintAt(elapsed, false);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [audioElRef, isActive, isPreviewing, renderVersion, repaintNonce, tpl]);

  if (!isNear) {
    return <div className="h-full w-full bg-[#121214]" aria-hidden="true" />;
  }

  return (
    <canvas
      ref={canvasRef}
      width={isActive ? ACTIVE_CANVAS_W : NEIGHBOR_CANVAS_W}
      height={isActive ? ACTIVE_CANVAS_H : NEIGHBOR_CANVAS_H}
      className="h-full w-full object-cover"
    />
  );
});

export default function NewVisualScreen(props: NewVisualScreenProps) {
  const {
    templates,
    activeTemplateId,
    onSelectTemplate,
    renderTemplateToContext,
    renderVersion,
    audioFile,
    audioUrl,
    audioDuration,
    audioElRef,
    isPreviewing,
    isMuted,
    onToggleMute,
    onTogglePreview,
    onClose,
    onPickAudioFile,
    startOffset,
    clipDuration,
    endSec,
    startPct,
    windowWidthPct,
    playheadRef,
    scrubberBars,
    decodingPeaks,
    onSelectClipDuration,
    onTrimPointerDown,
    onTrimPointerMove,
    onTrimPointerUp,
    waveContainerRef,
    beatProjects,
    hasSession,
    onRequestLogin,
    selectedProjectId,
    onSelectProjectId,
    projectTracks,
    selectedTrackId,
    onSelectTrackId,
    loadingBeatSource,
    beatSourceError,
    onLoadBeatPreset,
    coverImg,
    activeCoverId,
    projectCoverUrl,
    activePalette,
    onPickCoverFile,
    onSelectPresetCover,
    onSelectSolidCover,
    onUseProjectCover,
    onClearCover,
    title,
    onChangeTitle,
    artistName,
    onChangeArtistName,
    projectName,
    onChangeProjectName,
    handle,
    onChangeHandle,
    fontPreset,
    fontPresets,
    onChangeFontPreset,
    customAccent,
    accentPresets,
    onChangeCustomAccent,
    customBg,
    bgPresets,
    onChangeCustomBg,
    intensity,
    onChangeIntensity,
    strokeScale,
    onChangeStrokeScale,
    exportFps,
    onChangeExportFps,
    exportQuality,
    onChangeExportQuality,
    showTimecode,
    onChangeShowTimecode,
    showWatermark,
    onChangeShowWatermark,
    showCoverInWave,
    onChangeShowCoverInWave,
    onResetAdjustments,
    isExporting,
    exportProgress,
    exportStage,
    exportEtaLabel,
    exportPreviewUrl,
    exportedVideo,
    shareFeedback,
    exportNote,
    onDismissExportNote,
    onExportMp4,
    onCancelExport,
    onCloseExportOverlay,
    onShareToInstagram,
    onDownloadExportedMp4,
  } = props;

  const [activeSheet, setActiveSheet] = useState<null | "beat" | "cover" | "customize">(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const scrollTimerRef = useRef<number | null>(null);
  const programmaticScrollRef = useRef(false);
  // iOS puede purgar el backing store de los canvas en segundo plano: al
  // volver, props iguales no relanzan efectos y las tarjetas quedan negras.
  // Este nonce fuerza repintado de activa y vecinas al regresar.
  const [repaintNonce, setRepaintNonce] = useState(0);
  const activeIndexRef = useRef(0);

  const activeIndex = useMemo(() => {
    const idx = templates.findIndex((t) => t.id === activeTemplateId);
    return idx >= 0 ? idx : 0;
  }, [activeTemplateId, templates]);

  const activeTemplate = templates[activeIndex] ?? templates[0];
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      setRepaintNonce((v) => v + 1);
      // Resincronizar scroll <-> índice: si el navegador restauró el scroll
      // desalineado, la tarjeta visible podría no ser la activa.
      requestAnimationFrame(() => {
        const el = slideRefs.current[activeIndexRef.current];
        if (el) {
          programmaticScrollRef.current = true;
          el.scrollIntoView({ behavior: "instant" as ScrollBehavior, inline: "center", block: "nearest" });
          window.setTimeout(() => { programmaticScrollRef.current = false; }, 120);
        }
      });
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    window.addEventListener("focus", onReturn);
    if (document.fonts?.ready) void document.fonts.ready.then(() => setRepaintNonce((v) => v + 1));
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, []);

  // Centrar la plantilla activa inicial al montar
  useEffect(() => {
    const el = slideRefs.current[activeIndex];
    if (el) {
      programmaticScrollRef.current = true;
      el.scrollIntoView({ behavior: "instant" as ScrollBehavior, inline: "center", block: "nearest" });
      window.setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 120);
    }
    // Solo al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scrollToSlide = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(templates.length - 1, index));
      const el = slideRefs.current[clamped];
      if (el) {
        programmaticScrollRef.current = true;
        el.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
        window.setTimeout(() => {
          programmaticScrollRef.current = false;
        }, 320);
      }
      onSelectTemplate(templates[clamped].id);
    },
    [onSelectTemplate, templates]
  );

  const handleCarouselScroll = useCallback(() => {
    if (programmaticScrollRef.current) return;
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      const container = carouselRef.current;
      if (!container) return;
      const centerX = container.scrollLeft + container.clientWidth / 2;
      let bestIdx = activeIndex;
      let bestDist = Infinity;
      for (let i = 0; i < templates.length; i++) {
        const node = slideRefs.current[i];
        if (!node) continue;
        const nodeCenter = node.offsetLeft + node.offsetWidth / 2;
        const d = Math.abs(nodeCenter - centerX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx !== activeIndex && templates[bestIdx]) {
        onSelectTemplate(templates[bestIdx].id);
      }
    }, 65);
  }, [activeIndex, onSelectTemplate, templates]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  // Ventana deslizante de puntos estilo iOS/Instagram cuando haya > 10 plantillas
  const visibleDotIndices = useMemo(() => {
    const total = templates.length;
    if (total <= 10) return templates.map((_, i) => i);
    const maxDots = 7;
    const half = Math.floor(maxDots / 2);
    let start = Math.max(0, activeIndex - half);
    if (start + maxDots > total) start = total - maxDots;
    return Array.from({ length: maxDots }, (_, k) => start + k);
  }, [activeIndex, templates]);

  const trimLabelLeftPct = Math.max(2, Math.min(82, startPct));
  const trimLabelRightPct = Math.max(trimLabelLeftPct + 14, Math.min(98, startPct + Math.max(8, windowWidthPct)));

  return (
    <div
      className="fixed inset-0 z-[55] flex flex-col overflow-hidden bg-black text-white select-none"
      style={{
        paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)",
        paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))",
      }}
    >
      {/* Cabecera estilo New Snippet: [× Salir]  Nuevo visual   [altavoz]  [✓] */}
      <header className="relative z-30 flex shrink-0 items-center justify-between gap-2 px-3 pb-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Salir de Visuales"
            className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-full bg-white/10 px-3 text-xs font-semibold text-white transition-colors active:bg-white/20"
          >
            <X className="h-4 w-4 shrink-0" strokeWidth={2.2} />
            <span>Salir</span>
          </button>
          <h1 className="truncate text-[16px] font-semibold tracking-tight text-white">
            Nuevo visual
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={isMuted ? "Activar sonido de previsualización" : "Silenciar previsualización"}
            aria-pressed={isMuted}
            className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
              isMuted
                ? "bg-white/12 text-white/55"
                : "text-white/90 active:bg-white/10"
            }`}
          >
            {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={onExportMp4}
            disabled={!audioFile || isExporting}
            aria-label="Confirmar y exportar MP4"
            className="flex h-10 min-w-[46px] items-center justify-center rounded-full bg-white px-3.5 text-black shadow-sm transition-opacity active:scale-95 disabled:opacity-35"
          >
            {isExporting ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Check className="h-5 w-5" strokeWidth={2.5} />
            )}
          </button>
        </div>
      </header>

      {/* Carrusel horizontal con snap y vecinos asomando */}
      <section
        className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden"
        aria-label="Plantillas de visual"
      >
        <div
          ref={carouselRef}
          onScroll={handleCarouselScroll}
          className="flex w-full snap-x snap-mandatory items-center gap-3.5 overflow-x-auto overscroll-x-contain px-[18vw] py-1 touch-pan-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {templates.map((tpl, idx) => {
            const isActive = idx === activeIndex;
            const isNear = Math.abs(idx - activeIndex) <= 1;
            return (
              <div
                key={tpl.id}
                ref={(el) => {
                  slideRefs.current[idx] = el;
                }}
                onClick={() => {
                  if (!isActive) {
                    scrollToSlide(idx);
                  } else if (audioUrl) {
                    onTogglePreview();
                  } else {
                    setActiveSheet("beat");
                  }
                }}
                className={`relative aspect-[9/16] h-[min(48dvh,calc(64vw*16/9))] shrink-0 snap-center overflow-hidden rounded-[28px] border transition-transform duration-200 ${
                  isActive
                    ? "scale-100 border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.65)]"
                    : "scale-[0.94] border-white/8 opacity-65"
                }`}
              >
                <CarouselSlideCanvas
                  tpl={tpl}
                  isActive={isActive}
                  isNear={isNear}
                  isPreviewing={isPreviewing}
                  startOffset={startOffset}
                  audioElRef={audioElRef}
                  renderVersion={renderVersion}
                  repaintNonce={repaintNonce}
                  renderTemplateToContext={renderTemplateToContext}
                />

                {/* Overlay mínimo de reproducción / elegir beat en la tarjeta activa */}
                {isActive && !audioUrl && (
                  <div className="pointer-events-none absolute inset-x-3 bottom-4 flex justify-center">
                    <span className="rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm">
                      Toca para elegir un beat
                    </span>
                  </div>
                )}

                {isActive && audioUrl && !isPreviewing && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Puntos de paginación + etiqueta compacta de la plantilla activa */}
        <div className="mt-2 flex flex-col items-center gap-1">
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Plantillas">
            {visibleDotIndices.map((idx) => {
              const isCurrent = idx === activeIndex;
              const dist = Math.abs(idx - activeIndex);
              const isEdgeScaled = templates.length > 10 && dist >= 3;
              return (
                <button
                  key={templates[idx].id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={templates[idx].label}
                  onClick={() => scrollToSlide(idx)}
                  className="flex h-5 items-center justify-center px-0.5"
                >
                  <span
                    className={`rounded-full transition-all duration-200 ${
                      isCurrent
                        ? "h-1.5 w-4 bg-white"
                        : isEdgeScaled
                          ? "h-1 w-1 bg-white/25"
                          : "h-1.5 w-1.5 bg-white/30"
                    }`}
                  />
                </button>
              );
            })}
          </div>
          <p className="text-[11px] font-medium tracking-wide text-white/55">
            {activeTemplate.label} · {activeIndex + 1}/{templates.length}
          </p>
        </div>
      </section>

      {/* Bloque inferior fijo: ventana de recorte blanca estilo untitled + acciones + botón IG */}
      <section className="shrink-0 space-y-2.5 px-4 pt-1">
        {/* Etiquetas inicio/fin sobre la ventana + presets 15/30/60 */}
        <div className="flex items-center justify-between gap-2">
          <div className="relative h-4 flex-1 font-mono text-[11px] text-white/75 tabular-nums">
            {audioDuration > 0 ? (
              <>
                <span
                  className="absolute top-0 -translate-x-1/2"
                  style={{ left: `${trimLabelLeftPct}%` }}
                >
                  {formatTimecodeShort(startOffset)}
                </span>
                <span
                  className="absolute top-0 -translate-x-1/2"
                  style={{ left: `${trimLabelRightPct}%` }}
                >
                  {formatTimecodeShort(endSec)}
                </span>
              </>
            ) : (
              <span className="text-white/40">
                {decodingPeaks ? "Analizando onda…" : "Sin audio cargado"}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Duración">
            {[15, 30, 60].map((dur) => (
              <button
                key={dur}
                type="button"
                aria-pressed={Math.round(clipDuration) === dur}
                onClick={() => onSelectClipDuration(dur)}
                className={`h-7 rounded-full px-2.5 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                  Math.round(clipDuration) === dur
                    ? "bg-white text-black"
                    : "bg-white/10 text-white/65 active:bg-white/20"
                }`}
              >
                {dur}s
              </button>
            ))}
          </div>
        </div>

        {/* Onda completa + ventana blanca estilo untitled + playhead amarillo + asas >= 44px */}
        <div
          ref={waveContainerRef}
          role="slider"
          aria-label="Selector de recorte sobre la onda"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.round(audioDuration))}
          aria-valuenow={Math.round(startOffset)}
          onPointerDown={(e) => onTrimPointerDown(e, "move")}
          onPointerMove={onTrimPointerMove}
          onPointerUp={onTrimPointerUp}
          onPointerCancel={onTrimPointerUp}
          className={`relative flex h-14 w-full touch-none items-center overflow-hidden rounded-2xl bg-[#161618] px-1.5 ${
            audioDuration ? "" : "opacity-45"
          }`}
        >
          <div className="flex h-9 w-full items-center justify-between gap-[2px]">
            {scrubberBars.map((peak, idx) => (
              <span
                key={idx}
                style={{ height: `${Math.max(14, Math.round(peak * 100))}%` }}
                className="w-[2px] flex-1 rounded-full bg-white/40"
              />
            ))}
          </div>

          {audioDuration > 0 && (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-black/58"
                style={{ width: `${startPct}%` }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 bg-black/58"
                style={{ width: `${Math.max(0, 100 - startPct - windowWidthPct)}%` }}
              />
              <div
                className="pointer-events-none absolute inset-y-[3px] rounded-[11px] border-2 border-white"
                style={{ left: `${startPct}%`, width: `${Math.max(6, windowWidthPct)}%` }}
              />
              {/* Asa izquierda táctil >= 44px */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTrimPointerDown(e, "start");
                }}
                aria-label="Ajustar inicio del recorte"
                style={{ left: `calc(${startPct}% - 22px)` }}
                className="absolute inset-y-0 z-20 flex w-11 cursor-ew-resize touch-none items-center justify-center"
              >
                <span className="h-7 w-1 rounded-full bg-white shadow" />
              </div>
              {/* Asa derecha táctil >= 44px */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onTrimPointerDown(e, "end");
                }}
                aria-label="Ajustar fin del recorte"
                style={{
                  left: `calc(${Math.min(100, startPct + Math.max(6, windowWidthPct))}% - 22px)`,
                }}
                className="absolute inset-y-0 z-20 flex w-11 cursor-ew-resize touch-none items-center justify-center"
              >
                <span className="h-7 w-1 rounded-full bg-white shadow" />
              </div>
              {/* Playhead amarillo estilo untitled (actualizado por DOM ref sin re-renders React) */}
              <div
                ref={playheadRef}
                className="pointer-events-none absolute inset-y-1 z-10 w-[2.5px] rounded-full bg-[#FFD60A]"
                style={{ left: `${startPct}%` }}
              />
            </>
          )}
        </div>

        {/* Estado de exportación o aviso compacto */}
        {isExporting && (
          <div className="rounded-2xl border border-white/10 bg-[#161618] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-xs text-white/85">
              <span className="truncate">{exportStage || "Generando MP4…"}</span>
              <span className="font-mono tabular-nums">{Math.round(exportProgress)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${exportProgress}%` }}
              />
            </div>
          </div>
        )}

        {!isExporting && exportNote && (
          <div
            className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs ${
              exportNote.tone === "error"
                ? "border-red-500/35 bg-red-500/12 text-red-200"
                : "border-white/15 bg-[#161618] text-white/90"
            }`}
          >
            <span className="line-clamp-2">{exportNote.text}</span>
            <button
              type="button"
              onClick={onDismissExportNote}
              aria-label="Cerrar aviso"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Fila de herramientas: Beat · Portada · Personalizar */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSheet("beat")}
            className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full bg-[#1C1C1E] px-3 text-xs font-semibold text-white/90 active:bg-white/15"
          >
            <Music className="h-3.5 w-3.5 shrink-0 text-white/70" />
            <span className="truncate">{audioFile ? title : "Beat"}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSheet("cover")}
            className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#1C1C1E] px-3.5 text-xs font-semibold text-white/90 active:bg-white/15"
          >
            {coverImg ? (
              <span
                className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/30"
                style={{ backgroundColor: activePalette.accent }}
              />
            ) : (
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-white/70" />
            )}
            <span className="whitespace-nowrap">Portada</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSheet("customize")}
            className="flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#1C1C1E] px-3.5 text-xs font-semibold text-white/90 active:bg-white/15"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-white/70" />
            <span className="whitespace-nowrap">Personalizar</span>
          </button>
        </div>

        {/* Botón principal con el logo oficial de Instagram */}
        <button
          type="button"
          onClick={onExportMp4}
          disabled={!audioFile || isExporting}
          className="flex min-h-12 w-full items-center justify-center gap-2.5 rounded-full bg-white px-4 text-sm font-semibold text-black transition-opacity active:scale-[0.99] disabled:opacity-35"
        >
          {isExporting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <img
              src={INSTAGRAM_GLYPH_DATA_URI}
              alt=""
              width={20}
              height={20}
              className="h-5 w-5 shrink-0 object-contain"
              draggable={false}
            />
          )}
          <span>
            {isExporting
              ? `Preparando vídeo (${Math.round(exportProgress)}%)…`
              : "Subir a historia de Instagram"}
          </span>
        </button>
      </section>

      {/* Bottom sheet ligero: Beat (no tapa toda la tarjeta) */}
      {activeSheet === "beat" && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/50"
          onClick={() => setActiveSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[56dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#141416] px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between pb-3">
              <h2 className="text-sm font-semibold text-white">Elegir beat</h2>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="Cerrar selector de beat"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              {!hasSession && (
                <button
                  type="button"
                  onClick={onRequestLogin}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white px-4 text-sm font-semibold text-black active:bg-white/85"
                >
                  <Disc3 className="h-4 w-4" />
                  Inicia sesión para usar tus Beats
                </button>
              )}
              {beatProjects.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-white/10 bg-black/40 p-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-white/75">
                      <Disc3 className="h-3.5 w-3.5" />
                      Tus proyectos de Beats
                    </span>
                    {loadingBeatSource && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-white/60" />
                    )}
                  </div>
                  <select
                    aria-label="Proyecto de Beats"
                    value={selectedProjectId}
                    onChange={(e) => {
                      onSelectProjectId(e.target.value);
                      onSelectTrackId("");
                    }}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none"
                  >
                    <option value="">Selecciona proyecto…</option>
                    {beatProjects.map((proj) => (
                      <option key={proj.id} value={proj.id}>
                        {proj.title} ({proj.track_count})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Beat del proyecto"
                    value={selectedTrackId}
                    disabled={!selectedProjectId || projectTracks.length === 0 || loadingBeatSource}
                    onChange={(e) => {
                      const nextTrackId = e.target.value;
                      onSelectTrackId(nextTrackId);
                      const track = projectTracks.find((t) => t.id === nextTrackId);
                      const proj = beatProjects.find((p) => p.id === selectedProjectId);
                      const ver = track?.active_version;
                      if (!track || !ver) return;
                      const url =
                        ver.stream_url || (ver.drive_file_id ? getBeatVersionDownloadUrl(ver.id) : "");
                      if (!url) return;
                      onLoadBeatPreset({
                        trackId: track.id,
                        projectId: selectedProjectId,
                        title: track.title,
                        audioUrl: url,
                        filename: ver.original_filename || `${track.title}.mp3`,
                        coverUrl: proj?.cover_url ?? null,
                      });
                      setActiveSheet(null);
                    }}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none disabled:opacity-45"
                  >
                    <option value="">
                      {selectedProjectId
                        ? projectTracks.length > 0
                          ? "Selecciona beat…"
                          : "Sin beats en este proyecto"
                        : "Primero elige un proyecto"}
                    </option>
                    {projectTracks.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.title}
                      </option>
                    ))}
                  </select>
                  {beatSourceError && (
                    <p className="text-xs text-red-400">{beatSourceError}</p>
                  )}
                </div>
              )}

              <label className="relative flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-white/15 bg-white/10 px-4 text-sm font-semibold text-white active:bg-white/20">
                <input
                  type="file"
                  accept="audio/*"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.currentTarget.value = "";
                    if (file) {
                      onPickAudioFile(file);
                      setActiveSheet(null);
                    }
                  }}
                />
                <Music className="h-4 w-4" />
                {audioFile ? `Cambiar archivo (${audioFile.name})` : "Subir audio externo (MP3, WAV, FLAC)"}
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Minimenú de portada: galería, portada del proyecto, presets MonchiBeats y color plano */}
      {activeSheet === "cover" && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/45"
          onClick={() => setActiveSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[60dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#141416] px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between pb-3">
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-white">Portada</h2>
                {coverImg && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/8 px-2.5 py-0.5 font-mono text-[10px] text-white/70">
                    <span
                      className="h-2.5 w-2.5 rounded-full border border-white/30"
                      style={{ backgroundColor: activePalette.accent }}
                    />
                    {activePalette.accent}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {coverImg && (
                  <button
                    type="button"
                    onClick={onClearCover}
                    aria-label="Quitar portada"
                    className="flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-xs font-medium text-white/75 active:bg-white/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Quitar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Cerrar selector de portada"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {/* Subir desde galería + Portada del proyecto de Beats */}
              <div className="flex flex-wrap gap-2">
                <label className="relative flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white px-3.5 text-xs font-semibold text-black active:scale-[0.99]">
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.currentTarget.value = "";
                      if (file) {
                        onPickCoverFile(file);
                        setActiveSheet(null);
                      }
                    }}
                  />
                  <Upload className="h-4 w-4" />
                  <span>Subir foto de galería</span>
                </label>

                {projectCoverUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      onUseProjectCover();
                      setActiveSheet(null);
                    }}
                    className={`flex min-h-11 items-center gap-2 rounded-2xl border px-3 text-xs font-semibold transition-colors ${
                      activeCoverId === "project"
                        ? "border-white bg-white/15 text-white"
                        : "border-white/15 bg-[#1C1C1E] text-white/85 active:bg-white/15"
                    }`}
                  >
                    <img
                      src={projectCoverUrl}
                      alt=""
                      className="h-6 w-6 rounded-md object-cover"
                    />
                    <span>Del proyecto</span>
                  </button>
                )}
              </div>

              {/* Portadas minimalistas integradas de MonchiBeats (cero gatos) */}
              <div>
                <span className="mb-2 block text-xs font-medium text-white/60">
                  Portadas MonchiBeats
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {MINIMAL_COVER_PRESETS.map((preset) => {
                    const selected = activeCoverId === `preset:${preset.id}`;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onSelectPresetCover(preset)}
                        className={`group flex flex-col items-center gap-1 rounded-2xl p-1 transition-all ${
                          selected ? "bg-white/12 ring-2 ring-white" : "bg-[#1C1C1E]/70 active:scale-95"
                        }`}
                      >
                        <span
                          className="aspect-square w-full rounded-xl border border-white/10 shadow-inner"
                          style={{ background: preset.previewBg }}
                        />
                        <span className="w-full truncate text-center text-[10px] font-medium text-white/80">
                          {preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color plano + selector libre (en una sola fila en móvil) */}
              <div>
                <span className="mb-2 block text-xs font-medium text-white/60">
                  Color plano
                </span>
                <div className="flex items-center justify-between gap-1.5">
                  {SOLID_COVER_SWATCHES.map((sw) => {
                    const selected = activeCoverId === `solid:${sw.hex.toUpperCase()}`;
                    return (
                      <button
                        key={sw.id}
                        type="button"
                        aria-label={`Portada color ${sw.label}`}
                        onClick={() => onSelectSolidCover(sw.hex)}
                        style={{ backgroundColor: sw.hex }}
                        className={`h-8 w-8 shrink-0 rounded-full border-2 transition-transform active:scale-90 ${
                          selected ? "scale-105 border-white" : "border-white/25"
                        }`}
                      />
                    );
                  })}
                  <label className="relative flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-white/25 bg-white/10">
                    <input
                      type="color"
                      aria-label="Portada de color personalizado"
                      value={activePalette.accent}
                      onChange={(e) => onSelectSolidCover(e.target.value)}
                      className="h-11 w-11 cursor-pointer border-0 bg-transparent p-0"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom sheet ligero: Personalizar (deja visible la mitad superior de la tarjeta) */}
      {activeSheet === "customize" && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/45"
          onClick={() => setActiveSheet(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[54dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#141416] px-4 pt-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between pb-3">
              <h2 className="text-sm font-semibold text-white">Personalizar</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onResetAdjustments}
                  aria-label="Restablecer ajustes"
                  className="flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-xs font-medium text-white/80"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Cerrar personalización"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="nv-title" className="mb-1 block text-xs text-white/55">
                    Título
                  </label>
                  <input
                    id="nv-title"
                    type="text"
                    value={title}
                    onChange={(e) => onChangeTitle(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none focus:border-white/35"
                  />
                </div>
                <div>
                  <label htmlFor="nv-artist" className="mb-1 block text-xs text-white/55">
                    Artista
                  </label>
                  <input
                    id="nv-artist"
                    type="text"
                    value={artistName}
                    onChange={(e) => onChangeArtistName(e.target.value)}
                    placeholder="@808monchi"
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none focus:border-white/35"
                  />
                </div>
                <div>
                  <label htmlFor="nv-project" className="mb-1 block text-xs text-white/55">
                    Proyecto / álbum
                  </label>
                  <input
                    id="nv-project"
                    type="text"
                    value={projectName}
                    onChange={(e) => onChangeProjectName(e.target.value)}
                    placeholder={title}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none focus:border-white/35"
                  />
                </div>
                <div>
                  <label htmlFor="nv-handle" className="mb-1 block text-xs text-white/55">
                    Firma / @
                  </label>
                  <input
                    id="nv-handle"
                    type="text"
                    value={handle}
                    onChange={(e) => onChangeHandle(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-3 text-sm text-white outline-none focus:border-white/35"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-white/65">Color acento</span>
                  <span className="font-mono text-white/55">
                    {customAccent ? "Manual" : `Portada (${activePalette.accent})`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {accentPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-label={`Color acento ${preset.label}`}
                      aria-pressed={customAccent === preset.hex}
                      onClick={() => onChangeCustomAccent(preset.hex)}
                      style={preset.hex ? { backgroundColor: preset.hex } : undefined}
                      className={`flex h-9 min-w-9 items-center justify-center rounded-full border-2 px-3 text-xs font-semibold ${
                        customAccent === preset.hex ? "border-white" : "border-white/20"
                      } ${preset.hex ? "text-black/70" : "bg-white/10 text-white"}`}
                    >
                      {preset.hex ? "" : "Portada"}
                    </button>
                  ))}
                  <input
                    type="color"
                    aria-label="Acento manual"
                    value={customAccent || activePalette.accent}
                    onChange={(e) => onChangeCustomAccent(e.target.value)}
                    className="h-9 w-9 cursor-pointer rounded-full border border-white/20 bg-transparent p-0.5"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs text-white/65">Color de fondo</span>
                <div className="flex flex-wrap items-center gap-2">
                  {bgPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-label={`Fondo ${preset.label}`}
                      aria-pressed={customBg === preset.hex}
                      onClick={() => onChangeCustomBg(preset.hex)}
                      style={preset.hex ? { backgroundColor: preset.hex } : undefined}
                      className={`flex h-9 min-w-9 items-center justify-center rounded-full border-2 px-3 text-xs font-semibold ${
                        customBg === preset.hex ? "border-white" : "border-white/20"
                      } ${preset.hex ? "text-black/0" : "bg-white/10 text-white"}`}
                    >
                      {preset.hex ? "·" : "Auto"}
                    </button>
                  ))}
                  <input
                    type="color"
                    aria-label="Color de fondo personalizado"
                    value={customBg || "#121215"}
                    onChange={(e) => onChangeCustomBg(e.target.value)}
                    className="h-9 w-9 cursor-pointer rounded-full border border-white/20 bg-transparent p-0.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between text-xs text-white/65">
                    <span>Reactividad</span>
                    <span className="font-mono text-white/80 tabular-nums">{intensity.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Reactividad"
                    min={0.4}
                    max={1.8}
                    step={0.1}
                    value={intensity}
                    onChange={(e) => onChangeIntensity(Number(e.target.value))}
                    className="mt-1 h-9 w-full cursor-pointer accent-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-white/65">
                    <span>Grosor</span>
                    <span className="font-mono text-white/80 tabular-nums">{strokeScale.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Grosor de trazo"
                    min={0.6}
                    max={1.6}
                    step={0.1}
                    value={strokeScale}
                    onChange={(e) => onChangeStrokeScale(Number(e.target.value))}
                    className="mt-1 h-9 w-full cursor-pointer accent-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="nv-font" className="mb-1 block text-xs text-white/55">
                    Tipografía
                  </label>
                  <select
                    id="nv-font"
                    value={fontPreset}
                    onChange={(e) => onChangeFontPreset(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-[#1C1C1E] px-2.5 text-xs text-white outline-none"
                  >
                    {fontPresets.map((fp) => (
                      <option key={fp.id} value={fp.id}>
                        {fp.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="mb-1 block text-xs text-white/55">Calidad MP4</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["fast", "720 rápida"],
                        ["high", "1080 alta"],
                      ] as const
                    ).map(([q, label]) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onChangeExportQuality(q)}
                        className={`min-h-11 rounded-xl font-mono text-xs font-semibold ${
                          exportQuality === q
                            ? "bg-white text-black"
                            : "bg-[#1C1C1E] text-white/70"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="mb-1 mt-3 block text-xs text-white/55">FPS del MP4</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([30, 60] as const).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => onChangeExportFps(fps)}
                        className={`min-h-11 rounded-xl font-mono text-xs font-semibold ${
                          exportFps === fps
                            ? "bg-white text-black"
                            : "bg-[#1C1C1E] text-white/70"
                        }`}
                      >
                        {fps}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="divide-y divide-white/10 rounded-2xl bg-[#1C1C1E] px-3.5">
                <label className="flex min-h-11 cursor-pointer items-center justify-between text-xs text-white/85">
                  <span>Minutero</span>
                  <input
                    type="checkbox"
                    checked={showTimecode}
                    onChange={(e) => onChangeShowTimecode(e.target.checked)}
                    className="h-5 w-5 accent-white"
                  />
                </label>
                <label className="flex min-h-11 cursor-pointer items-center justify-between text-xs text-white/85">
                  <span>Marca 808monchi</span>
                  <input
                    type="checkbox"
                    checked={showWatermark}
                    onChange={(e) => onChangeShowWatermark(e.target.checked)}
                    className="h-5 w-5 accent-white"
                  />
                </label>
                {activeTemplate.supportsCoverToggle && (
                  <label className="flex min-h-11 cursor-pointer items-center justify-between text-xs text-white/85">
                    <span>Portada en onda</span>
                    <input
                      type="checkbox"
                      checked={showCoverInWave}
                      onChange={(e) => onChangeShowCoverInWave(e.target.checked)}
                      className="h-5 w-5 accent-white"
                    />
                  </label>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pantalla Exporting estilo untitled + botón final con gesto fresco para Instagram Stories */}
      {(isExporting || exportedVideo) && (
        <div
          className="fixed inset-0 z-[65] flex flex-col justify-between bg-[#0B0B0D] px-5 text-white"
          style={{
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 12px)",
            paddingBottom: "max(22px, env(safe-area-inset-bottom, 0px))",
          }}
        >
          {/* Cabecera: × cancelar/cerrar + título centrado */}
          <header className="relative flex h-12 shrink-0 items-center justify-center">
            <button
              type="button"
              onClick={isExporting ? onCancelExport : onCloseExportOverlay}
              aria-label={isExporting ? "Cancelar exportación" : "Cerrar pantalla de exportación"}
              className="absolute left-0 flex h-11 w-11 items-center justify-center rounded-full text-white/85 active:bg-white/10"
            >
              <X className="h-6 w-6" strokeWidth={2} />
            </button>
            <h2 className="text-[17px] font-semibold tracking-tight">
              {isExporting ? "Exportando" : "Listo para Historia"}
            </h2>
          </header>

          {/* Centro: tarjeta reducida (~55% ancho) congelada en el frame inicial */}
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center py-4">
            <div className="relative aspect-[9/16] w-[min(56vw,230px)] overflow-hidden rounded-[26px] border border-white/12 bg-black shadow-[0_24px_60px_rgba(0,0,0,0.75)]">
              {exportPreviewUrl ? (
                <img
                  src={exportPreviewUrl}
                  alt={title}
                  className="h-full w-full object-cover"
                  draggable={false}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#141416] text-xs text-white/40">
                  {activeTemplate.label}
                </div>
              )}
            </div>

            {clipDuration > 60 && (
              <p className="mt-3 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-[11px] text-amber-200">
                Instagram divide historias de más de 60 s
              </p>
            )}
          </div>

          {/* Pie estilo untitled: % gigante + tiempo restante + aviso, o botones con gesto fresco */}
          <div className="shrink-0 space-y-3 pb-1">
            {isExporting ? (
              <>
                <div className="text-left">
                  <div className="font-sans text-[42px] leading-none font-semibold tracking-tight tabular-nums text-white">
                    {Math.round(exportProgress)}%
                  </div>
                  <p className="mt-2 text-sm text-white/60">
                    {exportEtaLabel || "Estimando tiempo restante…"}
                  </p>
                  {exportStage && (
                    <p className="mt-0.5 font-mono text-xs text-white/45">{exportStage}</p>
                  )}
                  <p className="mt-0.5 text-sm text-white/45">
                    No cierres ni salgas de la app
                  </p>
                </div>

                <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-white transition-all duration-150"
                    style={{ width: `${Math.max(2, exportProgress)}%` }}
                  />
                </div>
              </>
            ) : (
              exportedVideo && (
                <div className="space-y-2.5">
                  <p className="text-center text-xs text-white/65">
                    {exportedVideo.summary}
                  </p>

                  {shareFeedback && (
                    <p className="rounded-2xl border border-white/15 bg-white/8 px-3.5 py-2 text-center text-xs text-white/90">
                      {shareFeedback}
                    </p>
                  )}

                  {/* Botón principal con logo oficial de Instagram y gesto fresco en Safari iOS */}
                  <button
                    type="button"
                    onClick={onShareToInstagram}
                    className="flex min-h-13 w-full items-center justify-center gap-2.5 rounded-full bg-white px-4 text-sm font-semibold text-black shadow-lg active:scale-[0.99]"
                  >
                    <img
                      src={INSTAGRAM_GLYPH_DATA_URI}
                      alt=""
                      width={22}
                      height={22}
                      className="h-[22px] w-[22px] shrink-0 object-contain"
                      draggable={false}
                    />
                    <span>Subir a historia de Instagram</span>
                  </button>

                  <button
                    type="button"
                    onClick={onDownloadExportedMp4}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1C1C1E] px-4 text-xs font-semibold text-white/85 active:bg-white/15"
                  >
                    <Download className="h-4 w-4" />
                    <span>Guardar MP4</span>
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
