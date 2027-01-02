/**
 * Utilidades compartidas para los juegos musicales de MonchiHub
 * (Higher or Lower, Cadena de Feats y Adivina la Portada).
 * - PRNG determinista diario (zona horaria Madrid)
 * - Normalización tolerante en español
 * - Resolución y caché de portadas/fotos reales vía iTunes Search API + fallback Songless
 * - Efectos de sonido sintetizados (Web Audio API, sin archivos externos)
 */

import { searchSongPopArtists, searchSongPopTracks } from "../songpop/songpopApi";

export function getMadridDayKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "2027";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

export function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleWithRng<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function normalizeMusicText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’`´".,!?()\-:/&+]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatMillions(millions: number): string {
  if (millions >= 10) {
    return `${millions.toFixed(1).replace(".", ",")}M`;
  }
  return `${millions.toFixed(2).replace(".", ",")}M`;
}

// ============================================================================
// Caché y resolución de portadas / fotos reales (iTunes CORS + Songless fallback)
// ============================================================================
const ART_CACHE_KEY = "monchihub-games-art-v1";
const memArtCache = new Map<string, string>();
const inflightArt = new Map<string, Promise<string | null>>();

function loadPersistedArtCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(ART_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePersistedArtEntry(key: string, url: string): void {
  memArtCache.set(key, url);
  try {
    const cur = loadPersistedArtCache();
    cur[key] = url;
    // Límite sano de ~260 entradas en localStorage
    const keys = Object.keys(cur);
    if (keys.length > 260) {
      for (const k of keys.slice(0, keys.length - 260)) delete cur[k];
    }
    localStorage.setItem(ART_CACHE_KEY, JSON.stringify(cur));
  } catch {
    /* ignore quota errors */
  }
}

function getCachedArt(key: string): string | null {
  const mem = memArtCache.get(key);
  if (mem) return mem;
  const persisted = loadPersistedArtCache()[key];
  if (persisted) {
    memArtCache.set(key, persisted);
    return persisted;
  }
  return null;
}

async function fetchItunesArtwork(
  query: string,
  entity: "album" | "song",
  sizePx = 600
): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 5500);
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=${entity}&limit=5`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      results?: Array<{ artworkUrl100?: string; collectionName?: string; artistName?: string }>;
    };
    const normQuery = normalizeMusicText(query);
    const results = data.results ?? [];
    // Priorizar coincidencia más cercana por nombre
    const best =
      results.find((r) => {
        const hay = normalizeMusicText(`${r.collectionName ?? ""} ${r.artistName ?? ""}`);
        return normQuery.split(" ").some((w) => w.length >= 3 && hay.includes(w));
      }) ?? results[0];
    const art100 = best?.artworkUrl100;
    if (!art100) return null;
    return art100.replace(/100x100bb\.(jpg|png)$/i, `${sizePx}x${sizePx}bb.jpg`);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Resuelve portada de álbum o single (600×600) con caché local y doble fallback. */
export async function resolveAlbumCoverUrl(
  albumOrTitle: string,
  artist: string
): Promise<string | null> {
  const key = `alb:${normalizeMusicText(artist)}::${normalizeMusicText(albumOrTitle)}`;
  const cached = getCachedArt(key);
  if (cached) return cached;

  const existing = inflightArt.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const query = `${albumOrTitle} ${artist}`.trim();
    let url = await fetchItunesArtwork(query, "album", 600);
    if (!url) {
      url = await fetchItunesArtwork(query, "song", 600);
    }
    if (!url) {
      try {
        const res = await searchSongPopTracks(query);
        const hit = res.items.find((t) => t.cover_url);
        if (hit?.cover_url) url = hit.cover_url;
      } catch {
        /* ignore offline backend */
      }
    }
    if (url) savePersistedArtEntry(key, url);
    return url;
  })().finally(() => {
    inflightArt.delete(key);
  });

  inflightArt.set(key, promise);
  return promise;
}

/** Resuelve foto o portada icónica de un artista para tarjetas de Higher or Lower / Feats. */
export async function resolveArtistImageUrl(
  artist: string,
  signatureAlbum?: string
): Promise<string | null> {
  const key = `art:${normalizeMusicText(artist)}`;
  const cached = getCachedArt(key);
  if (cached) return cached;

  const existing = inflightArt.get(key);
  if (existing) return existing;

  const promise = (async () => {
    // 1. Intentar foto real de artista desde backend Songless (Deezer) si está despierto
    try {
      const res = await searchSongPopArtists(artist);
      const normA = normalizeMusicText(artist);
      const exact =
        res.items.find((a) => normalizeMusicText(a.name) === normA) ?? res.items[0];
      if (exact?.picture_url) {
        savePersistedArtEntry(key, exact.picture_url);
        return exact.picture_url;
      }
    } catch {
      /* backend dormido o demo local -> iTunes instantáneo */
    }

    // 2. Fallback inmediato: portada icónica del artista en iTunes Search API
    const term = signatureAlbum ? `${signatureAlbum} ${artist}` : artist;
    const url =
      (await fetchItunesArtwork(term, "album", 500)) ??
      (await fetchItunesArtwork(artist, "song", 500));
    if (url) savePersistedArtEntry(key, url);
    return url;
  })().finally(() => {
    inflightArt.delete(key);
  });

  inflightArt.set(key, promise);
  return promise;
}

// ============================================================================
// Sonidos sintetizados ligeros (Web Audio API, sin archivos externos)
// ============================================================================
const SOUND_KEY = "monchihub-games-sound-v1";

export function loadGamesSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function saveGamesSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? "1" : "0");
  } catch {
    /* ignore */
  }
}

let sharedAudioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
  if (sharedAudioCtx.state === "suspended") void sharedAudioCtx.resume().catch(() => {});
  return sharedAudioCtx;
}

function playTone(
  freq: number,
  durSec: number,
  type: OscillatorType,
  gainVal: number,
  delaySec = 0
): void {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durSec + 0.02);
}

export const gamesSfx = {
  tick(enabled: boolean, pitchRatio = 0.5) {
    if (!enabled) return;
    playTone(380 + pitchRatio * 340, 0.055, "triangle", 0.045);
  },
  correct(enabled: boolean) {
    if (!enabled) return;
    playTone(523.25, 0.14, "sine", 0.075, 0);
    playTone(659.25, 0.18, "sine", 0.08, 0.07);
  },
  win(enabled: boolean) {
    if (!enabled) return;
    playTone(523.25, 0.14, "triangle", 0.07, 0);
    playTone(659.25, 0.14, "triangle", 0.075, 0.08);
    playTone(783.99, 0.18, "triangle", 0.08, 0.16);
    playTone(1046.5, 0.28, "sine", 0.075, 0.24);
  },
  wrong(enabled: boolean) {
    if (!enabled) return;
    playTone(210, 0.16, "sawtooth", 0.045, 0);
    playTone(165, 0.24, "sawtooth", 0.045, 0.09);
  },
  hint(enabled: boolean) {
    if (!enabled) return;
    playTone(620, 0.11, "sine", 0.05, 0);
    playTone(830, 0.13, "sine", 0.045, 0.06);
  },
};
