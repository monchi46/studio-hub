import type { SongPopSuggestion, SongPopTrack } from "./songpopApi";

/** Duraciones acumuladas en segundos por intento (estilo Heardle clásico). */
export const SNIPPET_STEPS = [1, 2, 4, 7, 11, 16] as const;
export const MAX_ATTEMPTS = SNIPPET_STEPS.length;
export const MAX_SNIPPET_SEC = SNIPPET_STEPS[SNIPPET_STEPS.length - 1];

export const ATTEMPT_SCORES = [600, 500, 400, 300, 200, 100] as const;

export type GuessOutcome = "correct" | "artist_match" | "wrong" | "skipped" | "gave_up";

export interface GuessEntry {
  outcome: GuessOutcome;
  label: string;
  artist?: string;
  title?: string;
}

export interface ProgressiveHint {
  level: number;
  label: string;
  value: string;
}

/** Normaliza texto quitando tildes, paréntesis (feat/remix) y puntuación para comparar títulos. */
export function normalizeSongText(raw: string): string {
  return (raw || "")
    .replace(/\u00a0/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(feat\.?|ft\.?|with|remix|remastered|radio edit|version|live|explicit)\b.*/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Normaliza texto conservando colaboraciones (feat./ft.) para que el buscador encuentre feats. */
export function normalizeForSearch(raw: string): string {
  return (raw || "")
    .replace(/\u00a0/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Extrae artistas colaboradores de expresiones como (feat. A, B & C), (ft. X), (con Y). */
export function extractFeaturedArtists(title: string): string[] {
  if (!title) return [];
  const found: string[] = [];
  const patterns = [
    /[\(\[]\s*(?:feat\.?|ft\.?|featuring|with|con)\s+([^\)\]]+)[\)\]]/gi,
    /\b(?:feat\.?|ft\.?|featuring)\s+([^\(\[\-–]+)$/gi,
  ];
  for (const pat of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(title)) !== null) {
      const chunk = (m[1] || "").trim();
      for (const part of chunk.split(/\s*(?:,|&|\bx\b|×|\by\b|\/|\+)\s*/i)) {
        const cleaned = part.replace(/^[\s._-]+|[\s._-]+$/g, "");
        if (cleaned.length >= 2 && !found.includes(cleaned)) {
          found.push(cleaned);
        }
      }
    }
  }
  return found;
}

function getTrackNormalizedArtists(track: SongPopTrack): string[] {
  const raw = [
    track.artist,
    ...(track.artists || []),
    ...extractFeaturedArtists(track.title),
  ];
  const out = new Set<string>();
  for (const a of raw) {
    for (const part of a.split(/[,&x×/]/i)) {
      const n = normalizeSongText(part);
      if (n.length >= 2) out.add(n);
    }
  }
  return [...out];
}

/** Evalúa un intento del usuario frente a la canción secreta. */
export function evaluateGuess(
  guess: { title: string; artist: string; artists?: string[] } | string,
  target: SongPopTrack
): "correct" | "artist_match" | "wrong" {
  const targetTitle = normalizeSongText(target.short_title || target.title);
  const targetFullTitle = normalizeSongText(target.title);
  const targetArtists = getTrackNormalizedArtists(target);

  if (typeof guess === "string") {
    const rawNorm = normalizeSongText(guess);
    const rawSearch = normalizeForSearch(guess);
    if (!rawNorm && !rawSearch) return "wrong";
    if (
      rawNorm === targetTitle ||
      rawNorm === targetFullTitle ||
      (targetTitle.length >= 3 && rawNorm.includes(targetTitle))
    ) {
      return "correct";
    }
    if (
      targetArtists.some(
        (a) => a.length >= 3 && (rawNorm === a || rawNorm.includes(a) || rawSearch.includes(a))
      )
    ) {
      return "artist_match";
    }
    return "wrong";
  }

  const guessTitle = normalizeSongText(guess.title);
  const guessArtistSources = [
    guess.artist,
    ...(guess.artists || []),
    ...extractFeaturedArtists(guess.title),
  ];
  const guessArtistsSet = new Set<string>();
  for (const src of guessArtistSources) {
    const fullN = normalizeSongText(src);
    if (fullN.length >= 2) guessArtistsSet.add(fullN);
    for (const p of src.split(/[,&x×/]/i)) {
      const pn = normalizeSongText(p);
      if (pn.length >= 2) guessArtistsSet.add(pn);
    }
  }
  const guessArtists = [...guessArtistsSet];

  const artistMatches = guessArtists.some((ga) =>
    targetArtists.some(
      (ta) =>
        ta === ga ||
        (ta.length >= 4 && ga.includes(ta)) ||
        (ga.length >= 4 && ta.includes(ga))
    )
  );

  const titleMatches =
    guessTitle === targetTitle ||
    guessTitle === targetFullTitle ||
    (targetTitle.length >= 4 &&
      guessTitle.length >= 4 &&
      (guessTitle.includes(targetTitle) || targetTitle.includes(guessTitle)));

  if (titleMatches && (artistMatches || targetTitle.length >= 5)) {
    return "correct";
  }
  if (artistMatches) {
    return "artist_match";
  }
  return "wrong";
}

export function scoreForAttempt(attemptIndex0: number, streakBefore = 0): number {
  const base = ATTEMPT_SCORES[Math.max(0, Math.min(ATTEMPT_SCORES.length - 1, attemptIndex0))] ?? 100;
  const streakBonus = Math.min(250, Math.max(0, streakBefore) * 25);
  return base + streakBonus;
}

/** Filtra sugerencias buscando por título, artista principal Y colaboraciones (feat.). */
export function filterSuggestions(
  query: string,
  localPool: SongPopSuggestion[],
  remotePool: SongPopSuggestion[]
): SongPopSuggestion[] {
  const qNorm = normalizeForSearch(query);
  if (!qNorm) return [];
  const tokens = qNorm.split(" ").filter(Boolean);

  const merged = [...localPool, ...remotePool];
  const seen = new Set<string>();
  const scored: { item: SongPopSuggestion; score: number }[] = [];

  for (const item of merged) {
    const key = `${normalizeSongText(item.artist)}::${normalizeSongText(item.title)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const allArtists = [
      item.artist,
      ...(item.artists || []),
      ...extractFeaturedArtists(item.title),
    ];
    const tSearch = normalizeForSearch(item.title);
    const aSearch = normalizeForSearch(allArtists.join(" "));
    const combined = `${aSearch} ${tSearch}`;

    const allTokensMatch = tokens.every((tok) => combined.includes(tok));
    if (!allTokensMatch) continue;

    let score = 1;
    if (tSearch.startsWith(qNorm) || aSearch.startsWith(qNorm)) score += 6;
    else if (tSearch.includes(qNorm) || aSearch.includes(qNorm)) score += 3;
    // Priorizar ligeramente temas que coinciden con algún colaborador si el query no está en artista principal
    if (allArtists.length > 1 && normalizeForSearch(allArtists.slice(1).join(" ")).includes(qNorm)) {
      score += 4;
    }
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10).map((s) => s.item);
}

/** Enmascara el título dejando la 1ª (o 2 primeras) letras de cada palabra para pistas. */
function maskTitleWords(rawTitle: string, revealLetters = 1): string {
  const clean = (rawTitle || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = clean.split(" ").filter(Boolean);
  if (words.length === 0) return "—";
  const masked = words.map((w) => {
    const chars = [...w];
    if (chars.length <= revealLetters) return w;
    const head = chars.slice(0, revealLetters).join("");
    const tail = chars
      .slice(revealLetters)
      .map((c) => (/[a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/.test(c) ? "•" : c))
      .join("");
    return `${head}${tail}`;
  });
  return masked.join(" ");
}

/** Genera pistas progresivas (1 nueva pista por cada skip, hasta 5 pistas). */
export function buildProgressiveHints(
  track: SongPopTrack,
  skipCount: number,
  artistAlreadyKnown = false
): ProgressiveHint[] {
  if (skipCount <= 0) return [];

  const cleanTitle = (track.short_title || track.title || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const titleWords = cleanTitle.split(" ").filter(Boolean);
  const allArtists = Array.from(
    new Set([
      track.artist,
      ...(track.artists || []),
      ...extractFeaturedArtists(track.title),
    ].filter(Boolean))
  );
  const collabs = allArtists.slice(1);
  const albumClean = (track.album || "").trim();
  const albumDiffers =
    albumClean.length > 0 && normalizeSongText(albumClean) !== normalizeSongText(cleanTitle);

  const hints: ProgressiveHint[] = [];

  // Skip 1: Año de lanzamiento (o longitud del título si no hay año)
  if (skipCount >= 1) {
    if (track.release_year) {
      hints.push({
        level: 1,
        label: "Año",
        value: `Lanzada en ${track.release_year}`,
      });
    } else {
      hints.push({
        level: 1,
        label: "Título",
        value: `${titleWords.length} ${titleWords.length === 1 ? "palabra" : "palabras"}`,
      });
    }
  }

  // Skip 2: Colaboraciones / Álbum
  if (skipCount >= 2) {
    const collabText =
      collabs.length > 0
        ? `Colaboración (${allArtists.length} artistas)`
        : "Tema en solitario";
    const value = albumDiffers ? `${collabText} · Álbum «${albumClean}»` : collabText;
    hints.push({
      level: 2,
      label: collabs.length > 0 ? "Colab" : "Formato",
      value,
    });
  }

  // Skip 3: Inicial del artista (y de la colaboración si hay)
  if (skipCount >= 3) {
    if (artistAlreadyKnown) {
      hints.push({
        level: 3,
        label: "Palabras",
        value: `El título tiene ${titleWords.length} ${titleWords.length === 1 ? "palabra" : "palabras"}`,
      });
    } else {
      const firstChar = [...track.artist.trim()][0]?.toUpperCase() || "?";
      const letterCount = track.artist.replace(/\s+/g, "").length;
      const featHint =
        collabs.length > 0
          ? ` · Feat. empieza por «${([...collabs[0].trim()][0] || "?").toUpperCase()}»`
          : "";
      hints.push({
        level: 3,
        label: "Artista",
        value: `Empieza por «${firstChar}» (${letterCount} letras)${featHint}`,
      });
    }
  }

  // Skip 4: Estructura del título (1ª letra de cada palabra)
  if (skipCount >= 4) {
    hints.push({
      level: 4,
      label: "Título",
      value: `${maskTitleWords(cleanTitle, 1)} (${titleWords.length} ${titleWords.length === 1 ? "palabra" : "palabras"})`,
    });
  }

  // Skip 5: Artista revelado (o más letras del título si ya conocía el artista)
  if (skipCount >= 5) {
    if (artistAlreadyKnown) {
      hints.push({
        level: 5,
        label: "Letras",
        value: maskTitleWords(cleanTitle, 2),
      });
    } else {
      hints.push({
        level: 5,
        label: "Artista",
        value: allArtists.length > 1 ? allArtists.join(", ") : track.artist,
      });
    }
  }

  return hints;
}

export function buildShareText(
  modeLabel: string,
  guesses: GuessEntry[],
  won: boolean,
  dayKey?: string
): string {
  const squares = Array.from({ length: MAX_ATTEMPTS }, (_, idx) => {
    const g = guesses[idx];
    if (!g) return "⬜";
    if (g.outcome === "correct") return "🟩";
    if (g.outcome === "artist_match") return "🟨";
    if (g.outcome === "skipped" || g.outcome === "gave_up") return "⬛";
    return "🟥";
  }).join("");

  const header = dayKey ? `🎧 MonchiPop Diario · ${dayKey}` : `🎧 MonchiPop · ${modeLabel}`;
  const speaker = won ? "🔊" : "🔇";
  const result = won ? `${guesses.length}/${MAX_ATTEMPTS}` : `X/${MAX_ATTEMPTS}`;
  return `${header}\n${speaker} ${squares} (${result})\nmonchihub`;
}

export function isLikelySpotifyUrl(raw: string): boolean {
  const s = (raw || "").trim();
  return (
    /open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:embed\/)?(playlist|album|artist)\/[A-Za-z0-9]{10,40}/.test(s) ||
    /spotify:(playlist|album|artist):[A-Za-z0-9]{10,40}/.test(s) ||
    /https?:\/\/(spotify\.link|sp\.ti)\//.test(s)
  );
}
