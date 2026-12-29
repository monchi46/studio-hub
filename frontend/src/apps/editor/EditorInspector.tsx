import { memo, useMemo, useState } from "react";
import {
  Diamond,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Music,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  BLEND_MODES,
  CLIP_ANIMS,
  MASK_SHAPES,
  MOTIONS,
  SHADER_EFFECT_UI,
  SPEED_CURVES,
  SPEED_PRESETS,
  TRACKING_PRESETS,
  TRANSITIONS,
} from "./editorConstants";
import { FontPicker } from "./FontPicker";
import {
  MIN_CLIP_DUR,
  alignVideoClipsToBars,
  changeClipSpeed,
  closeTrackGaps,
  evalEffectKeyframes,
  evalTransformKeyframes,
  formatTimecode,
  getBarDuration,
  type AspectRatio,
  type BgMode,
  type BlendMode,
  type ClipAnimKind,
  type DatamoshCutMode,
  type DatamoshRegion,
  type DatamoshTimelineMode,
  type EditorProject,
  type FitMode,
  type GrossClipGateSlot,
  type GrossClipTimeSlot,
  type KeyframeEasing,
  type MaskShape,
  type PersonMaskBlendMode,
  type PersonMaskFillKind,
  type SpeedCurvePreset,
  type TimelineClip,
  type TrackingBgMode,
  type TrackingDetectMode,
  type TrackingInsideMode,
  type TrackingLabelMode,
  type TrackingLinkMode,
} from "./model";

export interface EditorInspectorProps {
  project: EditorProject;
  selectedClip: TimelineClip | null;
  forceProject?: boolean;
  playhead: number;
  videoTrackCount: number;
  onCommitProject: (updater: (prev: EditorProject) => EditorProject, recordHistory?: boolean) => void;
  onUpdateProjectBpm: (bpm: number) => void;
  onUpdateSelectedClip: (patch: Partial<TimelineClip>, recordHistory?: boolean) => void;
  onUpdateEffectParamWithKeyframes: (field: "effectIntensity" | "effectParamB", value: number) => void;
  onAddEffectKeyframe: () => void;
  onAddTransformKeyframe: (easing?: KeyframeEasing) => void;
  onSeekToTime: (targetSec: number) => void;
  onDeleteSelected: () => void;
  onToggleReverse: (clip: TimelineClip) => void;
  onFreezeFrame: () => void;
  onExtractAudio: (clip: TimelineClip) => void;
  onToggleDisabled: (clipId: string) => void;
  onOpenDatamoshStudio: () => void;
  onRunDesktopPacketDatamosh?: (mode: "bloom" | "transfer") => void;
  onEnsurePersonMasksForActiveVideo: () => void;
  onEnsureDepthForActiveVideo: () => void;
  onUploadPersonMaskMedia: (clipId: string, file: File) => void;
  onShowToast: (msg: string) => void;
}

export const EditorInspector = memo(function EditorInspector({
  project,
  selectedClip,
  forceProject = false,
  playhead,
  videoTrackCount,
  onCommitProject,
  onUpdateProjectBpm,
  onUpdateSelectedClip,
  onUpdateEffectParamWithKeyframes,
  onAddEffectKeyframe,
  onAddTransformKeyframe,
  onSeekToTime,
  onDeleteSelected,
  onToggleReverse,
  onFreezeFrame,
  onExtractAudio,
  onToggleDisabled,
  onOpenDatamoshStudio,
  onEnsurePersonMasksForActiveVideo,
  onEnsureDepthForActiveVideo,
  onUploadPersonMaskMedia,
  onShowToast,
}: EditorInspectorProps) {
  const [videoTab, setVideoTab] = useState<"basic" | "speed" | "color">("basic");
  const [kfEasing, setKfEasing] = useState<KeyframeEasing>("ease");

  const visualMediaAssets = useMemo(
    () => project.media.filter((m) => !m.internal && (m.kind === "image" || m.kind === "video")),
    [project.media]
  );

  if (!selectedClip || forceProject) {
    return (
      <div className="space-y-4">
        <div className="rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5 text-center">
          <SlidersHorizontal className="mx-auto h-5 w-5 text-[var(--label-3)]" />
          <p className="mt-2 text-[12.5px] font-medium text-[var(--label-2)]">
            Selecciona un clip en la línea de tiempo para ver sus ajustes.
          </p>
        </div>

        <div className="space-y-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
            Proyecto
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {(["9:16", "1:1", "16:9"] as AspectRatio[]).map((ar) => (
              <button
                key={ar}
                type="button"
                onClick={() => onCommitProject((p) => ({ ...p, aspectRatio: ar }))}
                className={`min-h-[34px] rounded-[9px] border text-[12px] font-semibold ${
                  project.aspectRatio === ar
                    ? "border-white bg-white text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                }`}
              >
                {ar}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-2 text-[12px] text-[var(--label-2)]">
            <span>BPM general</span>
            <input
              type="number"
              min={50}
              max={240}
              value={project.bpm}
              onChange={(e) => onUpdateProjectBpm(Number(e.target.value))}
              className="w-20 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-right font-mono text-[12px] text-[var(--text)]"
            />
          </label>
          {project.beatMeta && (
            <label className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--label-2)]">
              <span>Título y @ del beat</span>
              <input
                type="checkbox"
                checked={project.showBeatOverlay}
                onChange={(e) =>
                  onCommitProject((p) => ({ ...p, showBeatOverlay: e.target.checked }))
                }
                className="h-4 w-4 accent-white"
              />
            </label>
          )}
          <label className="flex items-center justify-between gap-2 pt-1 text-[12px] text-[var(--label-2)]">
            <span>Onda del beat en vídeo</span>
            <input
              type="checkbox"
              checked={Boolean(project.showWaveformOverlay)}
              onChange={(e) =>
                onCommitProject((p) => ({ ...p, showWaveformOverlay: e.target.checked }))
              }
              className="h-4 w-4 accent-white"
            />
          </label>
        </div>

        {/* Ritmo / BPM: alinear todos los clips de vídeo/foto al compás */}
        <div className="space-y-2 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
            Ritmo · {project.bpm} BPM
          </span>
          <p className="text-[11.5px] text-[var(--label-2)]">
            Ajusta todos los vídeos/fotos seguidos al compás del beat:
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { bars: 0.5, label: "½ comp." },
                { bars: 1, label: "1 comp." },
                { bars: 2, label: "2 comp." },
              ] as const
            ).map((opt) => (
              <button
                key={opt.bars}
                type="button"
                onClick={() => {
                  onCommitProject((p) => ({
                    ...p,
                    clips: alignVideoClipsToBars(p.clips, p.bpm, opt.bars),
                  }));
                  onShowToast(`Clips ajustados a ${opt.label} (${project.bpm} BPM)`);
                }}
                className="min-h-[34px] rounded-[9px] border border-[var(--border)] bg-[var(--fill)] font-mono text-[11.5px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onCommitProject((p) => ({ ...p, clips: closeTrackGaps(p.clips, "video") }));
              onShowToast("Huecos cerrados");
            }}
            className="flex min-h-[34px] w-full items-center justify-center rounded-[9px] border border-[var(--border)] bg-[var(--fill)] text-[12px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-[var(--text)]"
          >
            Cerrar huecos en vídeo
          </button>
        </div>
      </div>
    );
  }

  if (selectedClip.track === "text") {
    const fontPx = selectedClip.fontSizePx ?? 64;
    const curColor = selectedClip.textColor || "#ffffff";
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
            Texto
          </span>
          <button
            type="button"
            onClick={onDeleteSelected}
            className="text-[12px] font-medium text-[#ff453a]"
          >
            Borrar
          </button>
        </div>
        <textarea
          rows={2}
          value={selectedClip.text ?? ""}
          onChange={(e) =>
            onUpdateSelectedClip({ text: e.target.value, label: e.target.value || "Texto" }, false)
          }
          className="w-full rounded-[12px] border border-[var(--border)] bg-[var(--fill)] p-2.5 text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
        />

        <div>
          <span className="mb-1 block text-[11px] text-[var(--label-3)]">Fuente</span>
          <FontPicker
            value={selectedClip.fontFamily || "UntitledSans"}
            onChange={(fontFamily) => onUpdateSelectedClip({ fontFamily })}
          />
        </div>

        <div>
          <span className="mb-1 block text-[11px] text-[var(--label-3)]">Color</span>
          <div className="flex items-center gap-1.5">
            {["#ffffff", "#f5c518", "#ff4f9a", "#00f0ff", "#000000"].map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => onUpdateSelectedClip({ textColor: col })}
                className={`h-6 w-6 rounded-full border ${
                  curColor.toLowerCase() === col
                    ? "border-white ring-2 ring-[#f5c518]"
                    : "border-white/25"
                }`}
                style={{ background: col }}
                title={col}
              />
            ))}
            <label
              title="Escoger cualquier color"
              className="ml-auto flex h-7 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] font-mono text-[var(--label-2)]"
            >
              <input
                type="color"
                value={curColor}
                onChange={(e) => onUpdateSelectedClip({ textColor: e.target.value }, false)}
                className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
              />
              <span>{curColor.toUpperCase()}</span>
            </label>
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--label-3)]">
            <span>Tamaño (px)</span>
            <input
              type="number"
              min={16}
              max={240}
              value={fontPx}
              onChange={(e) =>
                onUpdateSelectedClip(
                  { fontSizePx: Math.max(16, Math.min(240, Number(e.target.value) || 64)) },
                  false
                )
              }
              className="w-16 rounded-[6px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
            />
          </div>
          <input
            type="range"
            min={16}
            max={220}
            value={fontPx}
            onChange={(e) => onUpdateSelectedClip({ fontSizePx: Number(e.target.value) }, false)}
            className="w-full accent-white"
          />
        </div>

        <details className="ed-acc" open>
          <summary>Posición, giro y keyframes</summary>
          <div className="ed-acc-body">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] text-[var(--label-3)]">Animar texto</span>
              <button
                type="button"
                onClick={() => onAddTransformKeyframe(kfEasing)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[10.5px] font-bold text-black hover:bg-[#e5e5ea]"
              >
                <Diamond className="h-3 w-3" />
                <span>Guardar KF</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Pos X</span>
                  <span className="font-mono">{Math.round((selectedClip.posX ?? 0) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  value={Math.round((selectedClip.posX ?? 0) * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ posX: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Pos Y</span>
                  <span className="font-mono">{Math.round((selectedClip.posY ?? 0.24) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  value={Math.round((selectedClip.posY ?? 0.24) * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ posY: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Rotación</span>
                  <span className="font-mono">{Math.round(selectedClip.rotation ?? 0)}°</span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={Math.round(selectedClip.rotation ?? 0)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ rotation: Number(e.target.value) }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Opacidad</span>
                  <span className="font-mono">{Math.round((selectedClip.opacity ?? 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((selectedClip.opacity ?? 1) * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ opacity: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>
            {(selectedClip.transformKeyframes ?? []).length > 0 && (
              <div className="space-y-1 border-t border-[var(--border)] pt-1.5">
                {(selectedClip.transformKeyframes ?? []).map((kf, idx) => (
                  <div
                    key={`${kf.time}-${idx}`}
                    className="flex items-center justify-between rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-[10.5px]"
                  >
                    <button
                      type="button"
                      onClick={() => onSeekToTime(selectedClip.start + kf.time)}
                      className="font-mono text-white hover:underline"
                    >
                      {kf.time.toFixed(2)}s · {Math.round(kf.posX * 100)}%, {Math.round(kf.posY * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSelectedClip({
                          transformKeyframes: (selectedClip.transformKeyframes ?? []).filter(
                            (_, i) => i !== idx
                          ),
                        })
                      }
                      className="text-[var(--label-3)] hover:text-[#ff453a]"
                      aria-label="Borrar keyframe"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 text-[11.5px] text-[var(--label-2)]">
                <input
                  type="checkbox"
                  checked={selectedClip.textStroke !== false}
                  onChange={(e) => onUpdateSelectedClip({ textStroke: e.target.checked })}
                  className="h-3.5 w-3.5 accent-white"
                />
                <span>Contorno negro</span>
              </label>
              <button
                type="button"
                onClick={() => onUpdateSelectedClip({ posX: 0, posY: 0, scale: 1, rotation: 0, opacity: 1 })}
                className="text-[11px] font-medium text-white hover:underline"
              >
                Centrar
              </button>
            </div>
            <p className="text-[10.5px] text-[var(--label-3)]">
              También puedes arrastrar el texto directamente sobre el reproductor.
            </p>
          </div>
        </details>

        <details className="ed-acc">
          <summary>Animación entrada / salida</summary>
          <div className="ed-acc-body">
            <div>
              <div className="mb-1 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Entrada</span>
                <span className="font-mono">{(selectedClip.animInDur ?? 0.35).toFixed(2)}s</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {CLIP_ANIMS.map((an) => (
                  <button
                    key={`tin-${an.id}`}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ animIn: an.id as ClipAnimKind })}
                    className={`min-h-[26px] rounded-[7px] border px-1 text-[10px] font-semibold ${
                      (selectedClip.animIn ?? "none") === an.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {an.label}
                  </button>
                ))}
              </div>
              {(selectedClip.animIn ?? "none") !== "none" && (
                <input
                  type="range"
                  min={10}
                  max={200}
                  value={Math.round((selectedClip.animInDur ?? 0.35) * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ animInDur: Number(e.target.value) / 100 }, false)
                  }
                  className="mt-1.5 w-full accent-white"
                />
              )}
            </div>
            <div className="border-t border-[var(--border)] pt-2">
              <div className="mb-1 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Salida</span>
                <span className="font-mono">{(selectedClip.animOutDur ?? 0.35).toFixed(2)}s</span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {CLIP_ANIMS.map((an) => (
                  <button
                    key={`tout-${an.id}`}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ animOut: an.id as ClipAnimKind })}
                    className={`min-h-[26px] rounded-[7px] border px-1 text-[10px] font-semibold ${
                      (selectedClip.animOut ?? "none") === an.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {an.label}
                  </button>
                ))}
              </div>
              {(selectedClip.animOut ?? "none") !== "none" && (
                <input
                  type="range"
                  min={10}
                  max={200}
                  value={Math.round((selectedClip.animOutDur ?? 0.35) * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ animOutDur: Number(e.target.value) / 100 }, false)
                  }
                  className="mt-1.5 w-full accent-white"
                />
              )}
            </div>
          </div>
        </details>

        <details className="ed-acc">
          <summary>Fundido entrada / salida (opcional)</summary>
          <div className="ed-acc-body">
            <div>
              <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Fade in</span>
                <span className="font-mono">{(selectedClip.fadeIn ?? 0).toFixed(2)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                value={Math.round((selectedClip.fadeIn ?? 0) * 100)}
                onChange={(e) =>
                  onUpdateSelectedClip({ fadeIn: Number(e.target.value) / 100 }, false)
                }
                className="w-full accent-white"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Fade out</span>
                <span className="font-mono">{(selectedClip.fadeOut ?? 0).toFixed(2)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                value={Math.round((selectedClip.fadeOut ?? 0) * 100)}
                onChange={(e) =>
                  onUpdateSelectedClip({ fadeOut: Number(e.target.value) / 100 }, false)
                }
                className="w-full accent-white"
              />
            </div>
          </div>
        </details>
      </div>
    );
  }

  if (selectedClip.track === "effect") {
    const kfs = selectedClip.effectKeyframes ?? [];
    const shUi = SHADER_EFFECT_UI[selectedClip.effect];
    const liveRel = Math.max(0, Math.min(selectedClip.duration, playhead - selectedClip.start));
    const liveFx = evalEffectKeyframes(selectedClip, liveRel);
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 truncate text-[13px] font-bold text-[#f5c518]">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            {selectedClip.label}
          </span>
          <button
            type="button"
            onClick={onDeleteSelected}
            className="text-[11.5px] font-semibold text-[#ff453a] hover:underline"
          >
            Quitar
          </button>
        </div>

        {/* Capa de ajuste global (Color, Viñeta, Grano sobre todas las pistas inferiores) */}
        {selectedClip.effect === "adjustment" && (
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Capa de ajuste (global)
              </span>
              {((selectedClip.brightness ?? 100) !== 100 ||
                (selectedClip.contrast ?? 100) !== 100 ||
                (selectedClip.saturation ?? 100) !== 100 ||
                (selectedClip.temperature ?? 0) !== 0 ||
                (selectedClip.vignette ?? 0) !== 0 ||
                (selectedClip.grain ?? 0) !== 0) && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSelectedClip({
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                      temperature: 0,
                      vignette: 0,
                      grain: 0,
                    })
                  }
                  className="text-[10.5px] font-medium text-white/75 hover:text-white hover:underline"
                >
                  Restablecer
                </button>
              )}
            </div>
            <p className="text-[10.5px] text-[var(--label-3)]">
              Aplica corrección de color a todos los vídeos que estén debajo en la timeline.
            </p>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Brillo</span>
                <span className="font-mono">{selectedClip.brightness ?? 100}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={selectedClip.brightness ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ brightness: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Contraste</span>
                <span className="font-mono">{selectedClip.contrast ?? 100}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={selectedClip.contrast ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ contrast: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Saturación</span>
                <span className="font-mono">{selectedClip.saturation ?? 100}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                value={selectedClip.saturation ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ saturation: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Temperatura (frío ↔ cálido)</span>
                <span className="font-mono">{selectedClip.temperature ?? 0}</span>
              </div>
              <input
                type="range"
                min={-100}
                max={100}
                value={selectedClip.temperature ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ temperature: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Viñeta</span>
                <span className="font-mono">{selectedClip.vignette ?? 0}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={selectedClip.vignette ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ vignette: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Grano de película</span>
                <span className="font-mono">{selectedClip.grain ?? 0}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={selectedClip.grain ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ grain: Number(e.target.value) }, false)
                }
                className="w-full accent-[#f5c518]"
              />
            </div>
          </div>
        )}

        {/* Automatización por Keyframes */}
        {selectedClip.effect !== "adjustment" && (
        <details className="ed-acc" open>
          <summary>Automatización (Keyframes)</summary>
          <div className="ed-acc-body">
            <button
              type="button"
              onClick={onAddEffectKeyframe}
              className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-full bg-[#f5c518] px-3 text-[11.5px] font-bold text-black hover:bg-[#ffd542]"
            >
              <Diamond className="h-3.5 w-3.5" />
              <span>Guardar keyframe en el cursor</span>
            </button>
            {kfs.length === 0 ? (
              <p className="text-[11px] text-[var(--label-3)]">
                Mueve el cursor dentro del bloque, cambia la intensidad y pulsa guardar para automatizar el efecto.
              </p>
            ) : (
              <div className="space-y-1">
                {kfs.map((kf, idx) => (
                  <div
                    key={`${kf.time}-${idx}`}
                    className="flex items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => onSeekToTime(selectedClip.start + kf.time)}
                      className="font-mono text-[#f5c518] hover:underline"
                    >
                      {kf.time.toFixed(1)}s · {kf.intensity}%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSelectedClip({
                          effectKeyframes: kfs.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-[var(--label-3)] hover:text-[#ff453a]"
                      aria-label="Borrar keyframe"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>
        )}

        {/* Parámetros de Datamosh */}
        {selectedClip.effect === "datamosh" && (
          <details className="ed-acc" open>
            <summary>Datamosh (MOSH)</summary>
            <div className="ed-acc-body">
              <button
                type="button"
                onClick={onOpenDatamoshStudio}
                className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-[9px] bg-[#f5c518] px-3 text-[12px] font-bold text-black hover:brightness-105"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Abrir Datamosh Studio (Paquetes reales)
              </button>
              <span className="text-[11px] text-[var(--label-2)]">Modo vista previa</span>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: "stretch", label: "Estirar" },
                    { id: "glide", label: "Deslizar" },
                    { id: "break", label: "Congelar" },
                    { id: "melt", label: "Derretir" },
                  ] as Array<{ id: DatamoshTimelineMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ datamoshMode: m.id })}
                    className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                      (selectedClip.datamoshMode ?? "stretch") === m.id
                        ? "border-[#f5c518] bg-[#f5c518] text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>Fuerza</span>
                  <span className="font-mono">{liveFx.intensity}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={liveFx.intensity}
                  onChange={(e) =>
                    onUpdateEffectParamWithKeyframes("effectIntensity", Number(e.target.value))
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>
              <div>
                <span className="mb-1 block text-[11px] text-[var(--label-2)]">Región MOSH</span>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: "full", label: "Todo" },
                      { id: "subject", label: "Sujeto" },
                      { id: "background", label: "Fondo" },
                      { id: "top", label: "Arriba" },
                      { id: "bottom", label: "Abajo" },
                      { id: "center", label: "Centro" },
                      { id: "left", label: "Izquierda" },
                      { id: "right", label: "Derecha" },
                    ] as Array<{ id: DatamoshRegion; label: string }>
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        onUpdateSelectedClip({ datamoshRegion: r.id });
                        if (r.id === "subject" || r.id === "background") {
                          onEnsurePersonMasksForActiveVideo();
                        }
                      }}
                      className={`min-h-[28px] rounded-[7px] border text-[10.5px] font-semibold ${
                        (selectedClip.datamoshRegion ?? "full") === r.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-1 block text-[11px] text-[var(--label-2)]">
                  Cortes de escena (cruzar corte)
                </span>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: "off", label: "Continuo" },
                      { id: "everyN", label: "Cada N" },
                      { id: "auto", label: "Auto" },
                      { id: "manual", label: "Manual" },
                    ] as Array<{ id: DatamoshCutMode; label: string }>
                  ).map((cm) => (
                    <button
                      key={cm.id}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ datamoshCutMode: cm.id })}
                      className={`min-h-[28px] rounded-[7px] border text-[10px] font-semibold ${
                        (selectedClip.datamoshCutMode ?? "off") === cm.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {cm.label}
                    </button>
                  ))}
                </div>
                {(selectedClip.datamoshCutMode ?? "off") === "everyN" && (
                  <div className="mt-1.5">
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Intervalo</span>
                      <span className="font-mono">{selectedClip.datamoshCutEveryN ?? 24} fr</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={90}
                      value={selectedClip.datamoshCutEveryN ?? 24}
                      onChange={(e) =>
                        onUpdateSelectedClip({ datamoshCutEveryN: Number(e.target.value) }, false)
                      }
                      className="w-full accent-[#f5c518]"
                    />
                  </div>
                )}
                {(selectedClip.datamoshCutMode ?? "off") === "manual" && (
                  <div className="mt-1.5 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const t = Number(playhead.toFixed(2));
                        const prev = selectedClip.datamoshManualCuts ?? [];
                        if (!prev.some((x) => Math.abs(x - t) < 0.05)) {
                          onUpdateSelectedClip({
                            datamoshManualCuts: [...prev, t].sort((a, b) => a - b),
                          });
                        }
                      }}
                      className="flex min-h-[28px] w-full items-center justify-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] text-[11px] font-semibold text-white hover:border-[#f5c518]"
                    >
                      <Scissors className="h-3 w-3" />
                      <span>Marcar corte aquí ({playhead.toFixed(2)}s)</span>
                    </button>
                    {(selectedClip.datamoshManualCuts ?? []).length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {(selectedClip.datamoshManualCuts ?? []).map((ct) => (
                          <button
                            key={ct}
                            type="button"
                            onClick={() =>
                              onUpdateSelectedClip({
                                datamoshManualCuts: (selectedClip.datamoshManualCuts ?? []).filter(
                                  (x) => x !== ct
                                ),
                              })
                            }
                            className="rounded-full border border-[var(--border)] bg-[var(--fill)] px-2 py-0.5 font-mono text-[10px] text-[var(--label-2)] hover:border-[#ff453a] hover:text-[#ff453a]"
                            title="Quitar corte"
                          >
                            {ct.toFixed(2)}s ×
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </details>
        )}

        {/* Parámetros de Tracking (TouchDesigner Blob Track TOP) */}
        {selectedClip.effect === "tracking" && (
          <details className="ed-acc" open>
            <summary>Tracking (TouchDesigner)</summary>
            <div className="ed-acc-body">
              <div>
                <span className="mb-1 block text-[11px] text-[var(--label-2)]">Presets rápidos</span>
                <div className="grid grid-cols-2 gap-1">
                  {TRACKING_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onUpdateSelectedClip(preset.patch)}
                      className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[10.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-1 block text-[11px] text-[var(--label-2)]">Detectar por</span>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: "contrast", label: "Contraste" },
                      { id: "movement", label: "Movimiento" },
                      { id: "bright", label: "Zonas claras" },
                      { id: "dark", label: "Zonas oscuras" },
                    ] as Array<{ id: TrackingDetectMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ trackingMode: m.id })}
                      className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                        (selectedClip.trackingMode ?? "contrast") === m.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1 block text-[11px] text-[var(--label-2)]">Interior de cajas</span>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: "none", label: "Normal" },
                      { id: "invert", label: "Invertido" },
                      { id: "threshold", label: "Umbral B/N" },
                      { id: "zoom", label: "Zoom Blob" },
                    ] as Array<{ id: TrackingInsideMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ trackingInside: m.id })}
                      className={`min-h-[30px] rounded-[8px] border text-[11px] font-semibold ${
                        (selectedClip.trackingInside ?? "none") === m.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Fondo</span>
                  <select
                    value={selectedClip.trackingBg ?? "original"}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingBg: e.target.value as TrackingBgMode })
                    }
                    className="h-8 w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] text-white"
                  >
                    <option value="original">Original</option>
                    <option value="gray">Blanco y negro</option>
                    <option value="dim">Atenuado</option>
                  </select>
                </div>
                <div>
                  <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Etiquetas</span>
                  <select
                    value={selectedClip.trackingLabelMode ?? "id-xy"}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingLabelMode: e.target.value as TrackingLabelMode })
                    }
                    className="h-8 w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2 text-[11px] text-white"
                  >
                    <option value="id-xy">ID + X/Y</option>
                    <option value="id">Solo ID</option>
                    <option value="none">Ocultar</option>
                  </select>
                </div>
              </div>

              <div>
                <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">Líneas conectoras</span>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: "none", label: "No" },
                      { id: "nearest", label: "1 vec." },
                      { id: "two", label: "2 vec." },
                      { id: "all", label: "Red" },
                    ] as Array<{ id: TrackingLinkMode; label: string }>
                  ).map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ trackingLinks: l.id })}
                      className={`min-h-[28px] rounded-[7px] border text-[10.5px] font-semibold ${
                        (selectedClip.trackingLinks ?? "nearest") === l.id
                          ? "border-[#f5c518] bg-[#f5c518] text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>Sensibilidad</span>
                  <span className="font-mono">{selectedClip.trackingSensitivity ?? 58}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={95}
                  value={selectedClip.trackingSensitivity ?? 58}
                  onChange={(e) =>
                    onUpdateSelectedClip(
                      {
                        trackingSensitivity: Number(e.target.value),
                        effectIntensity: Number(e.target.value),
                      },
                      false
                    )
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Cajas máx.</span>
                    <span className="font-mono">{selectedClip.trackingMaxBoxes ?? 14}</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={40}
                    value={selectedClip.trackingMaxBoxes ?? 14}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingMaxBoxes: Number(e.target.value) }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Tamaño máx.</span>
                    <span className="font-mono">{selectedClip.trackingMaxSize ?? 20}%</span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={45}
                    value={selectedClip.trackingMaxSize ?? 20}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingMaxSize: Number(e.target.value) }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Tamaño mín.</span>
                  <span className="font-mono">{selectedClip.trackingMinSize ?? 3}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={15}
                  value={selectedClip.trackingMinSize ?? 3}
                  onChange={(e) =>
                    onUpdateSelectedClip({ trackingMinSize: Number(e.target.value) }, false)
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Suavizado</span>
                    <span className="font-mono">{selectedClip.trackingSmoothing ?? 55}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    value={selectedClip.trackingSmoothing ?? 55}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingSmoothing: Number(e.target.value) }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
                <div>
                  <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                    <span>Grosor</span>
                    <span className="font-mono">
                      {(selectedClip.trackingLineWidth ?? 1.5).toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={40}
                    value={Math.round((selectedClip.trackingLineWidth ?? 1.5) * 10)}
                    onChange={(e) =>
                      onUpdateSelectedClip({ trackingLineWidth: Number(e.target.value) / 10 }, false)
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[var(--label-2)]">Color</span>
                <div className="flex items-center gap-1.5">
                  {(["#ffffff", "#f5c518", "#ff4f9a", "#00f0ff"] as const).map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ trackingColor: col })}
                      className={`h-5 w-5 rounded-full border ${
                        (selectedClip.trackingColor ?? "#ffffff").toLowerCase() === col
                          ? "border-white ring-2 ring-[#f5c518]"
                          : "border-white/25"
                      }`}
                      style={{ background: col }}
                    />
                  ))}
                  <label
                    title="Elegir cualquier color"
                    className="flex h-6 cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5"
                  >
                    <input
                      type="color"
                      value={selectedClip.trackingColor || "#ffffff"}
                      onChange={(e) =>
                        onUpdateSelectedClip({ trackingColor: e.target.value }, false)
                      }
                      className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                    />
                  </label>
                </div>
              </div>
            </div>
          </details>
        )}

        {/* Parámetros personalizables para todos los demás efectos */}
        {selectedClip.effect !== "tracking" &&
          selectedClip.effect !== "datamosh" &&
          selectedClip.effect !== "adjustment" && (
          <details className="ed-acc" open>
            <summary>Parámetros del efecto</summary>
            <div className="ed-acc-body">
              <div>
                <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                  <span>{shUi?.intensityLabel ?? "Intensidad"}</span>
                  <span className="font-mono">{liveFx.intensity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={liveFx.intensity}
                  onChange={(e) =>
                    onUpdateEffectParamWithKeyframes("effectIntensity", Number(e.target.value))
                  }
                  className="w-full accent-[#f5c518]"
                />
              </div>
              {shUi?.paramBLabel && (
                <div>
                  <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                    <span>{shUi.paramBLabel}</span>
                    <span className="font-mono">{liveFx.paramB}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={liveFx.paramB}
                    onChange={(e) =>
                      onUpdateEffectParamWithKeyframes("effectParamB", Number(e.target.value))
                    }
                    className="w-full accent-[#f5c518]"
                  />
                </div>
              )}
              {shUi?.variantLabel && (
                <label className="flex items-center justify-between pt-0.5 text-[11.5px] text-[var(--label-2)]">
                  <span>{shUi.variantLabel}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedClip.effectVariant)}
                    onChange={(e) => onUpdateSelectedClip({ effectVariant: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#f5c518]"
                  />
                </label>
              )}
              {selectedClip.effect === "gross-clip" && (
                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="mb-0.5 block text-[10.5px] text-[var(--label-2)]">
                        BPM general
                      </span>
                      <input
                        type="number"
                        min={50}
                        max={240}
                        value={project.bpm}
                        onChange={(e) => onUpdateProjectBpm(Number(e.target.value))}
                        className="w-full rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 font-mono text-[11px] text-white"
                      />
                    </div>
                    <div>
                      <span className="mb-0.5 block text-[10.5px] text-[var(--label-2)]">
                        Downbeat (s)
                      </span>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          step={0.01}
                          value={selectedClip.grossDownbeat ?? 0}
                          onChange={(e) =>
                            onUpdateSelectedClip({ grossDownbeat: Number(e.target.value) || 0 })
                          }
                          className="w-full min-w-0 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-1 font-mono text-[11px] text-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSelectedClip({ grossDownbeat: Number(playhead.toFixed(2)) })
                          }
                          title="Marcar golpe 1 aquí"
                          className="shrink-0 rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5 text-[10px] font-semibold text-white hover:border-[#f5c518]"
                        >
                          1 aquí
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--label-2)]">
                      Slot Tiempo (Time)
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          { id: "off", label: "Ninguno" },
                          { id: "halftime", label: "Half-Time" },
                          { id: "beat1x4", label: "Beat 1 ×4" },
                          { id: "stutter", label: "Stutter 1/8" },
                          { id: "tapestop", label: "Tape Stop" },
                          { id: "tapestart", label: "Tape Start" },
                          { id: "freeze4", label: "Freeze beat 4" },
                          { id: "freezedown", label: "Freeze beat 1" },
                          { id: "shuffle", label: "Glitch Shuffle" },
                          { id: "scratch", label: "Scratch" },
                        ] as Array<{ id: GrossClipTimeSlot; label: string }>
                      ).map((ts) => (
                        <button
                          key={ts.id}
                          type="button"
                          onClick={() => onUpdateSelectedClip({ grossTimeSlot: ts.id })}
                          className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                            (selectedClip.grossTimeSlot ?? "stutter") === ts.id
                              ? "border-[#f5c518] bg-[#f5c518] text-black"
                              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                          }`}
                        >
                          {ts.label}
                        </button>
                      ))}
                    </div>
                    <div className="mt-1.5">
                      <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                        <span>Time mix</span>
                        <span className="font-mono">{selectedClip.grossTimeMix ?? 100}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={selectedClip.grossTimeMix ?? 100}
                        onChange={(e) =>
                          onUpdateSelectedClip({ grossTimeMix: Number(e.target.value) }, false)
                        }
                        className="w-full accent-[#f5c518]"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--label-2)]">
                      Slot Gate (combinable)
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          { id: "off", label: "Ninguno" },
                          { id: "eighth", label: "Corcheas 1/8" },
                          { id: "sixteenth", label: "Semicorcheas" },
                          { id: "offbeat", label: "Contratiempos" },
                          { id: "beats13", label: "Beats 1 y 3" },
                          { id: "tranceA", label: "Trance A" },
                          { id: "black4", label: "Negro beat 4" },
                        ] as Array<{ id: GrossClipGateSlot; label: string }>
                      ).map((gs) => (
                        <button
                          key={gs.id}
                          type="button"
                          onClick={() => onUpdateSelectedClip({ grossGateSlot: gs.id })}
                          className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                            (selectedClip.grossGateSlot ?? "off") === gs.id
                              ? "border-[#f5c518] bg-[#f5c518] text-black"
                              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                          }`}
                        >
                          {gs.label}
                        </button>
                      ))}
                    </div>
                    {(selectedClip.grossGateSlot ?? "off") !== "off" && (
                      <div className="mt-1.5">
                        <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                          <span>Profundidad Gate</span>
                          <span className="font-mono">{selectedClip.grossGateDepth ?? 100}%</span>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={selectedClip.grossGateDepth ?? 100}
                          onChange={(e) =>
                            onUpdateSelectedClip({ grossGateDepth: Number(e.target.value) }, false)
                          }
                          className="w-full accent-[#f5c518]"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
              {selectedClip.effect === "person-mask" && (
                <div className="space-y-2.5 pt-1">
                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--label-2)]">
                      Relleno de ejemplo o archivo propio
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      {(
                        [
                          { id: "tv-static", label: "Estática TV" },
                          { id: "liquid-chrome", label: "Cromo líquido" },
                          { id: "galaxy", label: "Galaxia" },
                          { id: "matrix", label: "Matrix" },
                          { id: "plasma", label: "Plasma" },
                          { id: "grid-3d", label: "Rejilla 3D" },
                          { id: "solid", label: "Color sólido" },
                          { id: "media", label: "Foto / Vídeo / GIF" },
                        ] as Array<{ id: PersonMaskFillKind; label: string }>
                      ).map((fm) => (
                        <button
                          key={fm.id}
                          type="button"
                          onClick={() => onUpdateSelectedClip({ personMaskFill: fm.id })}
                          className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                            (selectedClip.personMaskFill ?? "tv-static") === fm.id
                              ? "border-[#f5c518] bg-[#f5c518] text-black"
                              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                          }`}
                        >
                          {fm.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {((selectedClip.personMaskFill ?? "tv-static") === "solid" ||
                    (selectedClip.personMaskFill ?? "tv-static") === "grid-3d") && (
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--label-2)]">Color</span>
                      <div className="flex items-center gap-1.5">
                        {(["#f5c518", "#ffffff", "#ff4f9a", "#00f0ff", "#000000"] as const).map(
                          (col) => (
                            <button
                              key={col}
                              type="button"
                              onClick={() => onUpdateSelectedClip({ personMaskColor: col })}
                              className={`h-5 w-5 rounded-full border ${
                                (selectedClip.personMaskColor ?? "#f5c518").toLowerCase() === col
                                  ? "border-white ring-2 ring-[#f5c518]"
                                  : "border-white/25"
                              }`}
                              style={{ background: col }}
                            />
                          )
                        )}
                        <label className="flex h-6 cursor-pointer items-center rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-1.5">
                          <input
                            type="color"
                            value={selectedClip.personMaskColor || "#f5c518"}
                            onChange={(e) =>
                              onUpdateSelectedClip({ personMaskColor: e.target.value }, false)
                            }
                            className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] p-2">
                    <label className="flex min-h-[30px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-[#f5c518]/60 bg-[#f5c518]/10 px-2 text-[11px] font-semibold text-[#f5c518] hover:bg-[#f5c518]/20">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Subir foto, vídeo o GIF</span>
                      <input
                        type="file"
                        accept="image/*,video/*,.gif"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) onUploadPersonMaskMedia(selectedClip.id, file);
                        }}
                      />
                    </label>
                    {visualMediaAssets.length > 0 && (
                      <div>
                        <span className="mb-0.5 block text-[10px] text-[var(--label-2)]">
                          O elegir medio del proyecto
                        </span>
                        <select
                          value={selectedClip.personMaskMediaId ?? ""}
                          onChange={(e) => {
                            const id = e.target.value;
                            if (!id) return;
                            onUpdateSelectedClip({ personMaskFill: "media", personMaskMediaId: id });
                          }}
                          className="w-full rounded-[7px] border border-[var(--border)] bg-[#141416] px-2 py-1 text-[11px] text-white"
                        >
                          <option value="">Seleccionar foto / vídeo / GIF…</option>
                          {visualMediaAssets.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <label className="flex cursor-pointer items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[11px] text-white">
                    <span>Invertir (aplicar al fondo)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedClip.personMaskInvert)}
                      onChange={(e) =>
                        onUpdateSelectedClip({ personMaskInvert: e.target.checked })
                      }
                      className="accent-[#f5c518]"
                    />
                  </label>

                  <div>
                    <span className="mb-1 block text-[11px] text-[var(--label-2)]">Fusión</span>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: "source-over", label: "Normal" },
                          { id: "screen", label: "Pantalla" },
                          { id: "overlay", label: "Superponer" },
                        ] as Array<{ id: PersonMaskBlendMode; label: string }>
                      ).map((bm) => (
                        <button
                          key={bm.id}
                          type="button"
                          onClick={() => onUpdateSelectedClip({ personMaskBlend: bm.id })}
                          className={`min-h-[26px] rounded-[7px] border text-[10px] font-semibold ${
                            (selectedClip.personMaskBlend ?? "source-over") === bm.id
                              ? "border-[#f5c518] bg-[#f5c518] text-black"
                              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                          }`}
                        >
                          {bm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {(selectedClip.effect === "depth" ||
                selectedClip.effect === "pixel-person" ||
                selectedClip.effect === "person-mask") && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedClip.effect === "depth") onEnsureDepthForActiveVideo();
                    else onEnsurePersonMasksForActiveVideo();
                  }}
                  className="mt-1 flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-white hover:border-[#f5c518] hover:text-[#f5c518]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {selectedClip.effect === "depth"
                      ? "Calcular mapa 3D con IA"
                      : "Recalcular recorte de persona"}
                  </span>
                </button>
              )}
            </div>
          </details>
        )}
      </div>
    );
  }

  // Video / Image / Audio Clip Inspector (CapCut 3-Tab Layout)
  const isAudioClip = selectedClip.track === "audio";
  const liveRelSec = Math.max(0, Math.min(selectedClip.duration, playhead - selectedClip.start));
  const liveTf = evalTransformKeyframes(selectedClip, liveRelSec);
  const tfKfs = selectedClip.transformKeyframes ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-semibold text-[var(--text)]">
          {selectedClip.label}
        </span>
        <span className="font-mono text-[11px] text-[var(--label-3)]">
          {formatTimecode(selectedClip.duration)}
        </span>
      </div>

      {/* Acciones rápidas estilo CapCut (Desactivar / Congelar / Extraer audio) */}
      <div className="grid grid-cols-3 gap-1">
        <button
          type="button"
          onClick={() => onToggleDisabled(selectedClip.id)}
          title="Desactivar / activar clip (V)"
          className={`flex min-h-[30px] items-center justify-center gap-1 rounded-[8px] border px-1.5 text-[10.5px] font-semibold ${
            selectedClip.disabled
              ? "border-[#ff453a]/60 bg-[#ff453a]/15 text-[#ff7b72]"
              : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:text-white"
          }`}
        >
          {selectedClip.disabled ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          <span>{selectedClip.disabled ? "Oculto" : "Activo"}</span>
        </button>

        {!isAudioClip && (
          <button
            type="button"
            onClick={onFreezeFrame}
            title="Insertar fotograma congelado de 3s en el cursor"
            className="flex min-h-[30px] items-center justify-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-1.5 text-[10.5px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <Snowflake className="h-3 w-3" />
            <span>Congelar</span>
          </button>
        )}

        {!isAudioClip && (
          <button
            type="button"
            onClick={() => onExtractAudio(selectedClip)}
            title="Extraer audio a una pista independiente (Ctrl+Mayús+S)"
            className="flex min-h-[30px] items-center justify-center gap-1 rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-1.5 text-[10.5px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <Music className="h-3 w-3" />
            <span>Audio</span>
          </button>
        )}
      </div>

      {/* Pestañas CapCut para clips de vídeo/foto */}
      {!isAudioClip && (
        <div className="ed-insp-tabs" role="tablist" aria-label="Propiedades del clip">
          {(
            [
              { id: "basic", label: "Básico" },
              { id: "speed", label: "Velocidad" },
              { id: "color", label: "Color" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={videoTab === t.id}
              onClick={() => setVideoTab(t.id)}
              className={`ed-insp-tab ${videoTab === t.id ? "active" : ""}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* PISTA AUDIO: controles directos */}
      {isAudioClip && (
        <div className="space-y-3 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[var(--label-2)]">
              <span>Velocidad</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.05}
                  value={Number((selectedClip.speed || 1).toFixed(2))}
                  onChange={(e) => {
                    const v = Math.max(0.1, Math.min(10, Number(e.target.value) || 1));
                    onCommitProject((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClip.id ? changeClipSpeed(c, v) : c
                      ),
                    }), false);
                  }}
                  className="w-16 rounded-[6px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                />
                <span className="font-mono text-[11px] text-[var(--label-3)]">×</span>
              </div>
            </div>
            <input
              type="range"
              min={10}
              max={1000}
              step={5}
              value={Math.round((selectedClip.speed || 1) * 100)}
              onChange={(e) => {
                const v = Math.max(0.1, Math.min(10, Number(e.target.value) / 100));
                onCommitProject((prev) => ({
                  ...prev,
                  clips: prev.clips.map((c) =>
                    c.id === selectedClip.id ? changeClipSpeed(c, v) : c
                  ),
                }), false);
              }}
              className="w-full accent-white"
            />
            <div className="grid grid-cols-5 gap-1">
              {SPEED_PRESETS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() =>
                    onCommitProject((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClip.id ? changeClipSpeed(c, sp) : c
                      ),
                    }))
                  }
                  className={`min-h-[28px] rounded-[7px] border font-mono text-[10.5px] font-semibold ${
                    Math.abs((selectedClip.speed || 1) - sp) < 0.01
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onToggleReverse(selectedClip)}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-[10px] border px-2 text-[11.5px] font-semibold ${
                selectedClip.reversed
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:border-[var(--border-hi)]"
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reversa</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSelectedClip({ muted: !selectedClip.muted })}
              className={`flex min-h-[34px] items-center justify-center gap-1.5 rounded-[10px] border px-2 text-[11.5px] font-semibold ${
                selectedClip.muted
                  ? "border-[#ff453a] bg-[#ff453a]/20 text-[#ff7b72]"
                  : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:border-[var(--border-hi)]"
              }`}
            >
              {selectedClip.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              <span>{selectedClip.muted ? "Silenciado" : "Silenciar"}</span>
            </button>
          </div>

          {!selectedClip.muted && (
            <div>
              <div className="mb-0.5 flex items-center justify-between text-[11px] text-[var(--label-2)]">
                <span>Volumen</span>
                <span className="font-mono">{Math.round(selectedClip.volume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={150}
                value={Math.round(selectedClip.volume * 100)}
                onChange={(e) =>
                  onUpdateSelectedClip({ volume: Number(e.target.value) / 100 }, false)
                }
                className="w-full accent-white"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 border-t border-[var(--border)] pt-2">
            <div>
              <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Fade in</span>
                <span className="font-mono">{(selectedClip.fadeIn ?? 0).toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                value={Math.round((selectedClip.fadeIn ?? 0) * 10)}
                onChange={(e) =>
                  onUpdateSelectedClip({ fadeIn: Number(e.target.value) / 10 }, false)
                }
                className="w-full accent-white"
              />
            </div>
            <div>
              <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                <span>Fade out</span>
                <span className="font-mono">{(selectedClip.fadeOut ?? 0).toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                value={Math.round((selectedClip.fadeOut ?? 0) * 10)}
                onChange={(e) =>
                  onUpdateSelectedClip({ fadeOut: Number(e.target.value) / 10 }, false)
                }
                className="w-full accent-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: BÁSICO (Transformación + Keyframes + Fusión + Capa + Audio) */}
      {!isAudioClip && videoTab === "basic" && (
        <div className="space-y-2.5">
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Transformar
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setKfEasing((e) => (e === "ease" ? "linear" : "ease"))}
                  title="Tipo de interpolación entre keyframes"
                  className="rounded-full border border-[var(--border)] bg-[var(--fill)] px-2 py-0.5 text-[10px] font-medium text-[var(--label-2)] hover:text-white"
                >
                  {kfEasing === "ease" ? "Suave" : "Lineal"}
                </button>
                <button
                  type="button"
                  onClick={() => onAddTransformKeyframe(kfEasing)}
                  title="Guardar keyframe de posición, escala, rotación y opacidad en el cursor"
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[10.5px] font-bold text-black hover:bg-[#e5e5ea]"
                >
                  <Diamond className="h-3 w-3" />
                  <span>KF</span>
                </button>
              </div>
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Escala (o arrastra en vídeo)</span>
                <span className="font-mono">{Math.round(liveTf.scale * 100)}%</span>
              </div>
              <input
                type="range"
                min={15}
                max={250}
                value={Math.round(liveTf.scale * 100)}
                onChange={(e) =>
                  onUpdateSelectedClip({ scale: Number(e.target.value) / 100 }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Pos X</span>
                  <span className="font-mono">{Math.round(liveTf.posX * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  value={Math.round(liveTf.posX * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ posX: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Pos Y</span>
                  <span className="font-mono">{Math.round(liveTf.posY * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={-60}
                  max={60}
                  value={Math.round(liveTf.posY * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ posY: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Rotación</span>
                  <span className="font-mono">{Math.round(liveTf.rotation)}°</span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={Math.round(liveTf.rotation)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ rotation: Number(e.target.value) }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
              <div>
                <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Opacidad</span>
                  <span className="font-mono">{Math.round(liveTf.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(liveTf.opacity * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ opacity: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            {tfKfs.length > 0 && (
              <div className="space-y-1 border-t border-[var(--border)] pt-2">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  Keyframes ({tfKfs.length})
                </span>
                {tfKfs.map((kf, idx) => (
                  <div
                    key={`${kf.time}-${idx}`}
                    className="flex items-center justify-between rounded-[7px] border border-[var(--border)] bg-[var(--fill)] px-2 py-1 text-[10.5px]"
                  >
                    <button
                      type="button"
                      onClick={() => onSeekToTime(selectedClip.start + kf.time)}
                      className="font-mono text-white hover:underline"
                    >
                      {kf.time.toFixed(2)}s · {Math.round(kf.scale * 100)}% · {Math.round(kf.opacity * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSelectedClip({
                          transformKeyframes: tfKfs.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-[var(--label-3)] hover:text-[#ff453a]"
                      aria-label="Borrar keyframe"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => onUpdateSelectedClip({ flipX: !selectedClip.flipX })}
                className={`flex min-h-[28px] items-center justify-center gap-1 rounded-[7px] border text-[10.5px] font-semibold ${
                  selectedClip.flipX
                    ? "border-white bg-white text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:text-white"
                }`}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
                <span>Voltear H</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateSelectedClip({ flipY: !selectedClip.flipY })}
                className={`flex min-h-[28px] items-center justify-center gap-1 rounded-[7px] border text-[10.5px] font-semibold ${
                  selectedClip.flipY
                    ? "border-white bg-white text-black"
                    : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:text-white"
                }`}
              >
                <FlipVertical2 className="h-3.5 w-3.5" />
                <span>Voltear V</span>
              </button>
            </div>

            {((selectedClip.posX ?? 0) !== 0 ||
              (selectedClip.posY ?? 0) !== 0 ||
              (selectedClip.scale ?? 1) !== 1 ||
              (selectedClip.rotation ?? 0) !== 0 ||
              (selectedClip.opacity ?? 1) !== 1 ||
              selectedClip.flipX ||
              selectedClip.flipY) && (
              <button
                type="button"
                onClick={() =>
                  onUpdateSelectedClip({
                    posX: 0,
                    posY: 0,
                    scale: 1,
                    rotation: 0,
                    opacity: 1,
                    flipX: false,
                    flipY: false,
                  })
                }
                className="text-left text-[11px] font-medium text-white/80 hover:text-white hover:underline"
              >
                Restablecer transformación
              </button>
            )}
          </div>

          {/* Recorte de bordes (Crop) */}
          <details className="ed-acc">
            <summary>Recorte de bordes (Crop)</summary>
            <div className="ed-acc-body">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { key: "cropTop", label: "Arriba" },
                    { key: "cropBottom", label: "Abajo" },
                    { key: "cropLeft", label: "Izquierda" },
                    { key: "cropRight", label: "Derecha" },
                  ] as const
                ).map((edge) => {
                  const val = Math.round(selectedClip[edge.key] ?? 0);
                  return (
                    <div key={edge.key}>
                      <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                        <span>{edge.label}</span>
                        <span className="font-mono">{val}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={45}
                        value={val}
                        onChange={(e) =>
                          onUpdateSelectedClip({ [edge.key]: Number(e.target.value) }, false)
                        }
                        className="w-full accent-white"
                      />
                    </div>
                  );
                })}
              </div>
              {((selectedClip.cropTop ?? 0) > 0 ||
                (selectedClip.cropBottom ?? 0) > 0 ||
                (selectedClip.cropLeft ?? 0) > 0 ||
                (selectedClip.cropRight ?? 0) > 0) && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSelectedClip({ cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0 })
                  }
                  className="text-left text-[11px] font-medium text-white/80 hover:text-white hover:underline"
                >
                  Quitar recorte
                </button>
              )}
            </div>
          </details>

          {/* Animación entrada / salida */}
          <details className="ed-acc">
            <summary>Animación (Entrada / Salida)</summary>
            <div className="ed-acc-body">
              <div>
                <div className="mb-1 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Entrada</span>
                  <span className="font-mono">{(selectedClip.animInDur ?? 0.35).toFixed(2)}s</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {CLIP_ANIMS.map((an) => (
                    <button
                      key={`vin-${an.id}`}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ animIn: an.id as ClipAnimKind })}
                      className={`min-h-[26px] rounded-[7px] border px-1 text-[10px] font-semibold ${
                        (selectedClip.animIn ?? "none") === an.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {an.label}
                    </button>
                  ))}
                </div>
                {(selectedClip.animIn ?? "none") !== "none" && (
                  <input
                    type="range"
                    min={10}
                    max={200}
                    value={Math.round((selectedClip.animInDur ?? 0.35) * 100)}
                    onChange={(e) =>
                      onUpdateSelectedClip({ animInDur: Number(e.target.value) / 100 }, false)
                    }
                    className="mt-1.5 w-full accent-white"
                  />
                )}
              </div>
              <div className="border-t border-[var(--border)] pt-2">
                <div className="mb-1 flex justify-between text-[10.5px] text-[var(--label-2)]">
                  <span>Salida</span>
                  <span className="font-mono">{(selectedClip.animOutDur ?? 0.35).toFixed(2)}s</span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {CLIP_ANIMS.map((an) => (
                    <button
                      key={`vout-${an.id}`}
                      type="button"
                      onClick={() => onUpdateSelectedClip({ animOut: an.id as ClipAnimKind })}
                      className={`min-h-[26px] rounded-[7px] border px-1 text-[10px] font-semibold ${
                        (selectedClip.animOut ?? "none") === an.id
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {an.label}
                    </button>
                  ))}
                </div>
                {(selectedClip.animOut ?? "none") !== "none" && (
                  <input
                    type="range"
                    min={10}
                    max={200}
                    value={Math.round((selectedClip.animOutDur ?? 0.35) * 100)}
                    onChange={(e) =>
                      onUpdateSelectedClip({ animOutDur: Number(e.target.value) / 100 }, false)
                    }
                    className="mt-1.5 w-full accent-white"
                  />
                )}
              </div>
            </div>
          </details>

          {/* Máscara geométrica */}
          <details className="ed-acc">
            <summary>Máscara geométrica</summary>
            <div className="ed-acc-body">
              <div className="grid grid-cols-3 gap-1">
                {MASK_SHAPES.map((ms) => (
                  <button
                    key={ms.id}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ maskShape: ms.id as MaskShape })}
                    className={`min-h-[28px] rounded-[7px] border px-1 text-[10px] font-semibold ${
                      (selectedClip.maskShape ?? "none") === ms.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {ms.label}
                  </button>
                ))}
              </div>
              {(selectedClip.maskShape ?? "none") !== "none" && (
                <div className="space-y-2 pt-1">
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Tamaño / Posición</span>
                      <span className="font-mono">{Math.round(selectedClip.maskSize ?? 65)}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round(selectedClip.maskSize ?? 65)}
                      onChange={(e) =>
                        onUpdateSelectedClip({ maskSize: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 flex justify-between text-[10.5px] text-[var(--label-2)]">
                      <span>Suavizado (Feather)</span>
                      <span className="font-mono">{Math.round(selectedClip.maskFeather ?? 4)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={Math.round(selectedClip.maskFeather ?? 4)}
                      onChange={(e) =>
                        onUpdateSelectedClip({ maskFeather: Number(e.target.value) }, false)
                      }
                      className="w-full accent-white"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center justify-between rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[11px] text-white">
                    <span>Invertir máscara</span>
                    <input
                      type="checkbox"
                      checked={Boolean(selectedClip.maskInvert)}
                      onChange={(e) => onUpdateSelectedClip({ maskInvert: e.target.checked })}
                      className="accent-white"
                    />
                  </label>
                </div>
              )}
            </div>
          </details>

          {/* Fusión y Capa */}
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <div>
              <span className="mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Modo de fusión
              </span>
              <div className="grid grid-cols-3 gap-1">
                {BLEND_MODES.map((bm) => (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ blendMode: bm.id as BlendMode })}
                    className={`min-h-[28px] rounded-[7px] border text-[10.5px] font-semibold ${
                      (selectedClip.blendMode ?? "source-over") === bm.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {bm.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1 block text-[10.5px] text-[var(--label-2)]">
                Pista de vídeo (superposición)
              </span>
              <div className="flex gap-1">
                {Array.from({
                  length: Math.max(videoTrackCount, (selectedClip.trackIndex ?? 0) + 1),
                }).map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      onUpdateSelectedClip({
                        trackIndex: idx,
                        ...(idx > 0 && (selectedClip.scale ?? 1) === 1
                          ? { scale: 0.55, fitMode: "fit" }
                          : {}),
                      })
                    }
                    className={`min-h-[28px] flex-1 rounded-[7px] border font-mono text-[11px] font-bold ${
                      (selectedClip.trackIndex ?? 0) === idx
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    V{idx + 1}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "fill", label: "Rellenar" },
                  { id: "fit", label: "Ajustar" },
                ] as Array<{ id: FitMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onUpdateSelectedClip({ fitMode: m.id })}
                  className={`min-h-[28px] rounded-[8px] border text-[11px] font-semibold ${
                    selectedClip.fitMode === m.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {selectedClip.fitMode === "fit" && (selectedClip.trackIndex ?? 0) === 0 && (
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: "black", label: "Fondo negro" },
                    { id: "blur", label: "Desenfocado" },
                  ] as Array<{ id: BgMode; label: string }>
                ).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onUpdateSelectedClip({ bgMode: b.id })}
                    className={`min-h-[28px] rounded-[8px] border text-[10.5px] font-semibold ${
                      selectedClip.bgMode === b.id
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}

            {/* Audio del clip de vídeo */}
            <div className="space-y-2 border-t border-[var(--border)] pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--label-2)]">Audio del clip</span>
                <button
                  type="button"
                  onClick={() => onUpdateSelectedClip({ muted: !selectedClip.muted })}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                    selectedClip.muted
                      ? "border-[#ff453a] bg-[#ff453a]/20 text-[#ff7b72]"
                      : "border-[var(--border)] bg-[var(--fill)] text-white"
                  }`}
                >
                  {selectedClip.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  <span>{selectedClip.muted ? "Silenciado" : `${Math.round(selectedClip.volume * 100)}%`}</span>
                </button>
              </div>
              {!selectedClip.muted && (
                <input
                  type="range"
                  min={0}
                  max={150}
                  value={Math.round(selectedClip.volume * 100)}
                  onChange={(e) =>
                    onUpdateSelectedClip({ volume: Number(e.target.value) / 100 }, false)
                  }
                  className="w-full accent-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: VELOCIDAD (Normal continua 0.1×–10× + Curvas CapCut + Reversa + Duración BPM) */}
      {!isAudioClip && videoTab === "speed" && (
        <div className="space-y-2.5">
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Velocidad normal
              </span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0.1}
                  max={10}
                  step={0.05}
                  value={Number((selectedClip.speed || 1).toFixed(2))}
                  onChange={(e) => {
                    const v = Math.max(0.1, Math.min(10, Number(e.target.value) || 1));
                    onCommitProject((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClip.id ? { ...changeClipSpeed(c, v), speedCurve: "none" } : c
                      ),
                    }), false);
                  }}
                  className="w-16 rounded-[6px] border border-[var(--border)] bg-[var(--fill)] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                />
                <span className="font-mono text-[11px] text-[var(--label-3)]">×</span>
              </div>
            </div>
            <input
              type="range"
              min={10}
              max={1000}
              step={5}
              value={Math.round((selectedClip.speed || 1) * 100)}
              onChange={(e) => {
                const v = Math.max(0.1, Math.min(10, Number(e.target.value) / 100));
                onCommitProject((prev) => ({
                  ...prev,
                  clips: prev.clips.map((c) =>
                    c.id === selectedClip.id ? { ...changeClipSpeed(c, v), speedCurve: "none" } : c
                  ),
                }), false);
              }}
              className="w-full accent-white"
            />
            <div className="grid grid-cols-5 gap-1">
              {SPEED_PRESETS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() =>
                    onCommitProject((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClip.id ? { ...changeClipSpeed(c, sp), speedCurve: "none" } : c
                      ),
                    }))
                  }
                  className={`min-h-[28px] rounded-[7px] border font-mono text-[10.5px] font-semibold ${
                    Math.abs((selectedClip.speed || 1) - sp) < 0.01 &&
                    (!selectedClip.speedCurve || selectedClip.speedCurve === "none")
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {sp}×
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onToggleReverse(selectedClip)}
              className={`flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-[10px] border px-2 text-[12px] font-semibold transition-colors ${
                selectedClip.reversed
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)] hover:border-[var(--border-hi)]"
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{selectedClip.reversed ? "Quitar reversa" : "Poner clip en reversa"}</span>
            </button>
          </div>

          <div className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
              Curva de velocidad
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {SPEED_CURVES.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  title={sc.desc}
                  onClick={() =>
                    onUpdateSelectedClip({ speedCurve: sc.id as SpeedCurvePreset })
                  }
                  className={`flex flex-col items-start rounded-[9px] border px-2.5 py-1.5 text-left ${
                    (selectedClip.speedCurve ?? "none") === sc.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:text-white"
                  }`}
                >
                  <span className="text-[11px] font-bold">{sc.label}</span>
                  <span className="line-clamp-1 text-[9.5px] opacity-75">{sc.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
              Ajustar duración al BPM ({project.bpm})
            </span>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { bars: 0.5, label: "½" },
                  { bars: 1, label: "1" },
                  { bars: 2, label: "2" },
                  { bars: 4, label: "4" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.bars}
                  type="button"
                  onClick={() => {
                    const target = Math.max(
                      MIN_CLIP_DUR,
                      getBarDuration(project.bpm) * opt.bars
                    );
                    const maxDur = Math.max(
                      MIN_CLIP_DUR,
                      (selectedClip.sourceDuration - selectedClip.trimStart) /
                        (selectedClip.speed || 1)
                    );
                    onUpdateSelectedClip({ duration: Math.min(target, maxDur) });
                    onShowToast(`Clip a ${opt.label} compás`);
                  }}
                  className="min-h-[30px] rounded-[8px] border border-[var(--border)] bg-[var(--fill)] font-mono text-[11px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
                >
                  {opt.label}c
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: COLOR (Brillo, Contraste, Saturación, Temperatura, Viñeta, Grano + Movimiento + Transición) */}
      {!isAudioClip && videoTab === "color" && (
        <div className="space-y-2.5">
          <div className="space-y-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                Ajuste de color
              </span>
              {((selectedClip.brightness ?? 100) !== 100 ||
                (selectedClip.contrast ?? 100) !== 100 ||
                (selectedClip.saturation ?? 100) !== 100 ||
                (selectedClip.temperature ?? 0) !== 0 ||
                (selectedClip.vignette ?? 0) !== 0 ||
                (selectedClip.grain ?? 0) !== 0) && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSelectedClip({
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                      temperature: 0,
                      vignette: 0,
                      grain: 0,
                    })
                  }
                  className="text-[10.5px] font-medium text-white/75 hover:text-white hover:underline"
                >
                  Restablecer
                </button>
              )}
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Brillo</span>
                <span className="font-mono">{selectedClip.brightness ?? 100}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={selectedClip.brightness ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ brightness: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Contraste</span>
                <span className="font-mono">{selectedClip.contrast ?? 100}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={150}
                value={selectedClip.contrast ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ contrast: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Saturación</span>
                <span className="font-mono">{selectedClip.saturation ?? 100}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={200}
                value={selectedClip.saturation ?? 100}
                onChange={(e) =>
                  onUpdateSelectedClip({ saturation: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Temperatura (frío ↔ cálido)</span>
                <span className="font-mono">{selectedClip.temperature ?? 0}</span>
              </div>
              <input
                type="range"
                min={-100}
                max={100}
                value={selectedClip.temperature ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ temperature: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Viñeta</span>
                <span className="font-mono">{selectedClip.vignette ?? 0}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={selectedClip.vignette ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ vignette: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>

            <div>
              <div className="mb-0.5 flex justify-between text-[11px] text-[var(--label-2)]">
                <span>Grano de película</span>
                <span className="font-mono">{selectedClip.grain ?? 0}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={selectedClip.grain ?? 0}
                onChange={(e) =>
                  onUpdateSelectedClip({ grain: Number(e.target.value) }, false)
                }
                className="w-full accent-white"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
              Movimiento y transición
            </span>
            <div className="grid grid-cols-3 gap-1">
              {MOTIONS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onUpdateSelectedClip({ motion: m.id })}
                  className={`min-h-[28px] rounded-[8px] border px-1 text-[10.5px] font-semibold ${
                    (selectedClip.motion ?? "none") === m.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1 pt-1">
              {TRANSITIONS.map((tr) => (
                <button
                  key={tr.id}
                  type="button"
                  onClick={() => onUpdateSelectedClip({ transitionIn: tr.id })}
                  className={`min-h-[30px] rounded-[8px] border px-2 text-[11px] font-semibold ${
                    selectedClip.transitionIn === tr.id
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
                  }`}
                >
                  {tr.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
