/**
 * Banco curado para Higher or Lower Musical.
 * Enfocado en artistas y discos MUY reconocibles (España, Latam y Global)
 * para que las partidas sean justas, divertidas y sin nombres oscuros.
 */

export type HigherLowerPack = "all" | "es" | "latam" | "global";

export interface HigherLowerArtist {
  id: string;
  name: string;
  pack: Exclude<HigherLowerPack, "all">;
  tag: string;
  /** Oyentes mensuales aproximados en Spotify (en millones, ordenados con criterio realista). */
  monthlyListenersM: number;
  /** Disco o tema icónico para portada de respaldo y referencia visual. */
  signature: string;
  accent: string;
}

export interface HigherLowerRelease {
  id: string;
  title: string;
  artist: string;
  year: number;
  pack: Exclude<HigherLowerPack, "all">;
  accent: string;
}

export const HIGHER_LOWER_PACKS: Array<{
  id: HigherLowerPack;
  label: string;
  desc: string;
}> = [
  { id: "all", label: "Todo mezclado", desc: "España, Latam y Global" },
  { id: "es", label: "Urbano España", desc: "Quevedo, Rosalía, Morad, Saiko…" },
  { id: "latam", label: "Latam & Reggaetón", desc: "Bad Bunny, Feid, Duki, Bizarrap…" },
  { id: "global", label: "Global & Hip Hop", desc: "The Weeknd, Travis, Drake, Kendrick…" },
];

export const HIGHER_LOWER_ARTISTS: HigherLowerArtist[] = [
  // --- URBANO & POP ESPAÑA (22 súper conocidos) ---
  { id: "rosalia", name: "Rosalía", pack: "es", tag: "España · Pop / Urbano", monthlyListenersM: 28.4, signature: "MOTOMAMI", accent: "#ff8a80" },
  { id: "quevedo", name: "Quevedo", pack: "es", tag: "España · Urbano", monthlyListenersM: 26.8, signature: "DONDE QUIERO ESTAR", accent: "#8fd6a4" },
  { id: "rels-b", name: "Rels B", pack: "es", tag: "España · Urbano / R&B", monthlyListenersM: 21.6, signature: "a new star (1993)", accent: "#d4b88a" },
  { id: "morad", name: "Morad", pack: "es", tag: "España · Drill / Urbano", monthlyListenersM: 15.8, signature: "Reinsertado", accent: "#93c5fd" },
  { id: "aitana", name: "Aitana", pack: "es", tag: "España · Pop", monthlyListenersM: 14.2, signature: "alpha", accent: "#c4b5fd" },
  { id: "saiko", name: "Saiko", pack: "es", tag: "España · Urbano", monthlyListenersM: 12.9, signature: "SAKURA", accent: "#f9a8d4" },
  { id: "lola-indigo", name: "Lola Índigo", pack: "es", tag: "España · Pop / Urbano", monthlyListenersM: 11.4, signature: "EL DRAGÓN", accent: "#8fd6a4" },
  { id: "c-tangana", name: "C. Tangana", pack: "es", tag: "España · Urbano", monthlyListenersM: 10.6, signature: "El Madrileño", accent: "#d4b88a" },
  { id: "bad-gyal", name: "Bad Gyal", pack: "es", tag: "España · Dancehall / Urbano", monthlyListenersM: 9.8, signature: "La Joia", accent: "#f9a8d4" },
  { id: "omar-montes", name: "Omar Montes", pack: "es", tag: "España · Flamenco Urbano", monthlyListenersM: 8.7, signature: "Quejíos de un Maleante", accent: "#d4b88a" },
  { id: "rvfv", name: "RVFV", pack: "es", tag: "España · Afro / Urbano", monthlyListenersM: 8.1, signature: "El Tiburón", accent: "#93c5fd" },
  { id: "jc-reyes", name: "JC Reyes", pack: "es", tag: "España · Urbano", monthlyListenersM: 7.4, signature: "Nacer de Nuevo", accent: "#ff8a80" },
  { id: "cruz-cafune", name: "Cruz Cafuné", pack: "es", tag: "España · Hip Hop / R&B", monthlyListenersM: 5.9, signature: "Me Muevo Con Dios", accent: "#d4b88a" },
  { id: "dellafuente", name: "Dellafuente", pack: "es", tag: "España · Folclore Urbano", monthlyListenersM: 4.8, signature: "Torii Yama", accent: "#8fd6a4" },
  { id: "natos-y-waor", name: "Natos y Waor", pack: "es", tag: "España · Rap", monthlyListenersM: 3.9, signature: "Luna Llena", accent: "#cbd5e1" },
  { id: "kidd-keo", name: "Kidd Keo", pack: "es", tag: "España · Trap", monthlyListenersM: 3.5, signature: "Back to Rockport", accent: "#c4b5fd" },
  { id: "delaossa", name: "Delaossa", pack: "es", tag: "España · Rap", monthlyListenersM: 3.1, signature: "Un Perro Andaluz", accent: "#93c5fd" },
  { id: "beny-jr", name: "Beny Jr", pack: "es", tag: "España · Drill / Urbano", monthlyListenersM: 4.4, signature: "50/50", accent: "#93c5fd" },
  { id: "yung-beef", name: "Yung Beef", pack: "es", tag: "España · Trap", monthlyListenersM: 2.3, signature: "A.D.R.O.M.I.C.F.M.S. 4", accent: "#ff8a80" },
  { id: "recycled-j", name: "Recycled J", pack: "es", tag: "España · Urbano / Pop", monthlyListenersM: 2.7, signature: "Casanova", accent: "#f9a8d4" },
  { id: "sen-senra", name: "Sen Senra", pack: "es", tag: "España · Indie / R&B", monthlyListenersM: 1.9, signature: "PO2054AZ", accent: "#d4b88a" },
  { id: "gloosito", name: "Gloosito", pack: "es", tag: "España · Under Trap", monthlyListenersM: 1.1, signature: "EUROSLIME", accent: "#c4b5fd" },

  // --- LATAM & REGGAETÓN (20 súper conocidos) ---
  { id: "bad-bunny", name: "Bad Bunny", pack: "latam", tag: "Puerto Rico · Reggaetón", monthlyListenersM: 82.5, signature: "Un Verano Sin Ti", accent: "#ff8a80" },
  { id: "shakira", name: "Shakira", pack: "latam", tag: "Colombia · Pop / Latino", monthlyListenersM: 64.2, signature: "Las Mujeres Ya No Lloran", accent: "#d4b88a" },
  { id: "karol-g", name: "KAROL G", pack: "latam", tag: "Colombia · Reggaetón", monthlyListenersM: 56.4, signature: "MAÑANA SERÁ BONITO", accent: "#f9a8d4" },
  { id: "rauw-alejandro", name: "Rauw Alejandro", pack: "latam", tag: "Puerto Rico · Reggaetón / R&B", monthlyListenersM: 49.8, signature: "Cosa Nuestra", accent: "#93c5fd" },
  { id: "j-balvin", name: "J Balvin", pack: "latam", tag: "Colombia · Reggaetón", monthlyListenersM: 52.1, signature: "Colores", accent: "#d4b88a" },
  { id: "daddy-yankee", name: "Daddy Yankee", pack: "latam", tag: "Puerto Rico · Reggaetón", monthlyListenersM: 46.5, signature: "Barrio Fino", accent: "#ff8a80" },
  { id: "feid", name: "Feid", pack: "latam", tag: "Colombia · Reggaetón", monthlyListenersM: 44.3, signature: "FERXXOCALIPSIS", accent: "#8fd6a4" },
  { id: "myke-towers", name: "Myke Towers", pack: "latam", tag: "Puerto Rico · Reggaetón / Trap", monthlyListenersM: 41.2, signature: "LA VIDA ES UNA", accent: "#d4b88a" },
  { id: "peso-pluma", name: "Peso Pluma", pack: "latam", tag: "México · Corridos / Urbano", monthlyListenersM: 43.0, signature: "GÉNESIS", accent: "#93c5fd" },
  { id: "ozuna", name: "Ozuna", pack: "latam", tag: "Puerto Rico · Reggaetón", monthlyListenersM: 38.9, signature: "Odisea", accent: "#d4b88a" },
  { id: "anuel-aa", name: "Anuel AA", pack: "latam", tag: "Puerto Rico · Trap / Reggaetón", monthlyListenersM: 35.4, signature: "Real Hasta la Muerte", accent: "#ff8a80" },
  { id: "bizarrap", name: "Bizarrap", pack: "latam", tag: "Argentina · Productor", monthlyListenersM: 33.2, signature: "Quevedo: Bzrp Music Sessions", accent: "#93c5fd" },
  { id: "mora", name: "Mora", pack: "latam", tag: "Puerto Rico · Reggaetón", monthlyListenersM: 25.1, signature: "ESTRELLA", accent: "#c4b5fd" },
  { id: "young-miko", name: "Young Miko", pack: "latam", tag: "Puerto Rico · Trap / Reggaetón", monthlyListenersM: 23.8, signature: "att.", accent: "#f9a8d4" },
  { id: "duki", name: "Duki", pack: "latam", tag: "Argentina · Trap", monthlyListenersM: 22.4, signature: "AMERI", accent: "#ff8a80" },
  { id: "eladio-carrion", name: "Eladio Carrión", pack: "latam", tag: "Puerto Rico · Trap", monthlyListenersM: 19.7, signature: "3MEN2 KBRN", accent: "#d4b88a" },
  { id: "nicki-nicole", name: "Nicki Nicole", pack: "latam", tag: "Argentina · Urbano", monthlyListenersM: 18.4, signature: "ALMA", accent: "#c4b5fd" },
  { id: "milo-j", name: "Milo j", pack: "latam", tag: "Argentina · Urbano / Rap", monthlyListenersM: 16.5, signature: "111", accent: "#8fd6a4" },
  { id: "trueno", name: "Trueno", pack: "latam", tag: "Argentina · Hip Hop", monthlyListenersM: 17.2, signature: "EL ÚLTIMO BAILE", accent: "#93c5fd" },
  { id: "tainy", name: "Tainy", pack: "latam", tag: "Puerto Rico · Productor", monthlyListenersM: 20.5, signature: "DATA", accent: "#8fd6a4" },

  // --- GLOBAL & HIP HOP (22 súper conocidos) ---
  { id: "the-weeknd", name: "The Weeknd", pack: "global", tag: "Canadá · Pop / R&B", monthlyListenersM: 112.0, signature: "After Hours", accent: "#ff8a80" },
  { id: "billie-eilish", name: "Billie Eilish", pack: "global", tag: "USA · Pop Alternativo", monthlyListenersM: 101.5, signature: "HIT ME HARD AND SOFT", accent: "#93c5fd" },
  { id: "taylor-swift", name: "Taylor Swift", pack: "global", tag: "USA · Pop", monthlyListenersM: 94.8, signature: "Midnights", accent: "#c4b5fd" },
  { id: "rihanna", name: "Rihanna", pack: "global", tag: "Barbados · Pop / R&B", monthlyListenersM: 86.2, signature: "ANTI", accent: "#ff8a80" },
  { id: "ariana-grande", name: "Ariana Grande", pack: "global", tag: "USA · Pop / R&B", monthlyListenersM: 84.0, signature: "eternal sunshine", accent: "#d4b88a" },
  { id: "kendrick-lamar", name: "Kendrick Lamar", pack: "global", tag: "USA · Hip Hop", monthlyListenersM: 79.4, signature: "GNX", accent: "#cbd5e1" },
  { id: "drake", name: "Drake", pack: "global", tag: "Canadá · Hip Hop / R&B", monthlyListenersM: 76.8, signature: "Take Care", accent: "#d4b88a" },
  { id: "sza", name: "SZA", pack: "global", tag: "USA · R&B", monthlyListenersM: 74.5, signature: "SOS", accent: "#93c5fd" },
  { id: "eminem", name: "Eminem", pack: "global", tag: "USA · Hip Hop", monthlyListenersM: 72.1, signature: "The Eminem Show", accent: "#ff8a80" },
  { id: "travis-scott", name: "Travis Scott", pack: "global", tag: "USA · Trap / Hip Hop", monthlyListenersM: 68.4, signature: "ASTROWORLD", accent: "#d4b88a" },
  { id: "kanye-west", name: "Kanye West", pack: "global", tag: "USA · Hip Hop", monthlyListenersM: 65.7, signature: "Graduation", accent: "#c4b5fd" },
  { id: "post-malone", name: "Post Malone", pack: "global", tag: "USA · Pop / Hip Hop", monthlyListenersM: 63.0, signature: "Beerbongs & Bentleys", accent: "#d4b88a" },
  { id: "lana-del-rey", name: "Lana Del Rey", pack: "global", tag: "USA · Indie Pop", monthlyListenersM: 58.6, signature: "Born to Die", accent: "#93c5fd" },
  { id: "future", name: "Future", pack: "global", tag: "USA · Trap", monthlyListenersM: 54.2, signature: "DS2", accent: "#c4b5fd" },
  { id: "playboi-carti", name: "Playboi Carti", pack: "global", tag: "USA · Trap", monthlyListenersM: 51.8, signature: "Whole Lotta Red", accent: "#ff8a80" },
  { id: "metro-boomin", name: "Metro Boomin", pack: "global", tag: "USA · Productor", monthlyListenersM: 47.6, signature: "HEROES & VILLAINS", accent: "#ff8a80" },
  { id: "tyler-the-creator", name: "Tyler, The Creator", pack: "global", tag: "USA · Hip Hop", monthlyListenersM: 45.4, signature: "IGOR", accent: "#f9a8d4" },
  { id: "21-savage", name: "21 Savage", pack: "global", tag: "USA · Trap", monthlyListenersM: 42.1, signature: "american dream", accent: "#ff8a80" },
  { id: "frank-ocean", name: "Frank Ocean", pack: "global", tag: "USA · R&B", monthlyListenersM: 36.8, signature: "Blonde", accent: "#8fd6a4" },
  { id: "central-cee", name: "Central Cee", pack: "global", tag: "UK · Drill / Rap", monthlyListenersM: 31.4, signature: "CAN'T RUSH GREATNESS", accent: "#d4b88a" },
  { id: "daft-punk", name: "Daft Punk", pack: "global", tag: "Francia · Electrónica", monthlyListenersM: 24.5, signature: "Random Access Memories", accent: "#d4b88a" },
  { id: "fred-again", name: "Fred again..", pack: "global", tag: "UK · Electrónica", monthlyListenersM: 16.9, signature: "Actual Life 3", accent: "#93c5fd" },
];

/** Temas y discos míticos para el modo "¿Cuál salió antes?" (año real verificado) */
export const HIGHER_LOWER_RELEASES: HigherLowerRelease[] = [
  { id: "r-mad", title: "El Madrileño", artist: "C. Tangana", year: 2021, pack: "es", accent: "#d4b88a" },
  { id: "r-moto", title: "MOTOMAMI", artist: "Rosalía", year: 2022, pack: "es", accent: "#ff8a80" },
  { id: "r-emq", title: "El Mal Querer", artist: "Rosalía", year: 2018, pack: "es", accent: "#d4b88a" },
  { id: "r-dqe", title: "DONDE QUIERO ESTAR", artist: "Quevedo", year: 2023, pack: "es", accent: "#8fd6a4" },
  { id: "r-bn", title: "BUENAS NOCHES", artist: "Quevedo", year: 2024, pack: "es", accent: "#93c5fd" },
  { id: "r-mmcd", title: "Me Muevo Con Dios", artist: "Cruz Cafuné", year: 2023, pack: "es", accent: "#d4b88a" },
  { id: "r-sak", title: "SAKURA", artist: "Saiko", year: 2024, pack: "es", accent: "#f9a8d4" },
  { id: "r-joia", title: "La Joia", artist: "Bad Gyal", year: 2024, pack: "es", accent: "#f9a8d4" },
  { id: "r-rein", title: "Reinsertado", artist: "Morad", year: 2023, pack: "es", accent: "#93c5fd" },
  { id: "r-torii", title: "Torii Yama", artist: "Dellafuente", year: 2024, pack: "es", accent: "#8fd6a4" },
  { id: "r-uvst", title: "Un Verano Sin Ti", artist: "Bad Bunny", year: 2022, pack: "latam", accent: "#ff8a80" },
  { id: "r-yhlq", title: "YHLQMDLG", artist: "Bad Bunny", year: 2020, pack: "latam", accent: "#c4b5fd" },
  { id: "r-dtmf", title: "DeBÍ TiRAR MáS FOToS", artist: "Bad Bunny", year: 2025, pack: "latam", accent: "#8fd6a4" },
  { id: "r-data", title: "DATA", artist: "Tainy", year: 2023, pack: "latam", accent: "#8fd6a4" },
  { id: "r-msb", title: "MAÑANA SERÁ BONITO", artist: "KAROL G", year: 2023, pack: "latam", accent: "#f9a8d4" },
  { id: "r-ferxxo", title: "FERXXOCALIPSIS", artist: "Feid", year: 2023, pack: "latam", accent: "#8fd6a4" },
  { id: "r-sat", title: "SATURNO", artist: "Rauw Alejandro", year: 2022, pack: "latam", accent: "#93c5fd" },
  { id: "r-vv", title: "VICE VERSA", artist: "Rauw Alejandro", year: 2021, pack: "latam", accent: "#f9a8d4" },
  { id: "r-ameri", title: "AMERI", artist: "Duki", year: 2024, pack: "latam", accent: "#ff8a80" },
  { id: "r-bzrp52", title: "Quevedo: Bzrp Sessions #52", artist: "Bizarrap & Quevedo", year: 2022, pack: "latam", accent: "#93c5fd" },
  { id: "r-astro", title: "ASTROWORLD", artist: "Travis Scott", year: 2018, pack: "global", accent: "#d4b88a" },
  { id: "r-uto", title: "UTOPIA", artist: "Travis Scott", year: 2023, pack: "global", accent: "#cbd5e1" },
  { id: "r-rodeo", title: "Rodeo", artist: "Travis Scott", year: 2015, pack: "global", accent: "#d4b88a" },
  { id: "r-blonde", title: "Blonde", artist: "Frank Ocean", year: 2016, pack: "global", accent: "#8fd6a4" },
  { id: "r-igor", title: "IGOR", artist: "Tyler, The Creator", year: 2019, pack: "global", accent: "#f9a8d4" },
  { id: "r-damn", title: "DAMN.", artist: "Kendrick Lamar", year: 2017, pack: "global", accent: "#ff8a80" },
  { id: "r-gkmc", title: "good kid, m.A.A.d city", artist: "Kendrick Lamar", year: 2012, pack: "global", accent: "#d4b88a" },
  { id: "r-gnx", title: "GNX", artist: "Kendrick Lamar", year: 2024, pack: "global", accent: "#cbd5e1" },
  { id: "r-ah", title: "After Hours", artist: "The Weeknd", year: 2020, pack: "global", accent: "#ff8a80" },
  { id: "r-star", title: "Starboy", artist: "The Weeknd", year: 2016, pack: "global", accent: "#ff8a80" },
  { id: "r-grad", title: "Graduation", artist: "Kanye West", year: 2007, pack: "global", accent: "#c4b5fd" },
  { id: "r-wlr", title: "Whole Lotta Red", artist: "Playboi Carti", year: 2020, pack: "global", accent: "#ff8a80" },
  { id: "r-sos", title: "SOS", artist: "SZA", year: 2022, pack: "global", accent: "#93c5fd" },
  { id: "r-tc", title: "Take Care", artist: "Drake", year: 2011, pack: "global", accent: "#d4b88a" },
  { id: "r-ram", title: "Random Access Memories", artist: "Daft Punk", year: 2013, pack: "global", accent: "#d4b88a" },
  { id: "r-hmhas", title: "HIT ME HARD AND SOFT", artist: "Billie Eilish", year: 2024, pack: "global", accent: "#93c5fd" },
  { id: "r-hv", title: "HEROES & VILLAINS", artist: "Metro Boomin", year: 2022, pack: "global", accent: "#ff8a80" },
  { id: "r-btd", title: "Born to Die", artist: "Lana Del Rey", year: 2012, pack: "global", accent: "#93c5fd" },
];
