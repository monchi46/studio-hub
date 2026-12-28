import { memo, useRef } from "react";
import { Check, Download, Film, FolderOpen, Music, Plus, Sparkles, Upload, X } from "lucide-react";
import type { BeatProject, BeatProjectDetail, BeatTrack } from "../../lib/types";
import { AlertBanner, Button, Modal } from "../../core/ui";
import { isMonchiEditorDesktop } from "./desktopBridge";
import type { ExportBatchResultItem, ExtraVisualBeatItem } from "./editorConstants";
import { formatTimecode, type EditorProject } from "./model";

export interface EditorExportModalProps {
  open: boolean;
  onClose: () => void;
  project: EditorProject;
  totalDuration: number;
  exportRes: "720p" | "1080p" | "4k";
  onChangeExportRes: (res: "720p" | "1080p" | "4k") => void;
  exportRangeOnly: boolean;
  onChangeExportRangeOnly: (v: boolean) => void;
  exportVisualsMode: boolean;
  onChangeExportVisualsMode: (v: boolean) => void;
  extraVisualBeats: ExtraVisualBeatItem[];
  onAddVisualBeatFiles: (files: FileList | null) => void;
  onToggleVisualBeatTrack: (tr: BeatTrack) => void;
  onChangeVisualBeatBpm: (id: string, bpm: number) => void;
  onRemoveVisualBeat: (id: string) => void;
  beatProjects: BeatProject[];
  activeBeatProject: BeatProjectDetail | null;
  beatsLoading: boolean;
  beatsError: string | null;
  onBackToBeatProjects: () => void;
  onOpenBeatProject: (bp: BeatProject) => void;
  exportError: string | null;
  exportBatchDone: ExportBatchResultItem[];
  onStartExport: () => void;
}

export const EditorExportModal = memo(function EditorExportModal({
  open,
  onClose,
  project,
  totalDuration,
  exportRes,
  onChangeExportRes,
  exportRangeOnly,
  onChangeExportRangeOnly,
  exportVisualsMode,
  onChangeExportVisualsMode,
  extraVisualBeats,
  onAddVisualBeatFiles,
  onToggleVisualBeatTrack,
  onChangeVisualBeatBpm,
  onRemoveVisualBeat,
  beatProjects,
  activeBeatProject,
  beatsLoading,
  beatsError,
  onBackToBeatProjects,
  onOpenBeatProject,
  exportError,
  exportBatchDone,
  onStartExport,
}: EditorExportModalProps) {
  const visualBeatInputRef = useRef<HTMLInputElement | null>(null);
  const hasInOut = project.inPoint != null || project.outPoint != null;
  const rangeStart = Math.max(0, project.inPoint ?? 0);
  const rangeEnd = Math.min(totalDuration, project.outPoint ?? totalDuration);
  const effectiveDuration =
    exportRangeOnly && hasInOut && rangeEnd > rangeStart + 0.1
      ? rangeEnd - rangeStart
      : totalDuration;
  const isDesktop = isMonchiEditorDesktop();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Exportar MP4"
      subtitle="Se codifica en tu dispositivo con audio AAC validado, sin necesitar el servidor."
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "720p", label: "720p", desc: "Rápido móvil" },
              { id: "1080p", label: "1080p", desc: "Recomendado" },
              { id: "4k", label: "4K", desc: "Máxima nitidez" },
            ] as const
          ).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onChangeExportRes(r.id)}
              className={`flex flex-col items-start rounded-[12px] border p-3 text-left ${
                exportRes === r.id
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--fill)] text-[var(--text)]"
              }`}
            >
              <span className="font-mono text-[14px] font-bold">{r.label}</span>
              <span className="text-[11px] opacity-75">{r.desc}</span>
            </button>
          ))}
        </div>

        <div className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 font-mono text-[12px] text-[var(--label-2)]">
          <div>
            Formato: {project.aspectRatio} · {project.bpm} BPM · Duración:{" "}
            {formatTimecode(effectiveDuration)} · 30 FPS · H.264 + AAC
          </div>
          {hasInOut && rangeEnd > rangeStart + 0.1 && (
            <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-[var(--border)] pt-2 font-sans text-[12px] text-white">
              <span>
                Exportar solo rango I/O ({formatTimecode(rangeStart)} → {formatTimecode(rangeEnd)})
              </span>
              <input
                type="checkbox"
                checked={exportRangeOnly}
                onChange={(e) => onChangeExportRangeOnly(e.target.checked)}
                className="h-4 w-4 accent-white"
              />
            </label>
          )}
          {isDesktop && (
            <div className="flex items-center gap-1.5 border-t border-[var(--border)] pt-2 font-sans text-[11.5px] text-[var(--label-2)]">
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-white" />
              <span>
                {exportVisualsMode && extraVisualBeats.length > 0
                  ? "En Windows elegirás una carpeta donde se guardarán todos los MP4."
                  : "En Windows podrás elegir dónde guardar el MP4 directamente en disco."}
              </span>
            </div>
          )}
        </div>

        {/* ¿Son visuales? Generar el mismo visual para varios beats adaptando su BPM */}
        <div className="space-y-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5">
          <label className="flex cursor-pointer items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-white">
                <Sparkles className="h-3.5 w-3.5 text-white" />
                ¿Son visuales? Generar el mismo visual para otros beats
              </div>
              <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--label-2)]">
                Usa este mismo vídeo y efectos para otros beats, cambiando el audio y adaptando el BPM de todos los efectos a cada beat.
              </p>
            </div>
            <input
              type="checkbox"
              checked={exportVisualsMode}
              onChange={(e) => onChangeExportVisualsMode(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-white"
            />
          </label>

          {exportVisualsMode && (
            <div className="space-y-3 border-t border-[var(--border)] pt-3">
              <input
                ref={visualBeatInputRef}
                type="file"
                accept="audio/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  onAddVisualBeatFiles(e.target.files);
                  e.currentTarget.value = "";
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  Añadir otros beats
                </span>
                <button
                  type="button"
                  onClick={() => visualBeatInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--fill)] px-3 py-1 text-[11.5px] font-medium text-white hover:bg-[#2e2e2e]"
                >
                  <Upload className="h-3 w-3" />
                  Añadir MP3 / WAV
                </button>
              </div>

              {/* Selector rápido desde Mis Beats */}
              <div className="space-y-1.5 rounded-[10px] border border-[var(--border)] bg-[#161616] p-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--label-2)]">
                    <Music className="h-3 w-3" />
                    {activeBeatProject ? activeBeatProject.title : "Mis beats en MonchiHub"}
                  </span>
                  {activeBeatProject && (
                    <button
                      type="button"
                      onClick={onBackToBeatProjects}
                      className="text-[11px] text-[var(--label-2)] hover:text-white"
                    >
                      ← Carpetas
                    </button>
                  )}
                </div>

                {beatsLoading ? (
                  <p className="py-2 text-center text-[11.5px] text-[var(--label-2)]">
                    Cargando beats…
                  </p>
                ) : beatsError ? (
                  <p className="py-1.5 text-[11.5px] text-[#ff453a]">{beatsError}</p>
                ) : !activeBeatProject ? (
                  <div className="max-h-32 space-y-1 overflow-y-auto pr-0.5">
                    {beatProjects.length === 0 ? (
                      <p className="py-1.5 text-[11.5px] text-[var(--label-3)]">
                        No hay carpetas de beats o usa «Añadir MP3 / WAV».
                      </p>
                    ) : (
                      beatProjects.map((bp) => (
                        <button
                          key={bp.id}
                          type="button"
                          onClick={() => onOpenBeatProject(bp)}
                          className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-[var(--text)] hover:bg-[var(--fill)]"
                        >
                          <span className="truncate">{bp.title}</span>
                          <span className="font-mono text-[10.5px] text-[var(--label-3)]">
                            Abrir →
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                    {(activeBeatProject.tracks || []).map((tr) => {
                      const selected = extraVisualBeats.some((b) => b.id === `beat_${tr.id}`);
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => onToggleVisualBeatTrack(tr)}
                          className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] ${
                            selected
                              ? "bg-[#f5c518]/15 text-white ring-1 ring-[#f5c518]/50"
                              : "text-[var(--text)] hover:bg-[var(--fill)]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {selected ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-[#f5c518]" />
                            ) : (
                              <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--label-3)]" />
                            )}
                            <span className="truncate">{tr.title}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[10.5px] text-[var(--label-2)]">
                            {tr.bpm ? `${Math.round(tr.bpm)} BPM` : "Sin BPM"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cola de beats extra seleccionados con BPM editable */}
              {extraVisualBeats.length > 0 && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[var(--label-2)]">
                    Beats en cola ({extraVisualBeats.length}) · BPM editable por beat
                  </span>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto pr-0.5">
                    {extraVisualBeats.map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between gap-2 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1 truncate text-[12px] text-white">
                          {b.title}
                        </span>
                        <label className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-[var(--label-2)]">
                          <input
                            type="number"
                            min={50}
                            max={240}
                            value={b.bpm}
                            onChange={(e) => {
                              const val = Math.max(50, Math.min(240, Number(e.target.value) || 140));
                              onChangeVisualBeatBpm(b.id, val);
                            }}
                            className="w-14 rounded-[6px] border border-[var(--border)] bg-[#161616] px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                          />
                          <span>BPM</span>
                        </label>
                        <button
                          type="button"
                          aria-label={`Quitar ${b.title}`}
                          onClick={() => onRemoveVisualBeat(b.id)}
                          className="rounded-full p-1 text-[var(--label-2)] hover:bg-white/10 hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-[var(--label-3)]">
                    Se exportará primero el actual ({project.bpm} BPM) y luego 1 MP4 por cada beat de la cola.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {exportError && <AlertBanner tone="error">{exportError}</AlertBanner>}

        {exportBatchDone.length > 0 && (
          <div className="space-y-2 rounded-[14px] border border-[var(--ok)]/40 bg-[rgba(143,214,164,0.10)] p-3.5">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ok)]">
              <Film className="h-4 w-4" />
              {exportBatchDone.length === 1
                ? `MP4 listo (${exportBatchDone[0].sizeMb} MB)`
                : `${exportBatchDone.length} visuales MP4 listos`}
            </div>
            {exportBatchDone.length === 1 ? (
              <>
                <p className="font-mono text-[11px] text-[var(--label-2)]">
                  {exportBatchDone[0].audioSummary} · Motor: {exportBatchDone[0].engine}
                </p>
                <a
                  href={exportBatchDone[0].url}
                  download={exportBatchDone[0].filename}
                  className="inline-flex min-h-[38px] items-center gap-2 rounded-full bg-white px-4 text-[12.5px] font-bold text-black"
                >
                  <Download className="h-3.5 w-3.5" />
                  Descargar de nuevo
                </a>
              </>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
                {exportBatchDone.map((item) => (
                  <div
                    key={item.url}
                    className="flex items-center justify-between gap-2 rounded-[9px] bg-black/30 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-white">
                        {item.title}
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--label-2)]">
                        {item.bpm} BPM · {item.sizeMb} MB
                      </div>
                    </div>
                    <a
                      href={item.url}
                      download={item.filename}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11.5px] font-bold text-black"
                    >
                      <Download className="h-3 w-3" />
                      Descargar
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cerrar
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Download className="h-4 w-4" />}
            onClick={onStartExport}
          >
            {exportVisualsMode && extraVisualBeats.length > 0
              ? `Exportar ${1 + extraVisualBeats.length} visuales`
              : "Exportar MP4"}
          </Button>
        </div>
      </div>
    </Modal>
  );
});
