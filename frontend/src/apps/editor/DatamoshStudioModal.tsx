import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Film, Play, Scissors, Wand2, Zap } from "lucide-react";
import { AlertBanner, Button, CatMascot, Modal } from "../../core/ui";
import { datamoshStudioNativeDesktop, isMonchiEditorDesktop } from "./desktopBridge";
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

const MODE_TABS: Array<{
  id: DatamoshStudioMode;
  label: string;
  desc: string;
  desktopOnly?: boolean;
}> = [
  {
    id: "cut",
    label: "Corte A → B",
    desc: "El movimiento del Clip B derrite la imagen del Clip A al cruzar el corte (el clásico de videoclips).",
  },
  {
    id: "bloom",
    label: "Bloom / Deslizar",
    desc: "Repite los paquetes P-frame en el instante exacto que elijas para estirar o explotar el movimiento.",
  },
  {
    id: "transfer",
    label: "Robar movimiento",
    desc: "Aplica el movimiento de Clip B encima de una foto o vídeo base A.",
  },
  {
    id: "bpm",
    label: "Rítmico BPM",
    desc: "Lanza ráfagas de paquetes sincronizadas al BPM general del proyecto.",
  },
  {
    id: "vectors",
    label: "Vectores (Derretir)",
    desc: "Edita los vectores de movimiento reales del códec (FFglitch: gravedad, multiplicar, vórtice).",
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

  const [mode, setMode] = useState<DatamoshStudioMode>("cut");
  const [mediaAId, setMediaAId] = useState<string>("");
  const [mediaBId, setMediaBId] = useState<string>("");
  const [bloomSubtype, setBloomSubtype] = useState<DatamoshBloomSubtype>("bloom");
  const [atSec, setAtSec] = useState<number>(0.5);
  const [durationSec, setDurationSec] = useState<number>(2.0);
  const [repeatFactor, setRepeatFactor] = useState<number>(5);
  const [beatDivision, setBeatDivision] = useState<number>(1);
  const [vectorStyle, setVectorStyle] = useState<DatamoshVectorStyle>("gravity");
  const [strength, setStrength] = useState<number>(65);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewEngine, setPreviewEngine] = useState<string>("");
  const [inserting, setInserting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  // Auto-detectar los 2 clips alrededor del cursor al abrir
  useEffect(() => {
    if (!open) return;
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

    // Si solo hay 1 vídeo, arrancar en Bloom / Deslizar para que pueda usarlo al instante
    if (videoMedia.length < 2 && mode === "cut") {
      setMode("bloom");
    }
  }, [open, project.clips, playhead, videoMedia, visualMedia, mode]);

  // Limpiar URL de preview al cerrar o desmontar
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const assetA: MediaAsset | undefined = visualMedia.find((m) => m.id === mediaAId);
  const assetB: MediaAsset | undefined = videoMedia.find((m) => m.id === mediaBId);
  const barSec = getBarDuration(project.bpm || 140);

  async function handleGenerate() {
    if (!assetA) {
      setError("Importa primero al menos un vídeo en el proyecto.");
      return;
    }
    const blobA = mediaBlobs.get(assetA.id);
    if (!blobA) {
      setError("No se encontró el archivo original del Clip A en memoria.");
      return;
    }

    let blobB: Blob | null = null;
    if (mode === "cut" || mode === "transfer") {
      if (!assetB) {
        setError("Selecciona un Clip B de vídeo para este modo.");
        return;
      }
      blobB = mediaBlobs.get(assetB.id) ?? null;
      if (!blobB) {
        setError("No se encontró el archivo original del Clip B.");
        return;
      }
    }

    if (mode === "vectors" && !isDesktop) {
      setError("El modo Vectores reales (FFglitch) requiere la app de escritorio Windows Monchi Editor.");
      return;
    }

    setError(null);
    setBusy(true);
    setProgress(4);
    setStage("Iniciando motor de paquetes reales…");
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setPreviewBlob(null);

    const ac = new AbortController();
    abortRef.current = ac;

    const dims = ASPECT_DIMENSIONS[project.aspectRatio];
    const targetW = isDesktop ? dims.w : Math.round(dims.w * 0.5);
    const targetH = isDesktop ? dims.h : Math.round(dims.h * 0.5);

    try {
      let result: { blob: Blob; engine: string } | null = null;

      if (isDesktop) {
        result = await datamoshStudioNativeDesktop({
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
          vectorStyle,
          strength,
          width: targetW,
          height: targetH,
          onProgress: (pct, st) => {
            setProgress(pct);
            setStage(st);
          },
        });
      }

      if (!result) {
        if (mode === "vectors") {
          throw new Error("El modo Vectores (FFglitch) solo está disponible en Windows.");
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
          fps: 30,
          onProgress: (pct, st) => {
            setProgress(pct);
            setStage(st);
          },
          signal: ac.signal,
        });
      }

      const url = URL.createObjectURL(result.blob);
      setPreviewBlob(result.blob);
      setPreviewUrl(url);
      setPreviewEngine(result.engine);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        setError("Generación cancelada.");
      } else {
        setError(err instanceof Error ? err.message : "Error generando el datamosh real.");
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  async function handleInsert() {
    if (!previewBlob) return;
    setInserting(true);
    try {
      const modeName = MODE_TABS.find((t) => t.id === mode)?.label ?? "Datamosh";
      const label = `Mosh · ${modeName}`;
      await onInsertBakedClip(previewBlob, label, playhead);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo insertar el clip en la timeline");
    } finally {
      setInserting(false);
    }
  }

  const activeTabMeta = MODE_TABS.find((t) => t.id === mode) ?? MODE_TABS[0];

  return (
    <Modal
      open={open}
      onClose={() => {
        if (busy) {
          abortRef.current?.abort();
        }
        onClose();
      }}
      title="Datamosh Studio (Paquetes reales)"
      subtitle="Cirugía real de I-frames y P-frames horneada en MP4 limpio: 60 fps, scrubbing perfecto y poca RAM."
    >
      <div className="space-y-4">
        {/* Pestañas de 5 modos reales */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {MODE_TABS.map((t) => {
            const disabled = Boolean(t.desktopOnly && !isDesktop);
            return (
              <button
                key={t.id}
                type="button"
                disabled={busy}
                onClick={() => setMode(t.id)}
                className={`flex flex-col items-start rounded-[11px] border px-2.5 py-2 text-left transition-colors ${
                  mode === t.id
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:bg-[#2e2e2e]"
                } ${disabled ? "opacity-60" : ""}`}
              >
                <span className="flex w-full items-center justify-between gap-1 text-[12px] font-bold">
                  <span className="truncate">{t.label}</span>
                  {t.desktopOnly && (
                    <span
                      className={`rounded px-1 font-mono text-[9px] ${
                        mode === t.id ? "bg-black/20 text-black" : "bg-white/10 text-[var(--label-2)]"
                      }`}
                    >
                      PC
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <p className="rounded-[10px] border border-[var(--border)] bg-[#161616] px-3 py-2 text-[12px] leading-snug text-[var(--label-2)]">
          {activeTabMeta.desc}
        </p>

        {/* Selectores de Clip A (y Clip B cuando aplica) */}
        <div className={`grid gap-2.5 ${mode === "cut" || mode === "transfer" ? "sm:grid-cols-2" : ""}`}>
          <label className="space-y-1">
            <span className="block text-[11px] font-semibold text-[var(--label-2)]">
              {mode === "transfer" ? "Imagen o Clip base (A)" : "Clip A (origen)"}
            </span>
            <select
              value={mediaAId}
              disabled={busy}
              onChange={(e) => setMediaAId(e.target.value)}
              className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-2 text-[12.5px] text-white"
            >
              {(mode === "transfer" ? visualMedia : videoMedia).length === 0 && (
                <option value="">— Importa un vídeo primero —</option>
              )}
              {(mode === "transfer" ? visualMedia : videoMedia).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.kind === "image" ? "🖼 " : "🎬 "}
                  {m.name} ({m.duration.toFixed(1)}s)
                </option>
              ))}
            </select>
          </label>

          {(mode === "cut" || mode === "transfer") && (
            <label className="space-y-1">
              <span className="block text-[11px] font-semibold text-[var(--label-2)]">
                {mode === "transfer" ? "Clip que da el movimiento (B)" : "Clip B (siguiente plano)"}
              </span>
              <select
                value={mediaBId}
                disabled={busy}
                onChange={(e) => setMediaBId(e.target.value)}
                className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-2 text-[12.5px] text-white"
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

        {/* Controles específicos por modo (pocos y directos) */}
        <div className="space-y-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5">
          {mode === "cut" && (
            <>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                  <span>Duración del mosh en Clip B</span>
                  <span className="font-mono text-white">{durationSec.toFixed(1)} s</span>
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
                <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                  <span>Arrastre inicial en el corte</span>
                  <span className="font-mono text-white">{repeatFactor}×</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  value={repeatFactor}
                  onChange={(e) => setRepeatFactor(Number(e.target.value))}
                  className="w-full accent-[#f5c518]"
                />
              </div>
            </>
          )}

          {mode === "bloom" && (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: "glide", label: "Deslizar 1 frame" },
                    { id: "bloom", label: "Bloom ráfaga" },
                    { id: "echo", label: "Eco flotante" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setBloomSubtype(s.id)}
                    className={`min-h-[32px] rounded-[9px] border px-2 text-[11.5px] font-semibold ${
                      bloomSubtype === s.id
                        ? "border-[#f5c518] bg-[#f5c518] text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1">
                  <span className="block text-[11.5px] text-[var(--label-2)]">
                    Instante exacto donde empieza (s)
                  </span>
                  <input
                    type="number"
                    min={0.05}
                    max={Math.max(1, assetA?.duration ?? 30)}
                    step={0.05}
                    value={atSec}
                    onChange={(e) => setAtSec(Math.max(0.05, Number(e.target.value) || 0.5))}
                    className="w-full rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 font-mono text-[12px] text-white"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setAtSec(Math.max(0.05, Number(playhead.toFixed(2))))}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-3 text-[11.5px] font-semibold text-white hover:border-[#f5c518]"
                >
                  <Scissors className="h-3.5 w-3.5" />
                  Usar cursor ({playhead.toFixed(2)}s)
                </button>
              </div>

              {bloomSubtype === "glide" ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] text-[var(--label-2)]">
                    <span>Duración del deslizamiento</span>
                    <span className="font-mono text-white">{durationSec.toFixed(2)} s</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={5}
                    step={0.05}
                    value={durationSec}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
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
                        className="rounded-full border border-[var(--border)] bg-[var(--fill)] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--label-2)] hover:border-[#f5c518] hover:text-white"
                      >
                        {preset.label} ({project.bpm} BPM)
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                    <span>Repeticiones de P-frames</span>
                    <span className="font-mono text-white">{repeatFactor}×</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={16}
                    step={1}
                    value={repeatFactor}
                    onChange={(e) => setRepeatFactor(Number(e.target.value))}
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              )}
            </>
          )}

          {mode === "transfer" && (
            <div>
              <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                <span>Multiplicador de movimiento</span>
                <span className="font-mono text-white">{Math.min(4, repeatFactor)}×</span>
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
            <>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[var(--label-2)]">BPM general del proyecto</span>
                <span className="rounded-full bg-[#f5c518]/15 px-2.5 py-0.5 font-mono font-bold text-[#f5c518]">
                  {project.bpm} BPM
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { div: 0.5, label: "½ golpe" },
                  { div: 1, label: "1 golpe" },
                  { div: 2, label: "2 golpes" },
                  { div: 4, label: "1 compás" },
                ].map((opt) => (
                  <button
                    key={opt.div}
                    type="button"
                    onClick={() => setBeatDivision(opt.div)}
                    className={`min-h-[32px] rounded-[9px] border text-[11.5px] font-semibold ${
                      beatDivision === opt.div
                        ? "border-[#f5c518] bg-[#f5c518] text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                  <span>Intensidad de cada golpe</span>
                  <span className="font-mono text-white">{repeatFactor}×</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={8}
                  step={1}
                  value={repeatFactor}
                  onChange={(e) => setRepeatFactor(Number(e.target.value))}
                  className="w-full accent-[#f5c518]"
                />
              </div>
            </>
          )}

          {mode === "vectors" && (
            <>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {(
                  [
                    { id: "gravity", label: "Gravedad" },
                    { id: "amplify", label: "Multiplicar" },
                    { id: "vortex", label: "Vórtice" },
                    { id: "invert", label: "Invertir" },
                  ] as const
                ).map((vs) => (
                  <button
                    key={vs.id}
                    type="button"
                    onClick={() => setVectorStyle(vs.id)}
                    className={`min-h-[32px] rounded-[9px] border text-[11.5px] font-semibold ${
                      vectorStyle === vs.id
                        ? "border-[#f5c518] bg-[#f5c518] text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {vs.label}
                  </button>
                ))}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-[var(--label-2)]">
                  <span>Fuerza de vectores</span>
                  <span className="font-mono text-white">{strength}%</span>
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
            </>
          )}
        </div>

        {/* Estado de generación */}
        {busy && (
          <div className="flex items-center gap-3 rounded-[14px] border border-[var(--border)] bg-[#161616] p-3">
            <CatMascot variant="cansado" size={52} interactive={false} />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center justify-between text-[12px] font-semibold text-white">
                <span className="truncate">{stage}</span>
                <span className="font-mono text-[#f5c518]">{progress}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--fill)]">
                <div
                  className="h-full rounded-full bg-[#f5c518] transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, progress))}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        {/* Preview instantánea en bucle del MP4 real generado */}
        {previewUrl && !busy && (
          <div className="space-y-2.5 rounded-[14px] border border-[var(--ok)]/40 bg-[rgba(143,214,164,0.08)] p-3">
            <div className="flex items-center justify-between text-[12px]">
              <span className="flex items-center gap-1.5 font-semibold text-[var(--ok)]">
                <Film className="h-4 w-4" />
                Datamosh listo
              </span>
              <span className="font-mono text-[10.5px] text-[var(--label-2)]">{previewEngine}</span>
            </div>
            <video
              src={previewUrl}
              autoPlay
              loop
              muted
              playsInline
              controls
              className="mx-auto max-h-[260px] w-full rounded-[10px] bg-black object-contain"
            />
          </div>
        )}

        {/* Botones de acción */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (busy) abortRef.current?.abort();
              onClose();
            }}
          >
            {busy ? "Cancelar" : "Cerrar"}
          </Button>
          <Button
            type="button"
            variant={previewUrl ? "secondary" : "primary"}
            size="sm"
            disabled={busy || !assetA}
            leftIcon={previewUrl ? <Zap className="h-3.5 w-3.5" /> : <Wand2 className="h-4 w-4" />}
            onClick={() => void handleGenerate()}
          >
            {previewUrl ? "Regenerar" : "Generar Datamosh"}
          </Button>
          {previewUrl && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy || inserting}
              leftIcon={inserting ? <Play className="h-3.5 w-3.5" /> : <Check className="h-4 w-4" />}
              onClick={() => void handleInsert()}
            >
              {inserting ? "Añadiendo…" : "Poner en la timeline"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
