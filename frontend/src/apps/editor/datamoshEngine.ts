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

import {
  applyMotionVectorsToCanvas,
  blurLuma3x3,
  computeMotionVectors,
  extractLuma,
} from "./timelineDatamosh";

export {
  applyTimelineDatamosh,
  captureTimelineReferenceFrame,
  type TimelineDatamoshCutOptions,
} from "./timelineDatamosh";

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


