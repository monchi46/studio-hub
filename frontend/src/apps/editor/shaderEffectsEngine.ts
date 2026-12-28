/**
 * Motor único de shaders WebGL para los 9 presets ligeros tipo TouchDesigner
 * del Editor de MonchiHub (compartido entre vista previa, exportación MP4 y
 * futura app de escritorio Tauri).
 *
 * Presets soportados:
 *   - mirror       (Espejo simétrico tipo Far Cry 3: vertical o cruzado 4 cuadrantes)
 *   - thermal      (Cámara térmica con rampa de luminancia)
 *   - kaleidoscope (Caleidoscopio polar simétrico con giro suave / BPM)
 *   - neon-edge    (Detección de bordes Sobel + resplandor neón sobre negro)
 *   - ascii        (Atlas de glifos ASCII estable sin parpadeo, B/N o color)
 *   - liquid       (Desplazamiento líquido con ruido simplex reactivo al BPM)
 *   - feedback     (Feedback infinito con buffer ping-pong zoom + rotación)
 *   - pixel-sort   (Pixel sort por umbral de brillo con chorros limpios)
 *   - point-cloud  (Nube de puntos / halftone reactivo a luminancia sobre negro)
 */

export type ShaderEffectKind =
  | "mirror"
  | "thermal"
  | "kaleidoscope"
  | "neon-edge"
  | "ascii"
  | "liquid"
  | "feedback"
  | "pixel-sort"
  | "point-cloud";

export const SHADER_EFFECT_IDS: readonly ShaderEffectKind[] = [
  "mirror",
  "thermal",
  "kaleidoscope",
  "neon-edge",
  "ascii",
  "liquid",
  "feedback",
  "pixel-sort",
  "point-cloud",
];

export function isShaderEffect(id: string): id is ShaderEffectKind {
  return (SHADER_EFFECT_IDS as readonly string[]).includes(id);
}

export interface ShaderEffectParams {
  timeSec: number;
  bpm: number;
  /** 0..100 (default 60) — controla fuerza / umbral / tamaño según el efecto */
  intensity: number;
  /** Opción secundaria por efecto (ej. Espejo cruzado, Térmico invertido, ASCII color, Pulso BPM) */
  variant: boolean;
  /** 0..100 (default 50) — posición de eje en Espejo, segmentos en Caleidoscopio, etc. */
  paramB: number;
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const COMMON_HEADER = `
precision mediump float;
uniform sampler2D u_tex;
uniform sampler2D u_aux;
uniform vec2 u_res;
uniform float u_time;
uniform float u_bpm;
uniform float u_intensity;
uniform float u_variant;
uniform float u_paramB;
varying vec2 v_uv;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

float beatPulse(float t, float bpm) {
  float beats = t * max(40.0, bpm) / 60.0;
  float ph = fract(beats);
  return pow(1.0 - ph, 2.4);
}
`;

const FRAG_SOURCES: Record<ShaderEffectKind, string> = {
  // 1. Espejo simétrico (Far Cry 3): vertical o cruzado 4 cuadrantes, eje desplazable
  mirror: `${COMMON_HEADER}
void main() {
  vec2 uv = v_uv;
  float axis = clamp(0.15 + u_paramB * 0.70, 0.15, 0.85);
  // Si intensity > 70, sutil respiración del eje al beat
  if (u_intensity > 0.72) {
    axis += sin(u_time * 1.4) * 0.04 * (u_intensity - 0.72) * 3.0;
  }
  if (uv.x > axis) {
    uv.x = max(0.0, axis - (uv.x - axis));
  }
  // Modo cruzado (4 cuadrantes Rorschach)
  if (u_variant > 0.5 && uv.y > 0.5) {
    uv.y = 1.0 - uv.y;
  }
  gl_FragColor = texture2D(u_tex, clamp(uv, 0.001, 0.999));
}
`,

  // 2. Térmico (rampa de cámara térmica limpia)
  thermal: `${COMMON_HEADER}
vec3 thermalRamp(float v) {
  vec3 c0 = vec3(0.03, 0.01, 0.09); // negro-violeta
  vec3 c1 = vec3(0.32, 0.04, 0.48); // morado
  vec3 c2 = vec3(0.78, 0.10, 0.44); // magenta
  vec3 c3 = vec3(0.95, 0.25, 0.08); // rojo-naranja
  vec3 c4 = vec3(0.99, 0.72, 0.06); // amarillo
  vec3 c5 = vec3(1.00, 0.98, 0.90); // blanco caliente
  if (v < 0.20) return mix(c0, c1, v / 0.20);
  if (v < 0.42) return mix(c1, c2, (v - 0.20) / 0.22);
  if (v < 0.64) return mix(c2, c3, (v - 0.42) / 0.22);
  if (v < 0.84) return mix(c3, c4, (v - 0.64) / 0.20);
  return mix(c4, c5, (v - 0.84) / 0.16);
}
void main() {
  vec3 col = texture2D(u_tex, v_uv).rgb;
  float lv = luma(col);
  // Contraste ajustable con intensity
  float contrast = 0.75 + u_intensity * 1.1;
  lv = clamp((lv - 0.5) * contrast + 0.5, 0.0, 1.0);
  if (u_variant > 0.5) lv = 1.0 - lv;
  // Suave posterización limpia para bandas térmicas sin ruido
  float q = floor(lv * 24.0 + 0.5) / 24.0;
  float v = mix(lv, q, 0.35);
  gl_FragColor = vec4(thermalRamp(v), 1.0);
}
`,

  // 3. Caleidoscopio polar simétrico sin costuras
  kaleidoscope: `${COMMON_HEADER}
void main() {
  vec2 centered = (v_uv - 0.5) * vec2(u_res.x / max(1.0, u_res.y), 1.0);
  float r = length(centered);
  float segs = floor(4.0 + u_paramB * 8.0); // 4..12 segmentos
  float angle = atan(centered.y, centered.x);
  float spin = u_time * (0.15 + u_intensity * 0.45);
  if (u_variant > 0.5) {
    spin += beatPulse(u_time, u_bpm) * 0.18;
  }
  angle += spin;
  float sector = 6.2831853 / segs;
  angle = mod(angle, sector);
  if (angle > sector * 0.5) angle = sector - angle;
  float zoom = 0.85 + u_intensity * 0.35;
  vec2 p = vec2(cos(angle), sin(angle)) * (r / zoom);
  vec2 uv = vec2(p.x / (u_res.x / max(1.0, u_res.y)), p.y) + 0.5;
  uv = abs(fract(uv * 0.5 + 0.5) * 2.0 - 1.0);
  gl_FragColor = texture2D(u_tex, clamp(uv, 0.002, 0.998));
}
`,

  // 4. Contorno neón (Sobel + resplandor limpio sobre negro)
  "neon-edge": `${COMMON_HEADER}
float sampleLuma(vec2 uv) {
  return luma(texture2D(u_tex, clamp(uv, 0.001, 0.999)).rgb);
}
void main() {
  vec2 px = (1.0 + u_intensity * 1.4) / u_res;
  float tl = sampleLuma(v_uv + vec2(-px.x, -px.y));
  float t  = sampleLuma(v_uv + vec2( 0.0,  -px.y));
  float tr = sampleLuma(v_uv + vec2( px.x, -px.y));
  float l  = sampleLuma(v_uv + vec2(-px.x,  0.0));
  float r  = sampleLuma(v_uv + vec2( px.x,  0.0));
  float bl = sampleLuma(v_uv + vec2(-px.x,  px.y));
  float b  = sampleLuma(v_uv + vec2( 0.0,   px.y));
  float br = sampleLuma(v_uv + vec2( px.x,  px.y));

  float gx = -tl - 2.0*l - bl + tr + 2.0*r + br;
  float gy = -tl - 2.0*t - tr + bl + 2.0*b + br;
  float mag = sqrt(gx*gx + gy*gy);

  // Umbral para evitar ruido de fondo tipo confeti
  float edge = smoothstep(0.16, 0.58, mag * (0.9 + u_intensity * 1.2));
  // Glow suave 4-tap
  vec2 gpx = px * 2.5;
  float glow = (
    abs(sampleLuma(v_uv + vec2(gpx.x, 0.0)) - sampleLuma(v_uv - vec2(gpx.x, 0.0))) +
    abs(sampleLuma(v_uv + vec2(0.0, gpx.y)) - sampleLuma(v_uv - vec2(0.0, gpx.y)))
  ) * 0.85;

  vec3 baseCol = u_variant > 0.5
    ? texture2D(u_tex, v_uv).rgb * 1.45
    : vec3(0.18, 0.96, 0.78); // cyan-neón estilo referencia
  vec3 outCol = baseCol * (edge + glow * 0.45);
  gl_FragColor = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}
`,

  // 5. ASCII (atlas de 10 glifos pre-renderizado en u_aux)
  ascii: `${COMMON_HEADER}
void main() {
  float cellPx = floor(7.0 + (1.0 - u_intensity) * 9.0); // 7..16 px
  vec2 cells = floor(u_res / cellPx);
  vec2 cellIdx = floor(v_uv * cells);
  vec2 cellUv = (cellIdx + 0.5) / cells;
  vec2 localUv = fract(v_uv * cells);

  vec3 col = texture2D(u_tex, clamp(cellUv, 0.001, 0.999)).rgb;
  float lv = clamp((luma(col) - 0.08) * 1.22, 0.0, 1.0);
  // Cuantizar a 10 niveles (0..9) con ligera histéresis para evitar parpadeo
  float glyphIdx = floor(clamp(lv * 9.99, 0.0, 9.0));
  vec2 atlasUv = vec2((glyphIdx + localUv.x) / 10.0, localUv.y);
  float mask = texture2D(u_aux, atlasUv).r;

  vec3 ink = u_variant > 0.5 ? col * 1.25 : vec3(0.95);
  gl_FragColor = vec4(ink * mask, 1.0);
}
`,

  // 6. Desplazamiento líquido (ruido orgánico ondulado + pulso al BPM)
  liquid: `${COMMON_HEADER}
vec2 hash2(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(dot(hash2(i + vec2(0.0, 0.0)), f - vec2(0.0, 0.0)),
        dot(hash2(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
    mix(dot(hash2(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
        dot(hash2(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x),
    u.y
  );
}
void main() {
  float speed = 0.8 + u_paramB * 1.6;
  float t = u_time * speed;
  float pulse = u_variant > 0.5 ? (1.0 + beatPulse(u_time, u_bpm) * 0.85) : 1.0;
  float amp = (0.012 + u_intensity * 0.048) * pulse;
  vec2 p = v_uv * 3.6;
  float nx = vnoise(p + vec2(t, t * 0.6));
  float ny = vnoise(p + vec2(-t * 0.7, t * 1.1) + 4.3);
  vec2 disp = v_uv + vec2(nx, ny) * amp;
  gl_FragColor = texture2D(u_tex, clamp(disp, 0.002, 0.998));
}
`,

  // 7. Feedback infinito (mezcla del frame actual con el buffer previo u_aux rotado/zoomeado)
  feedback: `${COMMON_HEADER}
void main() {
  vec4 curr = texture2D(u_tex, v_uv);
  float zoom = 1.018 + u_intensity * 0.045;
  float ang = (u_variant > 0.5 ? 0.032 : 0.014) * (0.4 + u_intensity);
  float c = cos(ang);
  float s = sin(ang);
  vec2 d = v_uv - 0.5;
  vec2 ruv = vec2(d.x * c - d.y * s, d.x * s + d.y * c) / zoom + 0.5;
  vec4 prev = texture2D(u_aux, clamp(ruv, 0.001, 0.999));
  float decay = 0.68 + u_intensity * 0.24;
  vec3 mixed = mix(curr.rgb, max(curr.rgb * 0.82, prev.rgb * 0.97), decay * 0.78);
  gl_FragColor = vec4(mixed, 1.0);
}
`,

  // 8. Pixel sort (chorros de píxeles brillantes por encima del umbral)
  "pixel-sort": `${COMMON_HEADER}
void main() {
  vec4 base = texture2D(u_tex, v_uv);
  float thresh = 0.72 - u_intensity * 0.45; // mayor intensidad = más chorros
  float maxSteps = 18.0;
  vec2 dir = u_variant > 0.5 ? vec2(0.0, 1.0 / u_res.y) : vec2(1.0 / u_res.x, 0.0);
  float stride = 2.0 + u_paramB * 4.5;

  vec3 best = base.rgb;
  float bestL = luma(base.rgb);

  if (bestL >= thresh) {
    for (int i = 1; i <= 18; i++) {
      float fi = float(i);
      vec2 suv = clamp(v_uv - dir * fi * stride, 0.001, 0.999);
      vec3 sc = texture2D(u_tex, suv).rgb;
      float sl = luma(sc);
      if (sl > bestL) {
        bestL = sl;
        best = mix(best, sc, 0.82);
      }
      if (fi >= maxSteps) break;
    }
  }
  gl_FragColor = vec4(best, 1.0);
}
`,

  // 9. Nube de puntos / Dot matrix reactivo a brillo sobre negro
  "point-cloud": `${COMMON_HEADER}
void main() {
  float cellPx = floor(6.0 + (1.0 - u_intensity) * 9.0); // 6..15 px
  vec2 cells = floor(u_res / cellPx);
  vec2 cellIdx = floor(v_uv * cells);
  vec2 cellCenter = (cellIdx + 0.5) / cells;
  vec2 local = fract(v_uv * cells) - 0.5;

  vec3 col = texture2D(u_tex, clamp(cellCenter, 0.001, 0.999)).rgb;
  float lv = luma(col);
  float rad = clamp(lv * 0.54, 0.04, 0.47);
  float dist = length(local);
  float dotMask = 1.0 - smoothstep(rad - 0.06, rad + 0.06, dist);

  vec3 ink = u_variant > 0.5 ? vec3(0.96) : col * 1.18;
  gl_FragColor = vec4(ink * dotMask, 1.0);
}
`,
};

// ---------------------------------------------------------------------------
// Runtime WebGL (lazy-init, un solo contexto reutilizado para toda la app)
// ---------------------------------------------------------------------------

interface GlRuntime {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  programs: Map<ShaderEffectKind, WebGLProgram>;
  srcTex: WebGLTexture;
  asciiTex: WebGLTexture;
  fbTex: [WebGLTexture, WebGLTexture];
  fb: [WebGLFramebuffer, WebGLFramebuffer];
  fbIdx: number;
  fbW: number;
  fbH: number;
  lastFeedbackTime: number;
}

let cachedGl: GlRuntime | null = null;
let glUnavailable = false;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("No se pudo crear shader WebGL");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || "Error compilando shader";
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function createProgram(gl: WebGLRenderingContext, fragSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("No se pudo crear programa WebGL");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "Error enlazando shader";
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function createTexture(gl: WebGLRenderingContext, linear = true): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const filt = linear ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
  return tex;
}

function buildAsciiAtlasCanvas(): HTMLCanvasElement {
  const chars = " .:-=+*#%@";
  const cell = 32;
  const c = document.createElement("canvas");
  c.width = cell * chars.length;
  c.height = cell;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(cell * 0.82)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], i * cell + cell * 0.5, cell * 0.53);
  }
  return c;
}

export function releaseShaderCaches(): void {
  if (!cachedGl) return;
  try {
    const { gl, canvas } = cachedGl;
    gl.deleteTexture(cachedGl.srcTex);
    gl.deleteTexture(cachedGl.asciiTex);
    gl.deleteTexture(cachedGl.fbTex[0]);
    gl.deleteTexture(cachedGl.fbTex[1]);
    gl.deleteFramebuffer(cachedGl.fb[0]);
    gl.deleteFramebuffer(cachedGl.fb[1]);
    for (const p of cachedGl.programs.values()) gl.deleteProgram(p);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.width = 1;
    canvas.height = 1;
  } catch {
    /* ignore */
  }
  cachedGl = null;
}

function getGlRuntime(): GlRuntime | null {
  if (glUnavailable) return null;
  if (cachedGl) {
    if (cachedGl.gl.isContextLost()) {
      cachedGl = null;
    } else {
      return cachedGl;
    }
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.addEventListener(
      "webglcontextlost",
      (ev) => {
        ev.preventDefault();
        cachedGl = null;
      },
      false
    );
    const gl =
      (canvas.getContext("webgl2", { preserveDrawingBuffer: true, premultipliedAlpha: false }) as WebGLRenderingContext | null) ||
      (canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false }) as WebGLRenderingContext | null);
    if (!gl) {
      glUnavailable = true;
      return null;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const programs = new Map<ShaderEffectKind, WebGLProgram>();
    for (const key of SHADER_EFFECT_IDS) {
      programs.set(key, createProgram(gl, FRAG_SOURCES[key]));
    }

    const srcTex = createTexture(gl, true);
    const asciiTex = createTexture(gl, true);
    gl.bindTexture(gl.TEXTURE_2D, asciiTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildAsciiAtlasCanvas());

    const fbTex0 = createTexture(gl, true);
    const fbTex1 = createTexture(gl, true);
    const fb0 = gl.createFramebuffer()!;
    const fb1 = gl.createFramebuffer()!;

    cachedGl = {
      canvas,
      gl,
      programs,
      srcTex,
      asciiTex,
      fbTex: [fbTex0, fbTex1],
      fb: [fb0, fb1],
      fbIdx: 0,
      fbW: 0,
      fbH: 0,
      lastFeedbackTime: -999,
    };
    return cachedGl;
  } catch {
    glUnavailable = true;
    return null;
  }
}

function ensureFeedbackSize(rt: GlRuntime, w: number, h: number): void {
  if (rt.fbW === w && rt.fbH === h) return;
  const { gl } = rt;
  for (let i = 0; i < 2; i++) {
    gl.bindTexture(gl.TEXTURE_2D, rt.fbTex[i]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb[i]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt.fbTex[i], 0);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  rt.fbW = w;
  rt.fbH = h;
  rt.lastFeedbackTime = -999;
}

/**
 * Aplica el shader WebGL seleccionado sobre el contenido actual de `ctx.canvas`.
 */
export function applyShaderEffect(
  ctx: CanvasRenderingContext2D,
  effect: ShaderEffectKind,
  params: ShaderEffectParams
): boolean {
  const rt = getGlRuntime();
  if (!rt) return false;

  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  if (w < 4 || h < 4) return false;

  const { gl } = rt;
  if (rt.canvas.width !== w || rt.canvas.height !== h) {
    rt.canvas.width = w;
    rt.canvas.height = h;
  }

  const prog = rt.programs.get(effect);
  if (!prog) return false;

  gl.viewport(0, 0, w, h);
  gl.useProgram(prog);

  const posLoc = gl.getAttribLocation(prog, "a_pos");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  // Subir frame actual de ctx.canvas a u_tex (unit 0)
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, rt.srcTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
  gl.uniform1i(gl.getUniformLocation(prog, "u_tex"), 0);

  // Uniformes comunes
  gl.uniform2f(gl.getUniformLocation(prog, "u_res"), w, h);
  gl.uniform1f(gl.getUniformLocation(prog, "u_time"), params.timeSec);
  gl.uniform1f(gl.getUniformLocation(prog, "u_bpm"), params.bpm || 140);
  gl.uniform1f(gl.getUniformLocation(prog, "u_intensity"), Math.max(0, Math.min(1, params.intensity / 100)));
  gl.uniform1f(gl.getUniformLocation(prog, "u_variant"), params.variant ? 1.0 : 0.0);
  gl.uniform1f(gl.getUniformLocation(prog, "u_paramB"), Math.max(0, Math.min(1, params.paramB / 100)));

  if (effect === "ascii") {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, rt.asciiTex);
    gl.uniform1i(gl.getUniformLocation(prog, "u_aux"), 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  } else if (effect === "feedback") {
    ensureFeedbackSize(rt, w, h);
    const dt = params.timeSec - rt.lastFeedbackTime;
    const reset = dt < -0.05 || dt > 0.65;
    const readIdx = rt.fbIdx;
    const writeIdx = 1 - rt.fbIdx;

    if (reset) {
      // Inicializar buffer previo con el frame limpio actual
      gl.bindTexture(gl.TEXTURE_2D, rt.fbTex[readIdx]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, rt.fbTex[readIdx]);
    gl.uniform1i(gl.getUniformLocation(prog, "u_aux"), 1);

    // 1) Escribir resultado en el FBO writeIdx
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb[writeIdx]);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    // 2) Dibujar también al framebuffer visible para copiarlo a ctx
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    rt.fbIdx = writeIdx;
    rt.lastFeedbackTime = params.timeSec;
  } else {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.filter = "none";
  ctx.drawImage(rt.canvas, 0, 0, w, h);
  ctx.restore();
  return true;
}
