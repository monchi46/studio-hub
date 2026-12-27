/**
 * Motor de Datamoshing real en el navegador para el Editor de MonchiHub.
 *
 * 1) LiveDatamoshPipeline:
 *    Usa WebCodecs (VideoEncoder -> VideoDecoder en H.264 Constrained Baseline
 *    `avc1.42E01F`, la misma técnica de Supermosh) para manipular I-frames y
 *    P-frames reales en directo:
 *      - Cortar (breaking): descarta chunks entrantes reteniendo el buffer anterior
 *      - Estirar (stretching): decodifica cada P-frame 4× para derretir el movimiento
 *      - Deslizar (gliding): repite el último P-frame indefinidamente
 *      - Limpiar (forceKeyframe): inyecta un I-frame nuevo para restaurar la imagen
 *    Si el navegador no soporta VideoEncoder, cae automáticamente a un motor
 *    Canvas de bloques 16×16 con vectores de movimiento.
 *
 * 2) applyTimelineDatamosh:
 *    Motor síncrono de bloques 16×16 (block-matching motion vectors) pensado
 *    para `renderEditorFrame`, de modo que la transición y el efecto `datamosh`
 *    funcionen igual en vista previa, scrubbing y exportación MP4 fotograma a fotograma.
 */

export interface LiveDatamoshControls {
  breaking: boolean;
  stretching: boolean;
  gliding: boolean;
  stretchFactor: number;
}

export class LiveDatamoshPipeline {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width: number;
  private height: number;
  private encoder: VideoEncoder | null = null;
  private decoder: VideoDecoder | null = null;
  private decoderConfigured = false;
  private needsKeyFrame = true;
  private forceNextKeyFrame = true;
  private allowKeyFrame = true;
  private hasMoshed = false;
  private lastDeltaChunk: EncodedVideoChunk | null = null;
  private frameCounter = 0;
  private destroyed = false;
  private usingFallback = false;
  private fallback: FallbackBlockMosher | null = null;
  private mirrorX = false;
  private mirrorCanvas: HTMLCanvasElement | null = null;
  private mirrorCtx: CanvasRenderingContext2D | null = null;

  public mode: "webcodecs" | "fallback" = "webcodecs";
  public controls: LiveDatamoshControls = {
    breaking: false,
    stretching: false,
    gliding: false,
    stretchFactor: 4,
  };

  constructor(canvas: HTMLCanvasElement, width: number, height: number, mirrorX = false) {
    this.canvas = canvas;
    // Sin willReadFrequently para mantener el canvas acelerado por GPU (evita lag/delay en cámara)
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("No se pudo inicializar el canvas de datamosh");
    this.ctx = ctx;
    // H.264 exige dimensiones pares
    this.width = Math.max(64, width - (width % 2));
    this.height = Math.max(64, height - (height % 2));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.mirrorX = mirrorX;
  }

  async init(): Promise<"webcodecs" | "fallback"> {
    if (
      typeof VideoEncoder === "undefined" ||
      typeof VideoDecoder === "undefined" ||
      typeof VideoFrame === "undefined"
    ) {
      this.enableFallback();
      return this.mode;
    }

    const pixels = this.width * this.height;
    // Bitrate bajo tipo Supermosh Live: menos datos = encoder/decoder sin cola.
    // A 1080p y 6-8 Mbps el pipeline acumulaba frames y se notaba el delay.
    const targetBitrate =
      pixels >= 1280 * 720 ? 3_000_000 : pixels >= 854 * 480 ? 2_000_000 : 1_200_000;

    // Elegir nivel H.264 Constrained Baseline acorde a la resolución real (4K -> 5.1, 1080p -> 4.0/4.2, 720p -> 3.1)
    const candidates =
      pixels > 1920 * 1080
        ? ["avc1.42E033", "avc1.420033", "avc1.42E02A", "avc1.42E028", "avc1.42E01F"]
        : pixels > 1280 * 720
          ? ["avc1.42E028", "avc1.420028", "avc1.42E02A", "avc1.42E01F", "avc1.42001F"]
          : ["avc1.42E01F", "avc1.42001F", "avc1.42E028"];

    let chosenCodec: string | null = null;
    for (const codec of candidates) {
      try {
        const sup = await VideoEncoder.isConfigSupported({
          codec,
          width: this.width,
          height: this.height,
          bitrate: targetBitrate,
          framerate: 30,
          latencyMode: "realtime",
        });
        if (sup.supported) {
          chosenCodec = codec;
          break;
        }
      } catch {
        // probar siguiente perfil
      }
    }

    if (!chosenCodec) {
      this.enableFallback();
      return this.mode;
    }

    try {
      this.decoder = new VideoDecoder({
        output: (frame) => {
          if (!this.destroyed) {
            this.ctx.drawImage(frame, 0, 0, this.width, this.height);
          }
          frame.close();
        },
        error: () => {
          // Si un bitstream corrupto desestabiliza el decodificador, recuperamos con keyframe
          this.needsKeyFrame = true;
          this.allowKeyFrame = true;
          this.forceNextKeyFrame = true;
        },
      });

      this.encoder = new VideoEncoder({
        output: (chunk, metadata) => {
          if (this.destroyed || !this.decoder) return;
          try {
            if (metadata?.decoderConfig && !this.decoderConfigured) {
              this.decoder.configure(metadata.decoderConfig);
              this.decoderConfigured = true;
              this.needsKeyFrame = true;
              this.allowKeyFrame = true;
            }
            if (!this.decoderConfigured) return;
            if (this.needsKeyFrame && chunk.type !== "key") return;

            const anyControlActive =
              this.controls.breaking || this.controls.stretching || this.controls.gliding;
            if (anyControlActive) {
              this.hasMoshed = true;
            }

            if (chunk.type === "key") {
              if (this.needsKeyFrame || this.allowKeyFrame) {
                this.needsKeyFrame = false;
                this.allowKeyFrame = false;
                if (this.decoder.decodeQueueSize < 2) {
                  this.decoder.decode(chunk);
                }
                return;
              }
              // Descartar I-frames automáticos del codificador mientras haya efecto activo
              // o datamosh acumulado para que la imagen nunca se limpie sola.
              if (anyControlActive || this.hasMoshed) {
                return;
              }
            }

            // 1. Cortar (drop I/P frames para congelar el buffer y arrastrar píxeles al soltar)
            if (this.controls.breaking) {
              return;
            }

            // 2. Deslizar (repetir el último P-frame en bucle)
            if (this.controls.gliding && this.lastDeltaChunk) {
              if (this.decoder.decodeQueueSize < 2) {
                this.decoder.decode(this.lastDeltaChunk);
              }
              return;
            }

            if (chunk.type === "delta") {
              this.lastDeltaChunk = chunk;
            }

            // 3. Estirar (aplicar el mismo P-frame N veces seguidas)
            if (this.controls.stretching && chunk.type === "delta") {
              const reps = Math.max(2, Math.min(6, this.controls.stretchFactor));
              for (let i = 0; i < reps; i++) {
                if (this.decoder.decodeQueueSize < 3) {
                  this.decoder.decode(chunk);
                }
              }
              return;
            }

            // Soltar latencia: si el decoder lleva >2 frames de retraso,
            // descartar deltas hasta ponerse al día (nunca acumular cola).
            if (this.decoder.decodeQueueSize < 2) {
              this.decoder.decode(chunk);
            }
          } catch {
            this.needsKeyFrame = true;
            this.allowKeyFrame = true;
            this.forceNextKeyFrame = true;
          }
        },
        error: () => {
          this.enableFallback();
        },
      });

      this.encoder.configure({
        codec: chosenCodec,
        width: this.width,
        height: this.height,
        bitrate: targetBitrate,
        framerate: 30,
        latencyMode: "realtime",
      });
      this.mode = "webcodecs";
      return this.mode;
    } catch {
      this.enableFallback();
      return this.mode;
    }
  }

  private enableFallback(): void {
    this.usingFallback = true;
    this.mode = "fallback";
    this.cleanupCodecs();
    if (!this.fallback) {
      this.fallback = new FallbackBlockMosher(this.width, this.height);
    }
  }

  public stats(): { encodeQueue: number; decodeQueue: number; framesFed: number } {
    return {
      encodeQueue: this.encoder?.encodeQueueSize ?? 0,
      decodeQueue: this.decoder?.decodeQueueSize ?? 0,
      framesFed: this.frameCounter,
    };
  }

  public forceKeyframe(): void {
    this.hasMoshed = false;
    this.allowKeyFrame = true;
    this.forceNextKeyFrame = true;
    this.lastDeltaChunk = null;
    if (this.fallback) {
      this.fallback.reset();
    }
  }

  public feedSource(source: HTMLVideoElement | HTMLCanvasElement): void {
    if (this.destroyed) return;
    if (source instanceof HTMLVideoElement && (source.readyState < 2 || source.videoWidth === 0)) {
      return;
    }

    let inputSource: HTMLVideoElement | HTMLCanvasElement = source;
    if (this.mirrorX) {
      if (!this.mirrorCanvas) {
        this.mirrorCanvas = document.createElement("canvas");
        this.mirrorCanvas.width = this.width;
        this.mirrorCanvas.height = this.height;
        this.mirrorCtx = this.mirrorCanvas.getContext("2d");
      }
      if (this.mirrorCtx && this.mirrorCanvas) {
        this.mirrorCtx.save();
        this.mirrorCtx.setTransform(-1, 0, 0, 1, this.width, 0);
        this.mirrorCtx.drawImage(source, 0, 0, this.width, this.height);
        this.mirrorCtx.restore();
        inputSource = this.mirrorCanvas;
      }
    }

    if (this.usingFallback && this.fallback) {
      this.fallback.process(inputSource, this.ctx, this.controls);
      return;
    }

    if (!this.encoder || this.encoder.state !== "configured") return;
    // Último frame gana: si el encoder aún trabaja, este frame se descarta.
    // Encolar frames de cámara solo añade delay, nunca calidad.
    if (this.encoder.encodeQueueSize > 0) return;

    try {
      this.frameCounter++;
      const ts = Math.round(performance.now() * 1000);
      const vf = new VideoFrame(inputSource, { timestamp: ts });
      const keyFrame = this.forceNextKeyFrame;
      this.forceNextKeyFrame = false;
      this.encoder.encode(vf, { keyFrame });
      vf.close();
    } catch {
      this.enableFallback();
    }
  }

  private cleanupCodecs(): void {
    try {
      if (this.encoder && this.encoder.state !== "closed") this.encoder.close();
    } catch {
      /* ignore */
    }
    try {
      if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    } catch {
      /* ignore */
    }
    this.encoder = null;
    this.decoder = null;
    this.decoderConfigured = false;
  }

  public destroy(): void {
    this.destroyed = true;
    this.cleanupCodecs();
    this.fallback = null;
  }
}

/**
 * Respaldo en Canvas de bloques 16×16 con estimación de vectores de movimiento
 * (SAD block matching) para navegadores sin WebCodecs VideoEncoder.
 */
class FallbackBlockMosher {
  private w: number;
  private h: number;
  private workW: number;
  private workH: number;
  private sampleCanvas: HTMLCanvasElement;
  private sampleCtx: CanvasRenderingContext2D;
  private bufCanvas: HTMLCanvasElement;
  private bufCtx: CanvasRenderingContext2D;
  private prevLuma: Uint8Array | null = null;
  private lastVectors: Int8Array | null = null;
  private initialized = false;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.workW = Math.min(320, w);
    this.workH = Math.max(64, Math.round((h / Math.max(1, w)) * this.workW));
    this.sampleCanvas = document.createElement("canvas");
    this.sampleCanvas.width = this.workW;
    this.sampleCanvas.height = this.workH;
    this.sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true })!;

    this.bufCanvas = document.createElement("canvas");
    this.bufCanvas.width = w;
    this.bufCanvas.height = h;
    this.bufCtx = this.bufCanvas.getContext("2d")!;
  }

  reset(): void {
    this.initialized = false;
    this.prevLuma = null;
    this.lastVectors = null;
  }

  process(
    source: HTMLVideoElement | HTMLCanvasElement,
    outCtx: CanvasRenderingContext2D,
    controls: LiveDatamoshControls
  ): void {
    this.sampleCtx.drawImage(source, 0, 0, this.workW, this.workH);
    const imgData = this.sampleCtx.getImageData(0, 0, this.workW, this.workH).data;
    const luma = extractLuma(imgData, this.workW, this.workH);

    if (!this.initialized) {
      this.bufCtx.drawImage(source, 0, 0, this.w, this.h);
      outCtx.drawImage(this.bufCanvas, 0, 0);
      this.prevLuma = luma;
      this.initialized = true;
      return;
    }

    if (controls.breaking) {
      this.prevLuma = luma;
      outCtx.drawImage(this.bufCanvas, 0, 0);
      return;
    }

    const block = 16;
    const vectors =
      controls.gliding && this.lastVectors
        ? this.lastVectors
        : computeMotionVectors(this.prevLuma!, luma, this.workW, this.workH, block, 8);
    this.lastVectors = vectors;
    this.prevLuma = luma;

    const anyMosh = controls.stretching || controls.gliding;
    if (!anyMosh) {
      // Sin mosh activo: mezcla suave hacia el fotograma limpio
      this.bufCtx.globalAlpha = 0.35;
      this.bufCtx.drawImage(source, 0, 0, this.w, this.h);
      this.bufCtx.globalAlpha = 1;
      outCtx.drawImage(this.bufCanvas, 0, 0);
      return;
    }

    const scaleX = this.w / this.workW;
    const scaleY = this.h / this.workH;
    const mult = controls.stretching ? controls.stretchFactor * 0.75 : 1.15;
    applyMotionVectorsToCanvas(this.bufCanvas, this.bufCtx, vectors, this.workW, this.workH, block, scaleX, scaleY, mult);
    outCtx.drawImage(this.bufCanvas, 0, 0);
  }
}

// ---------------------------------------------------------------------------
// Motor síncrono para Timeline (Efecto `datamosh` y Transición `datamosh`)
// ---------------------------------------------------------------------------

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
  hasBuffer: boolean;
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
    hasBuffer: false,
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

/**
 * Aplica Datamosh real por macrobloques 16×16 y vectores de movimiento
 * sobre el frame recién dibujado en `ctx`.
 * - `mode === "transition"`: funde desde el fotograma retenido del clip anterior
 *   arrastrándolo con el movimiento del nuevo clip durante `progress` (0..1).
 * - `mode === "effect"`: derrite y arrastra el propio clip de forma continua.
 */
export function applyTimelineDatamosh(
  ctx: CanvasRenderingContext2D,
  clipId: string,
  timeSec: number,
  mode: "effect" | "transition",
  progress = 0.5,
  moshStyle: "stretch" | "glide" | "break" = "stretch",
  intensity = 65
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
  const pausedOrFresh = !st.hasBuffer || jumped || Math.abs(dt) < 0.001 || st.lastClipId !== clipId;

  const block = 16;
  const scaleX = st.w / st.workW;
  const scaleY = st.h / st.workH;
  const normInt = Math.max(0.25, Math.min(2.4, intensity / 45));

  if (pausedOrFresh && mode === "effect") {
    // En pausa / scrubbing: generar vectores reales desde el gradiente de luminancia del fotograma
    // para que el Datamosh se vea al instante en la preview sin esperar reproducción
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    const cols = Math.ceil(st.workW / block);
    const rows = Math.ceil(st.workH / block);
    const synVec = new Int8Array(cols * rows * 2);
    const phase = Math.sin(timeSec * 3.1) * 0.5 + 0.5;
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const px = Math.min(st.workW - 2, bx * block + 8);
        const py = Math.min(st.workH - 2, by * block + 8);
        const gx = curLuma[py * st.workW + Math.min(st.workW - 1, px + 4)] - curLuma[py * st.workW + Math.max(0, px - 4)];
        const gy = curLuma[Math.min(st.workH - 1, py + 4) * st.workW + px] - curLuma[Math.max(0, py - 4) * st.workW + px];
        const idx = (by * cols + bx) * 2;
        if (moshStyle === "glide") {
          synVec[idx] = Math.max(-12, Math.min(12, Math.round((gx / 16) + 5 * normInt)));
          synVec[idx + 1] = Math.max(-12, Math.min(12, Math.round((gy / 16) + 3 * phase)));
        } else if (moshStyle === "break") {
          synVec[idx] = Math.max(-12, Math.min(12, Math.round(gx / 10)));
          synVec[idx + 1] = Math.max(-12, Math.min(12, Math.round(gy / 10)));
        } else {
          synVec[idx] = Math.max(-12, Math.min(12, Math.round(gx / 12 + (by % 2 === 0 ? 4 : -2))));
          synVec[idx + 1] = Math.max(-12, Math.min(12, Math.round(gy / 12 + 4 * normInt)));
        }
      }
    }
    const passes = moshStyle === "glide" ? 4 : 3;
    for (let p = 0; p < passes; p++) {
      applyMotionVectorsToCanvas(
        st.bufCanvas,
        st.bufCtx,
        synVec,
        st.workW,
        st.workH,
        block,
        scaleX,
        scaleY,
        1.9 * normInt
      );
    }
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.drawImage(st.bufCanvas, 0, 0);
    ctx.restore();
    st.prevLuma = curLuma;
    st.hasBuffer = true;
    st.lastClipId = clipId;
    st.lastTimeSec = timeSec;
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

  const vectors = st.prevLuma
    ? computeMotionVectors(st.prevLuma, curLuma, st.workW, st.workH, block, 8)
    : new Int8Array(Math.ceil(st.workW / block) * Math.ceil(st.workH / block) * 2);

  if (mode === "effect" && moshStyle === "break") {
    applyMotionVectorsToCanvas(
      st.bufCanvas,
      st.bufCtx,
      vectors,
      st.workW,
      st.workH,
      block,
      scaleX,
      scaleY,
      2.2 * normInt
    );
  } else if (mode === "effect" && moshStyle === "glide") {
    for (let rep = 0; rep < 3; rep++) {
      applyMotionVectorsToCanvas(
        st.bufCanvas,
        st.bufCtx,
        vectors,
        st.workW,
        st.workH,
        block,
        scaleX,
        scaleY,
        2.5 * normInt
      );
    }
    st.bufCtx.save();
    st.bufCtx.globalAlpha = 0.03;
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.bufCtx.restore();
  } else {
    const strength =
      mode === "transition" ? 2.6 * (1 - progress * 0.55) : 2.6 * normInt;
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
        ? Math.max(0.04, Math.pow(progress, 2.2) * 0.72)
        : Math.max(0.02, 0.12 - normInt * 0.04);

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
// Utilidades de luminancia y block-matching 16×16
// ---------------------------------------------------------------------------

function extractLuma(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return out;
}

function computeMotionVectors(
  prev: Uint8Array,
  curr: Uint8Array,
  w: number,
  h: number,
  block: number,
  radius: number
): Int8Array {
  const cols = Math.ceil(w / block);
  const rows = Math.ceil(h / block);
  const out = new Int8Array(cols * rows * 2);
  const step = 4; // búsqueda rápida en pasos de 4px (mantiene 30fps incluso en móvil)

  for (let by = 0; by < rows; by++) {
    const y0 = by * block;
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * block;
      let bestDx = 0;
      let bestDy = 0;
      let bestSad = 1e9;

      for (let dy = -radius; dy <= radius; dy += step) {
        const sy = y0 + dy;
        if (sy < 0 || sy + block > h) continue;
        for (let dx = -radius; dx <= radius; dx += step) {
          const sx = x0 + dx;
          if (sx < 0 || sx + block > w) continue;
          let sad = 0;
          for (let py = 0; py < block; py += 4) {
            const rowC = (y0 + py) * w + x0;
            const rowP = (sy + py) * w + sx;
            for (let px = 0; px < block; px += 4) {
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

      const idx = (by * cols + bx) * 2;
      // Si casi no hubo cambio, vector nulo para mantener zonas quietas
      if (bestSad < 95) {
        out[idx] = 0;
        out[idx + 1] = 0;
      } else {
        out[idx] = bestDx;
        out[idx + 1] = bestDy;
      }
    }
  }
  return out;
}

let scratchCanvas: HTMLCanvasElement | null = null;
function getScratchCanvas(w: number, h: number): HTMLCanvasElement {
  if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
  if (scratchCanvas.width !== w || scratchCanvas.height !== h) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  return scratchCanvas;
}

function applyMotionVectorsToCanvas(
  bufCanvas: HTMLCanvasElement,
  bufCtx: CanvasRenderingContext2D,
  vectors: Int8Array,
  workW: number,
  workH: number,
  block: number,
  scaleX: number,
  scaleY: number,
  strength: number
): void {
  const w = bufCanvas.width;
  const h = bufCanvas.height;
  const snap = getScratchCanvas(w, h);
  const sctx = snap.getContext("2d");
  if (!sctx) return;
  sctx.drawImage(bufCanvas, 0, 0);

  const cols = Math.ceil(workW / block);
  const rows = Math.ceil(workH / block);
  const bw = Math.ceil(block * scaleX);
  const bh = Math.ceil(block * scaleY);

  for (let by = 0; by < rows; by++) {
    const dyBase = Math.floor(by * block * scaleY);
    for (let bx = 0; bx < cols; bx++) {
      const idx = (by * cols + bx) * 2;
      const vx = vectors[idx];
      const vy = vectors[idx + 1];
      if (vx === 0 && vy === 0) continue;

      const dxBase = Math.floor(bx * block * scaleX);
      const sx = Math.max(0, Math.min(w - bw, Math.round(dxBase + vx * scaleX * strength)));
      const sy = Math.max(0, Math.min(h - bh, Math.round(dyBase + vy * scaleY * strength)));
      bufCtx.drawImage(snap, sx, sy, bw, bh, dxBase, dyBase, bw, bh);
    }
  }
}
