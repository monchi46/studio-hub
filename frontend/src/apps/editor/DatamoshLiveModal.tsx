import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Circle,
  Eraser,
  Film,
  MoveHorizontal,
  RefreshCw,
  Scissors,
  Square,
  Waves,
  X,
} from "lucide-react";
import { LiveDatamoshPipeline } from "./datamoshEngine";

interface DatamoshLiveModalProps {
  open: boolean;
  onClose: () => void;
  onRecordedClip: (file: File) => void;
}

type SourceMode = "camera" | "file";

export function DatamoshLiveModal({ open, onClose, onRecordedClip }: DatamoshLiveModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pipelineRef = useRef<LiveDatamoshPipeline | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const [sourceMode, setSourceMode] = useState<SourceMode>("camera");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [status, setStatus] = useState<string>("Pulsa Iniciar cámara o elige un vídeo para hacer datamosh en vivo.");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [engineKind, setEngineKind] = useState<"webcodecs" | "fallback" | null>(null);

  const [breaking, setBreaking] = useState(false);
  const [stretching, setStretching] = useState(false);
  const [gliding, setGliding] = useState(false);

  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const stopAll = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    recorderRef.current = null;
    setRecording(false);
    setRecSeconds(0);

    if (pipelineRef.current) {
      pipelineRef.current.destroy();
      pipelineRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (sourceVideoRef.current) {
      sourceVideoRef.current.pause();
      sourceVideoRef.current.srcObject = null;
      sourceVideoRef.current.removeAttribute("src");
    }
    setRunning(false);
    setBreaking(false);
    setStretching(false);
    setGliding(false);
  };

  useEffect(() => {
    if (!open) {
      stopAll();
    }
    return () => stopAll();
  }, [open]);

  // Sync control toggles to live pipeline
  useEffect(() => {
    if (!pipelineRef.current) return;
    pipelineRef.current.controls.breaking = breaking;
    pipelineRef.current.controls.stretching = stretching;
    pipelineRef.current.controls.gliding = gliding;
  }, [breaking, stretching, gliding]);

  // Keyboard shortcuts [1] Cortar, [2] Estirar, [3] Deslizar, [4] Limpiar
  useEffect(() => {
    if (!open || !running) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "1") setBreaking((v) => !v);
      else if (e.key === "2") setStretching((v) => !v);
      else if (e.key === "3") setGliding((v) => !v);
      else if (e.key === "4") {
        setBreaking(false);
        setStretching(false);
        setGliding(false);
        pipelineRef.current?.forceKeyframe();
      } else if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, running, onClose]);

  const startPipelineLoop = async (vid: HTMLVideoElement) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const vw = vid.videoWidth || 720;
    const vh = vid.videoHeight || 1280;
    // Limitamos a 720p máx para ir a 30fps fluidos incluso en móvil
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.max(128, Math.round(vw * scale));
    const h = Math.max(128, Math.round(vh * scale));

    const pipe = new LiveDatamoshPipeline(canvas, w, h);
    const kind = await pipe.init();
    pipelineRef.current = pipe;
    setEngineKind(kind);
    setRunning(true);
    setStatus(
      kind === "webcodecs"
        ? "Datamosh H.264 real activo. Usa los botones y graba tu clip."
        : "Datamosh activo (modo compatibilidad). Usa los botones y graba tu clip."
    );

    let lastTick = 0;
    const loop = (now: number) => {
      if (!pipelineRef.current) return;
      if (now - lastTick >= 33) {
        lastTick = now;
        pipelineRef.current.feedSource(vid);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const startCamera = async (facing: "user" | "environment" = facingMode) => {
    stopAll();
    setError(null);
    setSourceMode("camera");
    setStatus("Abriendo cámara…");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: facing,
          width: { ideal: 720 },
          height: { ideal: 1280 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const vid = sourceVideoRef.current;
      if (!vid) return;
      vid.srcObject = stream;
      vid.muted = true;
      await vid.play();
      await startPipelineLoop(vid);
    } catch (err) {
      setError(
        err instanceof Error
          ? `No se pudo abrir la cámara (${err.message}). También puedes cargar un vídeo.`
          : "No se pudo abrir la cámara. Comprueba los permisos del navegador."
      );
      setStatus("Cámara no disponible.");
    }
  };

  const handleVideoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    stopAll();
    setError(null);
    setSourceMode("file");
    setStatus("Cargando vídeo…");
    try {
      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;
      const vid = sourceVideoRef.current;
      if (!vid) return;
      vid.src = url;
      vid.loop = true;
      vid.muted = true;
      await new Promise<void>((resolve, reject) => {
        vid.onloadedmetadata = () => resolve();
        vid.onerror = () => reject(new Error("No se pudo leer el vídeo"));
        vid.load();
      });
      await vid.play();
      await startPipelineLoop(vid);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo abrir el vídeo.");
    }
  };

  const flipCamera = () => {
    const next = facingMode === "user" ? "environment" : "user";
    setFacingMode(next);
    if (running && sourceMode === "camera") {
      void startCamera(next);
    }
  };

  const handleClear = () => {
    setBreaking(false);
    setStretching(false);
    setGliding(false);
    pipelineRef.current?.forceKeyframe();
  };

  const toggleRecording = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
      setError("Tu navegador no permite grabar el canvas en vivo.");
      return;
    }

    setError(null);
    const stream = canvas.captureStream(30);
    const mimeCandidates = [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    chunksRef.current = [];
    const rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 4_500_000 } : undefined);
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const actualMime = rec.mimeType || mimeType || "video/webm";
      const ext = actualMime.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(chunksRef.current, { type: actualMime });
      if (blob.size > 0) {
        const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
        const file = new File([blob], `datamosh_${stamp}.${ext}`, { type: actualMime });
        onRecordedClip(file);
        onClose();
      }
    };
    rec.start(200);
    recorderRef.current = rec;
    setRecording(true);
    setRecSeconds(0);
    timerRef.current = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !recording) onClose();
      }}
    >
      <div className="flex max-h-[94dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[22px] border border-[var(--border-hi)] bg-[#141416]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <div>
            <h3 className="text-[15px] font-bold tracking-tight text-white">Datamosh en vivo</h3>
            <p className="text-[11.5px] text-[var(--label-2)]">
              {engineKind === "webcodecs"
                ? "Motor H.264 WebCodecs · graba y añádelo al editor"
                : "Efecto datamosh en directo · graba y añádelo al editor"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={recording}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-2)] hover:text-white disabled:opacity-40"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Source selector */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-2.5">
          <button
            type="button"
            onClick={() => void startCamera()}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold transition-colors ${
              running && sourceMode === "camera"
                ? "bg-white text-black"
                : "border border-[var(--border)] bg-[var(--group)] text-white hover:border-[var(--border-hi)]"
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{running && sourceMode === "camera" ? "Cámara activa" : "Usar cámara"}</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold transition-colors ${
              running && sourceMode === "file"
                ? "bg-white text-black"
                : "border border-[var(--border)] bg-[var(--group)] text-white hover:border-[var(--border-hi)]"
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            <span>Usar vídeo</span>
          </button>
          {running && sourceMode === "camera" && (
            <button
              type="button"
              onClick={flipCamera}
              className="ml-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 text-[12px] font-medium text-[var(--label-2)] hover:text-white"
              title="Cambiar cámara frontal / trasera"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Girar</span>
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => void handleVideoFile(e)}
          />
        </div>

        {/* Live canvas preview */}
        <div className="relative flex min-h-[260px] flex-1 items-center justify-center overflow-hidden bg-black">
          <video ref={sourceVideoRef} playsInline muted className="pointer-events-none absolute h-1 w-1 opacity-0" />
          <canvas
            ref={canvasRef}
            className={`max-h-[50dvh] max-w-full object-contain ${running ? "block" : "hidden"}`}
          />
          {!running && (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
              <p className="text-[13px] text-[var(--label-2)]">{status}</p>
              {error && <p className="text-[12px] text-[#ff8a80]">{error}</p>}
            </div>
          )}
          {recording && (
            <div className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-black/75 px-3 py-1 font-mono text-[12px] font-semibold text-[#ff453a]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#ff453a]" />
              <span>
                REC {String(Math.floor(recSeconds / 60)).padStart(2, "0")}:
                {String(recSeconds % 60).padStart(2, "0")}
              </span>
            </div>
          )}
        </div>

        {/* Error banner when running */}
        {running && error && (
          <div className="bg-[#ff453a]/15 px-4 py-1.5 text-[12px] text-[#ff8a80]">{error}</div>
        )}

        {/* Controls (exact Supermosh 4 primitives + Record) */}
        <div className="space-y-3 border-t border-[var(--border)] bg-[#141416] p-3.5">
          <div className="grid grid-cols-4 gap-2">
            <button
              type="button"
              disabled={!running}
              onClick={() => setBreaking((v) => !v)}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                breaking
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--group)] text-white hover:border-[var(--border-hi)]"
              }`}
              title="Retiene el fotograma anterior (atajo 1)"
            >
              <Scissors className="h-4 w-4" />
              <span>Cortar</span>
            </button>

            <button
              type="button"
              disabled={!running}
              onClick={() => setStretching((v) => !v)}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                stretching
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--group)] text-white hover:border-[var(--border-hi)]"
              }`}
              title="Multiplica el movimiento 4× (atajo 2)"
            >
              <MoveHorizontal className="h-4 w-4" />
              <span>Estirar</span>
            </button>

            <button
              type="button"
              disabled={!running}
              onClick={() => setGliding((v) => !v)}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                gliding
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--group)] text-white hover:border-[var(--border-hi)]"
              }`}
              title="Repite el último vector de movimiento (atajo 3)"
            >
              <Waves className="h-4 w-4" />
              <span>Deslizar</span>
            </button>

            <button
              type="button"
              disabled={!running}
              onClick={handleClear}
              className="flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-[14px] border border-[var(--border)] bg-[var(--group)] text-[11.5px] font-semibold text-white transition-colors hover:border-[var(--border-hi)] disabled:opacity-40"
              title="Restaura un fotograma limpio (atajo 4)"
            >
              <Eraser className="h-4 w-4" />
              <span>Limpiar</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="hidden text-[11.5px] text-[var(--label-3)] sm:inline">
              Atajos: 1 Cortar · 2 Estirar · 3 Deslizar · 4 Limpiar
            </span>
            <button
              type="button"
              disabled={!running}
              onClick={toggleRecording}
              className={`inline-flex min-h-[42px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[13px] font-bold transition-colors disabled:opacity-40 sm:w-auto ${
                recording
                  ? "bg-[#ff453a] text-white"
                  : "bg-white text-black hover:bg-[#e5e5ea]"
              }`}
            >
              {recording ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Parar y añadir</span>
                </>
              ) : (
                <>
                  <Circle className="h-3.5 w-3.5 fill-[#ff453a] text-[#ff453a]" />
                  <span>Grabar clip</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
