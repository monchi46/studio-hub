import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Check, Film, RefreshCw, Scissors, ShieldCheck, Sparkles, Wand2, X } from "lucide-react";
import { AlertBanner, Button, CatMascot } from "../../core/ui";
import {
  datamoshStudioNativeDesktop,
  deleteTempFile,
  isMonchiEditorDesktop,
  stageBlobToTempFile,
} from "./desktopBridge";
import {
  ASPECT_DIMENSIONS,
  getBarDuration,
  getClipSourceRange,
  type AspectRatio,
  type EditorProject,
  type MediaAsset,
} from "./model";
import {
  runRealDatamoshWeb,
  type DatamoshBloomSubtype,
  type DatamoshStudioMode,
  type DatamoshVectorStyle,
} from "./realDatamoshWeb";

interface DatamoshStudioModalProps {
  open: boolean;
  onClose: () => void;
  project: EditorProject;
  playhead: number;
  mediaBlobs: Map<string, Blob>;
  onInsertBakedClip: (blob: Blob, label: string, insertAtSec: number) => Promise<void>;
}

interface ModeCardMeta {
  id: DatamoshStudioMode;
  label: string;
  tagline: string;
  sampleVideo: string;
  needsTwoClips?: boolean;
  desktopOnly?: boolean;
  defaultRepeat: number;
  maxRepeat: number;
}

const MODE_CARDS: ModeCardMeta[] = [
  {
    id: "cut",
    label: "Derretir entre 2 vídeos",
    tagline: "El movimiento del clip B arrastra y derrite la imagen del clip A.",
    sampleVideo: "/datamosh-samples/cut.mp4",
    needsTwoClips: true,
    defaultRepeat: 3,
    maxRepeat: 6,
  },
  {
    id: "bloom",
    label: "Estirar / explotar un momento",
    tagline: "Congela y estira el movimiento justo en el segundo que elijas.",
    sampleVideo: "/datamosh-samples/bloom.mp4",
    defaultRepeat: 6,
    maxRepeat: 12,
  },
  {
    id: "transfer",
    label: "Foto o plano vivo",
    tagline: "Una foto o clip quieto (A) se mueve siguiendo el movimiento de B.",
    sampleVideo: "/datamosh-samples/transfer.mp4",
    needsTwoClips: true,
    defaultRepeat: 2,
    maxRepeat: 4,
  },
  {
    id: "bpm",
    label: "Glitch al ritmo del beat",
    tagline: "Lanza golpes de datamosh clavados al BPM del proyecto.",
    sampleVideo: "/datamosh-samples/bpm.mp4",
    defaultRepeat: 4,
    maxRepeat: 6,
  },
  {
    id: "vectors",
    label: "Derretido líquido (Vectores)",
    tagline: "Deforma los vectores reales hacia abajo, en espiral o multiplicado.",
    sampleVideo: "/datamosh-samples/vectors.mp4",
    desktopOnly: true,
    defaultRepeat: 4,
    maxRepeat: 6,
  },
];

interface SourceChoice {
  id: string; // "clip:<clipId>" or "media:<mediaId>"
  asset: MediaAsset;
  label: string;
  trimStart: number;
  duration: number;
  timelineStart?: number;
}

function getPreviewAspectClass(ratio: AspectRatio): string {
  switch (ratio) {
    case "16:9":
      return "aspect-video";
    case "1:1":
      return "aspect-square";
    case "4:5":
      return "aspect-[4/5]";
    case "9:16":
    default:
      return "aspect-[9/16]";
  }
}

function SampleCardThumb({
  src,
  active,
  hovered,
}: {
  src: string;
  active: boolean;
  hovered: boolean;
}) {
  const vidRef = useRef<HTMLVideoElement | null>(null);
  const shouldPlay = active || hovered;

  useEffect(() => {
    const v = vidRef.current;
    if (!v) return;
    if (shouldPlay) {
      void v.play().catch(() => undefined);
    } else {
      v.pause();
    }
  }, [shouldPlay]);

  return (
    <div className="relative h-[50px] w-[76px] shrink-0 overflow-hidden rounded-[8px] border border-white/10 bg-black">
      <video
        ref={vidRef}
        src={src}
        loop
        muted
        playsInline
        preload="metadata"
        className="h-full w-full object-cover"
      />
      {active && (
        <span className="absolute right-1 bottom-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#f5c518] text-black">
          <Check className="h-3 w-3 stroke-[3]" />
        </span>
      )}
    </div>
  );
}

export function DatamoshStudioModal({
  open,
  onClose,
  project,
  playhead,
  mediaBlobs,
  onInsertBakedClip,
}: DatamoshStudioModalProps) {
  const isDesktop = isMonchiEditorDesktop();

  // Lista unificada: primero los clips reales de la timeline (con su tramo recortado), luego los medios sueltos
  const { allVisualChoices, videoChoices } = useMemo(() => {
    const mediaById = new Map(project.media.map((m) => [m.id, m]));
    const timelineClips = project.clips
      .filter((c) => c.track === "video" && c.mediaId && !c.disabled)
      .sort((a, b) => a.start - b.start);

    const visual: SourceChoice[] = [];
    const seenClipMediaIds = new Set<string>();

    timelineClips.forEach((clip, idx) => {
      const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
      if (!asset || (asset.kind !== "video" && asset.kind !== "image")) return;
      seenClipMediaIds.add(asset.id);
      const range = getClipSourceRange(clip);
      const isTrimmed =
        asset.kind === "video" &&
        (range.start > 0.08 || Math.abs(range.end - (asset.duration || range.end)) > 0.15);
      const icon = asset.kind === "image" ? "🖼 " : "🎬 ";
      const rangeTxt = isTrimmed
        ? ` (${range.start.toFixed(1)}s–${range.end.toFixed(1)}s)`
        : ` (${clip.duration.toFixed(1)}s)`;
      visual.push({
        id: `clip:${clip.id}`,
        asset,
        label: `${icon}Clip ${idx + 1} · ${clip.label || asset.name}${rangeTxt}`,
        trimStart: asset.kind === "video" ? range.start : 0,
        duration: Math.max(0.25, asset.kind === "video" ? range.end - range.start : clip.duration),
        timelineStart: clip.start,
      });
    });

    for (const m of project.media) {
      if (m.internal || (m.kind !== "video" && m.kind !== "image")) continue;
      if (seenClipMediaIds.has(m.id)) continue;
      const icon = m.kind === "image" ? "🖼 " : "🎬 ";
      visual.push({
        id: `media:${m.id}`,
        asset: m,
        label: `${icon}${m.name} (${(m.duration || 3).toFixed(1)}s)`,
        trimStart: 0,
        duration: Math.max(0.25, m.duration || 3),
      });
    }

    return {
      allVisualChoices: visual,
      videoChoices: visual.filter((c) => c.asset.kind === "video"),
    };
  }, [project.clips, project.media]);

  const [mode, setMode] = useState<DatamoshStudioMode>("cut");
  const [hoveredMode, setHoveredMode] = useState<DatamoshStudioMode | null>(null);
  const [sourceAId, setSourceAId] = useState<string>("");
  const [sourceBId, setSourceBId] = useState<string>("");
  const [bloomSubtype, setBloomSubtype] = useState<DatamoshBloomSubtype>("bloom");
  const [atSec, setAtSec] = useState<number>(0.8);
  const [durationSec, setDurationSec] = useState<number>(2.0);
  const [repeatFactor, setRepeatFactor] = useState<number>(3);
  const [beatDivision, setBeatDivision] = useState<number>(1);
  const [vectorStyle, setVectorStyle] = useState<DatamoshVectorStyle>("gravity");
  const [strength, setStrength] = useState<number>(70);
  const [autoPreview, setAutoPreview] = useState<boolean>(true);

  const [previewBusy, setPreviewBusy] = useState(false);
  const [bakeBusy, setBakeBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewEngine, setPreviewEngine] = useState<string>("");

  const previewAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef<number>(0);
  const wasOpenRef = useRef<boolean>(false);
  const previewUrlRef = useRef<string | null>(null);
  const stagedPathsRef = useRef<Map<string, string>>(new Map());
  const previewInFlightRef = useRef<Promise<unknown> | null>(null);
  const pendingPreviewRef = useRef<boolean>(false);
  const runPreviewLatestRef = useRef<(() => Promise<void>) | null>(null);

  // Auto-detectar clips de la timeline SOLO al abrir el modal
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      previewAbortRef.current?.abort();
      const paths = Array.from(stagedPathsRef.current.values());
      stagedPathsRef.current.clear();
      for (const p of paths) {
        void deleteTempFile(p);
      }
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setError(null);

    const currentChoice =
      allVisualChoices.find(
        (c) =>
          c.timelineStart !== undefined &&
          playhead >= c.timelineStart &&
          playhead < c.timelineStart + c.duration
      ) ??
      videoChoices[0] ??
      allVisualChoices[0];

    const nextVideoChoice = videoChoices.find(
      (c) =>
        currentChoice &&
        c.id !== currentChoice.id &&
        (c.timelineStart === undefined ||
          currentChoice.timelineStart === undefined ||
          c.timelineStart >= currentChoice.timelineStart)
    ) ?? videoChoices.find((c) => currentChoice && c.id !== currentChoice.id);

    const defaultA = currentChoice?.id ?? "";
    const defaultB = nextVideoChoice?.id ?? "";

    setSourceAId(defaultA);
    setSourceBId(defaultB);

    if (currentChoice) {
      const maxAt = Math.max(0.2, currentChoice.duration - 0.15);
      const rel =
        currentChoice.timelineStart !== undefined
          ? playhead - currentChoice.timelineStart
          : currentChoice.duration * 0.4;
      setAtSec(Number(Math.max(0.1, Math.min(maxAt, rel)).toFixed(2)));
    }

    if (currentChoice?.asset.kind === "image" && defaultB) {
      setMode("transfer");
      setRepeatFactor(2);
    } else if (defaultA && defaultB) {
      setMode("cut");
      setRepeatFactor(3);
    } else {
      setMode("bloom");
      setRepeatFactor(6);
    }
  }, [open, allVisualChoices, videoChoices, playhead]);

  // Liberar URL de preview SOLO al desmontar
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  // Cerrar con Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !bakeBusy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, bakeBusy, onClose]);

  const choiceA = useMemo(() => {
    const pool = mode === "transfer" ? allVisualChoices : videoChoices;
    return pool.find((c) => c.id === sourceAId) ?? pool[0];
  }, [mode, allVisualChoices, videoChoices, sourceAId]);

  const choiceB = useMemo(
    () => videoChoices.find((c) => c.id === sourceBId),
    [videoChoices, sourceBId]
  );

  // Si cambiamos desde "transfer" (con imagen en A) a otro modo que requiere vídeo, ajustar A automáticamente
  useEffect(() => {
    if (!open) return;
    if (mode !== "transfer" && choiceA && choiceA.id !== sourceAId) {
      setSourceAId(choiceA.id);
    }
  }, [open, mode, choiceA, sourceAId]);

  // Mantener atSec dentro de la duración real del Clip A seleccionado
  const maxAtSecA = Math.max(0.3, Number(((choiceA?.duration ?? 4) - 0.1).toFixed(2)));
  useEffect(() => {
    if (atSec > maxAtSecA) {
      setAtSec(Number(Math.max(0.1, maxAtSecA * 0.5).toFixed(2)));
    }
  }, [atSec, maxAtSecA]);

  const barSec = getBarDuration(project.bpm || 140);
  const activeCard = MODE_CARDS.find((c) => c.id === mode) ?? MODE_CARDS[0];

  const handleSelectMode = (nextMode: DatamoshStudioMode) => {
    const card = MODE_CARDS.find((c) => c.id === nextMode);
    if (card?.desktopOnly && !isDesktop) {
      setError("El modo Derretido líquido (Vectores) usa FFglitch y solo está disponible en Windows.");
      return;
    }
    setError(null);
    setMode(nextMode);
    if (card) {
      setRepeatFactor((prev) => Math.max(1, Math.min(card.maxRepeat, prev || card.defaultRepeat)));
    }
  };

  const ensureStagedPath = useCallback(
    async (asset: MediaAsset, blob: Blob): Promise<string | null> => {
      if (!isDesktop) return null;
      const existing = stagedPathsRef.current.get(asset.id);
      if (existing) return existing;
      const ext = asset.kind === "image" ? "png" : "mp4";
      const staged = await stageBlobToTempFile(blob, `mosh_cache_${asset.id}.${ext}`);
      stagedPathsRef.current.set(asset.id, staged);
      return staged;
    },
    [isDesktop]
  );

  const runRender = useCallback(
    async (quality: "preview" | "final") => {
      if (!choiceA) {
        if (quality === "final") setError("Importa primero al menos un vídeo en tu proyecto.");
        return null;
      }
      const assetA = choiceA.asset;
      const blobA = mediaBlobs.get(assetA.id);
      if (!blobA) {
        if (quality === "final") setError("No se encontró el archivo del Clip A.");
        return null;
      }

      let blobB: Blob | null = null;
      const assetB = choiceB?.asset;
      if (mode === "cut" || mode === "transfer") {
        if (!choiceB || !assetB) {
          if (quality === "final") setError("Elige un segundo vídeo (Clip B) para este efecto.");
          return null;
        }
        blobB = mediaBlobs.get(assetB.id) ?? null;
        if (!blobB) {
          if (quality === "final") setError("No se encontró el archivo del Clip B.");
          return null;
        }
      }

      if (mode === "vectors" && !isDesktop) {
        setError("El modo Derretido líquido (Vectores) solo funciona en la app de Windows.");
        return null;
      }

      // Evitar colisión de dos FFmpeg simultáneos
      if (quality === "preview" && previewInFlightRef.current) {
        pendingPreviewRef.current = true;
        previewAbortRef.current?.abort();
        return null;
      }
      if (quality === "final" && previewInFlightRef.current) {
        previewAbortRef.current?.abort();
        pendingPreviewRef.current = false;
        await previewInFlightRef.current.catch(() => undefined);
      }

      previewAbortRef.current?.abort();
      const ac = new AbortController();
      previewAbortRef.current = ac;
      const mySeq = ++previewSeqRef.current;

      setError(null);
      if (quality === "final") {
        setBakeBusy(true);
        setProgress(5);
        setStage("Generando clip en alta calidad…");
      } else {
        setPreviewBusy(true);
        setProgress(8);
        setStage("Actualizando vista previa…");
      }

      const dims = ASPECT_DIMENSIONS[project.aspectRatio];
      const scale =
        quality === "preview"
          ? Math.min(1, 360 / Math.min(dims.w, dims.h))
          : isDesktop
            ? 1
            : 0.66;
      const targetW = Math.max(240, Math.floor((dims.w * scale) / 2) * 2);
      const targetH = Math.max(240, Math.floor((dims.h * scale) / 2) * 2);

      const execPromise = (async () => {
        try {
          let result: { blob: Blob; engine: string } | null = null;

          if (isDesktop) {
            const stagedA = await ensureStagedPath(assetA, blobA);
            const stagedB = assetB && blobB ? await ensureStagedPath(assetB, blobB) : null;

            result = await datamoshStudioNativeDesktop({
              mode,
              blobA,
              stagedPathA: stagedA,
              isImageA: assetA.kind === "image",
              clipAStartSec: choiceA.trimStart,
              clipADurationSec: choiceA.duration,
              blobB,
              stagedPathB: stagedB,
              clipBStartSec: choiceB?.trimStart,
              clipBDurationSec: choiceB?.duration,
              bloomSubtype,
              atSec,
              durationSec,
              repeatFactor,
              bpm: project.bpm || 140,
              beatDivision,
              vectorStyle,
              strength,
              width: targetW,
              height: targetH,
              previewMode: quality === "preview",
              onProgress: (pct, st) => {
                if (mySeq === previewSeqRef.current) {
                  setProgress(pct);
                  setStage(st);
                }
              },
            });
          }

          if (!result) {
            if (mode === "vectors") {
              throw new Error("El modo Vectores solo está disponible en Windows.");
            }
            result = await runRealDatamoshWeb({
              mode,
              blobA,
              isImageA: assetA.kind === "image",
              clipAStartSec: choiceA.trimStart,
              clipADurationSec: choiceA.duration,
              blobB,
              clipBStartSec: choiceB?.trimStart,
              clipBDurationSec: choiceB?.duration,
              bloomSubtype,
              atSec,
              durationSec,
              repeatFactor,
              bpm: project.bpm || 140,
              beatDivision,
              width: targetW,
              height: targetH,
              fps: quality === "preview" ? 24 : 30,
              onProgress: (pct, st) => {
                if (mySeq === previewSeqRef.current) {
                  setProgress(pct);
                  setStage(st);
                }
              },
              signal: ac.signal,
            });
          }

          if (ac.signal.aborted && quality === "preview") return null;

          if (quality === "preview") {
            const nextUrl = URL.createObjectURL(result.blob);
            const oldUrl = previewUrlRef.current;
            previewUrlRef.current = nextUrl;
            setPreviewUrl(nextUrl);
            setPreviewEngine(result.engine);
            if (oldUrl) {
              window.setTimeout(() => URL.revokeObjectURL(oldUrl), 300);
            }
          }
          return result;
        } catch (err) {
          if ((err as Error)?.name !== "AbortError" && mySeq === previewSeqRef.current) {
            setError(err instanceof Error ? err.message : "Error generando la vista previa.");
          }
          return null;
        } finally {
          if (quality === "final") {
            setBakeBusy(false);
          } else {
            previewInFlightRef.current = null;
            if (pendingPreviewRef.current) {
              pendingPreviewRef.current = false;
              window.setTimeout(() => {
                void runPreviewLatestRef.current?.();
              }, 60);
            } else {
              setPreviewBusy(false);
            }
          }
        }
      })();

      if (quality === "preview") {
        previewInFlightRef.current = execPromise;
      }
      return await execPromise;
    },
    [
      choiceA,
      choiceB,
      atSec,
      beatDivision,
      bloomSubtype,
      durationSec,
      ensureStagedPath,
      isDesktop,
      mediaBlobs,
      mode,
      project.aspectRatio,
      project.bpm,
      repeatFactor,
      strength,
      vectorStyle,
    ]
  );

  runPreviewLatestRef.current = async () => {
    await runRender("preview");
  };

  // Auto-actualizar preview ~350ms tras tocar cualquier parámetro
  useEffect(() => {
    if (!open || !autoPreview || bakeBusy || !choiceA) return;
    if ((mode === "cut" || mode === "transfer") && !choiceB) return;
    if (mode === "vectors" && !isDesktop) return;

    const timer = window.setTimeout(() => {
      void runRender("preview");
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    open,
    autoPreview,
    bakeBusy,
    choiceA,
    choiceB,
    mode,
    bloomSubtype,
    atSec,
    durationSec,
    repeatFactor,
    beatDivision,
    vectorStyle,
    strength,
    isDesktop,
    runRender,
  ]);

  const handleUsePlayhead = () => {
    if (!choiceA) return;
    const rel =
      choiceA.timelineStart !== undefined ? playhead - choiceA.timelineStart : playhead;
    const clamped = Math.max(0.1, Math.min(maxAtSecA, rel));
    setAtSec(Number(clamped.toFixed(2)));
  };

  const handleSwapAB = () => {
    if (!choiceA || !choiceB) return;
    if (mode === "cut" && choiceB.asset.kind !== "video") return;
    const prevA = choiceA.id;
    const prevB = choiceB.id;
    setSourceAId(prevB);
    setSourceBId(prevA);
  };

  async function handleBakeAndInsert() {
    const res = await runRender("final");
    if (!res) return;
    const modeLabel = MODE_CARDS.find((c) => c.id === mode)?.label ?? "Datamosh";
    await onInsertBakedClip(res.blob, `Datamosh · ${modeLabel}`, playhead);
    onClose();
  }

  if (!open) return null;

  const canRender =
    Boolean(choiceA) && (!activeCard.needsTwoClips || Boolean(choiceB)) && (!activeCard.desktopOnly || isDesktop);

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Estudio de Datamosh"
      onClick={(e) => {
        if (e.target === e.currentTarget && !bakeBusy) {
          previewAbortRef.current?.abort();
          onClose();
        }
      }}
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-[20px] border border-[var(--border)] bg-[#1a1a1a] text-white">
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[#202020] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#f5c518]" />
              <h2 className="truncate text-[16px] font-bold">Estudio de Datamosh</h2>
              <span className="hidden items-center gap-1 rounded-full bg-white/8 px-2 py-0.5 text-[10.5px] font-medium text-[var(--label-2)] sm:inline-flex">
                <ShieldCheck className="h-3 w-3 text-[#f5c518]" />
                Anti-verde activo
              </span>
            </div>
            <p className="text-[12px] text-[var(--label-2)]">
              Trabaja directamente sobre los tramos recortados de tu línea de tiempo.
            </p>
          </div>
          <button
            type="button"
            disabled={bakeBusy}
            onClick={() => {
              previewAbortRef.current?.abort();
              onClose();
            }}
            aria-label="Cerrar estudio"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#262626] text-[var(--label-2)] hover:bg-[#2e2e2e] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Cuerpo en 2 columnas */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1.12fr_0.88fr] lg:overflow-hidden">
          {/* COLUMNA IZQUIERDA: 1 · Estilo + 2 · Clips y ajuste */}
          <div className="space-y-4 p-4 sm:p-5 lg:overflow-y-auto">
            {/* 1. ESTILO DE DATAMOSH */}
            <section className="space-y-2">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                1 · Elige el estilo
              </span>
              <div className="space-y-1.5">
                {MODE_CARDS.map((card) => {
                  const selected = mode === card.id;
                  const locked = Boolean(card.desktopOnly && !isDesktop);
                  return (
                    <button
                      key={card.id}
                      type="button"
                      disabled={bakeBusy}
                      onMouseEnter={() => setHoveredMode(card.id)}
                      onMouseLeave={() => setHoveredMode((h) => (h === card.id ? null : h))}
                      onClick={() => handleSelectMode(card.id)}
                      className={`flex w-full items-center gap-3 rounded-[13px] border p-2 text-left transition-colors ${
                        selected
                          ? "border-[#f5c518] bg-[#262626]"
                          : "border-[var(--border)] bg-[#202020] hover:bg-[#262626]"
                      } ${locked ? "opacity-55" : ""}`}
                    >
                      <SampleCardThumb
                        src={card.sampleVideo}
                        active={selected}
                        hovered={hoveredMode === card.id}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-bold text-white">
                            {card.label}
                          </span>
                          {card.needsTwoClips && (
                            <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--label-2)]">
                              2 clips
                            </span>
                          )}
                          {card.desktopOnly && (
                            <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-[var(--label-2)]">
                              Solo PC
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--label-2)]">
                          {card.tagline}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 2. CLIPS Y AJUSTES */}
            <section className="space-y-3.5 rounded-[16px] border border-[var(--border)] bg-[#202020] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  2 · Tus clips y ajustes
                </span>
                {activeCard.needsTwoClips && choiceA && choiceB && (
                  <button
                    type="button"
                    disabled={bakeBusy}
                    onClick={handleSwapAB}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[#262626] px-2.5 py-1 text-[11px] font-semibold text-[var(--label-2)] hover:border-[#f5c518] hover:text-white"
                    title="Intercambiar Clip A y Clip B"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    Intercambiar A ⇄ B
                  </button>
                )}
              </div>

              <div className={`grid gap-2.5 ${activeCard.needsTwoClips ? "sm:grid-cols-2" : ""}`}>
                <label className="space-y-1">
                  <span className="block text-[11.5px] font-medium text-[var(--label-2)]">
                    {mode === "transfer" ? "Imagen o clip base (A)" : "Clip principal (A)"}
                  </span>
                  <select
                    value={choiceA?.id ?? ""}
                    disabled={bakeBusy}
                    onChange={(e) => setSourceAId(e.target.value)}
                    className="w-full rounded-[10px] border border-[var(--border)] bg-[#262626] px-2.5 py-2 text-[12px] text-white"
                  >
                    {(mode === "transfer" ? allVisualChoices : videoChoices).length === 0 && (
                      <option value="">— Primero añade un vídeo al proyecto —</option>
                    )}
                    {(mode === "transfer" ? allVisualChoices : videoChoices).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                {activeCard.needsTwoClips && (
                  <label className="space-y-1">
                    <span className="block text-[11.5px] font-medium text-[var(--label-2)]">
                      {mode === "transfer" ? "Clip que aporta el movimiento (B)" : "Segundo clip (B)"}
                    </span>
                    <select
                      value={choiceB?.id ?? ""}
                      disabled={bakeBusy}
                      onChange={(e) => setSourceBId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--border)] bg-[#262626] px-2.5 py-2 text-[12px] text-white"
                    >
                      <option value="">— Elige el clip B —</option>
                      {videoChoices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {activeCard.needsTwoClips && !choiceB && (
                <p className="rounded-[10px] border border-[#f5c518]/30 bg-[#f5c518]/10 px-3 py-2 text-[11.5px] text-[#f5c518]">
                  Necesitas elegir un Clip B arriba (o importa un segundo vídeo en la timeline) para este efecto.
                </p>
              )}

              {/* Selector visual del segundo exacto dentro del Clip A (disponible en "cut" y "bloom") */}
              {(mode === "cut" || mode === "bloom") && choiceA && choiceA.asset.kind === "video" && (
                <div className="space-y-1.5 rounded-[12px] border border-white/8 bg-[#181818] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="font-medium text-white">
                      {mode === "cut" ? "Momento del salto A → B" : "Momento donde empieza el efecto"}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[#f5c518]">
                        {atSec.toFixed(2)}s / {choiceA.duration.toFixed(1)}s
                      </span>
                      <button
                        type="button"
                        onClick={handleUsePlayhead}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[#262626] px-2 py-0.5 text-[10.5px] font-semibold text-white hover:border-[#f5c518]"
                      >
                        <Scissors className="h-3 w-3" />
                        Usar cursor
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={maxAtSecA}
                    step={0.05}
                    value={Math.min(maxAtSecA, atSec)}
                    onChange={(e) => setAtSec(Number(e.target.value))}
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              )}

              {/* Controles específicos de cada modo */}
              {mode === "cut" && (
                <div className="space-y-3 pt-0.5">
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Duración del derretido (Clip B)</span>
                      <span className="font-mono text-[#f5c518]">{durationSec.toFixed(1)} s</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={5}
                      step={0.1}
                      value={durationSec}
                      onChange={(e) => setDurationSec(Number(e.target.value))}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Fuerza del impacto en el corte</span>
                      <span className="font-mono text-[#f5c518]">{Math.min(6, repeatFactor)}×</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={6}
                      step={1}
                      value={Math.min(6, repeatFactor)}
                      onChange={(e) => setRepeatFactor(Number(e.target.value))}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
              )}

              {mode === "bloom" && (
                <div className="space-y-3 pt-0.5">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: "glide", label: "Pintura líquida", sub: "Estira 1 instante" },
                        { id: "bloom", label: "Explosión", sub: "Ráfaga fuerte" },
                        { id: "echo", label: "Eco fantasma", sub: "Repite bucle" },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setBloomSubtype(s.id)}
                        className={`flex flex-col items-start rounded-[10px] border px-2.5 py-1.5 text-left ${
                          bloomSubtype === s.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[#262626] text-white"
                        }`}
                      >
                        <span className="text-[11.5px] font-bold">{s.label}</span>
                        <span className="text-[10px] opacity-75">{s.sub}</span>
                      </button>
                    ))}
                  </div>

                  {bloomSubtype === "glide" ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-medium text-white">Cuánto tiempo se estira</span>
                        <span className="font-mono text-[#f5c518]">{durationSec.toFixed(2)} s</span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={4}
                        step={0.05}
                        value={Math.min(4, durationSec)}
                        onChange={(e) => setDurationSec(Number(e.target.value))}
                        className="w-full accent-[#f5c518]"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: "½ compás", sec: barSec * 0.5 },
                          { label: "1 compás", sec: barSec },
                          { label: "2 compases", sec: Math.min(4, barSec * 2) },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setDurationSec(Number(preset.sec.toFixed(2)))}
                            className="rounded-full border border-[var(--border)] bg-[#262626] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--label-2)] hover:border-[#f5c518] hover:text-white"
                          >
                            {preset.label} ({project.bpm} BPM)
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div className="mb-1 flex justify-between text-[12px]">
                        <span className="font-medium text-white">Fuerza del estirado</span>
                        <span className="font-mono text-[#f5c518]">{Math.min(12, repeatFactor)}×</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={12}
                        step={1}
                        value={Math.min(12, repeatFactor)}
                        onChange={(e) => setRepeatFactor(Number(e.target.value))}
                        className="w-full accent-[#f5c518]"
                      />
                    </div>
                  )}
                </div>
              )}

              {mode === "transfer" && (
                <div className="pt-0.5">
                  <div className="mb-1 flex justify-between text-[12px]">
                    <span className="font-medium text-white">Cuánto empuja el movimiento de B</span>
                    <span className="font-mono text-[#f5c518]">{Math.min(4, repeatFactor)}×</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={4}
                    step={1}
                    value={Math.min(4, repeatFactor)}
                    onChange={(e) => setRepeatFactor(Number(e.target.value))}
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              )}

              {mode === "bpm" && (
                <div className="space-y-3 pt-0.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--label-2)]">Ritmo sincronizado</span>
                    <span className="rounded-full bg-[#f5c518]/15 px-2.5 py-0.5 font-mono font-bold text-[#f5c518]">
                      {project.bpm} BPM
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { div: 0.5, label: "Muy rápido" },
                      { div: 1, label: "Cada golpe" },
                      { div: 2, label: "Cada 2" },
                      { div: 4, label: "Cada compás" },
                    ].map((opt) => (
                      <button
                        key={opt.div}
                        type="button"
                        onClick={() => setBeatDivision(opt.div)}
                        className={`min-h-[32px] rounded-[9px] border px-1.5 text-[11px] font-semibold ${
                          beatDivision === opt.div
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[#262626] text-[var(--label-2)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Fuerza de cada golpe</span>
                      <span className="font-mono text-[#f5c518]">{Math.min(6, repeatFactor)}×</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={6}
                      step={1}
                      value={Math.min(6, repeatFactor)}
                      onChange={(e) => setRepeatFactor(Number(e.target.value))}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
              )}

              {mode === "vectors" && (
                <div className="space-y-3 pt-0.5">
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {(
                      [
                        { id: "gravity", label: "Hacia abajo" },
                        { id: "amplify", label: "Exagerado" },
                        { id: "vortex", label: "Espiral" },
                        { id: "invert", label: "Al revés" },
                      ] as const
                    ).map((vs) => (
                      <button
                        key={vs.id}
                        type="button"
                        onClick={() => setVectorStyle(vs.id)}
                        className={`min-h-[32px] rounded-[9px] border text-[11.5px] font-semibold ${
                          vectorStyle === vs.id
                            ? "border-[#f5c518] bg-[#f5c518] text-black"
                            : "border-[var(--border)] bg-[#262626] text-[var(--label-2)]"
                        }`}
                      >
                        {vs.label}
                      </button>
                    ))}
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Cantidad de derretido</span>
                      <span className="font-mono text-[#f5c518]">{strength}%</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={100}
                      step={5}
                      value={strength}
                      onChange={(e) => setStrength(Number(e.target.value))}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* COLUMNA DERECHA: VISTA PREVIA EN DIRECTO */}
          <div className="flex flex-col justify-between gap-4 border-t border-[var(--border)] bg-[#141414] p-4 sm:p-5 lg:border-t-0 lg:border-l">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-bold text-white">
                  <Film className="h-4 w-4 shrink-0 text-[#f5c518]" />
                  <span className="truncate">Vista previa · {activeCard.label}</span>
                </span>
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-[var(--label-2)]">
                  <input
                    type="checkbox"
                    checked={autoPreview}
                    onChange={(e) => setAutoPreview(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#f5c518]"
                  />
                  Auto-actualizar
                </label>
              </div>

              {/* Visor adaptado al formato real del proyecto */}
              <div className="relative flex min-h-[240px] max-h-[430px] w-full items-center justify-center overflow-hidden rounded-[16px] border border-[var(--border)] bg-black">
                <div
                  className={`relative flex max-h-[430px] w-full items-center justify-center ${getPreviewAspectClass(
                    project.aspectRatio
                  )}`}
                >
                  {previewUrl ? (
                    <video
                      key={previewUrl}
                      src={previewUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      controls
                      className={`h-full w-full object-contain transition-opacity duration-150 ${
                        previewBusy ? "opacity-45" : "opacity-100"
                      }`}
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-2 px-6 text-center">
                      <CatMascot variant="idle" size={64} interactive={false} />
                      <p className="text-[12.5px] font-medium text-[var(--label-2)]">
                        {!choiceA
                          ? "Añade un vídeo a tu proyecto para ver la vista previa aquí."
                          : activeCard.needsTwoClips && !choiceB
                            ? "Elige un Clip B para ver cómo se derriten juntos."
                            : "Preparando la vista previa de tu clip…"}
                      </p>
                    </div>
                  )}
                </div>

                {(previewBusy || bakeBusy) && (
                  <div className="absolute inset-x-3 bottom-3 flex items-center gap-2.5 rounded-[12px] border border-white/15 bg-black/85 px-3 py-2">
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f5c518]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                        <span className="truncate">
                          {bakeBusy ? stage || "Guardando en alta calidad…" : stage || "Actualizando vista previa…"}
                        </span>
                        <span className="font-mono text-[#f5c518]">{progress}%</span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/15">
                        <div
                          className="h-full rounded-full bg-[#f5c518] transition-all duration-150"
                          style={{ width: `${Math.max(8, Math.min(100, progress))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--label-3)]">
                <span>{previewEngine ? `Motor: ${previewEngine}` : "Listo para generar"}</span>
                <button
                  type="button"
                  disabled={previewBusy || bakeBusy || !canRender}
                  onClick={() => void runRender("preview")}
                  className="inline-flex items-center gap-1 text-[var(--label-2)] hover:text-white disabled:opacity-40"
                >
                  <RefreshCw className="h-3 w-3" />
                  Actualizar ahora
                </button>
              </div>

              {error && <AlertBanner tone="error">{error}</AlertBanner>}
            </div>

            {/* Botón final */}
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={bakeBusy || !canRender}
                leftIcon={<Wand2 className="h-4 w-4" />}
                onClick={() => void handleBakeAndInsert()}
                className="w-full"
              >
                {bakeBusy
                  ? `Guardando en alta calidad (${progress}%)…`
                  : "Guardar en alta calidad y poner en la timeline"}
              </Button>
              <p className="text-center text-[11px] text-[var(--label-3)]">
                Se añade como un clip nuevo en tu cursor sin borrar el vídeo original (deshacer con Ctrl+Z).
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
