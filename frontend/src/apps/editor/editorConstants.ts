import type {
  BeatOverlayMeta,
  BlendMode,
  ClipAnimKind,
  EffectKind,
  MaskShape,
  MotionKind,
  SpeedCurvePreset,
  TimelineClip,
  TransitionKind,
} from "./model";

export type RailTab = "media" | "audio" | "text" | "effects" | "transitions";
export type MediaSourceTab = "device" | "beats";
export type MobileSheet =
  | null
  | "media"
  | "audio"
  | "text"
  | "effects"
  | "transitions"
  | "adjust"
  | "speed"
  | "volume"
  | "format";

export interface BusyTask {
  title: string;
  stage: string;
  progress: number;
  showCat: boolean;
  abortController: AbortController;
}

export interface ExtraVisualBeatItem {
  id: string;
  title: string;
  bpm: number;
  source: "beats" | "device";
  streamUrl?: string;
  file?: File;
  beatMeta?: BeatOverlayMeta;
}

export interface ExportBatchResultItem {
  url: string;
  filename: string;
  sizeMb: string;
  title: string;
  bpm: number;
  audioSummary: string;
  engine: string;
}

export const MAX_HISTORY = 60;
export const DESKTOP_HEAD_PX = 96;
export const MOBILE_HEAD_PX = 44;

export const SPEED_PRESETS = [0.25, 0.5, 1, 2, 4] as const;

export const CLIP_ANIMS: Array<{ id: ClipAnimKind; label: string }> = [
  { id: "none", label: "Ninguna" },
  { id: "fade", label: "Fundido" },
  { id: "slide-up", label: "Subir" },
  { id: "slide-down", label: "Bajar" },
  { id: "slide-left", label: "Izquierda" },
  { id: "slide-right", label: "Derecha" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pop", label: "Rebote" },
];

export const MASK_SHAPES: Array<{ id: MaskShape; label: string }> = [
  { id: "none", label: "Sin máscara" },
  { id: "circle", label: "Círculo" },
  { id: "rect", label: "Rectángulo" },
  { id: "split-h", label: "Dividida H" },
  { id: "split-v", label: "Dividida V" },
];

export const BLEND_MODES: Array<{ id: BlendMode; label: string }> = [
  { id: "source-over", label: "Normal" },
  { id: "screen", label: "Pantalla" },
  { id: "multiply", label: "Multiplicar" },
  { id: "overlay", label: "Superponer" },
  { id: "lighten", label: "Aclarar" },
  { id: "difference", label: "Diferencia" },
];

export const SPEED_CURVES: Array<{ id: SpeedCurvePreset; label: string; desc: string }> = [
  { id: "none", label: "Normal", desc: "Velocidad constante" },
  { id: "montage", label: "Montage", desc: "Lento en el centro, rápido en bordes" },
  { id: "hero", label: "Hero", desc: "Rápido → súper lento → rápido" },
  { id: "bullet", label: "Bullet", desc: "Rápido al inicio y frena en golpe" },
  { id: "jump-cut", label: "Jump Cut", desc: "Aceleración y freno en bucle" },
  { id: "flash-in", label: "Flash In", desc: "Entrada rápida que desacelera" },
  { id: "flash-out", label: "Flash Out", desc: "Empieza normal y acelera al salir" },
];

export const CAPCUT_SHORTCUTS: Array<{
  group: string;
  items: Array<{ keys: string; desc: string }>;
}> = [
  {
    group: "Reproducción y navegación",
    items: [
      { keys: "Espacio", desc: "Reproducir / Pausar" },
      { keys: "J / K / L", desc: "Retroceder / Pausar / Adelantar (1×, 2×, 4×)" },
      { keys: "← / →", desc: "Fotograma anterior / siguiente (Mayús: 5 fr)" },
      { keys: "↑ / ↓", desc: "Saltar al corte anterior / siguiente" },
      { keys: "Inicio / Fin", desc: "Ir al principio o al final del proyecto" },
      { keys: "I / O", desc: "Marcar punto de Entrada / Salida (rango exportación)" },
      { keys: "M", desc: "Añadir marcador de golpe en el cursor" },
      { keys: "Mayús+M", desc: "Saltar al marcador siguiente (Alt+Mayús+M: anterior)" },
      { keys: "Ctrl+Mayús+F", desc: "Pantalla completa del reproductor" },
    ],
  },
  {
    group: "Edición rápida (estilo CapCut)",
    items: [
      { keys: "A / B", desc: "Herramienta Seleccionar / Cuchilla" },
      { keys: "Ctrl+B", desc: "Dividir clip en el cursor" },
      { keys: "Ctrl+Mayús+B", desc: "Dividir todas las pistas desbloqueadas" },
      { keys: "Q / W", desc: "Recortar a izquierda / derecha cerrando hueco" },
      { keys: "V", desc: "Desactivar / activar clip(s) seleccionado(s)" },
      { keys: "Ctrl+Mayús+S", desc: "Extraer audio del vídeo seleccionado" },
      { keys: "Ctrl+C / X / V", desc: "Copiar / Cortar / Pegar clip en el cursor" },
      { keys: "Ctrl+Mayús+C / V", desc: "Copiar / Pegar atributos (escala, color, rotación)" },
      { keys: "Ctrl+D / Alt+Arrastrar", desc: "Duplicar clip(s)" },
      { keys: "Ctrl+G", desc: "Agrupar / desagrupar clips seleccionados" },
      { keys: "Alt+G / Alt+Mayús+G", desc: "Crear / deshacer clip compuesto" },
      { keys: "Supr / Retroceso", desc: "Borrar selección" },
      { keys: "Ctrl+Z / Ctrl+Mayús+Z", desc: "Deshacer / Rehacer" },
    ],
  },
  {
    group: "Línea de tiempo y vista",
    items: [
      { keys: "N", desc: "Activar / desactivar imán a compases y bordes" },
      { keys: "P", desc: "Activar / desactivar imán de pista principal (ripple)" },
      { keys: "~ / º", desc: "Activar / desactivar enlace de pistas (Linkage)" },
      { keys: "S", desc: "Activar / desactivar vista previa al pasar el ratón" },
      { keys: "Ctrl + Rueda / + / −", desc: "Zoom en la posición del cursor" },
      { keys: "Mayús + Rueda", desc: "Desplazar horizontalmente la timeline" },
      { keys: "Mayús+Z", desc: "Ajustar toda la línea de tiempo a pantalla" },
      { keys: "Arrastrar en hueco / Mayús+Clic", desc: "Selección en caja o múltiple de clips" },
      { keys: "Clic derecho", desc: "Menú contextual sobre cualquier clip" },
    ],
  },
];

export const EFFECTS: Array<{ id: EffectKind; label: string }> = [
  { id: "none", label: "Ninguno" },
  { id: "adjustment", label: "Capa de ajuste" },
  { id: "bw", label: "Blanco y negro" },
  { id: "warm", label: "Cálido" },
  { id: "cool", label: "Frío" },
  { id: "contrast", label: "Contraste" },
  { id: "vintage", label: "Vintage" },
  { id: "gross-clip", label: "Corte rítmico" },
  { id: "tracking", label: "Tracking" },
  { id: "mirror", label: "Espejo" },
  { id: "thermal", label: "Térmico" },
  { id: "kaleidoscope", label: "Caleidoscopio" },
  { id: "neon-edge", label: "Contorno neón" },
  { id: "ascii", label: "ASCII" },
  { id: "liquid", label: "Líquido" },
  { id: "feedback", label: "Feedback" },
  { id: "pixel-sort", label: "Pixel sort" },
  { id: "point-cloud", label: "Nube puntos" },
  { id: "slit-scan", label: "Slit-scan" },
  { id: "pixel-person", label: "Pixel persona" },
  { id: "person-mask", label: "Máscara persona" },
  { id: "depth", label: "Profundidad" },
];

export const SHADER_EFFECT_UI: Partial<
  Record<EffectKind, { intensityLabel: string; variantLabel?: string; paramBLabel?: string }>
> = {
  mirror: { intensityLabel: "Movimiento eje", variantLabel: "Cruzado (4 lados)", paramBLabel: "Posición del eje" },
  thermal: { intensityLabel: "Contraste térmico", variantLabel: "Invertir paleta" },
  kaleidoscope: { intensityLabel: "Velocidad / Zoom", variantLabel: "Pulso al BPM", paramBLabel: "Segmentos" },
  "neon-edge": { intensityLabel: "Grosor y brillo", variantLabel: "Color original" },
  ascii: { intensityLabel: "Detalle", variantLabel: "En color" },
  liquid: { intensityLabel: "Fuerza", variantLabel: "Pulso al BPM", paramBLabel: "Velocidad" },
  feedback: { intensityLabel: "Estela y zoom", variantLabel: "Giro intenso" },
  "pixel-sort": { intensityLabel: "Umbral brillo", variantLabel: "Vertical", paramBLabel: "Longitud" },
  "point-cloud": { intensityLabel: "Densidad", variantLabel: "Blanco y negro" },
  "slit-scan": { intensityLabel: "Retardo temporal", variantLabel: "Bandas verticales" },
  "pixel-person": {
    intensityLabel: "Tamaño de píxel",
    variantLabel: "Pulso al BPM",
    paramBLabel: "Ajuste silueta (holgado ↔ ceñido)",
  },
  "person-mask": {
    intensityLabel: "Opacidad relleno",
    paramBLabel: "Ajuste silueta (holgado ↔ ceñido)",
  },
  depth: {
    intensityLabel: "Contraste 3D",
    variantLabel: "Invertir",
    paramBLabel: "Corte de fondo negro",
  },
  "gross-clip": {
    intensityLabel: "Intensidad rítmica",
  },
};

export const TRANSITIONS: Array<{ id: TransitionKind; label: string }> = [
  { id: "none", label: "Corte" },
  { id: "fade", label: "Fundido" },
  { id: "dip-black", label: "Fundido a negro" },
  { id: "zoom", label: "Zoom rápido" },
  { id: "datamosh", label: "Datamosh" },
];

export const MOTIONS: Array<{ id: MotionKind; label: string }> = [
  { id: "none", label: "Quieto" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pan-left", label: "Paneo ←" },
  { id: "pan-right", label: "Paneo →" },
];

export const TRACKING_PRESETS: Array<{ label: string; patch: Partial<TimelineClip> }> = [
  {
    label: "Rápido · Micro",
    patch: {
      trackingMode: "contrast",
      trackingInside: "none",
      trackingBg: "original",
      trackingMaxBoxes: 28,
      trackingMinSize: 2,
      trackingMaxSize: 11,
      trackingSmoothing: 14,
      trackingSensitivity: 72,
      effectIntensity: 72,
      trackingLinks: "nearest",
      trackingLabelMode: "id",
      trackingLineWidth: 1.2,
    },
  },
  {
    label: "Velocidad media",
    patch: {
      trackingMode: "movement",
      trackingInside: "none",
      trackingBg: "original",
      trackingMaxBoxes: 14,
      trackingMinSize: 3,
      trackingMaxSize: 18,
      trackingSmoothing: 46,
      trackingSensitivity: 58,
      effectIntensity: 58,
      trackingLinks: "nearest",
      trackingLabelMode: "id-xy",
      trackingLineWidth: 1.5,
    },
  },
  {
    label: "Suave · Limpio",
    patch: {
      trackingMode: "contrast",
      trackingInside: "none",
      trackingBg: "dim",
      trackingMaxBoxes: 8,
      trackingMinSize: 4,
      trackingMaxSize: 24,
      trackingSmoothing: 76,
      trackingSensitivity: 46,
      effectIntensity: 46,
      trackingLinks: "two",
      trackingLabelMode: "id-xy",
      trackingLineWidth: 1.5,
    },
  },
  {
    label: "Invertido · TD",
    patch: {
      trackingMode: "contrast",
      trackingInside: "invert",
      trackingBg: "original",
      trackingMaxBoxes: 12,
      trackingMinSize: 3,
      trackingMaxSize: 20,
      trackingSmoothing: 42,
      trackingSensitivity: 60,
      effectIntensity: 60,
      trackingLinks: "nearest",
      trackingLabelMode: "id",
      trackingLineWidth: 1.4,
    },
  },
];

export function guessBpmFromFilename(name: string, fallback: number): number {
  const m = name.match(/(?:^|[\s_\-.(\[])(\d{2,3})(?:\s*bpm)?(?:$|[\s_\-.)\]])/i);
  if (m) {
    const n = Number(m[1]);
    if (n >= 55 && n <= 230) return Math.round(n);
  }
  return fallback;
}
