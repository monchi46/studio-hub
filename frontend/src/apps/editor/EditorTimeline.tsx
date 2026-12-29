import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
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
  Link,
  Link2,
  Lock,
  Magnet,
  MousePointer2,
  Plus,
  ScanEye,
  Scissors,
  SlidersHorizontal,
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
  getClipSourceRange,
  getNextFreeLane,
  isNativeReversedClip,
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
  timelineHeight: number;
  canvasWidthPx: number;
  rulerBars: Array<{ sec: number; barNum: number }>;
  playhead: number;
  totalDuration: number;
  selectedClipId: string | null;
  selectedClipIds: Set<string>;
  tool: "select" | "blade";
  magnet: boolean;
  rippleMagnet: boolean;
  linkage: boolean;
  hoverScrub: boolean;
  snapGuideSec: number | null;
  dropTargetLane: number | "new-top" | "new-bottom" | null;
  dragHud: { text: string; x: number; y: number } | null;
  isScrubbingPlayhead: boolean;
  timelineScrollRef: MutableRefObject<HTMLDivElement | null>;
  playheadElRef: MutableRefObject<HTMLDivElement | null>;
  playheadRef: MutableRefObject<number>;
  onChangeTimelineHeight: (h: number) => void;
  onOpenMediaQuick: () => void;
  onChangeTool: (tool: "select" | "blade") => void;
  onToggleBladeTool: () => void;
  onSplitAtPlayhead: () => void;
  onOpenDatamoshStudio: () => void;
  onAddAdjustmentLayer: () => void;
  onFreezeFrame: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onToggleMagnet: () => void;
  onToggleRippleMagnet: () => void;
  onToggleLinkage: () => void;
  onToggleHoverScrub: () => void;
  onAddMarkerAtPlayhead: () => void;
  onRemoveMarker: (markerId: string) => void;
  onSeekToTime: (sec: number) => void;
  onClearInOut: () => void;
  onOpenShortcuts: () => void;
  onAddVideoTrackLayer: () => void;
  onChangePxPerSec: (v: number) => void;
  onSelectClip: (id: string | null, opts?: { shift?: boolean }) => void;
  onSetSelection: (ids: Set<string>, primaryId: string | null) => void;
  onDropEffect: (effect: EffectKind, dropSec: number, lane: number) => void;
  onDropText: (dropSec: number, lane: number) => void;
  onDropMedia: (asset: MediaAsset, dropSec: number, lane: number) => void;
  onPinchDown: (e: ReactPointerEvent) => void;
  onPinchMove: (e: ReactPointerEvent) => void;
  onPinchUp: (e: ReactPointerEvent) => void;
  onRulerSeek: (e: ReactPointerEvent) => void;
  onStartClipDrag: (
    e: ReactPointerEvent,
    clip: TimelineClip,
    mode: "move" | "trim-l" | "trim-r" | "fade-l" | "fade-r"
  ) => void;
  onStartPlayheadDrag: (e: ReactPointerEvent, jumpToClick: boolean) => void;
  onToggleClipMuted: (clipId: string) => void;
  onToggleLaneLock: (lane: number) => void;
  onToggleLaneHidden: (lane: number) => void;
  onToggleLaneMuted: (lane: number) => void;
  onContextMenuClip: (e: ReactMouseEvent, clip: TimelineClip) => void;
  onHoverScrubMove: (sec: number) => void;
}

function formatRulerTime(sec: number, showDecimals: boolean): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (showDecimals) {
    return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(Math.floor(s)).padStart(2, "0")}`;
}

export const EditorTimeline = memo(function EditorTimeline({
  project,
  isMobileView,
  headPx,
  pxPerSec,
  timelineHeight,
  canvasWidthPx,
  rulerBars,
  playhead,
  totalDuration,
  selectedClipId,
  selectedClipIds,
  tool,
  magnet,
  rippleMagnet,
  linkage,
  hoverScrub,
  snapGuideSec,
  dropTargetLane,
  dragHud,
  isScrubbingPlayhead,
  timelineScrollRef,
  playheadElRef,
  playheadRef,
  onChangeTimelineHeight,
  onOpenMediaQuick,
  onChangeTool,
  onToggleBladeTool,
  onSplitAtPlayhead,
  onOpenDatamoshStudio,
  onAddAdjustmentLayer,
  onFreezeFrame,
  onDuplicateSelected,
  onDeleteSelected,
  onToggleMagnet,
  onToggleRippleMagnet,
  onToggleLinkage,
  onToggleHoverScrub,
  onAddMarkerAtPlayhead,
  onRemoveMarker,
  onSeekToTime,
  onClearInOut,
  onOpenShortcuts,
  onAddVideoTrackLayer,
  onChangePxPerSec,
  onSelectClip,
  onSetSelection,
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
  const pxPerSecRef = useRef(pxPerSec);
  pxPerSecRef.current = pxPerSec;
  const headPxRef = useRef(headPx);
  headPxRef.current = headPx;

  // Ancla de zoom al cursor: se aplica en useLayoutEffect justo tras recalcular canvasWidthPx
  const pendingZoomAnchorRef = useRef<{ anchorSec: number; viewOffsetX: number } | null>(null);
  const justMarqueeDraggedRef = useRef(false);

  const [marquee, setMarquee] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [bladeHoverX, setBladeHoverX] = useState<number | null>(null);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const sc = timelineScrollRef.current;
    if (!sc) return;
    const nextScroll = headPx + anchor.anchorSec * pxPerSec - anchor.viewOffsetX;
    sc.scrollLeft = Math.max(0, nextScroll);
  }, [pxPerSec, headPx, timelineScrollRef]);

  const timelineRootRef = useRef<HTMLElement | null>(null);
  const ctrlHeldRef = useRef(false);

  // Ctrl + Rueda = Zoom exacto en el cursor (estilo CapCut); Shift + Rueda = desplazamiento horizontal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") ctrlHeldRef.current = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") ctrlHeldRef.current = false;
    };
    const onBlur = () => {
      ctrlHeldRef.current = false;
    };

    const onWheel = (e: WheelEvent) => {
      const sc = timelineScrollRef.current;
      const root = timelineRootRef.current;
      if (!sc) return;

      const target = e.target as Node | null;
      const inTimeline = Boolean(
        target && (sc.contains(target) || (root && root.contains(target)))
      );
      if (!inTimeline) return;

      const isCtrlZoom = e.ctrlKey || e.metaKey || ctrlHeldRef.current;
      if (isCtrlZoom) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX;
        if (delta === 0) return;
        const rect = sc.getBoundingClientRect();
        const curPps = pxPerSecRef.current;
        const hp = headPxRef.current;
        const viewOffsetX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const anchorSec = Math.max(0, (viewOffsetX + sc.scrollLeft - hp) / curPps);
        const factor = delta > 0 ? 0.85 : 1.18;
        const nextPps = Math.max(6, Math.min(400, Math.round(curPps * factor * 10) / 10));
        if (Math.abs(nextPps - curPps) < 0.05) return;
        pendingZoomAnchorRef.current = { anchorSec, viewOffsetX };
        onChangePxPerSec(nextPps);
      } else if (e.shiftKey && Math.abs(e.deltaY) > 0 && target && sc.contains(target)) {
        e.preventDefault();
        sc.scrollLeft += e.deltaY;
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("wheel", onWheel, true);
    };
  }, [timelineScrollRef, onChangePxPerSec]);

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

  // Regla adaptativa por tiempo según el nivel de zoom (estilo CapCut)
  const rulerTicks = useMemo(() => {
    const timelineEndSec = Math.max(totalDuration + 6, 15);
    const step =
      pxPerSec >= 220
        ? 0.2
        : pxPerSec >= 110
          ? 0.5
          : pxPerSec >= 55
            ? 1
            : pxPerSec >= 26
              ? 2
              : pxPerSec >= 12
                ? 5
                : 10;
    const showDecimals = step < 1;
    const out: Array<{ sec: number; label: string }> = [];
    const maxSteps = Math.min(400, Math.ceil(timelineEndSec / step));
    for (let i = 0; i <= maxSteps; i++) {
      const sec = Math.round(i * step * 100) / 100;
      out.push({ sec, label: formatRulerTime(sec, showDecimals) });
    }
    return out;
  }, [pxPerSec, totalDuration]);

  const hasInOut = project.inPoint != null || project.outPoint != null;
  const ioStart = Math.max(0, project.inPoint ?? 0);
  const ioEnd = Math.max(ioStart, project.outPoint ?? totalDuration);

  // Redimensionar altura de la timeline arrastrando el borde superior
  const startTimelineResize = (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const origH = timelineHeight;
    const onMove = (ev: PointerEvent) => {
      const dy = startY - ev.clientY;
      const maxH = Math.min(560, Math.round(window.innerHeight * 0.62));
      onChangeTimelineHeight(Math.max(180, Math.min(maxH, origH + dy)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Selección múltiple en caja (estilo escritorio de Windows) arrastrando en espacio vacío
  const startMarqueeSelection = (e: ReactPointerEvent) => {
    if (isMobileView || e.button !== 0 || tool !== "select") return;
    const target = e.target as HTMLElement;
    if (
      target.closest(".ed-clip") ||
      target.closest(".ed-ruler") ||
      target.closest(".ed-track-head") ||
      target.closest(".ed-playhead")
    ) {
      return;
    }
    const sc = timelineScrollRef.current;
    if (!sc) return;

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const baseSelection = additive ? new Set(selectedClipIds) : new Set<string>();
    const scRect = sc.getBoundingClientRect();
    const startContentX = e.clientX - scRect.left + sc.scrollLeft;
    const startContentY = e.clientY - scRect.top + sc.scrollTop;
    let dragging = false;

    const updateSelectionFromBox = (x0: number, y0: number, x1: number, y1: number) => {
      const curRect = sc.getBoundingClientRect();
      const boxLeft = Math.min(x0, x1);
      const boxRight = Math.max(x0, x1);
      const boxTop = Math.min(y0, y1);
      const boxBottom = Math.max(y0, y1);
      setMarquee({
        left: boxLeft,
        top: boxTop,
        width: boxRight - boxLeft,
        height: boxBottom - boxTop,
      });

      const nextSet = new Set(baseSelection);
      let firstHit: string | null = null;
      const clipEls = sc.querySelectorAll<HTMLElement>("[data-clip-id]");
      clipEls.forEach((el) => {
        if (el.classList.contains("locked-lane")) return;
        const cid = el.dataset.clipId;
        if (!cid) return;
        const r = el.getBoundingClientRect();
        const cLeft = r.left - curRect.left + sc.scrollLeft;
        const cRight = r.right - curRect.left + sc.scrollLeft;
        const cTop = r.top - curRect.top + sc.scrollTop;
        const cBottom = r.bottom - curRect.top + sc.scrollTop;
        const intersects =
          cLeft <= boxRight && cRight >= boxLeft && cTop <= boxBottom && cBottom >= boxTop;
        if (intersects) {
          nextSet.add(cid);
          if (!firstHit) firstHit = cid;
        }
      });

      const primary = firstHit ?? (nextSet.size > 0 ? Array.from(nextSet)[0] : null);
      onSetSelection(nextSet, primary);
    };

    const onMove = (ev: PointerEvent) => {
      const curRect = sc.getBoundingClientRect();
      // Auto-scroll suave si el ratón llega a los bordes laterales
      if (ev.clientX > curRect.right - 28) sc.scrollLeft += 14;
      else if (ev.clientX < curRect.left + headPx + 18) sc.scrollLeft = Math.max(0, sc.scrollLeft - 14);

      const curX = ev.clientX - curRect.left + sc.scrollLeft;
      const curY = ev.clientY - curRect.top + sc.scrollTop;
      if (!dragging && Math.hypot(curX - startContentX, curY - startContentY) > 4) {
        dragging = true;
        justMarqueeDraggedRef.current = true;
      }
      if (dragging) {
        updateSelectionFromBox(startContentX, startContentY, curX, curY);
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setMarquee(null);
      if (dragging) {
        window.setTimeout(() => {
          justMarqueeDraggedRef.current = false;
        }, 40);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Zoom desde el slider anclado al playhead
  const handleSliderZoom = (nextPps: number) => {
    const sc = timelineScrollRef.current;
    if (sc) {
      const anchorSec = playheadRef.current ?? playhead;
      const curX = headPx + anchorSec * pxPerSec - sc.scrollLeft;
      const viewOffsetX = Math.max(headPx + 20, Math.min(sc.clientWidth - 20, curX));
      pendingZoomAnchorRef.current = { anchorSec, viewOffsetX };
    }
    onChangePxPerSec(nextPps);
  };

  return (
    <section
      ref={timelineRootRef}
      className="ed-timeline-wrap"
      style={!isMobileView ? ({ "--ed-tl-height": `${timelineHeight}px` } as React.CSSProperties) : undefined}
      aria-label="Línea de tiempo"
    >
      {/* Divisor arrastrable para cambiar la altura de la timeline */}
      {!isMobileView && (
        <div
          className="ed-tl-resizer"
          onPointerDown={startTimelineResize}
          title="Arrastra para ajustar la altura de la línea de tiempo"
        />
      )}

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
            title="Seleccionar (A · Arrastra en vacío para selección en caja)"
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
            onClick={onAddAdjustmentLayer}
            title="Añadir capa de ajuste de color (aplica a todos los clips debajo)"
            className="ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 text-[12px]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Ajuste</span>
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
            title="Duplicar selección (Ctrl+D)"
            className="ed-icon-btn ed-desktop-only !min-h-[30px] !px-2"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={!selectedClipId && selectedClipIds.size === 0}
            onClick={onDeleteSelected}
            title="Borrar selección (Supr)"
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
            onClick={onToggleLinkage}
            title="Enlace de pistas: mueve textos/efectos pegados al vídeo principal (~)"
            className={`ed-icon-btn ed-desktop-only !min-h-[30px] !px-2 text-[11.5px] ${
              linkage ? "active" : ""
            }`}
          >
            <Link className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Enlace</span>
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
            min={6}
            max={400}
            value={Math.round(pxPerSec)}
            onChange={(e) => handleSliderZoom(Number(e.target.value))}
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
          startMarqueeSelection(e);
        }}
        onPointerMove={(e) => {
          onPinchMove(e);
          const sc = timelineScrollRef.current;
          if (!sc || isMobileView) return;
          const rect = sc.getBoundingClientRect();
          const contentX = e.clientX - rect.left + sc.scrollLeft;
          if (tool === "blade" && e.pointerType === "mouse" && contentX >= headPx) {
            setBladeHoverX(contentX);
          } else if (bladeHoverX !== null) {
            setBladeHoverX(null);
          }
          if (hoverScrub && e.buttons === 0 && e.pointerType === "mouse") {
            const x = contentX - headPx;
            if (x >= 0) {
              onHoverScrubMove(Math.max(0, Math.min(totalDuration, x / pxPerSec)));
            }
          }
        }}
        onPointerLeave={() => {
          if (bladeHoverX !== null) setBladeHoverX(null);
        }}
        onPointerUp={onPinchUp}
        onPointerCancel={onPinchUp}
        className="ed-tl-scroll"
      >
        <div
          className="ed-tl-canvas"
          style={{ width: `${Math.round(canvasWidthPx)}px` }}
          onClick={(e) => {
            if (justMarqueeDraggedRef.current) return;
            if (
              (e.target as HTMLElement).classList.contains("ed-track-row") ||
              (e.target as HTMLElement).classList.contains("ed-tl-canvas")
            ) {
              onSelectClip(null);
            }
          }}
        >
          {/* Regla adaptativa de tiempo real + compases BPM + Rango I/O + Marcadores */}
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
            {rulerTicks.map((tk) => (
              <div
                key={`tk-${tk.sec}`}
                style={{ left: `${headPx + tk.sec * pxPerSec}px` }}
                className="pointer-events-none absolute top-0 bottom-0 flex items-end border-l border-[var(--border)] pl-1 pb-0.5 font-mono text-[9.5px] text-[var(--label-3)]"
              >
                {tk.label}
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
            const isDropTarget = dropTargetLane === laneKey;
            return (
              <div
                key={`lane-${laneKey}`}
                data-lane-key={laneKey}
                className={`ed-track-row ${isCompact ? "compact" : ""} ${
                  isHidden ? "opacity-45" : ""
                } ${isDropTarget ? "drop-target" : ""}`}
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
                  const clipW = Math.max(28, clip.duration * pxPerSec);
                  const fadeInPx = Math.min(clipW * 0.45, (clip.fadeIn || 0) * pxPerSec);
                  const fadeOutPx = Math.min(clipW * 0.45, (clip.fadeOut || 0) * pxPerSec);

                  if (clip.track === "text") {
                    return (
                      <div
                        key={clip.id}
                        data-clip-id={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${clipW}px`,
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
                        {clip.compoundId && (
                          <span className="mr-2 shrink-0 rounded bg-white/20 px-1 font-mono text-[8.5px] font-bold text-white">
                            COMP
                          </span>
                        )}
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
                        data-clip-id={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${clipW}px`,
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
                          {clip.effect === "adjustment" ? (
                            <SlidersHorizontal className="h-3 w-3 shrink-0" />
                          ) : (
                            <Sparkles className="h-3 w-3 shrink-0" />
                          )}
                          <span className="truncate text-[11px] font-bold">
                            {clip.disabled ? "⊘ " : ""}
                            {clip.label}
                          </span>
                          {clip.compoundId && (
                            <span className="shrink-0 rounded bg-white/20 px-1 font-mono text-[8.5px] text-white">
                              COMP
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

                  if (clip.track === "audio") {
                    const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
                    const rawPeaks = asset?.waveform ?? [];
                    const srcDur = Math.max(0.1, clip.sourceDuration || asset?.duration || clip.duration);
                    const range = getClipSourceRange(clip);
                    const pStart = Math.max(0, Math.floor((range.start / srcDur) * rawPeaks.length));
                    const pEnd = Math.min(
                      rawPeaks.length,
                      Math.max(pStart + 2, Math.ceil((range.end / srcDur) * rawPeaks.length))
                    );
                    const slicedPeaks = rawPeaks.length > 0 ? rawPeaks.slice(pStart, pEnd) : [];
                    const peaks = clip.reversed ? [...slicedPeaks].reverse() : slicedPeaks;

                    return (
                      <div
                        key={clip.id}
                        data-clip-id={clip.id}
                        onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                        onContextMenu={(e) => onContextMenuClip(e, clip)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${clipW}px`,
                        }}
                        className={`ed-clip track-audio ${stateClasses}`}
                      >
                        {peaks.length > 0 && (
                          <div className="pointer-events-none absolute inset-0 flex items-center gap-[1px] px-3 opacity-50">
                            {peaks.map((p, idx) => (
                              <span
                                key={idx}
                                className="flex-1 rounded-full bg-[var(--ok)]"
                                style={{ height: `${Math.max(12, Math.round(p * 82))}%` }}
                              />
                            ))}
                          </div>
                        )}
                        {fadeInPx > 2 && (
                          <svg
                            className="pointer-events-none absolute top-0 bottom-0 left-0 z-[2]"
                            width={fadeInPx}
                            height="100%"
                            preserveAspectRatio="none"
                            viewBox="0 0 100 100"
                          >
                            <polygon points="0,0 100,0 0,100" fill="rgba(0,0,0,0.45)" />
                          </svg>
                        )}
                        {fadeOutPx > 2 && (
                          <svg
                            className="pointer-events-none absolute top-0 right-0 bottom-0 z-[2]"
                            width={fadeOutPx}
                            height="100%"
                            preserveAspectRatio="none"
                            viewBox="0 0 100 100"
                          >
                            <polygon points="0,0 100,0 100,100" fill="rgba(0,0,0,0.45)" />
                          </svg>
                        )}
                        {!isLocked && (
                          <>
                            <div
                              className="ed-trim-handle left"
                              onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                            />
                            <div
                              className={`ed-fade-handle left ${clip.fadeIn > 0.02 ? "has-fade" : ""}`}
                              style={fadeInPx > 6 ? { left: `${Math.max(3, fadeInPx - 5)}px` } : undefined}
                              title={`Fundido entrada: ${(clip.fadeIn || 0).toFixed(2)}s (arrastra)`}
                              onPointerDown={(e) => onStartClipDrag(e, clip, "fade-l")}
                            />
                            <div
                              className={`ed-fade-handle right ${clip.fadeOut > 0.02 ? "has-fade" : ""}`}
                              style={fadeOutPx > 6 ? { right: `${Math.max(3, fadeOutPx - 5)}px` } : undefined}
                              title={`Fundido salida: ${(clip.fadeOut || 0).toFixed(2)}s (arrastra)`}
                              onPointerDown={(e) => onStartClipDrag(e, clip, "fade-r")}
                            />
                          </>
                        )}
                        <div className="relative z-[3] flex min-w-0 items-center gap-1.5 px-5">
                          <span className="truncate text-[11.5px] font-semibold">
                            {clip.disabled ? "⊘ " : ""}
                            {clip.label}
                          </span>
                          {clip.reversed && (
                            <span className="shrink-0 rounded bg-white/90 px-1 font-mono text-[9px] font-bold text-black">
                              REV
                            </span>
                          )}
                          {clip.compoundId && (
                            <span className="shrink-0 rounded bg-white/20 px-1 font-mono text-[8.5px] text-white">
                              COMP
                            </span>
                          )}
                          {clip.groupId && !clip.compoundId && (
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

                  // Clip de vídeo / imagen: filmstrip recortado al rango real + onda de audio integrada
                  const asset = clip.mediaId ? mediaById.get(clip.mediaId) : undefined;
                  const fullStrip =
                    asset?.filmstrip && asset.filmstrip.length > 0
                      ? asset.filmstrip
                      : asset?.thumbDataUrl
                        ? [asset.thumbDataUrl]
                        : [];
                  const srcDur = Math.max(0.1, clip.sourceDuration || asset?.duration || clip.duration);
                  const range = getClipSourceRange(clip);
                  let strip = fullStrip;
                  if (fullStrip.length > 1) {
                    const sIdx = Math.max(
                      0,
                      Math.min(fullStrip.length - 1, Math.floor((range.start / srcDur) * fullStrip.length))
                    );
                    const eIdx = Math.max(
                      sIdx + 1,
                      Math.min(fullStrip.length, Math.ceil((range.end / srcDur) * fullStrip.length))
                    );
                    strip = fullStrip.slice(sIdx, eIdx);
                    if (clip.reversed && !isNativeReversedClip(clip)) {
                      strip = [...strip].reverse();
                    }
                  }

                  const rawWave = asset?.waveform ?? [];
                  let vidWave: number[] = [];
                  if (rawWave.length > 0 && !clip.muted && asset?.kind === "video") {
                    const ws = Math.max(0, Math.floor((range.start / srcDur) * rawWave.length));
                    const we = Math.min(
                      rawWave.length,
                      Math.max(ws + 2, Math.ceil((range.end / srcDur) * rawWave.length))
                    );
                    const slice = rawWave.slice(ws, we);
                    vidWave = clip.reversed && !isNativeReversedClip(clip) ? [...slice].reverse() : slice;
                  }

                  return (
                    <div
                      key={clip.id}
                      data-clip-id={clip.id}
                      onPointerDown={(e) => !isLocked && onStartClipDrag(e, clip, "move")}
                      onContextMenu={(e) => onContextMenuClip(e, clip)}
                      style={{
                        left: `${leftPx}px`,
                        width: `${clipW}px`,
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
                      {vidWave.length > 0 && (
                        <div className="ed-video-wave">
                          {vidWave.map((amp, wIdx) => (
                            <span key={wIdx} style={{ height: `${Math.max(15, Math.round(amp * 100))}%` }} />
                          ))}
                        </div>
                      )}
                      {fadeInPx > 2 && (
                        <svg
                          className="pointer-events-none absolute top-0 bottom-0 left-0 z-[2]"
                          width={fadeInPx}
                          height="100%"
                          preserveAspectRatio="none"
                          viewBox="0 0 100 100"
                        >
                          <polygon points="0,0 100,0 0,100" fill="rgba(0,0,0,0.52)" />
                        </svg>
                      )}
                      {fadeOutPx > 2 && (
                        <svg
                          className="pointer-events-none absolute top-0 right-0 bottom-0 z-[2]"
                          width={fadeOutPx}
                          height="100%"
                          preserveAspectRatio="none"
                          viewBox="0 0 100 100"
                        >
                          <polygon points="0,0 100,0 100,100" fill="rgba(0,0,0,0.52)" />
                        </svg>
                      )}
                      {!isLocked && (
                        <>
                          <div
                            className="ed-trim-handle left"
                            onPointerDown={(e) => onStartClipDrag(e, clip, "trim-l")}
                          />
                          <div
                            className={`ed-fade-handle left ${clip.fadeIn > 0.02 ? "has-fade" : ""}`}
                            style={fadeInPx > 6 ? { left: `${Math.max(3, fadeInPx - 5)}px` } : undefined}
                            title={`Fundido entrada: ${(clip.fadeIn || 0).toFixed(2)}s (arrastra)`}
                            onPointerDown={(e) => onStartClipDrag(e, clip, "fade-l")}
                          />
                          <div
                            className={`ed-fade-handle right ${clip.fadeOut > 0.02 ? "has-fade" : ""}`}
                            style={fadeOutPx > 6 ? { right: `${Math.max(3, fadeOutPx - 5)}px` } : undefined}
                            title={`Fundido salida: ${(clip.fadeOut || 0).toFixed(2)}s (arrastra)`}
                            onPointerDown={(e) => onStartClipDrag(e, clip, "fade-r")}
                          />
                        </>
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
                      <div className="relative z-[3] ml-3 flex min-w-0 items-center gap-1.5 rounded bg-black/60 px-2 py-0.5">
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
                        ) : Math.abs((clip.speed || 1) - 1) > 0.01 ? (
                          <span className="shrink-0 rounded bg-black/80 px-1 font-mono text-[8.5px] text-white">
                            {Number(clip.speed.toFixed(2))}×
                          </span>
                        ) : null}
                        {clip.compoundId && (
                          <span className="shrink-0 rounded bg-white/25 px-1 font-mono text-[8.5px] font-bold text-white">
                            COMP
                          </span>
                        )}
                        {clip.groupId && !clip.compoundId && (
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
          <div
            data-lane-key="new-bottom"
            className={`ed-track-row compact border-dashed opacity-70 ${
              dropTargetLane === "new-bottom" ? "drop-target" : ""
            }`}
          >
            <div className="ed-track-head" style={{ justifyContent: "center", color: "#ffffff" }}>
              +
            </div>
            <div
              className="pointer-events-none flex h-full items-center text-[11px] text-[var(--label-3)]"
              style={{ paddingLeft: `${headPx + 14}px` }}
            >
              Arrastra aquí clips, medios, efectos o texto para crear un nuevo canal
            </div>
          </div>

          {/* Rectángulo de selección múltiple (estilo escritorio de Windows) */}
          {marquee && marquee.width > 2 && marquee.height > 2 && (
            <div
              className="ed-marquee-box"
              style={{
                left: `${marquee.left}px`,
                top: `${marquee.top}px`,
                width: `${marquee.width}px`,
                height: `${marquee.height}px`,
              }}
            />
          )}

          {/* Guía de cuchilla siguiendo el ratón */}
          {tool === "blade" && bladeHoverX !== null && (
            <div className="ed-blade-guide" style={{ left: `${bladeHoverX}px` }} />
          )}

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

      {/* Tooltip flotante al arrastrar / recortar / fundir clips */}
      {dragHud && (
        <div
          className="ed-drag-hud"
          style={{
            left: `${Math.min(window.innerWidth - 220, Math.max(12, dragHud.x + 14))}px`,
            top: `${Math.max(12, dragHud.y - 38)}px`,
          }}
        >
          {dragHud.text}
        </div>
      )}
    </section>
  );
});
