/**
 * Motores de efectos pesados (Fase 4) para Monchi Editor (Windows) y escritorio:
 *   1. Slit-scan (buffer circular de fotogramas recientes en bandas temporales)
 *   2. Pixel persona (segmentación de persona con MediaPipe + mosaico RGBA duro con pulso al BPM)
 *   3. Profundidad (Depth Anything V2 Base/Small leyendo el tensor Float32 crudo + curva sin blur de silueta)
 *
 * Las librerías pesadas (@mediapipe/tasks-vision y @huggingface/transformers) se cargan
 * con dynamic import() solo cuando el usuario aplica el efecto (0 KB en carga inicial).
 */

import { isMonchiEditorDesktop } from "./desktopBridge";

// ---------------------------------------------------------------------------
// 1. SLIT-SCAN (buffer circular ligero de fotogramas)
// ---------------------------------------------------------------------------

interface SlitScanState {
  w: number;
  h: number;
  bufW: number;
  bufH: number;
  frames: HTMLCanvasElement[];
  maxFrames: number;
  writeIdx: number;
  count: number;
  lastTimeSec: number;
}

const slitScanMap = new WeakMap<HTMLCanvasElement, SlitScanState>();

function getSlitScanState(canvas: HTMLCanvasElement): SlitScanState {
  const existing = slitScanMap.get(canvas);
  if (existing && existing.w === canvas.width && existing.h === canvas.height) {
    return existing;
  }
  const w = Math.max(64, canvas.width);
  const h = Math.max(64, canvas.height);
  const bufW = Math.min(360, w);
  const bufH = Math.max(64, Math.round((h / Math.max(1, w)) * bufW));
  const state: SlitScanState = {
    w,
    h,
    bufW,
    bufH,
    frames: [],
    maxFrames: 36,
    writeIdx: 0,
    count: 0,
    lastTimeSec: -999,
  };
  slitScanMap.set(canvas, state);
  return state;
}

export function applySlitScanEffect(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  intensity = 65,
  vertical = false
): void {
  const st = getSlitScanState(ctx.canvas);
  const dt = timeSec - st.lastTimeSec;
  if (dt < -0.05 || dt > 0.7) {
    st.count = 0;
    st.writeIdx = 0;
  }

  let slot = st.frames[st.writeIdx];
  if (!slot) {
    slot = document.createElement("canvas");
    slot.width = st.bufW;
    slot.height = st.bufH;
    st.frames[st.writeIdx] = slot;
  }
  const sctx = slot.getContext("2d");
  if (!sctx) return;
  sctx.drawImage(ctx.canvas, 0, 0, st.bufW, st.bufH);

  const newestIdx = st.writeIdx;
  st.writeIdx = (st.writeIdx + 1) % st.maxFrames;
  if (st.count < st.maxFrames) st.count++;
  st.lastTimeSec = timeSec;

  if (st.count < 2) return;

  const slices = 48;
  const maxDelay = Math.max(2, Math.min(st.count - 1, Math.round((intensity / 100) * (st.maxFrames - 1))));

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = "none";

  for (let i = 0; i < slices; i++) {
    const frac = i / (slices - 1);
    const delay = Math.round(frac * maxDelay);
    const idx = (newestIdx - delay + st.maxFrames) % st.maxFrames;
    const f = st.frames[idx];
    if (!f) continue;

    if (vertical) {
      const sx = (i / slices) * st.bufW;
      const sw = st.bufW / slices + 0.5;
      const dx = (i / slices) * st.w;
      const dw = st.w / slices + 0.8;
      ctx.drawImage(f, sx, 0, sw, st.bufH, dx, 0, dw, st.h);
    } else {
      const sy = (i / slices) * st.bufH;
      const sh = st.bufH / slices + 0.5;
      const dy = (i / slices) * st.h;
      const dh = st.h / slices + 0.8;
      ctx.drawImage(f, 0, sy, st.bufW, sh, 0, dy, st.w, dh);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 2. PIXEL PERSONA (segmentación MediaPipe + mosaico RGBA duro con pulso BPM)
// ---------------------------------------------------------------------------

export interface PrecomputedMaskStrip {
  mediaId: string;
  duration: number;
  frames: HTMLCanvasElement[]; // máscaras alfa (blanco=persona, transparente=fondo)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedSegmenter: any = null;

async function getPersonSegmenter() {
  if (cachedSegmenter) return cachedSegmenter;
  const vision = await import("@mediapipe/tasks-vision");
  const fileset = await vision.FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
  );
  const modelUrl =
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";
  try {
    cachedSegmenter = await vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
      runningMode: "IMAGE",
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  } catch {
    cachedSegmenter = await vision.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      runningMode: "IMAGE",
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
  }
  return cachedSegmenter;
}

function seekVideo(vid: HTMLVideoElement, targetSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, (vid.duration || 0) - 0.02), targetSec));
  if (Math.abs(vid.currentTime - clamped) < 0.015 && vid.readyState >= 2) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      vid.removeEventListener("seeked", finish);
      vid.removeEventListener("error", finish);
      resolve();
    };
    const t = window.setTimeout(finish, 800);
    vid.addEventListener("seeked", () => { window.clearTimeout(t); finish(); }, { once: true });
    vid.addEventListener("error", () => { window.clearTimeout(t); finish(); }, { once: true });
    try { vid.currentTime = clamped; } catch { window.clearTimeout(t); finish(); }
  });
}

function maskCanvasFromConfidence(conf: Float32Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < conf.length; i++) {
    // Umbral nítido sobre la persona (sin halo sucio alrededor)
    const v = conf[i];
    const a = v > 0.55 ? 255 : v < 0.35 ? 0 : Math.round(((v - 0.35) / 0.2) * 255);
    const j = i * 4;
    img.data[j] = 255;
    img.data[j + 1] = 255;
    img.data[j + 2] = 255;
    img.data[j + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export async function precomputePersonMasks(
  blob: Blob,
  kind: "video" | "image",
  mediaId: string,
  duration: number,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<PrecomputedMaskStrip> {
  const segmenter = await getPersonSegmenter();
  const url = URL.createObjectURL(blob);
  try {
    if (kind === "image") {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("No se pudo leer la imagen para Pixel persona"));
        el.src = url;
      });
      const workW = Math.min(384, img.naturalWidth);
      const workH = Math.max(64, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * workW));
      const c = document.createElement("canvas");
      c.width = workW;
      c.height = workH;
      c.getContext("2d")!.drawImage(img, 0, 0, workW, workH);
      const res = segmenter.segment(c);
      const conf = res.confidenceMasks?.[0]?.getAsFloat32Array();
      const mask = conf ? maskCanvasFromConfidence(conf, workW, workH) : c;
      res.close?.();
      onProgress?.(100);
      return { mediaId, duration: Math.max(0.5, duration), frames: [mask] };
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = url;
    vid.load();
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(resolve, 6000);
      vid.onloadedmetadata = () => { window.clearTimeout(t); resolve(); };
      vid.onerror = () => { window.clearTimeout(t); reject(new Error("No se pudo abrir el vídeo")); };
    });

    const vw = vid.videoWidth || 360;
    const vh = vid.videoHeight || 640;
    const workW = 288;
    const workH = Math.max(96, Math.round((vh / Math.max(1, vw)) * workW));
    const c = document.createElement("canvas");
    c.width = workW;
    c.height = workH;
    const cctx = c.getContext("2d")!;

    const fps = 12;
    const total = Math.min(240, Math.max(2, Math.ceil(duration * fps)));
    const frames: HTMLCanvasElement[] = [];

    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
      const tSec = Math.min(duration, (i / Math.max(1, total - 1)) * duration);
      await seekVideo(vid, tSec);
      cctx.drawImage(vid, 0, 0, workW, workH);
      const res = segmenter.segment(c);
      const conf = res.confidenceMasks?.[0]?.getAsFloat32Array();
      if (conf) {
        frames.push(maskCanvasFromConfidence(conf, workW, workH));
      }
      res.close?.();
      if (onProgress && (i % 3 === 0 || i === total - 1)) {
        onProgress(Math.round(((i + 1) / total) * 100));
      }
    }
    return { mediaId, duration, frames };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let ppLayerCanvas: HTMLCanvasElement | null = null;
let ppGridCanvas: HTMLCanvasElement | null = null;

/**
 * Compone el efecto Pixel persona exacto (fondo intacto, persona pixelada en rejilla
 * fija al fotograma incluyendo canal alfa, con pulso sincronizado al BPM).
 */
export function drawPixelPersonOverlay(
  ctx: CanvasRenderingContext2D,
  strip: PrecomputedMaskStrip,
  srcTimeSec: number,
  timelineSec: number,
  bpm: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  opts: { maxIntensity: number; beatPulse: boolean }
): void {
  if (!strip.frames.length) return;
  const idx = Math.min(
    strip.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, strip.duration)) * (strip.frames.length - 1)))
  );
  const mask = strip.frames[idx];
  if (!mask) return;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const maxFrac = 0.02 + (Math.max(5, Math.min(100, opts.maxIntensity)) / 100) * 0.085; // hasta ~10.5 % del ancho

  let blockFrac = maxFrac;
  if (opts.beatPulse) {
    // Pulso de 2 tiempos (1-2s): limpio -> fino -> medio -> pico -> limpio
    const beats = (timelineSec * Math.max(40, bpm)) / 60;
    const cycle = (beats % 4) / 4; // 0..1 cada compás
    const env = Math.sin(cycle * Math.PI); // 0 -> 1 -> 0
    const shaped = Math.pow(Math.max(0, env), 1.6);
    if (shaped < 0.08) return; // momento limpio del pulso
    blockFrac = 0.015 + shaped * (maxFrac - 0.015);
  }

  const blockPx = Math.max(4, Math.round(w * blockFrac));
  const gw = Math.max(8, Math.round(w / blockPx));
  const gh = Math.max(8, Math.round(h / blockPx));

  if (!ppLayerCanvas) ppLayerCanvas = document.createElement("canvas");
  if (ppLayerCanvas.width !== w || ppLayerCanvas.height !== h) {
    ppLayerCanvas.width = w;
    ppLayerCanvas.height = h;
  }
  const lctx = ppLayerCanvas.getContext("2d")!;
  lctx.clearRect(0, 0, w, h);
  // 1) Dibujar máscara en la región del vídeo
  lctx.globalCompositeOperation = "source-over";
  lctx.drawImage(mask, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
  // 2) Recortar solo la persona desde el fotograma original
  lctx.globalCompositeOperation = "source-in";
  lctx.drawImage(ctx.canvas, 0, 0, w, h);
  lctx.globalCompositeOperation = "source-over";

  // 3) Pixelar RGB + Alfa a la rejilla anclada al fotograma
  if (!ppGridCanvas) ppGridCanvas = document.createElement("canvas");
  if (ppGridCanvas.width !== gw || ppGridCanvas.height !== gh) {
    ppGridCanvas.width = gw;
    ppGridCanvas.height = gh;
  }
  const gctx = ppGridCanvas.getContext("2d")!;
  gctx.clearRect(0, 0, gw, gh);
  gctx.imageSmoothingEnabled = true;
  gctx.drawImage(ppLayerCanvas, 0, 0, gw, gh);

  // 4) Componer la capa pixelada con bordes duros (vecino más cercano) sobre el fondo limpio
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(ppGridCanvas, 0, 0, gw, gh, 0, 0, w, h);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 3. PROFUNDIDAD (Depth Anything V2 Base/Small con Float32 crudo sin blur de silueta)
// ---------------------------------------------------------------------------

export interface PrecomputedDepthStrip {
  mediaId: string;
  duration: number;
  modelUsed: string;
  frames: Array<{ data: Float32Array; width: number; height: number }>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedDepthPipe: any = null;
let cachedDepthModelName = "";

async function getDepthEstimator(onModelProgress?: (pct: number) => void) {
  if (cachedDepthPipe) return { pipe: cachedDepthPipe, model: cachedDepthModelName };

  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;

  let device: "webgpu" | "wasm" = "wasm";
  let dtype: "fp16" | "q8" = "q8";
  try {
    const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (nav.gpu && (await nav.gpu.requestAdapter())) {
      device = "webgpu";
      dtype = "fp16";
    }
  } catch {
    /* fallback wasm */
  }

  // En Monchi Editor (Windows) o PC con WebGPU usamos modelo Base para siluetas mucho más limpias
  const modelId =
    isMonchiEditorDesktop() || device === "webgpu"
      ? "onnx-community/depth-anything-v2-base"
      : "onnx-community/depth-anything-v2-small";

  cachedDepthPipe = await pipeline("depth-estimation", modelId, {
    device,
    dtype,
    progress_callback: (p: { status?: string; loaded?: number; total?: number }) => {
      if (p.status === "progress" && p.total && onModelProgress) {
        onModelProgress(Math.round((p.loaded! / p.total) * 100));
      }
    },
  });
  cachedDepthModelName = modelId.includes("base") ? "Depth V2 Base" : "Depth V2 Small";
  return { pipe: cachedDepthPipe, model: cachedDepthModelName };
}

export async function precomputeDepthMaps(
  blob: Blob,
  kind: "video" | "image",
  mediaId: string,
  duration: number,
  onProgress?: (pct: number, stage?: string) => void,
  signal?: AbortSignal
): Promise<PrecomputedDepthStrip> {
  onProgress?.(2, "Cargando modelo de profundidad (solo la primera vez)…");
  const { pipe, model } = await getDepthEstimator((mp) =>
    onProgress?.(Math.min(35, Math.round(mp * 0.35)), `Descargando ${model || "modelo"} (${mp}%)…`)
  );
  const { RawImage } = await import("@huggingface/transformers");

  const runOnCanvas = async (c: HTMLCanvasElement) => {
    const rawImg = await RawImage.fromCanvas(c);
    const out = await pipe(rawImg);
    // Usar tensor Float32 crudo `predicted_depth` (evita banding de 8 bits)
    const tensor = out.predicted_depth;
    if (tensor && tensor.data && tensor.dims) {
      const h = tensor.dims[tensor.dims.length - 2];
      const w = tensor.dims[tensor.dims.length - 1];
      return { data: Float32Array.from(tensor.data as Float32Array), width: w, height: h };
    }
    const d = out.depth;
    const arr = new Float32Array(d.width * d.height);
    for (let i = 0; i < arr.length; i++) arr[i] = d.data[i * d.channels];
    return { data: arr, width: d.width, height: d.height };
  };

  const url = URL.createObjectURL(blob);
  try {
    if (kind === "image") {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("No se pudo leer la imagen para Profundidad"));
        el.src = url;
      });
      const maxSide = 518;
      const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(14, Math.round((img.naturalWidth * s) / 14) * 14);
      c.height = Math.max(14, Math.round((img.naturalHeight * s) / 14) * 14);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      onProgress?.(65, `Calculando mapa de profundidad (${model})…`);
      const frame = await runOnCanvas(c);
      onProgress?.(100, "Mapa de profundidad listo");
      return { mediaId, duration: Math.max(0.5, duration), modelUsed: model, frames: [frame] };
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.src = url;
    vid.load();
    await new Promise<void>((resolve, reject) => {
      const t = window.setTimeout(resolve, 6000);
      vid.onloadedmetadata = () => { window.clearTimeout(t); resolve(); };
      vid.onerror = () => { window.clearTimeout(t); reject(new Error("No se pudo abrir el vídeo")); };
    });

    const maxSide = 392;
    const s = Math.min(1, maxSide / Math.max(vid.videoWidth || 360, vid.videoHeight || 640));
    const c = document.createElement("canvas");
    c.width = Math.max(14, Math.round(((vid.videoWidth || 360) * s) / 14) * 14);
    c.height = Math.max(14, Math.round(((vid.videoHeight || 640) * s) / 14) * 14);
    const cctx = c.getContext("2d")!;

    const fps = 8;
    const total = Math.min(120, Math.max(2, Math.ceil(duration * fps)));
    const frames: Array<{ data: Float32Array; width: number; height: number }> = [];

    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
      const tSec = Math.min(duration, (i / Math.max(1, total - 1)) * duration);
      await seekVideo(vid, tSec);
      cctx.drawImage(vid, 0, 0, c.width, c.height);
      frames.push(await runOnCanvas(c));
      onProgress?.(
        35 + Math.round(((i + 1) / total) * 65),
        `Calculando profundidad (${i + 1}/${total})…`
      );
    }
    return { mediaId, duration, modelUsed: model, frames };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let depthOffCanvas: HTMLCanvasElement | null = null;

/**
 * Dibuja el mapa de profundidad B/N con curva no lineal (fondo a negro puro #000,
 * sujeto cercano a blanco brillante #fff con silueta nítida, sin blur destructivo).
 */
export function drawDepthOverlay(
  ctx: CanvasRenderingContext2D,
  strip: PrecomputedDepthStrip,
  srcTimeSec: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  opts: { contrast: number; nearBoost: number; invert: boolean }
): void {
  if (!strip.frames.length) return;
  const idx = Math.min(
    strip.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, strip.duration)) * (strip.frames.length - 1)))
  );
  const f = strip.frames[idx];
  if (!f) return;

  if (!depthOffCanvas) depthOffCanvas = document.createElement("canvas");
  if (depthOffCanvas.width !== f.width || depthOffCanvas.height !== f.height) {
    depthOffCanvas.width = f.width;
    depthOffCanvas.height = f.height;
  }
  const octx = depthOffCanvas.getContext("2d")!;
  const img = octx.createImageData(f.width, f.height);

  // Percentiles 4 % y 98.5 % para fondo negro puro y sujeto blanco brillante
  const sorted = Float32Array.from(f.data).sort();
  const lo = sorted[Math.floor(sorted.length * 0.04)];
  const hi = sorted[Math.floor(sorted.length * 0.985)];
  const span = Math.max(1e-6, hi - lo);

  // Curva gamma + S-curve nítida
  const gamma = 1.65 - (Math.max(0, Math.min(100, opts.nearBoost)) / 100) * 1.1; // 1.65..0.55
  const k = 0.85 + (Math.max(0, Math.min(100, opts.contrast)) / 100) * 1.4;

  for (let i = 0; i < f.data.length; i++) {
    let v = (f.data[i] - lo) / span;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    if (opts.invert) v = 1 - v;
    v = Math.pow(v, gamma);
    // S-curve suave que empuja fondo lejano a negro puro y cercano a blanco limpio
    v = Math.min(1, Math.max(0, (v - 0.48) * k + 0.5));
    v = v * v * (3 - 2 * v);
    const g = Math.round(v * 255);
    const j = i * 4;
    img.data[j] = g;
    img.data[j + 1] = g;
    img.data[j + 2] = g;
    img.data[j + 3] = 255;
  }
  octx.putImageData(img, 0, 0);

  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(depthOffCanvas, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
  ctx.restore();
}
