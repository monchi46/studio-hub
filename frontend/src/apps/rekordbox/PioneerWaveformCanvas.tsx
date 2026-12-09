import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { AudioWaveform, Crosshair } from "lucide-react";

export interface CueSlotUI {
  time: number; // seconds
  label: string;
  color: string;
}

export interface PioneerWaveformHandle {
  zoomBy: (factor: number) => void;
  setSpan: (spanSec: number) => void;
  fit: () => void;
}

interface PioneerWaveformCanvasProps {
  trackId: string;
  durationSec: number;
  bpm: number;
  firstBeatMs: number;
  low?: number[];
  mid?: number[];
  high?: number[];
  peaks?: number[];
  positionSec: number;
  playing: boolean;
  follow: boolean;
  cueMode: "auto" | "manual";
  cues: (CueSlotUI | null)[];
  loading: boolean;
  analyzing: boolean;
  snap: (sec: number) => number;
  onSeek: (sec: number) => void;
  onFollowChange: (follow: boolean) => void;
  onZoomSpanChange: (spanSec: number) => void;
  onCueClick: (slotIdx: number) => void;
  onCueMove: (slotIdx: number, newTimeSec: number) => void;
}

const WAVE = {
  sampleRate: 120,
  colors: {
    low: "#2f6bff",
    mid: "#25d0e6",
    high: "#f3f6ff",
    bg: "#08090c",
    beat: "rgba(255,255,255,0.07)",
    bar: "rgba(255,255,255,0.22)",
    phrase: "rgba(255,255,255,0.38)",
    barNum: "rgba(255,255,255,0.42)",
    playhead: "#ff3b4d",
    hover: "rgba(255,255,255,0.35)",
    center: "rgba(255,255,255,0.06)",
  },
  sectionColors: {
    Intro: "#3b82f6",
    Build: "#f59e0b",
    Drop: "#ef4444",
    Break: "#22c55e",
    Outro: "#8b5cf6",
  } as Record<string, string>,
  topGutter: 24,
  bottomGutter: 18,
  minSpan: 1.5,
};

interface PhraseSection {
  name: string;
  type: string;
  startBar: number;
  bars: number;
  energy: number;
  kick: boolean;
  start: number;
  end: number;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtHover(t: number): string {
  const clamped = Math.max(0, t);
  const m = Math.floor(clamped / 60);
  const s = clamped - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function buildStructure(duration: number, bpm: number, gridOffset: number): PhraseSection[] {
  const safeBpm = Math.max(40, bpm || 128);
  const bar = (60 / safeBpm) * 4;
  const totalBars = Math.max(8, Math.floor((duration - gridOffset) / bar));
  const tpl: [string, number, number, boolean][] = [
    ["Intro", 0.12, 0.38, true],
    ["Build", 0.09, 0.62, true],
    ["Drop", 0.22, 1.0, true],
    ["Break", 0.12, 0.3, false],
    ["Build 2", 0.06, 0.66, true],
    ["Drop 2", 0.22, 1.0, true],
    ["Outro", 0.17, 0.42, true],
  ];
  const out: PhraseSection[] = [];
  let acc = 0;
  tpl.forEach(([name, p, energy, kick], i) => {
    let bars =
      i === tpl.length - 1 ? totalBars - acc : Math.max(4, Math.round((totalBars * p) / 4) * 4);
    bars = Math.min(bars, totalBars - acc);
    if (bars <= 0) return;
    out.push({
      name,
      type: name.replace(/ \d+$/, ""),
      startBar: acc,
      bars,
      energy,
      kick,
      start: gridOffset + acc * bar,
      end: gridOffset + (acc + bars) * bar,
    });
    acc += bars;
  });
  if (out.length) out[out.length - 1].end = duration;
  return out;
}

function generateFallback3Band(
  trackId: string,
  duration: number,
  bpm: number,
  gridOffset: number,
  secs: PhraseSection[]
) {
  const SR = WAVE.sampleRate;
  const n = Math.max(120, Math.ceil(duration * SR));
  const low = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  const rnd = mulberry32(hashStr(trackId || "track"));
  const beat = 60 / Math.max(40, bpm || 128);
  let si = 0;
  let smooth = 0.5;
  let smoothHi = 0.5;

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    while (si < secs.length - 1 && t >= secs[si].end) si++;
    const s = secs[si] || { type: "Drop", energy: 0.8, kick: true, start: 0, end: duration };
    let e = t < gridOffset ? 0.03 : s.energy;
    if (s.type === "Build" && s.end > s.start) {
      e *= 0.6 + 0.4 * ((t - s.start) / (s.end - s.start));
    }
    if (t > duration - 5) e *= Math.max(0, (duration - t) / 5);
    if (t < 1.2) e *= t / 1.2;

    let ph = ((t - gridOffset) / beat) % 1;
    if (ph < 0) ph += 1;
    const kick = s.kick && t >= gridOffset ? Math.exp(-ph * 6.5) : 0;
    const hat = Math.exp(-Math.abs(ph - 0.5) * 16);
    smooth += (0.3 + rnd() * 0.7 - smooth) * 0.06;
    smoothHi += (0.2 + rnd() * 0.8 - smoothHi) * 0.2;

    low[i] = Math.min(1, e * (s.kick ? 0.16 + 0.84 * kick : 0.22 + 0.25 * smooth) + rnd() * 0.035);
    mid[i] = Math.min(1, e * (0.22 + 0.42 * smooth + 0.22 * kick) + rnd() * 0.05);
    high[i] = Math.min(
      1,
      e * (0.06 + 0.38 * hat * (e > 0.5 ? 1 : 0.45) + 0.12 * smoothHi) + rnd() * 0.04 * e
    );
  }
  return { low, mid, high, sr: SR };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function peakInRange(arr: Float32Array, a: number, b: number): number {
  if (!arr.length) return 0;
  if (b - a <= 1) {
    const i = Math.max(0, Math.min(arr.length - 1, Math.floor(a)));
    const i2 = Math.min(arr.length - 1, i + 1);
    const f = Math.max(0, a - Math.floor(a));
    return (arr[i] || 0) * (1 - f) + (arr[i2] || 0) * f;
  }
  let m = 0;
  const end = Math.min(arr.length, Math.ceil(b));
  for (let i = Math.max(0, Math.floor(a)); i < end; i++) {
    if (arr[i] > m) m = arr[i];
  }
  return m;
}

export const PioneerWaveformCanvas = forwardRef<PioneerWaveformHandle, PioneerWaveformCanvasProps>(
  function PioneerWaveformCanvas(props, ref) {
    const {
      trackId,
      durationSec,
      bpm,
      firstBeatMs,
      low,
      mid,
      high,
      peaks,
      positionSec,
      playing,
      follow,
      cueMode,
      cues,
      loading,
      analyzing,
      snap,
      onSeek,
      onFollowChange,
      onZoomSpanChange,
      onCueClick,
      onCueMove,
    } = props;

    const overviewRef = useRef<HTMLCanvasElement | null>(null);
    const mainRef = useRef<HTMLCanvasElement | null>(null);

    // Estado mutable interno de alta frecuencia (60fps sin re-renders de React)
    const stateRef = useRef({
      duration: Math.max(2, durationSec || 180),
      bpm: Math.max(40, bpm || 128),
      gridOffset: Math.max(0, (firstBeatMs || 0) / 1000),
      position: positionSec || 0,
      playing,
      follow,
      cueMode,
      span: Math.min(16, Math.max(2, durationSec || 180)),
      viewStart: 0,
      hoverX: null as number | null,
      scan: null as number | null,
      cues: cues.slice(),
      structure: [] as PhraseSection[],
      wave: {
        low: new Float32Array(0),
        mid: new Float32Array(0),
        high: new Float32Array(0),
        sr: 120,
      },
      overviewCache: null as HTMLCanvasElement | null,
      drag: null as
        | { type: "pan"; x0: number; start0: number; moved: boolean }
        | { type: "cue"; i: number; moved: boolean }
        | null,
      dirty: true,
    });

    const callbacksRef = useRef({
      snap,
      onSeek,
      onFollowChange,
      onZoomSpanChange,
      onCueClick,
      onCueMove,
    });
    callbacksRef.current = {
      snap,
      onSeek,
      onFollowChange,
      onZoomSpanChange,
      onCueClick,
      onCueMove,
    };

    const getStart = () => {
      const st = stateRef.current;
      return st.follow ? st.position - st.span / 2 : st.viewStart;
    };

    const clampStart = (v: number) => {
      const st = stateRef.current;
      return Math.min(st.duration - st.span / 2, Math.max(-st.span / 2, v));
    };

    const setSpanInternal = (nextSpan: number, anchorFrac = 0.5) => {
      const st = stateRef.current;
      const clampedSpan = Math.min(st.duration, Math.max(WAVE.minSpan, nextSpan));
      const anchorT = getStart() + st.span * anchorFrac;
      st.span = clampedSpan;
      if (!st.follow) {
        st.viewStart = clampStart(anchorT - clampedSpan * anchorFrac);
      }
      st.dirty = true;
      callbacksRef.current.onZoomSpanChange(clampedSpan);
    };

    useImperativeHandle(ref, () => ({
      zoomBy(factor: number) {
        setSpanInternal(stateRef.current.span * factor);
      },
      setSpan(spanSec: number) {
        setSpanInternal(spanSec);
      },
      fit() {
        const st = stateRef.current;
        st.follow = false;
        callbacksRef.current.onFollowChange(false);
        st.span = st.duration;
        st.viewStart = 0;
        st.dirty = true;
        callbacksRef.current.onZoomSpanChange(st.span);
      },
    }));

    // Reconstruir datos de onda cuando cambia pista o arrays 3-bandas
    useEffect(() => {
      const st = stateRef.current;
      const dur = Math.max(2, durationSec || 180);
      const safeBpm = Math.max(40, bpm || 128);
      const gridOff = Math.max(0, (firstBeatMs || 0) / 1000);
      const secs = buildStructure(dur, safeBpm, gridOff);

      st.duration = dur;
      st.bpm = safeBpm;
      st.gridOffset = gridOff;
      st.structure = secs;

      if (low && low.length > 10 && mid && mid.length === low.length && high && high.length === low.length) {
        st.wave = {
          low: new Float32Array(low),
          mid: new Float32Array(mid),
          high: new Float32Array(high),
          sr: low.length / dur,
        };
      } else if (peaks && peaks.length > 10) {
        const lArr = new Float32Array(peaks.length);
        const mArr = new Float32Array(peaks.length);
        const hArr = new Float32Array(peaks.length);
        for (let i = 0; i < peaks.length; i++) {
          const v = peaks[i] || 0;
          lArr[i] = v;
          mArr[i] = v * 0.78;
          hArr[i] = v * 0.52;
        }
        st.wave = { low: lArr, mid: mArr, high: hArr, sr: peaks.length / dur };
      } else {
        st.wave = generateFallback3Band(trackId, dur, safeBpm, gridOff, secs);
      }

      st.overviewCache = null;
      st.dirty = true;
    }, [trackId, durationSec, low, mid, high, peaks]);

    // Resetear zoom al cambiar de pista
    useEffect(() => {
      const st = stateRef.current;
      const dur = Math.max(2, durationSec || 180);
      st.span = Math.min(16, dur);
      st.viewStart = 0;
      st.dirty = true;
      callbacksRef.current.onZoomSpanChange(st.span);
    }, [trackId]);

    // Sincronizar BPM / Grid / Cues / Posición / Follow sin recrear onda
    useEffect(() => {
      const st = stateRef.current;
      st.bpm = Math.max(40, bpm || 128);
      st.gridOffset = Math.max(0, (firstBeatMs || 0) / 1000);
      st.structure = buildStructure(st.duration, st.bpm, st.gridOffset);
      st.dirty = true;
    }, [bpm, firstBeatMs]);

    useEffect(() => {
      const st = stateRef.current;
      if (!st.drag || st.drag.type !== "cue") {
        st.cues = cues.slice();
      }
      st.dirty = true;
    }, [cues]);

    useEffect(() => {
      const st = stateRef.current;
      st.position = positionSec;
      st.playing = playing;
      st.follow = follow;
      st.cueMode = cueMode;
      st.dirty = true;
    }, [positionSec, playing, follow, cueMode]);

    // Animación de barrido durante "Analizando frases..."
    useEffect(() => {
      if (!analyzing) {
        stateRef.current.scan = null;
        stateRef.current.dirty = true;
        return;
      }
      let raf = 0;
      const t0 = performance.now();
      const step = (now: number) => {
        stateRef.current.scan = ((now - t0) / 1100) % 1;
        stateRef.current.dirty = true;
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    }, [analyzing]);

    // Bucle de renderizado en Canvas + eventos de ratón/rueda
    useEffect(() => {
      const cv = mainRef.current;
      const ov = overviewRef.current;
      if (!cv || !ov) return;
      const ctx = cv.getContext("2d");
      const octx = ov.getContext("2d");
      if (!ctx || !octx) return;

      const resizeCanvases = () => {
        const dpr = window.devicePixelRatio || 1;
        for (const [el, context] of [
          [cv, ctx],
          [ov, octx],
        ] as const) {
          const w = el.clientWidth;
          const h = el.clientHeight;
          if (!w || !h) continue;
          el.width = Math.round(w * dpr);
          el.height = Math.round(h * dpr);
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        stateRef.current.overviewCache = null;
        stateRef.current.dirty = true;
      };

      const drawWaveColumns = (
        targetCtx: CanvasRenderingContext2D,
        w: number,
        top: number,
        bottom: number,
        t0: number,
        span: number
      ) => {
        const st = stateRef.current;
        const { low: lArr, mid: mArr, high: hArr, sr } = st.wave;
        if (!lArr.length) return;
        const C = WAVE.colors;
        const cy = (top + bottom) / 2;
        const amp = (bottom - top) / 2;
        const layers: [Float32Array, string, number][] = [
          [lArr, C.low, 0.98],
          [mArr, C.mid, 0.72],
          [hArr, C.high, 0.46],
        ];
        for (const [arr, color, scale] of layers) {
          targetCtx.fillStyle = color;
          targetCtx.beginPath();
          for (let x = 0; x < w; x += 1) {
            const ta = t0 + (x / w) * span;
            const tb = t0 + ((x + 1) / w) * span;
            if (tb < 0 || ta > st.duration) continue;
            const v = peakInRange(arr, ta * sr, tb * sr) * scale * amp;
            if (v < 0.5) continue;
            targetCtx.rect(x, cy - v, 1, v * 2);
          }
          targetCtx.fill();
        }
      };

      const drawMain = () => {
        const st = stateRef.current;
        const w = cv.clientWidth;
        const h = cv.clientHeight;
        if (!w || !h) return;
        const C = WAVE.colors;
        const top = WAVE.topGutter;
        const bottom = h - WAVE.bottomGutter;
        if (!st.follow) st.viewStart = clampStart(st.viewStart);
        const t0 = getStart();
        const span = st.span;
        const tToX = (t: number) => ((t - t0) / span) * w;
        const xToT = (x: number) => t0 + (x / w) * span;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = C.bg;
        ctx.fillRect(0, 0, w, h);

        // Franja de estructura (frases)
        for (const s of st.structure) {
          const x1 = tToX(s.start);
          const x2 = tToX(s.end);
          if (x2 < 0 || x1 > w) continue;
          const col = WAVE.sectionColors[s.type] || "#888888";
          ctx.fillStyle = `${col}33`;
          ctx.fillRect(x1, bottom + 3, x2 - x1 - 1, WAVE.bottomGutter - 6);
          ctx.fillStyle = col;
          ctx.fillRect(x1, bottom + 3, 2, WAVE.bottomGutter - 6);
          if (x2 - x1 > 46) {
            ctx.fillStyle = "rgba(255,255,255,0.75)";
            ctx.font = "600 9.5px Inter, sans-serif";
            ctx.fillText(s.name.toUpperCase(), Math.max(x1, 0) + 6, bottom + 12.5);
          }
        }

        // Beatgrid + numeración de compases
        const beat = 60 / st.bpm;
        const pxBeat = (w / span) * beat;
        let stepBeats = 1;
        if (pxBeat < 5) stepBeats = 4;
        if (pxBeat * 4 < 7) stepBeats = 16;
        if (pxBeat * 16 < 7) stepBeats = 64;
        let k = Math.max(0, Math.floor((t0 - st.gridOffset) / beat));
        k -= k % stepBeats;
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        for (; ; k += stepBeats) {
          const t = st.gridOffset + k * beat;
          if (t > t0 + span || t > st.duration) break;
          const x = Math.round(tToX(t)) + 0.5;
          if (x < -1) continue;
          const isBar = k % 4 === 0;
          const isPhrase = k % 64 === 0;
          ctx.strokeStyle = isPhrase ? C.phrase : isBar ? C.bar : C.beat;
          ctx.lineWidth = isPhrase ? 1.4 : 1;
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x, bottom);
          ctx.stroke();
          if (isBar && (pxBeat * 4 > 34 || (isPhrase && pxBeat * 64 > 34))) {
            ctx.fillStyle = C.barNum;
            ctx.fillText(String(k / 4 + 1), x + 3, top - 6);
          }
        }

        // Línea central + onda 3-bandas
        ctx.fillStyle = C.center;
        ctx.fillRect(0, (top + bottom) / 2, w, 1);
        drawWaveColumns(ctx, w, top + 4, bottom - 4, t0, span);

        // Hot Cues A–H
        st.cues.forEach((c, i) => {
          if (!c) return;
          const x = Math.round(tToX(c.time)) + 0.5;
          if (x < -24 || x > w + 4) return;
          ctx.strokeStyle = c.color;
          ctx.lineWidth = 1.5;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.moveTo(x, 2);
          ctx.lineTo(x, bottom);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.fillStyle = c.color;
          roundRectPath(ctx, x, 3, 17, 17, 4);
          ctx.fill();
          ctx.fillStyle = "#0a0a0a";
          ctx.font = "700 11px Inter, sans-serif";
          ctx.fillText("ABCDEFGH"[i] || "?", x + 4.5, 15.5);
          if (pxBeat > 3 && c.label) {
            ctx.fillStyle = "rgba(255,255,255,0.82)";
            ctx.font = "600 10px Inter, sans-serif";
            ctx.fillText(c.label, x + 22, 15.5);
          }
        });

        // Cursor hover con marca de tiempo
        if (st.hoverX != null && !st.drag) {
          const x = Math.round(st.hoverX) + 0.5;
          ctx.strokeStyle = C.hover;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x, bottom);
          ctx.stroke();
          ctx.setLineDash([]);
          const label = fmtHover(xToT(st.hoverX));
          ctx.font = '500 10px "JetBrains Mono", monospace';
          const tw = ctx.measureText(label).width + 10;
          const lx = Math.min(w - tw - 2, x + 6);
          ctx.fillStyle = "rgba(20,21,26,0.92)";
          roundRectPath(ctx, lx, bottom - 22, tw, 17, 5);
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.fillText(label, lx + 5, bottom - 10);
        }

        // Barrido de análisis
        if (st.scan != null) {
          const x = st.scan * w;
          const g = ctx.createLinearGradient(x - 120, 0, x, 0);
          g.addColorStop(0, "rgba(198,255,61,0)");
          g.addColorStop(1, "rgba(198,255,61,0.22)");
          ctx.fillStyle = g;
          ctx.fillRect(x - 120, 0, 120, h);
          ctx.fillStyle = "rgba(198,255,61,0.9)";
          ctx.fillRect(x - 1, 0, 2, h);
        }

        // Cabezal rojo o flecha fuera de pantalla
        const px = tToX(st.position);
        if (px >= 0 && px <= w) {
          ctx.fillStyle = C.playhead;
          ctx.shadowColor = C.playhead;
          ctx.shadowBlur = 10;
          ctx.fillRect(Math.round(px) - 1, 0, 2, h);
          ctx.shadowBlur = 0;
          ctx.beginPath();
          ctx.moveTo(px - 6, 0);
          ctx.lineTo(px + 6, 0);
          ctx.lineTo(px, 7);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(px - 6, h);
          ctx.lineTo(px + 6, h);
          ctx.lineTo(px, h - 7);
          ctx.fill();
        } else {
          const left = px < 0;
          const ax = left ? 10 : w - 10;
          const ay = h / 2;
          ctx.fillStyle = C.playhead;
          ctx.beginPath();
          if (left) {
            ctx.moveTo(ax - 6, ay);
            ctx.lineTo(ax + 4, ay - 8);
            ctx.lineTo(ax + 4, ay + 8);
          } else {
            ctx.moveTo(ax + 6, ay);
            ctx.lineTo(ax - 4, ay - 8);
            ctx.lineTo(ax - 4, ay + 8);
          }
          ctx.fill();
        }
      };

      const drawOverview = () => {
        const st = stateRef.current;
        const w = ov.clientWidth;
        const h = ov.clientHeight;
        if (!w || !h) return;
        const dur = st.duration;

        if (!st.overviewCache) {
          const dpr = window.devicePixelRatio || 1;
          const off = document.createElement("canvas");
          off.width = ov.width;
          off.height = ov.height;
          const o = off.getContext("2d");
          if (o) {
            o.setTransform(dpr, 0, 0, dpr, 0, 0);
            o.fillStyle = WAVE.colors.bg;
            o.fillRect(0, 0, w, h);
            drawWaveColumns(o, w, 3, h - 3, 0, dur);
            st.overviewCache = off;
          }
        }
        octx.clearRect(0, 0, w, h);
        if (st.overviewCache) {
          octx.drawImage(st.overviewCache, 0, 0, w, h);
        }

        // Región ya reproducida
        const px = (st.position / dur) * w;
        octx.fillStyle = "rgba(8,9,12,0.55)";
        octx.fillRect(0, 0, Math.max(0, px), h);

        // Rectángulo del viewport ampliado
        const vx = (getStart() / dur) * w;
        const vw = Math.max(3, (st.span / dur) * w);
        octx.fillStyle = "rgba(255,255,255,0.07)";
        octx.fillRect(vx, 0, vw, h);
        octx.strokeStyle = "rgba(255,255,255,0.55)";
        octx.lineWidth = 1;
        octx.strokeRect(vx + 0.5, 0.5, vw - 1, h - 1);

        // Marcas de Hot Cues
        st.cues.forEach((c) => {
          if (!c) return;
          const x = (c.time / dur) * w;
          octx.fillStyle = c.color;
          octx.fillRect(x - 0.5, 0, 1.5, h);
          octx.beginPath();
          octx.moveTo(x - 4, h);
          octx.lineTo(x + 4, h);
          octx.lineTo(x, h - 6);
          octx.fill();
        });

        // Cabezal
        octx.fillStyle = WAVE.colors.playhead;
        octx.fillRect(Math.round(px) - 1, 0, 2, h);
      };

      const cueAt = (x: number, y: number): number => {
        if (y > WAVE.topGutter + 2) return -1;
        const st = stateRef.current;
        const w = cv.clientWidth;
        const t0 = getStart();
        for (let i = st.cues.length - 1; i >= 0; i--) {
          const c = st.cues[i];
          if (!c) continue;
          const cx = ((c.time - t0) / st.span) * w;
          if (x >= cx - 2 && x <= cx + 18) return i;
        }
        return -1;
      };

      const getPos = (e: MouseEvent | WheelEvent, el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top, w: Math.max(1, r.width) };
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const st = stateRef.current;
        const { x, w } = getPos(e, cv);
        const f = Math.exp(e.deltaY * 0.0016);
        if (st.follow && st.playing) {
          setSpanInternal(st.span * f, 0.5);
          return;
        }
        const anchorT = getStart() + (x / w) * st.span;
        const nextSpan = Math.min(st.duration, Math.max(WAVE.minSpan, st.span * f));
        if (st.follow) {
          st.follow = false;
          callbacksRef.current.onFollowChange(false);
        }
        st.span = nextSpan;
        st.viewStart = clampStart(anchorT - (x / w) * nextSpan);
        callbacksRef.current.onZoomSpanChange(nextSpan);
        st.dirty = true;
      };

      const onMouseDownMain = (e: MouseEvent) => {
        if (e.button !== 0) return;
        const st = stateRef.current;
        const { x, y } = getPos(e, cv);
        const ci = cueAt(x, y);
        if (ci >= 0) {
          if (st.cueMode === "manual") {
            st.drag = { type: "cue", i: ci, moved: false };
            cv.classList.add("is-ew");
          } else {
            callbacksRef.current.onCueClick(ci);
          }
          return;
        }
        st.drag = { type: "pan", x0: e.clientX, start0: getStart(), moved: false };
        cv.classList.add("is-grabbing");
      };

      let ovDown = false;
      const ovSeek = (e: MouseEvent) => {
        const { x, w } = getPos(e, ov);
        const sec = Math.max(0, Math.min(1, x / w)) * stateRef.current.duration;
        callbacksRef.current.onSeek(sec);
      };

      const onMouseDownOv = (e: MouseEvent) => {
        if (e.button !== 0) return;
        ovDown = true;
        ovSeek(e);
      };

      const onWindowMove = (e: MouseEvent) => {
        const st = stateRef.current;
        if (ovDown) {
          ovSeek(e);
          return;
        }
        if (!st.drag) {
          if (e.target !== cv) return;
          const { x, y } = getPos(e, cv);
          st.hoverX = x;
          const ci = cueAt(x, y);
          cv.classList.toggle("is-pointer", ci >= 0 && st.cueMode !== "manual");
          cv.classList.toggle("is-ew", ci >= 0 && st.cueMode === "manual");
          st.dirty = true;
          return;
        }
        const w = Math.max(1, cv.clientWidth);
        if (st.drag.type === "pan") {
          const dx = e.clientX - st.drag.x0;
          if (Math.abs(dx) > 2) st.drag.moved = true;
          if (!st.drag.moved) return;
          if (st.follow) {
            st.follow = false;
            callbacksRef.current.onFollowChange(false);
          }
          st.viewStart = clampStart(st.drag.start0 - (dx / w) * st.span);
          st.hoverX = null;
        } else {
          const { x } = getPos(e, cv);
          const rawT = getStart() + (x / w) * st.span;
          const snapped = Math.min(
            st.duration,
            Math.max(0, callbacksRef.current.snap(rawT))
          );
          const prev = st.cues[st.drag.i];
          if (prev) {
            st.cues[st.drag.i] = { ...prev, time: snapped };
            st.drag.moved = true;
          }
        }
        st.dirty = true;
      };

      const onWindowUp = () => {
        ovDown = false;
        const st = stateRef.current;
        if (!st.drag) return;
        if (st.drag.type === "cue") {
          const idx = st.drag.i;
          const c = st.cues[idx];
          if (st.drag.moved && c) {
            callbacksRef.current.onCueMove(idx, c.time);
          } else {
            callbacksRef.current.onCueClick(idx);
          }
        }
        st.drag = null;
        cv.classList.remove("is-grabbing", "is-ew");
      };

      const onMouseLeave = () => {
        stateRef.current.hoverX = null;
        stateRef.current.dirty = true;
      };

      const onDblClick = (e: MouseEvent) => {
        const st = stateRef.current;
        const { x, w } = getPos(e, cv);
        const sec = Math.max(0, Math.min(st.duration, getStart() + (x / w) * st.span));
        callbacksRef.current.onSeek(sec);
      };

      resizeCanvases();
      const ro = new ResizeObserver(() => resizeCanvases());
      ro.observe(cv);
      ro.observe(ov);

      cv.addEventListener("wheel", onWheel, { passive: false });
      cv.addEventListener("mousedown", onMouseDownMain);
      cv.addEventListener("mouseleave", onMouseLeave);
      cv.addEventListener("dblclick", onDblClick);
      ov.addEventListener("mousedown", onMouseDownOv);
      window.addEventListener("mousemove", onWindowMove);
      window.addEventListener("mouseup", onWindowUp);

      let rafId = 0;
      const loop = () => {
        if (stateRef.current.dirty) {
          stateRef.current.dirty = false;
          drawMain();
          drawOverview();
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      return () => {
        cancelAnimationFrame(rafId);
        ro.disconnect();
        cv.removeEventListener("wheel", onWheel);
        cv.removeEventListener("mousedown", onMouseDownMain);
        cv.removeEventListener("mouseleave", onMouseLeave);
        cv.removeEventListener("dblclick", onDblClick);
        ov.removeEventListener("mousedown", onMouseDownOv);
        window.removeEventListener("mousemove", onWindowMove);
        window.removeEventListener("mouseup", onWindowUp);
      };
    }, []);

    return (
      <>
        {/* Vista general (pista completa · 52px) */}
        <div className="wave-wrap h-[52px] shrink-0 relative">
          <canvas
            ref={overviewRef}
            className="overview-canvas"
            style={{ visibility: loading ? "hidden" : "visible" }}
          />
          {loading && <div className="absolute inset-0 shimmer rounded-xl" />}
        </div>

        {/* Vista ampliada 3-bandas (zoom + arrastre + beatgrid + estructura + 8 cues) */}
        <div className="wave-wrap flex-1 min-h-[188px] relative">
          <canvas
            ref={mainRef}
            className="wave-canvas"
            style={{ visibility: loading ? "hidden" : "visible" }}
          />
          {loading && (
            <div className="absolute inset-0 shimmer rounded-xl flex flex-col items-center justify-center gap-2">
              <AudioWaveform className="w-7 h-7 text-[var(--accent)] animate-pulse" />
              <span className="text-[12.5px] text-zinc-300 font-medium">
                Cargando forma de onda 3-bandas y Beatgrid…
              </span>
            </div>
          )}
          {!follow && !loading && (
            <button
              type="button"
              onClick={() => onFollowChange(true)}
              className="absolute top-2 right-2 btn btn-white btn-sm !h-7 !px-3 !text-[11.5px]"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Volver al cabezal
            </button>
          )}
        </div>
      </>
    );
  }
);
