import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import {
  buildAacAsc,
  exportAlwaysMp4,
  inspectMp4Audio,
  stripAdtsHeader,
  validateMp4Audio,
  type Mp4AudioReport,
} from "../visuals/mp4Exporter";
import { renderEditorFrame, type LoadedVisualSources } from "./canvasRenderer";
import {
  ASPECT_DIMENSIONS,
  evalSpeedCurveProgress,
  getAudioClipSourceOffset,
  getClipLane,
  getProjectDuration,
  isNativeReversedClip,
  uid,
  type EditorProject,
  type MediaAsset,
  type MediaKind,
} from "./model";

let sharedDecodeAudioCtx: AudioContext | null = null;
function getSharedDecodeAudioCtx(): AudioContext | null {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedDecodeAudioCtx || sharedDecodeAudioCtx.state === "closed") {
    sharedDecodeAudioCtx = new Ctx();
  }
  return sharedDecodeAudioCtx;
}

export function detectMediaKind(file: { type?: string; name?: string }): MediaKind | null {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (mime.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|3gp|avi)$/.test(name)) return "video";
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|heic|heif)$/.test(name)) return "image";
  if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/.test(name)) return "audio";
  return null;
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 80): number[] {
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
  const total = ch0.length;
  if (total === 0) return new Array(bars).fill(0.15);
  const blockSize = Math.max(1, Math.floor(total / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    const end = Math.min(total, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 400));
    let p = 0;
    for (let j = start; j < end; j += step) {
      const a = Math.abs(ch0[j]);
      const b = ch1 ? Math.abs(ch1[j]) : a;
      const v = Math.max(a, b);
      if (v > p) p = v;
    }
    peaks.push(p);
    if (p > maxPeak) maxPeak = p;
  }
  return peaks.map((p) => Math.max(0.08, Math.min(1, p / maxPeak)));
}

export async function decodeBlobToAudioBuffer(blob: Blob): Promise<AudioBuffer | null> {
  const ctx = getSharedDecodeAudioCtx();
  if (!ctx) return null;
  try {
    const ab = await blob.arrayBuffer();
    return await ctx.decodeAudioData(ab.slice(0));
  } catch {
    return null;
  }
}

export function reverseAudioBuffer(src: AudioBuffer): AudioBuffer {
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const out = OfflineCtx
    ? new OfflineCtx(src.numberOfChannels, Math.max(1, src.length), src.sampleRate).createBuffer(
        src.numberOfChannels,
        src.length,
        src.sampleRate
      )
    : new AudioBuffer({
        numberOfChannels: src.numberOfChannels,
        length: src.length,
        sampleRate: src.sampleRate,
      });
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const s = src.getChannelData(ch);
    const d = out.getChannelData(ch);
    for (let i = 0, j = s.length - 1; i < s.length; i++, j--) {
      d[i] = s[j];
    }
  }
  return out;
}

async function seekVideoEl(vid: HTMLVideoElement, targetSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (vid.duration || 0) - 0.02), targetSec));
  if (Math.abs(vid.currentTime - clamped) < 0.015 && vid.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      vid.removeEventListener("seeked", finish);
      vid.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 900);
    vid.addEventListener("seeked", () => {
      window.clearTimeout(timer);
      finish();
    }, { once: true });
    vid.addEventListener("error", () => {
      window.clearTimeout(timer);
      finish();
    }, { once: true });
    try {
      vid.currentTime = clamped;
    } catch {
      window.clearTimeout(timer);
      finish();
    }
  });
}

export async function normalizeHeicIfNeeded(file: Blob, name: string): Promise<{ blob: Blob; name: string }> {
  const lower = name.toLowerCase();
  const mime = (file.type || "").toLowerCase();
  if (!/\.(heic|heif)$/.test(lower) && !mime.includes("heic") && !mime.includes("heif")) {
    return { blob: file, name };
  }
  try {
    const mod = await import("heic2any");
    const heic2any = (mod.default || mod) as (opts: {
      blob: Blob;
      toType: string;
      quality: number;
    }) => Promise<Blob | Blob[]>;
    const converted = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
    const outBlob = Array.isArray(converted) ? converted[0] : converted;
    const newName = name.replace(/\.(heic|heif)$/i, ".jpg");
    return { blob: outBlob, name: newName };
  } catch {
    return { blob: file, name };
  }
}

export async function probeMediaFile(
  rawFile: Blob,
  rawName: string,
  source: "device" | "beats" | "pinterest" = "device"
): Promise<{ asset: MediaAsset; audioBuffer?: AudioBuffer | null; normalizedBlob?: Blob }> {
  const { blob: file, name } = await normalizeHeicIfNeeded(rawFile, rawName);
  const kind = detectMediaKind({ type: file.type, name });
  if (!kind) {
    throw new Error(`Formato no compatible: ${name}`);
  }
  const id = uid("med");

  if (kind === "image") {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`No se pudo leer la imagen ${name}`));
        el.src = url;
      });
      const thumbCanvas = document.createElement("canvas");
      const tw = 240;
      const th = Math.max(120, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * tw));
      thumbCanvas.width = tw;
      thumbCanvas.height = Math.min(360, th);
      const tctx = thumbCanvas.getContext("2d");
      if (tctx) {
        const s = Math.max(thumbCanvas.width / img.naturalWidth, thumbCanvas.height / img.naturalHeight);
        const dw = img.naturalWidth * s;
        const dh = img.naturalHeight * s;
        tctx.drawImage(img, (thumbCanvas.width - dw) / 2, (thumbCanvas.height - dh) / 2, dw, dh);
      }
      return {
        asset: {
          id,
          name,
          kind: "image",
          mimeType: file.type || "image/jpeg",
          duration: 4,
          width: img.naturalWidth,
          height: img.naturalHeight,
          thumbDataUrl: thumbCanvas.toDataURL("image/jpeg", 0.72),
          sizeBytes: file.size,
          source,
        },
        normalizedBlob: file,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (kind === "audio") {
    const audioBuffer = await decodeBlobToAudioBuffer(file);
    const duration = audioBuffer ? audioBuffer.duration : 10;
    const waveform = audioBuffer ? extractWaveformPeaks(audioBuffer, 96) : new Array(96).fill(0.35);
    return {
      asset: {
        id,
        name,
        kind: "audio",
        mimeType: file.type || "audio/mpeg",
        duration,
        waveform,
        sizeBytes: file.size,
        source,
      },
      audioBuffer,
    };
  }

  // Video (compatible con Windows WebView2 y Safari iOS: montar en DOM oculto + preload auto)
  const url = URL.createObjectURL(file);
  const vid = document.createElement("video");
  vid.muted = true;
  vid.playsInline = true;
  vid.setAttribute("playsinline", "");
  vid.setAttribute("webkit-playsinline", "");
  vid.preload = "auto";
  vid.style.cssText =
    "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;";
  document.body.appendChild(vid);
  try {
    vid.src = url;
    vid.load();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error(`No se pudo cargar el vídeo ${name}`));
      };
      const timer = window.setTimeout(done, 7000);
      vid.addEventListener("loadeddata", done, { once: true });
      vid.addEventListener("canplay", done, { once: true });
      vid.addEventListener("error", fail, { once: true });
    });

    if (!Number.isFinite(vid.duration) || vid.duration <= 0) {
      await seekVideoEl(vid, 1e7);
    }
    const duration = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 5;

    // Extraer tira de fotogramas (filmstrip de 8 miniaturas) para la línea de tiempo
    const filmstrip: string[] = [];
    let thumbDataUrl: string | undefined;
    const stripCount = duration < 1.5 ? 4 : 8;
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = 180;
    thumbCanvas.height = 120;
    const tctx = thumbCanvas.getContext("2d");

    for (let i = 0; i < stripCount; i++) {
      const sampleT = Math.min(
        Math.max(0.05, duration - 0.05),
        ((i + 0.5) / stripCount) * duration
      );
      await seekVideoEl(vid, sampleT);
      if (tctx && vid.videoWidth > 0 && vid.videoHeight > 0 && vid.readyState >= 2) {
        const s = Math.max(thumbCanvas.width / vid.videoWidth, thumbCanvas.height / vid.videoHeight);
        const dw = vid.videoWidth * s;
        const dh = vid.videoHeight * s;
        tctx.clearRect(0, 0, thumbCanvas.width, thumbCanvas.height);
        tctx.drawImage(vid, (thumbCanvas.width - dw) / 2, (thumbCanvas.height - dh) / 2, dw, dh);
        const dataUrl = thumbCanvas.toDataURL("image/jpeg", 0.62);
        filmstrip.push(dataUrl);
        if (!thumbDataUrl) thumbDataUrl = dataUrl;
      }
    }

    // Evitar bloquear o agotar RAM en iPhone decodificando audio de vídeos enormes
    let audioBuffer: AudioBuffer | null = null;
    if (file.size <= 35 * 1024 * 1024) {
      audioBuffer = await Promise.race([
        decodeBlobToAudioBuffer(file).catch(() => null),
        new Promise<null>((r) => window.setTimeout(() => r(null), 5000)),
      ]);
    }
    const waveform = audioBuffer ? extractWaveformPeaks(audioBuffer, 80) : undefined;

    return {
      asset: {
        id,
        name,
        kind: "video",
        mimeType: file.type || "video/mp4",
        duration,
        width: vid.videoWidth || undefined,
        height: vid.videoHeight || undefined,
        thumbDataUrl,
        filmstrip: filmstrip.length > 0 ? filmstrip : undefined,
        waveform,
        sizeBytes: file.size,
        source,
      },
      audioBuffer,
    };
  } finally {
    vid.pause();
    vid.removeAttribute("src");
    vid.load();
    vid.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * Extracts frames of a video in reverse order (end -> start) into memory-bounded
 * canvases so reversed preview & MP4 export work smoothly on Chrome and Safari iOS.
 */
export async function buildReversedVideoStrip(
  blob: Blob,
  opts: {
    fps?: number;
    maxDim?: number;
    /** Rango fuente del clip [rangeStart, rangeEnd]; sin él, vídeo entero. */
    rangeStart?: number;
    rangeEnd?: number;
    onProgress: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<{
  frames: HTMLCanvasElement[];
  fps: number;
  duration: number;
  rangeStart: number;
  rangeEnd: number;
}> {
  const url = URL.createObjectURL(blob);
  const vid = document.createElement("video");
  vid.muted = true;
  vid.playsInline = true;
  vid.setAttribute("playsinline", "");
  vid.setAttribute("webkit-playsinline", "");
  vid.preload = "auto";
  vid.style.cssText =
    "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;";
  document.body.appendChild(vid);
  vid.src = url;
  vid.load();

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error("No se pudo abrir el vídeo para reversa"));
      };
      const timer = window.setTimeout(done, 7000);
      vid.addEventListener("loadeddata", done, { once: true });
      vid.addEventListener("canplay", done, { once: true });
      vid.addEventListener("error", fail, { once: true });
    });

    const sourceDuration = Math.max(0.25, vid.duration || 5);
    const rangeStart = Math.max(0, Math.min(sourceDuration, opts.rangeStart ?? 0));
    const rangeEnd = Math.max(
      rangeStart + 0.05,
      Math.min(sourceDuration, opts.rangeEnd ?? sourceDuration)
    );
    const duration = Math.max(0.05, rangeEnd - rangeStart);
    const isLong = duration > 8;
    const fps = opts.fps ?? (isLong ? 10 : 14);
    const maxDim = opts.maxDim ?? (isLong ? 384 : 480);
    const scale = Math.min(1, maxDim / Math.max(vid.videoWidth || 640, vid.videoHeight || 640));
    const fw = Math.max(64, Math.round((vid.videoWidth || 640) * scale));
    const fh = Math.max(64, Math.round((vid.videoHeight || 1138) * scale));

    const total = Math.max(2, Math.min(150, Math.ceil(duration * fps)));
    const frames: HTMLCanvasElement[] = [];

    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) {
        throw new DOMException("Cancelado", "AbortError");
      }
      // Seek FORWARD across [rangeStart, rangeEnd] so H.264 decodes linearly (3x-10x faster than seeking backwards)
      const t = Math.max(
        rangeStart,
        Math.min(
          rangeEnd - 0.02,
          rangeStart + (i / Math.max(1, total - 1)) * Math.max(0.03, duration - 0.04)
        )
      );
      await seekVideoEl(vid, t);
      const c = document.createElement("canvas");
      c.width = fw;
      c.height = fh;
      const ctx = c.getContext("2d");
      if (ctx && vid.readyState >= 2) ctx.drawImage(vid, 0, 0, fw, fh);
      frames.push(c);
      opts.onProgress(Math.round(((i + 1) / total) * 100));
      if (i % 3 === 0) {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }

    frames.reverse();
    return { frames, fps, duration, rangeStart, rangeEnd };
  } finally {
    vid.pause();
    vid.removeAttribute("src");
    vid.load();
    vid.remove();
    URL.revokeObjectURL(url);
  }
}

/** Encodes a stereo/mono AudioBuffer into a standard 16-bit PCM WAV File. */
export function audioBufferToWavFile(buffer: AudioBuffer, filename = "mix.wav"): File {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = numChannels > 1 ? buffer.getChannelData(1) : ch0;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i]));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    offset += 2;
    if (numChannels > 1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
      offset += 2;
    }
  }

  return new File([ab], filename, { type: "audio/wav" });
}

/**
 * Mixes all timeline audio clips and video-track audio into a single stereo
 * 48 kHz AudioBuffer via OfflineAudioContext (honoring speed, reverse, volume,
 * trimStart, fadeIn, and fadeOut).
 */
export async function mixTimelineAudio(
  project: EditorProject,
  audioBuffers: Map<string, AudioBuffer>,
  durationSec: number,
  rangeStartSec = 0
): Promise<{ buffer: AudioBuffer; hasAudibleClips: boolean }> {
  const sampleRate = 48000;
  const totalSamples = Math.max(sampleRate, Math.ceil(durationSec * sampleRate));
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  const offline = new OfflineCtx(2, totalSamples, sampleRate);
  let hasAudibleClips = false;

  const reversedCache = new Map<string, AudioBuffer>();
  const mutedLanes = new Set(project.mutedLanes ?? []);
  const hiddenLanes = new Set(project.hiddenLanes ?? []);
  const rangeEndSec = rangeStartSec + durationSec;

  for (const clip of project.clips) {
    if (
      clip.track === "text" ||
      clip.track === "effect" ||
      clip.disabled ||
      clip.isFreezeFrame ||
      !clip.mediaId ||
      clip.muted ||
      clip.volume <= 0.001
    )
      continue;
    const lane = getClipLane(clip);
    if (mutedLanes.has(lane) || hiddenLanes.has(lane)) continue;

    const baseBuf = audioBuffers.get(clip.mediaId);
    if (!baseBuf) continue;

    let buf = baseBuf;
    if (clip.reversed && !isNativeReversedClip(clip)) {
      let rev = reversedCache.get(clip.mediaId);
      if (!rev) {
        rev = reverseAudioBuffer(baseBuf);
        reversedCache.set(clip.mediaId, rev);
      }
      buf = rev;
    }

    const clipEnd = clip.start + clip.duration;
    if (clipEnd <= rangeStartSec || clip.start >= rangeEndSec) continue;

    const src = offline.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clip.speed || 1;

    const gain = offline.createGain();
    const vol = Math.max(0, Math.min(1.5, clip.volume));
    const alreadyInto = Math.max(0, rangeStartSec - clip.start);
    const outStart = Math.max(0, clip.start - rangeStartSec);
    const outEnd = Math.min(durationSec, clipEnd - rangeStartSec);
    if (outEnd <= outStart) continue;

    if (clip.fadeIn > 0.01 && alreadyInto < clip.fadeIn) {
      const startVol = vol * Math.max(0.0001, alreadyInto / clip.fadeIn);
      gain.gain.setValueAtTime(startVol, outStart);
      gain.gain.linearRampToValueAtTime(vol, Math.min(outEnd, outStart + (clip.fadeIn - alreadyInto)));
    } else {
      gain.gain.setValueAtTime(vol, outStart);
    }

    if (clip.fadeOut > 0.01) {
      const fadeStart = Math.max(outStart, outEnd - clip.fadeOut);
      gain.gain.setValueAtTime(vol, fadeStart);
      gain.gain.linearRampToValueAtTime(0.0001, outEnd);
    }

    src.connect(gain);
    gain.connect(offline.destination);

    const offsetInSource = getAudioClipSourceOffset(clip, buf.duration, alreadyInto);
    const sourceDurNeeded = Math.max(0.05, (outEnd - outStart) * (clip.speed || 1));
    src.start(outStart, offsetInSource, Math.min(buf.duration - offsetInSource, sourceDurNeeded));
    hasAudibleClips = true;
  }

  const rendered = await offline.startRendering();
  return { buffer: rendered, hasAudibleClips };
}

export interface EditorExportResult {
  blob: Blob;
  audioReport: Mp4AudioReport;
  engine: string;
  resolution: string;
}

/**
 * Exports the full EditorProject (or In/Out range) frame-by-frame to H.264 + AAC MP4 with
 * validated audible audio (using the exact Safari iOS 26 ASC + sample timestamp fix &
 * validateMp4Audio verification as Visuales).
 */
export async function exportEditorProjectToMp4(opts: {
  project: EditorProject;
  sources: LoadedVisualSources;
  audioBuffers: Map<string, AudioBuffer>;
  mediaBlobs?: Map<string, Blob>;
  resolution?: "720p" | "1080p" | "4k";
  fps?: 30;
  rangeStartSec?: number;
  rangeEndSec?: number;
  onProgress: (pct: number, stage: string) => void;
  signal?: AbortSignal;
}): Promise<EditorExportResult> {
  const { project, sources, audioBuffers, mediaBlobs, onProgress, signal } = opts;
  const fullDuration = getProjectDuration(project.clips);
  const rangeStart = Math.max(0, Math.min(fullDuration, opts.rangeStartSec ?? 0));
  const rangeEnd = Math.max(
    rangeStart,
    Math.min(fullDuration, opts.rangeEndSec ?? fullDuration)
  );
  const durationSec = rangeEnd - rangeStart;
  if (durationSec < 0.25) {
    throw new Error("Añade al menos un vídeo, foto o audio antes de exportar.");
  }

  if (mediaBlobs) {
    for (const clip of project.clips) {
      if (
        clip.track === "video" &&
        !clip.disabled &&
        clip.mediaId &&
        !clip.muted &&
        clip.volume > 0.001 &&
        !audioBuffers.has(clip.mediaId)
      ) {
        const blob = mediaBlobs.get(clip.mediaId);
        if (blob) {
          onProgress(2, "Extrayendo audio del vídeo…");
          const decoded = await decodeBlobToAudioBuffer(blob).catch(() => null);
          if (decoded) audioBuffers.set(clip.mediaId, decoded);
        }
      }
    }
  }

  const baseDims = ASPECT_DIMENSIONS[project.aspectRatio];
  const scale = opts.resolution === "720p" ? 720 / 1080 : opts.resolution === "4k" ? 2 : 1;
  // H.264 requires even dimensions
  const width = Math.floor((baseDims.w * scale) / 2) * 2;
  const height = Math.floor((baseDims.h * scale) / 2) * 2;
  const fps = opts.fps ?? 30;

  onProgress(4, "Mezclando audio de la línea de tiempo…");
  const { buffer: mixedAudio, hasAudibleClips } = await mixTimelineAudio(
    project,
    audioBuffers,
    durationSec,
    rangeStart
  );
  if (signal?.aborted) throw new DOMException("Exportación cancelada", "AbortError");

  if (!hasAudibleClips) {
    const ch0 = mixedAudio.getChannelData(0);
    const ch1 = mixedAudio.getChannelData(1);
    for (let i = 0; i < Math.min(ch0.length, 48000); i += 100) {
      ch0[i] = 0.00001;
      ch1[i] = 0.00001;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo inicializar el lienzo de exportación");

  const hiddenLanes = new Set(project.hiddenLanes ?? []);

  // Sync ALL overlapping video clips (multi-track V1, V2, V3...) AND person-mask custom videos at exact timestamp
  async function syncVideosForFrame(t: number): Promise<void> {
    for (const clip of project.clips) {
      if (clip.disabled || t < clip.start || t >= clip.start + clip.duration) continue;
      if (hiddenLanes.has(getClipLane(clip))) continue;

      if (
        clip.track === "video" &&
        clip.mediaId &&
        (!clip.reversed || isNativeReversedClip(clip))
      ) {
        const vid = sources.clipVideos?.get(clip.id) ?? sources.videos.get(clip.mediaId);
        if (!vid) continue;
        if (clip.isFreezeFrame) {
          await seekVideoEl(vid, clip.trimStart);
        } else {
          const u = clip.duration > 0.001 ? (t - clip.start) / clip.duration : 0;
          const curved = evalSpeedCurveProgress(clip.speedCurve, u);
          const srcTime = clip.trimStart + curved * clip.duration * (clip.speed || 1);
          await seekVideoEl(vid, srcTime);
        }
      } else if (
        clip.track === "effect" &&
        clip.effect === "person-mask" &&
        clip.personMaskFill === "media" &&
        clip.personMaskMediaId
      ) {
        const maskVid = sources.videos.get(clip.personMaskMediaId);
        if (maskVid && maskVid.duration > 0.05) {
          const targetT = Math.max(0, t - clip.start) % maskVid.duration;
          await seekVideoEl(maskVid, targetT);
        }
      }
    }
  }

  // Primary path: WebCodecs H.264 + AAC + mp4-muxer (async per-frame video seek + instant cancel)
  const canWebCodecs =
    typeof VideoEncoder !== "undefined" &&
    typeof VideoFrame !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof AudioData !== "undefined";

  if (canWebCodecs) {
    try {
      const blob = await encodeWithWebCodecsAsync({
        canvas,
        ctx,
        project,
        sources,
        mixedAudio,
        durationSec,
        rangeStart,
        fps,
        syncVideosForFrame,
        onProgress,
        signal,
      });
      const audioReport = inspectMp4Audio(new Uint8Array(await blob.arrayBuffer()));
      const audioIssues = validateMp4Audio(
        audioReport,
        {
          sampleRate: mixedAudio.sampleRate,
          channels: Math.min(2, mixedAudio.numberOfChannels),
          durationSec,
        },
        false
      );
      if (audioIssues.length === 0) {
        onProgress(100, "MP4 listo");
        return {
          blob,
          audioReport,
          engine: "webcodecs",
          resolution: `${width}×${height}`,
        };
      }
      console.warn("[EditorExport] WebCodecs audio rechazado, saltando a respaldo:", audioIssues);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw err;
      // Fall through to battle-tested exportAlwaysMp4 (MediaRecorder / FFmpeg.wasm)
    }
  }

  // Fallback path: reuse Visuales' battle-tested exportAlwaysMp4 (con seek de vídeos activo)
  if (signal?.aborted) throw new DOMException("Exportación cancelada", "AbortError");
  const wavFile = audioBufferToWavFile(mixedAudio, "editor_mix.wav");
  const dummyAudio = document.createElement("audio");
  dummyAudio.src = URL.createObjectURL(wavFile);
  let lastRealtimeSeekMs = 0;
  try {
    const res = await exportAlwaysMp4(
      {
        canvas,
        audioFile: wavFile,
        startOffset: 0,
        clipDuration: durationSec,
        fps,
        needsFft: false,
        renderFrame: async (elapsedSec) => {
          if (signal?.aborted) {
            throw new DOMException("Exportación cancelada", "AbortError");
          }
          const timelineT = rangeStart + elapsedSec;
          const now = performance.now();
          if (now - lastRealtimeSeekMs >= 28) {
            lastRealtimeSeekMs = now;
            await syncVideosForFrame(timelineT);
          }
          renderEditorFrame(ctx, project, sources, timelineT);
        },
        onProgress: (p, st) => onProgress(Math.max(10, p), st),
      },
      dummyAudio,
      async () => new MediaStream()
    );
    return {
      blob: res.blob,
      audioReport: res.audio,
      engine: res.engine,
      resolution: `${width}×${height}`,
    };
  } finally {
    URL.revokeObjectURL(dummyAudio.src);
  }
}

async function encodeWithWebCodecsAsync(opts: {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  project: EditorProject;
  sources: LoadedVisualSources;
  mixedAudio: AudioBuffer;
  durationSec: number;
  rangeStart: number;
  fps: number;
  syncVideosForFrame: (t: number) => Promise<void>;
  onProgress: (pct: number, stage: string) => void;
  signal?: AbortSignal;
}): Promise<Blob> {
  const {
    canvas,
    ctx,
    project,
    sources,
    mixedAudio,
    durationSec,
    rangeStart,
    fps,
    syncVideosForFrame,
    onProgress,
    signal,
  } = opts;

  const sampleRate = mixedAudio.sampleRate;
  const numChannels = Math.min(2, mixedAudio.numberOfChannels);
  const maxDim = Math.max(canvas.width, canvas.height);
  const videoBitrate = maxDim >= 2160 ? 12_000_000 : maxDim >= 1080 ? 5_000_000 : 2_800_000;
  // Incluye H.264 Level 5.1/5.0/4.2 para soportar 4K@30 sin fallar
  const codecs = [
    "avc1.640033",
    "avc1.640032",
    "avc1.64002a",
    "avc1.640028",
    "avc1.4d0028",
    "avc1.420028",
    "avc1.42001f",
  ];

  let chosenVideoCodec: string | null = null;
  for (const codec of codecs) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec,
        width: canvas.width,
        height: canvas.height,
        bitrate: videoBitrate,
        framerate: fps,
      });
      if (sup.supported) {
        chosenVideoCodec = codec;
        break;
      }
    } catch {
      // try next
    }
  }
  if (!chosenVideoCodec) throw new Error("Codec H.264 no soportado");

  // Probar configuración AAC con formato explícito 'aac' (Safari iOS 26+) y fallback estándar
  const audioCandidates: AudioEncoderConfig[] = [
    {
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: numChannels,
      bitrate: 192_000,
      aac: { format: "aac" },
    } as AudioEncoderConfig,
    {
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: numChannels,
      bitrate: 192_000,
    },
  ];
  let chosenAudioCfg: AudioEncoderConfig | null = null;
  for (const cfg of audioCandidates) {
    const sup = await AudioEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
    if (sup.supported) {
      chosenAudioCfg = cfg;
      break;
    }
  }
  if (!chosenAudioCfg) throw new Error("AudioEncoder AAC no soportado");

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
    video: { codec: "avc", width: canvas.width, height: canvas.height },
    audio: { codec: "aac", sampleRate, numberOfChannels: numChannels },
  });

  let encoderErr: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderErr = e instanceof Error ? e : new Error(String(e));
    },
  });

  const syntheticAsc = buildAacAsc(sampleRate, numChannels);
  const ascArrayBuffer = syntheticAsc.buffer.slice(
    syntheticAsc.byteOffset,
    syntheticAsc.byteOffset + syntheticAsc.byteLength
  );
  const AAC_FRAME_SAMPLES = 1024;
  let audioMetaSent = false;
  let audioChunks = 0;
  let audioSamplePos = 0;

  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      const raw = new Uint8Array(chunk.byteLength);
      chunk.copyTo(raw);
      const stripped = stripAdtsHeader(raw);
      if (stripped.byteLength === 0) return;

      // Parche Safari/iOS 26 (WebKit #302253): derivar timestamps por posición real de muestras
      const timestampUs = Math.round((audioSamplePos / sampleRate) * 1_000_000);
      const durationUs = Math.round((AAC_FRAME_SAMPLES / sampleRate) * 1_000_000);
      audioSamplePos += AAC_FRAME_SAMPLES;
      audioChunks++;

      const safeMeta: EncodedAudioChunkMetadata | undefined = !audioMetaSent
        ? {
            ...(meta ?? {}),
            decoderConfig: {
              codec: "mp4a.40.2",
              sampleRate,
              numberOfChannels: numChannels,
              description: ascArrayBuffer,
            },
          }
        : undefined;
      audioMetaSent = true;
      muxer.addAudioChunkRaw(stripped, "key", timestampUs, durationUs, safeMeta);
    },
    error: (e) => {
      encoderErr = e instanceof Error ? e : new Error(String(e));
    },
  });

  videoEncoder.configure({
    codec: chosenVideoCodec,
    width: canvas.width,
    height: canvas.height,
    bitrate: videoBitrate,
    framerate: fps,
  });
  audioEncoder.configure(chosenAudioCfg);

  try {
    // 1. Encode audio frames
    onProgress(10, "Codificando audio AAC…");
    const totalSamples = Math.min(mixedAudio.length, Math.ceil(durationSec * sampleRate));
    const chunkSize = 1024;
    for (let off = 0; off < totalSamples; off += chunkSize) {
      if (signal?.aborted) throw new DOMException("Exportación cancelada", "AbortError");
      if (encoderErr) throw encoderErr;
      const count = Math.min(chunkSize, totalSamples - off);
      const planar = new Float32Array(count * numChannels);
      for (let ch = 0; ch < numChannels; ch++) {
        planar.set(mixedAudio.getChannelData(ch).subarray(off, off + count), ch * count);
      }
      const ad = new AudioData({
        format: "f32-planar",
        sampleRate,
        numberOfFrames: count,
        numberOfChannels: numChannels,
        timestamp: Math.round((off / sampleRate) * 1_000_000),
        data: planar,
      });
      audioEncoder.encode(ad);
      ad.close();
      while (audioEncoder.encodeQueueSize >= 16) {
        if (encoderErr) throw encoderErr;
        await new Promise<void>((r) => setTimeout(r, 4));
      }
    }

    // 2. Encode video frames
    const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
    const frameDurUs = Math.round((1 / fps) * 1_000_000);
    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) throw new DOMException("Exportación cancelada", "AbortError");
      if (encoderErr) throw encoderErr;

      const elapsed = f / fps;
      const timelineT = rangeStart + elapsed;
      await syncVideosForFrame(timelineT);
      renderEditorFrame(ctx, project, sources, timelineT);

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(elapsed * 1_000_000),
        duration: frameDurUs,
      });
      videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
      frame.close();

      while (videoEncoder.encodeQueueSize >= 4) {
        if (encoderErr) throw encoderErr;
        await new Promise<void>((r) => setTimeout(r, 6));
      }

      if (f % 4 === 0 || f === totalFrames - 1) {
        const pct = 15 + Math.round(((f + 1) / totalFrames) * 80);
        onProgress(pct, `Exportando fotograma ${f + 1} / ${totalFrames}…`);
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }

    await Promise.all([videoEncoder.flush(), audioEncoder.flush()]);
    if (encoderErr) throw encoderErr;
    if (audioChunks === 0) throw new Error("Sin muestras AAC generadas");

    muxer.finalize();
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    try {
      if (videoEncoder.state !== "closed") videoEncoder.close();
    } catch {
      // ignore
    }
    try {
      if (audioEncoder.state !== "closed") audioEncoder.close();
    } catch {
      // ignore
    }
  }
}
