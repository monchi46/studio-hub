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
  frames: Array<{ data: Float32Array; width: number; height: number }>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedDepthPipe: any = null;
let cachedDepthModelName = "";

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
  // Opción B: en Monchi Editor de escritorio (Windows) ejecutar Depth Anything V2 nativo en Rust con GPU DirectML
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
      const native = await computeDepthNativeDesktop(blob, kind, 10);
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
      const frames: Array<{ data: Float32Array; width: number; height: number }> = [];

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
  }
  const octx = depthOffCanvas.getContext("2d")!;
  const img = octx.createImageData(f.width, f.height);

  // Corte de fondo (black floor) y techo blanco según sliders
  const blackFloor = 0.02 + (Math.max(0, Math.min(100, opts.nearBoost)) / 100) * 0.42;
  const contrastPow = 1.6 - (Math.max(0, Math.min(100, opts.contrast)) / 100) * 0.95; // 1.6..0.65

  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < f.data.length; i += 4) {
    const v = f.data[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = Math.max(1e-6, hi - lo);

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
  const bufW = Math.min(540, w);
  const bufH = Math.max(64, Math.round((h / Math.max(1, w)) * bufW));
  const state: GrossClipState = {
    w,
    h,
    bufW,
    bufH,
    frames: [],
    maxFrames: 96,
    writeIdx: 0,
    count: 0,
    lastTimeSec: -999,
  };
  grossClipMap.set(canvas, state);
  return state;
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
// 5. FLORA (ramificaciones orgánicas y esporas luminosas reactivas al BPM)
// ---------------------------------------------------------------------------

export function applyFloraEffect(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  bpm: number,
  intensity = 65,
  scaleParam = 50,
  color = "#b8ff7a"
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const safeBpm = Math.max(50, Math.min(240, bpm || 140));
  const beatPhase = (timeSec * safeBpm) / 60;
  const pulse = 0.78 + 0.22 * Math.pow(Math.max(0, Math.sin(beatPhase * Math.PI)), 2);

  const count = Math.max(4, Math.round(4 + (intensity / 100) * 14));
  const reach = (0.14 + (scaleParam / 100) * 0.28) * Math.min(w, h) * pulse;

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  for (let i = 0; i < count; i++) {
    const seed = i * 1.6180339;
    const side = i % 4; // 0=bottom, 1=left, 2=right, 3=top
    const frac = (i + 0.5) / count;
    let x0 = 0;
    let y0 = 0;
    let baseAngle = -Math.PI / 2;

    if (side === 0) {
      x0 = frac * w;
      y0 = h + 4;
      baseAngle = -Math.PI / 2 + Math.sin(timeSec * 0.9 + seed * 3) * 0.28;
    } else if (side === 1) {
      x0 = -4;
      y0 = frac * h;
      baseAngle = Math.sin(timeSec * 0.8 + seed * 4) * 0.3;
    } else if (side === 2) {
      x0 = w + 4;
      y0 = frac * h;
      baseAngle = Math.PI + Math.sin(timeSec * 0.8 + seed * 5) * 0.3;
    } else {
      x0 = frac * w;
      y0 = -4;
      baseAngle = Math.PI / 2 + Math.sin(timeSec * 0.9 + seed * 2) * 0.28;
    }

    // Tallo orgánico curvo
    const len = reach * (0.65 + ((i * 37) % 100) / 160);
    const sway = Math.sin(timeSec * 1.4 + seed * 5) * len * 0.22;
    const cx = x0 + Math.cos(baseAngle) * len * 0.52 - Math.sin(baseAngle) * sway;
    const cy = y0 + Math.sin(baseAngle) * len * 0.52 + Math.cos(baseAngle) * sway;
    const x1 = x0 + Math.cos(baseAngle) * len;
    const y1 = y0 + Math.sin(baseAngle) * len;

    ctx.globalAlpha = 0.42 + (intensity / 100) * 0.35;
    ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.0032);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();

    // Pétalos / floración en la punta + esporas flotantes
    const petals = 5;
    const petalR = Math.max(4, len * 0.16);
    ctx.globalAlpha = 0.35 + (intensity / 100) * 0.45;
    for (let p = 0; p < petals; p++) {
      const a = (p / petals) * Math.PI * 2 + timeSec * 0.5 + seed;
      const px = x1 + Math.cos(a) * petalR * 0.65;
      const py = y1 + Math.sin(a) * petalR * 0.65;
      ctx.beginPath();
      ctx.ellipse(px, py, petalR * 0.65, petalR * 0.32, a, 0, Math.PI * 2);
      ctx.fill();
    }

    // Núcleo luminoso de la flor
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(x1, y1, Math.max(2, petalR * 0.28), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
