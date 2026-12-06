import { ArrayBufferTarget, Muxer } from "mp4-muxer";

const FPS = 60;
const VIDEO_BITRATE = 6_000_000;
const AUDIO_BITRATE = 192_000;
const FFMPEG_CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";

export interface ExportMp4Options {
  canvas: HTMLCanvasElement;
  audioFile: File;
  startOffset: number;
  clipDuration: number;
  renderFrame: (
    elapsedSec: number,
    customBins?: Uint8Array,
    customTimeDomain?: Float32Array
  ) => void;
  onProgress: (percent: number, stage: string) => void;
}

/**
 * Calcula un espectro de 128 bins (0..255) mediante FFT Radix-2 sobre PCM
 * para renderizar offline a máxima velocidad sin esperar reproducción en tiempo real.
 */
function computeFftBinsAtTime(
  monoPcm: Float32Array,
  sampleRate: number,
  timeSec: number
): Uint8Array {
  const N = 256;
  const centerIdx = Math.floor(timeSec * sampleRate);
  const startIdx = Math.max(0, Math.min(monoPcm.length - N, centerIdx - (N >> 1)));

  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    re[i] = (monoPcm[startIdx + i] || 0) * hann;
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

  const bins = new Uint8Array(N >> 1);
  for (let i = 0; i < N >> 1; i++) {
    const mag = Math.hypot(re[i], im[i]) / (N * 0.25);
    const db = 20 * Math.log10(Math.max(mag, 1e-5));
    const norm = Math.max(0, Math.min(1, (db + 65) / 60));
    bins[i] = Math.round(norm * 255);
  }
  return bins;
}

async function probeWebCodecsMp4Support(
  width: number,
  height: number,
  sampleRate: number,
  channels: number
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
        bitrate: VIDEO_BITRATE,
        framerate: FPS,
      });
      if (videoSup.supported) return codec;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ruta primaria: WebCodecs (H.264 + AAC) + mp4-muxer offline a alta velocidad.
 */
async function exportWithWebCodecs(
  opts: ExportMp4Options,
  audioBuffer: AudioBuffer,
  avcCodec: string
): Promise<Blob> {
  const { canvas, startOffset, clipDuration, renderFrame, onProgress } = opts;
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const actualDuration = Math.max(
    0.5,
    Math.min(clipDuration, audioBuffer.duration - startOffset)
  );
  const totalFrames = Math.ceil(actualDuration * FPS);

  // Mezclar mono para análisis FFT por fotograma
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
      frameRate: FPS,
    },
    audio: {
      codec: "aac",
      numberOfChannels: numChannels,
      sampleRate,
    },
    fastStart: "in-memory",
  });

  let encoderError: Error | null = null;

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
    bitrate: VIDEO_BITRATE,
    framerate: FPS,
  });

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e));
    },
  });
  audioEncoder.configure({
    codec: "mp4a.40.2",
    sampleRate,
    numberOfChannels: numChannels,
    bitrate: AUDIO_BITRATE,
  });

  // Codificar audio en bloques de 4096 frames planares
  const chunkFrames = 4096;
  for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
    if (encoderError) throw encoderError;
    const count = Math.min(chunkFrames, totalSamples - offset);
    const planar = new Float32Array(count * numChannels);
    for (let ch = 0; ch < numChannels; ch++) {
      const src = audioBuffer.getChannelData(ch);
      planar.set(src.subarray(startSample + offset, startSample + offset + count), ch * count);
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
  }

  // Renderizar y codificar vídeo H.264 cuadro a cuadro
  const tdWindow = new Float32Array(256);
  for (let f = 0; f < totalFrames; f++) {
    if (encoderError) throw encoderError;
    const elapsed = f / FPS;
    const bins = computeFftBinsAtTime(monoSlice, sampleRate, elapsed);

    const centerIdx = Math.floor(elapsed * sampleRate);
    const startIdx = Math.max(0, Math.min(monoSlice.length - 256, centerIdx - 128));
    for (let i = 0; i < 256; i++) {
      tdWindow[i] = monoSlice[startIdx + i] || 0;
    }

    renderFrame(elapsed, bins, tdWindow);

    const timestampUs = Math.round((f / FPS) * 1_000_000);
    const durationUs = Math.round((1 / FPS) * 1_000_000);
    const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
    videoEncoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 });
    frame.close();

    // Evitar saturar la cola de hardware del encoder
    if (videoEncoder.encodeQueueSize > 12) {
      await new Promise<void>((resolve) => setTimeout(resolve, 4));
    }
    if (f % 10 === 0 || f === totalFrames - 1) {
      onProgress(Math.round(((f + 1) / totalFrames) * 95), "Codificando H.264/AAC...");
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
  videoEncoder.close();
  audioEncoder.close();
  if (encoderError) throw encoderError;

  muxer.finalize();
  onProgress(100, "MP4 listo");
  return new Blob([target.buffer], { type: "video/mp4" });
}

/**
 * Ruta universal de respaldo: captura en tiempo real + transcodificación garantizada a .mp4
 * con @ffmpeg/ffmpeg (WASM single-thread, sin requerir cabeceras COOP/COEP).
 */
async function exportWithMediaRecorderAndFfmpeg(
  opts: ExportMp4Options,
  audioElement: HTMLAudioElement,
  audioStream: MediaStream
): Promise<Blob> {
  const { canvas, startOffset, clipDuration, renderFrame, onProgress } = opts;

  const nativeMp4Mime = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
  ].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m));

  const recordMime = nativeMp4Mime || "video/webm;codecs=vp8,opus";
  const canvasStream = canvas.captureStream(FPS);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...audioStream.getAudioTracks(),
  ]);

  const recordedBlob = await new Promise<Blob>((resolve, reject) => {
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(combined, {
      mimeType: recordMime,
      videoBitsPerSecond: VIDEO_BITRATE,
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => reject(new Error("Fallo durante la grabación del canvas"));
    recorder.onstop = () => resolve(new Blob(chunks, { type: recordMime }));

    audioElement.currentTime = startOffset;
    recorder.start(250);
    audioElement.play().catch(reject);

    let rafId = 0;
    const loop = () => {
      const elapsed = audioElement.currentTime - startOffset;
      const ratio = Math.min(1, elapsed / clipDuration);
      onProgress(
        Math.round(ratio * (nativeMp4Mime ? 98 : 65)),
        "Capturando vídeo 60 FPS..."
      );
      renderFrame(elapsed);
      if (elapsed >= clipDuration || audioElement.ended) {
        audioElement.pause();
        cancelAnimationFrame(rafId);
        recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  });

  if (nativeMp4Mime) {
    onProgress(100, "MP4 listo");
    return new Blob([recordedBlob], { type: "video/mp4" });
  }

  // Transcodificar WebM -> MP4 (H.264 + AAC) en cliente con ffmpeg.wasm
  onProgress(70, "Cargando motor MP4 (ffmpeg.wasm)...");
  const [{ FFmpeg }, { fetchFile, toBlobURL }] = await Promise.all([
    import("@ffmpeg/ffmpeg"),
    import("@ffmpeg/util"),
  ]);

  const ffmpeg = new FFmpeg();
  ffmpeg.on("progress", ({ progress }) => {
    const clamped = Math.max(0, Math.min(1, progress || 0));
    onProgress(72 + Math.round(clamped * 27), "Convirtiendo a MP4 (H.264 + AAC)...");
  });

  await ffmpeg.load({
    coreURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
  });

  await ffmpeg.writeFile("input.webm", await fetchFile(recordedBlob));
  await ffmpeg.exec([
    "-i",
    "input.webm",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "output.mp4",
  ]);

  const mp4Data = await ffmpeg.readFile("output.mp4");
  ffmpeg.terminate();
  onProgress(100, "MP4 listo");

  const bytes =
    mp4Data instanceof Uint8Array
      ? new Uint8Array(mp4Data)
      : new TextEncoder().encode(mp4Data);
  return new Blob([bytes], { type: "video/mp4" });
}

export async function exportAlwaysMp4(
  opts: ExportMp4Options,
  fallbackAudioEl: HTMLAudioElement,
  ensureLiveStream: () => Promise<MediaStream>
): Promise<{ blob: Blob; engine: "webcodecs" | "ffmpeg-wasm" }> {
  opts.onProgress(2, "Decodificando audio...");
  const decodeCtx = new AudioContext();
  try {
    const rawBuf = await opts.audioFile.arrayBuffer();
    const audioBuffer = await decodeCtx.decodeAudioData(rawBuf);
    const avcCodec = await probeWebCodecsMp4Support(
      opts.canvas.width,
      opts.canvas.height,
      audioBuffer.sampleRate,
      Math.min(2, audioBuffer.numberOfChannels)
    );

    if (avcCodec) {
      const blob = await exportWithWebCodecs(opts, audioBuffer, avcCodec);
      return { blob, engine: "webcodecs" };
    }
  } catch {
    // Si falla WebCodecs en algún SO/driver, cae limpiamente al respaldo ffmpeg.wasm
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }

  const stream = await ensureLiveStream();
  const blob = await exportWithMediaRecorderAndFfmpeg(opts, fallbackAudioEl, stream);
  return { blob, engine: "ffmpeg-wasm" };
}
