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
  private savedDecoderConfig: VideoDecoderConfig | null = null;
  private decoderConfigured = false;
  private needsKeyFrame = true;
  private forceNextKeyFrame = true;
  private allowKeyFrame = true;
  private hasMoshed = false;
  private recentDeltas: Uint8Array<ArrayBuffer>[] = [];
  private lockedGlideBytes: Uint8Array<ArrayBuffer> | null = null;
  private nextDecodeTs = 0;
  private decoderErrorCount = 0;
  private frameCounter = 0;
  private destroyed = false;
  private usingFallback = false;
  private fallback: FallbackBlockMosher | null = null;
  private mirrorX = false;
  private orientedCanvas: HTMLCanvasElement;
  private orientedCtx: CanvasRenderingContext2D;

  public mode: "webcodecs" | "fallback" = "webcodecs";
  public controls: LiveDatamoshControls = {
    breaking: false,
    stretching: false,
    gliding: false,
    stretchFactor: 4,
  };

  constructor(canvas: HTMLCanvasElement, width: number, height: number, mirrorX = false) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("No se pudo inicializar el canvas de datamosh");
    this.ctx = ctx;
    // H.264 exige dimensiones pares
    this.width = Math.max(64, width - (width % 2));
    this.height = Math.max(64, height - (height % 2));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.mirrorX = mirrorX;

    // Canvas intermedio SIEMPRE activo para orientar y recortar con cover centrado (evita giro/estirado iOS)
    this.orientedCanvas = document.createElement("canvas");
    this.orientedCanvas.width = this.width;
    this.orientedCanvas.height = this.height;
    this.orientedCtx = this.orientedCanvas.getContext("2d", { alpha: false })!;
  }

  private createDecoder(): VideoDecoder {
    return new VideoDecoder({
      output: (frame) => {
        if (!this.destroyed) {
          this.ctx.drawImage(frame, 0, 0, this.width, this.height);
        }
        frame.close();
      },
      error: () => {
        if (this.destroyed) return;
        this.decoderErrorCount++;
        // Si el decoder software falla repetidamente al repetir/cortar P-frames, pasar a warp canvas sin verde ni congelación
        if (this.decoderErrorCount >= 3) {
          this.enableFallback();
          return;
        }
        // Recrear el decoder con la configuración guardada y forzar keyframe limpio para nunca quedar cerrado/congelado
        this.recreateDecoder();
      },
    });
  }

  private recreateDecoder(): void {
    try {
      if (this.decoder && this.decoder.state !== "closed") {
        this.decoder.close();
      }
    } catch {
      /* ignore */
    }
    this.decoder = this.createDecoder();
    if (this.savedDecoderConfig) {
      try {
        this.decoder.configure(this.savedDecoderConfig);
        this.decoderConfigured = true;
      } catch {
        this.decoderConfigured = false;
      }
    } else {
      this.decoderConfigured = false;
    }
    this.needsKeyFrame = true;
    this.allowKeyFrame = true;
    this.forceNextKeyFrame = true;
    this.lockedGlideBytes = null;
  }

  private decodeDeltaBytes(bytes: Uint8Array<ArrayBuffer>): void {
    if (!this.decoder || this.decoder.state !== "configured" || this.destroyed) return;
    this.nextDecodeTs += 33_333;
    const cloned = new EncodedVideoChunk({
      type: "delta",
      timestamp: this.nextDecodeTs,
      data: bytes,
    });
    this.decoder.decode(cloned);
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
    const candidates =
      pixels > 1920 * 1080
        ? ["avc1.42E033", "avc1.420033", "avc1.42E02A", "avc1.42E028", "avc1.42E01F"]
        : pixels > 1280 * 720
          ? ["avc1.42E028", "avc1.420028", "avc1.42E02A", "avc1.42E01F", "avc1.42001F"]
          : ["avc1.42E01F", "avc1.42001F", "avc1.42E028"];

    let chosenCodec: string | null = null;
    for (const codec of candidates) {
      try {
        // Solo códec y tamaño (sin bitrate/framerate/latencyMode forzados)
        const sup = await VideoEncoder.isConfigSupported({
          codec,
          width: this.width,
          height: this.height,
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
      this.decoder = this.createDecoder();

      this.encoder = new VideoEncoder({
        output: (chunk, metadata) => {
          if (this.destroyed || !this.decoder) return;
          try {
            // Configurar el decoder UNA SOLA VEZ (reconfigurarlo con cada metadata reseteaba y congelaba la imagen)
            if (metadata?.decoderConfig && !this.decoderConfigured) {
              this.savedDecoderConfig = metadata.decoderConfig;
              this.decoder.configure(metadata.decoderConfig);
              this.decoderConfigured = true;
              this.needsKeyFrame = true;
              this.allowKeyFrame = true;
            }
            if (!this.decoderConfigured || this.decoder.state !== "configured") return;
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
                this.lockedGlideBytes = null;
                this.recentDeltas = [];
                this.nextDecodeTs = Math.max(this.nextDecodeTs + 33_333, chunk.timestamp);
                this.decoder.decode(chunk);
                return;
              }
              // Con mosh activo o acumulado, descartar I-frames automáticos para no limpiar la imagen
              if (anyControlActive || this.hasMoshed) {
                return;
              }
            }

            // 1. Cortar (Break): descartar chunks para retener el fotograma anterior
            if (this.controls.breaking) {
              return;
            }

            const rawBytes = new Uint8Array(new ArrayBuffer(chunk.byteLength));
            chunk.copyTo(rawBytes);

            // 2. Deslizar (Glide): repetir el delta con más movimiento reciente con timestamps monótonos
            if (this.controls.gliding) {
              if (!this.lockedGlideBytes) {
                let best = rawBytes;
                for (const d of this.recentDeltas) {
                  if (d.byteLength > best.byteLength) best = d;
                }
                this.lockedGlideBytes = best;
              }
              this.decodeDeltaBytes(this.lockedGlideBytes);
              return;
            } else {
              this.lockedGlideBytes = null;
            }

            if (chunk.type === "delta") {
              if (this.recentDeltas.length >= 8) this.recentDeltas.shift();
              this.recentDeltas.push(rawBytes);
            }

            // 3. Estirar (Stretch): decodificar el mismo P-frame N veces con timestamps monótonos
            if (this.controls.stretching && chunk.type === "delta") {
              const reps = Math.max(2, Math.min(6, this.controls.stretchFactor));
              for (let i = 0; i < reps; i++) {
                this.decodeDeltaBytes(rawBytes);
              }
              return;
            }

            // Nunca descartar P-frames por decodeQueueSize: romper la cadena P produce bloques rotos y plano verde
            if (chunk.type === "delta") {
              this.decodeDeltaBytes(rawBytes);
            } else {
              this.nextDecodeTs = Math.max(this.nextDecodeTs + 33_333, chunk.timestamp);
              this.decoder.decode(chunk);
            }
          } catch {
            this.decoderErrorCount++;
            if (this.decoderErrorCount >= 3) {
              this.enableFallback();
            } else {
              this.recreateDecoder();
            }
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
    this.lockedGlideBytes = null;
    this.recentDeltas = [];
    if (this.fallback) {
      this.fallback.reset();
    }
  }

  /** Copia siempre el origen al canvas orientado con recorte cover centrado (nunca estira ni gira en iOS) */
  private drawOrientedCover(source: HTMLVideoElement | HTMLCanvasElement): void {
    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!srcW || !srcH) return;

    const scale = Math.max(this.width / srcW, this.height / srcH);
    const dw = srcW * scale;
    const dh = srcH * scale;
    const dx = (this.width - dw) / 2;
    const dy = (this.height - dh) / 2;

    const octx = this.orientedCtx;
    octx.save();
    if (this.mirrorX) {
      octx.setTransform(-1, 0, 0, 1, this.width, 0);
    } else {
      octx.setTransform(1, 0, 0, 1, 0, 0);
    }
    octx.drawImage(source, dx, dy, dw, dh);
    octx.restore();
  }

  public feedSource(source: HTMLVideoElement | HTMLCanvasElement): void {
    if (this.destroyed) return;
    if (source instanceof HTMLVideoElement && (source.readyState < 2 || source.videoWidth === 0)) {
      return;
    }

    // Siempre pasar por drawImage orientado + cover antes de codificar o warpear
    this.drawOrientedCover(source);

    if (this.usingFallback && this.fallback) {
      this.fallback.process(this.orientedCanvas, this.ctx, this.controls);
      return;
    }

    if (!this.encoder || this.encoder.state !== "configured") return;
    if (this.encoder.encodeQueueSize > 0) return;

    try {
      this.frameCounter++;
      const ts = Math.round(performance.now() * 1000);
      const vf = new VideoFrame(this.orientedCanvas, { timestamp: ts });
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
  frameCount: number;
  cutBoostFrames: number;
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
    frameCount: 0,
    cutBoostFrames: 0,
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
 * Aplica Datamosh real por macrobloques 8×8 con solape y vectores de movimiento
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
  const pausedOrFresh = !st.hasBuffer || jumped || Math.abs(dt) < 0.001 || st.lastClipId !== clipId;

  // Bloques de 8 px con solape para que no se vean costuras cuadradas
  const block = 8;
  const scaleX = st.w / st.workW;
  const scaleY = st.h / st.workH;
  const normInt = Math.max(0.25, Math.min(2.4, intensity / 45));

  if (pausedOrFresh && mode === "effect") {
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.frameCount = 0;
    st.cutBoostFrames = 0;
    const cols = Math.ceil(st.workW / block);
    const rows = Math.ceil(st.workH / block);
    const synVec = new Int8Array(cols * rows * 2);
    const phase = Math.sin(timeSec * 3.1) * 0.5 + 0.5;
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const px = Math.min(st.workW - 2, bx * block + 4);
        const py = Math.min(st.workH - 2, by * block + 4);
        const lumaHere = curLuma[py * st.workW + px];
        const gx = curLuma[py * st.workW + Math.min(st.workW - 1, px + 3)] - curLuma[py * st.workW + Math.max(0, px - 3)];
        const gy = curLuma[Math.min(st.workH - 1, py + 3) * st.workW + px] - curLuma[Math.max(0, py - 3) * st.workW + px];
        const idx = (by * cols + bx) * 2;
        if (moshStyle === "melt") {
          const drip = Math.round((2 + (lumaHere / 255) * 6) * normInt);
          const curl = Math.round(Math.sin(bx * 0.45 + timeSec * 2.2) * 2.5 * normInt);
          synVec[idx] = Math.max(-10, Math.min(10, curl));
          synVec[idx + 1] = Math.max(-10, Math.min(10, drip));
        } else if (moshStyle === "glide") {
          synVec[idx] = Math.max(-10, Math.min(10, Math.round(gx / 18 + 4 * normInt)));
          synVec[idx + 1] = Math.max(-10, Math.min(10, Math.round(gy / 18 + 2.5 * phase)));
        } else if (moshStyle === "break") {
          synVec[idx] = Math.max(-10, Math.min(10, Math.round(gx / 12)));
          synVec[idx + 1] = Math.max(-10, Math.min(10, Math.round(gy / 12)));
        } else {
          synVec[idx] = Math.max(-10, Math.min(10, Math.round(gx / 14 + (by % 2 === 0 ? 3 : -1))));
          synVec[idx + 1] = Math.max(-10, Math.min(10, Math.round(gy / 14 + 3 * normInt)));
        }
      }
    }
    const passes = moshStyle === "glide" || moshStyle === "melt" ? 3 : 2;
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
        1.7 * normInt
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

  st.frameCount++;

  // Detectar o disparar corte de escena (el mosh cruza el corte manteniendo bufCanvas)
  const cutMode = cutOpts?.cutMode ?? "off";
  let triggeredCut = false;
  if (mode === "effect" && cutMode !== "off") {
    if (cutMode === "everyN") {
      const interval = Math.max(4, Math.round(cutOpts?.cutEveryN ?? 24));
      if (st.frameCount % interval === 0) triggeredCut = true;
    } else if (cutMode === "auto" && st.prevLuma) {
      let diffSum = 0;
      const step = 4;
      let samples = 0;
      for (let i = 0; i < curLuma.length; i += step) {
        diffSum += Math.abs(curLuma[i] - st.prevLuma[i]);
        samples++;
      }
      const mad = diffSum / Math.max(1, samples);
      if (mad > 34) triggeredCut = true;
    } else if (cutMode === "manual" && cutOpts?.manualCuts?.length) {
      for (const ct of cutOpts.manualCuts) {
        if (ct > st.lastTimeSec && ct <= timeSec + 0.015) {
          triggeredCut = true;
          break;
        }
      }
    }
  }
  if (triggeredCut) {
    // Mantener el buffer previo vivo y potenciar el arrastre durante ~10 frames para cruzar el corte
    st.cutBoostFrames = 10;
  } else if (st.cutBoostFrames > 0) {
    st.cutBoostFrames--;
  }

  const vectors = st.prevLuma
    ? computeMotionVectors(st.prevLuma, curLuma, st.workW, st.workH, block, 8)
    : new Int8Array(Math.ceil(st.workW / block) * Math.ceil(st.workH / block) * 2);

  // Modo Derretir (melt): añade gravedad líquida + deriva orgánica por luminancia a los vectores reales
  if (mode === "effect" && moshStyle === "melt") {
    const cols = Math.ceil(st.workW / block);
    const rows = Math.ceil(st.workH / block);
    for (let by = 0; by < rows; by++) {
      for (let bx = 0; bx < cols; bx++) {
        const idx = (by * cols + bx) * 2;
        const px = Math.min(st.workW - 1, bx * block + 4);
        const py = Math.min(st.workH - 1, by * block + 4);
        const luma = curLuma[py * st.workW + px] / 255;
        const gravity = Math.round((1.5 + luma * 5.2) * normInt);
        const wave = Math.round(Math.sin(bx * 0.5 + timeSec * 3.0 + by * 0.15) * 2.2 * normInt);
        vectors[idx] = Math.max(-10, Math.min(10, vectors[idx] + wave));
        vectors[idx + 1] = Math.max(-10, Math.min(10, vectors[idx + 1] + gravity));
      }
    }
  }

  const cutBoost = st.cutBoostFrames > 0 ? 1.55 : 1.0;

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
      2.0 * normInt * cutBoost
    );
  } else if (mode === "effect" && (moshStyle === "glide" || moshStyle === "melt")) {
    const reps = moshStyle === "melt" ? 2 : 3;
    for (let rep = 0; rep < reps; rep++) {
      applyMotionVectorsToCanvas(
        st.bufCanvas,
        st.bufCtx,
        vectors,
        st.workW,
        st.workH,
        block,
        scaleX,
        scaleY,
        (moshStyle === "melt" ? 1.85 : 2.2) * normInt * cutBoost
      );
    }
    st.bufCtx.save();
    st.bufCtx.globalAlpha = st.cutBoostFrames > 0 ? 0.015 : moshStyle === "melt" ? 0.045 : 0.03;
    st.bufCtx.drawImage(ctx.canvas, 0, 0);
    st.bufCtx.restore();
  } else {
    const strength =
      mode === "transition" ? 2.3 * (1 - progress * 0.55) : 2.3 * normInt * cutBoost;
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
        : st.cutBoostFrames > 0
          ? 0.015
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
// Utilidades de luminancia y block-matching 8×8 con solape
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
  const step = 2;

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

      const idx = (by * cols + bx) * 2;
      if (bestSad < 70) {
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
  // Solape de ~25% para eliminar costuras de rejilla cuadrada
  const padX = Math.max(2, Math.round(bw * 0.25));
  const padY = Math.max(2, Math.round(bh * 0.25));
  const drawW = bw + padX * 2;
  const drawH = bh + padY * 2;

  bufCtx.save();
  bufCtx.globalAlpha = 0.82;
  for (let by = 0; by < rows; by++) {
    const dyBase = Math.floor(by * block * scaleY) - padY;
    for (let bx = 0; bx < cols; bx++) {
      const idx = (by * cols + bx) * 2;
      const vx = vectors[idx];
      const vy = vectors[idx + 1];
      if (vx === 0 && vy === 0) continue;

      const dxBase = Math.floor(bx * block * scaleX) - padX;
      const sx = Math.max(0, Math.min(w - drawW, Math.round(dxBase + vx * scaleX * strength)));
      const sy = Math.max(0, Math.min(h - drawH, Math.round(dyBase + vy * scaleY * strength)));
      bufCtx.drawImage(snap, sx, sy, drawW, drawH, dxBase, dyBase, drawW, drawH);
    }
  }
  bufCtx.restore();
}
