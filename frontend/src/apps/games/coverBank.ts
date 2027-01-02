/**
 * Banco curado de portadas icónicas y súper reconocibles para «Adivina la Portada».
 * Cada disco tiene colores de respaldo por si el usuario está sin red, pero en vivo
 * carga la portada oficial HD (600×600) mediante iTunes Search API + Songless.
 */

import { getMadridDayKey, hashSeed, mulberry32, normalizeMusicText } from "./gamesShared";

export type CoverPack = "all" | "es_latam" | "global";

export interface CoverItem {
  id: string;
  album: string;
  artist: string;
  year: number;
  genre: string;
  pack: Exclude<CoverPack, "all">;
  /** Alias frecuentes (abreviaturas o títulos sin acento) para facilitar acertar. */
  aliases?: string[];
  /** Colores representativos de la portada real (respaldo si no carga la red). */
  colors: [string, string];
  /** Opcional: URL directa cuando viene de Spotify / Songless. */
  coverUrl?: string;
}

export const COVER_PACKS: Array<{ id: CoverPack; label: string; desc: string }> = [
  { id: "all", label: "Mix Completo", desc: "Todas las portadas icónicas" },
  { id: "es_latam", label: "España & Latam", desc: "El Madrileño, Motomami, Un Verano Sin Ti…" },
  { id: "global", label: "Hip Hop & Pop Global", desc: "Astroworld, Blonde, IGOR, After Hours…" },
];

export const COVER_BANK: CoverItem[] = [
  // --- ESPAÑA & LATAM (28 portadas inconfundibles) ---
  { id: "c-madrileno", album: "El Madrileño", artist: "C. Tangana", year: 2021, genre: "Urbano / Folclore España", pack: "es_latam", aliases: ["madrileno"], colors: ["#2b211a", "#c8a97e"] },
  { id: "c-motomami", album: "MOTOMAMI", artist: "Rosalía", year: 2022, genre: "Pop Experimental · España", pack: "es_latam", colors: ["#181415", "#e23a3a"] },
  { id: "c-mal-querer", album: "El Mal Querer", artist: "Rosalía", year: 2018, genre: "Flamenco Pop · España", pack: "es_latam", aliases: ["mal querer"], colors: ["#f1e5d1", "#c58f52"] },
  { id: "c-dqe", album: "DONDE QUIERO ESTAR", artist: "Quevedo", year: 2023, genre: "Urbano · España", pack: "es_latam", aliases: ["dqe"], colors: ["#1b2d3c", "#74a5c7"] },
  { id: "c-buenas-noches", album: "BUENAS NOCHES", artist: "Quevedo", year: 2024, genre: "Urbano · España", pack: "es_latam", colors: ["#0b132b", "#3a506b"] },
  { id: "c-mmcd", album: "Me Muevo Con Dios", artist: "Cruz Cafuné", year: 2023, genre: "Hip Hop / R&B · España", pack: "es_latam", aliases: ["mmcd"], colors: ["#1d2b24", "#d6b57c"] },
  { id: "c-sakura", album: "SAKURA", artist: "Saiko", year: 2024, genre: "Urbano · España", pack: "es_latam", colors: ["#2a1521", "#f4a7c2"] },
  { id: "c-la-joia", album: "La Joia", artist: "Bad Gyal", year: 2024, genre: "Dancehall / Urbano · España", pack: "es_latam", colors: ["#261324", "#e38fb6"] },
  { id: "c-reinsertado", album: "Reinsertado", artist: "Morad", year: 2023, genre: "Drill / Urbano · España", pack: "es_latam", colors: ["#18202c", "#7d90a8"] },
  { id: "c-torii-yama", album: "Torii Yama", artist: "Dellafuente", year: 2024, genre: "Folclore Urbano · España", pack: "es_latam", colors: ["#1d241e", "#b84032"] },
  { id: "c-afrolova", album: "AfroLOVA' 23", artist: "Rels B", year: 2023, genre: "Urbano / R&B · España", pack: "es_latam", aliases: ["afrolova"], colors: ["#2e1b12", "#e08b43"] },
  { id: "c-uvst", album: "Un Verano Sin Ti", artist: "Bad Bunny", year: 2022, genre: "Reggaetón · Puerto Rico", pack: "es_latam", aliases: ["uvst"], colors: ["#ff7b54", "#66c7f4"] },
  { id: "c-yhlqmdlg", album: "YHLQMDLG", artist: "Bad Bunny", year: 2020, genre: "Reggaetón · Puerto Rico", pack: "es_latam", colors: ["#1c1938", "#e85d99"] },
  { id: "c-dtmf", album: "DeBÍ TiRAR MáS FOToS", artist: "Bad Bunny", year: 2025, genre: "Urbano · Puerto Rico", pack: "es_latam", aliases: ["dtmf", "debi tirar mas fotos"], colors: ["#284b2a", "#d9e3c6"] },
  { id: "c-nadie-sabe", album: "nadie sabe lo que va a pasar mañana", artist: "Bad Bunny", year: 2023, genre: "Trap · Puerto Rico", pack: "es_latam", aliases: ["nadie sabe"], colors: ["#1c1b1d", "#9e9891"] },
  { id: "c-msb", album: "MAÑANA SERÁ BONITO", artist: "KAROL G", year: 2023, genre: "Reggaetón · Colombia", pack: "es_latam", aliases: ["msb", "manana sera bonito"], colors: ["#f4a8b8", "#f7e38c"] },
  { id: "c-ferxxo", album: "FERXXOCALIPSIS", artist: "Feid", year: 2023, genre: "Reggaetón · Colombia", pack: "es_latam", colors: ["#0e2412", "#34d058"] },
  { id: "c-fcf", album: "FELIZ CUMPLEAÑOS FERXXO", artist: "Feid", year: 2022, genre: "Reggaetón · Colombia", pack: "es_latam", aliases: ["feliz cumpleanos ferxxo"], colors: ["#102e16", "#4ade80"] },
  { id: "c-data", album: "DATA", artist: "Tainy", year: 2023, genre: "Urbano / Electrónica · Puerto Rico", pack: "es_latam", colors: ["#1a1f24", "#72b6a1"] },
  { id: "c-saturno", album: "SATURNO", artist: "Rauw Alejandro", year: 2022, genre: "Reggaetón / Synth · Puerto Rico", pack: "es_latam", colors: ["#0c1329", "#3b82f6"] },
  { id: "c-vice-versa", album: "VICE VERSA", artist: "Rauw Alejandro", year: 2021, genre: "Reggaetón / R&B · Puerto Rico", pack: "es_latam", colors: ["#281326", "#f472b6"] },
  { id: "c-cosa-nuestra", album: "Cosa Nuestra", artist: "Rauw Alejandro", year: 2024, genre: "Urbano / Salsa · Puerto Rico", pack: "es_latam", colors: ["#2e1a14", "#c79a63"] },
  { id: "c-estrella", album: "ESTRELLA", artist: "Mora", year: 2023, genre: "Reggaetón · Puerto Rico", pack: "es_latam", colors: ["#131325", "#a78bfa"] },
  { id: "c-microdosis", album: "MICRODOSIS", artist: "Mora", year: 2022, genre: "Reggaetón · Puerto Rico", pack: "es_latam", colors: ["#1a1426", "#ec4899"] },
  { id: "c-ameri", album: "AMERI", artist: "Duki", year: 2024, genre: "Trap · Argentina", pack: "es_latam", colors: ["#1f1416", "#e05a47"] },
  { id: "c-3men2", album: "3MEN2 KBRN", artist: "Eladio Carrión", year: 2023, genre: "Trap · Puerto Rico", pack: "es_latam", aliases: ["tremendo cabron"], colors: ["#1a1816", "#d4b88a"] },
  { id: "c-colores", album: "Colores", artist: "J Balvin", year: 2020, genre: "Reggaetón · Colombia", pack: "es_latam", colors: ["#f59e0b", "#ef4444"] },
  { id: "c-ultimo-baile", album: "EL ÚLTIMO BAILE", artist: "Trueno", year: 2024, genre: "Hip Hop · Argentina", pack: "es_latam", aliases: ["el ultimo baile"], colors: ["#141b2d", "#60a5fa"] },

  // --- GLOBAL (28 portadas icónicas) ---
  { id: "c-astro", album: "ASTROWORLD", artist: "Travis Scott", year: 2018, genre: "Trap / Hip Hop · USA", pack: "global", colors: ["#2d1d12", "#f5b041"] },
  { id: "c-utopia", album: "UTOPIA", artist: "Travis Scott", year: 2023, genre: "Trap / Hip Hop · USA", pack: "global", colors: ["#161515", "#7a7570"] },
  { id: "c-rodeo", album: "Rodeo", artist: "Travis Scott", year: 2015, genre: "Trap · USA", pack: "global", colors: ["#241f1c", "#b89f86"] },
  { id: "c-blonde", album: "Blonde", artist: "Frank Ocean", year: 2016, genre: "R&B Alternativo · USA", pack: "global", aliases: ["blond"], colors: ["#e8e8e6", "#4f8a5b"] },
  { id: "c-channel-orange", album: "channel ORANGE", artist: "Frank Ocean", year: 2012, genre: "R&B · USA", pack: "global", colors: ["#f97316", "#fb923c"] },
  { id: "c-igor", album: "IGOR", artist: "Tyler, The Creator", year: 2019, genre: "Hip Hop / Neo-Soul · USA", pack: "global", colors: ["#f4a6b8", "#1f1d1e"] },
  { id: "c-flower-boy", album: "Flower Boy", artist: "Tyler, The Creator", year: 2017, genre: "Hip Hop · USA", pack: "global", colors: ["#d97706", "#facc15"] },
  { id: "c-damn", album: "DAMN.", artist: "Kendrick Lamar", year: 2017, genre: "Hip Hop · USA", pack: "global", aliases: ["damn"], colors: ["#8c1c1c", "#d93636"] },
  { id: "c-gkmc", album: "good kid, m.A.A.d city", artist: "Kendrick Lamar", year: 2012, genre: "Hip Hop · USA", pack: "global", aliases: ["gkmc", "good kid maad city"], colors: ["#292c27", "#a8a290"] },
  { id: "c-gnx", album: "GNX", artist: "Kendrick Lamar", year: 2024, genre: "Hip Hop · USA", pack: "global", colors: ["#18181b", "#d4d4d8"] },
  { id: "c-after-hours", album: "After Hours", artist: "The Weeknd", year: 2020, genre: "Pop / Synth R&B · Canadá", pack: "global", colors: ["#3b0a0a", "#c92a2a"] },
  { id: "c-starboy", album: "Starboy", artist: "The Weeknd", year: 2016, genre: "Pop / R&B · Canadá", pack: "global", colors: ["#7f1d1d", "#2563eb"] },
  { id: "c-grad", album: "Graduation", artist: "Kanye West", year: 2007, genre: "Hip Hop · USA", pack: "global", colors: ["#6b21a8", "#ec4899"] },
  { id: "c-mbdtf", album: "My Beautiful Dark Twisted Fantasy", artist: "Kanye West", year: 2010, genre: "Hip Hop · USA", pack: "global", aliases: ["mbdtf"], colors: ["#991b1b", "#eab308"] },
  { id: "c-wlr", album: "Whole Lotta Red", artist: "Playboi Carti", year: 2020, genre: "Trap / Rage · USA", pack: "global", aliases: ["wlr"], colors: ["#141414", "#dc2626"] },
  { id: "c-die-lit", album: "Die Lit", artist: "Playboi Carti", year: 2018, genre: "Trap · USA", pack: "global", colors: ["#181818", "#9ca3af"] },
  { id: "c-sos", album: "SOS", artist: "SZA", year: 2022, genre: "R&B · USA", pack: "global", colors: ["#172554", "#38bdf8"] },
  { id: "c-ctrl", album: "Ctrl", artist: "SZA", year: 2017, genre: "R&B · USA", pack: "global", colors: ["#1e3a1e", "#84cc16"] },
  { id: "c-take-care", album: "Take Care", artist: "Drake", year: 2011, genre: "Hip Hop / R&B · Canadá", pack: "global", colors: ["#2b1e10", "#c49a52"] },
  { id: "c-views", album: "Views", artist: "Drake", year: 2016, genre: "Hip Hop / R&B · Canadá", pack: "global", colors: ["#334155", "#cbd5e1"] },
  { id: "c-heroes", album: "HEROES & VILLAINS", artist: "Metro Boomin", year: 2022, genre: "Trap · USA", pack: "global", aliases: ["heroes and villains"], colors: ["#26130e", "#f97316"] },
  { id: "c-currents", album: "Currents", artist: "Tame Impala", year: 2015, genre: "Psychedelic Pop · Australia", pack: "global", colors: ["#4c1d95", "#d946ef"] },
  { id: "c-ram", album: "Random Access Memories", artist: "Daft Punk", year: 2013, genre: "Electrónica · Francia", pack: "global", aliases: ["ram"], colors: ["#111113", "#d4b88a"] },
  { id: "c-hmhas", album: "HIT ME HARD AND SOFT", artist: "Billie Eilish", year: 2024, genre: "Pop Alternativo · USA", pack: "global", aliases: ["hmhas"], colors: ["#0c2340", "#1e3a8a"] },
  { id: "c-brat", album: "BRAT", artist: "Charli xcx", year: 2024, genre: "Hyperpop / Club · UK", pack: "global", colors: ["#8ace00", "#111111"] },
  { id: "c-btd", album: "Born to Die", artist: "Lana Del Rey", year: 2012, genre: "Indie Pop · USA", pack: "global", colors: ["#1e3a5f", "#e2d5c4"] },
  { id: "c-fhd", album: "2014 Forest Hills Drive", artist: "J. Cole", year: 2014, genre: "Hip Hop · USA", pack: "global", aliases: ["forest hills drive"], colors: ["#1f2937", "#84a98c"] },
  { id: "c-thriller", album: "Thriller", artist: "Michael Jackson", year: 1982, genre: "Pop · USA", pack: "global", colors: ["#1c1917", "#f5f5f4"] },
];

export function getDailyCover(dayKey: string = getMadridDayKey()): CoverItem {
  const rng = mulberry32(hashSeed(`monchihub-cover-${dayKey}`));
  return COVER_BANK[Math.floor(rng() * COVER_BANK.length)];
}

export function matchCoverGuess(
  rawInput: string,
  target: CoverItem,
  allItems: CoverItem[]
): { kind: "exact" | "same_artist" | "miss"; matchedItem?: CoverItem } {
  const norm = normalizeMusicText(rawInput);
  if (!norm) return { kind: "miss" };

  const targetTitle = normalizeMusicText(target.album);
  const targetArtist = normalizeMusicText(target.artist);
  const targetAliases = (target.aliases ?? []).map(normalizeMusicText);

  const isTargetMatch =
    norm === targetTitle ||
    norm === normalizeMusicText(`${target.album} ${target.artist}`) ||
    targetAliases.includes(norm) ||
    (norm.length >= 4 && targetTitle.includes(norm) && norm.length >= targetTitle.length * 0.65);

  if (isTargetMatch) {
    return { kind: "exact", matchedItem: target };
  }

  // Comprobar si eligió otro disco del mismo artista o escribió solo el nombre del artista
  const pickedOther = allItems.find(
    (item) =>
      normalizeMusicText(item.album) === norm ||
      normalizeMusicText(`${item.album} ${item.artist}`) === norm
  );
  if (pickedOther) {
    if (normalizeMusicText(pickedOther.artist) === targetArtist) {
      return { kind: "same_artist", matchedItem: pickedOther };
    }
    return { kind: "miss", matchedItem: pickedOther };
  }

  if (norm === targetArtist || (norm.length >= 4 && targetArtist.includes(norm))) {
    return { kind: "same_artist" };
  }

  return { kind: "miss" };
}
