/**
 * Motor de Blob Tracking real (estilo TouchDesigner Blob Track TOP / BabyTrack)
 * para el Editor de MonchiHub.
 *
 * Depende 100 % del movimiento real del vídeo:
 *   1. Reduce cada fotograma a ~256 px de ancho, pasa a luminancia y aplica blur 3×3.
 *   2. Diferencia absoluta contra un fondo adaptativo temporal (funciona tanto con
 *      cámara fija como con cámara en mano; si el sujeto se para, el fondo lo absorbe
 *      y las cajas desaparecen/se paran sin cajas fantasma).
 *   3. Umbral por sensibilidad + morfología (erosión + dilatación) para limpiar ruido.
 *   4. Componentes conexas (BFS) → rectángulos envolventes filtrados por tamaño mínimo.
 *   5. Asociación entre fotogramas por cercanía/solape (IDs estables, suavizado con
 *      inercia y fundido suave al aparecer/desaparecer).
 */

export interface TrackingSettings {
  sensitivity: number; // 10..95 (default 52; mayor = más sensible al movimiento)
  maxBoxes: number; // 3..30 (default 14)
  minSize: number; // 1..10 (% del ancho del fotograma, default 3)
  color: "#ffffff" | "#ff4f9a" | "#f5c518";
  showLines: boolean;
}

export const DEFAULT_TRACKING_SETTINGS: TrackingSettings = {
  sensitivity: 52,
  maxBoxes: 14,
  minSize: 3,
  color: "#ffffff",
  showLines: false,
};

export interface TrackedBlob {
  id: number;
  /** Coordenadas normalizadas 0..1 en el espacio del vídeo origen */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Métrica real 0.001..0.999 derivada de energía de movimiento + área */
  score: number;
  /** Opacidad 0..1 para fundido limpio al nacer/morir */
  alpha: number;
}

export interface TrackingFrame {
  timeSec: number;
  blobs: TrackedBlob[];
}

export interface ClipTrackingData {
  mediaId: string;
  fps: number;
  duration: number;
  settingsKey: string;
  frames: TrackingFrame[];
}

export function trackingSettingsKey(s?: Partial<TrackingSettings>): string {
  const m = resolveTrackingSettings(s);
  return `${m.sensitivity}|${m.maxBoxes}|${m.minSize}`;
}

interface RawBox {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  energy: number;
}

interface ActiveTrack {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  alpha: number;
  missed: number;
  matched: boolean;
}

function seekVideoFast(vid: HTMLVideoElement, targetSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (vid.duration || 0) - 0.02), targetSec));
  if (Math.abs(vid.currentTime - clamped) < 0.015 && vid.readyState >= 2) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      vid.removeEventListener("seeked", finish);
      vid.removeEventListener("error", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 700);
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

function blur3x3(src: Uint8Array, dst: Uint8Array, w: number, h: number): void {
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      dst[i] =
        (src[i - w - 1] +
          src[i - w] +
          src[i - w + 1] +
          src[i - 1] +
          src[i] +
          src[i + 1] +
          src[i + w - 1] +
          src[i + w] +
          src[i + w + 1]) /
        9;
    }
  }
}

function morphErode(src: Uint8Array, dst: Uint8Array, w: number, h: number): void {
  dst.fill(0);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (
        src[i] &&
        src[i - 1] &&
        src[i + 1] &&
        src[i - w] &&
        src[i + w]
      ) {
        dst[i] = 1;
      }
    }
  }
}

function morphDilate(src: Uint8Array, dst: Uint8Array, w: number, h: number, radius = 2): void {
  dst.fill(0);
  for (let y = radius; y < h - radius; y++) {
    const row = y * w;
    for (let x = radius; x < w - radius; x++) {
      if (!src[row + x]) continue;
      for (let dy = -radius; dy <= radius; dy++) {
        const rr = (y + dy) * w;
        for (let dx = -radius; dx <= radius; dx++) {
          dst[rr + x + dx] = 1;
        }
      }
    }
  }
}

function extractConnectedBoxes(
  mask: Uint8Array,
  diffMap: Uint8Array,
  w: number,
  h: number,
  minSizeFrac: number,
  maxBoxes: number
): RawBox[] {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  const boxes: RawBox[] = [];
  const minW = Math.max(4, Math.round(w * minSizeFrac));
  const minH = Math.max(4, Math.round(h * minSizeFrac * 0.75));
  const minPixels = Math.max(12, Math.round(minW * minH * 0.25));

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const startIdx = y * w + x;
      if (!mask[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      let diffSum = 0;

      while (head < tail) {
        const idx = queue[head++];
        const py = Math.floor(idx / w);
        const px = idx - py * w;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        count++;
        diffSum += diffMap[idx];

        const neighbors = [idx - 1, idx + 1, idx - w, idx + w];
        for (let k = 0; k < 4; k++) {
          const n = neighbors[k];
          if (n >= 0 && n < mask.length && mask[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (count < minPixels || bw < minW || bh < minH) continue;
      // Descartar si toda la pantalla se movió a la vez (cambio de plano completo)
      if (bw > w * 0.92 && bh > h * 0.92) continue;

      const avgDiff = Math.min(1, diffSum / (count * 90));
      const areaNorm = Math.min(1, (bw * bh) / (w * h * 0.35));
      const energy = Math.max(0.015, Math.min(0.995, avgDiff * 0.65 + areaNorm * 0.35));

      boxes.push({
        x: minX / w,
        y: minY / h,
        w: bw / w,
        h: bh / h,
        cx: (minX + bw * 0.5) / w,
        cy: (minY + bh * 0.5) / h,
        energy,
      });
    }
  }

  // Ordenar por área × energía y limitar al máximo configurado
  boxes.sort((a, b) => b.w * b.h * b.energy - a.w * a.h * a.energy);
  return boxes.slice(0, maxBoxes);
}

/**
 * Precalcula las cajas de Tracking real para un vídeo completo (15 fps de análisis,
 * interpolado/suavizado para vista previa fluida y exportación exacta).
 */
export async function precomputeClipTracking(
  videoBlob: Blob,
  mediaId: string,
  duration: number,
  settings: Partial<TrackingSettings> | undefined,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<ClipTrackingData> {
  const cfg: TrackingSettings = { ...DEFAULT_TRACKING_SETTINGS, ...(settings || {}) };
  const sKey = trackingSettingsKey(cfg);
  const fps = 15;
  const maxFrames = Math.min(450, Math.max(2, Math.ceil(duration * fps)));

  const url = URL.createObjectURL(videoBlob);
  try {
    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = url;
    vid.load();

    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(resolve, 6000);
      vid.onloadedmetadata = () => {
        window.clearTimeout(t);
        resolve();
      };
      vid.onerror = () => {
        window.clearTimeout(t);
        reject(new Error("No se pudo abrir el vídeo para calcular Tracking"));
      };
    });

    const vw = vid.videoWidth || 360;
    const vh = vid.videoHeight || 640;
    const workW = 240;
    const workH = Math.max(96, Math.round((vh / Math.max(1, vw)) * workW));

    const canvas = document.createElement("canvas");
    canvas.width = workW;
    canvas.height = workH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;

    const luma = new Uint8Array(workW * workH);
    const blurred = new Uint8Array(workW * workH);
    const bgModel = new Float32Array(workW * workH);
    const diffMap = new Uint8Array(workW * workH);
    const maskRaw = new Uint8Array(workW * workH);
    const maskEroded = new Uint8Array(workW * workH);
    const maskFinal = new Uint8Array(workW * workH);

    // Umbral inverso a sensibilidad: sensibilidad 95 -> umbral 12; sensibilidad 10 -> umbral 54
    const threshold = Math.round(58 - (Math.max(10, Math.min(95, cfg.sensitivity)) / 100) * 46);
    const minSizeFrac = Math.max(0.012, Math.min(0.14, cfg.minSize / 100));

    let tracks: ActiveTrack[] = [];
    let nextId = 1;
    const frames: TrackingFrame[] = [];

    for (let i = 0; i < maxFrames; i++) {
      if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
      const tSec = Math.min(duration, (i / Math.max(1, maxFrames - 1)) * duration);
      await seekVideoFast(vid, tSec);

      ctx.drawImage(vid, 0, 0, workW, workH);
      const rgba = ctx.getImageData(0, 0, workW, workH).data;
      for (let p = 0, q = 0; p < luma.length; p++, q += 4) {
        luma[p] = (rgba[q] * 77 + rgba[q + 1] * 150 + rgba[q + 2] * 29) >> 8;
      }
      blur3x3(luma, blurred, workW, workH);

      if (i === 0) {
        for (let p = 0; p < blurred.length; p++) bgModel[p] = blurred[p];
        frames.push({ timeSec: tSec, blobs: [] });
        continue;
      }

      // Sustracción contra fondo adaptativo (alpha=0.14 absorbe cámara lenta y sujeto quieto)
      for (let p = 0; p < blurred.length; p++) {
        const d = Math.abs(blurred[p] - bgModel[p]);
        diffMap[p] = d > 255 ? 255 : d;
        maskRaw[p] = d >= threshold ? 1 : 0;
        bgModel[p] = bgModel[p] * 0.84 + blurred[p] * 0.16;
      }

      morphErode(maskRaw, maskEroded, workW, workH);
      morphDilate(maskEroded, maskFinal, workW, workH, 2);

      const detections = extractConnectedBoxes(
        maskFinal,
        diffMap,
        workW,
        workH,
        minSizeFrac,
        cfg.maxBoxes
      );

      // Asociación de IDs estables entre fotogramas (cercanía de centroide)
      for (const tr of tracks) tr.matched = false;
      const usedDet = new Uint8Array(detections.length);

      for (const tr of tracks) {
        const tcx = tr.x + tr.w * 0.5;
        const tcy = tr.y + tr.h * 0.5;
        let bestIdx = -1;
        let bestDist = 0.19; // radio máximo normalizado de asociación
        for (let d = 0; d < detections.length; d++) {
          if (usedDet[d]) continue;
          const det = detections[d];
          const dist = Math.hypot(det.cx - tcx, det.cy - tcy);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = d;
          }
        }
        if (bestIdx >= 0) {
          usedDet[bestIdx] = 1;
          const det = detections[bestIdx];
          // Suavizado con ligera inercia para que no tiemble
          tr.x = tr.x * 0.55 + det.x * 0.45;
          tr.y = tr.y * 0.55 + det.y * 0.45;
          tr.w = tr.w * 0.6 + det.w * 0.4;
          tr.h = tr.h * 0.6 + det.h * 0.4;
          tr.score = tr.score * 0.7 + det.energy * 0.3;
          tr.alpha = Math.min(1, tr.alpha + 0.35);
          tr.missed = 0;
          tr.matched = true;
        }
      }

      // Nacimientos
      for (let d = 0; d < detections.length; d++) {
        if (usedDet[d] || tracks.length >= cfg.maxBoxes) continue;
        const det = detections[d];
        tracks.push({
          id: nextId++,
          x: det.x,
          y: det.y,
          w: det.w,
          h: det.h,
          score: det.energy,
          alpha: 0.45,
          missed: 0,
          matched: true,
        });
      }

      // Desvanecimiento y muerte limpia
      for (const tr of tracks) {
        if (!tr.matched) {
          tr.missed++;
          tr.alpha = Math.max(0, tr.alpha - 0.34);
        }
      }
      tracks = tracks.filter((tr) => tr.alpha > 0.04 && tr.missed <= 3);

      frames.push({
        timeSec: tSec,
        blobs: tracks.map((tr) => ({
          id: tr.id,
          x: tr.x,
          y: tr.y,
          w: tr.w,
          h: tr.h,
          score: tr.score,
          alpha: tr.alpha,
        })),
      });

      if (onProgress && (i % 4 === 0 || i === maxFrames - 1)) {
        onProgress(Math.round(((i + 1) / maxFrames) * 100));
      }
    }

    return {
      mediaId,
      fps,
      duration,
      settingsKey: sKey,
      frames,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Dibuja las cajas de Tracking precalculadas sobre el canvas en la región
 * donde está dibujado el vídeo.
 */
export function resolveTrackingSettings(s?: Partial<TrackingSettings>): TrackingSettings {
  return {
    sensitivity: s?.sensitivity ?? DEFAULT_TRACKING_SETTINGS.sensitivity,
    maxBoxes: s?.maxBoxes ?? DEFAULT_TRACKING_SETTINGS.maxBoxes,
    minSize: s?.minSize ?? DEFAULT_TRACKING_SETTINGS.minSize,
    color: s?.color ?? DEFAULT_TRACKING_SETTINGS.color,
    showLines: s?.showLines ?? DEFAULT_TRACKING_SETTINGS.showLines,
  };
}

export function drawTrackingOverlay(
  ctx: CanvasRenderingContext2D,
  data: ClipTrackingData,
  srcTimeSec: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  settings?: Partial<TrackingSettings>
): void {
  if (!data.frames.length) return;
  const cfg = resolveTrackingSettings(settings);
  const idx = Math.min(
    data.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, data.duration)) * (data.frames.length - 1)))
  );
  const frame = data.frames[idx];
  if (!frame || frame.blobs.length === 0) return;

  const { dx, dy, dw, dh } = drawRect;
  const strokeW = Math.max(1.8, Math.min(3, ctx.canvas.width * 0.0024));
  const fontSize = Math.max(11, Math.round(ctx.canvas.width * 0.017));

  ctx.save();
  ctx.strokeStyle = cfg.color;
  ctx.fillStyle = cfg.color;
  ctx.lineWidth = strokeW;
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";

  // Líneas de conexión opcionales entre centros de blobs cercanos (estilo BabyTrack)
  if (cfg.showLines && frame.blobs.length > 1) {
    ctx.save();
    ctx.lineWidth = Math.max(1.2, strokeW * 0.75);
    for (let i = 0; i < frame.blobs.length; i++) {
      const a = frame.blobs[i];
      const ax = dx + (a.x + a.w * 0.5) * dw;
      const ay = dy + (a.y + a.h * 0.5) * dh;
      for (let j = i + 1; j < frame.blobs.length; j++) {
        const b = frame.blobs[j];
        const bx = dx + (b.x + b.w * 0.5) * dw;
        const by = dy + (b.y + b.h * 0.5) * dh;
        const dist = Math.hypot(bx - ax, by - ay);
        if (dist < Math.min(dw, dh) * 0.42) {
          ctx.globalAlpha = Math.min(a.alpha, b.alpha) * 0.55;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  for (const b of frame.blobs) {
    const bx = dx + b.x * dw;
    const by = dy + b.y * dh;
    const bw = b.w * dw;
    const bh = b.h * dh;

    ctx.globalAlpha = b.alpha * 0.95;
    ctx.strokeRect(bx, by, bw, bh);

    // Etiqueta decimal real derivada del blob (área + energía de movimiento)
    const label = b.score.toFixed(3);
    const pad = Math.max(4, Math.round(fontSize * 0.28));
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 3;
    ctx.fillText(label, bx + pad, by + pad);
    ctx.restore();
  }

  ctx.restore();
}

// ============================================================================
// Motor TouchDesigner Blob Track TOP en vivo (funciona en pista de Efectos
// sobre cualquier vídeo o foto, con 4 modos de detección, interior Invert/Zoom/
// Threshold, fondo Gray/Dim, enlaces a vecinos más cercanos y etiquetas ID+XY)
// ============================================================================

export interface TouchDesignerTrackingOptions {
  detectMode?: "movement" | "contrast" | "bright" | "dark";
  insideMode?: "none" | "invert" | "threshold" | "zoom";
  bgMode?: "original" | "gray" | "dim";
  labelMode?: "id-xy" | "id" | "none";
  linkMode?: "none" | "nearest" | "two" | "all";
  sensitivity?: number; // 10..95
  maxBoxes?: number; // 2..40
  minSize?: number; // 1..15 (% ancho)
  maxSize?: number; // 6..45 (% ancho/alto)
  lineWidth?: number; // 1..4
  smoothing?: number; // 0..90
  color?: string;
}

interface LiveTdState {
  w: number;
  h: number;
  sampleCanvas: HTMLCanvasElement;
  sampleCtx: CanvasRenderingContext2D;
  bgLuma: Float32Array;
  hasBg: boolean;
  tracks: ActiveTrack[];
  nextId: number;
  lastTimeSec: number;
  lastKey: string;
}

const liveTdStates = new WeakMap<HTMLCanvasElement, LiveTdState>();

function getLiveTdState(canvas: HTMLCanvasElement): LiveTdState {
  const workW = 192;
  const workH = Math.max(64, Math.round((canvas.height / Math.max(1, canvas.width)) * workW));
  let st = liveTdStates.get(canvas);
  if (!st || st.w !== workW || st.h !== workH) {
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = workW;
    sampleCanvas.height = workH;
    const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true })!;
    st = {
      w: workW,
      h: workH,
      sampleCanvas,
      sampleCtx,
      bgLuma: new Float32Array(workW * workH),
      hasBg: false,
      tracks: [],
      nextId: 1,
      lastTimeSec: -999,
      lastKey: "",
    };
    liveTdStates.set(canvas, st);
  }
  return st;
}

export function applyTouchDesignerBlobTrack(
  ctx: CanvasRenderingContext2D,
  clipKey: string,
  timeSec: number,
  opts: TouchDesignerTrackingOptions = {}
): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
  if (cw < 16 || ch < 16) return;

  const detectMode = opts.detectMode ?? "contrast";
  const insideMode = opts.insideMode ?? "none";
  const bgMode = opts.bgMode ?? "original";
  const labelMode = opts.labelMode ?? "id-xy";
  const linkMode = opts.linkMode ?? "nearest";
  const sensitivity = Math.max(10, Math.min(95, opts.sensitivity ?? 58));
  const maxBoxes = Math.max(2, Math.min(40, Math.round(opts.maxBoxes ?? 14)));
  const minSizePct = Math.max(1, Math.min(15, opts.minSize ?? 3));
  const maxSizePct = Math.max(minSizePct + 4, Math.min(45, opts.maxSize ?? 20));
  const lineWidth = Math.max(1, Math.min(4, opts.lineWidth ?? 1.5));
  const smoothing = Math.max(0, Math.min(92, opts.smoothing ?? 48));
  const color = opts.color ?? "#ffffff";

  const st = getLiveTdState(ctx.canvas);
  const { w, h } = st;
  st.sampleCtx.drawImage(ctx.canvas, 0, 0, w, h);
  const rgba = st.sampleCtx.getImageData(0, 0, w, h).data;

  const n = w * h;
  const luma = new Float32Array(n);
  let meanLuma = 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const lv = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
    luma[i] = lv;
    meanLuma += lv;
  }
  meanLuma /= Math.max(1, n);

  const jumped = Math.abs(timeSec - st.lastTimeSec) > 0.7 || st.lastKey !== clipKey;
  if (!st.hasBg || jumped) {
    st.bgLuma.set(luma);
    st.hasBg = true;
    if (jumped) {
      st.tracks = [];
      st.nextId = 1;
    }
  }

  // 1. Construir máscara binaria según el modo TouchDesigner
  const mask = new Uint8Array(n);
  const scoreMap = new Float32Array(n);
  const thresh = Math.max(8, 110 - sensitivity * 1.05);

  if (detectMode === "movement") {
    for (let i = 0; i < n; i++) {
      const diff = Math.abs(luma[i] - st.bgLuma[i]);
      scoreMap[i] = diff;
      if (diff > thresh * 0.55) mask[i] = 1;
      const adapt = diff > thresh * 0.55 ? 0.04 : 0.22;
      st.bgLuma[i] += (luma[i] - st.bgLuma[i]) * adapt;
    }
  } else if (detectMode === "bright") {
    const cut = Math.max(25, 245 - sensitivity * 2.1);
    for (let i = 0; i < n; i++) {
      scoreMap[i] = luma[i];
      if (luma[i] >= cut) mask[i] = 1;
    }
  } else if (detectMode === "dark") {
    const cut = Math.min(230, 15 + sensitivity * 2.0);
    for (let i = 0; i < n; i++) {
      scoreMap[i] = 255 - luma[i];
      if (luma[i] <= cut) mask[i] = 1;
    }
  } else {
    // "contrast" (Stand Out): destaca objetos que contrastan con el entorno local y bordes
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const gx = Math.abs(luma[idx + 1] - luma[idx - 1]);
        const gy = Math.abs(luma[idx + w] - luma[idx - w]);
        const dev = Math.abs(luma[idx] - meanLuma) * 0.72 + (gx + gy) * 0.65;
        scoreMap[idx] = dev;
        if (dev > thresh * 0.78) mask[idx] = 1;
      }
    }
  }

  // 2. Componentes conexas (BFS rápido) con límite estricto de tamaño máximo y subdivisión local
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  const rawBoxes: RawBox[] = [];
  const minW = Math.max(3, Math.round((minSizePct / 100) * w));
  const minH = Math.max(3, Math.round((minSizePct / 100) * h));
  const maxW = Math.max(minW + 4, Math.round((maxSizePct / 100) * w));
  const maxH = Math.max(minH + 4, Math.round((maxSizePct / 100) * h));

  const pushBoxIfValid = (x0: number, y0: number, x1: number, y1: number, energy: number) => {
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bw < minW || bh < minH || bw > maxW || bh > maxH) return;
    rawBoxes.push({
      x: x0 / w,
      y: y0 / h,
      w: bw / w,
      h: bh / h,
      cx: (x0 + bw * 0.5) / w,
      cy: (y0 + bh * 0.5) / h,
      energy: Math.min(0.999, Math.max(0.01, energy)),
    });
  };

  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const startIdx = y * w + x;
      if (!mask[startIdx] || visited[startIdx]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let energySum = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        area++;
        energySum += scoreMap[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbs = [
          cx > 0 ? cur - 1 : -1,
          cx + 1 < w ? cur + 1 : -1,
          cy > 0 ? cur - w : -1,
          cy + 1 < h ? cur + w : -1,
        ];
        for (const nb of nbs) {
          if (nb >= 0 && mask[nb] && !visited[nb]) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minW || bh < minH || area < 8) continue;

      if (bw <= maxW && bh <= maxH) {
        pushBoxIfValid(minX, minY, maxX, maxY, energySum / Math.max(1, area * 255));
      } else {
        // Subdividir blobs gigantes en sub-cajas locales ajustadas al tamaño máximo configurado
        const cols = Math.min(6, Math.max(1, Math.ceil(bw / maxW)));
        const rows = Math.min(6, Math.max(1, Math.ceil(bh / maxH)));
        const cellW = bw / cols;
        const cellH = bh / rows;
        for (let r = 0; r < rows; r++) {
          const sy0 = Math.floor(minY + r * cellH);
          const sy1 = Math.min(maxY, Math.floor(minY + (r + 1) * cellH) - 1);
          for (let c = 0; c < cols; c++) {
            const sx0 = Math.floor(minX + c * cellW);
            const sx1 = Math.min(maxX, Math.floor(minX + (c + 1) * cellW) - 1);
            let cMinX = sx1;
            let cMaxX = sx0;
            let cMinY = sy1;
            let cMaxY = sy0;
            let cCount = 0;
            let cEnergy = 0;
            for (let py = sy0; py <= sy1; py++) {
              const rowOff = py * w;
              for (let px = sx0; px <= sx1; px++) {
                const idx = rowOff + px;
                if (!mask[idx]) continue;
                cCount++;
                cEnergy += scoreMap[idx];
                if (px < cMinX) cMinX = px;
                if (px > cMaxX) cMaxX = px;
                if (py < cMinY) cMinY = py;
                if (py > cMaxY) cMaxY = py;
              }
            }
            if (cCount >= 8) {
              pushBoxIfValid(cMinX, cMinY, cMaxX, cMaxY, cEnergy / Math.max(1, cCount * 255));
            }
          }
        }
      }
    }
  }

  // Priorizar blobs con mayor energía local (evita que cajas grandes opaquen detalles rápidos)
  rawBoxes.sort((a, b) => b.energy - a.energy);
  const topRaw = rawBoxes.slice(0, maxBoxes);

  // 3. Asociación con suavizado (glide) y persistencia (coasting)
  const lerp = Math.max(0.08, 1 - smoothing / 100);
  for (const tr of st.tracks) tr.matched = false;

  for (const rb of topRaw) {
    let best: ActiveTrack | null = null;
    let bestDist = 0.22;
    for (const tr of st.tracks) {
      if (tr.matched) continue;
      const d = Math.hypot(tr.x + tr.w * 0.5 - rb.cx, tr.y + tr.h * 0.5 - rb.cy);
      if (d < bestDist) {
        bestDist = d;
        best = tr;
      }
    }
    if (best) {
      best.matched = true;
      best.missed = 0;
      best.x += (rb.x - best.x) * lerp;
      best.y += (rb.y - best.y) * lerp;
      best.w += (rb.w - best.w) * lerp;
      best.h += (rb.h - best.h) * lerp;
      best.score = rb.energy;
      best.alpha = Math.min(1, best.alpha + 0.28);
    } else if (st.tracks.length < maxBoxes * 2) {
      st.tracks.push({
        id: st.nextId++,
        x: rb.x,
        y: rb.y,
        w: rb.w,
        h: rb.h,
        score: rb.energy,
        alpha: 0.45,
        missed: 0,
        matched: true,
      });
    }
  }

  st.tracks = st.tracks.filter((tr) => {
    if (!tr.matched) {
      tr.missed++;
      tr.alpha = Math.max(0, tr.alpha - 0.16);
    }
    return tr.missed < 8 && tr.alpha > 0.04;
  });

  const visible = st.tracks.slice(0, maxBoxes);
  st.lastTimeSec = timeSec;
  st.lastKey = clipKey;

  // Guardar copia limpia del frame original para efectos Inside (Invert / Zoom / Threshold)
  let origCopy: HTMLCanvasElement | null = null;
  if (insideMode !== "none" && visible.length > 0) {
    origCopy = document.createElement("canvas");
    origCopy.width = cw;
    origCopy.height = ch;
    origCopy.getContext("2d")?.drawImage(ctx.canvas, 0, 0);
  }

  // 4. Fondo opcional (Picture: Gray / Dimmed)
  if (bgMode === "gray") {
    ctx.save();
    ctx.filter = "grayscale(1) contrast(1.08)";
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
  } else if (bgMode === "dim") {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.48)";
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  if (visible.length === 0) return;

  // 5. Interior de cada caja (Inside: Invert / Threshold / Zoom Blob Effect)
  if (origCopy && insideMode !== "none") {
    for (const b of visible) {
      const bx = Math.round(b.x * cw);
      const by = Math.round(b.y * ch);
      const bw = Math.max(6, Math.round(b.w * cw));
      const bh = Math.max(6, Math.round(b.h * ch));
      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();
      if (insideMode === "invert") {
        ctx.filter = "invert(1) contrast(1.08)";
        ctx.drawImage(origCopy, 0, 0);
      } else if (insideMode === "threshold") {
        ctx.filter = "grayscale(1) contrast(4.5) brightness(1.05)";
        ctx.drawImage(origCopy, 0, 0);
      } else if (insideMode === "zoom") {
        const z = 1.65;
        const cx = bx + bw * 0.5;
        const cy = by + bh * 0.5;
        ctx.drawImage(
          origCopy,
          cx - (bw * 0.5) / z,
          cy - (bh * 0.5) / z,
          bw / z,
          bh / z,
          bx,
          by,
          bw,
          bh
        );
      }
      ctx.restore();
    }
  }

  // 6. Líneas de conexión entre blobs (Nearest / Two Nearest / All)
  const strokePx = Math.max(1, (lineWidth * cw) / 720);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (linkMode !== "none" && visible.length > 1) {
    ctx.lineWidth = Math.max(1, strokePx * 0.72);
    const drawn = new Set<string>();
    for (let i = 0; i < visible.length; i++) {
      const a = visible[i];
      const ax = (a.x + a.w * 0.5) * cw;
      const ay = (a.y + a.h * 0.5) * ch;

      if (linkMode === "all") {
        for (let j = i + 1; j < visible.length; j++) {
          const b = visible[j];
          const bx = (b.x + b.w * 0.5) * cw;
          const by = (b.y + b.h * 0.5) * ch;
          if (Math.hypot(bx - ax, by - ay) < Math.min(cw, ch) * 0.45) {
            ctx.globalAlpha = Math.min(a.alpha, b.alpha) * 0.55;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
        }
      } else {
        const k = linkMode === "two" ? 2 : 1;
        const dists: Array<{ j: number; d: number }> = [];
        for (let j = 0; j < visible.length; j++) {
          if (i === j) continue;
          const b = visible[j];
          const d = Math.hypot((b.x + b.w * 0.5) * cw - ax, (b.y + b.h * 0.5) * ch - ay);
          dists.push({ j, d });
        }
        dists.sort((u, v) => u.d - v.d);
        for (const item of dists.slice(0, k)) {
          const key = i < item.j ? `${i}-${item.j}` : `${item.j}-${i}`;
          if (drawn.has(key)) continue;
          drawn.add(key);
          const b = visible[item.j];
          ctx.globalAlpha = Math.min(a.alpha, b.alpha) * 0.65;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo((b.x + b.w * 0.5) * cw, (b.y + b.h * 0.5) * ch);
          ctx.stroke();
        }
      }
    }
  }

  // 7. Cajas finas + etiquetas ID / coordenadas estilo TouchDesigner
  const fontSize = Math.max(10, Math.round(cw * 0.0155));
  ctx.lineWidth = strokePx;
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = "left";

  for (const b of visible) {
    const bx = b.x * cw;
    const by = b.y * ch;
    const bw = b.w * cw;
    const bh = b.h * ch;
    const cxNorm = (b.x + b.w * 0.5).toFixed(2);
    const cyNorm = (b.y + b.h * 0.5).toFixed(2);

    ctx.globalAlpha = b.alpha * 0.95;
    ctx.strokeRect(bx, by, bw, bh);

    // Pequeña cruz en el centroide
    const midX = bx + bw * 0.5;
    const midY = by + bh * 0.5;
    const cross = Math.max(3, fontSize * 0.3);
    ctx.beginPath();
    ctx.moveTo(midX - cross, midY);
    ctx.lineTo(midX + cross, midY);
    ctx.moveTo(midX, midY - cross);
    ctx.lineTo(midX, midY + cross);
    ctx.stroke();

    if (labelMode !== "none") {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.85)";
      ctx.shadowBlur = 3;
      ctx.textBaseline = "bottom";
      ctx.fillText(`#${String(b.id).padStart(2, "0")}`, bx, Math.max(fontSize + 2, by - 3));
      if (labelMode === "id-xy") {
        ctx.textBaseline = "top";
        ctx.globalAlpha = b.alpha * 0.78;
        ctx.fillText(`${cxNorm}, ${cyNorm}`, bx, Math.min(ch - fontSize - 2, by + bh + 3));
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

