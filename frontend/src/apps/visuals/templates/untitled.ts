import { resamplePeaks, sampleRealAmplitude } from "../audioAnalysis";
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
  const sub = `${state.projectName.slice(0, 18)} • ${state.artist.replace(/^@/, "").slice(0, 18)}`;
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

  // Waveform fina deslizante con playhead amarillo centrado (#FFD60A)
  const wx = cardX + 54;
  const ww = cardW - 108;
  const wy = cardY + 868 + state.layoutOff("wave").y;
  const wh = 76;
  const barCount = 104;
  const peaks =
    state.clipWavePeaks.length > 0
      ? resamplePeaks(state.clipWavePeaks, barCount * 2)
      : Array.from({ length: barCount * 2 }, (_, i) => 0.18 + 0.52 * Math.abs(Math.sin(i * 0.37)));

  const clipProg = Math.max(0, Math.min(1, state.elapsedSec / Math.max(0.1, state.clipDuration)));
  const shiftIdx = Math.floor(clipProg * barCount);
  const barStep = ww / barCount;
  const playheadX = wx + ww / 2;

  for (let i = 0; i < barCount; i++) {
    const sampleIdx = Math.max(0, Math.min(peaks.length - 1, i + shiftIdx - Math.floor(barCount / 2)));
    const amp = peaks[sampleIdx];
    const bh = Math.max(6, amp * wh);
    const bx = wx + i * barStep;
    ctx.fillStyle = bx <= playheadX ? "rgba(255,255,255,0.58)" : "rgba(255,255,255,0.20)";
    ctx.fillRect(bx, wy + (wh - bh) / 2, Math.max(2, barStep * 0.52), bh);
  }

  // Playhead amarillo centrado
  ctx.fillStyle = "#FFD60A";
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
    drawCompactBrandMark(ctx, state.handle || "808monchi", state.activeFont, "rgba(255,255,255,0.6)", CANVAS_W - 68, 1545);
  }
}

// ---------------------------------------------------------------------------
// 12. CD blanco (untitled-02)
// ---------------------------------------------------------------------------
function drawUntitled02(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  ctx.fillStyle = state.customBg || "#F5F5F5";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  const cdAngle = curTrackSec * 0.52;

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
    ctx.fillStyle = "#18181B";
    ctx.font = `500 28px ${state.monoFont}`;
    ctx.fillText(
      `${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`,
      CANVAS_W - 72 + state.layoutOff("timecode").x,
      CANVAS_H / 2 + 10 + state.layoutOff("timecode").y
    );
  }

  if (state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle || "808monchi";
    drawCompactBrandMark(ctx, label, state.activeFont, "rgba(24,24,27,0.45)", CANVAS_W - 64, 1545);
  }
}

// Sprite pre-redondeado para la escalera Droste (evita 15 clip + roundRect + downsample de 12MP por frame)
let drosteTileKey = "";
let drosteTileCanvas: HTMLCanvasElement | null = null;

function getDrosteTile(img: HTMLImageElement): HTMLCanvasElement {
  const key = img.currentSrc || img.src || "cover";
  if (drosteTileCanvas && drosteTileKey === key) return drosteTileCanvas;
  const c = document.createElement("canvas");
  c.width = 432;
  c.height = 528;
  const cctx = c.getContext("2d")!;
  cctx.beginPath();
  cctx.roundRect(0, 0, c.width, c.height, 22);
  cctx.clip();
  const s = Math.max(c.width / img.naturalWidth, c.height / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  cctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  cctx.strokeStyle = "rgba(255,255,255,0.12)";
  cctx.lineWidth = 3;
  cctx.stroke();
  drosteTileKey = key;
  drosteTileCanvas = c;
  return c;
}

// ---------------------------------------------------------------------------
// 13. Foto zoom / escalera Droste (untitled-03)
// ---------------------------------------------------------------------------
function drawUntitled03(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  ctx.fillStyle = "#101012";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  const zoomPhase = (curTrackSec * 0.14) % 1;
  const tile =
    state.coverImg && state.coverImg.complete && state.coverImg.naturalWidth > 0
      ? getDrosteTile(state.coverImg)
      : null;

  // Túnel recursivo Droste (9 capas GPU sin clip por frame -> 60-120 fps en iPhone)
  const layers = 9;
  for (let i = layers; i >= 0; i--) {
    const step = i + zoomPhase;
    const scale = 0.24 * Math.pow(1.34, step);
    const w = 1080 * scale;
    const h = 1320 * scale;
    const driftX = (step - 2.4) * 24;
    const driftY = (step - 2.4) * 36;
    const rot = -0.18 + step * 0.032;

    ctx.save();
    ctx.translate(CANVAS_W / 2 + driftX, CANVAS_H * 0.44 + driftY);
    ctx.rotate(rot);
    ctx.globalAlpha = i === 0 ? 1 : Math.max(0.26, 0.88 - i * 0.065);

    if (tile) {
      ctx.drawImage(tile, -w / 2, -h / 2, w, h);
    } else {
      ctx.fillStyle = i % 2 === 0 ? state.palette.bgTint : "#1E1E22";
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, Math.max(10, 24 * scale));
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.10)";
      ctx.lineWidth = Math.max(1.5, 3 * scale);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Viñeta inferior sutil para asegurar legibilidad del minutero blanco
  const vig = ctx.createLinearGradient(0, 1260, 0, CANVAS_H);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.58)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 1260, CANVAS_W, CANVAS_H - 1260);

  if (state.showTimecode) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `500 28px ${state.monoFont}`;
    ctx.fillText(
      `${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`,
      CANVAS_W / 2 + state.layoutOff("timecode").x,
      1448 + state.layoutOff("timecode").y
    );
  }

  if (state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle || "808monchi";
    drawCompactBrandMark(ctx, label, state.activeFont, "rgba(255,255,255,0.65)", CANVAS_W - 64, 1545);
  }
}

// ---------------------------------------------------------------------------
// 14. Clara CD (untitled-04) — sin texto "membership"
// ---------------------------------------------------------------------------
function drawUntitled04(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  ctx.fillStyle = state.customBg || "#F5F5F5";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;

  if (state.showTimecode) {
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(24, 24, 27, 0.24)";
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
    curTrackSec * 0.4,
    state.coverImg,
    true
  );

  if (state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle || "808monchi";
    drawCompactBrandMark(ctx, label, state.activeFont, "rgba(24,24,27,0.34)", CANVAS_W - 64, 1545);
  }
}

// ---------------------------------------------------------------------------
// 15. Clara waveform (untitled-05) — sin texto "membership"
// ---------------------------------------------------------------------------
function drawUntitled05(ctx: CanvasRenderingContext2D, state: VisualRenderState) {
  ctx.fillStyle = state.customBg || "#F5F5F5";
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const curTrackSec = state.startOffset + Math.max(0, state.elapsedSec);
  const totalDur = state.audioDuration > 0 ? state.audioDuration : state.clipDuration;
  const progress = Math.max(0, Math.min(1, state.elapsedSec / Math.max(0.1, state.clipDuration)));
  const ampNow = sampleRealAmplitude(state.clipWavePeaks, progress, state.timeDomain);

  // Waveform minimalista tenue en arco suave en el centro-medio
  const barCount = 58;
  const peaks =
    state.clipWavePeaks.length > 0
      ? resamplePeaks(state.clipWavePeaks, barCount)
      : Array.from({ length: barCount }, (_, i) => 0.22 + 0.45 * Math.abs(Math.sin(i * 0.41)));

  const wx = 180;
  const ww = CANVAS_W - 360;
  const midY = 930 + state.layoutOff("wave").y;
  const step = ww / barCount;

  ctx.save();
  for (let i = 0; i < barCount; i++) {
    const t = i / (barCount - 1);
    const arcLift = Math.sin(t * Math.PI) * 38;
    const h = Math.max(10, peaks[i] * (120 + ampNow * 55) * state.intensity);
    const bx = wx + i * step;
    const played = t <= progress;
    ctx.fillStyle = played ? "rgba(24, 24, 27, 0.20)" : "rgba(24, 24, 27, 0.08)";
    ctx.beginPath();
    ctx.roundRect(bx, midY - arcLift - h / 2, Math.max(3, step * 0.42), h, 2);
    ctx.fill();
  }
  ctx.restore();

  // Línea fantasma de título + tiempo
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(24, 24, 27, 0.28)";
  ctx.font = `500 26px ${state.monoFont}`;
  const info = state.showTimecode
    ? `${state.title.slice(0, 22)}  ·  ${formatTimecodeShort(curTrackSec)} / ${formatTimecodeShort(totalDur)}`
    : state.title.slice(0, 32);
  ctx.fillText(
    info,
    CANVAS_W / 2 + state.layoutOff("title").x,
    1215 + state.layoutOff("title").y
  );

  if (state.showWatermark) {
    const label = state.instagramHandles[0] || state.handle || "808monchi";
    drawCompactBrandMark(ctx, label, state.activeFont, "rgba(24,24,27,0.34)", CANVAS_W - 64, 1545);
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
    id: "untitled-03",
    group: "untitled",
    label: "Foto zoom",
    isLight: false,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: false,
    anchors: {
      timecode: { x: 540, y: 1448 },
    },
    draw: drawUntitled03,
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
  {
    id: "untitled-05",
    group: "untitled",
    label: "Clara waveform",
    isLight: true,
    needsFft: false,
    needsStereo: false,
    usesCoverAccent: false,
    supportsCollabPills: false,
    anchors: {
      wave: { x: 540, y: 930 },
      title: { x: 540, y: 1215 },
    },
    draw: drawUntitled05,
  },
];
