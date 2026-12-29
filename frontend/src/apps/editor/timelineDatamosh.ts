/**
 * Motor de flujo óptico suavizado + advección bilineal y Datamosh síncrono
 * para la línea de tiempo (`renderEditorFrame`), separado de `LiveDatamoshPipeline`
 * para que el editor no descargue el motor WebCodecs de cámara hasta que se abra.
 */

interface TimelineMoshState {
  w: number;
  h: number;
  workW: number;
  workH: number;
  sampleCanvas: HTMLCanvasElement;
  sampleCtx: CanvasRenderingContext2D;
  bufCanvas: HTMLCanvasElement;
  bufCtx: CanvasRenderingContext2D;
  prevLuma: Uint8Array | null;
  lastTimeSec: number;
  lastClipId: string;
  lastStyle: string;
  lastIntensity: number;
  hasBuffer: boolean;
  frameCount: number;
  cutBoostFrames: number;
  lastVectors: Int8Array | null;
}

const timelineMoshMap = new WeakMap<HTMLCanvasElement, TimelineMoshState>();

function getOrCreateTimelineState(canvas: HTMLCanvasElement): TimelineMoshState {
  const existing = timelineMoshMap.get(canvas);
  if (existing && existing.w === canvas.width && existing.h === canvas.height) {
    return existing;
  }
  const w = Math.max(64, canvas.width);
  const h = Math.max(64, canvas.height);
  const workW = Math.min(224, w);
  const workH = Math.max(64, Math.round((h / Math.max(1, w)) * workW));

  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = workW;
  sampleCanvas.height = workH;
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true })!;

  const bufCanvas = document.createElement("canvas");
  bufCanvas.width = w;
  bufCanvas.height = h;
  const bufCtx = bufCanvas.getContext("2d")!;

  const state: TimelineMoshState = {
    w,
    h,
    workW,
    workH,
    sampleCanvas,
    sampleCtx,
    bufCanvas,
    bufCtx,
    prevLuma: null,
    lastTimeSec: -999,
    lastClipId: "",
    lastStyle: "",
    lastIntensity: -1,
    hasBuffer: false,
    frameCount: 0,
    cutBoostFrames: 0,
    lastVectors: null,
  };
  timelineMoshMap.set(canvas, state);
  return state;
}

/**
 * Guarda el último fotograma renderizado de un clip normal para que, si el
 * siguiente clip tiene transición `datamosh`, el mosh arranque desde esta imagen.
 */
export function captureTimelineReferenceFrame(
  ctx: CanvasRenderingContext2D,
  clipId: string,
  timeSec: number
): void {
  const st = getOrCreateTimelineState(ctx.canvas);
  st.bufCtx.clearRect(0, 0, st.w, st.h);
  st.bufCtx.drawImage(ctx.canvas, 0, 0);
  st.sampleCtx.drawImage(ctx.canvas, 0, 0, st.workW, st.workH);
  st.prevLuma = extractLuma(
    st.sampleCtx.getImageData(0, 0, st.workW, st.workH).data,
    st.workW,
    st.workH
  );
  st.hasBuffer = true;
  st.lastClipId = clipId;
  st.lastTimeSec = timeSec;
}

export interface TimelineDatamoshCutOptions {
  cutMode?: "off" | "everyN" | "auto" | "manual";
  cutEveryN?: number;
  manualCuts?: number[];
}

/**
 * Aplica Datamosh continuo por flujo óptico suavizado y advección bilineal
 * sobre el frame recién dibujado en `ctx`.
 * Soporta Estirar, Deslizar, Congelar y Derretir (`melt`), más cortes de escena
 * (Cada N / Auto / Manual) donde el mosh cruza el corte arrastrando el buffer previo.
 */
export function applyTimelineDatamosh(
  ctx: CanvasRenderingContext2D,
  clipId: string,
  timeSec: number,
  mode: "effect" | "transition",
  progress = 0.5,
  moshStyle: "stretch" | "glide" | "break" | "melt" = "stretch",
  intensity = 65,
  cutOpts?: TimelineDatamoshCutOptions
): void {
  const st = getOrCreateTimelineState(ctx.canvas);
  st.sampleCtx.drawImage(ctx.canvas, 0, 0, st.workW, st.workH);
  const curLuma = extractLuma(
    st.sampleCtx.getImageData(0, 0, st.workW, st.workH).data,
    st.workW,
    st.workH
  );

  const dt = timeSec - st.lastTimeSec;
  const jumped = dt < -0.05 || dt > 0.6;
  const styleChanged = st.lastStyle !== "" && st.lastStyle !== moshStyle;
  const intensityChanged = st.lastIntensity >= 0 && Math.abs(st.lastIntensity - intensity) >= 1;
  const freshClip = !st.hasBuffer || jumped || st.lastClipId !== clipId;
  const pausedSameTime = Math.abs(dt) < 0.0005 && !styleChanged && !intensityChanged;

  if (styleChanged) {
    st.lastVectors = null;
  }
  st.lastStyle = moshStyle;
  st.lastIntensity = intensity;

  const block = 8;
  const scaleX = st.w / st.workW;
  const scaleY = st.h / st.workH;
  const normInt = Math.max(0.3, Math.min(2.5, intensity / 45));

  if (freshClip && mode === "effect") {
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.frameCount = 0;
    st.cutBoostFrames = 0;
    st.lastVectors = null;
    st.prevLuma = curLuma;
    st.hasBuffer = true;
    st.lastClipId = clipId;
    st.lastTimeSec = timeSec;
    return;
  }

  // Si el vídeo está pausado en el mismo instante sin cambios de parámetros, mostrar el último buffer moshed
  if (pausedSameTime && st.hasBuffer && mode === "effect") {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.drawImage(st.bufCanvas, 0, 0);
    ctx.restore();
    return;
  }

  if (!st.hasBuffer) {
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.prevLuma = curLuma;
    st.hasBuffer = true;
    st.lastClipId = clipId;
    st.lastTimeSec = timeSec;
    return;
  }

  // Medir diferencia real de fotograma (en reproducción a 60fps un vídeo 30fps repite 1 de cada 2 frames)
  let diffSum = 0;
  let samples = 0;
  if (st.prevLuma) {
    for (let i = 0; i < curLuma.length; i += 4) {
      diffSum += Math.abs(curLuma[i] - st.prevLuma[i]);
      samples++;
    }
  }
  const frameMad = diffSum / Math.max(1, samples);

  // Si el elemento <video> aún no avanzó de fotograma en este tick rAF, NO machacar prevLuma
  if (frameMad < 0.6 && moshStyle !== "melt" && !(moshStyle === "glide" && st.lastVectors)) {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.drawImage(st.bufCanvas, 0, 0);
    ctx.restore();
    st.lastTimeSec = timeSec;
    return;
  }

  st.frameCount++;

  // Detectar o disparar corte de escena (el mosh cruza el corte manteniendo bufCanvas)
  const cutMode = cutOpts?.cutMode ?? "off";
  let triggeredCut = false;
  if (mode === "effect" && cutMode !== "off") {
    if (cutMode === "everyN") {
      const interval = Math.max(4, Math.round(cutOpts?.cutEveryN ?? 24));
      if (st.frameCount % interval === 0) triggeredCut = true;
    } else if (cutMode === "auto" && frameMad > 28) {
      triggeredCut = true;
    } else if (cutMode === "manual" && cutOpts?.manualCuts?.length) {
      for (const ct of cutOpts.manualCuts) {
        if (ct > st.lastTimeSec && ct <= timeSec + 0.02) {
          triggeredCut = true;
          break;
        }
      }
    }
  }
  if (triggeredCut) {
    st.cutBoostFrames = 16;
  } else if (st.cutBoostFrames > 0) {
    st.cutBoostFrames--;
  }

  let vectors: Int8Array;
  if (mode === "effect" && moshStyle === "glide" && st.lastVectors) {
    // En Deslizar (glide), reutilizar el campo de vectores bloqueado para un arrastre continuo
    vectors = st.lastVectors;
  } else {
    vectors = st.prevLuma
      ? computeMotionVectors(st.prevLuma, curLuma, st.workW, st.workH, block, 8, false)
      : new Int8Array(Math.ceil(st.workW / block) * Math.ceil(st.workH / block) * 2);

    let nonZero = 0;
    for (let i = 0; i < vectors.length; i += 2) {
      if (vectors[i] !== 0 || vectors[i + 1] !== 0) nonZero++;
    }
    if (nonZero >= 3) {
      st.lastVectors = vectors;
    }
  }

  // Modo Derretir (melt): añade flujo líquido gravitatorio suave y continuo (sin cortes cuadrados)
  if (mode === "effect" && moshStyle === "melt") {
    const meltVec = new Int8Array(vectors.length);
    const cols = Math.ceil(st.workW / block);
    const rows = Math.ceil(st.workH / block);
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const idx = (by * cols + bx) * 2;
        const px = Math.min(st.workW - 1, bx * block + 4);
        const py = Math.min(st.workH - 1, by * block + 4);
        const luma = curLuma[py * st.workW + px] / 255;
        const gravity = Math.round((1.5 + luma * 4.5) * normInt);
        const wave = Math.round(Math.sin(bx * 0.35 + timeSec * 2.4 + by * 0.12) * 2.0 * normInt);
        meltVec[idx] = Math.max(-12, Math.min(12, vectors[idx] + wave));
        meltVec[idx + 1] = Math.max(-12, Math.min(12, vectors[idx + 1] + gravity));
      }
    }
    vectors = meltVec;
  }

  const cutBoost = st.cutBoostFrames > 0 ? 1.6 : 1.0;

  if (mode === "effect" && moshStyle === "break") {
    // Congelar: mantiene bufCanvas sin refrescar (0% blend) y lo arrastra con el movimiento real
    applyMotionVectorsToCanvas(
      st.bufCanvas,
      st.bufCtx,
      vectors,
      st.workW,
      st.workH,
      block,
      scaleX,
      scaleY,
      2.1 * normInt * cutBoost
    );
  } else if (mode === "effect" && (moshStyle === "glide" || moshStyle === "melt")) {
    for (let rep = 0; rep < 2; rep++) {
      applyMotionVectorsToCanvas(
        st.bufCanvas,
        st.bufCtx,
        vectors,
        st.workW,
        st.workH,
        block,
        scaleX,
        scaleY,
        (moshStyle === "melt" ? 1.55 : 1.9) * normInt * cutBoost
      );
    }
    st.bufCtx.save();
    st.bufCtx.globalAlpha = st.cutBoostFrames > 0 ? 0.008 : moshStyle === "melt" ? 0.028 : 0.015;
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.bufCtx.restore();
  } else {
    const strength =
      mode === "transition" ? 2.2 * (1 - progress * 0.45) : 2.3 * normInt * cutBoost;
    applyMotionVectorsToCanvas(
      st.bufCanvas,
      st.bufCtx,
      vectors,
      st.workW,
      st.workH,
      block,
      scaleX,
      scaleY,
      strength
    );

    const blendAlpha =
      mode === "transition"
        ? Math.max(0.025, Math.pow(progress, 2.4) * 0.6)
        : st.cutBoostFrames > 0
          ? 0.008
          : Math.max(0.012, 0.05 - normInt * 0.015);

    st.bufCtx.save();
    st.bufCtx.globalAlpha = blendAlpha;
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.bufCtx.restore();
  }

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.drawImage(st.bufCanvas, 0, 0);
  ctx.restore();

  st.prevLuma = curLuma;
  st.lastClipId = clipId;
  st.lastTimeSec = timeSec;
}

// ---------------------------------------------------------------------------
// Flujo óptico suavizado con umbral de quietud + advección bilineal continua
// ---------------------------------------------------------------------------

export function extractLuma(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return out;
}

/** Filtro 3×3 ligero en cruz que elimina grano ISO y parpadeo de exposición en cámaras de móvil */
export function blurLuma3x3(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      out[i] = (src[i] * 4 + src[i - 1] + src[i + 1] + src[i - w] + src[i + w]) >> 3;
    }
  }
  return out;
}

export function computeMotionVectors(
  prev: Uint8Array,
  curr: Uint8Array,
  w: number,
  h: number,
  block: number,
  radius: number,
  mobileCamera = false
): Int8Array {
  const cols = Math.ceil(w / block);
  const rows = Math.ceil(h / block);
  const raw = new Float32Array(cols * rows * 2);
  const step = 2;
  // Para bloques 8×8 con muestreo cada 2px hay 16 píxeles: 42 ≈ 2.6 niveles/px de ruido real
  const staticZeroThresh = mobileCamera ? 110 : 42;
  const improveRatio = mobileCamera ? 0.72 : 0.86;
  const improveMargin = mobileCamera ? 24 : 8;

  for (let by = 0; by < rows; by++) {
    const y0 = by * block;
    if (y0 + block > h) continue;
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * block;
      if (x0 + block > w) continue;

      // 1. Medir primero SAD en (0,0): si la zona está quieta, vector = (0,0) siempre
      let zeroSad = 0;
      for (let py = 0; py < block; py += 2) {
        const row = (y0 + py) * w + x0;
        for (let px = 0; px < block; px += 2) {
          zeroSad += Math.abs(curr[row + px] - prev[row + px]);
        }
      }
      if (zeroSad < staticZeroThresh) continue;

      let bestDx = 0;
      let bestDy = 0;
      let bestSad = zeroSad;

      for (let dy = -radius; dy <= radius; dy += step) {
        const sy = y0 + dy;
        if (sy < 0 || sy + block > h) continue;
        for (let dx = -radius; dx <= radius; dx += step) {
          if (dx === 0 && dy === 0) continue;
          const sx = x0 + dx;
          if (sx < 0 || sx + block > w) continue;
          let sad = 0;
          for (let py = 0; py < block; py += 2) {
            const rowC = (y0 + py) * w + x0;
            const rowP = (sy + py) * w + sx;
            for (let px = 0; px < block; px += 2) {
              sad += Math.abs(curr[rowC + px] - prev[rowP + px]);
            }
          }
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // Solo aceptar movimiento real si mejora claramente respecto a estar quieto
      if (bestSad < zeroSad * improveRatio - improveMargin) {
        const idx = (by * cols + bx) * 2;
        raw[idx] = bestDx;
        raw[idx + 1] = bestDy;
      }
    }
  }

  // 2. Suavizado espacial 3×3 del campo de vectores (movimiento orgánico y coherente, sin saltos de bloques)
  const out = new Int8Array(cols * rows * 2);
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let sx = 0;
      let sy = 0;
      let wsum = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const ny = by + oy;
        if (ny < 0 || ny >= rows) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = bx + ox;
          if (nx < 0 || nx >= cols) continue;
          const wt = ox === 0 && oy === 0 ? 4 : ox === 0 || oy === 0 ? 2 : 1;
          const ni = (ny * cols + nx) * 2;
          sx += raw[ni] * wt;
          sy += raw[ni + 1] * wt;
          wsum += wt;
        }
      }
      const idx = (by * cols + bx) * 2;
      const vx = sx / Math.max(1, wsum);
      const vy = sy / Math.max(1, wsum);
      out[idx] = Math.abs(vx) < 0.45 ? 0 : Math.max(-12, Math.min(12, Math.round(vx)));
      out[idx + 1] = Math.abs(vy) < 0.45 ? 0 : Math.max(-12, Math.min(12, Math.round(vy)));
    }
  }
  return out;
}

let advectSrcCanvas: HTMLCanvasElement | null = null;
let advectDstCanvas: HTMLCanvasElement | null = null;
let advectDstImg: ImageData | null = null;

/** Libera canvases scratch de advección al desmontar el editor. */
export function clearTimelineDatamoshCaches(): void {
  for (const c of [advectSrcCanvas, advectDstCanvas]) {
    if (c) {
      c.width = 1;
      c.height = 1;
    }
  }
  advectDstImg = null;
}

/**
 * Advección continua píxel a píxel con interpolación bilineal del campo de vectores.
 * Elimina por completo los cuadros desconectados y los bordes negros.
 */
export function applyMotionVectorsToCanvas(
  bufCanvas: HTMLCanvasElement,
  bufCtx: CanvasRenderingContext2D,
  vectors: Int8Array,
  workW: number,
  workH: number,
  block: number,
  _scaleX: number,
  _scaleY: number,
  strength: number
): void {
  const fullW = bufCanvas.width;
  const fullH = bufCanvas.height;
  // Trabajar a resolución de flujo fluida (máx. 480px) y reescalar suave al canvas
  const aw = Math.min(480, fullW);
  const ah = Math.max(64, Math.round((fullH / Math.max(1, fullW)) * aw));

  if (!advectSrcCanvas) advectSrcCanvas = document.createElement("canvas");
  if (!advectDstCanvas) advectDstCanvas = document.createElement("canvas");
  if (advectSrcCanvas.width !== aw || advectSrcCanvas.height !== ah) {
    advectSrcCanvas.width = aw;
    advectSrcCanvas.height = ah;
    advectDstCanvas.width = aw;
    advectDstCanvas.height = ah;
    advectDstImg = null;
  }

  const sctx = advectSrcCanvas.getContext("2d", { willReadFrequently: true });
  const dctx = advectDstCanvas.getContext("2d");
  if (!sctx || !dctx) return;

  sctx.drawImage(bufCanvas, 0, 0, aw, ah);
  const srcImg = sctx.getImageData(0, 0, aw, ah);
  const src = srcImg.data;
  if (!advectDstImg || advectDstImg.width !== aw || advectDstImg.height !== ah) {
    advectDstImg = dctx.createImageData(aw, ah);
  }
  const dstImg = advectDstImg;
  const dst = dstImg.data;

  const cols = Math.ceil(workW / block);
  const rows = Math.ceil(workH / block);
  const vecScaleX = (aw / Math.max(1, workW)) * strength;
  const vecScaleY = (ah / Math.max(1, workH)) * strength;
  const gxStep = (cols - 1) / Math.max(1, aw - 1);
  const gyStep = (rows - 1) / Math.max(1, ah - 1);

  let anyMoved = false;

  for (let y = 0; y < ah; y++) {
    const gy = y * gyStep;
    const by0 = Math.floor(gy);
    const by1 = Math.min(rows - 1, by0 + 1);
    const fy = gy - by0;
    const rowOff = y * aw;

    for (let x = 0; x < aw; x++) {
      const gx = x * gxStep;
      const bx0 = Math.floor(gx);
      const bx1 = Math.min(cols - 1, bx0 + 1);
      const fx = gx - bx0;

      // Interpolación bilineal del campo de vectores (0 costuras de bloque)
      const i00 = (by0 * cols + bx0) * 2;
      const i10 = (by0 * cols + bx1) * 2;
      const i01 = (by1 * cols + bx0) * 2;
      const i11 = (by1 * cols + bx1) * 2;

      const vx0 = vectors[i00] + (vectors[i10] - vectors[i00]) * fx;
      const vx1 = vectors[i01] + (vectors[i11] - vectors[i01]) * fx;
      const vx = (vx0 + (vx1 - vx0) * fy) * vecScaleX;

      const vy0 = vectors[i00 + 1] + (vectors[i10 + 1] - vectors[i00 + 1]) * fx;
      const vy1 = vectors[i01 + 1] + (vectors[i11 + 1] - vectors[i01 + 1]) * fx;
      const vy = (vy0 + (vy1 - vy0) * fy) * vecScaleY;

      const di = (rowOff + x) * 4;
      if (Math.abs(vx) < 0.2 && Math.abs(vy) < 0.2) {
        // Dejar transparente para NO tocar ni emborronar las zonas quietas del lienzo original
        dst[di + 3] = 0;
        continue;
      }

      anyMoved = true;
      // Muestreo bilineal en el origen con clamp (cero bordes negros)
      const sx = Math.max(0, Math.min(aw - 1.001, x - vx));
      const sy = Math.max(0, Math.min(ah - 1.001, y - vy));
      const x0 = sx | 0;
      const y0 = sy | 0;
      const tx = sx - x0;
      const ty = sy - y0;
      const x1 = x0 + 1;
      const y1 = y0 + 1;

      const p00 = (y0 * aw + x0) * 4;
      const p10 = (y0 * aw + x1) * 4;
      const p01 = (y1 * aw + x0) * 4;
      const p11 = (y1 * aw + x1) * 4;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      dst[di] = (src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11) | 0;
      dst[di + 1] = (src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11) | 0;
      dst[di + 2] = (src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11) | 0;
      dst[di + 3] = 255;
    }
  }

  if (!anyMoved) return;
  dctx.putImageData(dstImg, 0, 0);
  bufCtx.save();
  bufCtx.imageSmoothingEnabled = true;
  bufCtx.imageSmoothingQuality = "high";
  bufCtx.drawImage(advectDstCanvas, 0, 0, fullW, fullH);
  bufCtx.restore();
}
