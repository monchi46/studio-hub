import type { MascotVariant } from "../../core/ui/CatMascot";
import { BANK, type Q } from "./bank";

export type AbismoMode = "diario" | "ilimitado" | "tematico" | "contrarreloj" | "fiesta";

export type RarityTierId = "plancton" | "corriente" | "profundo" | "rara" | "abismal";

export interface RarityTier {
  id: RarityTierId;
  label: string;
  stamp: string;
  layerName: string;
  reaction: string;
  mascot: MascotVariant;
  minMetres: number;
  maxMetres: number;
  emoji: string;
  color: string;
  glow: string;
  bg: string;
  border: string;
}

export interface OceanZone {
  id: string;
  name: string;
  subtitle: string;
  minDepth: number;
  maxDepth: number;
  mascot: MascotVariant;
  accent: string;
}

export interface AnswerEvaluation {
  matchedIndex: number;
  canonicalAnswer: string;
  rarity: number; // 0..1 (0 = más común, 1 = más rara)
  rarityPercent: number; // 1..72 (% estimado de gente que diría esta respuesta; menor = más rara)
  rankFromRarest: number; // 1 = la más rara del banco
  totalAnswers: number;
  metres: number;
  tier: RarityTier;
  isTopRarest: boolean;
  commonExample: string;
  rarestExample: string;
}

export interface RoundRecord {
  prompt: string;
  category: string;
  skipped: boolean;
  playerIndex?: number;
  answer?: string;
  metres: number;
  tier?: RarityTier;
  rarity?: number;
  commonExample: string;
  rarestExample: string;
}

export interface DailyDiveRecord {
  dayKey: string;
  depth: number;
  records: Array<{
    prompt: string;
    category: string;
    skipped: boolean;
    answer?: string;
    metres: number;
    tierId?: RarityTierId;
    commonExample: string;
    rarestExample: string;
  }>;
}

export interface AbismoStats {
  bestDepth: number;
  bestByMode: Record<AbismoMode, number>;
  totalDives: number;
  totalAnswers: number;
  abismalCount: number;
  bestAnswerText: string;
  bestAnswerMetres: number;
}

export const RARITY_TIERS: Record<RarityTierId, RarityTier> = {
  plancton: {
    id: "plancton",
    label: "Muy común",
    stamp: "SUPERFICIE",
    layerName: "Superficie · Muy común",
    reaction: "Demasiado obvia…",
    mascot: "cansado",
    minMetres: 0,
    maxMetres: 149,
    emoji: "⬜",
    color: "#a1a1aa",
    glow: "rgba(255, 255, 255, 0.14)",
    bg: "rgba(255, 255, 255, 0.06)",
    border: "rgba(255, 255, 255, 0.14)",
  },
  corriente: {
    id: "corriente",
    label: "Común",
    stamp: "CAPA MEDIA",
    layerName: "Capa media · Común",
    reaction: "No está mal, pero sube la apuesta",
    mascot: "la_roca",
    minMetres: 150,
    maxMetres: 349,
    emoji: "▫️",
    color: "#e4e4e7",
    glow: "rgba(228, 228, 231, 0.22)",
    bg: "rgba(255, 255, 255, 0.08)",
    border: "rgba(255, 255, 255, 0.20)",
  },
  profundo: {
    id: "profundo",
    label: "Poco común",
    stamp: "PROFUNDA",
    layerName: "Subsuelo · Poco común",
    reaction: "Buen ojo, ya bajamos",
    mascot: "picaro",
    minMetres: 350,
    maxMetres: 619,
    emoji: "🟢",
    color: "#8fd6a4",
    glow: "rgba(143, 214, 164, 0.34)",
    bg: "rgba(143, 214, 164, 0.12)",
    border: "rgba(143, 214, 164, 0.34)",
  },
  rara: {
    id: "rara",
    label: "Muy nicho",
    stamp: "NICHO",
    layerName: "Zona nicho · Muy rara",
    reaction: "¡Qué respuesta más nicho!",
    mascot: "sorprendido",
    minMetres: 620,
    maxMetres: 859,
    emoji: "🟡",
    color: "#d4b88a",
    glow: "rgba(212, 184, 138, 0.38)",
    bg: "rgba(212, 184, 138, 0.14)",
    border: "rgba(212, 184, 138, 0.42)",
  },
  abismal: {
    id: "abismal",
    label: "1 en un abismo",
    stamp: "ABISMAL",
    layerName: "El Abismo · 1 en un abismo",
    reaction: "¡LOCURA TOTAL! Directo al fondo",
    mascot: "feliz_caotico",
    minMetres: 860,
    maxMetres: 1000,
    emoji: "💎",
    color: "#ffffff",
    glow: "rgba(255, 255, 255, 0.55)",
    bg: "rgba(255, 255, 255, 0.16)",
    border: "rgba(255, 255, 255, 0.55)",
  },
};

export const RARITY_TIER_LIST: RarityTier[] = [
  RARITY_TIERS.plancton,
  RARITY_TIERS.corriente,
  RARITY_TIERS.profundo,
  RARITY_TIERS.rara,
  RARITY_TIERS.abismal,
];

export const OCEAN_ZONES: OceanZone[] = [
  {
    id: "superficie",
    name: "Superficie",
    subtitle: "0 – 499 m",
    minDepth: 0,
    maxDepth: 500,
    mascot: "idle",
    accent: "#a1a1aa",
  },
  {
    id: "crepusculo",
    name: "Capa media",
    subtitle: "500 – 1.499 m",
    minDepth: 500,
    maxDepth: 1500,
    mascot: "la_roca",
    accent: "#e4e4e7",
  },
  {
    id: "medianoche",
    name: "Subsuelo",
    subtitle: "1.500 – 2.999 m",
    minDepth: 1500,
    maxDepth: 3000,
    mascot: "picaro",
    accent: "#8fd6a4",
  },
  {
    id: "abisal",
    name: "Zona Nicho",
    subtitle: "3.000 – 4.999 m",
    minDepth: 3000,
    maxDepth: 5000,
    mascot: "sorprendido",
    accent: "#d4b88a",
  },
  {
    id: "hadal",
    name: "El Abismo",
    subtitle: "+5.000 m",
    minDepth: 5000,
    maxDepth: 11000,
    mascot: "feliz_caotico",
    accent: "#ffffff",
  },
];

export const PLAYER_COLORS = [
  { name: "Jugador 1", color: "#ffffff", bg: "rgba(255, 255, 255, 0.12)", border: "rgba(255, 255, 255, 0.38)" },
  { name: "Jugador 2", color: "#8fd6a4", bg: "rgba(143, 214, 164, 0.14)", border: "rgba(143, 214, 164, 0.42)" },
  { name: "Jugador 3", color: "#d4b88a", bg: "rgba(212, 184, 138, 0.14)", border: "rgba(212, 184, 138, 0.42)" },
  { name: "Jugador 4", color: "#ff8a80", bg: "rgba(255, 138, 128, 0.14)", border: "rgba(255, 138, 128, 0.42)" },
];

export function getTierForMetres(metres: number): RarityTier {
  if (metres >= 860) return RARITY_TIERS.abismal;
  if (metres >= 620) return RARITY_TIERS.rara;
  if (metres >= 350) return RARITY_TIERS.profundo;
  if (metres >= 150) return RARITY_TIERS.corriente;
  return RARITY_TIERS.plancton;
}

export function getTierForRarity(rarity: number): RarityTier {
  const metres = Math.round(15 + Math.pow(Math.max(0, Math.min(1, rarity)), 1.85) * 985);
  return getTierForMetres(metres);
}

export function getOceanZone(depth: number): OceanZone {
  for (let i = OCEAN_ZONES.length - 1; i >= 0; i--) {
    if (depth >= OCEAN_ZONES[i].minDepth) return OCEAN_ZONES[i];
  }
  return OCEAN_ZONES[0];
}

export function formatMetres(m: number): string {
  return Math.round(m).toLocaleString("es-ES");
}

// --- Normalización y coincidencia tolerante en español ---

const SPANISH_STOPWORDS = new Set([
  "de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas", "en", "y", "e", "o", "al",
  "san", "santa", "santo", "pan", "mar", "rio", "monte", "pico", "pena", "torre", "isla", "islas",
  "gran", "nuevo", "nueva", "viejo", "vieja", "real", "nacional", "internacional", "espacial",
  "museo", "parque", "ciudad", "guerra", "teatro", "palacio", "catedral", "arte", "artes",
  "telescopio", "estacion", "festival", "club", "futbol", "juego", "videojuego", "pelicula",
  "salir", "hacer", "jugar", "ver", "ir", "estar", "tipo", "zona", "marciales",
]);

const ALIAS_MAP: Record<string, string[]> = {
  "skateboarding": ["skate", "monopatin"], "monopatin": ["skate","skateboarding"],
  "paises bajos": ["holanda", "netherlands"],
  "reino unido": ["inglaterra", "uk", "gran bretana", "reino unido de gran bretana"],
  "estados unidos": ["eeuu", "usa", "ee uu", "america", "united states"],
  "estacion espacial internacional": ["iss", "eei", "estacion espacial"],
  "telescopio espacial hubble": ["hubble", "telescopio hubble"],
  "republica checa": ["chequia"],
  "corea del sur": ["corea", "surcorea"],
  "ciudad del vaticano": ["vaticano"],
  "nueva zelanda": ["new zealand"],
  "sudafrica": ["africa del sur"],
  "arabia saudita": ["arabia saudi"],
  "emiratos arabes unidos": ["emiratos arabes", "eau", "dubai"],
  "nueva york": ["new york", "nyc"],
  "san francisco": ["sf"],
  "los angeles": ["la"],
  "barcelona": ["bcn"],
  "impr pant": ["print screen", "prt sc", "imprpant", "imp pnt"],
  "barra espaciadora": ["espacio", "space", "spacebar"],
  "retroceso": ["backspace", "borrar"],
  "escape": ["esc"],
  "suprimir": ["supr", "delete", "del"],
  "mayusculas": ["shift", "bloq mayus", "caps lock"],
  "tabulador": ["tab"],
  "control": ["ctrl"],

  // Consolas: nombre completo, abreviatura y apodos
  "nes": ["nintendo entertainment system", "nintendo electronic system", "nintendo nes", "la nes"],
  "nintendo entertainment system": ["nes", "nintendo electronic system"],
  "super nintendo": ["snes", "super nintendo entertainment system", "super famicom"],
  "snes": ["super nintendo", "super nintendo entertainment system"],
  "nintendo 64": ["n64", "nintendo sesenta y cuatro"],
  "gamecube": ["nintendo gamecube", "ngc", "gc"],
  "wii": ["nintendo wii"], "wii u": ["nintendo wii u"],
  "nintendo switch": ["switch", "la switch"], "nintendo switch 2": ["switch 2"],
  "game boy": ["gameboy", "gb"], "game boy color": ["gbc", "gameboy color"],
  "game boy advance": ["gba", "gameboy advance"], "nintendo ds": ["nds", "ds"],
  "nintendo 3ds": ["3ds"], "playstation": ["ps1", "psx", "play station", "playstation 1", "playstation one"],
  "playstation 2": ["ps2", "play station 2"], "playstation 3": ["ps3"], "playstation 4": ["ps4"],
  "playstation 5": ["ps5"], "psp": ["playstation portable"], "playstation vita": ["ps vita", "psvita", "vita"],
  "xbox": ["xbox original"], "xbox 360": ["x360"], "xbox one": ["xone"],
  "xbox series x": ["series x", "xsx"], "xbox series s": ["series s", "xss"],
  "sega mega drive": ["mega drive", "sega genesis", "genesis"], "sega master system": ["master system"],
  "sega saturn": ["saturn"], "dreamcast": ["sega dreamcast"], "atari 2600": ["atari vcs"],
  "pc engine": ["turbografx 16", "turbografx"], "neo geo": ["neogeo"],
  // Siglas y nombres completos generales
  "mma": ["artes marciales mixtas", "mixed martial arts"], "artes marciales mixtas": ["mma"],
  "rpg": ["rol", "juego de rol", "role playing game"], "rol": ["rpg", "juego de rol"],
  "fps": ["shooter en primera persona", "first person shooter", "disparos en primera persona"],
  "moba": ["multiplayer online battle arena"], "battle royale": ["br"],
  "cpu": ["procesador", "unidad central de procesamiento", "central processing unit"],
  "gpu": ["tarjeta grafica", "unidad de procesamiento grafico", "graphics processing unit"],
  "ram": ["memoria ram", "memoria de acceso aleatorio", "random access memory"],
  "memoria ram": ["ram"], "ssd": ["disco ssd", "unidad de estado solido", "solid state drive"],
  "disco ssd": ["ssd"], "hdd": ["disco duro", "hard disk drive"], "usb": ["universal serial bus"],
  "hdmi": ["high definition multimedia interface"], "gps": ["sistema de posicionamiento global", "global positioning system"],
  "pdf": ["portable document format", "formato de documento portatil"],
  "jpg": ["jpeg", "joint photographic experts group"], "jpeg": ["jpg"],
  "png": ["portable network graphics"], "gif": ["graphics interchange format"],
  "svg": ["scalable vector graphics"], "mp3": ["mpeg audio layer 3"], "mp4": ["mpeg 4"],
  "docx": ["documento de word", "word"], "xlsx": ["hoja de calculo de excel", "excel"],
  "pptx": ["presentacion de powerpoint", "powerpoint"], "html": ["hypertext markup language"],
  "css": ["hojas de estilo en cascada", "cascading style sheets"], "sql": ["structured query language"],
  "php": ["hypertext preprocessor"], "javascript": ["js"], "typescript": ["ts"],
  "c mas mas": ["c++", "cpp"], "c almohadilla": ["c#", "csharp", "c sharp"],
  "mnac": ["museo nacional de arte de cataluna", "museu nacional dart de catalunya"],
  "fib": ["festival internacional de benicassim"], "bbk live": ["bilbao bbk live"],
  "fc barcelona": ["barcelona", "barca", "futbol club barcelona"],
  "real madrid": ["madrid", "real madrid club de futbol"],
  "atletico de madrid": ["atleti", "atletico", "club atletico de madrid"],
  "sevilla fc": ["sevilla", "sevilla futbol club"], "valencia cf": ["valencia", "valencia club de futbol"],
  "rc celta": ["celta", "celta de vigo", "real club celta de vigo"],
  "ca osasuna": ["osasuna", "club atletico osasuna"], "rcd mallorca": ["mallorca", "real club deportivo mallorca"],
  "rcd espanyol": ["espanyol", "real club deportivo espanyol"], "cd leganes": ["leganes", "club deportivo leganes"],
  "ud las palmas": ["las palmas", "union deportiva las palmas"],
  "wall e": ["walle", "wall-e"], "del reves": ["inside out", "intensamente"],
  "indomable": ["brave"], "coda": ["coda senales del corazon"],
  "onu": ["organizacion de las naciones unidas", "naciones unidas", "united nations"],
  "ue": ["union europea", "european union"], "union europea": ["ue"],
  "oms": ["organizacion mundial de la salud"], "otan": ["organizacion del tratado del atlantico norte", "nato"],
  "adn": ["acido desoxirribonucleico", "dna"], "arn": ["acido ribonucleico", "rna"],
  "wifi": ["wi fi", "wireless fidelity"], "ia": ["inteligencia artificial", "ai"],
  "inteligencia artificial": ["ia", "ai"],
};

const ROMAN_NUMBERS: Record<string, string> = {
  i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10",
  xi: "11", xii: "12", xiii: "13", xiv: "14", xv: "15", xvi: "16", xvii: "17", xviii: "18", xix: "19", xx: "20",
};
const NUMBER_WORDS: Record<string, string> = {
  uno: "1", una: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5", seis: "6", siete: "7", ocho: "8", nueve: "9", diez: "10",
  once: "11", doce: "12", trece: "13", catorce: "14", quince: "15", dieciseis: "16", diecisiete: "17", dieciocho: "18", diecinueve: "19", veinte: "20",
};

export function normalizeAbismoText(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/c\+\+/g, " c mas mas ")
    .replace(/c#/g, " c almohadilla ")
    .replace(/f#/g, " f almohadilla ")
    .replace(/\.([a-z0-9]{2,5})\b/g, " $1")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`´"]/g, " ")
    .replace(/^(el|la|los|las|un|una|unos|unas)\s+/, "")
    .replace(/[^a-z0-9ñ ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Felipe II = Felipe 2 = Felipe dos; PlayStation 2 = PlayStation II.
  return cleaned
    .split(" ")
    .map((w) => ROMAN_NUMBERS[w] || NUMBER_WORDS[w] || w)
    .join(" ");
}

function singularizeWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith("ces") && w.length > 4) return w.slice(0, -3) + "z";
  if (w.endsWith("es") && w.length > 4 && /[rlndzjs]$/.test(w.slice(0, -2))) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) return w.slice(0, -1);
  return w;
}

function singularizePhrase(norm: string): string {
  return norm
    .split(" ")
    .map(singularizeWord)
    .join(" ");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return 4;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > 3) return 4;
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function buildVariants(answer: string): { full: string[]; tokens: string[] } {
  const fullSet = new Set<string>();
  const base = normalizeAbismoText(answer);
  if (base) fullSet.add(base);

  // Separar alias entre paréntesis: "Del revés (Inside Out)" -> "del reves" y "inside out"
  const parenMatch = answer.match(/\(([^)]+)\)/);
  if (parenMatch) {
    const inside = normalizeAbismoText(parenMatch[1]);
    const outside = normalizeAbismoText(answer.replace(/\([^)]*\)/g, " "));
    if (inside) fullSet.add(inside);
    if (outside) fullSet.add(outside);
  }

  // Añadir alias manuales si coinciden
  for (const variant of [...fullSet]) {
    const aliases = ALIAS_MAP[variant];
    if (aliases) {
      for (const al of aliases) fullSet.add(al);
    }
  }

  // Tokens distintivos para nombres compuestos (ej. "Edison" -> "Thomas Edison", "Hubble" -> "Telescopio espacial Hubble")
  const tokens: string[] = [];
  for (const v of fullSet) {
    const parts = v.split(" ").filter(Boolean);
    if (parts.length >= 2) {
      for (const p of parts) {
        if (p.length >= 4 && !SPANISH_STOPWORDS.has(p)) {
          tokens.push(p);
        }
      }
      // También aceptar subfrase sin la primera palabra si era genérica (ej. "Pan de masa madre" -> "masa madre")
      if (parts.length >= 3 && SPANISH_STOPWORDS.has(parts[0])) {
        const rest = parts.slice(1).filter((p, idx) => !(idx === 0 && SPANISH_STOPWORDS.has(p))).join(" ");
        if (rest.length >= 5) fullSet.add(rest);
      }
    }
  }

  return { full: [...fullSet], tokens };
}

function compactText(s: string): string {
  return singularizePhrase(s).replace(/ /g, "");
}

function phoneticText(s: string): string {
  return compactText(s)
    .replace(/h/g, "")
    .replace(/ll/g, "y")
    .replace(/qu/g, "k")
    .replace(/c(?=[ei])/g, "s")
    .replace(/z/g, "s")
    .replace(/g(?=[ei])/g, "j")
    .replace(/v/g, "b")
    .replace(/y/g, "i")
    .replace(/(.)\1+/g, "$1");
}

function uniqueHit(hits: number[]): number {
  return hits.length === 1 ? hits[0] : -1;
}

export function matchAnswerIndex(rawInput: string, answers: string[]): number {
  const normIn = normalizeAbismoText(rawInput);
  if (!normIn || normIn.length < 2) return -1;
  const singIn = singularizePhrase(normIn);

  const variantsList = answers.map((a) => buildVariants(a));

  // 1. Coincidencia exacta (incluyendo alias y paréntesis)
  for (let i = 0; i < variantsList.length; i++) {
    if (variantsList[i].full.includes(normIn)) return i;
  }

  // 2. Coincidencia singular/plural exacta
  for (let i = 0; i < variantsList.length; i++) {
    if (variantsList[i].full.some((v) => singularizePhrase(v) === singIn)) return i;
  }

  // 3. Coincidencia por token distintivo en respuestas compuestas (ej. "Edison", "Hubble", "Perdido" no si corto)
  if (normIn.length >= 4 && !SPANISH_STOPWORDS.has(normIn)) {
    const tokenHits: number[] = [];
    for (let i = 0; i < variantsList.length; i++) {
      if (
        variantsList[i].tokens.some(
          (tok) => tok === normIn || singularizeWord(tok) === singIn
        )
      ) {
        tokenHits.push(i);
      }
    }
    if (tokenHits.length === 1) return tokenHits[0];
  }

  // 3b. Alias flexible: sin espacios, orden cambiado, palabras extra o que faltan,
  // iniciales y grafías que suenan igual en español (b/v, ll/y, h muda, qu/k…).
  // Solo vale si apunta a una única respuesta, para no regalar puntos por ambigüedad.
  {
    const compactIn = compactText(normIn);
    const phoneticIn = phoneticText(normIn);
    const inTokens = singIn.split(" ").filter((t) => t && !SPANISH_STOPWORDS.has(t));
    const hits = new Set<number>();
    variantsList.forEach((variants, i) => {
      for (const v of variants.full) {
        const singV = singularizePhrase(v);
        const vTokens = singV.split(" ").filter((t) => t && !SPANISH_STOPWORDS.has(t));
        const initials = vTokens.map((t) => t[0]).join("");
        if (
          compactText(v) === compactIn ||
          (phoneticIn.length >= 4 && phoneticText(v) === phoneticIn) ||
          (initials.length >= 2 && initials === compactIn) ||
          (inTokens.length > 0 && vTokens.length > 0 &&
            (inTokens.every((t) => vTokens.includes(t)) ||
              vTokens.every((t) => inTokens.includes(t))))
        ) {
          hits.add(i);
          break;
        }
      }
    });
    const hit = uniqueHit([...hits]);
    if (hit >= 0) return hit;
  }

  // 4. Tolerancia leve de erratas (Levenshtein) sobre variantes completas
  if (normIn.length >= 5) {
    let bestIdx = -1;
    let bestDist = 3;
    let tied = false;
    for (let i = 0; i < variantsList.length; i++) {
      for (const v of variantsList[i].full) {
        const maxAllowed = v.length >= 9 ? 2 : v.length >= 5 ? 1 : 0;
        if (maxAllowed === 0) continue;
        const d = levenshtein(normIn, v);
        if (d <= maxAllowed && d < bestDist) {
          bestDist = d;
          bestIdx = i;
          tied = false;
        } else if (d <= maxAllowed && d === bestDist && i !== bestIdx) {
          tied = true;
        }
      }
    }
    if (bestIdx >= 0 && !tied) return bestIdx;
  }

  return -1;
}

export function suggestAbismoAnswer(rawInput: string, answers: string[]): string | null {
  const normIn = normalizeAbismoText(rawInput);
  if (normIn.length < 3) return null;
  let best: string | null = null; let bestScore = Infinity; let tied=false;
  answers.forEach((answer)=>{
    for (const v of buildVariants(answer).full) {
      const d = levenshtein(normIn, v);
      const score = d / Math.max(normIn.length, v.length);
      const close = d <= (v.length>=12?3:v.length>=7?2:1) || score <= .34;
      if (close && score < bestScore-.001) {best=answer;bestScore=score;tied=false;}
      else if (close && Math.abs(score-bestScore)<=.001 && best!==answer) tied=true;
    }
  });
  return tied ? null : best;
}

export function evaluateAbismoAnswer(rawInput: string, q: Q): AnswerEvaluation | null {
  const idx = matchAnswerIndex(rawInput, q.answers);
  if (idx < 0) return null;

  const total = q.answers.length;
  const rarity = total <= 1 ? 1 : idx / (total - 1);
  // Curva cuadrática suave idéntica en espíritu a la fórmula original (10 m → 1.000 m)
  const metres = Math.round(15 + Math.pow(rarity, 1.85) * 985);
  const tier = getTierForRarity(rarity);
  // % estimado de jugadores que dirían esa respuesta (común ~68%, abismal ~1%)
  const rarityPercent = Math.max(1, Math.min(72, Math.round(Math.pow(1 - rarity, 1.65) * 70 + 1)));

  return {
    matchedIndex: idx,
    canonicalAnswer: q.answers[idx],
    rarity,
    rarityPercent,
    rankFromRarest: total - idx,
    totalAnswers: total,
    metres,
    tier,
    isTopRarest: idx === total - 1,
    commonExample: q.answers[0],
    rarestExample: q.answers[total - 1],
  };
}

// --- PRNG determinista (Mulberry32) + Fisher-Yates ---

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

function fisherYates<T>(items: T[], rnd: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function getMadridDayKey(): string {
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Madrid",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function pickQuestions(mode: AbismoMode, category: string, playerCount = 2, fiestaRounds = 4): Q[] {
  const pool = mode === "tematico" ? BANK.filter((q) => q.category === category) : [...BANK];
  if (mode === "diario") {
    const dayKey = getMadridDayKey();
    let hash = 2166136261;
    for (let i = 0; i < dayKey.length; i++) {
      hash ^= dayKey.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    // Intentar variedad de categorías en el reto diario (10 preguntas)
    const shuffled = fisherYates(pool, mulberry32(hash));
    const picked: Q[] = [];
    const usedCats = new Set<string>();
    for (const q of shuffled) {
      if (!usedCats.has(q.category)) {
        picked.push(q);
        usedCats.add(q.category);
        if (picked.length >= 10) break;
      }
    }
    if (picked.length < 10) {
      for (const q of shuffled) {
        if (!picked.includes(q)) {
          picked.push(q);
          if (picked.length >= 10) break;
        }
      }
    }
    return picked;
  }

  const shuffled = fisherYates(pool, Math.random);
  if (mode === "ilimitado" || mode === "contrarreloj") return shuffled;
  if (mode === "tematico") return shuffled;
  // Fiesta: rondas elegidas por jugador (múltiplo exacto para que todos jueguen igual)
  const fiestaCount = Math.max(playerCount, playerCount * Math.max(1, fiestaRounds));
  const out: Q[] = [];
  while (out.length < fiestaCount) out.push(...fisherYates(pool, Math.random));
  return out.slice(0, fiestaCount);
}

// --- Persistencia local ---

const BEST_KEY = "abismo-best";
const STATS_KEY = "abismo-stats-v1";
const DAILY_KEY = "abismo-daily-v1";
const DAILY_PROGRESS_KEY = "abismo-daily-progress-v1";
const SOUND_KEY = "abismo-sound-v1";

export function loadAbismoStats(): AbismoStats {
  const legacyBest = Number(localStorage.getItem(BEST_KEY) || 0) || 0;
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AbismoStats>;
      const modes: AbismoMode[] = ["diario", "ilimitado", "tematico", "contrarreloj", "fiesta"];
      const bestByMode = Object.fromEntries(
        modes.map((m) => [m, Number((parsed as AbismoStats).bestByMode?.[m] || 0)])
      ) as Record<AbismoMode, number>;
      return {
        bestDepth: Math.max(legacyBest, Number(parsed.bestDepth || 0), ...Object.values(bestByMode)),
        bestByMode,
        totalDives: Number(parsed.totalDives || 0),
        totalAnswers: Number(parsed.totalAnswers || 0),
        abismalCount: Number(parsed.abismalCount || 0),
        bestAnswerText: parsed.bestAnswerText || "",
        bestAnswerMetres: Number(parsed.bestAnswerMetres || 0),
      };
    }
  } catch {
    /* ignore */
  }
  return {
    bestDepth: legacyBest,
    bestByMode: { diario: 0, ilimitado: 0, tematico: 0, contrarreloj: 0, fiesta: 0 },
    totalDives: 0,
    totalAnswers: 0,
    abismalCount: 0,
    bestAnswerText: "",
    bestAnswerMetres: 0,
  };
}

export function saveAbismoStats(next: AbismoStats): void {
  try {
    localStorage.setItem(BEST_KEY, String(next.bestDepth));
    localStorage.setItem(STATS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function loadTodayDailyDive(): DailyDiveRecord | null {
  const dayKey = getMadridDayKey();
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyDiveRecord;
    if (parsed && parsed.dayKey === dayKey) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

export function saveTodayDailyDive(depth: number, records: RoundRecord[]): DailyDiveRecord {
  const entry: DailyDiveRecord = {
    dayKey: getMadridDayKey(),
    depth,
    records: records.map((r) => ({
      prompt: r.prompt,
      category: r.category,
      skipped: r.skipped,
      answer: r.answer,
      metres: r.metres,
      tierId: r.tier?.id,
      commonExample: r.commonExample,
      rarestExample: r.rarestExample,
    })),
  };
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(entry));
    localStorage.removeItem(DAILY_PROGRESS_KEY);
  } catch {
    /* ignore */
  }
  return entry;
}

export interface DailyProgress {
  dayKey: string;
  depth: number;
  roundIndex: number;
  records: DailyDiveRecord["records"];
}

export function loadDailyProgress(): DailyProgress | null {
  try {
    const raw = localStorage.getItem(DAILY_PROGRESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyProgress;
    if (parsed && parsed.dayKey === getMadridDayKey() && Array.isArray(parsed.records)) return parsed;
  } catch { /* ignore */ }
  return null;
}

export function saveDailyProgress(depth: number, roundIndex: number, records: RoundRecord[]): void {
  try {
    const entry: DailyProgress = {
      dayKey: getMadridDayKey(), depth, roundIndex,
      records: records.map((r) => ({
        prompt: r.prompt, category: r.category, skipped: r.skipped, answer: r.answer,
        metres: r.metres, tierId: r.tier?.id, commonExample: r.commonExample, rarestExample: r.rarestExample,
      })),
    };
    localStorage.setItem(DAILY_PROGRESS_KEY, JSON.stringify(entry));
  } catch { /* ignore */ }
}

export function clearDailyProgress(): void {
  try { localStorage.removeItem(DAILY_PROGRESS_KEY); } catch { /* ignore */ }
}

export function loadSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function saveSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function buildAbismoShareText(
  modeLabel: string,
  depth: number,
  records: RoundRecord[],
  dayKey?: string
): string {
  const zone = getOceanZone(depth);
  const strip = records
    .map((r) => (r.skipped ? "⬛" : r.tier?.emoji ?? "🔵"))
    .join("");
  const title = dayKey ? `🌊 Abismo Diario · ${dayKey}` : `🌊 Abismo · ${modeLabel}`;
  const bestHit = records.reduce<RoundRecord | null>(
    (acc, r) => (!r.skipped && (!acc || r.metres > acc.metres) ? r : acc),
    null
  );
  const bestLine = bestHit?.answer ? `\n💎 Mejor jugada: «${bestHit.answer}» (+${formatMetres(bestHit.metres)} m)` : "";
  return `${title}\n⬇️ ${formatMetres(depth)} m (${zone.name})\n${strip}${bestLine}\nmonchihub`;
}

// --- Efectos de sonido sintetizados (Web Audio API, sin archivos externos) ---

let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

export const abismoSfx = {
  /** Tick agudo ascendente mientras la barra de rareza avanza (suspense tipo Krillion / OneInAMoon) */
  tick(progress01: number, enabled: boolean) {
    if (!enabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      const freq = 260 + Math.pow(Math.max(0, Math.min(1, progress01)), 1.4) * 580;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.045);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    } catch {
      /* ignore */
    }
  },

  /** Impacto al aterrizar el sello de rareza */
  impact(tierId: RarityTierId, enabled: boolean) {
    if (!enabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const chords: Record<RarityTierId, number[]> = {
        plancton: [220, 261.6],
        corriente: [293.7, 369.9],
        profundo: [329.6, 440, 523.3],
        rara: [392, 493.9, 587.3, 784],
        abismal: [440, 554.4, 659.3, 880, 1108.7],
      };
      const notes = chords[tierId];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = tierId === "abismal" || tierId === "rara" ? "triangle" : "sine";
        const t0 = now + idx * 0.045;
        const dur = tierId === "abismal" ? 0.52 : 0.34;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(tierId === "abismal" ? 0.09 : 0.07, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      });
    } catch {
      /* ignore */
    }
  },

  /** Rechazo suave cuando la respuesta no está en el banco */
  reject(enabled: boolean) {
    if (!enabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [175, 138].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        const t0 = now + idx * 0.085;
        osc.frequency.setValueAtTime(freq, t0);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.82, t0 + 0.08);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(0.07, t0 + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.1);
      });
    } catch {
      /* ignore */
    }
  },
};
