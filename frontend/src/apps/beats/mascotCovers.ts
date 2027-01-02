import { MASCOT_SRC, type MascotVariant } from "../../core/ui/CatMascot";

/*
 * Portadas preset del gatito (GIF animados de frontend/public/mascot/).
 *
 * Sin backend nuevo: la elección se guarda reutilizando el campo ya
 * existente `cover_finish` de beats.projects, con el valor
 * "mascot:<variante>" (p. ej. "mascot:cascos"). El backend lo acepta tal
 * cual (string libre, max_length=40) tanto al crear el proyecto
 * (POST /api/beats/projects) como al actualizarlo
 * (PATCH /api/beats/projects/{id}).
 *
 * Detalles del backend que hacen viable la vía preset (verificado en
 * backend/app/apps/beats_router.py):
 *  - Subir una portada propia (POST .../cover) pone cover_finish = NULL,
 *    así que una subida siempre gana al preset sin tocar nada más.
 *  - En el PATCH, cover_finish = "" se guarda como NULL (limpia el
 *    preset); cover_finish = null se ignora y NO limpia. Para quitar el
 *    preset hay que mandar "" explícitamente.
 *  - Elegir una portada guardada (cover_id) no limpia cover_finish, así
 *    que al hacerlo hay que mandar también cover_finish: "".
 *
 * Orden de resolución de la portada que se pinta:
 *  1. Preset del gato guardado en cover_finish ("mascot:<variante>").
 *  2. Portada subida (cover_url de B2).
 *  3. Por defecto, un GIF del gato rotando según el id del proyecto.
 */

export interface MascotCover {
  /** Id para selectores de portada: "mascot:<variante>". */
  id: string;
  variant: MascotVariant;
  /** Ruta pública del GIF: "/mascot/<archivo>.gif". */
  url: string;
  label: string;
}

const MASCOT_COVER_LABELS: Record<MascotVariant, string> = {
  idle: "Gatito sentado",
  cascos: "Gatito con cascos",
  ovillo: "Gatito con ovillo",
  vinilo: "Gatito y vinilo",
  vueltas: "Gatito dando vueltas",
  mosca: "Gatito y la mosca",
  cansado: "Gatito cansado",
  loading: "Gatito volteretas",
  lengua: "Gatito lengua",
  error: "Gatito apenado",
  sorprendido: "Gatito sorprendido",
  picaro: "Gatito pícaro",
  la_roca: "Gatito La Roca",
  lagrima: "Gatito lágrima B&N",
  llorando: "Gatito llorando",
  feliz_caotico: "Gatito feliz caótico",
  taladro: "Gatito taladro",
  camara: "Gatito Digicam",
  claqueta: "Gatito director",
  buzo: "Gatito buzo",
  gamer: "Gatito gamer",
  cantando: "Gatito cantando",
  nube_sync: "Gatito nube sync",
  dj_mesa: "Gatito DJ",
  turbo: "Gatito turbo >>",
};

/** Los 25 GIF del gato, en orden de selector (cascos primero: es el de Beats). */
export const MASCOT_COVER_VARIANTS: MascotVariant[] = [
  "cascos",
  "dj_mesa",
  "cantando",
  "turbo",
  "camara",
  "claqueta",
  "buzo",
  "gamer",
  "nube_sync",
  "idle",
  "ovillo",
  "vinilo",
  "vueltas",
  "mosca",
  "sorprendido",
  "lengua",
  "picaro",
  "la_roca",
  "feliz_caotico",
  "taladro",
  "cansado",
  "loading",
  "lagrima",
  "llorando",
  "error",
];

export const MASCOT_COVERS: MascotCover[] = MASCOT_COVER_VARIANTS.map((variant) => ({
  id: `mascot:${variant}`,
  variant,
  url: MASCOT_SRC[variant],
  label: MASCOT_COVER_LABELS[variant],
}));

/** Portada por defecto al crear un proyecto: el gato con cascos. */
export const DEFAULT_MASCOT_COVER_ID = "mascot:cascos";

/*
 * Variantes agradables para el fallback automático (sin portada elegida ni
 * subida). Se dejan fuera cansado/error/loading/lagrima/llorando: existen como
 * elección manual, pero no como portada sorpresa de un proyecto nuevo.
 */
const FALLBACK_VARIANTS: MascotVariant[] = [
  "cascos",
  "dj_mesa",
  "cantando",
  "turbo",
  "camara",
  "claqueta",
  "buzo",
  "gamer",
  "nube_sync",
  "idle",
  "ovillo",
  "vinilo",
  "vueltas",
  "mosca",
  "sorprendido",
  "lengua",
  "picaro",
  "la_roca",
  "feliz_caotico",
  "taladro",
];

/** Valor a guardar en cover_finish para una variante del gato. */
export function mascotCoverFinish(variant: MascotVariant): string {
  return `mascot:${variant}`;
}

/** Variante del gato guardada en cover_finish, o null si no hay preset. */
export function parseMascotCoverFinish(
  coverFinish: string | null | undefined
): MascotVariant | null {
  if (!coverFinish || !coverFinish.startsWith("mascot:")) return null;
  const variant = coverFinish.slice("mascot:".length) as MascotVariant;
  return variant in MASCOT_SRC ? variant : null;
}

/** ¿Esta URL es un GIF del gato? Para pintarlo contain + pixelated sobre negro. */
export function isMascotCoverUrl(url: string | null | undefined): boolean {
  return Boolean(url && /\/mascot\/[^/]+\.gif($|\?)/.test(url));
}

/** GIF del gato por defecto para un proyecto sin portada, rotando por id. */
export function fallbackMascotCoverForId(seed?: string | null): string {
  if (!seed) return MASCOT_SRC.cascos;
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return MASCOT_SRC[FALLBACK_VARIANTS[h % FALLBACK_VARIANTS.length]];
}

export interface BeatCoverSource {
  cover_url?: string | null;
  cover_finish?: string | null;
  /** Id del proyecto (o semilla estable) para el gato por defecto. */
  seed?: string | null;
}

/**
 * URL de portada a pintar: preset del gato > portada subida > gato por
 * defecto. Nunca devuelve vacío.
 */
export function resolveBeatCoverUrl(source: BeatCoverSource): string {
  const preset = parseMascotCoverFinish(source.cover_finish);
  if (preset) return MASCOT_SRC[preset];
  if (source.cover_url) return source.cover_url;
  return fallbackMascotCoverForId(source.seed);
}
