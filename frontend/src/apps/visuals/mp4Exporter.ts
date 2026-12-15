import { ArrayBufferTarget, Muxer } from "mp4-muxer";

const DEFAULT_FPS = 30;
const AUDIO_BITRATE = 192_000;
const FFMPEG_CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";

export interface ExportMp4Options {
  canvas: HTMLCanvasElement;
  audioFile: File;
  startOffset: number;
  clipDuration: number;
  fps?: 30 | 60;
  videoBitrate?: number;
  needsFft?: boolean;
  renderFrame: (
    elapsedSec: number,
    customBins?: Uint8Array,
    customTimeDomain?: Float32Array
  ) => void;
  onProgress: (percent: number, stage: string) => void;
}

/** ¿El MP4 lleva pista de audio AAC? Busca las cajas mp4a/soun en los bytes. */
export async function mp4HasAudioTrack(blob: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const has = (tag: string) => {
    const t = [...tag].map((c) => c.charCodeAt(0));
    outer: for (let i = 0; i + 4 <= bytes.length; i++) {
      for (let k = 0; k < 4; k++) if (bytes[i + k] !== t[k]) continue outer;
      return true;
    }
    return false;
  };
  return has("mp4a") && has("soun");
}

const FFT_N = 256;
const HANN_WINDOW = new Float32Array(FFT_N);
for (let i = 0; i < FFT_N; i++) {
  HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_N - 1)));
}

/**
 * Calcula un espectro de 128 bins (0..255) mediante FFT Radix-2 reutilizando buffers
 * preasignados (cero asignaciones por fotograma).
 */
function computeFftBinsAtTime(
  monoPcm: Float32Array,
  sampleRate: number,
  timeSec: number,
  re: Float32Array,
  im: Float32Array,
  binsOut: Uint8Array
): Uint8Array {
  const N = FFT_N;
  const centerIdx = Math.floor(timeSec * sampleRate);
  const startIdx = Math.max(0, Math.min(monoPcm.length - N, centerIdx - (N >> 1)));

  for (let i = 0; i < N; i++) {
    re[i] = (monoPcm[startIdx + i] || 0) * HANN_WINDOW[i];
    im[i] = 0;
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < N; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
    }
    let m = N >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  // Cooley-Tukey Radix-2 FFT
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + half] * wRe - im[i + k + half] * wIm;
        const vIm = re[i + k + half] * wIm + im[i + k + half] * wRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + half] = uRe - vRe;
        im[i + k + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  for (let i = 0; i < N >> 1; i++) {
    const mag = Math.hypot(re[i], im[i]) / (N * 0.25);
    const db = 20 * Math.log10(Math.max(mag, 1e-5));
    const norm = Math.max(0, Math.min(1, (db + 65) / 60));
    binsOut[i] = Math.round(norm * 255);
  }
  return binsOut;
}

async function probeWebCodecsMp4Support(
  width: number,
  height: number,
  sampleRate: number,
  channels: number,
  fps: number,
  videoBitrate: number
): Promise<string | null> {
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") {
    return null;
  }
  try {
    const audioSup = await AudioEncoder.isConfigSupported({
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: channels,
      bitrate: AUDIO_BITRATE,
    });
    if (!audioSup.supported) return null;

    for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.420028"]) {
      const videoSup = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: videoBitrate,
        framerate: fps,
      });
      if (videoSup.supported) return codec;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ruta primaria: WebCodecs (H.264 + AAC) + mp4-muxer offline con backpressure real y cero fugas de RAM.
 */
async function exportWithWebCodecs(
  opts: ExportMp4Options,
  audioBuffer: AudioBuffer,
  avcCodec: string,
  fps: number,
  videoBitrate: number
): Promise<Blob> {
  const { canvas, startOffset, clipDuration, needsFft = true, renderFrame, onProgress } = opts;
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const actualDuration = Math.max(
    0.5,
    Math.min(clipDuration, audioBuffer.duration - startOffset)
  );
  const totalFrames = Math.ceil(actualDuration * fps);

  // Mezclar en mono únicamente la ventana recortada [startOffset, startOffset + actualDuration]
  const startSample = Math.floor(startOffset * sampleRate);
  const totalSamples = Math.floor(actualDuration * sampleRate);
  const monoSlice = new Float32Array(totalSamples);
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < totalSamples; i++) {
      monoSlice[i] += (chData[startSample + i] || 0) / numChannels;
    }
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: "avc",
      width: canvas.width,
      height: canvas.height,
      frameRate: fps,
    },
    audio: {
      codec: "aac",
      numberOfChannels: numChannels,
      sampleRate,
    },
    fastStart: "in-memory",
    // El primer chunk AAC puede traer timestamp no-cero (priming del
    // encoder); sin "offset" el muxer en modo strict puede descartar/
    // desplazar la pista y el MP4 sale sin audio audible.
    firstTimestampBehavior: "offset",
  });

  let encoderError: Error | null = null;
  let audioChunkCount = 0;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e));
    },
  });
  videoEncoder.configure({
    codec: avcCodec,
    width: canvas.width,
    height: canvas.height,
    bitrate: videoBitrate,
    framerate: fps,
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      audioChunkCount++;
      muxer.addAudioChunk(chunk, meta);
    },
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e));
    },
  });
  audioEncoder.configure({
    codec: "mp4a.40.2",
    sampleRate,
    numberOfChannels: numChannels,
    bitrate: AUDIO_BITRATE,
    // AAC crudo para MP4; ADTS metería cabeceras que el muxer no espera.
    aac: { format: "aac" },
  } as AudioEncoderConfig);

  // Codificar audio reutilizando un único buffer planar con backpressure
  const chunkFrames = 4096;
  for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
    if (encoderError) throw encoderError;
    const maxAvail = Math.max(0, audioBuffer.length - (startSample + offset));
    const count = Math.min(chunkFrames, totalSamples - offset, maxAvail);
    if (count <= 0) break;

    // Buffer nuevo por chunk: reutilizar el mismo Float32Array mientras el
    // encoder aún no consumió el AudioData anterior puede codificar ceros
    // o el chunk siguiente (audio en silencio con pista presente).
    const planar = new Float32Array(count * numChannels);
    for (let ch = 0; ch < numChannels; ch++) {
      const src = audioBuffer.getChannelData(ch);
      const slice = src.subarray(startSample + offset, startSample + offset + count);
      planar.set(slice, ch * count);
    }
    const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
    const audioData = new AudioData({
      format: "f32-planar",
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: numChannels,
      timestamp: timestampUs,
      data: planar,
    });
    audioEncoder.encode(audioData);
    audioData.close();

    while (audioEncoder.encodeQueueSize >= 16) {
      if (encoderError) throw encoderError;
      await new Promise<void>((resolve) => setTimeout(resolve, 4));
    }
  }

  // Buffers preasignados para el bucle de vídeo
  const tdWindow = new Float32Array(FFT_N);
  const fftRe = new Float32Array(FFT_N);
  const fftIm = new Float32Array(FFT_N);
  const fftBins = new Uint8Array(FFT_N >> 1);
  const frameDurationUs = Math.round((1 / fps) * 1_000_000);
  let lastYieldMs = performance.now();

  for (let f = 0; f < totalFrames; f++) {
    if (encoderError) throw encoderError;
    const elapsed = f / fps;

    const centerIdx = Math.floor(elapsed * sampleRate);
    const startIdx = Math.max(0, Math.min(monoSlice.length - FFT_N, centerIdx - (FFT_N >> 1)));
    for (let i = 0; i < FFT_N; i++) {
      tdWindow[i] = monoSlice[startIdx + i] || 0;
    }

    const bins = needsFft
      ? computeFftBinsAtTime(monoSlice, sampleRate, elapsed, fftRe, fftIm, fftBins)
      : undefined;

    renderFrame(elapsed, bins, tdWindow);

    const timestampUs = Math.round((f / fps) * 1_000_000);
    const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: frameDurationUs });
    videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
    frame.close();

    // Backpressure real: esperar si el encoder acumula >= 4 frames para evitar picos de RAM/VRAM
    while (videoEncoder.encodeQueueSize >= 4) {
      if (encoderError) throw encoderError;
      await new Promise<void>((resolve) => setTimeout(resolve, 6));
      lastYieldMs = performance.now();
    }

    // Ceder al hilo principal cada ~16 ms para mantener la UI fluida
    if (f % 4 === 0 || f === totalFrames - 1 || performance.now() - lastYieldMs > 16) {
      onProgress(Math.round(((f + 1) / totalFrames) * 95), `Codificando MP4 (${fps} FPS)...`);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      lastYieldMs = performance.now();
    }
  }

  await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
  videoEncoder.close();
  audioEncoder.close();
  if (encoderError) throw encoderError;
  if (audioChunkCount === 0) {
    throw new Error("AudioEncoder no generó muestras AAC");
  }

  muxer.finalize();
  const blob = new Blob([target.buffer], { type: "video/mp4" });
  if (!(await mp4HasAudioTrack(blob))) {
    throw new Error("El MP4 de WebCodecs salió sin pista de audio");
  }
  onProgress(100, "MP4 listo");
  return blob;
}

/**
 * Ruta universal de respaldo: captura el vídeo del canvas y muxeamos directamente
 * el audioFile original con @ffmpeg/ffmpeg (WASM) para garantizar audio AAC en el MP4.
 */
async function exportWithMediaRecorderAndFfmpeg(
  opts: ExportMp4Options,
  audioElement: HTMLAudioElement,
  _audioStream: MediaStream,
  fps: number,
  videoBitrate: number
): Promise<Blob> {
  const { canvas, audioFile, startOffset, clipDuration, renderFrame, onProgress } = opts;

  const recordMime = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm",
  ].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";

  const canvasStream = canvas.captureStream(fps);
  const actualDuration =
    audioElement.duration > 0
      ? Math.max(0.5, Math.min(clipDuration, audioElement.duration - startOffset))
      : clipDuration;

  const recordedBlob = await new Promise<Blob>((resolve, reject) => {
    const chunks: BlobPart[] = [];
    const recorder = recordMime
      ? new MediaRecorder(canvasStream, {
          mimeType: recordMime,
          videoBitsPerSecond: videoBitrate,
        })
      : new MediaRecorder(canvasStream, {
          videoBitsPerSecond: videoBitrate,
        });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => reject(new Error("Fallo durante la grabación del canvas"));
    recorder.onstop = () => resolve(new Blob(chunks, { type: recordMime || "video/webm" }));

    audioElement.currentTime = startOffset;
    recorder.start(250);
    const startMs = performance.now();
    void audioElement.play().catch(() => undefined);

    let rafId = 0;
    const loop = () => {
      const elTime = audioElement.paused
        ? (performance.now() - startMs) / 1000
        : audioElement.currentTime - startOffset;
      const elapsed = Math.max(0, elTime);
      const ratio = Math.min(1, elapsed / actualDuration);
      onProgress(Math.round(ratio * 65), `Capturando vídeo ${fps} FPS...`);
      renderFrame(elapsed);
      if (elapsed >= actualDuration || audioElement.ended) {
        audioElement.pause();
        cancelAnimationFrame(rafId);
        recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  });

  onProgress(70, "Cargando motor de audio y MP4 (ffmpeg.wasm)...");
  const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
    import("@ffmpeg/ffmpeg"),
    import("@ffmpeg/util"),
  ]);

  const ffmpeg = new FFmpeg();
  const ffmpegLog: string[] = [];
  ffmpeg.on("log", ({ message }) => {
    ffmpegLog.push(message);
    if (ffmpegLog.length > 80) ffmpegLog.shift();
  });
  ffmpeg.on("progress", ({ progress }) => {
    const clamped = Math.max(0, Math.min(1, progress || 0));
    onProgress(72 + Math.round(clamped * 27), "Uniendo audio y vídeo en MP4...");
  });

  await ffmpeg.load({
    coreURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
  });

  const videoExt = recordMime.includes("mp4") ? "mp4" : "webm";
  const audioExt = audioFile.name.split(".").pop()?.toLowerCase() || "mp3";
  const videoInputName = `input_video.${videoExt}`;
  const audioInputName = `input_audio.${audioExt}`;

  await ffmpeg.writeFile(videoInputName, await fetchFile(recordedBlob));
  await ffmpeg.writeFile(audioInputName, await fetchFile(audioFile));

  const execRet = await ffmpeg.exec([
    "-i",
    videoInputName,
    "-ss",
    startOffset.toFixed(3),
    "-t",
    actualDuration.toFixed(3),
    "-i",
    audioInputName,
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(fps),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    // Sin -shortest: la duración que declara MediaRecorder (webm/mp4 de
    // canvas) puede ser ~0 y -shortest recortaba el audio a nada.
    "-t",
    actualDuration.toFixed(3),
    "-movflags",
    "+faststart",
    "output.mp4",
  ]);

  if (execRet !== 0) {
    ffmpeg.terminate();
    throw new Error(
      `ffmpeg.wasm falló (${execRet}): ${ffmpegLog.slice(-3).join(" | ") || "sin log"}`
    );
  }
  const mp4Data = await ffmpeg.readFile("output.mp4");
  ffmpeg.terminate();
  onProgress(100, "MP4 listo");

  const bytes =
    mp4Data instanceof Uint8Array
      ? new Uint8Array(mp4Data)
      : new TextEncoder().encode(mp4Data);
  const blob = new Blob([bytes], { type: "video/mp4" });
  if (!(await mp4HasAudioTrack(blob))) {
    throw new Error(
      `El MP4 de ffmpeg salió sin pista de audio: ${ffmpegLog.slice(-3).join(" | ")}`
    );
  }
  return blob;
}

async function decodeAudioFile(audioFile: File): Promise<AudioBuffer> {
  const decodeCtx = new AudioContext();
  try {
    const rawBuf = await audioFile.arrayBuffer();
    return await decodeCtx.decodeAudioData(rawBuf);
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export async function exportAlwaysMp4(
  opts: ExportMp4Options,
  fallbackAudioEl: HTMLAudioElement,
  ensureLiveStream: () => Promise<MediaStream>
): Promise<{ blob: Blob; engine: "webcodecs" | "ffmpeg-wasm" }> {
  const fps = opts.fps ?? DEFAULT_FPS;
  const videoBitrate = opts.videoBitrate ?? (fps === 60 ? 5_200_000 : 3_200_000);

  opts.onProgress(2, "Decodificando audio...");
  try {
    const audioBuffer = await decodeAudioFile(opts.audioFile);
    const avcCodec = await probeWebCodecsMp4Support(
      opts.canvas.width,
      opts.canvas.height,
      audioBuffer.sampleRate,
      Math.min(2, audioBuffer.numberOfChannels),
      fps,
      videoBitrate
    );

    if (avcCodec) {
      const blob = await exportWithWebCodecs(opts, audioBuffer, avcCodec, fps, videoBitrate);
      return { blob, engine: "webcodecs" };
    }
  } catch {
    // Si falla WebCodecs en algún SO/driver, cae limpiamente al respaldo ffmpeg.wasm
  }

  let stream: MediaStream;
  try {
    stream = await ensureLiveStream();
  } catch {
    stream = new MediaStream();
  }
  const blob = await exportWithMediaRecorderAndFfmpeg(
    opts,
    fallbackAudioEl,
    stream,
    fps,
    videoBitrate
  );
  return { blob, engine: "ffmpeg-wasm" };
}
