import { memo } from "react";
import { ArrowLeft, Download, Music, Plus, Sparkles, Upload, X } from "lucide-react";
import type { BeatProject, BeatProjectDetail, BeatTrack } from "../../lib/types";
import { AlertBanner, CatMascot } from "../../core/ui";
import { MASCOT_COVERS } from "../beats/mascotCovers";
import { isMonchiEditorDesktop } from "./desktopBridge";
import type { MediaSourceTab } from "./editorConstants";
import { formatTimecode, type EditorProject, type MediaAsset } from "./model";

export interface EditorMediaPanelProps {
  project: EditorProject;
  defaultSource?: MediaSourceTab;
  mediaSourceTab: MediaSourceTab;
  onChangeMediaSourceTab: (tab: MediaSourceTab) => void;
  onOpenFilePicker: () => void;
  onOpenAudioPicker: () => void;
  onOpenDatamoshLive: () => void;
  ytImportUrl: string;
  ytImporting: boolean;
  onChangeYtImportUrl: (url: string) => void;
  onDownloadYoutubeDesktop: () => void;
  onAddMediaToTimeline: (asset: MediaAsset) => void;
  onRemoveMediaAsset: (asset: MediaAsset) => void;
  onSelectStickerVariant: (variant: EditorProject["stickerVariant"]) => void;
  beatProjects: BeatProject[];
  beatsLoading: boolean;
  beatsError: string | null;
  activeBeatProject: BeatProjectDetail | null;
  onBackToBeatProjects: () => void;
  onOpenBeatProject: (bp: BeatProject) => void;
  onImportBeatTrack: (tr: BeatTrack) => void;
}

export const EditorMediaPanel = memo(function EditorMediaPanel({
  project,
  defaultSource,
  mediaSourceTab,
  onChangeMediaSourceTab,
  onOpenFilePicker,
  onOpenAudioPicker,
  onOpenDatamoshLive,
  ytImportUrl,
  ytImporting,
  onChangeYtImportUrl,
  onDownloadYoutubeDesktop,
  onAddMediaToTimeline,
  onRemoveMediaAsset,
  onSelectStickerVariant,
  beatProjects,
  beatsLoading,
  beatsError,
  activeBeatProject,
  onBackToBeatProjects,
  onOpenBeatProject,
  onImportBeatTrack,
}: EditorMediaPanelProps) {
  const srcTab = defaultSource ?? mediaSourceTab;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-[12px] border border-[var(--border)] bg-[var(--fill)] p-1">
        {(
          [
            { id: "device", label: "Dispositivo" },
            { id: "beats", label: "Mis beats" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onChangeMediaSourceTab(t.id)}
            className={`min-h-[34px] rounded-[9px] px-2 text-[12px] font-semibold transition-colors ${
              srcTab === t.id
                ? "bg-[#ffffff] text-[#000000]"
                : "text-[var(--label-2)] hover:text-[var(--text)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {srcTab === "device" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenFilePicker}
              className="flex min-h-[50px] items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border-hi)] bg-[var(--group)] px-2.5 py-2.5 text-[12.5px] font-semibold text-[var(--text)] transition-colors hover:bg-[var(--group-2)]"
            >
              <Upload className="h-4 w-4 shrink-0" />
              <span>Vídeo o foto</span>
            </button>
            <button
              type="button"
              onClick={onOpenAudioPicker}
              className="flex min-h-[50px] items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border)] bg-[var(--group)] px-2.5 py-2.5 text-[12.5px] font-semibold text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)]"
            >
              <Music className="h-4 w-4 shrink-0" />
              <span>Audio local</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenDatamoshLive}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 text-[12.5px] font-semibold text-white transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--fill-2)]"
          >
            <Sparkles className="h-4 w-4 shrink-0" />
            <span>Datamosh en vivo (cámara o vídeo)</span>
          </button>

          {isMonchiEditorDesktop() && (
            <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--label-2)]">
                <span>Importar vídeo de YouTube</span>
                <span className="font-mono text-[10px] text-[#f5c518]">1080p MP4</span>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="url"
                  placeholder="Pega enlace de YouTube..."
                  value={ytImportUrl}
                  onChange={(e) => onChangeYtImportUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onDownloadYoutubeDesktop();
                  }}
                  className="min-w-0 flex-1 rounded-[9px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[11.5px] text-white placeholder:text-[var(--label-3)] focus:border-[#f5c518] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={ytImporting || !ytImportUrl.trim()}
                  onClick={onDownloadYoutubeDesktop}
                  className="flex shrink-0 items-center justify-center rounded-[9px] bg-[#f5c518] px-2.5 text-[11.5px] font-bold text-black disabled:opacity-40"
                  title="Descargar MP4 1080p con audio"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {project.media.filter((m) => !m.internal).length === 0 ? (
            <div className="flex flex-col items-center rounded-[14px] border border-[var(--border)] bg-[var(--group)] px-4 py-6 text-center">
              <CatMascot variant="idle" size={64} interactive={false} />
              <p className="mt-2 text-[12.5px] text-[var(--label-2)]">
                Importa tu primer vídeo, foto o beat para empezar.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {project.media
                .filter((m) => !m.internal)
                .map((asset) => (
                <div
                  key={asset.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      "application/x-monchi-editor",
                      JSON.stringify({ kind: "media", assetId: asset.id })
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  title="Clic para añadir o arrastra a la línea de tiempo"
                  className="group relative flex cursor-grab flex-col overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--group)] text-left transition-colors hover:border-[var(--border-hi)] active:cursor-grabbing"
                >
                  <button
                    type="button"
                    onClick={() => onAddMediaToTimeline(asset)}
                    className="flex flex-1 flex-col text-left"
                  >
                    <div className="relative flex h-20 w-full items-center justify-center bg-[#000000]">
                      {asset.thumbDataUrl ? (
                        <img
                          src={asset.thumbDataUrl}
                          alt={asset.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Music className="h-6 w-6 text-[var(--ok)]" />
                      )}
                      <span className="absolute right-1.5 bottom-1 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[10px] text-white">
                        {formatTimecode(asset.duration, false)}
                      </span>
                      <span className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-white text-black opacity-90">
                        <Plus className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <span className="truncate px-2 py-1.5 text-[11.5px] font-medium text-[var(--text)]">
                      {asset.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Quitar ${asset.name}`}
                    title="Quitar archivo"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveMediaAsset(asset);
                    }}
                    className="absolute top-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-[var(--label-2)] transition-colors hover:bg-[#ff453a] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Sticker opcional del gato exacto */}
          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[var(--label-2)]">
                Sticker del gatito
              </span>
              {project.stickerVariant && (
                <button
                  type="button"
                  onClick={() => onSelectStickerVariant(null)}
                  className="text-[11px] text-[#ff453a]"
                >
                  Quitar
                </button>
              )}
            </div>
            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
              {MASCOT_COVERS.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  title={c.label}
                  onClick={() =>
                    onSelectStickerVariant(
                      project.stickerVariant === c.variant ? null : c.variant
                    )
                  }
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border bg-black ${
                    project.stickerVariant === c.variant
                      ? "border-white"
                      : "border-[var(--border)]"
                  }`}
                >
                  <CatMascot variant={c.variant} size={32} interactive={false} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {srcTab === "beats" && (
        <div className="space-y-2.5">
          {beatsError && <AlertBanner tone="error">{beatsError}</AlertBanner>}
          {activeBeatProject ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={onBackToBeatProjects}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--label-2)] hover:text-[var(--text)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Todos los proyectos
              </button>
              <p className="text-[13px] font-semibold text-[var(--text)]">
                {activeBeatProject.title}
              </p>
              {activeBeatProject.tracks.length === 0 ? (
                <p className="text-[12px] text-[var(--label-3)]">Sin pistas en este proyecto.</p>
              ) : (
                <div className="space-y-1.5">
                  {activeBeatProject.tracks.map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => onImportBeatTrack(tr)}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] px-3 py-2 text-left hover:border-[var(--border-hi)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[var(--text)]">
                          {tr.title}
                        </div>
                        <div className="font-mono text-[10.5px] text-[var(--label-3)]">
                          {[tr.bpm ? `${tr.bpm} BPM` : "", tr.musical_key || ""]
                            .filter(Boolean)
                            .join(" · ") || "Beat"}
                        </div>
                      </div>
                      <Plus className="h-4 w-4 shrink-0 text-[var(--text)]" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : beatsLoading ? (
            <div className="flex flex-col items-center py-8">
              <CatMascot variant="loading" size={56} interactive={false} />
              <span className="mt-1 font-mono text-[11px] text-[var(--label-2)]">
                Cargando beats…
              </span>
            </div>
          ) : beatProjects.length === 0 ? (
            <p className="rounded-[12px] border border-[var(--border)] bg-[var(--group)] p-3 text-[12px] text-[var(--label-2)]">
              No se encontraron proyectos en Mis Beats (o el servidor está en reposo). También puedes importar un MP3/WAV desde «Dispositivo».
            </p>
          ) : (
            <div className="space-y-1.5">
              {beatProjects.map((bp) => (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => onOpenBeatProject(bp)}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--group)] px-3 py-2 text-left hover:border-[var(--border-hi)]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[var(--text)]">
                      {bp.title}
                    </div>
                    <div className="font-mono text-[10.5px] text-[var(--label-3)]">
                      {bp.track_count} {bp.track_count === 1 ? "beat" : "beats"}
                    </div>
                  </div>
                  <Music className="h-4 w-4 shrink-0 text-[var(--label-2)]" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
