import { ArrayBufferTarget, Muxer } from "mp4-muxer";

const DEFAULT_FPS = 30;
const AUDIO_BITRATE = 192_000;
const FFMPEG_CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";
/** Muestras PCM por access unit AAC-LC. */
const AAC_FRAME_SAMPLES = 1024;

export interface StereoFrameWindow {
  l: Float32Array;
  r: Float32Array;
}

export interface ExportMp4Options {
  canvas: HTMLCanvasElement;
  audioFile: File;
  predecodedAudioBuffer?: AudioBuffer | null;
  startOffset: number;
  clipDuration: number;
  fps?: 30 | 60;
  videoBitrate?: number;
  needsFft?: boolean;
  needsStereo?: boolean;
  signal?: AbortSignal;
  renderFrame: (
    elapsedSec: number,
    customBins?: Uint8Array,
    customTimeDomain?: Float32Array,
    customStereo?: StereoFrameWindow,
    customSpectrum?: Float32Array
  ) => void | Promise<void>;
  onProgress: (percent: number, stage: string) => void;
}

export type ExportEngine =
  | "webcodecs"
  | "webcodecs-video+ffmpeg-audio"
  | "mediarecorder-mp4"
  | "ffmpeg-wasm";

export interface Mp4AudioReport {
  ok: boolean;
  reasons: string[];
  sampleRate: number | null;
  channels: number | null;
  ascSampleRate: number | null;
  ascChannels: number | null;
  ascObjectType: number | null;
  sampleCount: number;
  audioBytes: number;
  trackDurationSec: number | null;
  fragmented: boolean;
}

export interface ExportMp4Result {
  blob: Blob;
  engine: ExportEngine;
  audio: Mp4AudioReport;
  /** Fallos de los motores anteriores si se llegó a un respaldo. */
  attempts: string[];
}

/** Error que no tiene sentido reintentar con otro motor (p. ej. fuente en silencio). */
class FatalExportError extends Error {}

export class ExportAbortError extends FatalExportError {
  constructor() {
    super("Exportación cancelada");
    this.name = "ExportAbortError";
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ExportAbortError();
}

/** Timeout + cancelación para cualquier await que pueda colgar (decode, flush, ffmpeg...). */
async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
  signal?: AbortSignal
): Promise<T> {
  throwIfAborted(signal);
  let timer = 0;
  let onAbort: (() => void) | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error(`${label}: sin respuesta en ${Math.round(ms / 1000)} s`)),
          ms
        );
        if (signal) {
          onAbort = () => reject(new ExportAbortError());
          signal.addEventListener("abort", onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Scheduler único para grabación en tiempo real.
 * Antes tick se registraba en RAF *y* en setInterval(250ms) y cada tick
 * creaba otra cadena RAF: a los 30 s había ~121 cadenas renderizando
 * 1080x1920. Aquí el interval solo actúa de watchdog si RAF se detiene
 * (segundo plano) y nunca hay más de un tick pendiente; además se capa
 * el render a los fps pedidos.
 */
function createSingleScheduler(fps: number, tick: () => boolean) {
  let rafId = 0;
  let intervalId = 0;
  let pending = false;
  let stopped = false;
  let lastRunMs = 0;
  const minGapMs = 1000 / Math.max(1, fps);
  const run = () => {
    pending = false;
    if (stopped) return;
    const now = performance.now();
    if (now - lastRunMs < minGapMs - 1) {
      schedule();
      return;
    }
    lastRunMs = now;
    if (tick()) schedule();
  };
  const schedule = () => {
    if (stopped || pending) return;
    pending = true;
    rafId = requestAnimationFrame(run);
  };
  return {
    start() {
      schedule();
      intervalId = window.setInterval(() => {
        // Watchdog: solo si RAF lleva >300 ms sin correr (pestaña oculta).
        if (!stopped && performance.now() - lastRunMs > 300) {
          pending = false;
          run();
        }
      }, 250);
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(rafId);
      window.clearInterval(intervalId);
    },
  };
}

// ---------------------------------------------------------------------------
// AudioSpecificConfig (ASC) propio: NO confiar en decoderConfig.description
// ---------------------------------------------------------------------------
// Safari 26 (iOS) estrenó AudioEncoder, pero su AAC devuelve una
// `description` incorrecta: un ES_Descriptor completo (~39 bytes) en vez del
// AudioSpecificConfig de 2 bytes. mp4-muxer lo envuelve tal cual dentro del
// esds y los reproductores leen cosas como "22050 Hz, 0 canales" y descartan
// la pista: MP4 con cajas mp4a/soun presentes pero sin audio audible
// (WebKit 302253; workaround equivalente en Mediabunny >= 1.61.6).
// Como nosotros fijamos la configuración (AAC-LC, sampleRate, canales),
// sintetizamos el ASC y lo usamos siempre, en todos los navegadores.

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000,
  11025, 8000, 7350,
];

export function buildAacAsc(sampleRate: number, channels: number): Uint8Array {
  const objectType = 2; // AAC-LC
  const srIndex = AAC_SAMPLE_RATES.indexOf(sampleRate);
  if (srIndex >= 0) {
    const bits = (objectType << 11) | (srIndex << 7) | (channels << 3);
    return new Uint8Array([(bits >> 8) & 0xff, bits & 0xff]);
  }
  // samplingFrequencyIndex = 0xF -> frecuencia explícita de 24 bits.
  const bits =
    (objectType << 27) | (0xf << 23) | ((sampleRate & 0xffffff) << 0);
  const head = new Uint8Array([
    (bits >>> 24) & 0xff,
    (bits >>> 16) & 0xff,
    (bits >>> 8) & 0xff,
    bits & 0xff,
  ]);
  // channelConfiguration (4 bits) + GASpecificConfig mínimo (3 bits a 0),
  // empaquetado tras los 32 bits anteriores: total 39 bits -> 5 bytes.
  const out = new Uint8Array(5);
  out.set(head, 0);
  out[4] = (channels & 0xf) << 4;
  return out;
}

export function parseAacAsc(
  bytes: Uint8Array
): { objectType: number; sampleRate: number; channels: number } | null {
  if (bytes.length < 2) return null;
  let pos = 0;
  const read = (n: number): number => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = bytes[pos >> 3];
      if (byte === undefined) return -1;
      v = (v << 1) | ((byte >> (7 - (pos & 7))) & 1);
      pos++;
    }
    return v;
  };
  let objectType = read(5);
  if (objectType === 31) objectType = 32 + read(6);
  const srIndex = read(4);
  const sampleRate =
    srIndex === 0xf ? read(24) : (AAC_SAMPLE_RATES[srIndex] ?? -1);
  const channels = read(4);
  if (objectType < 0 || sampleRate <= 0 || channels < 0) return null;
  return { objectType, sampleRate, channels };
}

/**
 * WebKit puede entregar los paquetes AAC con cabecera ADTS aunque se pida
 * formato crudo; dentro de un MP4 eso se reproduce como silencio en el
 * decodificador estricto de Apple. Si hay syncword ADTS, se retira la
 * cabecera (7 bytes, 9 si lleva CRC) y queda el access unit crudo.
 */
export function stripAdtsHeader(data: Uint8Array): Uint8Array {
  if (data.length < 9) return data;
  const isAdts =
    data[0] === 0xff && (data[1] & 0xf6) === 0xf0 && (data[2] & 0xc0) !== 0xc0;
  if (!isAdts) return data;
  const protectionAbsent = data[1] & 0x01;
  const headerLen = protectionAbsent ? 7 : 9;
  const frameLength = ((data[3] & 0x03) << 11) | (data[4] << 3) | (data[5] >> 5);
  if (frameLength <= headerLen || frameLength > data.length) return data;
  return data.subarray(headerLen, frameLength);
}

// ---------------------------------------------------------------------------
// Inspección profunda del MP4: cajas, esds/ASC, nº de muestras y duración
// ---------------------------------------------------------------------------
// Sustituye a la antigua comprobación "existen los bytes mp4a y soun", que
// daba por bueno un MP4 cuya pista los reproductores descartan.

interface BoxInfo {
  type: string;
  start: number; // inicio de la caja (incluye cabecera)
  headerSize: number;
  end: number;
}

function readBoxes(bytes: Uint8Array, start: number, end: number): BoxInfo[] {
  const boxes: BoxInfo[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos);
    const type = String.fromCharCode(
      bytes[pos + 4],
      bytes[pos + 5],
      bytes[pos + 6],
      bytes[pos + 7]
    );
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = Number(view.getBigUint64(pos + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end + 8) break;
    boxes.push({ type, start: pos, headerSize, end: Math.min(pos + size, end) });
    pos += size;
  }
  return boxes;
}

function findChild(
  bytes: Uint8Array,
  parent: BoxInfo,
  type: string
): BoxInfo | null {
  const children = readBoxes(bytes, parent.start + parent.headerSize, parent.end);
  return children.find((b) => b.type === type) ?? null;
}

/** Extrae el AudioSpecificConfig del DecoderSpecificInfo (tag 0x05) del esds. */
function ascFromEsds(bytes: Uint8Array, esds: BoxInfo): Uint8Array | null {
  let pos = esds.start + esds.headerSize + 4; // version/flags
  const end = esds.end;
  const readDescriptor = (
    p: number
  ): { tag: number; payloadStart: number; payloadEnd: number } | null => {
    if (p >= end) return null;
    const tag = bytes[p];
    let q = p + 1;
    let length = 0;
    for (let i = 0; i < 4 && q < end; i++) {
      const b = bytes[q++];
      length = (length << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return { tag, payloadStart: q, payloadEnd: Math.min(q + length, end) };
  };
  const walk = (p: number, limit: number): Uint8Array | null => {
    while (p < limit) {
      const d = readDescriptor(p);
      if (!d) return null;
      if (d.tag === 0x05) {
        return bytes.subarray(d.payloadStart, d.payloadEnd);
      }
      if (d.tag === 0x03) {
        // ES_Descriptor: ES_ID(2) + flags(1) [+ campos según flags]
        let inner = d.payloadStart + 3;
        const flags = bytes[d.payloadStart + 2] ?? 0;
        if (flags & 0x80) inner += 2;
        if (flags & 0x40) inner += 1 + (bytes[inner] ?? 0);
        if (flags & 0x20) inner += 2;
        const found = walk(inner, d.payloadEnd);
        if (found) return found;
      } else if (d.tag === 0x04) {
        // DecoderConfigDescriptor: 13 bytes fijos antes de los anidados.
        const found = walk(d.payloadStart + 13, d.payloadEnd);
        if (found) return found;
      }
      p = d.payloadEnd;
    }
    return null;
  };
  return walk(pos, end);
}

export function inspectMp4Audio(bytes: Uint8Array): Mp4AudioReport {
  const report: Mp4AudioReport = {
    ok: false,
    reasons: [],
    sampleRate: null,
    channels: null,
    ascSampleRate: null,
    ascChannels: null,
    ascObjectType: null,
    sampleCount: 0,
    audioBytes: 0,
    trackDurationSec: null,
    fragmented: false,
  };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = readBoxes(bytes, 0, bytes.length);
  report.fragmented = top.some((b) => b.type === "moof");
  const moov = top.find((b) => b.type === "moov");
  if (!moov) {
    report.reasons.push("sin caja moov");
    return report;
  }
  const traks = readBoxes(bytes, moov.start + moov.headerSize, moov.end).filter(
    (b) => b.type === "trak"
  );
  for (const trak of traks) {
    const mdia = findChild(bytes, trak, "mdia");
    if (!mdia) continue;
    const hdlr = findChild(bytes, mdia, "hdlr");
    if (!hdlr) continue;
    const handler = String.fromCharCode(
      bytes[hdlr.start + hdlr.headerSize + 8],
      bytes[hdlr.start + hdlr.headerSize + 9],
      bytes[hdlr.start + hdlr.headerSize + 10],
      bytes[hdlr.start + hdlr.headerSize + 11]
    );
    if (handler !== "soun") continue;

    const mdhd = findChild(bytes, mdia, "mdhd");
    if (mdhd) {
      const p = mdhd.start + mdhd.headerSize;
      const version = bytes[p];
      const timescale =
        version === 1 ? view.getUint32(p + 20) : view.getUint32(p + 12);
      const duration =
        version === 1
          ? Number(view.getBigUint64(p + 24))
          : view.getUint32(p + 16);
      if (timescale > 0 && duration > 0) {
        report.trackDurationSec = duration / timescale;
      }
    }

    const minf = findChild(bytes, mdia, "minf");
    const stbl = minf ? findChild(bytes, minf, "stbl") : null;
    if (!stbl) {
      report.reasons.push("pista soun sin stbl");
      return report;
    }
    const stsd = findChild(bytes, stbl, "stsd");
    const entry = stsd
      ? readBoxes(bytes, stsd.start + stsd.headerSize + 8, stsd.end)[0]
      : undefined;
    if (!entry || entry.type !== "mp4a") {
      report.reasons.push(
        `sample entry de audio no es mp4a (${entry?.type ?? "ninguno"})`
      );
      return report;
    }
    const ep = entry.start + entry.headerSize;
    const entryVersion = view.getUint16(ep + 8);
    report.channels = view.getUint16(ep + 16);
    report.sampleRate = view.getUint32(ep + 24) / 65536;
    // Hijos del mp4a: tras 28 bytes (v0) o 44 (v1 QuickTime).
    const childStart = ep + (entryVersion === 1 ? 44 : 28);
    let esds = readBoxes(bytes, childStart, entry.end).find(
      (b) => b.type === "esds"
    );
    if (!esds) {
      // Respaldo: buscar la caja esds dentro del propio sample entry.
      esds = readBoxes(bytes, ep + 28, entry.end).find((b) => b.type === "esds");
    }
    if (!esds) {
      report.reasons.push("mp4a sin caja esds");
      return report;
    }
    const asc = ascFromEsds(bytes, esds);
    if (!asc || asc.length === 0) {
      report.reasons.push("esds sin AudioSpecificConfig");
      return report;
    }
    const parsed = parseAacAsc(asc);
    if (!parsed) {
      report.reasons.push(
        `AudioSpecificConfig ilegible (${asc.length} bytes: ${[...asc.slice(0, 8)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join(" ")})`
      );
      return report;
    }
    report.ascObjectType = parsed.objectType;
    report.ascSampleRate = parsed.sampleRate;
    report.ascChannels = parsed.channels;

    const stsz = findChild(bytes, stbl, "stsz");
    if (stsz) {
      const p = stsz.start + stsz.headerSize;
      const sampleSize = view.getUint32(p + 4);
      report.sampleCount = view.getUint32(p + 8);
      if (sampleSize > 0) {
        report.audioBytes = sampleSize * report.sampleCount;
      } else {
        for (let i = 0; i < report.sampleCount; i++) {
          const off = p + 12 + i * 4;
          if (off + 4 > stsz.end) break;
          report.audioBytes += view.getUint32(off);
        }
      }
    }
    report.ok = true;
    return report;
  }
  report.reasons.push("sin pista de audio (hdlr soun)");
  return report;
}

export function validateMp4Audio(
  report: Mp4AudioReport,
  expected: { sampleRate?: number; channels?: number; durationSec: number },
  strict: boolean
): string[] {
  const reasons = [...report.reasons];
  if (!report.ok) return reasons;
  if (report.ascObjectType !== 2) {
    reasons.push(`ASC objectType ${report.ascObjectType} (esperado 2 AAC-LC)`);
  }
  if (!report.ascChannels || report.ascChannels < 1) {
    reasons.push(`ASC con ${report.ascChannels} canales`);
  }
  if (expected.channels && report.ascChannels !== expected.channels) {
    reasons.push(
      `ASC ${report.ascChannels} canales, esperados ${expected.channels}`
    );
  }
  if (
    expected.sampleRate &&
    report.ascSampleRate &&
    Math.abs(report.ascSampleRate - expected.sampleRate) > 1
  ) {
    reasons.push(
      `ASC ${report.ascSampleRate} Hz, esperados ${expected.sampleRate} Hz`
    );
  }
  if (!report.fragmented) {
    const sr = report.ascSampleRate || expected.sampleRate || 48000;
    const expectedSamples = (expected.durationSec * sr) / AAC_FRAME_SAMPLES;
    if (report.sampleCount < Math.max(10, expectedSamples * 0.7)) {
      reasons.push(
        `solo ${report.sampleCount} muestras AAC para ${expected.durationSec.toFixed(1)} s`
      );
    }
    if (report.audioBytes < expected.durationSec * 4000) {
      reasons.push(
        `pista AAC de solo ${report.audioBytes} bytes para ${expected.durationSec.toFixed(1)} s`
      );
    }
    if (
      strict &&
      report.trackDurationSec !== null &&
      Math.abs(report.trackDurationSec - expected.durationSec) >
        Math.max(1.5, expected.durationSec * 0.25)
    ) {
      reasons.push(
        `duración de pista ${report.trackDurationSec.toFixed(2)} s, esperada ${expected.durationSec.toFixed(2)} s`
      );
    }
  }
  return reasons;
}

async function assertMp4Audio(
  blob: Blob,
  expected: { sampleRate?: number; channels?: number; durationSec: number },
  strict: boolean,
  engineLabel: string
): Promise<Mp4AudioReport> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const report = inspectMp4Audio(bytes);
  const reasons = validateMp4Audio(report, expected, strict);
  if (reasons.length > 0) {
    throw new Error(
      `${engineLabel}: MP4 sin audio válido (${reasons.join("; ")})`
    );
  }
  return report;
}

/** Compatibilidad: ahora exige pista AAC estructuralmente válida. */
export async function mp4HasAudioTrack(blob: Blob): Promise<boolean> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const report = inspectMp4Audio(bytes);
  return report.ok && (report.ascChannels ?? 0) >= 1;
}
const FFT_N = 256;
const HANN_WINDOW = new Float32Array(FFT_N);
for (let i = 0; i < FFT_N; i++) {
  HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_N - 1)));
}

export const SPECTRUM_FFT_N = 2048;
export const SPECTRUM_BANDS = 64;
const HANN_2048 = new Float32Array(SPECTRUM_FFT_N);
for (let i = 0; i < SPECTRUM_FFT_N; i++) {
  HANN_2048[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (SPECTRUM_FFT_N - 1)));
}

let cachedFfmpegBlobUrls: Promise<{ coreURL: string; wasmURL: string }> | null = null;
async function getCachedFfmpegUrls(): Promise<{ coreURL: string; wasmURL: string }> {
  if (!cachedFfmpegBlobUrls) {
    cachedFfmpegBlobUrls = (async () => {
      const { toBlobURL } = await import("@ffmpeg/util");
      const [coreURL, wasmURL] = await Promise.all([
        toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
        toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
      ]);
      return { coreURL, wasmURL };
    })().catch((err) => {
      cachedFfmpegBlobUrls = null;
      throw err;
    });
  }
  return cachedFfmpegBlobUrls;
}

/** FFT Cooley-Tukey Radix-2 in-place (cero asignaciones por fotograma). */
function runRadix2Fft(re: Float32Array, im: Float32Array, N: number) {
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
}

/**
 * Calcula un espectro de 128 bins (0..255) mediante FFT Radix-2 reutilizando buffers
 * preasignados (cero asignaciones por fotograma).
 */
export function computeFftBinsAtTime(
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

  runRadix2Fft(re, im, N);

  for (let i = 0; i < N >> 1; i++) {
    const mag = Math.hypot(re[i], im[i]) / (N * 0.25);
    const db = 20 * Math.log10(Math.max(mag, 1e-5));
    const norm = Math.max(0, Math.min(1, (db + 65) / 60));
    binsOut[i] = Math.round(norm * 255);
  }
  return binsOut;
}

/**
 * Analizador espectral de alta resolución (2048 muestras -> ~21.5 Hz/bin a 44.1 kHz)
 * con 64 bandas logarítmicas reales entre 40 Hz y 14 kHz (subgraves 808, bombo,
 * caja, voces y platos separados con precisión de estudio).
 */
export function computeHighResSpectrumAtTime(
  monoPcm: Float32Array,
  sampleRate: number,
  timeSec: number,
  re: Float32Array,
  im: Float32Array,
  bandsOut: Float32Array
): Float32Array {
  const N = SPECTRUM_FFT_N;
  const centerIdx = Math.floor(timeSec * sampleRate);
  const startIdx = Math.max(0, Math.min(monoPcm.length - N, centerIdx - (N >> 1)));

  for (let i = 0; i < N; i++) {
    re[i] = (monoPcm[startIdx + i] || 0) * HANN_2048[i];
    im[i] = 0;
  }

  runRadix2Fft(re, im, N);

  const nyqIdx = (N >> 1) - 1;
  const fMin = 40;
  const fMax = Math.min(14000, sampleRate * 0.45);
  const ratio = fMax / fMin;
  const numBands = bandsOut.length;
  const scaleInv = 1 / (N * 0.25);

  for (let b = 0; b < numBands; b++) {
    const t0 = b / numBands;
    const t1 = (b + 1) / numBands;
    const fLo = fMin * Math.pow(ratio, t0);
    const fHi = fMin * Math.pow(ratio, t1);
    const exactLo = (fLo * N) / sampleRate;
    const exactHi = (fHi * N) / sampleRate;

    let mag = 0;
    if (exactHi - exactLo < 1.15) {
      const midF = (exactLo + exactHi) * 0.5;
      const idx0 = Math.max(1, Math.min(nyqIdx, Math.floor(midF)));
      const idx1 = Math.min(nyqIdx, idx0 + 1);
      const frac = midF - Math.floor(midF);
      const m0 = Math.hypot(re[idx0], im[idx0]) * scaleInv;
      const m1 = Math.hypot(re[idx1], im[idx1]) * scaleInv;
      mag = m0 * (1 - frac) + m1 * frac;
    } else {
      const binLo = Math.max(1, Math.min(nyqIdx, Math.floor(exactLo)));
      const binHi = Math.max(binLo, Math.min(nyqIdx, Math.ceil(exactHi)));
      let sumSq = 0;
      let peak = 0;
      const count = binHi - binLo + 1;
      for (let k = binLo; k <= binHi; k++) {
        const mk = Math.hypot(re[k], im[k]) * scaleInv;
        sumSq += mk * mk;
        if (mk > peak) peak = mk;
      }
      const rms = Math.sqrt(sumSq / count);
      mag = rms * 0.42 + peak * 0.58;
    }

    const db = 20 * Math.log10(Math.max(mag, 1e-5));
    const tiltDb = (b / Math.max(1, numBands - 1)) * 5.0;
    const norm = Math.max(0, Math.min(1, (db + tiltDb + 68) / 62));
    bandsOut[b] = norm;
  }

  return bandsOut;
}

interface WebCodecsPlan {
  avcCodec: string;
  /** null en Safari < 26: vídeo por hardware igual, audio por ffmpeg solo-audio. */
  audioConfig: AudioEncoderConfig | null;
  hardware: boolean;
}

async function probeWebCodecsMp4Support(
  width: number,
  height: number,
  sampleRate: number,
  channels: number,
  fps: number,
  videoBitrate: number
): Promise<WebCodecsPlan | null> {
  if (typeof VideoEncoder === "undefined") return null;
  try {
    let audioConfig: AudioEncoderConfig | null = null;
    if (typeof AudioEncoder !== "undefined") {
      const audioConfigs: AudioEncoderConfig[] = [
        {
          codec: "mp4a.40.2",
          sampleRate,
          numberOfChannels: channels,
          bitrate: AUDIO_BITRATE,
          aac: { format: "aac" },
        } as AudioEncoderConfig,
        {
          codec: "mp4a.40.2",
          sampleRate,
          numberOfChannels: channels,
          bitrate: AUDIO_BITRATE,
        },
      ];
      for (const cfg of audioConfigs) {
        try {
          const sup = await AudioEncoder.isConfigSupported(cfg);
          if (sup.supported) {
            audioConfig = cfg;
            break;
          }
        } catch {
          /* probar la siguiente */
        }
      }
    }

    // High Profile (64002a/640028) primero para degradados limpios y texto nítido,
    // con fallback a Main (4d002a/4d0028) si VideoToolbox lo prefiere.
    const codecs =
      fps > 30
        ? ["avc1.64002a", "avc1.4d002a", "avc1.640032", "avc1.640028", "avc1.4d0028"]
        : ["avc1.64002a", "avc1.640028", "avc1.4d0028", "avc1.4d002a", "avc1.420028"];
    // Hardware acelerado en modo calidad/VBR (sin latencyMode: "realtime" que recorta calidad).
    const passes: { hardware: boolean; extra: Partial<VideoEncoderConfig> }[] = [
      {
        hardware: true,
        extra: {
          hardwareAcceleration: "prefer-hardware",
          bitrateMode: "variable",
        } as Partial<VideoEncoderConfig>,
      },
      {
        hardware: true,
        extra: {
          hardwareAcceleration: "prefer-hardware",
        } as Partial<VideoEncoderConfig>,
      },
      { hardware: false, extra: {} },
    ];
    for (const pass of passes) {
      for (const codec of codecs) {
        try {
          const videoSup = await VideoEncoder.isConfigSupported({
            codec,
            width,
            height,
            bitrate: videoBitrate,
            framerate: fps,
            ...pass.extra,
          } as VideoEncoderConfig);
          if (videoSup.supported) {
            return { avcCodec: codec, audioConfig, hardware: pass.hardware };
          }
        } catch {
          /* codec/preferencia no aceptados: probar el siguiente */
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Espera a que la cola del encoder baje, por evento dequeue si existe. */
async function waitEncoderQueue(
  encoder: VideoEncoder | AudioEncoder,
  maxQueue: number,
  label: string,
  signal?: AbortSignal,
  getError?: () => Error | null
): Promise<void> {
  const startMs = performance.now();
  while (encoder.encodeQueueSize >= maxQueue) {
    throwIfAborted(signal);
    const err = getError?.();
    if (err) throw err;
    if (performance.now() - startMs > 15_000) {
      throw new Error(`${label}: cola bloqueada más de 15 s`);
    }
    await new Promise<void>((resolve) => {
      const enc = encoder as unknown as EventTarget;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        enc.removeEventListener?.("dequeue", finish);
        resolve();
      };
      enc.addEventListener?.("dequeue", finish, { once: true });
      window.setTimeout(finish, 50);
    });
  }
}

function clipWindow(
  opts: ExportMp4Options,
  audioDuration: number
): { startOffset: number; actualDuration: number } {
  const startOffset = Math.max(0, Math.min(opts.startOffset, Math.max(0, audioDuration - 0.5)));
  const actualDuration = Math.min(opts.clipDuration, audioDuration - startOffset);
  if (!(actualDuration > 0.1)) {
    throw new FatalExportError(
      "El tramo elegido queda fuera del audio (revisa inicio y duración del clip)"
    );
  }
  return { startOffset, actualDuration };
}


/**
 * Muxa AAC sobre un MP4 solo-vídeo ya codificado (WebCodecs hardware en
 * Safari < 26, sin AudioEncoder): ffmpeg.wasm solo codifica el audio y
 * copia la pista de vídeo (-c:v copy). Sin captura en tiempo real y sin
 * libx264 en WASM, que era lo que tardaba minutos.
 */
async function muxVideoWithFfmpegAudio(
  videoBlob: Blob,
  opts: ExportMp4Options,
  startOffset: number,
  actualDuration: number,
  pctFrom: number,
  pctTo: number
): Promise<{ blob: Blob; audio: Mp4AudioReport }> {
  const { audioFile, onProgress } = opts;
  let ffPct = pctFrom;
  let ffStage = "Uniendo audio AAC (copia de vídeo)...";
  const ffBeat = window.setInterval(() => onProgress(ffPct, ffStage), 250);
  onProgress(ffPct, ffStage);
  const [{ FFmpeg }, { fetchFile }] = await Promise.all([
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
    ffPct = pctFrom + clamped * (pctTo - pctFrom);
    onProgress(ffPct, ffStage);
  });
  const onAbort = () => {
    try { ffmpeg.terminate(); } catch { /* ignorar */ }
  };
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    throwIfAborted(opts.signal);
    await withTimeout(
      (async () => {
        const { coreURL, wasmURL } = await getCachedFfmpegUrls();
        await ffmpeg.load({ coreURL, wasmURL });
      })(),
      60_000,
      "ffmpeg.wasm carga (¿red/CDN?)",
      opts.signal
    );
    const audioExt = audioFile.name.split(".").pop()?.toLowerCase() || "mp3";
    await withTimeout(
      (async () => {
        await ffmpeg.writeFile("input_video.mp4", await fetchFile(videoBlob));
        await ffmpeg.writeFile(`input_audio.${audioExt}`, await fetchFile(audioFile));
      })(),
      60_000,
      "ffmpeg.wasm escritura",
      opts.signal
    );
    const execRet = await withTimeout<number>(
      ffmpeg.exec([
        "-i", "input_video.mp4",
        "-ss", startOffset.toFixed(3),
        "-t", actualDuration.toFixed(3),
        "-i", `input_audio.${audioExt}`,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "192k",
        "-ar", "48000",
        "-ac", "2",
        "-af", "aresample=async=1000:first_pts=0",
        "-t", actualDuration.toFixed(3),
        "-avoid_negative_ts", "make_zero",
        "-movflags", "+faststart",
        "output.mp4",
      ]),
      Math.max(60_000, actualDuration * 4_000),
      "ffmpeg.wasm mux de audio",
      opts.signal
    );
    if (execRet !== 0) {
      throw new Error(
        `ffmpeg.wasm mux de audio falló (${execRet}): ${ffmpegLog.slice(-3).join(" | ") || "sin log"}`
      );
    }
    const mp4Data = await withTimeout(
      ffmpeg.readFile("output.mp4"),
      60_000,
      "ffmpeg.wasm lectura",
      opts.signal
    );
    const bytes =
      mp4Data instanceof Uint8Array
        ? new Uint8Array(mp4Data)
        : new TextEncoder().encode(mp4Data);
    const blob = new Blob([bytes], { type: "video/mp4" });
    const audio = await assertMp4Audio(
      blob,
      { sampleRate: 48000, channels: 2, durationSec: actualDuration },
      false,
      "WebCodecs vídeo + ffmpeg audio"
    );
    return { blob, audio };
  } finally {
    window.clearInterval(ffBeat);
    opts.signal?.removeEventListener("abort", onAbort);
    ffmpeg.terminate();
  }
}

/**
 * Ruta primaria: WebCodecs (H.264 + AAC) + mp4-muxer offline.
 * Saneado frente a los fallos de WebKit/Safari 26:
 *  - description AAC sustituida por nuestro ASC (ver buildAacAsc).
 *  - cabeceras ADTS retiradas si el encoder las mete pese a pedir crudo.
 *  - timestamps de audio derivados de la posición en muestras, nunca de
 *    chunk.timestamp (WebKit puede entregarlos a cero -> línea temporal
 *    basura que Apple reproduce en silencio).
 *  - validación profunda del MP4 final; si no pasa, se cae al respaldo
 *    en vez de entregar un vídeo mudo como si hubiera salido bien.
 */
async function exportWithWebCodecs(
  opts: ExportMp4Options,
  audioBuffer: AudioBuffer,
  plan: WebCodecsPlan,
  fps: number,
  videoBitrate: number
): Promise<{ blob: Blob; audio: Mp4AudioReport; engine: ExportEngine }> {
  const { canvas, needsFft = true, renderFrame, onProgress } = opts;
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const { startOffset, actualDuration } = clipWindow(opts, audioBuffer.duration);
  const totalFrames = Math.ceil(actualDuration * fps);

  const startSample = Math.floor(startOffset * sampleRate);
  const totalSamples = Math.floor(actualDuration * sampleRate);
  const monoSlice = new Float32Array(totalSamples);
  let sourcePeak = 0;
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < totalSamples; i++) {
      const v = (chData[startSample + i] || 0) / numChannels;
      monoSlice[i] += v;
      const a = Math.abs(chData[startSample + i] || 0);
      if (a > sourcePeak) sourcePeak = a;
    }
  }
  if (sourcePeak < 1e-4) {
    throw new FatalExportError(
      "El tramo de audio elegido está en silencio en el archivo original"
    );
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
    // Sin AudioEncoder (Safari < 26) el MP4 sale solo-vídeo y el AAC se
    // muxa después copiando el vídeo ya codificado (sin x264 en WASM).
    ...(plan.audioConfig
      ? {
          audio: {
            codec: "aac" as const,
            numberOfChannels: numChannels,
            sampleRate,
          },
        }
      : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let encoderError: Error | null = null;
  let audioChunkCount = 0;
  let audioSamplePos = 0; // posición derivada, en muestras PCM
  const asc = buildAacAsc(sampleRate, numChannels);
  const audioMeta: EncodedAudioChunkMetadata = {
    decoderConfig: {
      codec: "mp4a.40.2",
      sampleRate,
      numberOfChannels: numChannels,
      description: asc.buffer.slice(
        asc.byteOffset,
        asc.byteOffset + asc.byteLength
      ) as ArrayBuffer,
    },
  };

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addVideoChunk(chunk, meta);
      } catch (e) {
        encoderError = e instanceof Error ? e : new Error(String(e));
      }
    },
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e));
    },
  });
  videoEncoder.configure({
    codec: plan.avcCodec,
    width: canvas.width,
    height: canvas.height,
    bitrate: videoBitrate,
    framerate: fps,
    ...(plan.hardware
      ? { hardwareAcceleration: "prefer-hardware" as const }
      : {}),
  } as VideoEncoderConfig);

  const audioEncoder = plan.audioConfig ? new AudioEncoder({
    output: (chunk) => {
      try {
        const raw = new Uint8Array(chunk.byteLength);
        chunk.copyTo(raw);
        const au = stripAdtsHeader(raw);
        if (au.byteLength === 0) return;
        const timestampUs = Math.round((audioSamplePos / sampleRate) * 1_000_000);
        const durationUs = Math.round(
          (AAC_FRAME_SAMPLES / sampleRate) * 1_000_000
        );
        muxer.addAudioChunkRaw(
          au,
          "key",
          timestampUs,
          durationUs,
          audioChunkCount === 0 ? audioMeta : undefined
        );
        audioSamplePos += AAC_FRAME_SAMPLES;
        audioChunkCount++;
      } catch (e) {
        encoderError = e instanceof Error ? e : new Error(String(e));
      }
    },
      error: (e) => {
        encoderError = e instanceof Error ? e : new Error(String(e));
      },
    })
    : null;
  if (audioEncoder && plan.audioConfig) audioEncoder.configure(plan.audioConfig);

  const chunkFrames = 4096;
  let audioOffset = 0;
  const encodeAudioUpTo = async (upToSample: number) => {
    if (!audioEncoder) return;
    while (audioOffset < Math.min(upToSample, totalSamples)) {
      const offset = audioOffset;
    if (encoderError) throw encoderError;
    const maxAvail = Math.max(0, audioBuffer.length - (startSample + offset));
    const count = Math.min(chunkFrames, totalSamples - offset, maxAvail);
    if (count <= 0) break;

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

      await waitEncoderQueue(audioEncoder, 16, "AudioEncoder", opts.signal, () => encoderError);
      audioOffset += chunkFrames;
    }
  };

  const tdWindow = new Float32Array(FFT_N);
  const stereoL = new Float32Array(64);
  const stereoR = new Float32Array(64);
  const ch0Full = audioBuffer.getChannelData(0);
  const ch1Full = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0Full;
  const fftRe = new Float32Array(FFT_N);
  const fftIm = new Float32Array(FFT_N);
  const fftBins = new Uint8Array(FFT_N >> 1);
  const specRe = needsFft ? new Float32Array(SPECTRUM_FFT_N) : null;
  const specIm = needsFft ? new Float32Array(SPECTRUM_FFT_N) : null;
  const specBands = needsFft ? new Float32Array(SPECTRUM_BANDS) : null;
  const frameDurationUs = Math.round((1 / fps) * 1_000_000);
  let lastYieldMs = performance.now();
  const encodeStartMs = performance.now();

  for (let f = 0; f < totalFrames; f++) {
    if (opts.signal?.aborted) {
      videoEncoder.close();
      audioEncoder?.close();
      throw new ExportAbortError();
    }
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
    const spectrum =
      needsFft && specRe && specIm && specBands
        ? computeHighResSpectrumAtTime(monoSlice, sampleRate, elapsed, specRe, specIm, specBands)
        : undefined;

    let stereoWin: StereoFrameWindow | undefined;
    if (opts.needsStereo) {
      const absCenter = startSample + centerIdx;
      const absStart = Math.max(0, Math.min(ch0Full.length - 64, absCenter - 32));
      for (let i = 0; i < 64; i++) {
        stereoL[i] = ch0Full[absStart + i] || 0;
        stereoR[i] = ch1Full[absStart + i] || 0;
      }
      stereoWin = { l: stereoL, r: stereoR };
    }

    await encodeAudioUpTo(Math.ceil(((f + 1) / fps) * sampleRate) + chunkFrames);
    await renderFrame(elapsed, bins, tdWindow, stereoWin, spectrum);

    const timestampUs = Math.round((f / fps) * 1_000_000);
    const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: frameDurationUs });
    videoEncoder.encode(frame, { keyFrame: f % (fps * 2) === 0 });
    frame.close();

    await waitEncoderQueue(videoEncoder, 10, "VideoEncoder", opts.signal, () => encoderError);

    const nowMs = performance.now();
    if (f === totalFrames - 1 || nowMs - lastYieldMs > 100) {
      const rate = Math.round(((f + 1) / Math.max(0.001, (nowMs - encodeStartMs) / 1000)) * 10) / 10;
      const pctEnd = plan.audioConfig ? 95 : 78;
      onProgress(
        4 + ((f + 1) / totalFrames) * (pctEnd - 4),
        `WebCodecs ${plan.hardware ? "hardware" : "software"} · ${canvas.width}×${canvas.height} · ${fps} FPS · ${rate} f/s`
      );
      if (nowMs - lastYieldMs > 250) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      lastYieldMs = nowMs;
    }
  }

  await encodeAudioUpTo(totalSamples);
  onProgress(plan.audioConfig ? 96 : 79, "Terminando de codificar...");
  await withTimeout(
    Promise.all([
      videoEncoder.flush(),
      ...(audioEncoder ? [audioEncoder.flush()] : []),
    ]),
    30_000,
    "WebCodecs flush",
    opts.signal
  );
  videoEncoder.close();
  audioEncoder?.close();
  if (encoderError) throw encoderError;
  muxer.finalize();
  const videoBlob = new Blob([target.buffer], { type: "video/mp4" });

  if (!plan.audioConfig) {
    const muxed = await muxVideoWithFfmpegAudio(
      videoBlob,
      opts,
      startOffset,
      actualDuration,
      80,
      98
    );
    onProgress(100, "MP4 listo");
    return { ...muxed, engine: "webcodecs-video+ffmpeg-audio" };
  }
  if (audioChunkCount === 0) {
    throw new Error("AudioEncoder no generó muestras AAC");
  }
  onProgress(98, "Uniendo audio y vídeo...");
  const audio = await assertMp4Audio(
    videoBlob,
    { sampleRate, channels: numChannels, durationSec: actualDuration },
    true,
    "WebCodecs"
  );
  onProgress(100, "MP4 listo");
  return { blob: videoBlob, audio, engine: "webcodecs" };
}

/**
 * Respaldo nativo (tiempo real):
 * MediaRecorder de WebKit escribe MP4 H.264+AAC directamente si el stream
 * lleva vídeo del canvas Y audio. Calcula el espectro 2048-FFT y el campo
 * estéreo determinísticamente desde el AudioBuffer.
 */
async function exportWithMediaRecorderMp4(
  opts: ExportMp4Options,
  audioBuffer: AudioBuffer,
  fps: number,
  videoBitrate: number
): Promise<{ blob: Blob; audio: Mp4AudioReport }> {
  const { canvas, needsFft = true, renderFrame, onProgress } = opts;
  if (typeof MediaRecorder === "undefined" || !canvas.captureStream) {
    throw new Error("MediaRecorder/captureStream no disponible");
  }
  const mime = mediaRecorderMp4Mime();
  if (!mime) {
    throw new Error("MediaRecorder no ofrece MP4 con AAC en este navegador");
  }
  const { startOffset, actualDuration } = clipWindow(opts, audioBuffer.duration);
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const startSample = Math.floor(startOffset * sampleRate);
  const totalSamples = Math.floor(actualDuration * sampleRate);
  const monoSlice = new Float32Array(totalSamples);
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < totalSamples; i++) {
      monoSlice[i] += (chData[startSample + i] || 0) / numChannels;
    }
  }
  const ch0Full = audioBuffer.getChannelData(0);
  const ch1Full = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0Full;

  const ctx = new AudioContext();
  try {
    if (ctx.state === "suspended") {
      await withTimeout(ctx.resume(), 5_000, "AudioContext resume", opts.signal).catch(
        (e) => {
          if (e instanceof ExportAbortError) throw e;
          return undefined;
        }
      );
    }
    if (ctx.state !== "running") {
      throw new Error(
        `AudioContext en estado "${ctx.state}"; toca Exportar de nuevo sin salir de la página`
      );
    }
    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    const streamDest = ctx.createMediaStreamDestination();
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    source.connect(streamDest);
    source.connect(silentGain);
    silentGain.connect(ctx.destination);

    const canvasStream = canvas.captureStream(fps);
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...streamDest.stream.getAudioTracks(),
    ]);
    if (combined.getAudioTracks().length === 0) {
      throw new Error("No se pudo crear la pista de audio para grabar");
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      const chunks: BlobPart[] = [];
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(combined, {
          mimeType: mime,
          videoBitsPerSecond: videoBitrate,
          audioBitsPerSecond: AUDIO_BITRATE,
        });
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
        return;
      }
      let settled = false;
      const tdWindow = new Float32Array(FFT_N);
      const fftRe = new Float32Array(FFT_N);
      const fftIm = new Float32Array(FFT_N);
      const fftBins = new Uint8Array(FFT_N >> 1);
      const specRe = needsFft ? new Float32Array(SPECTRUM_FFT_N) : null;
      const specIm = needsFft ? new Float32Array(SPECTRUM_FFT_N) : null;
      const specBands = needsFft ? new Float32Array(SPECTRUM_BANDS) : null;
      const stereoL = new Float32Array(64);
      const stereoR = new Float32Array(64);
      const startCtxTime = ctx.currentTime + 0.05;
      const startWallMs = performance.now();

      const cleanup = () => {
        scheduler.stop();
        window.clearTimeout(hardTimeout);
        opts.signal?.removeEventListener("abort", onAbort);
        try { source.stop(); } catch { /* ya parado */ }
      };
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (recorder.state !== "inactive") {
          recorder.onstop = null;
          try { recorder.stop(); } catch { /* ignorar */ }
        }
        reject(e);
      };
      const onAbort = () => fail(new ExportAbortError());
      if (opts.signal?.aborted) { fail(new ExportAbortError()); return; }
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      const hardTimeout = window.setTimeout(
        () => fail(new Error(`Grabación MP4: sin terminar en ${Math.round(actualDuration + 20)} s`)),
        (actualDuration + 20) * 1000
      );

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = () => fail(new Error("Fallo durante la grabación MP4 nativa"));
      recorder.onstop = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(new Blob(chunks, { type: recorder.mimeType || mime }));
      };

      const paintElapsed = (elapsed: number) => {
        const centerIdx = Math.floor(elapsed * sampleRate);
        const startIdx = Math.max(0, Math.min(monoSlice.length - FFT_N, centerIdx - (FFT_N >> 1)));
        for (let i = 0; i < FFT_N; i++) {
          tdWindow[i] = monoSlice[startIdx + i] || 0;
        }
        const bins = needsFft
          ? computeFftBinsAtTime(monoSlice, sampleRate, elapsed, fftRe, fftIm, fftBins)
          : undefined;
        const spectrum =
          needsFft && specRe && specIm && specBands
            ? computeHighResSpectrumAtTime(monoSlice, sampleRate, elapsed, specRe, specIm, specBands)
            : undefined;
        let stereoWin: StereoFrameWindow | undefined;
        if (opts.needsStereo) {
          const absCenter = startSample + centerIdx;
          const absStart = Math.max(0, Math.min(ch0Full.length - 64, absCenter - 32));
          for (let i = 0; i < 64; i++) {
            stereoL[i] = ch0Full[absStart + i] || 0;
            stereoR[i] = ch1Full[absStart + i] || 0;
          }
          stereoWin = { l: stereoL, r: stereoR };
        }
        renderFrame(elapsed, bins, tdWindow, stereoWin, spectrum);
      };

      const scheduler = createSingleScheduler(fps, () => {
        const ctxElapsed = Math.max(0, ctx.currentTime - startCtxTime);
        const wallElapsed = Math.max(0, (performance.now() - startWallMs) / 1000 - 0.05);
        const elapsed = Math.max(ctxElapsed, wallElapsed);
        onProgress(
          Math.min(97, 4 + (elapsed / actualDuration) * 93),
          `Grabación MP4 nativa · ${canvas.width}×${canvas.height} · ${fps} FPS (tiempo real)...`
        );
        paintElapsed(elapsed);
        if (elapsed >= actualDuration + 0.15) {
          if (recorder.state !== "inactive") recorder.stop();
          return false;
        }
        return true;
      });

      paintElapsed(0);
      recorder.start(250);
      source.start(startCtxTime, startOffset, actualDuration + 0.2);
      scheduler.start();
    });

    combined.getTracks().forEach((t) => t.stop());
    const audio = await assertMp4Audio(
      blob,
      { durationSec: actualDuration },
      false,
      "MediaRecorder MP4"
    );
    onProgress(100, "MP4 listo");
    return { blob, audio };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Último respaldo: captura de vídeo + ffmpeg.wasm muxando el archivo
 * original. El core es single-thread (@ffmpeg/core, no core-mt), así que
 * NO necesita SharedArrayBuffer ni cabeceras COOP/COEP; añadirlas rompería
 * recursos cross-origin del hub. Sus riesgos en iPhone son otros: descarga
 * del core desde unpkg, memoria al re-codificar 1080x1920 en WASM y el
 * límite de memoria de la pestaña. Por eso va el último y, si el vídeo
 * grabado ya es MP4/H.264, primero se intenta copiar la pista de vídeo.
 */
async function exportWithMediaRecorderAndFfmpeg(
  opts: ExportMp4Options,
  audioElement: HTMLAudioElement,
  fps: number,
  videoBitrate: number
): Promise<{ blob: Blob; audio: Mp4AudioReport }> {
  const { canvas, audioFile, renderFrame, onProgress } = opts;
  const { startOffset, actualDuration } = clipWindow(
    opts,
    audioElement.duration > 0 ? audioElement.duration : opts.clipDuration
  );

  const recordMime = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm",
  ].find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";

  const canvasStream = canvas.captureStream(fps);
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
    let settled = false;
    const cleanup = () => {
      scheduler.stop();
      window.clearTimeout(hardTimeout);
      opts.signal?.removeEventListener("abort", onAbort);
      audioElement.pause();
    };
    const fail = (e: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (recorder.state !== "inactive") {
        recorder.onstop = null;
        try { recorder.stop(); } catch { /* ignorar */ }
      }
      reject(e);
    };
    const onAbort = () => fail(new ExportAbortError());
    if (opts.signal?.aborted) { fail(new ExportAbortError()); return; }
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const hardTimeout = window.setTimeout(
      () => fail(new Error(`Captura de vídeo: sin terminar en ${Math.round(actualDuration + 20)} s`)),
      (actualDuration + 20) * 1000
    );
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => fail(new Error("Fallo durante la grabación del canvas"));
    recorder.onstop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(new Blob(chunks, { type: recordMime || "video/webm" }));
    };

    audioElement.currentTime = startOffset;
    recorder.start(250);
    const startMs = performance.now();
    void audioElement.play().catch(() => undefined);

    const scheduler = createSingleScheduler(fps, () => {
      const wallElapsed = (performance.now() - startMs) / 1000;
      // El reloj de pared manda: el audio final se muxa desde el archivo
      // por offset, y si el elemento se atasca (autoplay bloqueado) la
      // captura no debe quedarse esperando al guard de +15 s.
      const elapsed = Math.max(0, wallElapsed);
      const ratio = Math.min(1, elapsed / actualDuration);
      onProgress(4 + ratio * 56, `Capturando vídeo ${fps} FPS...`);
      renderFrame(elapsed);
      if (elapsed >= actualDuration || audioElement.ended || wallElapsed > actualDuration + 15) {
        if (recorder.state !== "inactive") recorder.stop();
        return false;
      }
      return true;
    });
    scheduler.start();
  });
  canvasStream.getTracks().forEach((t) => t.stop());

  // Latido durante carga/codificación ffmpeg: sin él había huecos de ~6 s
  // sin ningún aviso y la pantalla parecía clavada.
  let ffPct = 65;
  let ffStage = "Cargando motor de audio y MP4 (ffmpeg.wasm)...";
  const ffBeat = window.setInterval(() => onProgress(ffPct, ffStage), 250);
  onProgress(ffPct, ffStage);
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
    ffPct = 70 + clamped * 28;
    ffStage = "Uniendo audio y vídeo en MP4...";
    onProgress(ffPct, ffStage);
  });

  const onFfmpegAbort = () => {
    try { ffmpeg.terminate(); } catch { /* ignorar */ }
  };
  opts.signal?.addEventListener("abort", onFfmpegAbort, { once: true });
  try {
    throwIfAborted(opts.signal);
    await withTimeout(
      (async () => {
        const [coreURL, wasmURL] = await Promise.all([
          toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
          toBlobURL(`${FFMPEG_CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
        ]);
        await ffmpeg.load({ coreURL, wasmURL });
      })(),
      60_000,
      "ffmpeg.wasm carga (¿red/CDN?)",
      opts.signal
    );

    const videoExt = recordMime.includes("mp4") ? "mp4" : "webm";
    const audioExt = audioFile.name.split(".").pop()?.toLowerCase() || "mp3";
    const videoInputName = `input_video.${videoExt}`;
    const audioInputName = `input_audio.${audioExt}`;

    await withTimeout(
      (async () => {
        await ffmpeg.writeFile(videoInputName, await fetchFile(recordedBlob));
        await ffmpeg.writeFile(audioInputName, await fetchFile(audioFile));
      })(),
      60_000,
      "ffmpeg.wasm escritura",
      opts.signal
    );

    const baseArgs = [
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
    ];
    const audioArgs = [
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-af",
      "aresample=async=1000:first_pts=0",
      // Sin -shortest: la duración que declara MediaRecorder puede ser ~0
      // y -shortest recortaba el audio a nada.
      "-t",
      actualDuration.toFixed(3),
      "-avoid_negative_ts",
      "make_zero",
      "-movflags",
      "+faststart",
      "output.mp4",
    ];
    const attempts: string[][] = [];
    if (videoExt === "mp4") {
      // Vídeo ya H.264: copiar evita re-codificar 1080x1920 en WASM
      // (memoria/tiempo en iPhone). Si las marcas de MediaRecorder lo
      // hacen inválido, la validación lo detecta y se re-codifica.
      attempts.push([...baseArgs, "-c:v", "copy", ...audioArgs]);
    }
    attempts.push([
      ...baseArgs,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(fps),
      ...audioArgs,
    ]);

    let lastError: Error | null = null;
    for (const args of attempts) {
      await ffmpeg.deleteFile("output.mp4").catch(() => undefined);
      throwIfAborted(opts.signal);
      const execRet = await withTimeout<number>(
        ffmpeg.exec(args),
        Math.max(120_000, actualDuration * 20_000),
        "ffmpeg.wasm codificación",
        opts.signal
      );
      if (execRet !== 0) {
        lastError = new Error(
          `ffmpeg.wasm falló (${execRet}): ${ffmpegLog.slice(-3).join(" | ") || "sin log"}`
        );
        continue;
      }
      const mp4Data = await withTimeout(
        ffmpeg.readFile("output.mp4"),
        60_000,
        "ffmpeg.wasm lectura",
        opts.signal
      );
      const bytes =
        mp4Data instanceof Uint8Array
          ? new Uint8Array(mp4Data)
          : new TextEncoder().encode(mp4Data);
      const blob = new Blob([bytes], { type: "video/mp4" });
      try {
        const audio = await assertMp4Audio(
          blob,
          { sampleRate: 48000, channels: 2, durationSec: actualDuration },
          false,
          "ffmpeg.wasm"
        );
        onProgress(100, "MP4 listo");
        return { blob, audio };
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
      }
    }
    throw lastError ?? new Error("ffmpeg.wasm no produjo MP4");
  } finally {
    window.clearInterval(ffBeat);
    opts.signal?.removeEventListener("abort", onFfmpegAbort);
    ffmpeg.terminate();
  }
}

async function decodeAudioFile(
  audioFile: File,
  signal?: AbortSignal
): Promise<AudioBuffer> {
  const decodeCtx = new AudioContext();
  try {
    const rawBuf = await withTimeout(audioFile.arrayBuffer(), 30_000, "Lectura del audio", signal);
    return await withTimeout(
      decodeCtx.decodeAudioData(rawBuf),
      30_000,
      "Decodificación del audio",
      signal
    );
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

function mediaRecorderMp4Mime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const explicit = [
    "video/mp4;codecs=avc1.64002a,mp4a.40.2",
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  ].find((m) => MediaRecorder.isTypeSupported(m));
  if (explicit) return explicit;
  // Safari puede grabar MP4 H.264+AAC con "video/mp4" a secas aunque
  // rechace la cadena con codecs; caer a ffmpeg.wasm solo por eso costaba
  // minutos. En Chrome "video/mp4" graba Opus, así que el mime pelado solo
  // se acepta en WebKit de Apple y el resultado se valida con
  // assertMp4Audio antes de entregarlo.
  const ua = navigator.userAgent || "";
  const isAppleWebKit =
    /iPhone|iPad|iPod/.test(ua) ||
    (navigator.vendor || "").includes("Apple");
  if (isAppleWebKit && MediaRecorder.isTypeSupported("video/mp4")) {
    return "video/mp4";
  }
  return null;
}

export async function exportAlwaysMp4(
  opts: ExportMp4Options,
  fallbackAudioEl: HTMLAudioElement,
  ensureLiveStream: () => Promise<MediaStream>
): Promise<ExportMp4Result> {
  const fps = opts.fps ?? DEFAULT_FPS;
  // Progreso monótono: ningún motor puede hacerlo retroceder (el primer
  // frame de WebCodecs daba 0% tras anunciar 4% y parecía atascado).
  let lastPct = 0;
  const rawOnProgress = opts.onProgress;
  opts = {
    ...opts,
    onProgress: (pct, stage) => {
      lastPct = Math.max(lastPct, Math.min(100, pct));
      rawOnProgress(Math.round(lastPct * 10) / 10, stage);
    },
  };
  const videoBitrate = opts.videoBitrate ?? (fps === 60 ? 12_000_000 : 8_500_000);
  void ensureLiveStream;
  throwIfAborted(opts.signal);

  // Un solo camino, elegido ANTES de renderizar. Antes un fallo tardío
  // encadenaba otra exportación completa (WebCodecs -> MediaRecorder ->
  // ffmpeg) sin avisar: en iPhone parecía que no exportaba nunca.
  // Ahora, si el motor elegido falla, error claro con el motor y la causa.
  let audioBuffer: AudioBuffer | null = opts.predecodedAudioBuffer ?? null;
  let decodeError: string | null = null;
  if (!audioBuffer) {
    opts.onProgress(2, "Decodificando audio...");
    try {
      audioBuffer = await decodeAudioFile(opts.audioFile, opts.signal);
    } catch (e) {
      if (e instanceof FatalExportError) throw e;
      decodeError = e instanceof Error ? e.message : String(e);
    }
  } else {
    opts.onProgress(3, "Preparando codificador HD...");
  }
  throwIfAborted(opts.signal);

  if (audioBuffer) {
    const plan = await withTimeout(
      probeWebCodecsMp4Support(
        opts.canvas.width,
        opts.canvas.height,
        audioBuffer.sampleRate,
        Math.min(2, audioBuffer.numberOfChannels),
        fps,
        videoBitrate
      ),
      10_000,
      "Comprobación WebCodecs",
      opts.signal
    ).catch((e) => {
      if (e instanceof FatalExportError) throw e;
      return null;
    });
    throwIfAborted(opts.signal);
    if (plan) {
      opts.onProgress(4, `WebCodecs ${plan.hardware ? "hardware" : "software"} · ${opts.canvas.width}×${opts.canvas.height} · ${fps} FPS...`);
      try {
        const { blob, audio, engine } = await exportWithWebCodecs(opts, audioBuffer, plan, fps, videoBitrate);
        return { blob, engine, audio, attempts: [] };
      } catch (e) {
        if (e instanceof FatalExportError) throw e;
        throw new Error(`WebCodecs falló: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (mediaRecorderMp4Mime()) {
      opts.onProgress(4, `Grabación MP4 nativa · ${opts.canvas.width}×${opts.canvas.height} · ${fps} FPS...`);
      try {
        const { blob, audio } = await exportWithMediaRecorderMp4(opts, audioBuffer, fps, videoBitrate);
        return { blob, engine: "mediarecorder-mp4", audio, attempts: [] };
      } catch (e) {
        if (e instanceof FatalExportError) throw e;
        throw new Error(
          `Grabación MP4 nativa falló: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
  }

  // Sin decodificar (p. ej. FLAC en Safari viejo) o sin motores nativos:
  // ffmpeg.wasm desde el archivo original, también como único camino.
  opts.onProgress(4, `ffmpeg.wasm (último recurso, lento) · ${opts.canvas.width}×${opts.canvas.height} · ${fps} FPS...`);
  try {
    const { blob, audio } = await exportWithMediaRecorderAndFfmpeg(
      opts,
      fallbackAudioEl,
      fps,
      videoBitrate
    );
    return {
      blob,
      engine: "ffmpeg-wasm",
      audio,
      attempts: decodeError ? [`decodeAudioData: ${decodeError}`] : [],
    };
  } catch (e) {
    if (e instanceof FatalExportError) throw e;
    throw new Error(
      `ffmpeg.wasm falló: ${e instanceof Error ? e.message : String(e)}` +
        (decodeError ? ` (audio sin decodificar: ${decodeError})` : "")
    );
  }
}
