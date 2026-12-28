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
import {
  cleanLiveDatamoshDesktop,
  isMonchiEditorDesktop,
  listCamerasDesktop,
  setLiveDatamoshControlsDesktop,
  startLiveDatamoshDesktop,
  stopLiveDatamoshDesktop,
} from "./desktopBridge";

interface DatamoshLiveModalProps {
  open: boolean;
  onClose: () => void;
  onRecordedClip: (file: File) => void;
}

type SourceMode = "camera" | "file";
type EngineKind = "native1080" | "webcodecs" | "fallback" | null;

export function DatamoshLiveModal({ open, onClose, onRecordedClip }: DatamoshLiveModalProps) {
  const isDesktop = isMonchiEditorDesktop();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pipelineRef = useRef<LiveDatamoshPipeline | null>(null);
  const nativeWsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const [sourceMode, setSourceMode] = useState<SourceMode>("camera");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [desktopCams, setDesktopCams] = useState<string[]>([]);
  const [selectedCam, setSelectedCam] = useState<string>("");
  const [nativeCodec, setNativeCodec] = useState<"h264" | "mpeg4">("mpeg4");

  const [status, setStatus] = useState<string>(
    "Pulsa Usar cámara o elige un vídeo para hacer datamosh en vivo."
  );
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [engineKind, setEngineKind] = useState<EngineKind>(null);
  const [resolutionLabel, setResolutionLabel] = useState<string>("");

  const [breaking, setBreaking] = useState(false);
  const [stretching, setStretching] = useState(false);
  const [gliding, setGliding] = useState(false);

  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  // Control de zoom por pellizco (0.5× gran angular si la cámara lo expone, 1× sensor nativo normal, hasta 5×)
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [digitalZoomScale, setDigitalZoomScale] = useState<number>(1);
  const [zoomCaps, setZoomCaps] = useState<{
    min: number;
    max: number;
    hwMin: number;
    hwMax: number;
    hwSupported: boolean;
    ultraWideDeviceId: string | null;
    mainDeviceId: string | null;
  }>({
    min: 1,
    max: 4,
    hwMin: 1,
    hwMax: 1,
    hwSupported: false,
    ultraWideDeviceId: null,
    mainDeviceId: null,
  });
  const usingUltraWideRef = useRef(false);
  const zoomLevelRef = useRef(1);
  const zoomCapsRef = useRef(zoomCaps);
  zoomCapsRef.current = zoomCaps;
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const lastHwZoomTsRef = useRef<number>(0);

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

    if (nativeWsRef.current) {
      try {
        nativeWsRef.current.close();
      } catch {
        /* ignore */
      }
      nativeWsRef.current = null;
    }
    if (isDesktop) {
      void stopLiveDatamoshDesktop();
    }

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
    setEngineKind(null);
    setResolutionLabel("");
    setBreaking(false);
    setStretching(false);
    setGliding(false);
  };

  useEffect(() => {
    if (open && isDesktop) {
      void listCamerasDesktop().then((cams) => {
        setDesktopCams(cams);
        if (cams.length > 0 && !selectedCam) setSelectedCam(cams[0]);
      });
    }
    if (!open) {
      stopAll();
    }
    return () => stopAll();
  }, [open, isDesktop]);

  // Sincronizar controles con pipeline WebCodecs o nativo Rust + pausar grabación en Break (como Supermosh)
  useEffect(() => {
    if (pipelineRef.current) {
      pipelineRef.current.controls.breaking = breaking;
      pipelineRef.current.controls.stretching = stretching;
      pipelineRef.current.controls.gliding = gliding;
    }
    if (engineKind === "native1080") {
      void setLiveDatamoshControlsDesktop({ breaking, stretching, gliding, stretchFactor: 4 });
    }
    const rec = recorderRef.current;
    if (rec) {
      try {
        if (breaking && rec.state === "recording") rec.pause();
        else if (!breaking && rec.state === "paused") rec.resume();
      } catch {
        /* ignore */
      }
    }
  }, [breaking, stretching, gliding, engineKind]);

  useEffect(() => {
    if (!open || !running) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "1" || e.key.toLowerCase() === "b") setBreaking((v) => !v);
      else if (e.key === "2" || e.key.toLowerCase() === "s") setStretching((v) => !v);
      else if (e.key === "3" || e.key.toLowerCase() === "g") setGliding((v) => !v);
      else if (e.key === "4" || e.key.toLowerCase() === "c") {
        handleClear();
      } else if (e.key === "Escape" && !recording) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, running, recording, onClose, engineKind]);

  const startPipelineLoop = async (
    vid: HTMLVideoElement,
    mirrorX: boolean,
    isCamera = false
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const vw = vid.videoWidth || 1080;
    const vh = vid.videoHeight || 1920;
    const maxDim = isDesktop ? 1920 : 960;

    let targetW = vw;
    let targetH = vh;
    if (isCamera && !isDesktop) {
      // Respetar la proporción nativa del sensor (normalmente 4:3 / 3:4 en iPhone)
      // orientada al teléfono para NO hacer zoom/recorte extra sobre la cámara
      const isPortrait = window.innerHeight >= window.innerWidth;
      const longSide = Math.max(vw, vh);
      const shortSide = Math.min(vw, vh);
      const ratio = shortSide / Math.max(1, longSide); // ~0.75 en 4:3, ~0.56 en 16:9
      if (isPortrait) {
        targetH = Math.min(maxDim, longSide);
        targetW = Math.max(128, Math.round(targetH * ratio));
      } else {
        targetW = Math.min(maxDim, longSide);
        targetH = Math.max(128, Math.round(targetW * ratio));
      }
    } else {
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      targetW = Math.max(128, Math.round(vw * scale));
      targetH = Math.max(128, Math.round(vh * scale));
    }

    const pipe = new LiveDatamoshPipeline(canvas, targetW, targetH, mirrorX);
    const kind = await pipe.init();
    pipelineRef.current = pipe;
    setEngineKind(kind);
    setResolutionLabel(`${targetW - (targetW % 2)}×${targetH - (targetH % 2)}`);
    setRunning(true);
    setStatus(kind === "webcodecs" ? "H.264 real activo" : "Modo compatibilidad activo");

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

  /** Opción A en escritorio: Motor nativo 1080p sin delay vía Rust + FFmpeg zerolatency */
  const startNativeDesktopCamera = async (
    camName = selectedCam,
    codec: "h264" | "mpeg4" = nativeCodec
  ): Promise<boolean> => {
    const canvas = canvasRef.current;
    if (!canvas) return false;
    if (nativeWsRef.current) {
      try {
        nativeWsRef.current.close();
      } catch {
        /* ignore */
      }
      nativeWsRef.current = null;
    }
    setBreaking(false);
    setStretching(false);
    setGliding(false);
    try {
      setStatus("Iniciando motor nativo 1080p sin delay…");
      const session = await startLiveDatamoshDesktop(camName || undefined, codec);
      if (!session) return false;

      canvas.width = session.width;
      canvas.height = session.height;
      const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
      if (!ctx) return false;

      const ws = new WebSocket(session.ws_url);
      ws.binaryType = "blob";
      nativeWsRef.current = ws;

      let busy = false;
      let gotFirstFrame = false;
      const firstFramePromise = new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => {
          if (!gotFirstFrame) resolve(false);
        }, 2500);

        ws.onmessage = (ev) => {
          if (!(ev.data instanceof Blob)) return;
          if (!gotFirstFrame) {
            gotFirstFrame = true;
            window.clearTimeout(timer);
            resolve(true);
          }
          if (busy) return;
          busy = true;
          void createImageBitmap(ev.data)
            .then((bmp) => {
              if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                canvas.width = bmp.width;
                canvas.height = bmp.height;
              }
              ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
              bmp.close();
            })
            .catch(() => undefined)
            .finally(() => {
              busy = false;
            });
        };

        ws.onerror = () => {
          window.clearTimeout(timer);
          if (!gotFirstFrame) resolve(false);
          else setError("Se perdió la conexión con el motor nativo de cámara.");
        };

        ws.onclose = () => {
          window.clearTimeout(timer);
          if (!gotFirstFrame) resolve(false);
        };
      });

      const okFirst = await firstFramePromise;
      if (!okFirst) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        nativeWsRef.current = null;
        void stopLiveDatamoshDesktop();
        return false;
      }

      setEngineKind("native1080");
      setResolutionLabel(
        `${session.width}×${session.height} · ${codec === "mpeg4" ? "MPEG-4 Nativo" : "H.264 0-Delay"}`
      );
      setRunning(true);
      setStatus(`Motor nativo activo (${session.camera})`);
      return true;
    } catch {
      return false;
    }
  };

  const startCamera = async (
    facing: "user" | "environment" = facingMode,
    overrideDeviceId?: string,
    targetInitialZoom?: number
  ) => {
    const hadStream = Boolean(streamRef.current);
    stopAll();
    setError(null);
    setSourceMode("camera");

    // En la app de escritorio Windows, intentar primero el motor nativo 1080p sin delay (Opción A)
    if (isDesktop) {
      const okNative = await startNativeDesktopCamera(selectedCam, nativeCodec);
      if (okNative) return;
    }

    setStatus("Abriendo cámara…");
    try {
      if (hadStream) {
        await new Promise((r) => window.setTimeout(r, 150));
      }

      const isPortrait = !isDesktop && window.innerHeight >= window.innerWidth;
      // En móvil pedir proporción nativa 3:4 / 4:3 (o deviceId exacto para 0.5×) sin forzar recorte 9:16
      const attempts: MediaStreamConstraints[] = overrideDeviceId
        ? [
            {
              video: {
                deviceId: { exact: overrideDeviceId },
                width: { ideal: isPortrait ? 960 : 1280 },
                height: { ideal: isPortrait ? 1280 : 960 },
              },
              audio: false,
            },
            { video: { deviceId: { exact: overrideDeviceId } }, audio: false },
          ]
        : isDesktop
          ? [
              {
                video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
                audio: false,
              },
              { video: true, audio: false },
            ]
          : [
              // Primero sin forzar resolución recortada para que iOS/Android abra el campo de visión nativo normal (1×)
              {
                video: {
                  facingMode: { ideal: facing },
                  aspectRatio: { ideal: isPortrait ? 3 / 4 : 4 / 3 },
                },
                audio: false,
              },
              {
                video: {
                  facingMode: { ideal: facing },
                  width: { ideal: isPortrait ? 960 : 1280 },
                  height: { ideal: isPortrait ? 1280 : 960 },
                },
                audio: false,
              },
              { video: { facingMode: { ideal: facing } }, audio: false },
              { video: true, audio: false },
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

      // Detectar rango de zoom hardware y lente 0.5× (Ultra Wide) si el dispositivo la expone
      const track = stream.getVideoTracks()[0];
      const rawCaps = (track?.getCapabilities?.() ?? {}) as {
        zoom?: { min?: number; max?: number; step?: number };
      };
      const hwZoomCap = rawCaps.zoom;
      const hwSupported =
        typeof hwZoomCap?.min === "number" &&
        typeof hwZoomCap?.max === "number" &&
        hwZoomCap.max > hwZoomCap.min;
      const hwMin = hwSupported ? hwZoomCap!.min! : 1;
      const hwMax = hwSupported ? hwZoomCap!.max! : 1;

      let ultraWideDeviceId: string | null = null;
      let mainDeviceId: string | null = track?.getSettings?.()?.deviceId ?? null;
      if (!isDesktop && navigator.mediaDevices?.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === "videoinput");
          const wantFront = facing === "user";
          for (const d of videoInputs) {
            const lbl = (d.label || "").toLowerCase();
            const isFrontLbl = /front|frontal|user|facetime|true\s*depth/.test(lbl);
            const isBackLbl = /back|rear|trasera|environment/.test(lbl);
            if (wantFront && isBackLbl) continue;
            if (!wantFront && isFrontLbl) continue;
            if (/ultra\s*wide|0\.5|gran\s*angular/.test(lbl)) {
              ultraWideDeviceId = d.deviceId;
            } else if (!overrideDeviceId && !mainDeviceId && !/telephoto|macro/.test(lbl)) {
              mainDeviceId = d.deviceId;
            }
          }
          if (overrideDeviceId && overrideDeviceId === ultraWideDeviceId) {
            // Conservar mainDeviceId previo para volver a 1×
            mainDeviceId = zoomCapsRef.current.mainDeviceId;
          }
        } catch {
          /* ignore enumerateDevices error */
        }
      }

      const isNowUltraWide = Boolean(overrideDeviceId && overrideDeviceId === ultraWideDeviceId);
      usingUltraWideRef.current = isNowUltraWide;

      const minZoom = isNowUltraWide
        ? 0.5
        : hwSupported && hwMin < 1
          ? Math.max(0.5, Number(hwMin.toFixed(2)))
          : ultraWideDeviceId
            ? 0.5
            : 1;
      const maxZoom = Math.min(6, Math.max(4, hwMax));

      setZoomCaps({
        min: minZoom,
        max: maxZoom,
        hwMin,
        hwMax,
        hwSupported,
        ultraWideDeviceId,
        mainDeviceId,
      });

      // Al abrir cámara, forzar siempre el campo de visión más abierto normal (1× o 0.5× si se pidió)
      const initZoom = targetInitialZoom ?? (isNowUltraWide ? 0.5 : Math.min(1, hwMax));
      zoomLevelRef.current = initZoom;
      setZoomLevel(initZoom);
      setDigitalZoomScale(1);

      if (hwSupported && track?.applyConstraints) {
        const hwVal = Math.max(hwMin, Math.min(hwMax, isNowUltraWide ? hwMin : initZoom));
        try {
          await track.applyConstraints({
            advanced: [{ zoom: hwVal } as MediaTrackConstraintSet],
          });
        } catch {
          /* ignore */
        }
      }

      const vid = sourceVideoRef.current;
      if (!vid) return;
      vid.srcObject = stream;
      vid.muted = true;
      await vid.play();
      const selfieMirror = !isDesktop && facing === "user";
      await startPipelineLoop(vid, selfieMirror, true);
      pipelineRef.current?.setDigitalZoom(1);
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

  const applyCameraZoom = (nextZoomRaw: number) => {
    const caps = zoomCapsRef.current;
    const isRecordingNow = recorderRef.current?.state === "recording";
    const clamped = Math.max(caps.min, Math.min(caps.max, nextZoomRaw));
    const rounded = Math.round(clamped * 20) / 20;
    zoomLevelRef.current = rounded;
    setZoomLevel(rounded);

    // Nunca cambiar de lente física mientras se graba (pararía el MediaRecorder y descartaría el clip)
    if (!isRecordingNow) {
      if (
        rounded < 0.9 &&
        caps.ultraWideDeviceId &&
        !usingUltraWideRef.current &&
        (!caps.hwSupported || caps.hwMin >= 1)
      ) {
        void startCamera(facingMode, caps.ultraWideDeviceId, 0.5);
        return;
      }
      if (rounded >= 0.95 && usingUltraWideRef.current && caps.mainDeviceId) {
        void startCamera(facingMode, caps.mainDeviceId, rounded);
        return;
      }
    }

    const track = streamRef.current?.getVideoTracks?.()[0];
    if (caps.hwSupported && track?.applyConstraints) {
      const targetHw = usingUltraWideRef.current
        ? Math.max(caps.hwMin, Math.min(caps.hwMax, rounded * 2))
        : Math.max(caps.hwMin, Math.min(caps.hwMax, rounded));
      const now = performance.now();
      if (now - lastHwZoomTsRef.current >= 45) {
        lastHwZoomTsRef.current = now;
        void track
          .applyConstraints({ advanced: [{ zoom: targetHw } as MediaTrackConstraintSet] })
          .catch(() => undefined);
      }
      const extraDigital = rounded > caps.hwMax ? rounded / Math.max(1, caps.hwMax) : 1;
      setDigitalZoomScale(extraDigital);
      pipelineRef.current?.setDigitalZoom(extraDigital);
    } else {
      // Sin zoom hardware en esta cámara: 1× = sensor completo normal, >1× = zoom digital suave
      const dig = usingUltraWideRef.current ? Math.max(1, rounded * 2) : Math.max(1, rounded);
      setDigitalZoomScale(dig);
      pipelineRef.current?.setDigitalZoom(dig);
    }
  };

  // Recrear el pipeline al girar el móvil para que la orientación y el cover siempre coincidan
  useEffect(() => {
    if (!open || !running || sourceMode !== "camera" || isDesktop || engineKind === "native1080") {
      return;
    }
    let timer: number | null = null;
    const onOrient = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const vid = sourceVideoRef.current;
        if (!vid || !streamRef.current) return;
        if (pipelineRef.current) {
          pipelineRef.current.destroy();
          pipelineRef.current = null;
        }
        const selfieMirror = !isDesktop && facingMode === "user";
        void startPipelineLoop(vid, selfieMirror, true);
      }, 220);
    };
    window.addEventListener("orientationchange", onOrient);
    window.addEventListener("resize", onOrient);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener("orientationchange", onOrient);
      window.removeEventListener("resize", onOrient);
    };
  }, [open, running, sourceMode, isDesktop, engineKind, facingMode]);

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
      await startPipelineLoop(vid, false, false);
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
    if (engineKind === "native1080") {
      void cleanLiveDatamoshDesktop();
    } else {
      pipelineRef.current?.forceKeyframe();
    }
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
      mimeType
        ? { mimeType, videoBitsPerSecond: 14_000_000 }
        : { videoBitsPerSecond: 14_000_000 }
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
    if (breaking) {
      try {
        rec.pause();
      } catch {
        /* ignore */
      }
    }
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black sm:bg-black/88 sm:p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget && !recording) onClose();
      }}
    >
      <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-black sm:h-[94dvh] sm:w-[96vw] sm:max-w-[1440px] sm:rounded-[18px] sm:border sm:border-white/15 sm:bg-[#141414]">
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-black">
          <div
            className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-black"
            onTouchStart={(e) => {
              if (!running || sourceMode !== "camera" || isDesktop || e.touches.length !== 2) return;
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              pinchStartDistRef.current = Math.hypot(dx, dy);
              pinchStartZoomRef.current = zoomLevelRef.current;
            }}
            onTouchMove={(e) => {
              if (
                !running ||
                sourceMode !== "camera" ||
                isDesktop ||
                e.touches.length !== 2 ||
                pinchStartDistRef.current === null
              ) {
                return;
              }
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const dist = Math.hypot(dx, dy);
              const ratio = dist / Math.max(10, pinchStartDistRef.current);
              applyCameraZoom(pinchStartZoomRef.current * ratio);
            }}
            onTouchEnd={(e) => {
              if (e.touches.length < 2) {
                pinchStartDistRef.current = null;
              }
            }}
          >
            <canvas
              ref={canvasRef}
              className={`${running ? "block" : "hidden"} h-full w-full object-contain`}
            />
            {/* Supermosh ghost overlay: al mantener Cortar (Break), muestra la cámara al 50% con el mismo espejo y zoom para encuadrar el salto */}
            <video
              ref={sourceVideoRef}
              playsInline
              muted
              className="pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-150"
              style={{
                opacity: running && engineKind !== "native1080" && breaking ? 0.5 : 0,
                transform: `${
                  !isDesktop && sourceMode === "camera" && facingMode === "user" ? "scaleX(-1) " : ""
                }${digitalZoomScale > 1 ? `scale(${digitalZoomScale})` : ""}`.trim() || undefined,
              }}
            />

            {/* Selector rápido de zoom (0.5× / 1× / 2×) + indicador en vivo al pellizcar en móvil */}
            {running && sourceMode === "camera" && !isDesktop && (
              <div className="pointer-events-auto absolute bottom-[152px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 px-2 py-1 backdrop-blur-sm sm:bottom-4">
                {zoomCaps.min <= 0.6 && (
                  <button
                    type="button"
                    onClick={() => applyCameraZoom(0.5)}
                    className={`flex h-7 min-w-[34px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold transition-colors ${
                      zoomLevel < 0.85
                        ? "bg-[#f5c518] text-black"
                        : "text-white/80 hover:text-white"
                    }`}
                  >
                    0.5×
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => applyCameraZoom(1)}
                  className={`flex h-7 min-w-[34px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold transition-colors ${
                    zoomLevel >= 0.85 && zoomLevel < 1.6
                      ? "bg-[#f5c518] text-black"
                      : "text-white/80 hover:text-white"
                  }`}
                >
                  {zoomLevel >= 0.85 && zoomLevel < 1.6 && Math.abs(zoomLevel - 1) >= 0.08
                    ? `${zoomLevel.toFixed(1)}×`
                    : "1×"}
                </button>
                <button
                  type="button"
                  onClick={() => applyCameraZoom(2)}
                  className={`flex h-7 min-w-[34px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold transition-colors ${
                    zoomLevel >= 1.6
                      ? "bg-[#f5c518] text-black"
                      : "text-white/80 hover:text-white"
                  }`}
                >
                  {zoomLevel >= 1.6 ? `${zoomLevel.toFixed(1)}×` : "2×"}
                </button>
              </div>
            )}

            {!running && (
              <div className="flex flex-col items-center gap-3 px-6 text-center">
                <p className="max-w-[340px] text-[13.5px] text-[#8c8c8c]">{status}</p>
                {error && <p className="max-w-[380px] text-[12px] text-[#ff8a80]">{error}</p>}
              </div>
            )}
          </div>

          {/* Barra superior */}
          <div
            className="absolute inset-x-0 top-0 z-10 flex flex-col gap-2 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-3.5 pb-4 pt-3 sm:order-first sm:static sm:border-b sm:border-white/[0.08] sm:bg-[#1a1a1a] sm:bg-none sm:pb-2.5"
            style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="text-[15px] font-bold tracking-tight text-white">
                  Datamosh en vivo
                </h3>
                {resolutionLabel && (
                  <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[10.5px] text-[#f5c518]">
                    {resolutionLabel}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={recording}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/80 disabled:opacity-40 sm:h-8 sm:w-8 sm:bg-[#262626]"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void startCamera()}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold transition-colors ${
                  running && sourceMode === "camera"
                    ? "bg-[#f5c518] text-black"
                    : "border border-white/15 bg-black/50 text-white hover:border-white/35"
                }`}
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{running && sourceMode === "camera" ? "Cámara activa" : "Usar cámara"}</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold transition-colors ${
                  running && sourceMode === "file"
                    ? "bg-[#f5c518] text-black"
                    : "border border-white/15 bg-black/50 text-white hover:border-white/35"
                }`}
              >
                <Film className="h-3.5 w-3.5" />
                <span>Usar vídeo</span>
              </button>

              {isDesktop && desktopCams.length > 0 && (
                <select
                  value={selectedCam}
                  onChange={(e) => {
                    setSelectedCam(e.target.value);
                    if (running && sourceMode === "camera") {
                      void startNativeDesktopCamera(e.target.value, nativeCodec);
                    }
                  }}
                  className="h-[34px] max-w-[200px] rounded-full border border-white/15 bg-[#202020] px-3 text-[11.5px] text-white outline-none"
                >
                  {desktopCams.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}

              {isDesktop && (
                <div className="inline-flex rounded-full border border-white/15 bg-[#202020] p-0.5 text-[11px]">
                  {(
                    [
                      { id: "h264", label: "H.264 1080p" },
                      { id: "mpeg4", label: "MPEG-4 clásico" },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setNativeCodec(c.id);
                        if (running && sourceMode === "camera") {
                          void startNativeDesktopCamera(selectedCam, c.id);
                        }
                      }}
                      className={`rounded-full px-2.5 py-1 font-semibold transition-colors ${
                        nativeCodec === c.id ? "bg-white text-black" : "text-[#8c8c8c] hover:text-white"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              )}

              {!isDesktop && running && sourceMode === "camera" && (
                <button
                  type="button"
                  onClick={flipCamera}
                  className="ml-auto inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-[12px] font-semibold text-white hover:border-white/35"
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
              <div className="self-start rounded-full bg-black/75 px-3 py-1 font-mono text-[12px] font-semibold text-[#ff453a]">
                <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-[#ff453a]" />
                REC {String(Math.floor(recSeconds / 60)).padStart(2, "0")}:
                {String(recSeconds % 60).padStart(2, "0")}
                {breaking ? " · PAUSA EN CORTE" : ""}
              </div>
            )}
          </div>

          {running && error && (
            <div className="absolute inset-x-4 bottom-[168px] z-10 rounded-[12px] bg-[#ff453a]/85 px-3 py-2 text-center text-[12px] font-medium text-white">
              {error}
            </div>
          )}

          {/* Controles inferiores */}
          <div
            className="absolute inset-x-0 bottom-0 z-10 space-y-2.5 bg-gradient-to-t from-black/85 via-black/55 to-transparent px-3.5 pt-6 sm:static sm:border-t sm:border-white/[0.08] sm:bg-[#1a1a1a] sm:bg-none sm:p-3.5"
            style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
          >
            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                disabled={!running}
                onClick={() => setBreaking((v) => !v)}
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                  breaking
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-white/15 bg-[#262626] text-white hover:border-white/35"
                }`}
                title="Retiene el fotograma anterior (atajo 1 / B)"
              >
                <Scissors className="h-4 w-4" />
                <span>Cortar</span>
              </button>

              <button
                type="button"
                disabled={!running}
                onClick={() => setStretching((v) => !v)}
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                  stretching
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-white/15 bg-[#262626] text-white hover:border-white/35"
                }`}
                title="Multiplica el movimiento 4× (atajo 2 / S)"
              >
                <MoveHorizontal className="h-4 w-4" />
                <span>Estirar</span>
              </button>

              <button
                type="button"
                disabled={!running}
                onClick={() => setGliding((v) => !v)}
                className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[14px] border text-[11.5px] font-semibold transition-colors disabled:opacity-40 ${
                  gliding
                    ? "border-[#f5c518] bg-[#f5c518] text-black"
                    : "border-white/15 bg-[#262626] text-white hover:border-white/35"
                }`}
                title="Repite el último vector de movimiento (atajo 3 / G)"
              >
                <Waves className="h-4 w-4" />
                <span>Deslizar</span>
              </button>

              <button
                type="button"
                disabled={!running}
                onClick={handleClear}
                className="flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-[14px] border border-white/15 bg-[#262626] text-[11.5px] font-semibold text-white transition-colors hover:border-white/35 disabled:opacity-40"
                title="Restaura un fotograma limpio (atajo 4 / C)"
              >
                <Eraser className="h-4 w-4" />
                <span>Limpiar</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="hidden text-[11.5px] text-[#8c8c8c] sm:inline">
                Atajos: 1/B Cortar · 2/S Estirar · 3/G Deslizar · 4/C Limpiar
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
    </div>
  );
}
