import { hexToRgbString } from "../palette";
import {
  CANVAS_H,
  CANVAS_W,
  drawInstagramPills,
  formatTimecodeShort,
  type VisualRenderState,
  type VisualTemplateDef,
} from "./types";

const RIBBON_POINTS = 64;
const RIBBON_X = new Float32Array(RIBBON_POINTS);
const RIBBON_Y = new Float32Array(RIBBON_POINTS);

function drawVerticalRibbonWave(
  ctx: CanvasRenderingContext2D,
  samples: Float32Array,
  timeSec: number,
  strokeColor: string,
  haloColor: string | undefined,
  intensity: number,
  strokeScale: number,
  topY = 670,
  height = 700,
  centerOffsetX = 0
) {
  const centerX = CANVAS_W / 2 + centerOffsetX;
  const step = Math.max(1, Math.floor(samples.length / RIBBON_POINTS));

  for (let i = 0; i < RIBBON_POINTS; i++) {
    const progress = i / (RIBBON_POINTS - 1);
    const y = topY + progress * height;
    const envelope = (0.28 + Math.pow(progress, 1.15) * 0.92) * intensity;
    const edgeFade =
      Math.sin(Math.min(1, progress * 8) * (Math.PI / 2)) *
      Math.sin(Math.min(1, (1 - progress) * 10) * (Math.PI / 2));

    const sampleIdx = Math.min(samples.length - 1, i * step);
    const rawSample = samples[sampleIdx] || 0;
    const carrier = Math.sin(progress * Math.PI * 16 - timeSec * 7.5) * 0.12;
    RIBBON_X[i] = centerX + (rawSample * 240 + carrier * 95) * envelope * edgeFade;
    RIBBON_Y[i] = y;
  }

  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(RIBBON_X[0], RIBBON_Y[0]);
    for (let i = 1; i < RIBBON_POINTS - 1; i++) {
      const xc = (RIBBON_X[i] + RIBBON_X[i + 1]) / 2;
      const yc = (RIBBON_Y[i] + RIBBON_Y[i + 1]) / 2;
      ctx.quadraticCurveTo(RIBBON_X[i], RIBBON_Y[i], xc, yc);
    }
    ctx.lineTo(RIBBON_X[RIBBON_POINTS - 1], RIBBON_Y[RIBBON_POINTS - 1]);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (haloColor) {
    ctx.lineWidth = Math.round(34 * strokeScale);
    ctx.strokeStyle = haloColor;
    tracePath();
    ctx.stroke();
  }

  ctx.lineWidth = Math.round(18 * strokeScale);
  ctx.strokeStyle = strokeColor;
  tracePath();
  ctx.stroke();
  ctx.restore();
}

const RIBBON_ANCHORS = {
  handle: { x: 992, y: 138 },
  cover: { x: 540, y: 330 },
  title: { x: 540, y: 510 },
  timecode: { x: 540, y: 574 },
  wave: { x: 540, y: 685 },
};

function isHexDark(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return true;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 < 135;
}

function drawRibbonVariant(
  ctx: CanvasRenderingContext2D,
  state: VisualRenderState,
  variant: "light" | "dark" | "accent"
) {
  const {
    elapsedSec,
    startOffset,
    clipDuration,
    audioDuration,
    title,
    handle,
    instagramHandles,
    showLooseHandle,
    showTimecode,
    showCoverInWave,
    activeFont,
    coverImg,
    palette,
    customAccent,
    customBg,
    intensity,
    strokeScale,
    timeDomain,
    layoutOff,
  } = state;

  const isLight = variant === "light";
  const isAccent = variant === "accent";

  const cardColor = customBg
    ? customBg
    : isLight
      ? "#F5F5F7"
      : isAccent
        ? palette.bgTint
        : "#121215";

  const outerColor = isLight ? "#141416" : "#050507";
  const isDarkCard = customBg ? isHexDark(customBg) : !isLight;

  ctx.fillStyle = outerColor;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const pad = 28;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2, 54);
  ctx.fillStyle = cardColor;
  ctx.fill();

  // En la variante de color de portada añadimos un halo ambiental sutil
  // dentro de la tarjeta para dar profundidad manteniendo la estética exacta.
  if (isAccent && !customBg) {
    ctx.clip();
    const glow = ctx.createRadialGradient(
      CANVAS_W / 2,
      CANVAS_H * 0.52,
      40,
      CANVAS_W / 2,
      CANVAS_H * 0.52,
      780
    );
    glow.addColorStop(0, `rgba(${palette.glowRgb}, 0.14)`);
    glow.addColorStop(0.55, `rgba(${palette.glowRgb}, 0.04)`);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(pad, pad, CANVAS_W - pad * 2, CANVAS_H - pad * 2);

    ctx.strokeStyle = `rgba(${palette.glowRgb}, 0.18)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(pad + 1, pad + 1, CANVAS_W - pad * 2 - 2, CANVAS_H - pad * 2 - 2, 53);
    ctx.stroke();
  }
  ctx.restore();

  if (showLooseHandle && handle.trim()) {
    const rawTag = (handle || "").trim();
    const tagLabel =
      rawTag.startsWith("[") && rawTag.endsWith("]")
        ? rawTag
        : `[${rawTag.replace(/^@/, "")}]`;
    ctx.textAlign = "right";
    ctx.fillStyle = isAccent
      ? isDarkCard
        ? palette.textOnDark
        : palette.textOnLight
      : isDarkCard
        ? "#F5F5F7"
        : "#1D1D1F";
    ctx.font = `700 46px ${activeFont}`;
    ctx.fillText(
      tagLabel,
      CANVAS_W - 88 + layoutOff("handle").x,
      138 + layoutOff("handle").y
    );
  }

  if (showCoverInWave && coverImg) {
    const cs = 220;
    const cx = (CANVAS_W - cs) / 2 + layoutOff("cover").x;
    const cy = 220 + layoutOff("cover").y;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx, cy, cs, cs, 28);
    ctx.clip();
    ctx.drawImage(coverImg, cx, cy, cs, cs);
    ctx.restore();
  }

  ctx.textAlign = "center";
  ctx.fillStyle = isAccent
    ? isDarkCard
      ? palette.textOnDark
      : palette.textOnLight
    : isDarkCard
      ? "#8E8E93"
      : "#AEAEB2";
  ctx.font = `500 32px ${activeFont}`;
  ctx.fillText(
    title.slice(0, 32),
    CANVAS_W / 2 + layoutOff("title").x,
    (showCoverInWave && coverImg ? 520 : 510) + layoutOff("title").y
  );

  if (showTimecode) {
    const currentTotalSec = startOffset + Math.max(0, elapsedSec);
    const totalDurationSec = audioDuration > 0 ? audioDuration : clipDuration;
    ctx.textAlign = "center";
    ctx.fillStyle = isAccent
      ? isDarkCard
        ? `rgba(${palette.glowRgb}, 0.78)`
        : palette.textOnLight
      : isLight && !customBg
        ? "#AEAEB2"
        : "#6E6E73";
    ctx.font = `500 30px ${activeFont}`;
    ctx.fillText(
      `${formatTimecodeShort(currentTotalSec)} / ${formatTimecodeShort(totalDurationSec)}`,
      CANVAS_W / 2 + layoutOff("timecode").x,
      (showCoverInWave && coverImg ? 584 : 574) + layoutOff("timecode").y
    );
  }

  const waveStroke = isAccent
    ? isDarkCard
      ? palette.accent
      : palette.textOnLight
    : customAccent || (isLight ? "#DCDCE0" : "#E4E4E7");

  const haloColor = isAccent
    ? `rgba(${palette.glowRgb}, ${isDarkCard ? 0.22 : 0.14})`
    : isLight && !customAccent
      ? undefined
      : `rgba(${customAccent ? hexToRgbString(customAccent) : "255, 255, 255"}, 0.14)`;

  drawVerticalRibbonWave(
    ctx,
    timeDomain,
    elapsedSec,
    waveStroke,
    haloColor,
    intensity,
    strokeScale,
    (showCoverInWave && coverImg ? 690 : 670) + layoutOff("wave").y,
    showCoverInWave && coverImg ? 670 : 700,
    layoutOff("wave").x
  );

  drawInstagramPills(
    ctx,
    instagramHandles,
    activeFont,
    isLight && !isDarkCard,
    1525
  );
}

export const RIBBON_TEMPLATES: VisualTemplateDef[] = [
  {
    id: "untitled-light",
    group: "ribbon",
    label: "Onda Claro",
    isLight: true,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: true,
    supportsCoverToggle: true,
    anchors: RIBBON_ANCHORS,
    draw: (ctx, state) => drawRibbonVariant(ctx, state, "light"),
  },
  {
    id: "untitled-dark",
    group: "ribbon",
    label: "Onda Oscuro",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: true,
    supportsCoverToggle: true,
    anchors: RIBBON_ANCHORS,
    draw: (ctx, state) => drawRibbonVariant(ctx, state, "dark"),
  },
  {
    id: "untitled-accent",
    group: "ribbon",
    label: "Onda Portada",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: true,
    supportsCollabPills: true,
    supportsCoverToggle: true,
    anchors: RIBBON_ANCHORS,
    draw: (ctx, state) => drawRibbonVariant(ctx, state, "accent"),
  },
];
