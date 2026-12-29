/**
 * Motor de Datamosh REAL a nivel de paquetes (H.264 Constrained Baseline `avc1.42E01F`)
 * para navegador (PC y móvil), inspirado en la arquitectura de Supermosh Studio:
 *
 *   1. Codifica Clip A (y Clip B si aplica) en H.264 Baseline SIN B-frames y con 1 solo I-frame (frame 0)
 *      usando WebCodecs `VideoEncoder`.
 *   2. Aplica cirugía real sobre el array `EncodedVideoChunk[]`:
 *        - `cut`      : final de Clip A + P-frames de Clip B (eliminando el I-frame del corte)
 *        - `bloom`    : repite P-frames en el instante exacto (`glide`, `bloom`, `echo`)
 *        - `transfer` : I-frame de Foto/Clip A + solo P-frames de Clip B
 *        - `bpm`      : ráfagas de P-frames sincronizadas al BPM global del proyecto
 *   3. Decodifica los paquetes moshed con `VideoDecoder` y los hornea a un MP4 H.264 limpio
 *      con `mp4-muxer` para que reproduzca a 60 fps, haga scrubbing perfecto y consuma poca RAM.
 */

import { ArrayBufferTarget, Muxer } from "mp4-muxer";

export type DatamoshStudioMode = "cut" | "bloom" | "transfer" | "bpm" | "vectors";
export type DatamoshBloomSubtype = "glide" | "bloom" | "echo";
export type DatamoshVectorStyle = "gravity" | "amplify" | "vortex" | "invert";

export interface RealDatamoshWebOptions {
  mode: Exclude<DatamoshStudioMode, "vectors">;
  blobA: Blob;
  isImageA?: boolean;
  clipAStartSec?: number;
  clipADurationSec?: number;
  blobB?: Blob | null;
  clipBStartSec?: number;
  clipBDurationSec?: number;
  bloomSubtype?: DatamoshBloomSubtype;
  atSec?: number;
  durationSec?: number;
  repeatFactor?: number;
  bpm?: number;
  beatDivision?: number;
  width?: number;
  height?: number;
  fps?: number;
  onProgress?: (pct: number, stage: string) => void;
  signal?: AbortSignal;
}

/** Detecta y desatura suavemente bloques verde neón (corrupción NV12/YUV) sin coste si el frame está limpio. */
function sanitizeGreenCorruption(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const len = d.length;
  // Muestreo rápido 1 de cada 32 píxeles: si no hay verde neón, salir sin putImageData
  let foundGreen = false;
  for (let i = 0; i < len; i += 128) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (g > 110 && g > r * 1.55 + 32 && g > b * 1.55 + 32) {
      foundGreen = true;
      break;
    }
  }
  if (!foundGreen) return;
  for (let i = 0; i < len; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (g > 95 && g > r * 1.45 + 26 && g > b * 1.45 + 26) {
      const luma = (r * 77 + g * 150 + b * 29) >> 8;
      d[i] = (luma * 0.82 + r * 0.18) | 0;
      d[i + 1] = (luma * 0.82 + g * 0.18) | 0;
      d[i + 2] = (luma * 0.82 + b * 0.18) | 0;
    }
  }
  ctx.putImageData(img, 0, 0);
}

interface StoredPacket {
  type: "key" | "delta";
  data: Uint8Array;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: HTMLVideoElement | HTMLImageElement,
  sw: number,
  sh: number,
  dw: number,
  dh: number
) {
  const scale = Math.max(dw / Math.max(1, sw), dh / Math.max(1, sh));
  const rw = sw * scale;
  const rh = sh * scale;
  const dx = (dw - rw) / 2;
  const dy = (dh - rh) / 2;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(src, dx, dy, rw, rh);
}

async function seekVideoExact(vid: HTMLVideoElement, t: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (vid.duration || 0) - 0.02), t));
  if (Math.abs(vid.currentTime - clamped) < 0.01 && vid.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 1200);
    vid.addEventListener("seeked", finish, { once: true });
    try {
      vid.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

async function pickBaselineCodec(width: number, height: number): Promise<string> {
  const candidates = ["avc1.42E01F", "avc1.42001F", "avc1.42E028", "avc1.420028", "avc1.42c02a"];
  for (const codec of candidates) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: 2_500_000,
        framerate: 30,
      });
      if (sup.supported) return codec;
    } catch {
      /* probar siguiente perfil */
    }
  }
  throw new Error("Tu navegador no soporta WebCodecs H.264 Baseline para datamosh real.");
}

async function encodeSourceToPackets(opts: {
  blob: Blob;
  isImage: boolean;
  codec: string;
  width: number;
  height: number;
  fps: number;
  maxSec: number;
  startSec?: number;
  onStep?: (frac: number) => void;
  signal?: AbortSignal;
}): Promise<{ packets: StoredPacket[]; decoderConfig: VideoDecoderConfig }> {
  const { blob, isImage, codec, width, height, fps, maxSec, startSec = 0, onStep, signal } = opts;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("No se pudo crear el lienzo para codificar paquetes");

  const packets: StoredPacket[] = [];
  let decoderConfig: VideoDecoderConfig | null = null;
  let encError: Error | null = null;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig && !decoderConfig) {
        decoderConfig = meta.decoderConfig;
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ type: chunk.type, data });
    },
    error: (err) => {
      encError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec,
    width,
    height,
    bitrate: 2_600_000,
    framerate: fps,
  });

  const url = URL.createObjectURL(blob);
  const frameDurUs = Math.round(1_000_000 / fps);

  try {
    if (isImage) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("No se pudo abrir la imagen base"));
        el.src = url;
      });
      drawCover(ctx, img, img.naturalWidth, img.naturalHeight, width, height);
      for (let i = 0; i < 6; i++) {
        if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
        const vf = new VideoFrame(canvas, { timestamp: i * frameDurUs, duration: frameDurUs });
        encoder.encode(vf, { keyFrame: i === 0 });
        vf.close();
      }
      onStep?.(1);
    } else {
      const vid = document.createElement("video");
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = "auto";
      vid.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;";
      document.body.appendChild(vid);
      try {
        vid.src = url;
        vid.load();
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, 6000);
          vid.onloadeddata = () => {
            window.clearTimeout(timer);
            resolve();
          };
          vid.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error("No se pudo abrir el vídeo de entrada"));
          };
        });

        const vidDur = Math.max(0.25, vid.duration || 3);
        const effStart = Math.max(0, Math.min(vidDur - 0.1, startSec));
        const effDur = Math.max(0.2, Math.min(maxSec, vidDur - effStart));
        const totalFrames = Math.max(2, Math.min(300, Math.round(effDur * fps)));

        for (let i = 0; i < totalFrames; i++) {
          if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
          if (encError) throw encError;
          await seekVideoExact(vid, effStart + i / fps);
          drawCover(ctx, vid, vid.videoWidth || width, vid.videoHeight || height, width, height);
          const vf = new VideoFrame(canvas, { timestamp: i * frameDurUs, duration: frameDurUs });
          // Solo keyframe en el frame 0: el resto P-frames limpios listos para moshear
          encoder.encode(vf, { keyFrame: i === 0 });
          vf.close();

          while (encoder.encodeQueueSize >= 6) {
            if (encError) throw encError;
            await new Promise<void>((r) => setTimeout(r, 4));
          }
          if (i % 6 === 0 || i === totalFrames - 1) {
            onStep?.((i + 1) / totalFrames);
          }
        }
      } finally {
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
        vid.remove();
      }
    }

    await encoder.flush();
    if (encError) throw encError;
    if (!decoderConfig || packets.length === 0) {
      throw new Error("El codificador WebCodecs no generó paquetes válidos");
    }
    return { packets, decoderConfig };
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = 1;
    canvas.height = 1;
    try {
      if (encoder.state !== "closed") encoder.close();
    } catch {
      /* ignore */
    }
  }
}

export async function runRealDatamoshWeb(
  opts: RealDatamoshWebOptions
): Promise<{ blob: Blob; engine: string }> {
  if (
    typeof VideoEncoder === "undefined" ||
    typeof VideoDecoder === "undefined" ||
    typeof VideoFrame === "undefined"
  ) {
    throw new Error(
      "Tu navegador no soporta WebCodecs. Usa Chrome/Edge, Safari 16.4+ o la app de escritorio Windows."
    );
  }

  const fps = opts.fps ?? 30;
  // Mantener dentro del límite de H.264 Baseline nivel 3.1 (<= 921.600 px) para compatibilidad total iOS/Chrome
  let w = Math.max(240, (opts.width ?? 540) & ~1);
  let h = Math.max(240, (opts.height ?? 960) & ~1);
  const maxPixels = 1280 * 720;
  if (w * h > maxPixels) {
    const s = Math.sqrt(maxPixels / (w * h));
    w = Math.max(240, Math.floor((w * s) / 2) * 2);
    h = Math.max(240, Math.floor((h * s) / 2) * 2);
  }

  const codec = await pickBaselineCodec(w, h);
  opts.onProgress?.(6, "Codificando Clip A a paquetes H.264 sin B-frames…");

  const clipATrimStart = Math.max(0, opts.clipAStartSec ?? 0);
  const clipATrimDur = opts.clipADurationSec && opts.clipADurationSec > 0.1 ? opts.clipADurationSec : undefined;
  const clipBTrimStart = Math.max(0, opts.clipBStartSec ?? 0);
  const clipBTrimDur = opts.clipBDurationSec && opts.clipBDurationSec > 0.1 ? opts.clipBDurationSec : undefined;

  const cutRelStartA =
    opts.mode === "cut" && !opts.isImageA
      ? Math.max(0, (opts.atSec ?? 1.5) - 1.5)
      : 0;
  const startA = clipATrimStart + cutRelStartA;
  const maxSecA =
    opts.mode === "cut"
      ? Math.max(0.4, Math.min(3.0, (opts.atSec ?? 1.5) - cutRelStartA || 1.5))
      : Math.min(8, clipATrimDur ?? 8);

  const resA = await encodeSourceToPackets({
    blob: opts.blobA,
    isImage: Boolean(opts.isImageA),
    codec,
    width: w,
    height: h,
    fps,
    maxSec: maxSecA,
    startSec: startA,
    onStep: (f) => opts.onProgress?.(6 + Math.round(f * 28), "Codificando paquetes de Clip A…"),
    signal: opts.signal,
  });

  const pktsA = resA.packets;
  const repeatFactor = Math.max(1, Math.min(16, Math.round(opts.repeatFactor ?? 4)));
  const moshedSeq: StoredPacket[] = [];

  if (opts.mode === "cut" || opts.mode === "transfer") {
    if (!opts.blobB) throw new Error("Selecciona un Clip B para este modo de Datamosh.");
    opts.onProgress?.(36, "Codificando paquetes P-frame de Clip B…");
    const wantDurB = Math.max(1.0, Math.min(8, (opts.durationSec ?? 2.5) + 1.0));
    const maxSecB = clipBTrimDur ? Math.max(0.4, Math.min(wantDurB, clipBTrimDur)) : wantDurB;
    const resB = await encodeSourceToPackets({
      blob: opts.blobB,
      isImage: false,
      codec,
      width: w,
      height: h,
      fps,
      startSec: clipBTrimStart,
      maxSec: maxSecB,
      onStep: (f) => opts.onProgress?.(36 + Math.round(f * 22), "Codificando paquetes de Clip B…"),
      signal: opts.signal,
    });
    const pktsB = resB.packets;

    if (opts.mode === "transfer") {
      const keepA = opts.isImageA ? 3 : Math.min(10, pktsA.length);
      for (let i = 0; i < keepA; i++) {
        if (i === 0 || pktsA[i].type === "delta") moshedSeq.push(pktsA[i]);
      }
      for (const pkt of pktsB) {
        if (pkt.type === "delta") {
          for (let r = 0; r < Math.min(4, repeatFactor); r++) moshedSeq.push(pkt);
        }
      }
    } else {
      // Corte A -> B: conservar inicio/final de A + P-frames de B sin I-frame
      moshedSeq.push(pktsA[0]);
      for (let i = 1; i < pktsA.length; i++) {
        if (pktsA[i].type === "delta") moshedSeq.push(pktsA[i]);
      }
      const maxBFrames = Math.round(Math.max(0.4, Math.min(8, opts.durationSec ?? 2.0)) * fps);
      let addedB = 0;
      for (let i = 0; i < pktsB.length && addedB < maxBFrames; i++) {
        if (pktsB[i].type !== "delta") continue;
        const reps = i <= 6 && repeatFactor > 1 ? Math.min(4, repeatFactor) : 1;
        for (let r = 0; r < reps && addedB < maxBFrames; r++) {
          moshedSeq.push(pktsB[i]);
          addedB++;
        }
      }
    }
  } else if (opts.mode === "bpm") {
    const bpm = Math.max(50, Math.min(240, opts.bpm ?? 140));
    const div = Math.max(0.25, Math.min(4, opts.beatDivision ?? 1));
    const framesPerPulse = Math.max(4, Math.round((60 / bpm) * div * fps));
    for (let i = 0; i < pktsA.length; i++) {
      if (i === 0) {
        moshedSeq.push(pktsA[i]);
        continue;
      }
      if (pktsA[i].type !== "delta") continue;
      moshedSeq.push(pktsA[i]);
      if (i % framesPerPulse === 0 || (i > 1 && i % framesPerPulse === 1)) {
        for (let r = 0; r < Math.min(6, repeatFactor); r++) moshedSeq.push(pktsA[i]);
      }
    }
  } else {
    // "bloom": glide / bloom / echo
    const subtype = opts.bloomSubtype ?? "bloom";
    const atFrame = Math.max(
      1,
      Math.min(Math.max(1, pktsA.length - 2), Math.round((opts.atSec ?? 0.5) * fps))
    );
    const stretchFrames = Math.max(8, Math.min(100, Math.round((opts.durationSec ?? 1.5) * fps)));

    for (let i = 0; i < pktsA.length; i++) {
      if (i === 0) {
        moshedSeq.push(pktsA[i]);
        continue;
      }
      if (pktsA[i].type !== "delta") continue;
      moshedSeq.push(pktsA[i]);
      if (subtype === "glide" && i === atFrame) {
        for (let r = 0; r < stretchFrames; r++) moshedSeq.push(pktsA[i]);
      } else if (subtype === "echo" && i === atFrame) {
        const winEnd = Math.min(pktsA.length, atFrame + 6);
        for (let r = 0; r < Math.min(8, repeatFactor); r++) {
          for (let j = atFrame; j < winEnd; j++) {
            if (pktsA[j].type === "delta") moshedSeq.push(pktsA[j]);
          }
        }
      } else if (subtype === "bloom" && i >= atFrame && i < atFrame + 3) {
        for (let r = 0; r < Math.min(10, repeatFactor); r++) moshedSeq.push(pktsA[i]);
      }
    }
  }

  if (moshedSeq.length < 2) {
    throw new Error("No hubo suficientes paquetes P-frame para aplicar el datamosh.");
  }

  // Decodificar paquetes moshed y hornear a un MP4 H.264 limpio con mp4-muxer
  opts.onProgress?.(62, "Decodificando y horneando MP4 limpio…");
  const frameDurUs = Math.round(1_000_000 / fps);
  const bakeCanvas = document.createElement("canvas");
  bakeCanvas.width = w;
  bakeCanvas.height = h;
  const bakeCtx = bakeCanvas.getContext("2d", { alpha: false, willReadFrequently: true })!;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
    video: { codec: "avc", width: w, height: h },
  });

  let bakeErr: Error | null = null;
  let outFrameIndex = 0;
  let hasDrawnAnyFrame = false;

  const reEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      bakeErr = err instanceof Error ? err : new Error(String(err));
    },
  });
  reEncoder.configure({
    codec,
    width: w,
    height: h,
    bitrate: 3_500_000,
    framerate: fps,
  });

  const makeDecoder = () =>
    new VideoDecoder({
      output: (vf) => {
        try {
          bakeCtx.drawImage(vf, 0, 0, w, h);
          sanitizeGreenCorruption(bakeCtx, w, h);
          hasDrawnAnyFrame = true;
          const cleanVf = new VideoFrame(bakeCanvas, {
            timestamp: outFrameIndex * frameDurUs,
            duration: frameDurUs,
          });
          reEncoder.encode(cleanVf, { keyFrame: outFrameIndex % (fps * 2) === 0 });
          cleanVf.close();
          outFrameIndex++;
        } finally {
          vf.close();
        }
      },
      error: (err) => {
        console.warn("[RealDatamoshWeb] decoder warning:", err);
      },
    });

  let decoder = makeDecoder();
  let decoderRecoveries = 0;

  try {
    decoder.configure(resA.decoderConfig);
    const total = moshedSeq.length;
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new DOMException("Cancelado", "AbortError");
      if (bakeErr) throw bakeErr;

      // Recuperación automática si un decodificador H.264 estricto cierra tras repetir P-frames
      if (decoder.state !== "configured") {
        if (decoderRecoveries < 6) {
          decoderRecoveries++;
          try {
            decoder.close();
          } catch {
            /* ignore */
          }
          decoder = makeDecoder();
          decoder.configure(resA.decoderConfig);
          if (pktsA[0]) {
            decoder.decode(
              new EncodedVideoChunk({
                type: "key",
                timestamp: i * frameDurUs,
                duration: frameDurUs,
                data: pktsA[0].data,
              })
            );
          }
        } else if (hasDrawnAnyFrame) {
          const holdVf = new VideoFrame(bakeCanvas, {
            timestamp: outFrameIndex * frameDurUs,
            duration: frameDurUs,
          });
          reEncoder.encode(holdVf, { keyFrame: outFrameIndex % (fps * 2) === 0 });
          holdVf.close();
          outFrameIndex++;
          continue;
        }
      }

      const pkt = moshedSeq[i];
      try {
        decoder.decode(
          new EncodedVideoChunk({
            type: pkt.type,
            timestamp: i * frameDurUs,
            duration: frameDurUs,
            data: pkt.data,
          })
        );
      } catch {
        if (hasDrawnAnyFrame) {
          const holdVf = new VideoFrame(bakeCanvas, {
            timestamp: outFrameIndex * frameDurUs,
            duration: frameDurUs,
          });
          reEncoder.encode(holdVf, { keyFrame: outFrameIndex % (fps * 2) === 0 });
          holdVf.close();
          outFrameIndex++;
        }
      }

      while (decoder.decodeQueueSize >= 8 || reEncoder.encodeQueueSize >= 6) {
        if (bakeErr) throw bakeErr;
        await new Promise<void>((r) => setTimeout(r, 4));
      }
      if (i % 10 === 0 || i === total - 1) {
        opts.onProgress?.(
          62 + Math.round(((i + 1) / total) * 34),
          `Horneando fotograma ${i + 1}/${total}…`
        );
      }
    }

    if (decoder.state === "configured") {
      await decoder.flush().catch(() => undefined);
    }
    await reEncoder.flush();
    if (bakeErr) throw bakeErr;
    if (outFrameIndex === 0) {
      throw new Error("El decodificador no devolvió fotogramas válidos.");
    }

    muxer.finalize();
    opts.onProgress?.(100, "Datamosh real listo");
    return {
      blob: new Blob([target.buffer], { type: "video/mp4" }),
      engine: "WebCodecs H.264 (paquetes reales)",
    };
  } finally {
    bakeCanvas.width = 1;
    bakeCanvas.height = 1;
    try {
      if (decoder.state !== "closed") decoder.close();
    } catch {
      /* ignore */
    }
    try {
      if (reEncoder.state !== "closed") reEncoder.close();
    } catch {
      /* ignore */
    }
  }
}
