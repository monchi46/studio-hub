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
  private lastDeltaBytes: Uint8Array<ArrayBuffer> | null = null;
  private nextDecodeTs = 0;
  private decoderErrorCount = 0;
  private frameCounter = 0;
  private destroyed = false;
  private usingFallback = false;
  private fallback: FallbackBlockMosher | null = null;
  private mirrorX = false;
  private digitalZoom = 1;
  private orientedCanvas: HTMLCanvasElement;
  private orientedCtx: CanvasRenderingContext2D;

  public mode: "webcodecs" | "fallback" = "webcodecs";
  public controls: LiveDatamoshControls = {
    breaking: false,
    stretching: false,
    gliding: false,
    stretchFactor: 4,
  };

  public setDigitalZoom(z: number): void {
    this.digitalZoom = Math.max(1, Math.min(5, Number.isFinite(z) ? z : 1));
  }

  constructor(canvas: HTMLCanvasElement, width: number, height: number, mirrorX = false) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("No se pudo inicializar el canvas de datamosh");
    this.ctx = ctx;

    // Asegurar dimensiones pares y dentro del nivel 3.1 de H.264 Constrained Baseline (`avc1.42E01F`, máx. 921.600 px)
    let w = Math.max(64, width - (width % 2));
    let h = Math.max(64, height - (height % 2));
    const maxPixels = 1280 * 720;
    if (w * h > maxPixels) {
      const s = Math.sqrt(maxPixels / (w * h));
      w = Math.max(64, Math.floor((w * s) / 2) * 2);
      h = Math.max(64, Math.floor((h * s) / 2) * 2);
    }
    this.width = w;
    this.height = h;
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.mirrorX = mirrorX;

    // Copia orientada a canvas antes de crear VideoFrame (exactamente como Supermosh Live para iOS)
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
      error: (err) => {
        console.warn("[LiveDatamosh] decoder error:", err);
        if (this.destroyed) return;
        this.decoderErrorCount++;
        // Si el decoder software de Chromium/WebView2 rechaza repetir/cortar P-frames, pasar al motor de bloques sin congelar ni ponerse verde
        if (this.decoderErrorCount >= 2) {
          this.enableFallback();
          return;
        }
        if (!this.decoder || this.decoder.state === "closed") {
          this.recreateDecoder();
        }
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
    this.lastDeltaBytes = null;
  }

  private decodeDeltaBytes(bytes: Uint8Array<ArrayBuffer>): void {
    if (!this.decoder || this.decoder.state !== "configured" || this.destroyed) return;
    this.nextDecodeTs += 33_333;
    this.decoder.decode(
      new EncodedVideoChunk({
        type: "delta",
        timestamp: this.nextDecodeTs,
        data: bytes,
      })
    );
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

    // Mismo códec exacto que Supermosh Live: H.264 Constrained Baseline (`avc1.42E01F`)
    const candidates = ["avc1.42E01F", "avc1.42001F", "avc1.42E028", "avc1.420028"];
    let chosenCodec: string | null = null;
    for (const codec of candidates) {
      try {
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
        /* probar siguiente perfil */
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
          if (this.destroyed || !this.decoder || this.usingFallback) return;
          try {
            if (metadata?.decoderConfig && !this.decoderConfigured) {
              this.savedDecoderConfig = metadata.decoderConfig;
              this.decoder.configure(metadata.decoderConfig);
              this.decoderConfigured = true;
              this.needsKeyFrame = true;
              this.allowKeyFrame = true;
            }
            if (!this.decoderConfigured || this.decoder.state !== "configured") return;
            if (this.needsKeyFrame && chunk.type !== "key") return;

            const anyActive =
              this.controls.breaking || this.controls.stretching || this.controls.gliding;
            if (anyActive) {
              this.hasMoshed = true;
            }

            if (chunk.type === "key") {
              if (this.needsKeyFrame || this.allowKeyFrame) {
                this.needsKeyFrame = false;
                this.allowKeyFrame = false;
                this.lastDeltaBytes = null;
                this.nextDecodeTs += 33_333;
                const keyBuf = new Uint8Array(new ArrayBuffer(chunk.byteLength));
                chunk.copyTo(keyBuf);
                this.decoder.decode(
                  new EncodedVideoChunk({
                    type: "key",
                    timestamp: this.nextDecodeTs,
                    data: keyBuf,
                  })
                );
                return;
              }
              if (anyActive || this.hasMoshed) {
                return;
              }
            }

            // 1. Cortar (Break): descartar chunks para retener el fotograma anterior
            if (this.controls.breaking) return;

            // 2. Deslizar (Glide): repetir el último P-frame con timestamps monótonos
            if (this.controls.gliding && this.lastDeltaBytes) {
              this.decodeDeltaBytes(this.lastDeltaBytes);
              return;
            }

            const deltaBuf = new Uint8Array(new ArrayBuffer(chunk.byteLength));
            chunk.copyTo(deltaBuf);
            this.lastDeltaBytes = deltaBuf;

            // 3. Estirar (Stretch): decodificar el mismo P-frame N veces con timestamps monótonos
            if (this.controls.stretching) {
              const reps = Math.max(2, Math.min(4, this.controls.stretchFactor));
              for (let i = 0; i < reps; i++) {
                this.decodeDeltaBytes(deltaBuf);
              }
              return;
            }

            this.decodeDeltaBytes(deltaBuf);
          } catch (err) {
            console.warn("[LiveDatamosh] decode chunk error:", err);
            this.decoderErrorCount++;
            if (this.decoderErrorCount >= 2) {
              this.enableFallback();
            } else if (!this.decoder || this.decoder.state === "closed") {
              this.recreateDecoder();
            }
          }
        },
        error: (err) => {
          console.warn("[LiveDatamosh] encoder error:", err);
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
    this.lastDeltaBytes = null;
    if (this.fallback) {
      this.fallback.reset();
    }
  }

  /** Copia siempre el origen al canvas orientado con recorte cover centrado + espejo frontal + zoom digital */
  private drawOrientedCover(source: HTMLVideoElement | HTMLCanvasElement): void {
    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
    if (!srcW || !srcH) return;

    const scale = Math.max(this.width / srcW, this.height / srcH) * this.digitalZoom;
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

    this.drawOrientedCover(source);

    if (this.usingFallback && this.fallback) {
      this.fallback.process(this.orientedCanvas, this.ctx, this.controls);
      return;
    }

    if (!this.encoder || this.encoder.state !== "configured") return;
    if (this.encoder.encodeQueueSize > 2) return;

    try {
      this.frameCounter++;
      const vf = new VideoFrame(this.orientedCanvas, {
        timestamp: performance.now() * 1000,
      });
      const keyFrame = this.forceNextKeyFrame;
      this.forceNextKeyFrame = false;
      this.encoder.encode(vf, { keyFrame });
      vf.close();
    } catch {
      /* ignorar frame puntual */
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
  private lastNonZeroVectors: Int8Array | null = null;
  private initialized = false;
  private hasMoshed = false;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.workW = Math.min(240, w);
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
    this.hasMoshed = false;
    this.prevLuma = null;
    this.lastNonZeroVectors = null;
  }

  process(
    source: HTMLVideoElement | HTMLCanvasElement,
    outCtx: CanvasRenderingContext2D,
    controls: LiveDatamoshControls
  ): void {
    this.sampleCtx.drawImage(source, 0, 0, this.workW, this.workH);
    const imgData = this.sampleCtx.getImageData(0, 0, this.workW, this.workH).data;
    // Suavizar grano ISO de la cámara del móvil antes de estimar movimiento (evita falsos positivos en el fondo)
    const luma = blurLuma3x3(extractLuma(imgData, this.workW, this.workH), this.workW, this.workH);

    if (!this.initialized) {
      this.bufCtx.drawImage(source, 0, 0, this.w, this.h);
      outCtx.drawImage(this.bufCanvas, 0, 0);
      this.prevLuma = luma;
      this.initialized = true;
      return;
    }

    if (controls.breaking) {
      this.hasMoshed = true;
      this.prevLuma = luma;
      outCtx.drawImage(this.bufCanvas, 0, 0);
      return;
    }

    const anyControl = controls.stretching || controls.gliding;
    if (anyControl) {
      this.hasMoshed = true;
    }

    // Si todavía no se ha activado ningún mosh (o tras pulsar Limpiar), mostrar cámara nítida al 100%
    if (!this.hasMoshed) {
      this.bufCtx.drawImage(source, 0, 0, this.w, this.h);
      outCtx.drawImage(this.bufCanvas, 0, 0);
      this.prevLuma = luma;
      return;
    }

    const block = 8;
    const totalBlocks = Math.ceil(this.workW / block) * Math.ceil(this.workH / block);
    let vectors: Int8Array;
    if (controls.gliding && this.lastNonZeroVectors) {
      vectors = this.lastNonZeroVectors;
    } else {
      vectors = computeMotionVectors(this.prevLuma!, luma, this.workW, this.workH, block, 8, true);
      // Puerta de quietud + anti-temblor de mano: anular vectores pequeños (≤ 1.8 px) y contar movimiento real
      let strongBlocks = 0;
      for (let i = 0; i < vectors.length; i += 2) {
        const vx = vectors[i];
        const vy = vectors[i + 1];
        const mag = Math.hypot(vx, vy);
        if (mag < 2.0) {
          vectors[i] = 0;
          vectors[i + 1] = 0;
        } else {
          strongBlocks++;
        }
      }

      const minRealBlocks = Math.max(5, Math.floor(totalBlocks * 0.03));
      if (strongBlocks >= minRealBlocks) {
        this.lastNonZeroVectors = vectors;
      } else if (!controls.gliding) {
        // Estás quieto: NO tocar bufCanvas en absoluto (cero distorsión y cero emborronado)
        this.prevLuma = luma;
        outCtx.drawImage(this.bufCanvas, 0, 0);
        return;
      }
    }
    this.prevLuma = luma;

    const scaleX = this.w / this.workW;
    const scaleY = this.h / this.workH;
    const mult = controls.stretching
      ? Math.max(1.5, controls.stretchFactor * 0.6)
      : controls.gliding
        ? 1.45
        : 1.25;

    const passes = controls.stretching ? 2 : 1;
    for (let p = 0; p < passes; p++) {
      applyMotionVectorsToCanvas(
        this.bufCanvas,
        this.bufCtx,
        vectors,
        this.workW,
        this.workH,
        block,
        scaleX,
        scaleY,
        mult
      );
    }

    // Tras soltar Cortar/Estirar/Deslizar, mantener el efecto vivo (NO auto-limpiar): solo se limpia con Limpiar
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
  const freshClip = !st.hasBuffer || jumped || st.lastClipId !== clipId;
  const pausedSameTime = Math.abs(dt) < 0.0005;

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

  // Si el vídeo está pausado en el mismo instante, mostrar el último buffer moshed sin resetearlo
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

function extractLuma(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return out;
}

/** Filtro 3×3 ligero en cruz que elimina grano ISO y parpadeo de exposición en cámaras de móvil */
function blurLuma3x3(src: Uint8Array, w: number, h: number): Uint8Array {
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

function computeMotionVectors(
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

/**
 * Advección continua píxel a píxel con interpolación bilineal del campo de vectores.
 * Elimina por completo los cuadros desconectados y los bordes negros.
 */
function applyMotionVectorsToCanvas(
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
  }

  const sctx = advectSrcCanvas.getContext("2d", { willReadFrequently: true });
  const dctx = advectDstCanvas.getContext("2d");
  if (!sctx || !dctx) return;

  sctx.drawImage(bufCanvas, 0, 0, aw, ah);
  const srcImg = sctx.getImageData(0, 0, aw, ah);
  const src = srcImg.data;
  const dstImg = dctx.createImageData(aw, ah);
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
