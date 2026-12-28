import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Film, RefreshCw, Scissors, Sparkles, Wand2, X } from "lucide-react";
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
}

const MODE_CARDS: ModeCardMeta[] = [
  {
    id: "cut",
    label: "Derretir entre 2 vídeos",
    tagline: "El movimiento del vídeo B arrastra y derrite la imagen del vídeo A.",
    sampleVideo: "/datamosh-samples/cut.mp4",
    needsTwoClips: true,
  },
  {
    id: "bloom",
    label: "Estirar / explotar un momento",
    tagline: "Congela y estira el movimiento justo en el segundo que elijas.",
    sampleVideo: "/datamosh-samples/bloom.mp4",
  },
  {
    id: "transfer",
    label: "Foto o plano vivo",
    tagline: "Una foto o vídeo quieto (A) se mueve siguiendo el movimiento de otro vídeo (B).",
    sampleVideo: "/datamosh-samples/transfer.mp4",
    needsTwoClips: true,
  },
  {
    id: "bpm",
    label: "Glitch al ritmo del beat",
    tagline: "Lanza golpes de datamosh clavados al BPM general del proyecto.",
    sampleVideo: "/datamosh-samples/bpm.mp4",
  },
  {
    id: "vectors",
    label: "Derretido líquido (Vectores)",
    tagline: "Deforma el movimiento real hacia abajo, en espiral o multiplicado.",
    sampleVideo: "/datamosh-samples/vectors.mp4",
    desktopOnly: true,
  },
];

interface DatamoshPreset {
  id: string;
  name: string;
  hint: string;
  mode: DatamoshStudioMode;
  bloomSubtype?: DatamoshBloomSubtype;
  durationSec?: number;
  repeatFactor?: number;
  beatDivision?: number;
  vectorStyle?: DatamoshVectorStyle;
  strength?: number;
  desktopOnly?: boolean;
}

const PRESETS: DatamoshPreset[] = [
  {
    id: "classic-cut",
    name: "Videoclip clásico",
    hint: "Salto A → B derritiéndose",
    mode: "cut",
    durationSec: 2.0,
    repeatFactor: 3,
  },
  {
    id: "drop-hit",
    name: "Explosión en el drop",
    hint: "Golpe fuerte en el cursor",
    mode: "bloom",
    bloomSubtype: "bloom",
    repeatFactor: 8,
  },
  {
    id: "slow-melt",
    name: "Derretido lento",
    hint: "Estira 1 frame como pintura",
    mode: "bloom",
    bloomSubtype: "glide",
    durationSec: 1.8,
  },
  {
    id: "living-photo",
    name: "Foto viva",
    hint: "Foto A movida por vídeo B",
    mode: "transfer",
    repeatFactor: 2,
  },
  {
    id: "beat-pulse",
    name: "Pulso al beat",
    hint: "Golpes cada tiempo del BPM",
    mode: "bpm",
    beatDivision: 1,
    repeatFactor: 4,
  },
  {
    id: "liquid-gravity",
    name: "Gravedad líquida",
    hint: "Se derrite hacia abajo",
    mode: "vectors",
    vectorStyle: "gravity",
    strength: 75,
    desktopOnly: true,
  },
];

export function DatamoshStudioModal({
  open,
  onClose,
  project,
  playhead,
  mediaBlobs,
  onInsertBakedClip,
}: DatamoshStudioModalProps) {
  const isDesktop = isMonchiEditorDesktop();

  const videoMedia = useMemo(
    () => project.media.filter((m) => m.kind === "video"),
    [project.media]
  );
  const visualMedia = useMemo(
    () => project.media.filter((m) => m.kind === "video" || m.kind === "image"),
    [project.media]
  );

  const [activePresetId, setActivePresetId] = useState<string>("classic-cut");
  const [mode, setMode] = useState<DatamoshStudioMode>("cut");
  const [mediaAId, setMediaAId] = useState<string>("");
  const [mediaBId, setMediaBId] = useState<string>("");
  const [bloomSubtype, setBloomSubtype] = useState<DatamoshBloomSubtype>("bloom");
  const [atSec, setAtSec] = useState<number>(0.5);
  const [durationSec, setDurationSec] = useState<number>(2.0);
  const [repeatFactor, setRepeatFactor] = useState<number>(4);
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
  const previewInFlightRef = useRef<boolean>(false);
  const pendingPreviewRef = useRef<boolean>(false);
  const runPreviewLatestRef = useRef<(() => Promise<void>) | null>(null);

  // Auto-detectar clips SOLO al abrir el modal (nunca al cambiar de modo o preset)
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      previewAbortRef.current?.abort();
      // Limpiar archivos temporales cacheados al cerrar el estudio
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

    const timelineVids = project.clips
      .filter((c) => c.track === "video" && c.mediaId)
      .sort((a, b) => a.start - b.start);

    const currentClip =
      timelineVids.find((c) => playhead >= c.start && playhead < c.start + c.duration) ??
      timelineVids[0];
    const nextClip = timelineVids.find(
      (c) => currentClip && c.id !== currentClip.id && c.start >= currentClip.start
    );

    const defaultA = currentClip?.mediaId ?? visualMedia[0]?.id ?? "";
    const defaultB =
      nextClip?.mediaId ??
      videoMedia.find((m) => m.id !== defaultA)?.id ??
      videoMedia[0]?.id ??
      "";

    setMediaAId((prev) => (prev && visualMedia.some((m) => m.id === prev) ? prev : defaultA));
    setMediaBId((prev) => (prev && videoMedia.some((m) => m.id === prev) ? prev : defaultB));

    if (currentClip) {
      const rel = Math.max(0.1, Number((playhead - currentClip.start).toFixed(2)));
      setAtSec(rel);
    }

    if (videoMedia.length < 2) {
      setMode("bloom");
      setActivePresetId("drop-hit");
    } else {
      setMode("cut");
      setActivePresetId("classic-cut");
    }
  }, [open, project.clips, playhead, videoMedia, visualMedia]);

  // Liberar URL de preview SOLO al desmontar el componente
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

  const assetA: MediaAsset | undefined = visualMedia.find((m) => m.id === mediaAId);
  const assetB: MediaAsset | undefined = videoMedia.find((m) => m.id === mediaBId);
  const barSec = getBarDuration(project.bpm || 140);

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
      if (!assetA) {
        if (quality === "final") setError("Importa primero al menos un vídeo en tu proyecto.");
        return null;
      }
      const blobA = mediaBlobs.get(assetA.id);
      if (!blobA) {
        if (quality === "final") setError("No se encontró el archivo del Vídeo A.");
        return null;
      }

      let blobB: Blob | null = null;
      if (mode === "cut" || mode === "transfer") {
        if (!assetB) {
          if (quality === "final") setError("Elige un Vídeo B para este efecto.");
          return null;
        }
        blobB = mediaBlobs.get(assetB.id) ?? null;
        if (!blobB) {
          if (quality === "final") setError("No se encontró el archivo del Vídeo B.");
          return null;
        }
      }

      if (mode === "vectors" && !isDesktop) {
        setError("El modo Derretido líquido (Vectores) solo funciona en la app de Windows.");
        return null;
      }

      // Si ya hay una preview corriendo, encolar una nueva con los últimos ajustes y esperar
      if (quality === "preview" && previewInFlightRef.current) {
        pendingPreviewRef.current = true;
        previewAbortRef.current?.abort();
        return null;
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
        previewInFlightRef.current = true;
        setPreviewBusy(true);
        setProgress(8);
        setStage("Actualizando vista previa…");
      }

      const dims = ASPECT_DIMENSIONS[project.aspectRatio];
      // Preview rápida manteniendo proporción exacta (ej. 360×640 en 9:16)
      const scale =
        quality === "preview"
          ? Math.min(1, 360 / Math.min(dims.w, dims.h))
          : isDesktop
            ? 1
            : 0.66;
      const targetW = Math.max(240, Math.floor((dims.w * scale) / 2) * 2);
      const targetH = Math.max(240, Math.floor((dims.h * scale) / 2) * 2);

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
            blobB,
            stagedPathB: stagedB,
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
            blobB,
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
          previewInFlightRef.current = false;
          if (pendingPreviewRef.current) {
            pendingPreviewRef.current = false;
            window.setTimeout(() => {
              void runPreviewLatestRef.current?.();
            }, 50);
          } else {
            setPreviewBusy(false);
          }
        }
      }
    },
    [
      assetA,
      assetB,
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

  // Auto-actualizar la vista previa ~350ms después de tocar cualquier parámetro, modo o preset
  useEffect(() => {
    if (!open || !autoPreview || bakeBusy || !assetA) return;
    if ((mode === "cut" || mode === "transfer") && !assetB) return;
    if (mode === "vectors" && !isDesktop) return;

    const timer = window.setTimeout(() => {
      void runRender("preview");
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    open,
    autoPreview,
    bakeBusy,
    assetA,
    assetB,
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

  function applyPreset(preset: DatamoshPreset) {
    if (preset.desktopOnly && !isDesktop) {
      setError("Este preset usa FFglitch y solo está disponible en la app de Windows.");
      return;
    }
    setError(null);
    setActivePresetId(preset.id);
    setMode(preset.mode);
    if (preset.bloomSubtype) setBloomSubtype(preset.bloomSubtype);
    if (preset.durationSec !== undefined) setDurationSec(preset.durationSec);
    if (preset.repeatFactor !== undefined) setRepeatFactor(preset.repeatFactor);
    if (preset.beatDivision !== undefined) setBeatDivision(preset.beatDivision);
    if (preset.vectorStyle) setVectorStyle(preset.vectorStyle);
    if (preset.strength !== undefined) setStrength(preset.strength);
  }

  async function handleBakeAndInsert() {
    const res = await runRender("final");
    if (!res) return;
    const modeLabel = MODE_CARDS.find((c) => c.id === mode)?.label ?? "Datamosh";
    await onInsertBakedClip(res.blob, `Datamosh · ${modeLabel}`, playhead);
    onClose();
  }

  if (!open) return null;

  const activeCard = MODE_CARDS.find((c) => c.id === mode) ?? MODE_CARDS[0];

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
        {/* Cabecera limpia */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[#202020] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 text-[#f5c518]" />
              <h2 className="truncate text-[16px] font-bold">Estudio de Datamosh</h2>
            </div>
            <p className="text-[12px] text-[var(--label-2)]">
              Elige un estilo viendo el ejemplo real, ajusta a tu gusto y añádelo como clip a tu vídeo.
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

        {/* Cuerpo en 2 columnas: Izquierda controles visuales · Derecha preview en vivo */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1.15fr_0.85fr] lg:overflow-hidden">
          {/* COLUMNA IZQUIERDA: Presets + Modos con vídeo real de ejemplo + Controles simples */}
          <div className="space-y-5 p-4 sm:p-5 lg:overflow-y-auto">
            {/* 1. PRESETS RÁPIDOS (1 clic) */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  1 · Presets rápidos (1 clic)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {PRESETS.map((p) => {
                  const locked = Boolean(p.desktopOnly && !isDesktop);
                  const active = activePresetId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={bakeBusy}
                      onClick={() => applyPreset(p)}
                      className={`flex flex-col items-start rounded-[12px] border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[#202020] text-white hover:bg-[#262626]"
                      } ${locked ? "opacity-55" : ""}`}
                    >
                      <span className="flex w-full items-center justify-between gap-1 text-[12px] font-bold">
                        <span className="truncate">{p.name}</span>
                        {p.desktopOnly && (
                          <span
                            className={`rounded px-1 font-mono text-[9px] ${
                              active ? "bg-black/20 text-black" : "bg-white/10 text-[var(--label-2)]"
                            }`}
                          >
                            PC
                          </span>
                        )}
                      </span>
                      <span
                        className={`mt-0.5 text-[10.5px] leading-tight ${
                          active ? "text-black/75" : "text-[var(--label-2)]"
                        }`}
                      >
                        {p.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 2. TIPOS DE DATAMOSH CON VÍDEO REAL DE EJEMPLO AL LADO */}
            <section className="space-y-2">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                2 · Qué efecto quieres (ejemplos reales)
              </span>
              <div className="space-y-2">
                {MODE_CARDS.map((card) => {
                  const selected = mode === card.id;
                  const locked = Boolean(card.desktopOnly && !isDesktop);
                  return (
                    <button
                      key={card.id}
                      type="button"
                      disabled={bakeBusy}
                      onClick={() => {
                        setActivePresetId("");
                        setMode(card.id);
                      }}
                      className={`flex w-full items-center gap-3 rounded-[14px] border p-2 text-left transition-colors ${
                        selected
                          ? "border-[#f5c518] bg-[#262626]"
                          : "border-[var(--border)] bg-[#202020] hover:bg-[#262626]"
                      } ${locked ? "opacity-60" : ""}`}
                    >
                      {/* Vídeo de ejemplo REAL haciendo el efecto */}
                      <div className="relative h-[58px] w-[88px] shrink-0 overflow-hidden rounded-[9px] border border-white/10 bg-black">
                        <video
                          src={card.sampleVideo}
                          autoPlay
                          loop
                          muted
                          playsInline
                          className="h-full w-full object-cover"
                        />
                        {selected && (
                          <span className="absolute right-1 bottom-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#f5c518] text-black">
                            <Check className="h-3 w-3 stroke-[3]" />
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-bold text-white">
                            {card.label}
                          </span>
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

            {/* 3. TUS CLIPS Y AJUSTES SENCILLOS */}
            <section className="space-y-3 rounded-[16px] border border-[var(--border)] bg-[#202020] p-3.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                3 · Tus vídeos y ajuste
              </span>

              <div className={`grid gap-2.5 ${activeCard.needsTwoClips ? "sm:grid-cols-2" : ""}`}>
                <label className="space-y-1">
                  <span className="block text-[11.5px] font-medium text-[var(--label-2)]">
                    {mode === "transfer" ? "Imagen o vídeo base (se va a mover)" : "Vídeo principal (A)"}
                  </span>
                  <select
                    value={mediaAId}
                    disabled={bakeBusy}
                    onChange={(e) => setMediaAId(e.target.value)}
                    className="w-full rounded-[10px] border border-[var(--border)] bg-[#262626] px-2.5 py-2 text-[12.5px] text-white"
                  >
                    {(mode === "transfer" ? visualMedia : videoMedia).length === 0 && (
                      <option value="">— Primero añade un vídeo al proyecto —</option>
                    )}
                    {(mode === "transfer" ? visualMedia : videoMedia).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.kind === "image" ? "🖼 " : "🎬 "}
                        {m.name} ({m.duration.toFixed(1)}s)
                      </option>
                    ))}
                  </select>
                </label>

                {activeCard.needsTwoClips && (
                  <label className="space-y-1">
                    <span className="block text-[11.5px] font-medium text-[var(--label-2)]">
                      {mode === "transfer" ? "Vídeo que aporta el movimiento (B)" : "Segundo vídeo (B)"}
                    </span>
                    <select
                      value={mediaBId}
                      disabled={bakeBusy}
                      onChange={(e) => setMediaBId(e.target.value)}
                      className="w-full rounded-[10px] border border-[var(--border)] bg-[#262626] px-2.5 py-2 text-[12.5px] text-white"
                    >
                      {videoMedia.length === 0 && <option value="">— Sin vídeos —</option>}
                      {videoMedia.map((m) => (
                        <option key={m.id} value={m.id}>
                          🎬 {m.name} ({m.duration.toFixed(1)}s)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {/* Controles explicados en español claro */}
              {mode === "cut" && (
                <div className="space-y-3 pt-1">
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Cuánto dura el derretido</span>
                      <span className="font-mono text-[#f5c518]">{durationSec.toFixed(1)} s</span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={5}
                      step={0.1}
                      value={durationSec}
                      onChange={(e) => {
                        setActivePresetId("");
                        setDurationSec(Number(e.target.value));
                      }}
                      className="w-full accent-[#f5c518]"
                    />
                    <p className="mt-0.5 text-[11px] text-[var(--label-3)]">
                      Más segundos = la imagen del vídeo A tarda más en desaparecer.
                    </p>
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[12px]">
                      <span className="font-medium text-white">Fuerza del golpe en el corte</span>
                      <span className="font-mono text-[#f5c518]">{repeatFactor}×</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={8}
                      step={1}
                      value={repeatFactor}
                      onChange={(e) => {
                        setActivePresetId("");
                        setRepeatFactor(Number(e.target.value));
                      }}
                      className="w-full accent-[#f5c518]"
                    />
                    <p className="mt-0.5 text-[11px] text-[var(--label-3)]">
                      1× = transición natural · 6×–8× = explosión muy rota en el corte.
                    </p>
                  </div>
                </div>
              )}

              {mode === "bloom" && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: "glide", label: "Pintura líquida", sub: "Estira 1 instante" },
                        { id: "bloom", label: "Explosión", sub: "Ráfaga fuerte" },
                        { id: "echo", label: "Eco fantasma", sub: "Repite un bucle" },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setActivePresetId("");
                          setBloomSubtype(s.id);
                        }}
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

                  <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-[130px] flex-1 space-y-1">
                      <span className="block text-[11.5px] font-medium text-white">
                        En qué segundo empieza el efecto
                      </span>
                      <input
                        type="number"
                        min={0.05}
                        max={Math.max(1, assetA?.duration ?? 30)}
                        step={0.05}
                        value={atSec}
                        onChange={(e) => setAtSec(Math.max(0.05, Number(e.target.value) || 0.5))}
                        className="w-full rounded-[9px] border border-[var(--border)] bg-[#262626] px-2.5 py-1.5 font-mono text-[12px] text-white"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setAtSec(Math.max(0.05, Number(playhead.toFixed(2))))}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[#262626] px-3 text-[11.5px] font-semibold text-white hover:border-[#f5c518]"
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      Usar mi cursor ({playhead.toFixed(2)}s)
                    </button>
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
                        max={5}
                        step={0.05}
                        value={durationSec}
                        onChange={(e) => {
                          setActivePresetId("");
                          setDurationSec(Number(e.target.value));
                        }}
                        className="w-full accent-[#f5c518]"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: "½ compás", sec: barSec * 0.5 },
                          { label: "1 compás", sec: barSec },
                          { label: "2 compases", sec: barSec * 2 },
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
                        <span className="font-mono text-[#f5c518]">{repeatFactor}×</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={16}
                        step={1}
                        value={repeatFactor}
                        onChange={(e) => {
                          setActivePresetId("");
                          setRepeatFactor(Number(e.target.value));
                        }}
                        className="w-full accent-[#f5c518]"
                      />
                      <p className="mt-0.5 text-[11px] text-[var(--label-3)]">
                        Cuanto más alto, más lejos se arrastran los píxeles en ese instante.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {mode === "transfer" && (
                <div className="pt-1">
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
                    onChange={(e) => {
                      setActivePresetId("");
                      setRepeatFactor(Number(e.target.value));
                    }}
                    className="w-full accent-[#f5c518]"
                  />
                  <p className="mt-0.5 text-[11px] text-[var(--label-3)]">
                    1× = sigue el movimiento normal de B · 3×–4× = lo exagera mucho más.
                  </p>
                </div>
              )}

              {mode === "bpm" && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--label-2)]">Ritmo conectado al proyecto</span>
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
                        onClick={() => {
                          setActivePresetId("");
                          setBeatDivision(opt.div);
                        }}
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
                      <span className="font-mono text-[#f5c518]">{repeatFactor}×</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={8}
                      step={1}
                      value={repeatFactor}
                      onChange={(e) => {
                        setActivePresetId("");
                        setRepeatFactor(Number(e.target.value));
                      }}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
              )}

              {mode === "vectors" && (
                <div className="space-y-3 pt-1">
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
                        onClick={() => {
                          setActivePresetId("");
                          setVectorStyle(vs.id);
                        }}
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
                      onChange={(e) => {
                        setActivePresetId("");
                        setStrength(Number(e.target.value));
                      }}
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* COLUMNA DERECHA: VISTA PREVIA EN DIRECTO SIEMPRE VISIBLE */}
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

              {/* Visor del resultado en bucle */}
              <div className="relative flex aspect-[9/16] max-h-[360px] w-full items-center justify-center overflow-hidden rounded-[16px] border border-[var(--border)] bg-black lg:max-h-[430px]">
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
                    <CatMascot variant="idle" size={68} interactive={false} />
                    <p className="text-[12.5px] font-medium text-[var(--label-2)]">
                      {!assetA
                        ? "Añade un vídeo a tu proyecto para ver la vista previa aquí."
                        : activeCard.needsTwoClips && !assetB
                          ? "Elige un segundo vídeo (B) para ver cómo se derriten juntos."
                          : "Preparando la vista previa de tu vídeo…"}
                    </p>
                  </div>
                )}

                {/* Pastilla sutil cuando se está actualizando la preview en segundo plano */}
                {(previewBusy || bakeBusy) && (
                  <div className="absolute inset-x-3 bottom-3 flex items-center gap-2.5 rounded-[12px] border border-white/15 bg-black/85 px-3 py-2">
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[#f5c518]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                        <span className="truncate">
                          {bakeBusy ? stage || "Guardando en alta calidad…" : "Actualizando vista previa…"}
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

              {previewEngine && (
                <div className="flex items-center justify-between text-[11px] text-[var(--label-3)]">
                  <span>Motor: {previewEngine}</span>
                  <button
                    type="button"
                    disabled={previewBusy || bakeBusy || !assetA}
                    onClick={() => void runRender("preview")}
                    className="inline-flex items-center gap-1 text-[var(--label-2)] hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Actualizar ahora
                  </button>
                </div>
              )}

              {error && <AlertBanner tone="error">{error}</AlertBanner>}
            </div>

            {/* Botones finales */}
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={bakeBusy || !assetA || (Boolean(activeCard.needsTwoClips) && !assetB)}
                leftIcon={<Wand2 className="h-4 w-4" />}
                onClick={() => void handleBakeAndInsert()}
                className="w-full"
              >
                {bakeBusy
                  ? `Guardando en alta calidad (${progress}%)…`
                  : "Guardar en alta calidad y poner en la timeline"}
              </Button>
              <p className="text-center text-[11px] text-[var(--label-3)]">
                Se añade como un clip nuevo en tu cursor sin borrar el vídeo original (puedes deshacer con Ctrl+Z).
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
