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
  const [status, setStatus] = useState<string>("Pulsa Usar cámara o elige un vídeo para hacer datamosh en vivo.");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [engineKind, setEngineKind] = useState<"webcodecs" | "fallback" | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState<string>("");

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
    setResolutionLabel("");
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

  useEffect(() => {
    if (!pipelineRef.current) return;
    pipelineRef.current.controls.breaking = breaking;
    pipelineRef.current.controls.stretching = stretching;
    pipelineRef.current.controls.gliding = gliding;
  }, [breaking, stretching, gliding]);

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
      } else if (e.key === "Escape" && !recording) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, running, recording, onClose]);

  const startPipelineLoop = async (vid: HTMLVideoElement, mirrorX: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const vw = vid.videoWidth || 1080;
    const vh = vid.videoHeight || 1920;
    // Mantener la resolución real nativa de la cámara hasta Full HD (1920px lado largo)
    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.max(128, Math.round(vw * scale));
    const h = Math.max(128, Math.round(vh * scale));

    const pipe = new LiveDatamoshPipeline(canvas, w, h, mirrorX);
    const kind = await pipe.init();
    pipelineRef.current = pipe;
    setEngineKind(kind);
    setResolutionLabel(`${w - (w % 2)}×${h - (h % 2)}`);
    setRunning(true);
    setStatus(
      kind === "webcodecs"
        ? "H.264 real activo"
        : "Modo compatibilidad activo"
    );

    const vfcVid = vid as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof vfcVid.requestVideoFrameCallback === "function") {
      const onFrame = () => {
        if (!pipelineRef.current) return;
        pipelineRef.current.feedSource(vid);
        vfcVid.requestVideoFrameCallback?.(onFrame);
      };
      vfcVid.requestVideoFrameCallback(onFrame);
    } else {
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
    }
  };

  const startCamera = async (facing: "user" | "environment" = facingMode) => {
    const hadStream = Boolean(streamRef.current);
    stopAll();
    setError(null);
    setSourceMode("camera");
    setStatus("Abriendo cámara a máxima calidad…");
    try {
      // Dar tiempo a Windows/DirectShow a liberar el dispositivo si acabábamos de cerrarlo
      if (hadStream) {
        await new Promise((r) => window.setTimeout(r, 150));
      }

      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!stream) throw lastErr ?? new Error("No se pudo acceder a la cámara");

      streamRef.current = stream;
      const vid = sourceVideoRef.current;
      if (!vid) return;
      vid.srcObject = stream;
      vid.muted = true;
      await vid.play();
      // Sin espejo forzado (imagen natural de la cámara, sin copia extra que añada latencia)
      await startPipelineLoop(vid, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      const isBusy = /allocate|notreadable|in use|could not start/i.test(msg);
      setError(
        isBusy
          ? "La cámara está ocupada por otra app o pestaña (Discord, OBS, Zoom…). Ciérrala y pulsa «Usar cámara» de nuevo, o carga un vídeo."
          : msg
            ? `No se pudo abrir la cámara (${msg}). También puedes cargar un vídeo.`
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
      await startPipelineLoop(vid, false);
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
      "video/mp4;codecs=avc1.42E028",
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    chunksRef.current = [];
    const rec = new MediaRecorder(
      stream,
      mimeType ? { mimeType, videoBitsPerSecond: 12_000_000 } : { videoBitsPerSecond: 12_000_000 }
    );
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black sm:bg-black/85 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !recording) onClose();
      }}
    >
      <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-black sm:h-[90dvh] sm:w-[92vw] sm:max-w-[1120px] sm:rounded-[22px] sm:border sm:border-[var(--border-hi)] sm:bg-[#141416]">
        {/* Cámara / vídeo: pantalla completa en móvil, lienzo grande en PC */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-black">
          <video ref={sourceVideoRef} playsInline muted className="pointer-events-none absolute h-1 w-1 opacity-0" />
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black">
            <canvas
              ref={canvasRef}
              className={`${running ? "block" : "hidden"} ${
                sourceMode === "camera"
                  ? "h-full w-full object-cover sm:object-contain"
                  : "h-full w-full object-contain"
              }`}
            />

            {!running && (
              <div className="flex flex-col items-center gap-3 px-6 text-center">
                <p className="max-w-[320px] text-[13.5px] text-[var(--label-2)]">{status}</p>
                {error && <p className="max-w-[340px] text-[12px] text-[#ff8a80]">{error}</p>}
              </div>
            )}
          </div>

          {/* Barra superior flotante (respeta safe-area en iPhone; arriba en PC) */}
          <div
            className="absolute inset-x-0 top-0 z-10 flex flex-col gap-2 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-3.5 pb-4 pt-3 sm:order-first sm:static sm:border-b sm:border-[var(--border)] sm:bg-[#141416] sm:bg-none sm:pb-2.5"
            style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-bold tracking-tight text-white">Datamosh en vivo</h3>
                  {resolutionLabel && (
                    <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10.5px] text-white/90">
                      {resolutionLabel}
                      {engineKind === "webcodecs" ? " · H.264" : ""}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={recording}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md hover:bg-black/80 disabled:opacity-40 sm:h-8 sm:w-8 sm:bg-[var(--fill)]"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void startCamera()}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold backdrop-blur-md transition-colors ${
                  running && sourceMode === "camera"
                    ? "bg-white text-black"
                    : "border border-white/15 bg-black/50 text-white hover:border-white/35"
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{running && sourceMode === "camera" ? "Cámara" : "Usar cámara"}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold backdrop-blur-md transition-colors ${
                  running && sourceMode === "file"
                    ? "bg-white text-black"
                    : "border border-white/15 bg-black/50 text-white hover:border-white/35"
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                <span>Usar vídeo</span>
              </button>
              {running && sourceMode === "camera" && (
                <button
                  type="button"
                  onClick={flipCamera}
                  className="ml-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-[12px] font-semibold text-white backdrop-blur-md hover:border-white/35"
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

            {recording && (
              <div className="self-start rounded-full bg-black/75 px-3 py-1 font-mono text-[12px] font-semibold text-[#ff453a] backdrop-blur-md">
                <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-[#ff453a]" />
                REC {String(Math.floor(recSeconds / 60)).padStart(2, "0")}:
                {String(recSeconds % 60).padStart(2, "0")}
              </div>
            )}
          </div>

          {/* Error flotante cuando corre */}
          {running && error && (
            <div className="absolute inset-x-4 bottom-[168px] z-10 rounded-[12px] bg-[#ff453a]/85 px-3 py-2 text-center text-[12px] font-medium text-white">
              {error}
            </div>
          )}

          {/* Controles flotantes inferiores (pantalla completa en móvil, dock sólido en PC) */}
          <div
            className="absolute inset-x-0 bottom-0 z-10 space-y-2.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3.5 pt-6 sm:static sm:border-t sm:border-[var(--border)] sm:bg-[#141416] sm:bg-none sm:p-3.5"
            style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
          >
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                disabled={!running}
                onClick={() => setBreaking((v) => !v)}
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[15px] border text-[11.5px] font-semibold backdrop-blur-md transition-colors disabled:opacity-40 ${
                  breaking
                    ? "border-white bg-white text-black"
                    : "border-white/15 bg-black/55 text-white hover:border-white/35 sm:bg-[var(--group)]"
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
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[15px] border text-[11.5px] font-semibold backdrop-blur-md transition-colors disabled:opacity-40 ${
                  stretching
                    ? "border-white bg-white text-black"
                    : "border-white/15 bg-black/55 text-white hover:border-white/35 sm:bg-[var(--group)]"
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
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[15px] border text-[11.5px] font-semibold backdrop-blur-md transition-colors disabled:opacity-40 ${
                  gliding
                    ? "border-white bg-white text-black"
                    : "border-white/15 bg-black/55 text-white hover:border-white/35 sm:bg-[var(--group)]"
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
                className="flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[15px] border border-white/15 bg-black/55 text-[11.5px] font-semibold text-white backdrop-blur-md transition-colors hover:border-white/35 disabled:opacity-40 sm:bg-[var(--group)]"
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
                className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[13.5px] font-bold transition-colors disabled:opacity-40 sm:w-auto ${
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
    </div>
  );
}
