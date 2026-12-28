/**
 * Motores de efectos pesados (Fase 4) para Monchi Editor (Windows) y escritorio:
 *   1. Slit-scan (buffer circular de fotogramas recientes en bandas temporales)
 *   2. Pixel persona (segmentación de persona con MediaPipe + mosaico RGBA duro con pulso al BPM)
 *   3. Profundidad (Depth Anything V2 Base/Small leyendo el tensor Float32 crudo + curva sin blur de silueta)
 *
 * Las librerías pesadas (@mediapipe/tasks-vision y @huggingface/transformers) se cargan
 * con dynamic import() solo cuando el usuario aplica el efecto (0 KB en carga inicial).
 */

import { computeDepthNativeDesktop, isMonchiEditorDesktop } from "./desktopBridge";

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
  const bufW = Math.min(280, w);
  const bufH = Math.max(64, Math.round((h / Math.max(1, w)) * bufW));
  const state: SlitScanState = {
    w,
    h,
    bufW,
    bufH,
    frames: [],
    maxFrames: 24,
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
// 2. PIXEL PERSONA (segmentación MediaPipe + ajuste de silueta customizable en tiempo real)
// ---------------------------------------------------------------------------

export interface RawMaskFrame {
  data: Uint8Array; // confianza 0..255 (255 = persona segura, 0 = fondo)
  width: number;
  height: number;
}

export interface PrecomputedMaskStrip {
  mediaId: string;
  duration: number;
  frames: RawMaskFrame[];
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

function rawMaskFromConfidence(conf: Float32Array, w: number, h: number): RawMaskFrame {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length && i < conf.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(conf[i] * 255)));
  }
  return { data: out, width: w, height: h };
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
      const mask = conf
        ? rawMaskFromConfidence(conf, workW, workH)
        : { data: new Uint8Array(workW * workH), width: workW, height: workH };
      res.close?.();
      onProgress?.(100);
      return { mediaId, duration: Math.max(0.5, duration), frames: [mask] };
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.style.cssText =
      "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;";
    document.body.appendChild(vid);
    try {
      vid.src = url;
      vid.load();
      await new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(resolve, 6000);
        vid.onloadeddata = () => { window.clearTimeout(t); resolve(); };
        vid.onerror = () => { window.clearTimeout(t); reject(new Error("No se pudo abrir el vídeo")); };
      });

      const vw = vid.videoWidth || 360;
      const vh = vid.videoHeight || 640;
      const workW = 320;
      const workH = Math.max(96, Math.round((vh / Math.max(1, vw)) * workW));
      const c = document.createElement("canvas");
      c.width = workW;
      c.height = workH;
      const cctx = c.getContext("2d")!;

      const fps = 12;
      const total = Math.min(240, Math.max(2, Math.ceil(duration * fps)));
      const frames: RawMaskFrame[] = [];

      for (let i = 0; i < total; i++) {
        if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
        const tSec = Math.min(duration, (i / Math.max(1, total - 1)) * duration);
        await seekVideo(vid, tSec);
        cctx.drawImage(vid, 0, 0, workW, workH);
        const res = segmenter.segment(c);
        const conf = res.confidenceMasks?.[0]?.getAsFloat32Array();
        if (conf) {
          frames.push(rawMaskFromConfidence(conf, workW, workH));
        }
        res.close?.();
        if (onProgress && (i % 3 === 0 || i === total - 1)) {
          onProgress(Math.round(((i + 1) / total) * 100));
        }
      }
      return { mediaId, duration, frames };
    } finally {
      vid.pause();
      vid.removeAttribute("src");
      vid.remove();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

let ppLayerCanvas: HTMLCanvasElement | null = null;
let ppGridCanvas: HTMLCanvasElement | null = null;
let ppMaskCanvas: HTMLCanvasElement | null = null;

/**
 * Compone el efecto Pixel persona con ajuste de silueta customizable en tiempo real:
 * - `tightness` 0..100 (por defecto 40 = ligeramente holgado, nada agresivo):
 *   - 0..40: holgado (bloques cuadrados sobresaliendo un poco de la silueta)
 *   - 41..70: equilibrado (silueta natural)
 *   - 71..100: ceñido (pegado al contorno exacto)
 */
export function drawPixelPersonOverlay(
  ctx: CanvasRenderingContext2D,
  strip: PrecomputedMaskStrip,
  srcTimeSec: number,
  timelineSec: number,
  bpm: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  opts: { maxIntensity: number; beatPulse: boolean; tightness?: number }
): void {
  if (!strip.frames.length) return;
  const idx = Math.min(
    strip.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, strip.duration)) * (strip.frames.length - 1)))
  );
  const frame = strip.frames[idx];
  if (!frame) return;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const maxFrac = 0.014 + (Math.max(5, Math.min(100, opts.maxIntensity)) / 100) * 0.068;

  let blockFrac = maxFrac;
  if (opts.beatPulse) {
    const beats = (timelineSec * Math.max(40, bpm)) / 60;
    const cycle = (beats % 4) / 4;
    const env = Math.sin(cycle * Math.PI);
    const shaped = Math.pow(Math.max(0, env), 1.4);
    if (shaped < 0.06) return;
    blockFrac = 0.012 + shaped * (maxFrac - 0.012);
  }

  const blockPx = Math.max(4, Math.round(w * blockFrac));
  const gw = Math.max(8, Math.round(w / blockPx));
  const gh = Math.max(8, Math.round(h / blockPx));

  // Construir máscara dinámica según el slider `tightness` (0 = muy holgado, 100 = muy ceñido)
  const tight = Math.max(0, Math.min(100, opts.tightness ?? 40));
  const thresh = Math.round((0.18 + (tight / 100) * 0.56) * 255); // 46..189
  if (!ppMaskCanvas) ppMaskCanvas = document.createElement("canvas");
  if (ppMaskCanvas.width !== frame.width || ppMaskCanvas.height !== frame.height) {
    ppMaskCanvas.width = frame.width;
    ppMaskCanvas.height = frame.height;
  }
  const mctx = ppMaskCanvas.getContext("2d")!;
  const mImg = mctx.createImageData(frame.width, frame.height);
  const softBand = 24;
  for (let i = 0; i < frame.data.length; i++) {
    const c = frame.data[i];
    let a = 0;
    if (c >= thresh + softBand) a = 255;
    else if (c > thresh - softBand) {
      a = Math.round(((c - (thresh - softBand)) / (softBand * 2)) * 255);
    }
    const j = i * 4;
    mImg.data[j] = 255;
    mImg.data[j + 1] = 255;
    mImg.data[j + 2] = 255;
    mImg.data[j + 3] = a;
  }
  mctx.putImageData(mImg, 0, 0);

  // Si el usuario quiere un borde más holgado/bloques cuadrados (< 45), aplicamos la máscara en la rejilla de bloques
  if (!ppGridCanvas) ppGridCanvas = document.createElement("canvas");
  if (ppGridCanvas.width !== gw || ppGridCanvas.height !== gh) {
    ppGridCanvas.width = gw;
    ppGridCanvas.height = gh;
  }
  const gctx = ppGridCanvas.getContext("2d")!;
  gctx.clearRect(0, 0, gw, gh);
  gctx.imageSmoothingEnabled = true;
  gctx.drawImage(ctx.canvas, 0, 0, gw, gh);

  if (!ppLayerCanvas) ppLayerCanvas = document.createElement("canvas");
  if (ppLayerCanvas.width !== w || ppLayerCanvas.height !== h) {
    ppLayerCanvas.width = w;
    ppLayerCanvas.height = h;
  }
  const lctx = ppLayerCanvas.getContext("2d")!;
  lctx.clearRect(0, 0, w, h);

  if (tight < 45) {
    // Modo bloques holgados: la propia rejilla de bloques recorta la silueta (look mosaico más abierto)
    gctx.globalCompositeOperation = "destination-in";
    gctx.drawImage(
      ppMaskCanvas,
      (drawRect.dx / w) * gw,
      (drawRect.dy / h) * gh,
      (drawRect.dw / w) * gw,
      (drawRect.dh / h) * gh
    );
    gctx.globalCompositeOperation = "source-over";
    lctx.imageSmoothingEnabled = false;
    lctx.drawImage(ppGridCanvas, 0, 0, gw, gh, 0, 0, w, h);
  } else {
    // Modo equilibrado/ceñido: pixelar el frame y recortar con la silueta suave/nítida
    lctx.globalCompositeOperation = "source-over";
    lctx.imageSmoothingEnabled = true;
    const expandPx = Math.max(0, Math.round(((70 - tight) / 30) * 6));
    if (expandPx > 0) lctx.filter = `blur(${expandPx}px)`;
    lctx.drawImage(ppMaskCanvas, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
    lctx.filter = "none";
    lctx.globalCompositeOperation = "source-in";
    lctx.imageSmoothingEnabled = false;
    lctx.drawImage(ppGridCanvas, 0, 0, gw, gh, 0, 0, w, h);
    lctx.globalCompositeOperation = "source-over";
  }

  ctx.save();
  ctx.drawImage(ppLayerCanvas, 0, 0);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 3. PROFUNDIDAD (Nativo Rust ONNX Runtime + GPU DirectML en Windows; WebGPU 518px en web)
// ---------------------------------------------------------------------------

export interface PrecomputedDepthStrip {
  mediaId: string;
  duration: number;
  modelUsed: string;
  frames: Array<{ data: Uint8Array; width: number; height: number }>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedDepthPipe: any = null;
let cachedDepthModelName = "";

/** Libera modelos IA residentes en memoria al salir del editor. */
export function disposeAiModels(): void {
  try {
    cachedDepthPipe?.dispose?.();
  } catch {
    /* ignore */
  }
  cachedDepthPipe = null;
  cachedDepthModelName = "";
  try {
    cachedSegmenter?.close?.();
  } catch {
    /* ignore */
  }
  cachedSegmenter = null;
}

function normalizeFloatToU8(raw: Float32Array | Uint8Array): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < raw.length; i += 4) {
    const v = raw[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1e-6, hi - lo);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const n = (raw[i] - lo) / span;
    out[i] = n <= 0 ? 0 : n >= 1 ? 255 : Math.round(n * 255);
  }
  return out;
}

async function getDepthEstimator(
  onModelProgress?: (pct: number) => void,
  forceWasm = false
) {
  if (cachedDepthPipe && (!forceWasm || cachedDepthModelName.includes("WASM"))) {
    return { pipe: cachedDepthPipe, model: cachedDepthModelName };
  }

  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowLocalModels = false;

  const modelId = "onnx-community/depth-anything-v2-small";
  const progressCb = (p: { status?: string; loaded?: number; total?: number }) => {
    if (p.status === "progress" && p.total && onModelProgress) {
      onModelProgress(Math.round((p.loaded! / p.total) * 100));
    }
  };

  if (!forceWasm) {
    try {
      const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
      if (nav.gpu && (await nav.gpu.requestAdapter())) {
        cachedDepthPipe = await pipeline("depth-estimation", modelId, {
          device: "webgpu",
          dtype: "q8",
          progress_callback: progressCb,
        });
        cachedDepthModelName = "Depth V2 Small (WebGPU q8)";
        return { pipe: cachedDepthPipe, model: cachedDepthModelName };
      }
    } catch {
      /* fallback automático a WASM q8 si WebGPU falla */
    }
  }

  cachedDepthPipe = await pipeline("depth-estimation", modelId, {
    device: "wasm",
    dtype: "q8",
    progress_callback: progressCb,
  });
  cachedDepthModelName = "Depth V2 Small (WASM q8)";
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
  // En la app de escritorio Windows, usar Depth Anything V2 nativo con DirectML (staging por chunks de 3MB sin límite de RAM)
  if (isMonchiEditorDesktop()) {
    onProgress?.(5, "Iniciando Depth Anything V2 nativo (GPU DirectML)…");
    let unlisten: (() => void) | null = null;
    try {
      const w = window as unknown as {
        __TAURI__?: {
          event?: {
            listen?: (
              ev: string,
              cb: (e: { payload: { pct: number; stage: string } }) => void
            ) => Promise<() => void>;
          };
        };
      };
      if (w.__TAURI__?.event?.listen) {
        unlisten = await w.__TAURI__.event.listen("depth-progress", (ev) => {
          onProgress?.(ev.payload.pct, ev.payload.stage);
        });
      }
    } catch {
      /* ignore optional event listener */
    }
    try {
      const native = await computeDepthNativeDesktop(blob, kind, 10, duration);
      if (native && native.frames.length > 0) {
        onProgress?.(100, `Mapa 3D listo (${native.modelUsed})`);
        return {
          mediaId,
          duration: Math.max(0.5, duration),
          modelUsed: native.modelUsed,
          frames: native.frames.map((data) => ({
            data,
            width: native.width,
            height: native.height,
          })),
        };
      }
    } catch (nativeErr) {
      console.warn("[Depth] Motor nativo falló, cambiando a WebGPU/WASM q8:", nativeErr);
      onProgress?.(8, "Cambiando a motor Depth V2 integrado (WebGPU/WASM)…");
    } finally {
      unlisten?.();
    }
  }

  onProgress?.(2, "Cargando Depth Anything V2 (solo la primera vez)…");
  let { pipe, model } = await getDepthEstimator((mp) =>
    onProgress?.(
      Math.min(35, Math.round(mp * 0.35)),
      `Descargando Depth V2 Small (${mp}%)…`
    )
  );
  const { RawImage } = await import("@huggingface/transformers");

  const runOnCanvas = async (c: HTMLCanvasElement) => {
    const cctx = c.getContext("2d", { willReadFrequently: true })!;
    const rgba = cctx.getImageData(0, 0, c.width, c.height);
    const rawImg = new RawImage(rgba.data, c.width, c.height, 4);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let out: any;
    try {
      out = await pipe(rawImg);
    } catch {
      // Si WebGPU falla al inferir, reintentar automáticamente en WASM q8
      if (!model.includes("WASM")) {
        cachedDepthPipe = null;
        const fallbackRes = await getDepthEstimator(undefined, true);
        pipe = fallbackRes.pipe;
        model = fallbackRes.model;
        out = await pipe(rawImg);
      } else {
        throw new Error("No se pudo ejecutar la inferencia de profundidad");
      }
    }

    const tensor = out.predicted_depth;
    if (tensor && tensor.data && tensor.dims) {
      const h = tensor.dims[tensor.dims.length - 2];
      const w = tensor.dims[tensor.dims.length - 1];
      return { data: normalizeFloatToU8(tensor.data as Float32Array), width: w, height: h };
    }
    const d = out.depth;
    const arr = new Uint8Array(d.width * d.height);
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
      const c = document.createElement("canvas");
      c.width = 518;
      c.height = 518;
      c.getContext("2d")!.drawImage(img, 0, 0, 518, 518);
      onProgress?.(65, `Calculando mapa de profundidad 3D (${model})…`);
      const frame = await runOnCanvas(c);
      onProgress?.(100, "Mapa de profundidad 3D listo");
      return { mediaId, duration: Math.max(0.5, duration), modelUsed: model, frames: [frame] };
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    vid.style.cssText =
      "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.001;pointer-events:none;";
    document.body.appendChild(vid);
    try {
      vid.src = url;
      vid.load();
      await new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(resolve, 6000);
        vid.onloadeddata = () => { window.clearTimeout(t); resolve(); };
        vid.onerror = () => { window.clearTimeout(t); reject(new Error("No se pudo abrir el vídeo")); };
      });

      const c = document.createElement("canvas");
      c.width = 392;
      c.height = 392;
      const cctx = c.getContext("2d")!;

      const fps = 8;
      const total = Math.min(120, Math.max(2, Math.ceil(duration * fps)));
      const frames: Array<{ data: Uint8Array; width: number; height: number }> = [];

      for (let i = 0; i < total; i++) {
        if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
        const tSec = Math.min(duration, (i / Math.max(1, total - 1)) * duration);
        await seekVideo(vid, tSec);
        cctx.drawImage(vid, 0, 0, c.width, c.height);
        frames.push(await runOnCanvas(c));
        onProgress?.(
          35 + Math.round(((i + 1) / total) * 65),
          `Calculando profundidad 3D (${i + 1}/${total})…`
        );
      }
      return { mediaId, duration, modelUsed: model, frames };
    } finally {
      vid.pause();
      vid.removeAttribute("src");
      vid.remove();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

let depthOffCanvas: HTMLCanvasElement | null = null;
let depthOffImg: ImageData | null = null;

/**
 * Dibuja el mapa de profundidad B/N real estilo Depth Anything V2:
 * - Fondo lejano limpio a negro puro (#000) según `nearBoost` (corte de fondo)
 * - Objetos cercanos y persona en escala de grises escultórica nítida (#fff)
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
    depthOffImg = null;
  }
  const octx = depthOffCanvas.getContext("2d")!;
  if (!depthOffImg || depthOffImg.width !== f.width || depthOffImg.height !== f.height) {
    depthOffImg = octx.createImageData(f.width, f.height);
  }
  const img = depthOffImg;

  // Corte de fondo (black floor) y techo blanco según sliders
  const blackFloor = 0.02 + (Math.max(0, Math.min(100, opts.nearBoost)) / 100) * 0.42;
  const contrastPow = 1.6 - (Math.max(0, Math.min(100, opts.contrast)) / 100) * 0.95; // 1.6..0.65

  let lo = 255;
  let hi = 0;
  for (let i = 0; i < f.data.length; i += 4) {
    const v = f.data[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);

  for (let i = 0; i < f.data.length; i++) {
    let v = (f.data[i] - lo) / span;
    if (v < 0) v = 0;
    else if (v > 1) v = 1;
    // Empujar fondo lejano a negro limpio conservando silueta nítida de objetos cercanos
    v = (v - blackFloor) / Math.max(0.15, 1 - blackFloor);
    if (v < 0) v = 0;
    else if (v > 1) v = 1;
    v = Math.pow(v, contrastPow);
    if (opts.invert) v = 1 - v;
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

// ---------------------------------------------------------------------------
// 4. CORTE RÍTMICO TIPO GROSS CLIP (sincronizado al BPM del proyecto)
// ---------------------------------------------------------------------------

interface GrossClipFrameEntry {
  canvas: HTMLCanvasElement;
  timeSec: number;
}

interface GrossClipState {
  w: number;
  h: number;
  bufW: number;
  bufH: number;
  frames: GrossClipFrameEntry[];
  maxFrames: number;
  writeIdx: number;
  count: number;
  lastTimeSec: number;
}

const grossClipMap = new WeakMap<HTMLCanvasElement, GrossClipState>();

function getGrossClipState(canvas: HTMLCanvasElement): GrossClipState {
  const existing = grossClipMap.get(canvas);
  if (existing && existing.w === canvas.width && existing.h === canvas.height) {
    return existing;
  }
  const w = Math.max(64, canvas.width);
  const h = Math.max(64, canvas.height);
  const bufW = Math.min(360, w);
  const bufH = Math.max(64, Math.round((h / Math.max(1, w)) * bufW));
  const state: GrossClipState = {
    w,
    h,
    bufW,
    bufH,
    frames: [],
    maxFrames: 48,
    writeIdx: 0,
    count: 0,
    lastTimeSec: -999,
  };
  grossClipMap.set(canvas, state);
  return state;
}

/** Libera canvases temporales pesados al salir o cambiar de proyecto. */
export function releaseHeavyEffectCaches(): void {
  for (const c of [
    ppLayerCanvas,
    ppGridCanvas,
    ppMaskCanvas,
    depthOffCanvas,
    pmLayerCanvas,
    pmMaskCanvas,
    procFillCanvas,
  ]) {
    if (c) {
      c.width = 1;
      c.height = 1;
    }
  }
  depthOffImg = null;
  procFillImg = null;
}

export interface GrossClipOptions {
  bpm: number;
  downbeatSec?: number;
  timeSlot:
    | "off"
    | "halftime"
    | "stutter"
    | "beat1x4"
    | "tapestop"
    | "tapestart"
    | "freeze4"
    | "freezedown"
    | "shuffle"
    | "scratch";
  gateSlot: "off" | "eighth" | "sixteenth" | "offbeat" | "beats13" | "tranceA" | "black4";
  timeMix?: number; // 0..100
  gateDepth?: number; // 0..100
}

const TRANCE_A_16 = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1];
const SHUFFLE_8_MAP = [0, 0, 1, 1, 2, 4, 3, 5];

function findFrameClosestToTime(
  st: GrossClipState,
  newestIdx: number,
  targetTimeSec: number
): HTMLCanvasElement | null {
  if (st.count <= 1) return null;
  let bestCanvas: HTMLCanvasElement | null = null;
  let bestErr = Infinity;
  for (let offset = 0; offset < st.count; offset++) {
    const idx = (newestIdx - offset + st.maxFrames) % st.maxFrames;
    const entry = st.frames[idx];
    if (!entry) continue;
    const err = Math.abs(entry.timeSec - targetTimeSec);
    if (err < bestErr) {
      bestErr = err;
      bestCanvas = entry.canvas;
    }
  }
  return bestCanvas;
}

export function applyGrossClipEffect(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  opts: GrossClipOptions
): void {
  const st = getGrossClipState(ctx.canvas);
  const dt = timeSec - st.lastTimeSec;
  if (dt < -0.05 || dt > 0.7) {
    st.count = 0;
    st.writeIdx = 0;
  }

  let entry = st.frames[st.writeIdx];
  if (!entry) {
    const c = document.createElement("canvas");
    c.width = st.bufW;
    c.height = st.bufH;
    entry = { canvas: c, timeSec };
    st.frames[st.writeIdx] = entry;
  }
  entry.canvas.getContext("2d")!.drawImage(ctx.canvas, 0, 0, st.bufW, st.bufH);
  entry.timeSec = timeSec;
  const newestIdx = st.writeIdx;
  st.writeIdx = (st.writeIdx + 1) % st.maxFrames;
  if (st.count < st.maxFrames) st.count++;
  st.lastTimeSec = timeSec;

  const safeBpm = Math.max(50, Math.min(240, opts.bpm || 140));
  const secPerBeat = 60 / safeBpm;
  const barDur = secPerBeat * 4;
  const relTime = timeSec - (opts.downbeatSec ?? 0);
  const beats = relTime / secPerBeat;
  const barFrac = ((beats % 4) + 4) % 4; // 0..4 dentro del compás
  const beatIdx = Math.floor(barFrac); // 0..3
  const beatFrac = barFrac - beatIdx; // 0..1

  // 1. Slot de TIEMPO (con Time Mix 0..100%)
  const timeMix = Math.max(0, Math.min(1, (opts.timeMix ?? 100) / 100));
  if (opts.timeSlot !== "off" && timeMix > 0.01 && st.count >= 2) {
    let delaySec = 0;
    switch (opts.timeSlot) {
      case "halftime":
        delaySec = barFrac * 0.5 * secPerBeat;
        break;
      case "stutter":
        delaySec = (beatFrac % 0.5) * secPerBeat;
        break;
      case "beat1x4":
        // Repite el Beat 1 cuatro veces a lo largo del compás
        delaySec = beatIdx * secPerBeat;
        break;
      case "tapestop": {
        const u = barFrac / 4;
        delaySec = u * u * barDur * 0.78;
        break;
      }
      case "tapestart": {
        const u = barFrac / 4;
        delaySec = Math.max(0, (1 - Math.pow(u, 0.55)) * barDur * 0.55);
        break;
      }
      case "freeze4":
        if (beatIdx === 3) delaySec = beatFrac * secPerBeat;
        break;
      case "freezedown":
        if (beatIdx === 0) delaySec = beatFrac * secPerBeat;
        break;
      case "shuffle": {
        const eighthIdx = Math.floor(barFrac * 2) % 8;
        const mappedEighth = SHUFFLE_8_MAP[eighthIdx] ?? eighthIdx;
        delaySec = Math.max(0, (eighthIdx - mappedEighth) * 0.5 * secPerBeat);
        break;
      }
      case "scratch":
        if (beatIdx === 3) {
          // Vaivén rápido en el 4º tiempo
          const wave = Math.sin(beatFrac * Math.PI * 3) * 0.5 + 0.5;
          delaySec = wave * secPerBeat * 0.85;
        }
        break;
    }

    if (delaySec > 0.008) {
      const targetFrame = findFrameClosestToTime(st, newestIdx, timeSec - delaySec);
      if (targetFrame) {
        ctx.save();
        ctx.globalAlpha = timeMix;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(targetFrame, 0, 0, st.w, st.h);
        ctx.restore();
      }
    }
  }

  // 2. Slot de GATE (combinable independientemente con el slot de Tiempo)
  const gateDepth = Math.max(0, Math.min(1, (opts.gateDepth ?? 100) / 100));
  if (opts.gateSlot !== "off" && gateDepth > 0.01) {
    const step8 = Math.floor(barFrac * 2) % 8; // 0..7
    const step16 = Math.floor(barFrac * 4) % 16; // 0..15
    let closed = false;
    switch (opts.gateSlot) {
      case "eighth":
        closed = step8 % 2 === 1;
        break;
      case "sixteenth":
        closed = step16 % 2 === 1;
        break;
      case "offbeat":
        closed = step8 % 2 === 0;
        break;
      case "beats13":
        closed = beatIdx === 1 || beatIdx === 3;
        break;
      case "tranceA":
        closed = TRANCE_A_16[step16] === 0;
        break;
      case "black4":
        closed = beatIdx === 3;
        break;
    }
    if (closed) {
      ctx.save();
      ctx.fillStyle = `rgba(0,0,0,${gateDepth.toFixed(3)})`;
      ctx.fillRect(0, 0, st.w, st.h);
      ctx.restore();
    }
  }
}

// ---------------------------------------------------------------------------
// 5. MÁSCARA PERSONA (reemplazar persona o fondo por textura, foto, vídeo o GIF)
// ---------------------------------------------------------------------------

export interface DecodedGifStrip {
  frames: HTMLCanvasElement[];
  delaysSec: number[];
  totalDurationSec: number;
}

/**
 * Decodifica un GIF animado a frames de canvas usando ImageDecoder (Chromium/WebView2)
 * para que se anime tanto en la vista previa como en la exportación MP4 fotograma a fotograma.
 */
export async function decodeAnimatedGifStrip(blob: Blob): Promise<DecodedGifStrip | null> {
  if (!blob.type.includes("gif")) return null;
  const w = window as unknown as {
    ImageDecoder?: new (init: { data: BufferSource; type: string }) => {
      tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
      decode: (opts: { frameIndex: number }) => Promise<{
        image: VideoFrame & { duration?: number };
      }>;
      close: () => void;
    };
  };
  if (typeof w.ImageDecoder !== "function") return null;
  try {
    const buf = await blob.arrayBuffer();
    const decoder = new w.ImageDecoder({ data: buf, type: "image/gif" });
    await decoder.tracks.ready;
    const count = Math.min(120, decoder.tracks.selectedTrack?.frameCount ?? 0);
    if (count <= 1) {
      decoder.close();
      return null;
    }
    const frames: HTMLCanvasElement[] = [];
    const delaysSec: number[] = [];
    let totalDurationSec = 0;
    for (let i = 0; i < count; i++) {
      const res = await decoder.decode({ frameIndex: i });
      const vf = res.image;
      const rawW = vf.displayWidth || vf.codedWidth || 320;
      const rawH = vf.displayHeight || vf.codedHeight || 320;
      const scale = Math.min(1, 480 / Math.max(rawW, rawH, 1));
      const c = document.createElement("canvas");
      c.width = Math.max(16, Math.round(rawW * scale));
      c.height = Math.max(16, Math.round(rawH * scale));
      c.getContext("2d")!.drawImage(vf, 0, 0, c.width, c.height);
      const durSec = Math.max(0.03, (vf.duration ?? 80_000) / 1_000_000);
      vf.close();
      frames.push(c);
      delaysSec.push(durSec);
      totalDurationSec += durSec;
    }
    decoder.close();
    return { frames, delaysSec, totalDurationSec: Math.max(0.1, totalDurationSec) };
  } catch {
    return null;
  }
}

let pmLayerCanvas: HTMLCanvasElement | null = null;
let pmMaskCanvas: HTMLCanvasElement | null = null;
let procFillCanvas: HTMLCanvasElement | null = null;
let procFillImg: ImageData | null = null;

function getProcFillBuffer(sw: number, sh: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  img: ImageData;
} {
  if (!procFillCanvas) procFillCanvas = document.createElement("canvas");
  if (procFillCanvas.width !== sw || procFillCanvas.height !== sh) {
    procFillCanvas.width = sw;
    procFillCanvas.height = sh;
    procFillImg = null;
  }
  const cctx = procFillCanvas.getContext("2d")!;
  if (!procFillImg || procFillImg.width !== sw || procFillImg.height !== sh) {
    procFillImg = cctx.createImageData(sw, sh);
  }
  return { canvas: procFillCanvas, ctx: cctx, img: procFillImg };
}

function drawProceduralFill(
  fctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  fillKind: "tv-static" | "liquid-chrome" | "galaxy" | "matrix" | "plasma" | "grid-3d" | "solid",
  timeSec: number,
  color: string
): void {
  if (fillKind === "solid") {
    fctx.fillStyle = color || "#f5c518";
    fctx.fillRect(0, 0, w, h);
    return;
  }

  if (fillKind === "tv-static") {
    const sw = Math.min(240, w);
    const sh = Math.max(64, Math.round((h / Math.max(1, w)) * sw));
    const { canvas: c, ctx: cctx, img } = getProcFillBuffer(sw, sh);
    let seed = (Math.floor(timeSec * 30) * 1664525 + 1013904223) >>> 0;
    for (let i = 0; i < img.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const v = (seed >>> 24) & 0xff;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    cctx.putImageData(img, 0, 0);
    fctx.imageSmoothingEnabled = false;
    fctx.drawImage(c, 0, 0, w, h);
    // Líneas de escaneo CRT sutiles
    fctx.fillStyle = "rgba(0,0,0,0.22)";
    for (let y = 0; y < h; y += 4) fctx.fillRect(0, y, w, 1);
    return;
  }

  if (fillKind === "liquid-chrome" || fillKind === "plasma") {
    const sw = 120;
    const sh = Math.max(64, Math.round((h / Math.max(1, w)) * sw));
    const { canvas: c, ctx: cctx, img } = getProcFillBuffer(sw, sh);
    const t = timeSec * 1.9;
    for (let y = 0; y < sh; y++) {
      const ny = (y / sh) * 5.0;
      for (let x = 0; x < sw; x++) {
        const nx = (x / sw) * 5.0;
        const v1 = Math.sin(nx + t);
        const v2 = Math.sin(ny * 1.3 - t * 1.1);
        const v3 = Math.sin((nx + ny) * 0.9 + t * 0.8);
        const v4 = Math.sin(Math.hypot(nx - 2.5, ny - 2.5) * 2.1 - t * 1.4);
        const v = (v1 + v2 + v3 + v4) * 0.25; // -1..1
        const idx = (y * sw + x) * 4;
        if (fillKind === "liquid-chrome") {
          const spec = Math.pow(Math.abs(Math.sin(v * Math.PI * 1.7)), 1.6);
          const lum = Math.round(35 + spec * 220);
          img.data[idx] = Math.min(255, Math.round(lum * 0.95));
          img.data[idx + 1] = Math.min(255, Math.round(lum * 0.98));
          img.data[idx + 2] = Math.min(255, Math.round(lum * 1.06));
        } else {
          // Plasma / fuego térmico vibrante
          const u = v * 0.5 + 0.5;
          img.data[idx] = Math.round(Math.min(255, Math.max(0, Math.sin(u * Math.PI * 1.4) * 255 + 40)));
          img.data[idx + 1] = Math.round(Math.min(255, Math.max(0, Math.pow(u, 2.1) * 240)));
          img.data[idx + 2] = Math.round(Math.min(255, Math.max(0, Math.cos(u * Math.PI * 1.8) * 180 + 50)));
        }
        img.data[idx + 3] = 255;
      }
    }
    cctx.putImageData(img, 0, 0);
    fctx.imageSmoothingEnabled = true;
    fctx.drawImage(c, 0, 0, w, h);
    return;
  }

  if (fillKind === "galaxy") {
    const grad = fctx.createRadialGradient(
      w * (0.5 + Math.sin(timeSec * 0.4) * 0.14),
      h * (0.45 + Math.cos(timeSec * 0.35) * 0.12),
      10,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, "#6d28d9");
    grad.addColorStop(0.42, "#1e1b4b");
    grad.addColorStop(1, "#030712");
    fctx.fillStyle = grad;
    fctx.fillRect(0, 0, w, h);
    // Estrellas en movimiento lento
    for (let i = 0; i < 140; i++) {
      const sx = (((i * 97.3 + timeSec * (10 + (i % 5) * 8)) % w) + w) % w;
      const sy = (((i * 53.7 + Math.sin(timeSec + i) * 6) % h) + h) % h;
      const rad = 0.8 + (i % 3) * 0.85;
      const alpha = 0.4 + 0.6 * Math.abs(Math.sin(timeSec * 2 + i));
      fctx.fillStyle = i % 7 === 0 ? `rgba(245,197,24,${alpha.toFixed(2)})` : `rgba(255,255,255,${alpha.toFixed(2)})`;
      fctx.beginPath();
      fctx.arc(sx, sy, rad, 0, Math.PI * 2);
      fctx.fill();
    }
    return;
  }

  if (fillKind === "matrix") {
    fctx.fillStyle = "#031006";
    fctx.fillRect(0, 0, w, h);
    const cols = Math.max(18, Math.round(w / 16));
    const cellW = w / cols;
    const fontSize = Math.max(10, Math.round(cellW * 0.92));
    fctx.font = `bold ${fontSize}px "IBM Plex Mono", monospace`;
    const chars = "01アイウエオカキクケコ#@$%&";
    for (let c = 0; c < cols; c++) {
      const speed = 3.5 + ((c * 19) % 7);
      const head = ((timeSec * speed + c * 3.7) % 28);
      for (let r = 0; r < 28; r++) {
        const dist = (head - r + 28) % 28;
        if (dist > 11) continue;
        const alpha = Math.max(0, 1 - dist / 11);
        fctx.fillStyle = dist < 1.2 ? "#eaffea" : `rgba(34, 197, 94, ${(alpha * 0.92).toFixed(2)})`;
        const ch = chars[(c * 13 + r * 7 + Math.floor(timeSec * 8)) % chars.length];
        fctx.fillText(ch, c * cellW, (r / 28) * h + fontSize);
      }
    }
    return;
  }

  // grid-3d: rejilla perspectiva synth animada
  fctx.fillStyle = "#07070b";
  fctx.fillRect(0, 0, w, h);
  const horizonY = h * 0.42;
  fctx.strokeStyle = color || "#f5c518";
  fctx.lineWidth = Math.max(1, w / 420);
  for (let i = -10; i <= 10; i++) {
    fctx.beginPath();
    fctx.moveTo(w * 0.5 + i * w * 0.04, horizonY);
    fctx.lineTo(w * 0.5 + i * w * 0.24, h);
    fctx.stroke();
  }
  const scroll = (timeSec * 1.4) % 1;
  for (let r = 0; r < 14; r++) {
    const t = Math.pow((r + scroll) / 14, 1.85);
    const y = horizonY + t * (h - horizonY);
    fctx.globalAlpha = Math.min(1, 0.2 + t * 0.85);
    fctx.beginPath();
    fctx.moveTo(0, y);
    fctx.lineTo(w, y);
    fctx.stroke();
  }
  fctx.globalAlpha = 1;
}

export interface PersonMaskOverlayOptions {
  fillKind: "tv-static" | "liquid-chrome" | "galaxy" | "matrix" | "plasma" | "grid-3d" | "solid" | "media";
  color: string;
  tightness: number; // 0..100
  opacity: number; // 0..100
  invert: boolean;
  blendMode: "source-over" | "screen" | "overlay";
  mediaImage?: HTMLImageElement | null;
  mediaVideo?: HTMLVideoElement | null;
  mediaGif?: DecodedGifStrip | null;
}

/**
 * Reemplaza a la persona (o el fondo si `invert === true`) por una textura animada de ejemplo
 * o por cualquier foto, vídeo o GIF del usuario, usando la misma segmentación de Pixel persona.
 */
export function drawPersonMaskOverlay(
  ctx: CanvasRenderingContext2D,
  strip: PrecomputedMaskStrip,
  srcTimeSec: number,
  timelineSec: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  opts: PersonMaskOverlayOptions
): void {
  if (!strip.frames.length) return;
  const idx = Math.min(
    strip.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, strip.duration)) * (strip.frames.length - 1)))
  );
  const frame = strip.frames[idx];
  if (!frame) return;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  if (!pmLayerCanvas) pmLayerCanvas = document.createElement("canvas");
  if (!pmMaskCanvas) pmMaskCanvas = document.createElement("canvas");
  if (pmLayerCanvas.width !== w || pmLayerCanvas.height !== h) {
    pmLayerCanvas.width = w;
    pmLayerCanvas.height = h;
  }
  if (pmMaskCanvas.width !== frame.width || pmMaskCanvas.height !== frame.height) {
    pmMaskCanvas.width = frame.width;
    pmMaskCanvas.height = frame.height;
  }

  // 1. Construir máscara estricta tipo rotoscopia: umbral alto + erosión morfológica 3×3 para quitar halo exterior
  const tight = Math.max(0, Math.min(100, opts.tightness));
  const fw = frame.width;
  const fh = frame.height;
  const threshold = Math.round(118 + (tight / 100) * 118); // 118..236 (en 78 por defecto = 210 ≈ 82% confianza)

  let bin = new Uint8Array(fw * fh);
  for (let i = 0; i < bin.length; i++) {
    bin[i] = frame.data[i] >= threshold ? 1 : 0;
  }

  // Erosión 3×3 en cruz para recortar el halo exterior y dejar silueta pegada tipo rotoscopia
  const erodePasses = tight >= 82 ? 2 : tight >= 45 ? 1 : 0;
  for (let pass = 0; pass < erodePasses; pass++) {
    const next = new Uint8Array(fw * fh);
    for (let y = 1; y < fh - 1; y++) {
      const row = y * fw;
      for (let x = 1; x < fw - 1; x++) {
        const i = row + x;
        if (bin[i] && bin[i - 1] && bin[i + 1] && bin[i - fw] && bin[i + fw]) {
          next[i] = 1;
        }
      }
    }
    bin = next;
  }

  const mctx = pmMaskCanvas.getContext("2d")!;
  const mImg = mctx.createImageData(fw, fh);
  for (let i = 0; i < bin.length; i++) {
    // Rampa anti-aliasing muy estrecha sobre el borde erosionado para acabado limpio de rotoscopia
    let alpha = 0;
    if (bin[i]) {
      const over = frame.data[i] - threshold;
      alpha = Math.max(180, Math.min(255, 180 + over * 4));
    }
    const finalAlpha = opts.invert ? 255 - alpha : alpha;
    const j = i * 4;
    mImg.data[j] = 255;
    mImg.data[j + 1] = 255;
    mImg.data[j + 2] = 255;
    mImg.data[j + 3] = finalAlpha;
  }
  mctx.putImageData(mImg, 0, 0);

  // 2. Dibujar el relleno (textura de ejemplo, GIF animado, vídeo o foto del usuario)
  const lctx = pmLayerCanvas.getContext("2d")!;
  lctx.clearRect(0, 0, w, h);
  lctx.save();
  if (opts.fillKind === "media") {
    let drewMedia = false;
    if (opts.mediaGif && opts.mediaGif.frames.length > 0) {
      const modT = ((timelineSec % opts.mediaGif.totalDurationSec) + opts.mediaGif.totalDurationSec) % opts.mediaGif.totalDurationSec;
      let acc = 0;
      let chosen = opts.mediaGif.frames[0];
      for (let i = 0; i < opts.mediaGif.frames.length; i++) {
        acc += opts.mediaGif.delaysSec[i];
        if (modT <= acc) {
          chosen = opts.mediaGif.frames[i];
          break;
        }
      }
      const scale = Math.max(w / Math.max(1, chosen.width), h / Math.max(1, chosen.height));
      const dw = chosen.width * scale;
      const dh = chosen.height * scale;
      lctx.drawImage(chosen, (w - dw) / 2, (h - dh) / 2, dw, dh);
      drewMedia = true;
    } else if (opts.mediaVideo && opts.mediaVideo.readyState >= 2 && opts.mediaVideo.videoWidth > 0) {
      const vid = opts.mediaVideo;
      const dur = vid.duration || 4;
      const targetT = ((timelineSec % dur) + dur) % dur;
      if (Math.abs(vid.currentTime - targetT) > 0.08) {
        try {
          vid.currentTime = targetT;
        } catch {
          /* ignore seek error */
        }
      }
      const scale = Math.max(w / vid.videoWidth, h / vid.videoHeight);
      const dw = vid.videoWidth * scale;
      const dh = vid.videoHeight * scale;
      lctx.drawImage(vid, (w - dw) / 2, (h - dh) / 2, dw, dh);
      drewMedia = true;
    } else if (opts.mediaImage && opts.mediaImage.complete && opts.mediaImage.naturalWidth > 0) {
      const img = opts.mediaImage;
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      lctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      drewMedia = true;
    }
    if (!drewMedia) {
      drawProceduralFill(lctx, w, h, "tv-static", timelineSec, opts.color);
    }
  } else {
    drawProceduralFill(lctx, w, h, opts.fillKind, timelineSec, opts.color);
  }

  // 3. Recortar el relleno con la máscara de la persona
  lctx.globalCompositeOperation = "destination-in";
  lctx.imageSmoothingEnabled = true;
  lctx.drawImage(pmMaskCanvas, drawRect.dx, drawRect.dy, drawRect.dw, drawRect.dh);
  lctx.restore();

  // 4. Componer sobre el vídeo original
  ctx.save();
  ctx.globalAlpha = Math.max(0.05, Math.min(1, opts.opacity / 100));
  ctx.globalCompositeOperation = opts.blendMode;
  ctx.drawImage(pmLayerCanvas, 0, 0);
  ctx.restore();
}
