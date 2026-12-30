import type { SongPopSuggestion, SongPopTrack } from "./songpopApi";

/** Duraciones acumuladas en segundos por intento (estilo Heardle clásico). */
export const SNIPPET_STEPS = [1, 2, 4, 7, 11, 16] as const;
export const MAX_ATTEMPTS = SNIPPET_STEPS.length;
export const MAX_SNIPPET_SEC = SNIPPET_STEPS[SNIPPET_STEPS.length - 1];

export const ATTEMPT_SCORES = [600, 500, 400, 300, 200, 100] as const;

export type GuessOutcome = "correct" | "artist_match" | "wrong" | "skipped";

export interface GuessEntry {
  outcome: GuessOutcome;
  label: string;
  artist?: string;
  title?: string;
}

/** Normaliza texto quitando tildes, paréntesis (feat/remix) y puntuación para comparar con justicia. */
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

function getTrackNormalizedArtists(track: SongPopTrack): string[] {
  const raw = [track.artist, ...(track.artists || [])];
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
  guess: { title: string; artist: string } | string,
  target: SongPopTrack
): "correct" | "artist_match" | "wrong" {
  const targetTitle = normalizeSongText(target.short_title || target.title);
  const targetFullTitle = normalizeSongText(target.title);
  const targetArtists = getTrackNormalizedArtists(target);

  if (typeof guess === "string") {
    const rawNorm = normalizeSongText(guess);
    if (!rawNorm) return "wrong";
    // Si escribió el título directamente o "Artista - Título"
    if (
      rawNorm === targetTitle ||
      rawNorm === targetFullTitle ||
      (targetTitle.length >= 3 && rawNorm.includes(targetTitle))
    ) {
      return "correct";
    }
    if (targetArtists.some((a) => a.length >= 3 && (rawNorm === a || rawNorm.includes(a)))) {
      return "artist_match";
    }
    return "wrong";
  }

  const guessTitle = normalizeSongText(guess.title);
  const guessArtistNorm = normalizeSongText(guess.artist);
  const guessArtists = guess.artist
    .split(/[,&x×/]/i)
    .map((p) => normalizeSongText(p))
    .filter((p) => p.length >= 2);
  if (guessArtistNorm && !guessArtists.includes(guessArtistNorm)) {
    guessArtists.push(guessArtistNorm);
  }

  const artistMatches = guessArtists.some((ga) =>
    targetArtists.some((ta) => ta === ga || (ta.length >= 4 && ga.includes(ta)) || (ga.length >= 4 && ta.includes(ga)))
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

export function filterSuggestions(
  query: string,
  localPool: SongPopSuggestion[],
  remotePool: SongPopSuggestion[]
): SongPopSuggestion[] {
  const qNorm = normalizeSongText(query);
  if (!qNorm) return [];
  const tokens = qNorm.split(" ").filter(Boolean);

  const merged = [...localPool, ...remotePool];
  const seen = new Set<string>();
  const scored: { item: SongPopSuggestion; score: number }[] = [];

  for (const item of merged) {
    const key = `${normalizeSongText(item.artist)}::${normalizeSongText(item.title)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const tNorm = normalizeSongText(item.title);
    const aNorm = normalizeSongText(item.artist);
    const combined = `${aNorm} ${tNorm}`;

    const allTokensMatch = tokens.every((tok) => combined.includes(tok));
    if (!allTokensMatch) continue;

    let score = 1;
    if (tNorm.startsWith(qNorm) || aNorm.startsWith(qNorm)) score += 6;
    else if (tNorm.includes(qNorm) || aNorm.includes(qNorm)) score += 3;
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 8).map((s) => s.item);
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
    if (g.outcome === "skipped") return "⬛";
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
