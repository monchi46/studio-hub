/**
 * Análisis PCM compartido entre preview y exportación:
 * - Decodificación única del AudioBuffer en memoria.
 * - Onda global estéreo mezclada (480 picos) para la barra de recorte.
 * - Onda exacta del tramo recortado (320 picos) calculada en < 1.5 ms sobre el slice PCM.
 * - Ventanas time-domain mono (256) y estéreo L/R (64) deterministas en cualquier instante.
 */

export const GLOBAL_WAVE_PEAKS = 480;
export const CLIP_WAVE_PEAKS = 320;

let sharedDecodeCtx: AudioContext | null = null;

function getSharedDecodeCtx(): AudioContext {
  if (!sharedDecodeCtx || sharedDecodeCtx.state === "closed") {
    sharedDecodeCtx = new AudioContext();
  }
  return sharedDecodeCtx;
}

export async function decodeBeatAudioBuffer(file: File): Promise<AudioBuffer> {
  const ctx = getSharedDecodeCtx();
  const raw = await file.arrayBuffer();
  return await ctx.decodeAudioData(raw);
}

/**
 * Extrae `numPeaks` valores [0.06..1.0] (65% pico + 35% RMS) mezclando estéreo (L+R)/2
 * en el rango de muestras [startSample, endSample).
 */
export function computePeaksFromBufferSlice(
  audioBuf: AudioBuffer,
  startSample: number,
  endSample: number,
  numPeaks: number
): number[] {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const clampedStart = Math.max(0, Math.min(ch0.length - 1, Math.floor(startSample)));
  const clampedEnd = Math.max(clampedStart + 1, Math.min(ch0.length, Math.floor(endSample)));
  const totalSamples = clampedEnd - clampedStart;

  const step = totalSamples / numPeaks;
  const values = new Array<number>(numPeaks);
  let maxVal = 0.001;

  for (let i = 0; i < numPeaks; i++) {
    const segStart = clampedStart + Math.floor(i * step);
    const segEnd = Math.min(clampedEnd, Math.max(segStart + 1, clampedStart + Math.floor((i + 1) * step)));
    const segLen = segEnd - segStart;
    const stride = Math.max(1, Math.floor(segLen / 48));

    let peak = 0;
    let sumSq = 0;
    let count = 0;
    for (let j = segStart; j < segEnd; j += stride) {
      const s = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      sumSq += s * s;
      count++;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const combined = peak * 0.65 + rms * 0.35;
    if (combined > maxVal) maxVal = combined;
    values[i] = combined;
  }

  for (let i = 0; i < numPeaks; i++) {
    values[i] = Math.max(0.06, Math.min(1, values[i] / maxVal));
  }
  return values;
}

/** Onda completa del tema (480 picos estéreo) para el selector de recorte. */
export function computeGlobalWaveformPeaks(
  audioBuf: AudioBuffer,
  numPeaks = GLOBAL_WAVE_PEAKS
): number[] {
  return computePeaksFromBufferSlice(audioBuf, 0, audioBuf.length, numPeaks);
}

/** Onda exacta de alta resolución (320 picos estéreo) del tramo [startOffset, startOffset + clipDuration]. */
export function computeClipWaveformPeaks(
  audioBuf: AudioBuffer,
  startOffsetSec: number,
  clipDurationSec: number,
  numPeaks = CLIP_WAVE_PEAKS
): number[] {
  const sr = audioBuf.sampleRate;
  const startSample = Math.max(0, Math.floor(startOffsetSec * sr));
  const endSample = Math.min(audioBuf.length, Math.max(startSample + numPeaks, Math.floor((startOffsetSec + clipDurationSec) * sr)));
  return computePeaksFromBufferSlice(audioBuf, startSample, endSample, numPeaks);
}

/** Respaldo ligero cuando aún no está el AudioBuffer decodificado en memoria. */
export function sampleClipWave(
  waveformPeaks: number[],
  startOffset: number,
  clipDuration: number,
  audioDuration: number,
  barCount: number
): number[] {
  const out = new Array<number>(barCount);
  if (waveformPeaks.length === 0) {
    for (let i = 0; i < barCount; i++) out[i] = 0.12;
    return out;
  }
  const totalDur = audioDuration > 0 ? audioDuration : Math.max(1, clipDuration);
  const clipStartRatio = Math.max(0, Math.min(0.99, startOffset / totalDur));
  const clipEndRatio = Math.max(
    clipStartRatio + 0.01,
    Math.min(1, (startOffset + clipDuration) / totalDur)
  );
  const lastIdx = waveformPeaks.length - 1;
  for (let i = 0; i < barCount; i++) {
    const t = barCount > 1 ? i / (barCount - 1) : 0;
    const ratio = clipStartRatio + t * (clipEndRatio - clipStartRatio);
    const exactIdx = ratio * lastIdx;
    const i0 = Math.floor(exactIdx);
    const i1 = Math.min(lastIdx, i0 + 1);
    const frac = exactIdx - i0;
    out[i] = waveformPeaks[i0] * (1 - frac) + waveformPeaks[i1] * frac;
  }
  return out;
}

/** Remuestrea un array de picos del tramo a `barCount` barras mediante interpolación lineal. */
export function resamplePeaks(peaks: number[], barCount: number): number[] {
  const out = new Array<number>(barCount);
  if (peaks.length === 0) {
    for (let i = 0; i < barCount; i++) out[i] = 0.12;
    return out;
  }
  if (peaks.length === barCount) return peaks;
  const last = peaks.length - 1;
  for (let i = 0; i < barCount; i++) {
    const t = barCount > 1 ? i / (barCount - 1) : 0;
    const exact = t * last;
    const i0 = Math.floor(exact);
    const i1 = Math.min(last, i0 + 1);
    const frac = exact - i0;
    out[i] = peaks[i0] * (1 - frac) + peaks[i1] * frac;
  }
  return out;
}

/** Extrae 256 muestras PCM mono (L+R)/2 centradas en `absoluteTimeSec` (cero asignaciones). */
export function sampleTimeDomainAtTime(
  audioBuf: AudioBuffer,
  absoluteTimeSec: number,
  out: Float32Array
): Float32Array {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const len = out.length;
  const center = Math.floor(absoluteTimeSec * audioBuf.sampleRate);
  const start = Math.max(0, Math.min(ch0.length - len, center - (len >> 1)));

  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= ch0.length) {
      out[i] = 0;
    } else {
      out[i] = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
    }
  }
  return out;
}

/** Extrae muestras estéreo L y R en `absoluteTimeSec` para el campo estéreo (vvault-09). */
export function sampleStereoWindowAtTime(
  audioBuf: AudioBuffer,
  absoluteTimeSec: number,
  leftOut: Float32Array,
  rightOut: Float32Array
): { l: Float32Array; r: Float32Array; isStereo: boolean } {
  const ch0 = audioBuf.getChannelData(0);
  const ch1 = audioBuf.numberOfChannels > 1 ? audioBuf.getChannelData(1) : null;
  const len = Math.min(leftOut.length, rightOut.length);
  const center = Math.floor(absoluteTimeSec * audioBuf.sampleRate);
  const start = Math.max(0, Math.min(ch0.length - len, center - (len >> 1)));

  for (let i = 0; i < len; i++) {
    const idx = start + i;
    if (idx < 0 || idx >= ch0.length) {
      leftOut[i] = 0;
      rightOut[i] = 0;
    } else {
      leftOut[i] = ch0[idx];
      rightOut[i] = ch1 ? ch1[idx] : ch0[idx];
    }
  }
  return { l: leftOut, r: rightOut, isStereo: Boolean(ch1) };
}

/** Mezcla el AudioBuffer completo a un Float32Array mono para FFT compartida. */
export function buildMonoPcmFromBuffer(audioBuf: AudioBuffer): Float32Array {
  const len = audioBuf.length;
  const mono = new Float32Array(len);
  const ch0 = audioBuf.getChannelData(0);
  if (audioBuf.numberOfChannels > 1) {
    const ch1 = audioBuf.getChannelData(1);
    for (let i = 0; i < len; i++) {
      mono[i] = (ch0[i] + ch1[i]) * 0.5;
    }
  } else {
    mono.set(ch0);
  }
  return mono;
}

/** Amplitud real [0..1] en el instante actual, combinando time-domain real y pico del tramo. */
export function sampleRealAmplitude(
  clipWave: number[],
  progress: number,
  timeDomain?: Float32Array | null
): number {
  let waveAmp = 0.12;
  if (clipWave.length > 0) {
    const idx = Math.min(
      clipWave.length - 1,
      Math.max(0, Math.round(progress * (clipWave.length - 1)))
    );
    waveAmp = clipWave[idx];
  }

  if (timeDomain && timeDomain.length > 0) {
    let sumSq = 0;
    for (let i = 0; i < timeDomain.length; i++) {
      sumSq += timeDomain[i] * timeDomain[i];
    }
    const rms = Math.sqrt(sumSq / timeDomain.length);
    if (rms > 0.002) {
      const liveNorm = Math.min(1, rms * 3.2);
      return Math.min(1, liveNorm * 0.72 + waveAmp * 0.28);
    }
  }
  return waveAmp;
}
