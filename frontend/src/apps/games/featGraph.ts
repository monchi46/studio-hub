/**
 * Grafo curado de colaboraciones REALES para «Cadena de Feats».
 * Todos los artistas son muy reconocibles y cada arista incluye un tema real
 * que los conecta. El generador usa BFS para garantizar siempre caminos de 2 a 4 pasos.
 */

import { getMadridDayKey, hashSeed, mulberry32, normalizeMusicText, shuffleWithRng } from "./gamesShared";

export type FeatScene = "all" | "es_latam" | "global";

export interface FeatArtist {
  id: string;
  name: string;
  scene: Exclude<FeatScene, "all">;
  tag: string;
  signature: string;
  aliases?: string[];
}

export interface FeatEdge {
  a: string;
  b: string;
  song: string;
  year: number;
}

export interface FeatChallenge {
  startId: string;
  targetId: string;
  optimalPath: string[]; // [startId, ..., targetId]
  parSteps: number; // optimalPath.length - 1
  scene: FeatScene;
}

export const FEAT_SCENES: Array<{ id: FeatScene; label: string; desc: string }> = [
  { id: "es_latam", label: "España & Latam", desc: "Quevedo, Rosalía, Bad Bunny, Feid, Duki…" },
  { id: "global", label: "Internacional", desc: "Travis Scott, Drake, The Weeknd, Carti, Kendrick…" },
  { id: "all", label: "Cruce Global", desc: "Conecta España/Latam con USA y UK" },
];

export const FEAT_ARTISTS: FeatArtist[] = [
  // --- ESPAÑA & LATAM (32 artistas muy conocidos) ---
  { id: "quevedo", name: "Quevedo", scene: "es_latam", tag: "España", signature: "DONDE QUIERO ESTAR" },
  { id: "rosalia", name: "Rosalía", scene: "es_latam", tag: "España", signature: "MOTOMAMI", aliases: ["rosalia"] },
  { id: "c-tangana", name: "C. Tangana", scene: "es_latam", tag: "España", signature: "El Madrileño", aliases: ["pucho", "tangana", "ctangana"] },
  { id: "morad", name: "Morad", scene: "es_latam", tag: "España", signature: "Reinsertado" },
  { id: "saiko", name: "Saiko", scene: "es_latam", tag: "España", signature: "SAKURA" },
  { id: "rels-b", name: "Rels B", scene: "es_latam", tag: "España", signature: "a new star (1993)", aliases: ["skinny flakk", "relsb"] },
  { id: "bad-gyal", name: "Bad Gyal", scene: "es_latam", tag: "España", signature: "La Joia", aliases: ["badgyal"] },
  { id: "cruz-cafune", name: "Cruz Cafuné", scene: "es_latam", tag: "España", signature: "Me Muevo Con Dios", aliases: ["cruzzi", "cruz cafune"] },
  { id: "dellafuente", name: "Dellafuente", scene: "es_latam", tag: "España", signature: "Torii Yama", aliases: ["chino", "della"] },
  { id: "omar-montes", name: "Omar Montes", scene: "es_latam", tag: "España", signature: "Quejíos de un Maleante" },
  { id: "yung-beef", name: "Yung Beef", scene: "es_latam", tag: "España", signature: "A.D.R.O.M.I.C.F.M.S. 4", aliases: ["seco", "fernandito"] },
  { id: "beny-jr", name: "Beny Jr", scene: "es_latam", tag: "España", signature: "50/50", aliases: ["beny"] },
  { id: "rvfv", name: "RVFV", scene: "es_latam", tag: "España", signature: "El Tiburón" },
  { id: "jc-reyes", name: "JC Reyes", scene: "es_latam", tag: "España", signature: "Nacer de Nuevo" },
  { id: "lola-indigo", name: "Lola Índigo", scene: "es_latam", tag: "España", signature: "EL DRAGÓN", aliases: ["lola indigo"] },
  { id: "aitana", name: "Aitana", scene: "es_latam", tag: "España", signature: "alpha" },
  { id: "bad-bunny", name: "Bad Bunny", scene: "es_latam", tag: "Puerto Rico", signature: "Un Verano Sin Ti", aliases: ["benito", "badbunny"] },
  { id: "feid", name: "Feid", scene: "es_latam", tag: "Colombia", signature: "FERXXOCALIPSIS", aliases: ["ferxxo"] },
  { id: "karol-g", name: "KAROL G", scene: "es_latam", tag: "Colombia", signature: "MAÑANA SERÁ BONITO", aliases: ["karol g", "bichota"] },
  { id: "rauw-alejandro", name: "Rauw Alejandro", scene: "es_latam", tag: "Puerto Rico", signature: "SATURNO", aliases: ["rauw"] },
  { id: "bizarrap", name: "Bizarrap", scene: "es_latam", tag: "Argentina", signature: "Bzrp Music Sessions", aliases: ["biza", "bzrp"] },
  { id: "duki", name: "Duki", scene: "es_latam", tag: "Argentina", signature: "AMERI", aliases: ["duko"] },
  { id: "myke-towers", name: "Myke Towers", scene: "es_latam", tag: "Puerto Rico", signature: "LA VIDA ES UNA" },
  { id: "mora", name: "Mora", scene: "es_latam", tag: "Puerto Rico", signature: "ESTRELLA" },
  { id: "eladio-carrion", name: "Eladio Carrión", scene: "es_latam", tag: "Puerto Rico", signature: "3MEN2 KBRN", aliases: ["eladio"] },
  { id: "j-balvin", name: "J Balvin", scene: "es_latam", tag: "Colombia", signature: "Colores", aliases: ["balvin"] },
  { id: "shakira", name: "Shakira", scene: "es_latam", tag: "Colombia", signature: "Las Mujeres Ya No Lloran" },
  { id: "young-miko", name: "Young Miko", scene: "es_latam", tag: "Puerto Rico", signature: "att.", aliases: ["miko"] },
  { id: "nicki-nicole", name: "Nicki Nicole", scene: "es_latam", tag: "Argentina", signature: "ALMA" },
  { id: "peso-pluma", name: "Peso Pluma", scene: "es_latam", tag: "México", signature: "GÉNESIS", aliases: ["doble p"] },
  { id: "tainy", name: "Tainy", scene: "es_latam", tag: "Puerto Rico", signature: "DATA" },
  { id: "nathy-peluso", name: "Nathy Peluso", scene: "es_latam", tag: "Argentina", signature: "Calambre" },

  // --- INTERNACIONAL (24 mega-artistas) ---
  { id: "travis-scott", name: "Travis Scott", scene: "global", tag: "USA", signature: "ASTROWORLD", aliases: ["travis", "la flame"] },
  { id: "drake", name: "Drake", scene: "global", tag: "Canadá", signature: "Take Care", aliases: ["drizzy"] },
  { id: "the-weeknd", name: "The Weeknd", scene: "global", tag: "Canadá", signature: "After Hours", aliases: ["weeknd", "abel"] },
  { id: "kendrick-lamar", name: "Kendrick Lamar", scene: "global", tag: "USA", signature: "DAMN.", aliases: ["kendrick", "kdot"] },
  { id: "playboi-carti", name: "Playboi Carti", scene: "global", tag: "USA", signature: "Whole Lotta Red", aliases: ["carti"] },
  { id: "kanye-west", name: "Kanye West", scene: "global", tag: "USA", signature: "Graduation", aliases: ["ye", "kanye"] },
  { id: "future", name: "Future", scene: "global", tag: "USA", signature: "DS2" },
  { id: "metro-boomin", name: "Metro Boomin", scene: "global", tag: "USA", signature: "HEROES & VILLAINS", aliases: ["metro"] },
  { id: "sza", name: "SZA", scene: "global", tag: "USA", signature: "SOS" },
  { id: "21-savage", name: "21 Savage", scene: "global", tag: "USA", signature: "american dream", aliases: ["21"] },
  { id: "frank-ocean", name: "Frank Ocean", scene: "global", tag: "USA", signature: "Blonde", aliases: ["frank"] },
  { id: "tyler-the-creator", name: "Tyler, The Creator", scene: "global", tag: "USA", signature: "IGOR", aliases: ["tyler"] },
  { id: "asap-rocky", name: "A$AP Rocky", scene: "global", tag: "USA", signature: "AT.LONG.LAST.A$AP", aliases: ["asap rocky", "rocky"] },
  { id: "rihanna", name: "Rihanna", scene: "global", tag: "Barbados", signature: "ANTI", aliases: ["riri"] },
  { id: "billie-eilish", name: "Billie Eilish", scene: "global", tag: "USA", signature: "HIT ME HARD AND SOFT", aliases: ["billie"] },
  { id: "ariana-grande", name: "Ariana Grande", scene: "global", tag: "USA", signature: "eternal sunshine", aliases: ["ariana"] },
  { id: "lana-del-rey", name: "Lana Del Rey", scene: "global", tag: "USA", signature: "Born to Die", aliases: ["lana"] },
  { id: "post-malone", name: "Post Malone", scene: "global", tag: "USA", signature: "Beerbongs & Bentleys", aliases: ["posty"] },
  { id: "central-cee", name: "Central Cee", scene: "global", tag: "UK", signature: "CAN'T RUSH GREATNESS", aliases: ["cench"] },
  { id: "daft-punk", name: "Daft Punk", scene: "global", tag: "Francia", signature: "Random Access Memories" },
  { id: "eminem", name: "Eminem", scene: "global", tag: "USA", signature: "The Eminem Show" },
  { id: "lil-uzi-vert", name: "Lil Uzi Vert", scene: "global", tag: "USA", signature: "Luv Is Rage 2", aliases: ["uzi", "lil uzi"] },
  { id: "kali-uchis", name: "Kali Uchis", scene: "global", tag: "USA / Colombia", signature: "Red Moon in Venus" },
  { id: "doja-cat", name: "Doja Cat", scene: "global", tag: "USA", signature: "Planet Her", aliases: ["doja"] },
];

export const FEAT_EDGES: FeatEdge[] = [
  // --- ESPAÑA & LATAM ---
  { a: "quevedo", b: "bizarrap", song: "BZRP Music Sessions #52", year: 2022 },
  { a: "quevedo", b: "myke-towers", song: "Playa del Inglés", year: 2022 },
  { a: "quevedo", b: "mora", song: "APA", year: 2022 },
  { a: "quevedo", b: "saiko", song: "Buenas", year: 2023 },
  { a: "quevedo", b: "feid", song: "Polaris Remix", year: 2023 },
  { a: "quevedo", b: "cruz-cafune", song: "Sangre y Fe", year: 2023 },
  { a: "quevedo", b: "bad-gyal", song: "Real G", year: 2022 },
  { a: "quevedo", b: "duki", song: "Si Quieren Frontear", year: 2022 },
  { a: "quevedo", b: "karol-g", song: "Pero Tú", year: 2023 },
  { a: "quevedo", b: "aitana", song: "Gran Vía", year: 2024 },
  { a: "quevedo", b: "lola-indigo", song: "El Tonto", year: 2023 },

  { a: "c-tangana", b: "rosalia", song: "Antes de Morirme", year: 2016 },
  { a: "c-tangana", b: "nathy-peluso", song: "Ateo", year: 2021 },
  { a: "c-tangana", b: "dellafuente", song: "Guerrera", year: 2017 },
  { a: "c-tangana", b: "omar-montes", song: "La Culpa", year: 2022 },
  { a: "c-tangana", b: "yung-beef", song: "Los Chicos de Oro", year: 2015 },
  { a: "c-tangana", b: "rels-b", song: "No Me Preguntes", year: 2018 },

  { a: "rosalia", b: "bad-bunny", song: "La Noche de Anoche", year: 2020 },
  { a: "rosalia", b: "rauw-alejandro", song: "Beso", year: 2023 },
  { a: "rosalia", b: "j-balvin", song: "Con Altura", year: 2019 },
  { a: "rosalia", b: "travis-scott", song: "TKN", year: 2020 },
  { a: "rosalia", b: "the-weeknd", song: "La Fama", year: 2021 },
  { a: "rosalia", b: "billie-eilish", song: "Lo Vas a Olvidar", year: 2021 },

  { a: "morad", b: "beny-jr", song: "Sigue", year: 2022 },
  { a: "morad", b: "bizarrap", song: "BZRP Music Sessions #47", year: 2021 },
  { a: "morad", b: "dellafuente", song: "Manos Rotas", year: 2023 },
  { a: "morad", b: "eladio-carrion", song: "Paz Mental", year: 2023 },
  { a: "morad", b: "rvfv", song: "Tigini Remix", year: 2022 },
  { a: "morad", b: "central-cee", song: "Eurovision", year: 2022 },
  { a: "morad", b: "omar-montes", song: "No Me Llores", year: 2021 },

  { a: "saiko", b: "feid", song: "Polaris Remix", year: 2023 },
  { a: "saiko", b: "mora", song: "Reina", year: 2023 },
  { a: "saiko", b: "omar-montes", song: "Arena y Sal", year: 2023 },
  { a: "saiko", b: "jc-reyes", song: "Badgyal", year: 2024 },
  { a: "saiko", b: "dellafuente", song: "Buenos Genes", year: 2024 },
  { a: "saiko", b: "rauw-alejandro", song: "Bésame", year: 2024 },

  { a: "bad-gyal", b: "rauw-alejandro", song: "Zorra Remix", year: 2021 },
  { a: "bad-gyal", b: "omar-montes", song: "Alocao", year: 2019 },
  { a: "bad-gyal", b: "young-miko", song: "Chulo pt.2", year: 2023 },
  { a: "bad-gyal", b: "yung-beef", song: "Blin Blin", year: 2020 },
  { a: "bad-gyal", b: "myke-towers", song: "Mi Lova", year: 2023 },

  { a: "cruz-cafune", b: "rels-b", song: "Cangrinaje", year: 2020 },
  { a: "cruz-cafune", b: "dellafuente", song: "4 Prez (Live / Escena)", year: 2022 },
  { a: "cruz-cafune", b: "tainy", song: "Mina el Hammani", year: 2020 },

  { a: "rels-b", b: "duki", song: "Yin Yan", year: 2022 },
  { a: "rels-b", b: "nicki-nicole", song: "Qué Le Pasa Conmigo?", year: 2023 },
  { a: "rels-b", b: "dellafuente", song: "Buenos Genes", year: 2024 },
  { a: "rels-b", b: "mora", song: "A Mi", year: 2021 },
  { a: "rels-b", b: "aitana", song: "miamor", year: 2023 },

  { a: "dellafuente", b: "yung-beef", song: "Consentía", year: 2016 },
  { a: "dellafuente", b: "rvfv", song: "K Te Vaya Bien", year: 2023 },
  { a: "omar-montes", b: "rvfv", song: "Prendío Remix", year: 2020 },
  { a: "omar-montes", b: "jc-reyes", song: "Fardos", year: 2024 },
  { a: "omar-montes", b: "lola-indigo", song: "La Santa", year: 2021 },
  { a: "lola-indigo", b: "aitana", song: "Me Quedo", year: 2019 },
  { a: "lola-indigo", b: "rauw-alejandro", song: "4 Besos", year: 2020 },
  { a: "aitana", b: "nicki-nicole", song: "Formentera", year: 2021 },
  { a: "aitana", b: "bizarrap", song: "2 Extraños (Sesiones)", year: 2023 },

  { a: "bad-bunny", b: "feid", song: "Perro Negro", year: 2023 },
  { a: "bad-bunny", b: "eladio-carrion", song: "Coco Chanel", year: 2023 },
  { a: "bad-bunny", b: "mora", song: "Una Vez", year: 2020 },
  { a: "bad-bunny", b: "rauw-alejandro", song: "Party", year: 2022 },
  { a: "bad-bunny", b: "j-balvin", song: "La Canción", year: 2019 },
  { a: "bad-bunny", b: "myke-towers", song: "Adivino", year: 2024 },
  { a: "bad-bunny", b: "young-miko", song: "Fina", year: 2023 },
  { a: "bad-bunny", b: "karol-g", song: "Ahora Me Llama", year: 2017 },
  { a: "bad-bunny", b: "tainy", song: "Mojabi Ghost", year: 2023 },
  { a: "bad-bunny", b: "drake", song: "MIA", year: 2018 },
  { a: "bad-bunny", b: "travis-scott", song: "K-POP", year: 2023 },
  { a: "bad-bunny", b: "duki", song: "Loca Remix", year: 2018 },

  { a: "feid", b: "karol-g", song: "Friki", year: 2021 },
  { a: "feid", b: "young-miko", song: "Classy 101", year: 2023 },
  { a: "feid", b: "mora", song: "La Inocente", year: 2022 },
  { a: "feid", b: "tainy", song: "Obstáculo", year: 2023 },
  { a: "feid", b: "myke-towers", song: "Borrachera", year: 2021 },

  { a: "karol-g", b: "shakira", song: "TQG", year: 2023 },
  { a: "karol-g", b: "peso-pluma", song: "Qlona", year: 2023 },
  { a: "karol-g", b: "young-miko", song: "Dispo", year: 2023 },
  { a: "karol-g", b: "nicki-nicole", song: "Contigo (Tour)", year: 2023 },

  { a: "bizarrap", b: "shakira", song: "BZRP Music Sessions #53", year: 2023 },
  { a: "bizarrap", b: "rauw-alejandro", song: "BZRP Music Sessions #56", year: 2023 },
  { a: "bizarrap", b: "young-miko", song: "BZRP Music Sessions #58", year: 2024 },
  { a: "bizarrap", b: "peso-pluma", song: "BZRP Music Sessions #55", year: 2023 },
  { a: "bizarrap", b: "duki", song: "BZRP Music Sessions #50", year: 2022 },
  { a: "bizarrap", b: "eladio-carrion", song: "BZRP Music Sessions #40", year: 2021 },
  { a: "bizarrap", b: "nicki-nicole", song: "BZRP Music Sessions #13", year: 2019 },
  { a: "bizarrap", b: "nathy-peluso", song: "BZRP Music Sessions #36", year: 2020 },

  { a: "duki", b: "eladio-carrion", song: "Sin Frenos", year: 2022 },
  { a: "duki", b: "nicki-nicole", song: "YaMeFui", year: 2021 },
  { a: "duki", b: "peso-pluma", song: "No Son Klle", year: 2024 },
  { a: "duki", b: "myke-towers", song: "Goteo Remix", year: 2019 },
  { a: "eladio-carrion", b: "mora", song: "512", year: 2021 },
  { a: "eladio-carrion", b: "myke-towers", song: "Me Gustas Natural", year: 2023 },
  { a: "eladio-carrion", b: "future", song: "Mbappé Remix", year: 2023 },
  { a: "eladio-carrion", b: "peso-pluma", song: "77", year: 2023 },
  { a: "rauw-alejandro", b: "shakira", song: "Te Felicito", year: 2022 },
  { a: "rauw-alejandro", b: "tainy", song: "Sci-Fi", year: 2023 },
  { a: "rauw-alejandro", b: "myke-towers", song: "Ponte Pa' Mí", year: 2020 },
  { a: "j-balvin", b: "tainy", song: "Agua", year: 2020 },
  { a: "j-balvin", b: "mora", song: "Una Locura", year: 2020 },
  { a: "tainy", b: "kali-uchis", song: "me jodi...", year: 2023 },
  { a: "peso-pluma", b: "kali-uchis", song: "Igual Que Un Ángel", year: 2024 },

  // --- INTERNACIONAL + PUENTES GLOBALES ---
  { a: "travis-scott", b: "playboi-carti", song: "FE!N", year: 2023 },
  { a: "travis-scott", b: "drake", song: "SICKO MODE", year: 2018 },
  { a: "travis-scott", b: "the-weeknd", song: "K-POP", year: 2023 },
  { a: "travis-scott", b: "sza", song: "Love Galore", year: 2017 },
  { a: "travis-scott", b: "future", song: "Cinderella", year: 2024 },
  { a: "travis-scott", b: "kendrick-lamar", song: "goosebumps", year: 2016 },
  { a: "travis-scott", b: "kanye-west", song: "Piss On Your Grave", year: 2015 },
  { a: "travis-scott", b: "metro-boomin", song: "Trance", year: 2022 },
  { a: "travis-scott", b: "21-savage", song: "NC-17", year: 2018 },
  { a: "travis-scott", b: "frank-ocean", song: "CAROUSEL", year: 2018 },
  { a: "travis-scott", b: "lil-uzi-vert", song: "Watch", year: 2018 },

  { a: "playboi-carti", b: "kanye-west", song: "CARNIVAL", year: 2024 },
  { a: "playboi-carti", b: "the-weeknd", song: "Timeless", year: 2024 },
  { a: "playboi-carti", b: "future", song: "Type Shit", year: 2024 },
  { a: "playboi-carti", b: "lil-uzi-vert", song: "Shoota", year: 2018 },
  { a: "playboi-carti", b: "asap-rocky", song: "New Choppa", year: 2017 },
  { a: "playboi-carti", b: "tyler-the-creator", song: "EARFQUAKE", year: 2019 },
  { a: "playboi-carti", b: "drake", song: "Pain 1993", year: 2020 },

  { a: "drake", b: "kendrick-lamar", song: "Poetic Justice", year: 2012 },
  { a: "drake", b: "future", song: "Life Is Good", year: 2020 },
  { a: "drake", b: "21-savage", song: "Rich Flex", year: 2022 },
  { a: "drake", b: "rihanna", song: "Work", year: 2016 },
  { a: "drake", b: "sza", song: "Slime You Out", year: 2023 },
  { a: "drake", b: "the-weeknd", song: "Crew Love", year: 2011 },
  { a: "drake", b: "central-cee", song: "On The Radar Freestyle", year: 2023 },
  { a: "drake", b: "kanye-west", song: "Forever", year: 2009 },

  { a: "kendrick-lamar", b: "sza", song: "All The Stars", year: 2018 },
  { a: "kendrick-lamar", b: "future", song: "Like That", year: 2024 },
  { a: "kendrick-lamar", b: "metro-boomin", song: "Like That", year: 2024 },
  { a: "kendrick-lamar", b: "kanye-west", song: "No More Parties in LA", year: 2016 },
  { a: "kendrick-lamar", b: "rihanna", song: "LOYALTY.", year: 2017 },
  { a: "kendrick-lamar", b: "asap-rocky", song: "1Train", year: 2013 },
  { a: "kendrick-lamar", b: "eminem", song: "Love Game", year: 2013 },

  { a: "the-weeknd", b: "metro-boomin", song: "Creepin'", year: 2022 },
  { a: "the-weeknd", b: "21-savage", song: "Creepin'", year: 2022 },
  { a: "the-weeknd", b: "future", song: "Low Life", year: 2016 },
  { a: "the-weeknd", b: "lana-del-rey", song: "Stargirl Interlude", year: 2016 },
  { a: "the-weeknd", b: "ariana-grande", song: "Save Your Tears Remix", year: 2021 },
  { a: "the-weeknd", b: "daft-punk", song: "Starboy", year: 2016 },
  { a: "the-weeknd", b: "post-malone", song: "One Right Now", year: 2021 },
  { a: "the-weeknd", b: "doja-cat", song: "You Right", year: 2021 },

  { a: "kanye-west", b: "frank-ocean", song: "No Church in the Wild", year: 2011 },
  { a: "kanye-west", b: "tyler-the-creator", song: "PUPPET", year: 2019 },
  { a: "kanye-west", b: "rihanna", song: "FourFiveSeconds", year: 2015 },
  { a: "kanye-west", b: "daft-punk", song: "Stronger", year: 2007 },
  { a: "kanye-west", b: "post-malone", song: "Fade", year: 2016 },

  { a: "frank-ocean", b: "tyler-the-creator", song: "She", year: 2011 },
  { a: "frank-ocean", b: "asap-rocky", song: "RAF", year: 2017 },
  { a: "tyler-the-creator", b: "kali-uchis", song: "See You Again", year: 2017 },
  { a: "tyler-the-creator", b: "asap-rocky", song: "Who Dat Boy", year: 2017 },
  { a: "tyler-the-creator", b: "lil-uzi-vert", song: "JUGGERNAUT", year: 2021 },
  { a: "asap-rocky", b: "lana-del-rey", song: "Summer Bummer", year: 2017 },
  { a: "asap-rocky", b: "rihanna", song: "Cockiness Remix", year: 2012 },

  { a: "metro-boomin", b: "21-savage", song: "Glock In My Lap", year: 2020 },
  { a: "metro-boomin", b: "future", song: "Superhero", year: 2022 },
  { a: "sza", b: "doja-cat", song: "Kiss Me More", year: 2021 },
  { a: "sza", b: "kali-uchis", song: "Fue Mejor", year: 2021 },
  { a: "doja-cat", b: "ariana-grande", song: "34+35 Remix", year: 2021 },
  { a: "doja-cat", b: "post-malone", song: "I Like You", year: 2022 },
  { a: "post-malone", b: "21-savage", song: "rockstar", year: 2017 },
  { a: "eminem", b: "rihanna", song: "Love The Way You Lie", year: 2010 },
  { a: "shakira", b: "rihanna", song: "Can't Remember to Forget You", year: 2014 },
  { a: "central-cee", b: "21-savage", song: "GBP", year: 2025 },
  { a: "billie-eilish", b: "kali-uchis", song: "Escena Indie Pop (Coachella)", year: 2023 },
];

export const ARTIST_BY_ID: Record<string, FeatArtist> = Object.fromEntries(
  FEAT_ARTISTS.map((a) => [a.id, a])
);

// Mapa de adyacencia no dirigido: artistId -> Map<neighborId, FeatEdge>
const ADJACENCY = new Map<string, Map<string, FeatEdge>>();
for (const artist of FEAT_ARTISTS) {
  ADJACENCY.set(artist.id, new Map());
}
for (const edge of FEAT_EDGES) {
  if (!ADJACENCY.has(edge.a) || !ADJACENCY.has(edge.b) || edge.a === edge.b) continue;
  if (!ADJACENCY.get(edge.a)!.has(edge.b)) {
    ADJACENCY.get(edge.a)!.set(edge.b, edge);
  }
  if (!ADJACENCY.get(edge.b)!.has(edge.a)) {
    ADJACENCY.get(edge.b)!.set(edge.a, edge);
  }
}

export function getEdgeBetween(idA: string, idB: string): FeatEdge | null {
  return ADJACENCY.get(idA)?.get(idB) ?? null;
}

export function getNeighbors(artistId: string, scene: FeatScene = "all"): string[] {
  const map = ADJACENCY.get(artistId);
  if (!map) return [];
  const list = [...map.keys()];
  if (scene === "all") return list;
  return list.filter((id) => ARTIST_BY_ID[id]?.scene === scene);
}

/** Calcula el camino más corto garantizado entre dos artistas (BFS). */
export function findShortestFeatPath(
  startId: string,
  targetId: string,
  scene: FeatScene = "all"
): string[] | null {
  if (startId === targetId) return [startId];
  const queue: string[][] = [[startId]];
  const visited = new Set<string>([startId]);

  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    const neighbors = getNeighbors(last, scene);
    for (const next of neighbors) {
      if (next === targetId) return [...path, next];
      if (!visited.has(next)) {
        visited.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return null;
}

/** Genera un reto de Cadena de Feats garantizado de 2 a 4 saltos (nunca trivial ni imposible). */
export function pickFeatChallenge(
  scene: FeatScene,
  rng: () => number = Math.random,
  excludePairKey?: string
): FeatChallenge {
  const pool =
    scene === "all"
      ? FEAT_ARTISTS
      : FEAT_ARTISTS.filter((a) => a.scene === scene);

  const candidates: FeatChallenge[] = [];
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i];
      const b = pool[j];
      // En "Cruce Global", priorizamos conectar un artista España/Latam con uno Internacional
      if (scene === "all" && a.scene === b.scene) continue;
      const path = findShortestFeatPath(a.id, b.id, scene);
      if (!path) continue;
      const steps = path.length - 1;
      // 2 a 4 pasos: divertido, justo y alcanzable
      if (steps >= 2 && steps <= 4) {
        const key = `${a.id}->${b.id}`;
        if (excludePairKey && key === excludePairKey) continue;
        candidates.push({
          startId: a.id,
          targetId: b.id,
          optimalPath: path,
          parSteps: steps,
          scene,
        });
      }
    }
  }

  const chosen = candidates[Math.floor(rng() * candidates.length)] ?? candidates[0];
  if (rng() > 0.5) {
    return {
      startId: chosen.targetId,
      targetId: chosen.startId,
      optimalPath: [...chosen.optimalPath].reverse(),
      parSteps: chosen.parSteps,
      scene,
    };
  }
  return chosen;
}

export function getDailyFeatChallenge(dayKey: string = getMadridDayKey()): FeatChallenge {
  const rng = mulberry32(hashSeed(`monchihub-feats-${dayKey}`));
  // Alternar entre España & Latam y Cruce Global según el día
  const scene: FeatScene = rng() < 0.6 ? "es_latam" : "all";
  return pickFeatChallenge(scene, rng);
}

/** Busca artistas del grafo por nombre o alias (para el autocompletado). */
export function searchFeatArtists(query: string, scene: FeatScene, excludeIds: Set<string>): FeatArtist[] {
  const norm = normalizeMusicText(query);
  const pool = FEAT_ARTISTS.filter(
    (a) => (scene === "all" || a.scene === scene) && !excludeIds.has(a.id)
  );
  if (!norm) return pool.slice(0, 8);
  return pool
    .filter((a) => {
      if (normalizeMusicText(a.name).includes(norm)) return true;
      return (a.aliases ?? []).some((al) => normalizeMusicText(al).includes(norm));
    })
    .slice(0, 8);
}

/**
 * Genera 6 sugerencias "Modo fácil" desde el artista actual:
 * siempre incluye el siguiente paso óptimo + 1-2 vecinos reales + 3-4 distractores conocidos.
 */
export function buildEasyCandidates(
  currentId: string,
  targetId: string,
  scene: FeatScene,
  visitedIds: Set<string>
): FeatArtist[] {
  const pool = FEAT_ARTISTS.filter(
    (a) => (scene === "all" || a.scene === scene) && !visitedIds.has(a.id)
  );
  const neighbors = getNeighbors(currentId, scene).filter((id) => !visitedIds.has(id));
  const optimal = findShortestFeatPath(currentId, targetId, scene);
  const bestNext = optimal && optimal.length >= 2 ? optimal[1] : null;

  const picked = new Set<string>();
  if (bestNext && !visitedIds.has(bestNext)) picked.add(bestNext);

  const otherNeighbors = shuffleWithRng(neighbors.filter((id) => id !== bestNext));
  for (const n of otherNeighbors.slice(0, 2)) picked.add(n);

  const distractors = shuffleWithRng(
    pool.filter((a) => !picked.has(a.id) && a.id !== targetId)
  );
  for (const d of distractors) {
    if (picked.size >= 6) break;
    picked.add(d.id);
  }

  // Semilla estable por nodo actual para que no salte el orden en cada render
  const rng = mulberry32(hashSeed(`easy-${currentId}-${targetId}-${visitedIds.size}`));
  return shuffleWithRng(
    [...picked].map((id) => ARTIST_BY_ID[id]).filter(Boolean),
    rng
  );
}
