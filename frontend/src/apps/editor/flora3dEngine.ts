/**
 * Motor Flora 3D integrada en la escena (nube de puntos 3D + ramas procedurales).
 *
 * En lugar de pegar ramas 2D desde los bordes, construye un árbol 3D real anclado
 * al suelo de la escena y lo integra con el vídeo mediante:
 *  - Oclusión real por mapa de profundidad (Z-buffer contra Depth Anything V2)
 *  - Sombra de contacto suave en el suelo orientada según la luz dominante
 *  - Color, luminancia y niebla atmosférica casados con la escena
 *  - Grano de película estimado del propio vídeo aplicado encima de la capa 3D
 *  - Cajitas de tracking opcionales alrededor de clusters 3D activos
 */

import type { PrecomputedDepthStrip } from "./heavyEffectsEngine";

export interface Flora3DOptions {
  timeSec: number;
  clipRelSec: number;
  bpm: number;
  anchorX: number; // 0..100 (%)
  anchorY: number; // 0..100 (%)
  depthZ: number; // 0..100 (0=lejos, 100=cerca)
  size: number; // 20..180 (%)
  growthSpeed: number; // 0..100
  density: number; // 15..100 (%)
  color: string;
  trackingBoxes: boolean;
  depthStrip?: PrecomputedDepthStrip;
  srcTimeSec?: number;
  drawRect?: { dx: number; dy: number; dw: number; dh: number };
}

interface BranchSeg3D {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  thickness: number;
  gen: number; // 0=trunk, 1..4=sub-branches
  order: number; // 0..1 growth order
}

interface LeafPoint3D {
  x: number;
  y: number;
  z: number;
  size: number;
  shade: number;
  order: number; // 0..1 growth order
  clusterId: number;
}

interface CachedTree3D {
  densityKey: number;
  branches: BranchSeg3D[];
  leaves: LeafPoint3D[];
}

interface SceneLightEstimate {
  r: number;
  g: number;
  b: number;
  luma: number;
  lightDirX: number; // -1..1
  grainSigma: number; // 0..1
}

let cachedTree: CachedTree3D | null = null;
let sceneSampleCanvas: HTMLCanvasElement | null = null;
let floraLayerCanvas: HTMLCanvasElement | null = null;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 184,
      parseInt(clean[1] + clean[1], 16) || 255,
      parseInt(clean[2] + clean[2], 16) || 122,
    ];
  }
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return [184, 255, 122];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function getOrBuildTree3D(density: number): CachedTree3D {
  const densityKey = Math.max(15, Math.min(100, Math.round(density / 5) * 5));
  if (cachedTree && cachedTree.densityKey === densityKey) return cachedTree;

  const rng = mulberry32(42197 + densityKey * 13);
  const branches: BranchSeg3D[] = [];
  const leaves: LeafPoint3D[] = [];
  let clusterCounter = 0;

  const maxDepth = densityKey >= 70 ? 4 : 3;
  const leafFactor = 0.45 + (densityKey / 100) * 1.15;

  function growBranch(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    len: number,
    thickness: number,
    gen: number,
    startOrder: number
  ) {
    const segs = gen === 0 ? 5 : 3;
    let cx = x;
    let cy = y;
    let cz = z;
    let dx = dirX;
    let dy = dirY;
    let dz = dirZ;

    for (let s = 0; s < segs; s++) {
      const stepLen = len / segs;
      dx += (rng() - 0.5) * (gen === 0 ? 0.14 : 0.34);
      dz += (rng() - 0.5) * (gen === 0 ? 0.14 : 0.34);
      dy += gen === 0 ? -0.04 : (rng() - 0.42) * 0.2;
      const mag = Math.hypot(dx, dy, dz) || 1;
      dx /= mag;
      dy /= mag;
      dz /= mag;

      const nx = cx + dx * stepLen;
      const ny = cy + dy * stepLen;
      const nz = cz + dz * stepLen;
      const order = Math.min(1, startOrder + ((s + 1) / segs) * (0.22 / (gen + 1)));

      branches.push({
        x0: cx,
        y0: cy,
        z0: cz,
        x1: nx,
        y1: ny,
        z1: nz,
        thickness: thickness * (1 - (s / segs) * 0.25),
        gen,
        order,
      });

      cx = nx;
      cy = ny;
      cz = nz;
    }

    if (gen >= maxDepth - 1) {
      const cid = clusterCounter++;
      const count = Math.round((14 + rng() * 14) * leafFactor);
      const spread = 0.08 + (maxDepth - gen) * 0.05;
      for (let i = 0; i < count; i++) {
        const theta = rng() * Math.PI * 2;
        const phi = Math.acos(2 * rng() - 1);
        const rad = Math.pow(rng(), 0.55) * spread;
        leaves.push({
          x: cx + Math.sin(phi) * Math.cos(theta) * rad,
          y: cy + Math.cos(phi) * rad * 0.72,
          z: cz + Math.sin(phi) * Math.sin(theta) * rad,
          size: 0.7 + rng() * 1.4,
          shade: 0.55 + rng() * 0.45,
          order: Math.min(1, startOrder + 0.18 + rng() * 0.22),
          clusterId: cid,
        });
      }
    }

    if (gen < maxDepth) {
      const childCount = gen === 0 ? 4 : gen === 1 ? 3 : 2;
      for (let c = 0; c < childCount; c++) {
        const azimuth = (c / childCount) * Math.PI * 2 + (rng() - 0.5) * 0.9;
        const spreadAngle = 0.42 + rng() * 0.36;
        const ndx = dx * 0.55 + Math.cos(azimuth) * spreadAngle;
        const ndy = Math.min(-0.18, dy * 0.72 - 0.12 + (rng() - 0.5) * 0.22);
        const ndz = dz * 0.55 + Math.sin(azimuth) * spreadAngle;
        const mag = Math.hypot(ndx, ndy, ndz) || 1;
        growBranch(
          cx,
          cy,
          cz,
          ndx / mag,
          ndy / mag,
          ndz / mag,
          len * (0.64 + rng() * 0.14),
          thickness * 0.62,
          gen + 1,
          Math.min(0.88, startOrder + 0.2 + c * 0.03)
        );
      }
    }
  }

  // Tronco principal creciendo hacia arriba (-Y en espacio de pantalla)
  growBranch(0, 0, 0, 0, -1, 0, 0.34, 1.0, 0, 0);

  cachedTree = { densityKey, branches, leaves };
  return cachedTree;
}

function estimateSceneLighting(ctx: CanvasRenderingContext2D): SceneLightEstimate {
  if (!sceneSampleCanvas) {
    sceneSampleCanvas = document.createElement("canvas");
    sceneSampleCanvas.width = 48;
    sceneSampleCanvas.height = 48;
  }
  const sctx = sceneSampleCanvas.getContext("2d", { willReadFrequently: true })!;
  sctx.drawImage(ctx.canvas, 0, 0, 48, 48);
  const data = sctx.getImageData(0, 0, 48, 48).data;

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let leftLuma = 0;
  let rightLuma = 0;
  let noiseSum = 0;
  let noiseCount = 0;

  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const i = (y * 48 + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      rSum += r;
      gSum += g;
      bSum += b;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (x < 24) leftLuma += luma;
      else rightLuma += luma;
      if (x > 0 && x < 47 && y > 0 && y < 47) {
        const iL = i - 4;
        const iR = i + 4;
        const lL = 0.299 * data[iL] + 0.587 * data[iL + 1] + 0.114 * data[iL + 2];
        const lR = 0.299 * data[iR] + 0.587 * data[iR + 1] + 0.114 * data[iR + 2];
        noiseSum += Math.abs(luma * 2 - lL - lR);
        noiseCount++;
      }
    }
  }

  const total = 48 * 48;
  const avgR = rSum / total;
  const avgG = gSum / total;
  const avgB = bSum / total;
  const avgLuma = (0.299 * avgR + 0.587 * avgG + 0.114 * avgB) / 255;
  const lightDirX = Math.max(-1, Math.min(1, (rightLuma - leftLuma) / Math.max(1, rightLuma + leftLuma) * 3.5));
  const grainSigma = Math.min(1, Math.max(0.06, (noiseSum / Math.max(1, noiseCount)) / 28));

  return { r: avgR, g: avgG, b: avgB, luma: avgLuma, lightDirX, grainSigma };
}

function sampleDepthNormalized(
  strip: PrecomputedDepthStrip,
  srcTimeSec: number,
  drawRect: { dx: number; dy: number; dw: number; dh: number },
  sx: number,
  sy: number
): number | null {
  if (!strip.frames.length || drawRect.dw <= 0 || drawRect.dh <= 0) return null;
  const idx = Math.min(
    strip.frames.length - 1,
    Math.max(0, Math.round((srcTimeSec / Math.max(0.01, strip.duration)) * (strip.frames.length - 1)))
  );
  const f = strip.frames[idx];
  if (!f) return null;
  const u = (sx - drawRect.dx) / drawRect.dw;
  const v = (sy - drawRect.dy) / drawRect.dh;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  const px = Math.min(f.width - 1, Math.max(0, Math.round(u * (f.width - 1))));
  const py = Math.min(f.height - 1, Math.max(0, Math.round(v * (f.height - 1))));
  return f.data[py * f.width + px]; // 0 = lejos, 1 = cerca (Depth Anything V2)
}

/**
 * Renderiza el árbol 3D procedural integrado en la escena del vídeo.
 */
export function applyFlora3DEffect(ctx: CanvasRenderingContext2D, opts: Flora3DOptions): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  if (w < 16 || h < 16) return;

  if (!floraLayerCanvas) floraLayerCanvas = document.createElement("canvas");
  if (floraLayerCanvas.width !== w || floraLayerCanvas.height !== h) {
    floraLayerCanvas.width = w;
    floraLayerCanvas.height = h;
  }
  const fctx = floraLayerCanvas.getContext("2d")!;
  fctx.clearRect(0, 0, w, h);

  const scene = estimateSceneLighting(ctx);
  const tree = getOrBuildTree3D(opts.density);
  const [userR, userG, userB] = hexToRgb(opts.color);

  // Casar color del árbol con la luz y tinte ambiental de la escena (evita look "pegatina")
  const sceneMix = 0.28;
  const lumaScale = 0.55 + scene.luma * 0.72;
  const baseR = Math.min(255, Math.round((userR * (1 - sceneMix) + scene.r * sceneMix) * lumaScale));
  const baseG = Math.min(255, Math.round((userG * (1 - sceneMix) + scene.g * sceneMix) * lumaScale));
  const baseB = Math.min(255, Math.round((userB * (1 - sceneMix) + scene.b * sceneMix) * lumaScale));

  // Color de tronco orgánico casado con la escena
  const trunkR = Math.min(255, Math.round((78 * 0.65 + scene.r * 0.35) * lumaScale));
  const trunkG = Math.min(255, Math.round((66 * 0.65 + scene.g * 0.35) * lumaScale));
  const trunkB = Math.min(255, Math.round((58 * 0.65 + scene.b * 0.35) * lumaScale));

  const anchorPxX = (opts.anchorX / 100) * w;
  const anchorPxY = (opts.anchorY / 100) * h;
  const treeDepthNorm = Math.max(0.05, Math.min(0.95, opts.depthZ / 100)); // 0=lejos, 1=cerca
  const depthPerspective = 0.52 + treeDepthNorm * 0.78;
  const scalePx = Math.min(w, h) * 0.85 * (opts.size / 100) * depthPerspective;

  const safeBpm = Math.max(50, Math.min(240, opts.bpm || 140));
  const beatPulse = 1 + 0.025 * Math.pow(Math.max(0, Math.sin(((opts.timeSec * safeBpm) / 60) * Math.PI)), 2);

  // Progreso de crecimiento controlado por `growthSpeed` (0 = ya crecido del todo)
  const growthProgress =
    opts.growthSpeed <= 2
      ? 1
      : Math.min(1, Math.max(0.08, 0.12 + opts.clipRelSec * (0.12 + (opts.growthSpeed / 100) * 0.55)));

  // Balanceo suave de viento 3D + lenta rotación orbital sutil
  const wind = Math.sin(opts.timeSec * 1.15) * 0.045;
  const yaw = Math.sin(opts.timeSec * 0.28) * 0.22;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const focal = 1.85;

  const project3D = (x: number, y: number, z: number) => {
    const heightFactor = Math.max(0, -y);
    const wx = x + wind * heightFactor * heightFactor * 2.2;
    const rx = wx * cosY - z * sinY;
    const rz = wx * sinY + z * cosY;
    const persp = focal / Math.max(0.35, focal - rz * 0.65);
    const sx = anchorPxX + rx * scalePx * persp * beatPulse;
    const sy = anchorPxY + y * scalePx * persp * beatPulse;
    // Profundidad real de este punto (más cerca = valor más alto)
    const ptDepth = Math.max(0, Math.min(1, treeDepthNorm + rz * 0.22));
    return { sx, sy, persp, rz, ptDepth };
  };

  // Pre-normalizar rango de profundidad del frame actual si tenemos mapa de profundidad real
  const hasDepth = Boolean(opts.depthStrip && opts.depthStrip.frames.length && opts.drawRect);
  let depthMin = 0;
  let depthSpan = 1;
  if (hasDepth && opts.depthStrip) {
    const idx = Math.min(
      opts.depthStrip.frames.length - 1,
      Math.max(
        0,
        Math.round(
          ((opts.srcTimeSec ?? opts.timeSec) / Math.max(0.01, opts.depthStrip.duration)) *
            (opts.depthStrip.frames.length - 1)
        )
      )
    );
    const df = opts.depthStrip.frames[idx];
    if (df) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < df.data.length; i += 8) {
        const v = df.data[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      depthMin = lo;
      depthSpan = Math.max(1e-5, hi - lo);
    }
  }

  const isOccluded = (sx: number, sy: number, ptDepth: number): boolean => {
    if (!hasDepth || !opts.depthStrip || !opts.drawRect) return false;
    const raw = sampleDepthNormalized(
      opts.depthStrip,
      opts.srcTimeSec ?? opts.timeSec,
      opts.drawRect,
      sx,
      sy
    );
    if (raw === null) return false;
    const videoDepth = (raw - depthMin) / depthSpan; // 0=fondo lejano, 1=sujeto cercano
    return videoDepth > ptDepth + 0.04;
  };

  // 1. Sombra de contacto en el suelo (AO suave desplazada según dirección de luz)
  const shadowRx = scalePx * 0.22 * growthProgress;
  const shadowRy = shadowRx * 0.26;
  const shadowOffX = -scene.lightDirX * shadowRx * 0.45;
  if (!isOccluded(anchorPxX, anchorPxY, treeDepthNorm)) {
    const grad = fctx.createRadialGradient(
      anchorPxX + shadowOffX,
      anchorPxY + 2,
      1,
      anchorPxX + shadowOffX,
      anchorPxY + 2,
      Math.max(4, shadowRx)
    );
    grad.addColorStop(0, `rgba(0,0,0,${(0.45 + scene.luma * 0.25).toFixed(2)})`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    fctx.save();
    fctx.translate(anchorPxX + shadowOffX, anchorPxY + 2);
    fctx.scale(1, Math.max(0.15, shadowRy / Math.max(1, shadowRx)));
    fctx.beginPath();
    fctx.arc(0, 0, Math.max(4, shadowRx), 0, Math.PI * 2);
    fctx.fillStyle = grad;
    fctx.fill();
    fctx.restore();
  }

  // Niebla atmosférica sutil para árboles lejanos
  const fogFactor = Math.max(0, (1 - treeDepthNorm) * 0.35);

  // 2. Ramas 3D ordenadas de atrás hacia delante (Z-sort)
  const projBranches = tree.branches
    .filter((b) => b.order <= growthProgress)
    .map((b) => {
      const p0 = project3D(b.x0, b.y0, b.z0);
      const p1 = project3D(b.x1, b.y1, b.z1);
      return { b, p0, p1, midZ: (p0.rz + p1.rz) * 0.5 };
    })
    .sort((a, b) => a.midZ - b.midZ);

  fctx.lineCap = "round";
  for (const item of projBranches) {
    const midX = (item.p0.sx + item.p1.sx) * 0.5;
    const midY = (item.p0.sy + item.p1.sy) * 0.5;
    const midDepth = (item.p0.ptDepth + item.p1.ptDepth) * 0.5;
    if (isOccluded(midX, midY, midDepth)) continue;

    const shade = Math.max(0.45, Math.min(1.25, 0.85 + item.midZ * 0.4 + scene.lightDirX * 0.15));
    const r = Math.min(255, Math.round(trunkR * shade * (1 - fogFactor) + scene.r * fogFactor));
    const g = Math.min(255, Math.round(trunkG * shade * (1 - fogFactor) + scene.g * fogFactor));
    const bl = Math.min(255, Math.round(trunkB * shade * (1 - fogFactor) + scene.b * fogFactor));
    fctx.strokeStyle = `rgba(${r},${g},${bl},${(0.88 - fogFactor * 0.4).toFixed(2)})`;
    fctx.lineWidth = Math.max(0.8, item.b.thickness * scalePx * 0.022 * item.p0.persp);
    fctx.beginPath();
    fctx.moveTo(item.p0.sx, item.p0.sy);
    fctx.lineTo(item.p1.sx, item.p1.sy);
    fctx.stroke();
  }

  // 3. Nube de puntos 3D del follaje (Z-sorted + oclusión real por profundidad + luz de escena)
  const projLeaves = tree.leaves
    .filter((l) => l.order <= growthProgress)
    .map((l) => {
      const p = project3D(l.x, l.y, l.z);
      return { l, p };
    })
    .sort((a, b) => a.p.rz - b.p.rz);

  const clusterBounds = new Map<number, { x0: number; y0: number; x1: number; y1: number; n: number }>();

  for (const { l, p } of projLeaves) {
    if (isOccluded(p.sx, p.sy, p.ptDepth)) continue;
    const dirLight = 0.8 + (l.x * scene.lightDirX + 0.25) * 0.35;
    const sh = Math.max(0.35, Math.min(1.3, l.shade * dirLight));
    const r = Math.min(255, Math.round(baseR * sh * (1 - fogFactor) + scene.r * fogFactor));
    const g = Math.min(255, Math.round(baseG * sh * (1 - fogFactor) + scene.g * fogFactor));
    const b = Math.min(255, Math.round(baseB * sh * (1 - fogFactor) + scene.b * fogFactor));
    const rad = Math.max(1.1, l.size * (scalePx / 260) * p.persp);
    const alpha = Math.max(0.25, Math.min(0.92, (0.68 + p.rz * 0.25) * (1 - fogFactor * 0.5)));

    fctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
    fctx.beginPath();
    fctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
    fctx.fill();

    if (opts.trackingBoxes) {
      const cb = clusterBounds.get(l.clusterId);
      if (!cb) {
        clusterBounds.set(l.clusterId, { x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy, n: 1 });
      } else {
        if (p.sx < cb.x0) cb.x0 = p.sx;
        if (p.sy < cb.y0) cb.y0 = p.sy;
        if (p.sx > cb.x1) cb.x1 = p.sx;
        if (p.sy > cb.y1) cb.y1 = p.sy;
        cb.n++;
      }
    }
  }

  // 4. Grano del vídeo casado encima de la capa 3D (integración fílmica)
  if (scene.grainSigma > 0.08) {
    const grainCount = Math.min(450, Math.round(140 + scene.grainSigma * 300));
    const grng = mulberry32(Math.floor(opts.timeSec * 30) * 7919 + 17);
    fctx.save();
    fctx.globalCompositeOperation = "source-atop";
    for (let i = 0; i < grainCount; i++) {
      const gx = anchorPxX + (grng() - 0.5) * scalePx * 1.1;
      const gy = anchorPxY - grng() * scalePx * 0.95;
      const bright = grng() > 0.5 ? 255 : 0;
      fctx.fillStyle = `rgba(${bright},${bright},${bright},${(scene.grainSigma * 0.22).toFixed(2)})`;
      fctx.fillRect(gx, gy, 1.5, 1.5);
    }
    fctx.restore();
  }

  // 5. Cajitas de tracking 3D opcionales (estilo p4m / TouchDesigner)
  if (opts.trackingBoxes && clusterBounds.size > 0) {
    const boxes = Array.from(clusterBounds.entries())
      .filter(([, b]) => b.n >= 5 && b.x1 - b.x0 > 10 && b.y1 - b.y0 > 10)
      .slice(0, 8);
    fctx.save();
    fctx.strokeStyle = `rgba(${baseR},${baseG},${baseB},0.78)`;
    fctx.fillStyle = `rgba(${baseR},${baseG},${baseB},0.85)`;
    fctx.lineWidth = Math.max(1, Math.min(w, h) / 600);
    fctx.font = `${Math.max(9, Math.round(Math.min(w, h) / 62))}px "IBM Plex Mono", monospace`;
    for (const [cid, b] of boxes) {
      const pad = 4;
      const bw = b.x1 - b.x0 + pad * 2;
      const bh = b.y1 - b.y0 + pad * 2;
      fctx.strokeRect(b.x0 - pad, b.y0 - pad, bw, bh);
      fctx.fillText(`FL_${String(cid + 1).padStart(2, "0")}`, b.x0 - pad, b.y0 - pad - 3);
    }
    fctx.restore();
  }

  // Componer la capa 3D sobre el vídeo principal
  ctx.save();
  ctx.drawImage(floraLayerCanvas, 0, 0);
  ctx.restore();
}
