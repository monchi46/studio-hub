import { resamplePeaks } from "../audioAnalysis";
import {
  CANVAS_H,
  CANVAS_W,
  drawCompactBrandMark,
  drawInstagramPills,
  formatTimecodeShort,
  type VisualRenderState,
  type VisualTemplateDef,
} from "./types";

function drawCoverIntoCircle(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  cx: number,
  cy: number,
  r: number,
  rotationRad: number,
  alpha = 1
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  ctx.translate(cx, cy);
  ctx.rotate(rotationRad);

  if (img && img.complete && img.naturalWidth > 0) {
    const scale = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  } else {
    const grad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r);
    grad.addColorStop(0, "#3A3A40");
    grad.addColorStop(0.55, "#232327");
    grad.addColorStop(1, "#141417");
    ctx.fillStyle = grad;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    // Marca de orientación para que el giro ligado al scrub se perciba incluso sin portada
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillRect(-10, -r * 0.78, 20, r * 0.34);
  }
  ctx.restore();
}

// Caché de sprites offscreen del CD iridiscente (evita 7 gradientes radiales + 15 arcos + clip por frame)
const CD_SPRITE_CACHE = new Map<string, HTMLCanvasElement>();
const CD_SPRITE_SIZE = 720;

function getCdSprite(coverImg: HTMLImageElement | null, ghostMode: boolean): HTMLCanvasElement {
  const key = `${ghostMode ? "ghost" : "solid"}|${coverImg?.currentSrc || coverImg?.src || "none"}`;
  const existing = CD_SPRITE_CACHE.get(key);
  if (existing) return existing;

  const sprite = document.createElement("canvas");
  sprite.width = CD_SPRITE_SIZE;
  sprite.height = CD_SPRITE_SIZE;
  const sctx = sprite.getContext("2d")!;
  const half = CD_SPRITE_SIZE / 2;
  const outerR = half - 4;
  const innerRingR = outerR * 0.31;
  const holeR = outerR * 0.165;

  sctx.save();
  sctx.beginPath();
  sctx.arc(half, half, outerR, 0, Math.PI * 2, false);
  sctx.arc(half, half, holeR, 0, Math.PI * 2, true);
  sctx.clip("evenodd");

  const baseGrad = sctx.createRadialGradient(half, half, holeR, half, half, outerR);
  if (ghostMode) {
    baseGrad.addColorStop(0, "rgba(235, 235, 240, 0.55)");
    baseGrad.addColorStop(0.5, "rgba(218, 218, 224, 0.42)");
    baseGrad.addColorStop(1, "rgba(205, 205, 214, 0.35)");
  } else {
    baseGrad.addColorStop(0, "#E4E4EA");
    baseGrad.addColorStop(0.42, "#C7C3D4");
    baseGrad.addColorStop(0.76, "#A69EC0");
    baseGrad.addColorStop(1, "#7B7496");
  }
  sctx.fillStyle = baseGrad;
  sctx.fillRect(0, 0, CD_SPRITE_SIZE, CD_SPRITE_SIZE);

  if (coverImg && coverImg.complete && coverImg.naturalWidth > 0) {
    drawCoverIntoCircle(sctx, coverImg, half, half, outerR, 0, ghostMode ? 0.24 : 0.42);
  }

  sctx.save();
  sctx.translate(half, half);
  const rays: { ang: number; spread: number; color: string }[] = [
    { ang: -0.65, spread: 0.42, color: ghostMode ? "rgba(180,220,255,0.18)" : "rgba(120,225,255,0.46)" },
    { ang: -0.25, spread: 0.36, color: ghostMode ? "rgba(255,235,160,0.18)" : "rgba(255,230,110,0.48)" },
    { ang: 0.12, spread: 0.38, color: ghostMode ? "rgba(245,175,230,0.16)" : "rgba(235,130,220,0.42)" },
    { ang: 0.52, spread: 0.34, color: ghostMode ? "rgba(165,245,210,0.16)" : "rgba(125,240,185,0.38)" },
    { ang: Math.PI - 0.5, spread: 0.42, color: ghostMode ? "rgba(180,220,255,0.16)" : "rgba(130,210,255,0.40)" },
    { ang: Math.PI - 0.1, spread: 0.36, color: ghostMode ? "rgba(255,220,150,0.16)" : "rgba(255,215,105,0.42)" },
    { ang: Math.PI + 0.3, spread: 0.34, color: ghostMode ? "rgba(230,165,245,0.14)" : "rgba(220,130,245,0.36)" },
  ];
  for (const ray of rays) {
    sctx.beginPath();
    sctx.moveTo(0, 0);
    sctx.arc(0, 0, outerR, ray.ang - ray.spread / 2, ray.ang + ray.spread / 2);
    sctx.closePath();
    const rg = sctx.createRadialGradient(0, 0, innerRingR, 0, 0, outerR);
    rg.addColorStop(0, "rgba(255,255,255,0)");
    rg.addColorStop(0.55, ray.color);
    rg.addColorStop(1, "rgba(255,255,255,0)");
    sctx.fillStyle = rg;
    sctx.fill();
  }

  sctx.beginPath();
  sctx.moveTo(0, 0);
  sctx.arc(0, 0, outerR, -0.06, 0.08);
  sctx.closePath();
  sctx.fillStyle = ghostMode ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.42)";
  sctx.fill();
  sctx.restore();

  sctx.strokeStyle = ghostMode ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.14)";
  sctx.lineWidth = 1.2;
  for (let r = innerRingR + 24; r < outerR; r += 26) {
    sctx.beginPath();
    sctx.arc(half, half, r, 0, Math.PI * 2);
    sctx.stroke();
  }

  sctx.beginPath();
  sctx.arc(half, half, innerRingR, 0, Math.PI * 2);
  sctx.arc(half, half, holeR, 0, Math.PI * 2, true);
  sctx.fillStyle = ghostMode ? "rgba(255,255,255,0.58)" : "rgba(242,242,247,0.72)";
  sctx.fill("evenodd");

  sctx.beginPath();
  sctx.arc(half, half, innerRingR, 0, Math.PI * 2);
  sctx.strokeStyle = ghostMode ? "rgba(0,0,0,0.06)" : "rgba(0,0,0,0.18)";
  sctx.lineWidth = 2;
  sctx.stroke();

  sctx.beginPath();
  sctx.arc(half, half, outerR - 1, 0, Math.PI * 2);
  sctx.strokeStyle = ghostMode ? "rgba(0,0,0,0.05)" : "rgba(0,0,0,0.22)";
  sctx.lineWidth = 2.5;
  sctx.stroke();
  sctx.restore();

  if (CD_SPRITE_CACHE.size > 6) {
    const first = CD_SPRITE_CACHE.keys().next().value;
    if (first) CD_SPRITE_CACHE.delete(first);
  }
  CD_SPRITE_CACHE.set(key, sprite);
  return sprite;
}

/** Dibuja un disco CD iridiscente rotando un sprite pre-renderizado en GPU (< 0.4 ms/frame). */
function drawIridescentCd(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  rotationRad: number,
  coverImg: HTMLImageElement | null,
  ghostMode: boolean
) {
  const sprite = getCdSprite(coverImg, ghostMode);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotationRad);
  ctx.drawImage(sprite, -outerR, -outerR, outerR * 2, outerR * 2);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 11. Player círculo (untitled-01) — vinilo girando ESTRICTAMENTE ligado a posición
// ---------------------------------------------------------------------------
function drawUntitled01(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // Tarjeta interior gris #1E1E1E (en zona segura, sin pisar cabecera/footer IG)
  const cardX = 64;
  const cardY = 264;
  const cardW = CANVAS_W - 128;
  const cardH = 1216;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 36);
  ctx.fillStyle = state.customBg || "#1E1E1E";
  ctx.fill();
  ctx.restore();

  // Título blanco + proyecto • artista gris
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 34px ${state.activeFont}`;
  ctx.fillText(
    state.title.slice(0, 32),
    CANVAS_W / 2 + state.layoutOff("title").x,
    cardY + 94 + state.layoutOff("title").y
  );

  ctx.fillStyle = "#8E8E93";
  ctx.font = `400 26px ${state.activeFont}`;
  const artistPart = state.artist.replace(/^@/, "").slice(0, 18);
  const sub = artistPart
    ? `${state.projectName.slice(0, 18)} • ${artistPart}`
    : state.projectName.slice(0, 18);
  ctx.fillText(
    sub,
    CANVAS_W / 2 + state.layoutOff("title").x,
    cardY + 136 + state.layoutOff("title").y
  );

  // Cover circular (~56% ancho = 600px diámetro) girando ligado a la posición absoluta del tema
  // Recto en 0:00, boca abajo (~180 deg) a mitad/0:33: gira con el scrub, NUNCA con reloj libre
  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  // ~180° cada 30 segundos (y vuelve a 0° exacto en 0:00)
  const vinylAngle = (curTrackSec / 30) * Math.PI;
  const discCx = CANVAS_W / 2 + state.layoutOff("cover").x;
  const discCy = cardY + 478 + state.layoutOff("cover").y;
  const discR = 294;

  drawCoverIntoCircle(ctx, state.coverImg, discCx, discCy, discR, vinylAngle, 1);

  ctx.save();
  ctx.beginPath();
  ctx.arc(discCx, discCy, discR, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // Waveform fina deslizante con playhead centrado (amarillo por defecto o acento manual)
  const wx = cardX + 54;
  const ww = cardW - 108;
  const wy = cardY + 868 + state.layoutOff("wave").y;
  const wh = Math.round(76 * Math.max(0.55, Math.min(1.45, state.intensity)));
  const barCount = 104;
  const peaks =
    state.clipWavePeaks.length > 0
      ? resamplePeaks(state.clipWavePeaks, barCount * 2)
      : Array.from({ length: barCount * 2 }, (_, i) => 0.18 + 0.52 * Math.abs(Math.sin(i * 0.37)));

  const clipProg = Math.max(0, Math.min(1, state.elapsedSec / Math.max(0.1, state.clipDuration)));
  const shiftIdx = Math.floor(clipProg * barCount);
  const barStep = ww / barCount;
  const playheadX = wx + ww / 2;
  const playedColor = state.customAccent ? state.palette.accent : "rgba(255,255,255,0.58)";
  const playheadColor = state.customAccent ? state.palette.accent : "#FFD60A";

  for (let i = 0; i < barCount; i++) {
    const sampleIdx = Math.max(0, Math.min(peaks.length - 1, i + shiftIdx - Math.floor(barCount / 2)));
    const amp = peaks[sampleIdx];
    const bh = Math.max(6, amp * wh);
    const bx = wx + i * barStep;
    ctx.fillStyle = bx <= playheadX ? playedColor : "rgba(255,255,255,0.20)";
    ctx.fillRect(bx, wy + (wh - bh) / 2, Math.max(2, barStep * 0.52 * state.strokeScale), bh);
  }

  // Playhead centrado
  ctx.fillStyle = playheadColor;
  ctx.beginPath();
  ctx.roundRect(playheadX - 2.5, wy - 6, 5, wh + 12, 3);
  ctx.fill();

  // Contador actual / total
  if (state.showTimecode) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#A1A1AA";
    ctx.font = `500 24px ${state.monoFont}`;
    ctx.fillText(
      `${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`,
      CANVAS_W / 2 + state.layoutOff("timecode").x,
      cardY + 992 + state.layoutOff("timecode").y
    );
  }

  // Fila de 5 controles blancos: compartir · ⏮ · ⏸ · ⏭ · repetir
  const ctrlY = cardY + 1102 + state.layoutOff("controls").y;
  const xs = [cardX + 105, cardX + 275, CANVAS_W / 2, cardX + cardW - 275, cardX + cardW - 105];
  ctx.save();
  ctx.strokeStyle = "#FFFFFF";
  ctx.fillStyle = "#FFFFFF";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // 1) Share icon (caja + flecha arriba)
  {
    const sx = xs[0];
    ctx.beginPath();
    ctx.roundRect(sx - 15, ctrlY - 6, 30, 26, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx, ctrlY + 6);
    ctx.lineTo(sx, ctrlY - 22);
    ctx.moveTo(sx - 9, ctrlY - 13);
    ctx.lineTo(sx, ctrlY - 22);
    ctx.lineTo(sx + 9, ctrlY - 13);
    ctx.stroke();
  }
  // 2) Prev ⏮
  {
    const px = xs[1];
    ctx.beginPath();
    ctx.moveTo(px - 22, ctrlY);
    ctx.lineTo(px, ctrlY - 17);
    ctx.lineTo(px, ctrlY + 17);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(px, ctrlY);
    ctx.lineTo(px + 22, ctrlY - 17);
    ctx.lineTo(px + 22, ctrlY + 17);
    ctx.closePath();
    ctx.fill();
  }
  // 3) Pause ⏸
  {
    const px = xs[2];
    ctx.beginPath();
    ctx.roundRect(px - 17, ctrlY - 24, 12, 48, 3);
    ctx.roundRect(px + 5, ctrlY - 24, 12, 48, 3);
    ctx.fill();
  }
  // 4) Next ⏭
  {
    const nx = xs[3];
    ctx.beginPath();
    ctx.moveTo(nx + 22, ctrlY);
    ctx.lineTo(nx, ctrlY - 17);
    ctx.lineTo(nx, ctrlY + 17);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(nx, ctrlY);
    ctx.lineTo(nx - 22, ctrlY - 17);
    ctx.lineTo(nx - 22, ctrlY + 17);
    ctx.closePath();
    ctx.fill();
  }
  // 5) Repeat icon
  {
    const rx = xs[4];
    ctx.beginPath();
    ctx.moveTo(rx - 16, ctrlY - 9);
    ctx.lineTo(rx + 14, ctrlY - 9);
    ctx.lineTo(rx + 14, ctrlY - 2);
    ctx.moveTo(rx + 8, ctrlY - 15);
    ctx.lineTo(rx + 15, ctrlY - 9);
    ctx.lineTo(rx + 8, ctrlY - 3);
    ctx.moveTo(rx + 16, ctrlY + 9);
    ctx.lineTo(rx - 14, ctrlY + 9);
    ctx.lineTo(rx - 14, ctrlY + 2);
    ctx.moveTo(rx - 8, ctrlY + 15);
    ctx.lineTo(rx - 15, ctrlY + 9);
    ctx.lineTo(rx - 8, ctrlY + 3);
    ctx.stroke();
  }
  ctx.restore();

  // Marca propia (pastillas IG o 808monchi diminuto en zona segura)
  if (state.instagramHandles.length > 0) {
    drawInstagramPills(ctx, state.instagramHandles, state.activeFont, false, 1534);
  } else if (state.showWatermark) {
    drawCompactBrandMark(ctx, state.handle, state.activeFont, "rgba(255,255,255,0.6)", CANVAS_W - 68, 1545);
  }
}

function isHexDark(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 < 135;
}

// ---------------------------------------------------------------------------
// 2. CD blanco (untitled-02)
// ---------------------------------------------------------------------------
function drawUntitled02(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#F5F5F5";
  const darkBg = state.customBg ? isHexDark(state.customBg) : false;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  const cdAngle = curTrackSec * 0.52 * state.intensity;

  // CD gigante cortado por el borde izquierdo (centro exacto en X = 0)
  drawIridescentCd(
    ctx,
    0 + state.layoutOff("cover").x,
    CANVAS_H / 2 + state.layoutOff("cover").y,
    680,
    cdAngle,
    state.coverImg,
    false
  );

  if (state.showTimecode) {
    ctx.textAlign = "right";
    ctx.fillStyle = state.customAccent
      ? darkBg
        ? state.palette.textOnDark
        : state.palette.textOnLight
      : darkBg
        ? "#F4F4F5"
        : "#18181B";
    ctx.font = `500 28px ${state.monoFont}`;
    ctx.fillText(
      `${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`,
      CANVAS_W - 72 + state.layoutOff("timecode").x,
      CANVAS_H / 2 + 10 + state.layoutOff("timecode").y
    );
  }

  if (state.instagramHandles.length > 0 || state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle;
    const markColor = state.customAccent
      ? `rgba(${state.palette.glowRgb}, 0.72)`
      : darkBg
        ? "rgba(244,244,245,0.52)"
        : "rgba(24,24,27,0.45)";
    drawCompactBrandMark(ctx, label, state.activeFont, markColor, CANVAS_W - 64, 1545);
  }
}

// ---------------------------------------------------------------------------
// 3. Clara CD (untitled-04) — sin texto "membership"
// ---------------------------------------------------------------------------
function drawUntitled04(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  const bg = state.customBg || "#F5F5F5";
  const darkBg = state.customBg ? isHexDark(state.customBg) : false;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;

  if (state.showTimecode) {
    ctx.textAlign = "center";
    ctx.fillStyle = state.customAccent
      ? `rgba(${state.palette.glowRgb}, 0.65)`
      : darkBg
        ? "rgba(244, 244, 245, 0.38)"
        : "rgba(24, 24, 27, 0.24)";
    ctx.font = `500 28px ${state.monoFont}`;
    ctx.fillText(
      `${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`,
      CANVAS_W / 2 + state.layoutOff("timecode").x,
      680 + state.layoutOff("timecode").y
    );
  }

  // CD grande desvanecido emergiendo desde la mitad inferior
  drawIridescentCd(
    ctx,
    CANVAS_W / 2 + state.layoutOff("cover").x,
    1440 + state.layoutOff("cover").y,
    635,
    curTrackSec * 0.4 * state.intensity,
    state.coverImg,
    true
  );

  if (state.instagramHandles.length > 0 || state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle;
    const markColor = state.customAccent
      ? `rgba(${state.palette.glowRgb}, 0.68)`
      : darkBg
        ? "rgba(244,244,245,0.44)"
        : "rgba(24,24,27,0.34)";
    drawCompactBrandMark(ctx, label, state.activeFont, markColor, CANVAS_W - 64, 1545);
  }
}

export const UNTITLED_TEMPLATES: VisualTemplateDef[] = [
  {
    id: "untitled-01",
    group: "untitled",
    label: "Player círculo",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: true,
    anchors: {
      title: { x: 540, y: 358 },
      cover: { x: 540, y: 742 },
      wave: { x: 540, y: 1170 },
      timecode: { x: 540, y: 1256 },
      controls: { x: 540, y: 1366 },
    },
    draw: drawUntitled01,
  },
  {
    id: "untitled-02",
    group: "untitled",
    label: "CD blanco",
    isLight: true,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: false,
    anchors: {
      cover: { x: 0, y: 960 },
      timecode: { x: 960, y: 960 },
    },
    draw: drawUntitled02,
  },
  {
    id: "untitled-04",
    group: "untitled",
    label: "Clara CD",
    isLight: true,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: false,
    anchors: {
      timecode: { x: 540, y: 680 },
      cover: { x: 540, y: 1440 },
    },
    draw: drawUntitled04,
  },
];
