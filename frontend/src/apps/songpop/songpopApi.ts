import { getToken } from "../../lib/api";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:7860").replace(/\/$/, "");

export interface SongPopCategory {
  id: string;
  name: string;
  subtitle: string;
  badge: string;
  accent: string;
  artist_count: number;
  artists?: string[];
}

export interface SongPopTrack {
  id: string;
  deezer_id?: string | null;
  title: string;
  short_title?: string;
  artist: string;
  artists: string[];
  album: string;
  release_year?: number | null;
  cover_url: string;
  preview_url: string;
  external_url: string;
  rank?: number;
  source: "deezer" | "spotify";
}

export interface SongPopSuggestion {
  id: string;
  title: string;
  artist: string;
  artists?: string[];
  cover_url?: string;
}

export interface SongPopArtistResult {
  deezer_id: number;
  name: string;
  picture_url: string;
  nb_fan: number;
}

export interface CustomArtistSelection {
  name: string;
  deezer_id?: number | null;
  picture_url?: string;
}

export interface SongPopUserStats {
  total_points: number;
  games_played: number;
  games_won: number;
  current_streak: number;
  best_streak: number;
}

export interface SongPopCategoriesResponse {
  daily_date: string;
  daily_completed: boolean;
  categories: SongPopCategory[];
  my_stats: SongPopUserStats | null;
}

export interface SongPopPlaylistInfo {
  id: string;
  kind: "playlist" | "album" | "artist";
  name: string;
  owner: string;
  cover_url: string;
  source_url: string;
  track_count: number;
  artist_count: number;
  sample_artists: string[];
}

export type SongPopDifficulty = "hits" | "normal" | "ball_knowledge";

export interface SongPopSessionResponse {
  mode: "category" | "spotify" | "artists";
  category_id?: string;
  source_mode?: "artists" | "playlist";
  label: string;
  min_year?: number | null;
  difficulty?: SongPopDifficulty;
  selected_artists?: CustomArtistSelection[];
  playlist?: SongPopPlaylistInfo;
  tracks: SongPopTrack[];
  suggestions: SongPopSuggestion[];
}

export interface SongPopDailyResponse {
  day_key: string;
  track: SongPopTrack;
  suggestions: SongPopSuggestion[];
  already_played: boolean;
  my_result: {
    won: boolean;
    attempts: number;
    score: number;
    guesses: string[];
  } | null;
}

export interface SongPopDailyLeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  won: boolean;
  attempts: number;
  score: number;
}

export interface SongPopOverallLeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  total_points: number;
  games_played: number;
  games_won: number;
  current_streak: number;
  best_streak: number;
}

export interface SongPopLeaderboardResponse {
  daily_date: string;
  daily: SongPopDailyLeaderboardRow[];
  overall: SongPopOverallLeaderboardRow[];
  me: (SongPopUserStats & { user_id: string; username: string }) | null;
}

export interface RecentSpotifyPlaylist {
  url: string;
  name: string;
  owner: string;
  cover_url: string;
  artist_count: number;
  source_mode: "artists" | "playlist";
}

export interface RecentArtistMix {
  id: string;
  label: string;
  artists: CustomArtistSelection[];
}

async function songpopFetch<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      signal: init.signal ?? ctrl.signal,
    });
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({ detail: resp.statusText }));
      throw new Error(errBody.detail || `Error HTTP ${resp.status}`);
    }
    return (await resp.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export function fetchSongPopCategories(): Promise<SongPopCategoriesResponse> {
  return songpopFetch<SongPopCategoriesResponse>("/api/songpop/categories", {}, 15_000);
}

export function fetchCategoryArtists(
  categoryId: string,
  signal?: AbortSignal
): Promise<{ category_id: string; artists: CustomArtistSelection[] }> {
  return songpopFetch<{ category_id: string; artists: CustomArtistSelection[] }>(
    `/api/songpop/categories/${encodeURIComponent(categoryId)}/artists`,
    { signal },
    20_000
  );
}

export function startCategorySession(
  categoryId: string,
  excludeIds: string[] = [],
  count = 12,
  minYear: number | null = null,
  difficulty: SongPopDifficulty = "normal",
  customArtists?: CustomArtistSelection[] | null
): Promise<SongPopSessionResponse> {
  const body: Record<string, unknown> = {
    category_id: categoryId,
    count,
    exclude_ids: excludeIds,
    min_year: minYear,
    difficulty,
  };
  if (customArtists && customArtists.length > 0) {
    body.custom_artists = customArtists.map((a) => ({
      name: a.name,
      deezer_id: a.deezer_id ?? null,
    }));
  }
  return songpopFetch<SongPopSessionResponse>(
    "/api/songpop/session/category",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    30_000
  );
}

export function startSpotifySession(
  url: string,
  sourceMode: "artists" | "playlist",
  excludeIds: string[] = [],
  count = 12,
  minYear: number | null = null,
  difficulty: SongPopDifficulty = "normal"
): Promise<SongPopSessionResponse> {
  return songpopFetch<SongPopSessionResponse>(
    "/api/songpop/session/spotify",
    {
      method: "POST",
      body: JSON.stringify({
        url: url.trim(),
        source_mode: sourceMode,
        count,
        exclude_ids: excludeIds,
        min_year: minYear,
        difficulty,
      }),
    },
    35_000
  );
}

export function startArtistsSession(
  artists: CustomArtistSelection[],
  excludeIds: string[] = [],
  count = 12,
  minYear: number | null = null,
  difficulty: SongPopDifficulty = "normal"
): Promise<SongPopSessionResponse> {
  return songpopFetch<SongPopSessionResponse>(
    "/api/songpop/session/artists",
    {
      method: "POST",
      body: JSON.stringify({
        artists: artists.map((a) => ({ name: a.name, deezer_id: a.deezer_id ?? null })),
        count,
        exclude_ids: excludeIds,
        min_year: minYear,
        difficulty,
      }),
    },
    35_000
  );
}

export function fetchSongPopCredits(
  artist: string,
  title: string,
  signal?: AbortSignal
): Promise<{ producers: string[] }> {
  const params = new URLSearchParams({ artist: artist.trim(), title: title.trim() });
  return songpopFetch<{ producers: string[] }>(
    `/api/songpop/credits?${params.toString()}`,
    { signal },
    10_000
  );
}

export function searchSongPopArtists(
  query: string,
  signal?: AbortSignal
): Promise<{ items: SongPopArtistResult[] }> {
  const q = encodeURIComponent(query.trim());
  return songpopFetch<{ items: SongPopArtistResult[] }>(
    `/api/songpop/artists/search?q=${q}`,
    { signal },
    8_000
  );
}

export function fetchDailyChallenge(): Promise<SongPopDailyResponse> {
  return songpopFetch<SongPopDailyResponse>("/api/songpop/daily", {}, 20_000);
}

export function searchSongPopTracks(
  query: string,
  signal?: AbortSignal
): Promise<{ items: SongPopSuggestion[] }> {
  const q = encodeURIComponent(query.trim());
  return songpopFetch<{ items: SongPopSuggestion[] }>(
    `/api/songpop/search?q=${q}`,
    { signal },
    8_000
  );
}

export function submitSongPopResult(payload: {
  mode: "daily" | "category" | "spotify" | "artists";
  category_id?: string | null;
  won: boolean;
  attempts: number;
  score: number;
  guesses: string[];
  day_key?: string;
}): Promise<{ saved: boolean; daily_recorded?: boolean; stats: SongPopUserStats | null }> {
  return songpopFetch("/api/songpop/result", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchSongPopLeaderboard(): Promise<SongPopLeaderboardResponse> {
  return songpopFetch<SongPopLeaderboardResponse>("/api/songpop/leaderboard", {}, 15_000);
}

// --- Persistencia local (playlists recientes + respaldo offline/demo) ---

const RECENT_PLAYLISTS_KEY = "monchihub_songpop_recent_playlists_v1";
const LOCAL_STATS_KEY = "monchihub_songpop_local_stats_v1";
const LOCAL_DAILY_KEY = "monchihub_songpop_local_daily_v1";

export function loadRecentPlaylists(): RecentSpotifyPlaylist[] {
  try {
    const raw = localStorage.getItem(RECENT_PLAYLISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function saveRecentPlaylist(entry: RecentSpotifyPlaylist): RecentSpotifyPlaylist[] {
  const existing = loadRecentPlaylists().filter((p) => p.url !== entry.url);
  const next = [entry, ...existing].slice(0, 6);
  try {
    localStorage.setItem(RECENT_PLAYLISTS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function loadLocalStats(): SongPopUserStats {
  try {
    const raw = localStorage.getItem(LOCAL_STATS_KEY);
    if (raw) return JSON.parse(raw) as SongPopUserStats;
  } catch {
    /* ignore */
  }
  return { total_points: 0, games_played: 0, games_won: 0, current_streak: 0, best_streak: 0 };
}

export function updateLocalStats(won: boolean, score: number): SongPopUserStats {
  const cur = loadLocalStats();
  const nextStreak = won ? cur.current_streak + 1 : 0;
  const next: SongPopUserStats = {
    total_points: cur.total_points + (won ? score : 0),
    games_played: cur.games_played + 1,
    games_won: cur.games_won + (won ? 1 : 0),
    current_streak: nextStreak,
    best_streak: Math.max(cur.best_streak, nextStreak),
  };
  try {
    localStorage.setItem(LOCAL_STATS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function loadLocalDailyResult(dayKey: string): SongPopDailyResponse["my_result"] {
  try {
    const raw = localStorage.getItem(LOCAL_DAILY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, SongPopDailyResponse["my_result"]>;
    return parsed[dayKey] ?? null;
  } catch {
    return null;
  }
}

export function saveLocalDailyResult(
  dayKey: string,
  result: NonNullable<SongPopDailyResponse["my_result"]>
): void {
  try {
    const raw = localStorage.getItem(LOCAL_DAILY_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    parsed[dayKey] = result;
    localStorage.setItem(LOCAL_DAILY_KEY, JSON.stringify(parsed));
  } catch {
    /* ignore */
  }
}

const MIN_YEAR_KEY = "monchihub_songpop_min_year_v1";

export function loadMinYearPreference(): number | null {
  try {
    const raw = localStorage.getItem(MIN_YEAR_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1960 && n <= 2035 ? n : null;
  } catch {
    return null;
  }
}

export function saveMinYearPreference(year: number | null): void {
  try {
    if (year === null) {
      localStorage.removeItem(MIN_YEAR_KEY);
    } else {
      localStorage.setItem(MIN_YEAR_KEY, String(year));
    }
  } catch {
    /* ignore */
  }
}

const RECENT_ARTIST_MIXES_KEY = "monchihub_songpop_recent_artist_mixes_v1";

export function loadRecentArtistMixes(): RecentArtistMix[] {
  try {
    const raw = localStorage.getItem(RECENT_ARTIST_MIXES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function saveRecentArtistMix(
  artists: CustomArtistSelection[],
  label: string
): RecentArtistMix[] {
  const id = artists
    .map((a) => (a.deezer_id ? `id:${a.deezer_id}` : a.name.toLowerCase().trim()))
    .sort()
    .join("|");
  const entry: RecentArtistMix = { id, label, artists };
  const existing = loadRecentArtistMixes().filter((m) => m.id !== id);
  const next = [entry, ...existing].slice(0, 6);
  try {
    localStorage.setItem(RECENT_ARTIST_MIXES_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

const DIFFICULTY_KEY = "monchihub_songpop_difficulty_v1";

export function loadDifficultyPreference(): SongPopDifficulty {
  try {
    const raw = localStorage.getItem(DIFFICULTY_KEY);
    if (raw === "hits" || raw === "normal" || raw === "ball_knowledge") return raw;
  } catch {
    /* ignore */
  }
  return "normal";
}

export function saveDifficultyPreference(diff: SongPopDifficulty): void {
  try {
    localStorage.setItem(DIFFICULTY_KEY, diff);
  } catch {
    /* ignore */
  }
}

export interface ScopeSetupPrefs {
  minYear: number | null;
  difficulty: SongPopDifficulty;
}

const SCOPE_PREFS_KEY = "monchihub_songpop_scope_prefs_v1";

export function loadAllScopeSetupPrefs(): Record<string, ScopeSetupPrefs> {
  try {
    const raw = localStorage.getItem(SCOPE_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, ScopeSetupPrefs> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const obj = v as Record<string, unknown>;
      const yr =
        typeof obj.minYear === "number" && Number.isInteger(obj.minYear) && obj.minYear >= 1960 && obj.minYear <= 2035
          ? obj.minYear
          : null;
      const diff: SongPopDifficulty =
        obj.difficulty === "hits" || obj.difficulty === "ball_knowledge" ? obj.difficulty : "normal";
      out[k] = { minYear: yr, difficulty: diff };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveScopeSetupPrefs(
  scopeKey: string,
  prefs: ScopeSetupPrefs
): Record<string, ScopeSetupPrefs> {
  const all = loadAllScopeSetupPrefs();
  all[scopeKey] = prefs;
  try {
    localStorage.setItem(SCOPE_PREFS_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
  return all;
}
