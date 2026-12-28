import {
  memo,
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  BookmarkPlus,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  Keyboard,
  Link2,
  Lock,
  Magnet,
  MousePointer2,
  Plus,
  ScanEye,
  Scissors,
  Snowflake,
  Sparkles,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  formatTimecode,
  getClipLane,
  getNextFreeLane,
  type EditorProject,
  type EffectKind,
  type MediaAsset,
  type TimelineClip,
} from "./model";

export interface EditorTimelineProps {
  project: EditorProject;
  isMobileView: boolean;
  headPx: number;
  pxPerSec: number;
  canvasWidthPx: number;
  rulerBars: Array<{ sec: number; barNum: number }>;
  playhead: number;
  totalDuration: number;
  selectedClipId: string | null;
  selectedClipIds: Set<string>;
  tool: "select" | "blade";
  magnet: boolean;
  rippleMagnet: boolean;
  hoverScrub: boolean;
  snapGuideSec: number | null;
  isScrubbingPlayhead: boolean;
  timelineScrollRef: MutableRefObject<HTMLDivElement | null>;
  playheadElRef: MutableRefObject<HTMLDivElement | null>;
  playheadRef: MutableRefObject<number>;
  onOpenMediaQuick: () => void;
  onChangeTool: (tool: "select" | "blade") => void;
  onToggleBladeTool: () => void;
  onSplitAtPlayhead: () => void;
  onOpenDatamoshStudio: () => void;
  onFreezeFrame: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onToggleMagnet: () => void;
  onToggleRippleMagnet: () => void;
  onToggleHoverScrub: () => void;
  onAddMarkerAtPlayhead: () => void;
  onRemoveMarker: (markerId: string) => void;
  onSeekToTime: (sec: number) => void;
  onClearInOut: () => void;
  onOpenShortcuts: () => void;
  onAddVideoTrackLayer: () => void;
  onChangePxPerSec: (v: number) => void;
  onSelectClip: (id: string | null, opts?: { shift?: boolean }) => void;
  onDropEffect: (effect: EffectKind, dropSec: number, lane: number) => void;
  onDropText: (dropSec: number, lane: number) => void;
  onDropMedia: (asset: MediaAsset, dropSec: number, lane: number) => void;
  onPinchDown: (e: ReactPointerEvent) => void;
  onPinchMove: (e: ReactPointerEvent) => void;
  onPinchUp: (e: ReactPointerEvent) => void;
  onRulerSeek: (e: ReactPointerEvent) => void;
  onStartClipDrag: (e: ReactPointerEvent, clip: TimelineClip, mode: "move" | "trim-l" | "trim-r") => void;
  onStartPlayheadDrag: (e: ReactPointerEvent, jumpToClick: boolean) => void;
  onToggleClipMuted: (clipId: string) => void;
  onToggleLaneLock: (lane: number) => void;
  onToggleLaneHidden: (lane: number) => void;
  onToggleLaneMuted: (lane: number) => void;
  onContextMenuClip: (e: ReactMouseEvent, clip: TimelineClip) => void;
  onHoverScrubMove: (sec: number) => void;
}

export const EditorTimeline = memo(function EditorTimeline({
  project,
  isMobileView,
  headPx,
  pxPerSec,
  canvasWidthPx,
  rulerBars,
  playhead,
  totalDuration,
  selectedClipId,
  selectedClipIds,
  tool,
  magnet,
  rippleMagnet,
  hoverScrub,
  snapGuideSec,
  isScrubbingPlayhead,
  timelineScrollRef,
  playheadElRef,
  playheadRef,
  onOpenMediaQuick,
  onChangeTool,
  onToggleBladeTool,
  onSplitAtPlayhead,
  onOpenDatamoshStudio,
  onFreezeFrame,
  onDuplicateSelected,
  onDeleteSelected,
  onToggleMagnet,
  onToggleRippleMagnet,
  onToggleHoverScrub,
  onAddMarkerAtPlayhead,
  onRemoveMarker,
  onSeekToTime,
  onClearInOut,
  onOpenShortcuts,
  onAddVideoTrackLayer,
  onChangePxPerSec,
  onSelectClip,
  onDropEffect,
  onDropText,
  onDropMedia,
  onPinchDown,
  onPinchMove,
  onPinchUp,
  onRulerSeek,
  onStartClipDrag,
  onStartPlayheadDrag,
  onToggleClipMuted,
  onToggleLaneLock,
  onToggleLaneHidden,
  onToggleLaneMuted,
  onContextMenuClip,
  onHoverScrubMove,
}: EditorTimelineProps) {
  const mediaById = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const m of project.media) map.set(m.id, m);
    return map;
  }, [project.media]);

  const lockedSet = useMemo(() => new Set(project.lockedLanes ?? []), [project.lockedLanes]);
  const hiddenSet = useMemo(() => new Set(project.hiddenLanes ?? []), [project.hiddenLanes]);
  const mutedSet = useMemo(() => new Set(project.mutedLanes ?? []), [project.mutedLanes]);

  const lanes = useMemo(() => {
    const laneMap = new Map<number, TimelineClip[]>();
    for (const clip of project.clips) {
      const l = getClipLane(clip);
      const arr = laneMap.get(l);
      if (arr) arr.push(clip);
      else laneMap.set(l, [clip]);
    }
    const sortedKeys = Array.from(laneMap.keys()).sort((a, b) => b - a);
    return sortedKeys.map((laneKey, lanePosIdx) => {
      const clipsInLane = laneMap.get(laneKey) ?? [];
      return {
        laneKey,
        clipsInLane,
        isCompact: clipsInLane.every((c) => c.track === "text" || c.track === "effect"),
        hasAudio: clipsInLane.some((c) => c.track === "audio" || c.track === "video"),
        channelNum: sortedKeys.length - lanePosIdx,
      };
    });
  }, [project.clips]);

  const hasInOut = project.inPoint != null || project.outPoint != null;
  const ioStart = Math.max(0, project.inPoint ?? 0);
  const ioEnd = Math.max(ioStart, project.outPoint ?? totalDuration);

  return (
    <section className="ed-timeline-wrap" aria-label="Línea de tiempo">
      {/* Fila de herramientas sobre la línea de tiempo (estilo CapCut) */}
      <div className="ed-tl-bar">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenMediaQuick}
            className="ed-icon-btn !min-h-[30px] !px-2.5 text-[12px]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Medios</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeTool("select")}
            title="Seleccionar (A)"
            className={`ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 ${
              tool === "select" ? "active" : ""
            }`}
          >
            <MousePointer2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleBladeTool}
            title="Cuchilla (B)"
            className={`ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 ${
              tool === "blade" ? "active" : ""
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Cuchilla</span>
          </button>

          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title="Dividir en el cursor (Ctrl+B · Todas: Ctrl+Mayús+B)"
            className="ed-icon-btn !min-h-[30px] !px-2.5 text-[12px]"
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>Dividir</span>
          </button>

          <button
            type="button"
            onClick={onFreezeFrame}
            title="Congelar fotograma en el cursor (3s)"
            className="ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 text-[12px]"
          >
            <Snowflake className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Congelar</span>
          </button>

          <button
            type="button"
            onClick={onOpenDatamoshStudio}
            title="Abrir Datamosh Studio (paquetes reales I/P y vectores)"
            className="ed-icon-btn !min-h-[30px] !border-white/25 !px-2.5 text-[12px] !text-white"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Datamosh</span>
          </button>

          <button
            type="button"
            onClick={onAddMarkerAtPlayhead}
            title="Añadir marcador de golpe aquí (M)"
            className="ed-icon-btn !min-h-[30px] !px-2 text-[12px]"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Marcar</span>
          </button>

          <button
            type="button"
            disabled={!selectedClipId && selectedClipIds.size === 0}
            onClick={onDuplicateSelected}
            title="Duplicar (Ctrl+D)"
            className="ed-icon-btn ed-desktop-only !min-h-[30px] !px-2"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={!selectedClipId && selectedClipIds.size === 0}
            onClick={onDeleteSelected}
            title="Borrar (Supr)"
            className="ed-icon-btn ed-desktop-only danger !min-h-[30px] !px-2"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleMagnet}
            title="Imán a compases y bordes (N)"
            className={`ed-icon-btn !min-h-[30px] !px-2 text-[12px] ${magnet ? "active" : ""}`}
          >
            <Magnet className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Imán</span>
          </button>

          <button
            type="button"
            onClick={onToggleRippleMagnet}
            title="Imán de pista principal: cerrar huecos al borrar (P)"
            className={`ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 text-[11.5px] ${
              rippleMagnet ? "active" : ""
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Ripple</span>
          </button>

          <button
            type="button"
            onClick={onToggleHoverScrub}
            title="Vista previa al pasar el ratón sobre la línea de tiempo (S)"
            className={`ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 text-[11.5px] ${
              hoverScrub ? "active" : ""
            }`}
          >
            <ScanEye className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onAddVideoTrackLayer}
            title="Añadir nueva capa de vídeo (superposición)"
            className="ed-icon-btn !min-h-[30px] !px-2 text-[12px]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Capa</span>
          </button>

          {hasInOut && (
            <button
              type="button"
              onClick={onClearInOut}
              title="Limpiar rango Entrada/Salida (I/O)"
              className="ed-icon-btn !min-h-[30px] !border-white/30 !px-2 font-mono text-[10.5px]"
            >
              I/O ×
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Atajos de teclado (?)"
            className="ed-icon-btn ed-desktop-only !min-h-[28px] !px-2 text-[11px]"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
          <span className="hidden font-mono text-[10.5px] text-[var(--label-3)] sm:inline">
            Zoom
          </span>
          <input
            type="range"
            aria-label="Zoom de la línea de tiempo"
            min={20}
            max={160}
            value={pxPerSec}
            onChange={(e) => onChangePxPerSec(Number(e.target.value))}
            className="w-20 accent-white sm:w-28"
          />
        </div>
      </div>

      {/* Contenedor desplazable de pistas */}
      <div
        ref={timelineScrollRef}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/x-monchi-editor")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData("application/x-monchi-editor");
          if (!raw) return;
          e.preventDefault();
          const sc = timelineScrollRef.current;
          let dropSec = playheadRef.current ?? 0;
          if (sc) {
            const rect = sc.getBoundingClientRect();
            const x = e.clientX - rect.left + sc.scrollLeft - headPx;
            dropSec = Math.max(0, x / pxPerSec);
          }
          try {
            const payload = JSON.parse(raw) as
              | { kind: "effect"; effect: EffectKind }
              | { kind: "media"; assetId: string }
              | { kind: "text" };
            const nextLane = getNextFreeLane(project.clips);
            if (payload.kind === "effect") {
              onDropEffect(payload.effect, dropSec, nextLane);
            } else if (payload.kind === "text") {
              onDropText(dropSec, nextLane);
            } else if (payload.kind === "media") {
              const asset = mediaById.get(payload.assetId);
              if (asset) onDropMedia(asset, dropSec, nextLane);
            }
          } catch {
            /* ignore invalid drop payload */
          }
        }}
        onPointerDown={(e) => {
          onPinchDown(e);
          if (e.target === e.currentTarget) onSelectClip(null);
        }}
        onPointerMove={(e) => {
          onPinchMove(e);
          if (hoverScrub && !isMobileView && e.buttons === 0 && e.pointerType === "mouse") {
            const sc = timelineScrollRef.current;
            if (sc) {
              const rect = sc.getBoundingClientRect();
              const x = e.clientX - rect.left + sc.scrollLeft - headPx;
              if (x >= 0) {
                onHoverScrubMove(Math.max(0, Math.min(totalDuration, x / pxPerSec)));
              }
            }
          }
        }}
        onPointerUp={onPinchUp}
        onPointerCancel={onPinchUp}
        className="ed-tl-scroll"
      >
        <div
          className="ed-tl-canvas"
          style={{ width: `${Math.round(canvasWidthPx)}px` }}
          onClick={(e) => {
            if (
              (e.target as HTMLElement).classList.contains("ed-track-row") ||
              (e.target as HTMLElement).classList.contains("ed-tl-canvas")
            ) {
              onSelectClip(null);
            }
          }}
        >
          {/* Regla de compases según BPM + Rango I/O + Marcadores de golpe */}
          <div className="ed-ruler" onPointerDown={onRulerSeek}>
            <div
              className="ed-track-head"
              style={{ position: "sticky", left: 0, zIndex: 7, justifyContent: "center" }}
            >
              {project.bpm} BPM
            </div>
            {hasInOut && ioEnd > ioStart && (
              <div
                className="ed-io-range"
                style={{
                  left: `${headPx + ioStart * pxPerSec}px`,
                  width: `${Math.max(4, (ioEnd - ioStart) * pxPerSec)}px`,
                }}
              />
            )}
            {rulerBars.map((b) => (
              <div
                key={b.barNum}
                style={{ left: `${headPx + b.sec * pxPerSec}px` }}
                className="pointer-events-none absolute top-0 bottom-0 flex items-end border-l border-[var(--border)] pl-1 pb-0.5 font-mono text-[10px] text-[var(--label-3)]"
              >
                {b.barNum}
              </div>
            ))}
            {(project.markers ?? []).map((mk) => (
              <button
                key={mk.id}
                type="button"
                title={`${mk.label || "Marcador"} (${formatTimecode(mk.time)}) · Clic: ir · Clic derecho: quitar`}
                style={{ left: `${headPx + mk.time * pxPerSec}px` }}
                className="ed-marker-pin"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeekToTime(mk.time);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onRemoveMarker(mk.id);
                }}
              />
            ))}
          </div>

          {/* Canales dinámicos libres con Lock / Hide / Mute estilo CapCut */}
          {lanes.map(({ laneKey, clipsInLane, isCompact, hasAudio, channelNum }) => {
            const isLocked = lockedSet.has(laneKey);
            const isHidden = hiddenSet.has(laneKey);
            const isMuted = mutedSet.has(laneKey);
            return (
              <div
                key={`lane-${laneKey}`}
                className={`ed-track-row ${isCompact ? "compact" : ""} ${
                  isHidden ? "opacity-45" : ""
                }`}
              >
                <div
                  className="ed-track-head"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <span>C{channelNum}</span>
                  {!isMobileView && (
                    <div className="ed-lane-controls">
                      <button
                        type="button"
                        onClick={() => onToggleLaneLock(laneKey)}
                        title={isLocked ? "Desbloquear pista" : "Bloquear pista"}
                        className={`ed-lane-btn ${isLocked ? "on" : ""}`}
                      >
                        {isLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleLaneHidden(laneKey)}
                        title={isHidden ? "Mostrar pista" : "Ocultar pista"}
                        className={`ed-lane-btn ${isHidden ? "danger" : ""}`}
                      >
                        {isHidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                      {hasAudio && (
                        <button
                          type="button"
                          onClick={() => onToggleLaneMuted(laneKey)}
                          title={isMuted ? "Activar audio de pista" : "Silenciar pista"}
                          className={`ed-lane-btn ${isMuted ? "danger" : ""}`}
                        >
                          {isMuted ? (
                            <VolumeX className="h-3 w-3" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {clipsInLane.map((clip) => {
                  const isPrimarySelected = selectedClipId === clip.id;
                  const isMultiSelected = !isPrimarySelected && selectedClipIds.has(clip.id);
                  const bladeClass = tool === "blade" && !isLocked ? "blade-cursor" : "";
                  const stateClasses = [
                    isPrimarySelected ? "selected" : "",
                    isMultiSelected ? "multi-selected" : "",
                    clip.disabled ? "disabled" : "",
                    isLocked ? "locked-lane" : "",
                    bladeClass,
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const leftPx = headPx + clip.start * pxPerSec;

                  if (clip.track === "text") {
                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${Math.max(26, clip.duration * pxPerSec)}px`,
                        }}
                        className={`ed-clip track-text ${stateClasses}`}
                      >
                        {!isLocked && (
                          <div
                            className="ed-trim-handle left"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                          />
                        )}
                        {(clip.transformKeyframes ?? []).map((kf, idx) => (
                          <span
                            key={idx}
                            className="ed-kf-diamond"
                            style={{
                              left: `${Math.max(6, Math.min(94, (kf.time / Math.max(0.05, clip.duration)) * 100))}%`,
                            }}
                          />
                        ))}
                        <span className="truncate px-5 text-[11px] font-medium">
                          {clip.disabled ? "⊘ " : ""}
                          {clip.text || clip.label}
                        </span>
                        {!isLocked && (
                          <div
                            className="ed-trim-handle right"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-r")}
                          />
                        )}
                      </div>
                    );
                  }

                  if (clip.track === "effect") {
                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${Math.max(30, clip.duration * pxPerSec)}px`,
                        }}
                        className={`ed-clip track-effect ${stateClasses}`}
                      >
                        {!isLocked && (
                          <div
                            className="ed-trim-handle left"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                          />
                        )}
                        {(clip.effectKeyframes ?? []).map((kf, idx) => (
                          <span
                            key={idx}
                            className="ed-kf-diamond"
                            style={{
                              left: `${Math.max(6, Math.min(94, (kf.time / Math.max(0.05, clip.duration)) * 100))}%`,
                            }}
                          />
                        ))}
                        <div className="relative z-[2] flex min-w-0 items-center gap-1 px-4">
                          <Sparkles className="h-3 w-3 shrink-0" />
                          <span className="truncate text-[11px] font-bold">
                            {clip.disabled ? "⊘ " : ""}
                            {clip.label}
                          </span>
                        </div>
                        {!isLocked && (
                          <div
                            className="ed-trim-handle right"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-r")}
                          />
                        )}
                      </div>
                    );
                  }

                  if (clip.track === "audio") {
                    const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
                    const peaks = asset?.waveform ?? [];
                    return (
                      <div
                        key={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${Math.max(26, clip.duration * pxPerSec)}px`,
                        }}
                        className={`ed-clip track-audio ${stateClasses}`}
                      >
                        {peaks.length > 0 && (
                          <div className="pointer-events-none absolute inset-0 flex items-center gap-[1px] px-3 opacity-45">
                            {peaks.map((p, idx) => (
                              <span
                                key={idx}
                                className="flex-1 rounded-full bg-[var(--ok)]"
                                style={{ height: `${Math.max(12, Math.round(p * 82))}%` }}
                              />
                            ))}
                          </div>
                        )}
                        {!isLocked && (
                          <div
                            className="ed-trim-handle left"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                          />
                        )}
                        <div className="relative z-[2] flex min-w-0 items-center gap-1.5 px-5">
                          <span className="truncate text-[11.5px] font-semibold">
                            {clip.disabled ? "⊘ " : ""}
                            {clip.label}
                          </span>
                          {clip.reversed && (
                            <span className="shrink-0 rounded bg-white/90 px-1 font-mono text-[9px] font-bold text-black">
                              REV
                            </span>
                          )}
                          {clip.groupId && (
                            <span className="shrink-0 rounded bg-white/15 px-1 font-mono text-[8.5px] text-white">
                              G
                            </span>
                          )}
                        </div>
                        {!isLocked && (
                          <div
                            className="ed-trim-handle right"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-r")}
                          />
                        )}
                      </div>
                    );
                  }

                  const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
                  const strip =
                    asset?.filmstrip && asset.filmstrip.length > 0
                      ? asset.filmstrip
                      : asset?.thumbDataUrl
                        ? [asset.thumbDataUrl]
                        : [];
                  return (
                    <div
                      key={clip.id}
                      onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                      onContextMenu={(e) => onContextMenuClip(e, clip)}
                      style={{
                        left: `${leftPx}px`,
                        width: `${Math.max(30, clip.duration * pxPerSec)}px`,
                      }}
                      className={`ed-clip ${stateClasses}`}
                    >
                      {strip.length > 0 && (
                        <div className="ed-filmstrip">
                          {strip.map((src, sIdx) => (
                            <img key={sIdx} src={src} alt="" draggable={false} />
                          ))}
                        </div>
                      )}
                      {!isLocked && (
                        <div
                          className="ed-trim-handle left"
                          onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                        />
                      )}
                      {(clip.transformKeyframes ?? []).map((kf, idx) => (
                        <span
                          key={idx}
                          className="ed-kf-diamond"
                          style={{
                            left: `${Math.max(6, Math.min(94, (kf.time / Math.max(0.05, clip.duration)) * 100))}%`,
                          }}
                        />
                      ))}
                      <div className="relative z-[2] ml-3 flex min-w-0 items-center gap-1.5 rounded bg-black/60 px-2 py-0.5">
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleClipMuted(clip.id);
                          }}
                          title={clip.muted ? "Activar audio del vídeo" : "Silenciar vídeo"}
                          className={`shrink-0 rounded p-0.5 transition-colors ${
                            clip.muted
                              ? "bg-[#ff453a]/80 text-white"
                              : "text-white/80 hover:text-white"
                          }`}
                        >
                          {clip.muted ? (
                            <VolumeX className="h-3 w-3" />
                          ) : (
                            <Volume2 className="h-3 w-3" />
                          )}
                        </button>
                        <span className="truncate text-[11px] font-semibold text-white">
                          {clip.disabled ? "⊘ " : ""}
                          {clip.label}
                        </span>
                        {clip.isFreezeFrame && (
                          <span className="shrink-0 rounded bg-white/85 px-1 font-mono text-[8.5px] font-bold text-black">
                            ❄
                          </span>
                        )}
                        {clip.reversed && (
                          <span className="shrink-0 rounded bg-white px-1 font-mono text-[8.5px] font-bold text-black">
                            REV
                          </span>
                        )}
                        {clip.speedCurve && clip.speedCurve !== "none" ? (
                          <span className="shrink-0 rounded bg-white/20 px-1 font-mono text-[8.5px] text-white">
                            ⚡
                          </span>
                        ) : clip.speed !== 1 ? (
                          <span className="shrink-0 rounded bg-black/80 px-1 font-mono text-[8.5px] text-white">
                            {clip.speed}×
                          </span>
                        ) : null}
                        {clip.groupId && (
                          <span className="shrink-0 rounded bg-white/15 px-1 font-mono text-[8.5px] text-white">
                            G
                          </span>
                        )}
                      </div>
                      {!isLocked && (
                        <div
                          className="ed-trim-handle right"
                          onPointerDown={(e) => onStartClipDrag(e, clip, "trim-r")}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}

          {/* Zona de arrastre para crear un nuevo canal libre */}
          <div className="ed-track-row compact border-dashed opacity-70">
            <div className="ed-track-head" style={{ justifyContent: "center", color: "#ffffff" }}>
              +
            </div>
            <div
              className="pointer-events-none flex h-full items-center text-[11px] text-[var(--label-3)]"
              style={{ paddingLeft: `${headPx + 14}px` }}
            >
              Arrastra aquí vídeos, fotos, efectos, texto o audio para crear un nuevo canal
            </div>
          </div>

          {/* Guía de imán */}
          {snapGuideSec !== null && (
            <div
              className="ed-snap-line"
              style={{ left: `${headPx + snapGuideSec * pxPerSec}px` }}
            />
          )}

          {/* Líneas sutiles de compás BPM cruzando las pistas */}
          {rulerBars.map((b) => (
            <div
              key={`grid-${b.barNum}`}
              className="ed-bpm-line"
              style={{ left: `${headPx + b.sec * pxPerSec}px` }}
            />
          ))}

          {/* Cursor arrastrable 60fps (escritorio y móvil) */}
          <div
            ref={playheadElRef}
            className="ed-playhead"
            style={{ left: `${headPx + playhead * pxPerSec}px` }}
          >
            <div className="ed-playhead-head" />
            {isScrubbingPlayhead && (
              <div className="ed-playhead-tip">{formatTimecode(playhead)}</div>
            )}
            <div
              className="ed-playhead-hit"
              role="slider"
              aria-label="Posición del reproductor"
              aria-valuemin={0}
              aria-valuemax={Math.round(totalDuration * 10) / 10}
              aria-valuenow={Math.round(playhead * 10) / 10}
              onPointerDown={(e) => onStartPlayheadDrag(e, false)}
            />
            <div
              className="ed-playhead-stem-hit"
              onPointerDown={(e) => onStartPlayheadDrag(e, false)}
            />
          </div>
        </div>
      </div>
    </section>
  );
});
