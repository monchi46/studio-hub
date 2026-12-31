import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Copy,
  Disc3,
  ExternalLink,
  Flag,
  Flame,
  Headphones,
  Infinity as InfinityIcon,
  Lightbulb,
  Link2,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shuffle,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { AlertBanner, Button, CatMascot, OledDisplay, Skeleton, SurfaceCard } from "../../core/ui";
import { getToken } from "../../lib/api";
import {
  fetchCategoryArtists,
  fetchDailyChallenge,
  fetchSongPopCategories,
  fetchSongPopCredits,
  fetchSongPopLeaderboard,
  loadAllScopeSetupPrefs,
  loadLocalDailyResult,
  loadLocalStats,
  loadRecentArtistMixes,
  loadRecentPlaylists,
  saveLocalDailyResult,
  saveRecentArtistMix,
  saveRecentPlaylist,
  saveScopeSetupPrefs,
  searchSongPopArtists,
  searchSongPopTracks,
  startArtistsSession,
  startCategorySession,
  startSpotifySession,
  submitSongPopResult,
  updateLocalStats,
  type CustomArtistSelection,
  type RecentArtistMix,
  type RecentSpotifyPlaylist,
  type ScopeSetupPrefs,
  type SongPopArtistResult,
  type SongPopCategory,
  type SongPopDailyResponse,
  type SongPopDifficulty,
  type SongPopLeaderboardResponse,
  type SongPopPlaylistInfo,
  type SongPopSuggestion,
  type SongPopTrack,
  type SongPopUserStats,
} from "./songpopApi";
import {
  buildProgressiveHints,
  buildShareText,
  evaluateGuess,
  filterSuggestions,
  isLikelySpotifyUrl,
  MAX_ATTEMPTS,
  MAX_SNIPPET_SEC,
  scoreForAttempt,
  SNIPPET_STEPS,
  type GuessEntry,
} from "./songpopUtils";

type GameMode = "category" | "spotify" | "artists" | "daily";
type RoundStatus = "playing" | "won" | "lost";

interface ActiveSession {
  mode: GameMode;
  label: string;
  categoryId?: string;
  spotifyUrl?: string;
  sourceMode?: "artists" | "playlist";
  selectedArtists?: CustomArtistSelection[];
  minYear?: number | null;
  difficulty?: SongPopDifficulty;
  playlist?: SongPopPlaylistInfo;
  dayKey?: string;
  tracks: SongPopTrack[];
  suggestions: SongPopSuggestion[];
  trackIndex: number;
  sessionScore: number;
  sessionWins: number;
  sessionRounds: number;
}

const DIFFICULTY_OPTIONS: Array<{
  id: SongPopDifficulty;
  label: string;
  desc: string;
  shortLabel: string;
}> = [
  {
    id: "hits",
    label: "Hits",
    shortLabel: "Hits",
    desc: "Los temas más conocidos",
  },
  {
    id: "normal",
    label: "Normal",
    shortLabel: "Normal",
    desc: "Mezcla de todo el catálogo",
  },
  {
    id: "ball_knowledge",
    label: "Ball Knowledge",
    shortLabel: "Ball Knowledge",
    desc: "Temas más under y ocultos",
  },
];

const DIFFICULTY_LABEL: Record<SongPopDifficulty, string> = {
  hits: "Hits",
  normal: "Normal",
  ball_knowledge: "Ball Knowledge",
};

const YEAR_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: "Cualquiera", value: null },
  { label: "2025+", value: 2025 },
  { label: "2024+", value: 2024 },
  { label: "2022+", value: 2022 },
  { label: "2020+", value: 2020 },
  { label: "2018+", value: 2018 },
  { label: "2015+", value: 2015 },
  { label: "2010+", value: 2010 },
];

const SELECTABLE_YEARS: number[] = Array.from(
  { length: new Date().getFullYear() - 1989 },
  (_, i) => new Date().getFullYear() - i
);

const FALLBACK_CATEGORIES: SongPopCategory[] = [
  {
    id: "under-es",
    name: "Under Español",
    subtitle: "Gloosito, Mda, 8belial, Disobey, El Bugg, Lilkovo, superreservao, l0rna…",
    badge: "UNDER ES",
    accent: "#a855f7",
    artist_count: 49,
  },
  {
    id: "urbano-es",
    name: "Urbano España",
    subtitle: "Quevedo, Saiko, C. Tangana, Morad, Rels B, Dellafuente…",
    badge: "ES",
    accent: "#f59e0b",
    artist_count: 20,
  },
  {
    id: "hiphop-en",
    name: "Hip Hop Inglés",
    subtitle: "Kendrick, Travis Scott, Drake, Kanye, Future, Playboi Carti…",
    badge: "US",
    accent: "#ef4444",
    artist_count: 20,
  },
  {
    id: "reggaeton",
    name: "Reggaetón & Latin",
    subtitle: "Bad Bunny, Feid, Rauw Alejandro, Myke Towers, Eladio, Duki…",
    badge: "LATAM",
    accent: "#10b981",
    artist_count: 20,
  },
  {
    id: "uk-drill",
    name: "UK Rap & Drill",
    subtitle: "Central Cee, Dave, Stormzy, Skepta, Headie One, J Hus…",
    badge: "UK",
    accent: "#38bdf8",
    artist_count: 16,
  },
  {
    id: "rnb-soul",
    name: "R&B & Neo-Soul",
    subtitle: "The Weeknd, Frank Ocean, SZA, Brent Faiyaz, Kali Uchis…",
    badge: "R&B",
    accent: "#ec4899",
    artist_count: 16,
  },
  {
    id: "pop-global",
    name: "Hits & Electrónica",
    subtitle: "Daft Punk, Fred again.., Billie Eilish, Dua Lipa, Tame Impala…",
    badge: "GLOBAL",
    accent: "#34d399",
    artist_count: 16,
  },
];

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  if (sec < 10 && sec > 0) {
    return `${mins}:${rem.toFixed(1).padStart(4, "0")}`;
  }
  return `${mins}:${Math.floor(rem).toString().padStart(2, "0")}`;
}

function formatDayLabel(dayKey: string): string {
  if (!dayKey) return "Hoy";
  const parts = dayKey.split("-");
  if (parts.length !== 3) return dayKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dayKey;
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(d);
}

function SpotifyMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 1.5C6.201 1.5 1.5 6.201 1.5 12S6.201 22.5 12 22.5 22.5 17.799 22.5 12 17.799 1.5 12 1.5zm4.815 15.146a.748.748 0 0 1-1.03.248c-2.82-1.723-6.371-2.113-10.553-1.158a.75.75 0 0 1-.334-1.462c4.576-1.046 8.502-.596 11.669 1.342a.75.75 0 0 1 .248 1.03zm1.468-3.266a.937.937 0 0 1-1.288.308c-3.228-1.984-8.15-2.559-11.969-1.4a.938.938 0 1 1-.544-1.795c4.362-1.324 9.784-.682 13.493 1.599a.937.937 0 0 1 .308 1.288zm.126-3.4c-3.872-2.3-10.26-2.512-13.956-1.39a1.125 1.125 0 0 1-.653-2.153c4.243-1.288 11.296-1.04 15.754 1.606a1.125 1.125 0 0 1-1.145 1.937z" />
    </svg>
  );
}

const DEFAULT_SCOPE_PREFS: ScopeSetupPrefs = { minYear: null, difficulty: "normal" };

function normalizeArtistKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export default function SongPopPage() {
  // --- Lobby state ---
  const [categories, setCategories] = useState<SongPopCategory[]>(FALLBACK_CATEGORIES);
  const [loadingLobby, setLoadingLobby] = useState(true);
  const [dailyDate, setDailyDate] = useState("");
  const [dailyCompleted, setDailyCompleted] = useState(false);
  const [myStats, setMyStats] = useState<SongPopUserStats>(() => loadLocalStats());
  const [leaderboard, setLeaderboard] = useState<SongPopLeaderboardResponse | null>(null);
  const [leaderboardTab, setLeaderboardTab] = useState<"daily" | "overall">("daily");
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);

  // --- Preferencias independientes por categoría / modo (año mínimo + nivel) ---
  const [scopePrefsMap, setScopePrefsMap] = useState<Record<string, ScopeSetupPrefs>>(() =>
    loadAllScopeSetupPrefs()
  );

  const getScopePrefs = useCallback(
    (scopeKey: string): ScopeSetupPrefs => scopePrefsMap[scopeKey] ?? DEFAULT_SCOPE_PREFS,
    [scopePrefsMap]
  );

  const updateScopePrefs = useCallback((scopeKey: string, patch: Partial<ScopeSetupPrefs>) => {
    setScopePrefsMap((prev) => {
      const current = prev[scopeKey] ?? DEFAULT_SCOPE_PREFS;
      const nextPrefs: ScopeSetupPrefs = { ...current, ...patch };
      return saveScopeSetupPrefs(scopeKey, nextPrefs);
    });
    setLobbyError(null);
  }, []);

  // --- Spotify / Custom Artists input ---
  const [customModeTab, setCustomModeTab] = useState<"spotify" | "artists">("spotify");
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [spotifySourceMode, setSpotifySourceMode] = useState<"artists" | "playlist">("artists");
  const [recentPlaylists, setRecentPlaylists] = useState<RecentSpotifyPlaylist[]>(() =>
    loadRecentPlaylists()
  );

  // --- Custom multi-artist builder state ---
  const [artistQuery, setArtistQuery] = useState("");
  const [artistResults, setArtistResults] = useState<SongPopArtistResult[]>([]);
  const [searchingArtists, setSearchingArtists] = useState(false);
  const [artistDropdownOpen, setArtistDropdownOpen] = useState(false);
  const [selectedCustomArtists, setSelectedCustomArtists] = useState<CustomArtistSelection[]>([]);
  const [recentArtistMixes, setRecentArtistMixes] = useState<RecentArtistMix[]>(() =>
    loadRecentArtistMixes()
  );
  const artistSearchWrapRef = useRef<HTMLDivElement>(null);

  // --- Pre-game Category Setup state (lista editable de artistas + año + nivel por categoría) ---
  const [configuringCategory, setConfiguringCategory] = useState<SongPopCategory | null>(null);
  const categoryArtistsCacheRef = useRef<Record<string, CustomArtistSelection[]>>({});
  const [categoryBaseArtists, setCategoryBaseArtists] = useState<CustomArtistSelection[]>([]);
  const [loadingCategoryPhotos, setLoadingCategoryPhotos] = useState(false);
  const [removedCategoryKeys, setRemovedCategoryKeys] = useState<Set<string>>(() => new Set());
  const [addedCategoryArtists, setAddedCategoryArtists] = useState<CustomArtistSelection[]>([]);
  const [catArtistQuery, setCatArtistQuery] = useState("");
  const [catArtistResults, setCatArtistResults] = useState<SongPopArtistResult[]>([]);
  const [searchingCatArtists, setSearchingCatArtists] = useState(false);
  const [catArtistDropdownOpen, setCatArtistDropdownOpen] = useState(false);
  const catArtistSearchWrapRef = useRef<HTMLDivElement>(null);

  // --- Launch loading / errors ---
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [lobbyError, setLobbyError] = useState<string | null>(null);

  // --- Active game state ---
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [guesses, setGuesses] = useState<GuessEntry[]>([]);
  const [roundStatus, setRoundStatus] = useState<RoundStatus>("playing");
  const roundStatusRef = useRef<RoundStatus>("playing");
  const [lastAwardedScore, setLastAwardedScore] = useState(0);
  const [loadingNextBatch, setLoadingNextBatch] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [roundBanner, setRoundBanner] = useState<string | null>(null);
  const [trackProducers, setTrackProducers] = useState<string[] | null>(null);
  const [loadingProducers, setLoadingProducers] = useState(false);
  const playedIdsRef = useRef<Set<string>>(new Set());

  // --- Autocomplete input state ---
  const [query, setQuery] = useState("");
  const [selectedSuggestion, setSelectedSuggestion] = useState<SongPopSuggestion | null>(null);
  const [remoteSuggestions, setRemoteSuggestions] = useState<SongPopSuggestion[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // --- Audio playback state ---
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPositionRef = useRef<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewDuration, setPreviewDuration] = useState(30);

  useEffect(() => {
    roundStatusRef.current = roundStatus;
  }, [roundStatus]);

  const currentTrack: SongPopTrack | null = useMemo(() => {
    if (!session) return null;
    return session.tracks[session.trackIndex] ?? null;
  }, [session]);

  const attemptIndex = Math.min(guesses.length, MAX_ATTEMPTS - 1);
  const unlockedLimitSec =
    roundStatus === "playing" ? SNIPPET_STEPS[attemptIndex] : Math.max(previewDuration, 29);

  const skipCount = useMemo(
    () => guesses.filter((g) => g.outcome === "skipped").length,
    [guesses]
  );
  const artistAlreadyKnown = useMemo(
    () => guesses.some((g) => g.outcome === "artist_match"),
    [guesses]
  );
  const progressiveHints = useMemo(() => {
    if (!currentTrack || skipCount <= 0) return [];
    return buildProgressiveHints(currentTrack, skipCount, artistAlreadyKnown);
  }, [currentTrack, skipCount, artistAlreadyKnown]);

  const activeCategoryArtists = useMemo(() => {
    const kept = categoryBaseArtists.filter(
      (a) => !removedCategoryKeys.has(normalizeArtistKey(a.name))
    );
    return [...kept, ...addedCategoryArtists];
  }, [categoryBaseArtists, removedCategoryKeys, addedCategoryArtists]);

  const removedCategoryArtists = useMemo(() => {
    if (removedCategoryKeys.size === 0) return [];
    return categoryBaseArtists.filter((a) => removedCategoryKeys.has(normalizeArtistKey(a.name)));
  }, [categoryBaseArtists, removedCategoryKeys]);

  // --- Load lobby metadata + leaderboard ---
  const refreshLobbyData = useCallback(async () => {
    setLoadingLobby(true);
    setLoadingLeaderboard(true);
    try {
      const [catRes, lbRes] = await Promise.allSettled([
        fetchSongPopCategories(),
        fetchSongPopLeaderboard(),
      ]);

      if (catRes.status === "fulfilled") {
        if (catRes.value.categories.length > 0) {
          setCategories(catRes.value.categories);
        }
        setDailyDate(catRes.value.daily_date);
        const localDaily = loadLocalDailyResult(catRes.value.daily_date);
        setDailyCompleted(Boolean(catRes.value.daily_completed || localDaily));
        if (catRes.value.my_stats) {
          setMyStats(catRes.value.my_stats);
        }
      }

      if (lbRes.status === "fulfilled") {
        setLeaderboard(lbRes.value);
        if (lbRes.value.me) {
          setMyStats({
            total_points: lbRes.value.me.total_points,
            games_played: lbRes.value.me.games_played,
            games_won: lbRes.value.me.games_won,
            current_streak: lbRes.value.me.current_streak,
            best_streak: lbRes.value.me.best_streak,
          });
        }
      }
    } finally {
      setLoadingLobby(false);
      setLoadingLeaderboard(false);
    }
  }, []);

  useEffect(() => {
    void refreshLobbyData();
  }, [refreshLobbyData]);

  const inSession = Boolean(session);
  const setupCatId = configuringCategory?.id ?? null;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [inSession, setupCatId]);

  // Hidratar fotos de perfil de los artistas al abrir el configurador de una categoría
  useEffect(() => {
    if (!configuringCategory) {
      setLoadingCategoryPhotos(false);
      return;
    }
    const catId = configuringCategory.id;
    const cached = categoryArtistsCacheRef.current[catId];
    if (cached && cached.length > 0) {
      setCategoryBaseArtists(cached);
      setLoadingCategoryPhotos(false);
      return;
    }
    const ctrl = new AbortController();
    setLoadingCategoryPhotos(true);
    void fetchCategoryArtists(catId, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        const list = res.artists || [];
        if (list.length > 0) {
          categoryArtistsCacheRef.current[catId] = list;
          setCategoryBaseArtists(list);
        }
      })
      .catch(() => {
        /* mantiene la lista de nombres ya cargada si falla la red */
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingCategoryPhotos(false);
      });
    return () => ctrl.abort();
  }, [configuringCategory?.id]);

  // --- Audio helpers ---
  const stopAudio = useCallback((resetTime = true) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      if (resetTime) {
        try {
          audio.currentTime = 0;
        } catch {
          /* ignore */
        }
      }
    }
    setIsPlaying(false);
    if (resetTime) {
      lastPositionRef.current = 0;
      setElapsedSec(0);
    }
  }, []);

  const startPlayback = useCallback(
    async (limitOverride?: number) => {
      const audio = audioRef.current;
      if (!audio || !currentTrack?.preview_url) return;
      setAudioError(null);

      const limit = limitOverride ?? unlockedLimitSec;
      const isPlayingPhase = roundStatusRef.current === "playing";
      try {
        if (audio.src !== currentTrack.preview_url) {
          setAudioLoading(true);
          audio.src = currentTrack.preview_url;
          audio.load();
        }
        if (audio.currentTime >= limit - 0.05 || isPlayingPhase) {
          audio.currentTime = 0;
          lastPositionRef.current = 0;
          setElapsedSec(0);
        }
        await audio.play();
        setIsPlaying(true);
        setAudioLoading(false);
      } catch (err) {
        setIsPlaying(false);
        setAudioLoading(false);
        const msg = err instanceof Error ? err.message : "";
        if (!msg.toLowerCase().includes("abort")) {
          setAudioError("No se pudo reproducir el fragmento. Pulsa reintentar o cambia de canción.");
        }
      }
    },
    [currentTrack, unlockedLimitSec]
  );

  // Al revelarse la canción (ganando, fallando o con "Ni idea"), continuar o arrancar automáticamente por donde iba
  const resumePlaybackOnReveal = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !currentTrack?.preview_url) return;
    setAudioError(null);
    try {
      if (audio.src !== currentTrack.preview_url) {
        setAudioLoading(true);
        audio.src = currentTrack.preview_url;
        audio.load();
      }
      if (!audio.paused) {
        setIsPlaying(true);
        setAudioLoading(false);
        return;
      }
      const resumeAt = Math.max(audio.currentTime || 0, lastPositionRef.current || 0);
      const maxDur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 29.5;
      const safePos = resumeAt < maxDur - 0.4 ? resumeAt : 0;
      if (Math.abs((audio.currentTime || 0) - safePos) > 0.08) {
        try {
          audio.currentTime = safePos;
        } catch {
          /* ignore if metadata not yet loaded */
        }
      }
      lastPositionRef.current = safePos;
      setElapsedSec(safePos);
      await audio.play();
      setIsPlaying(true);
      setAudioLoading(false);
    } catch {
      setAudioLoading(false);
    }
  }, [currentTrack]);

  const togglePlayback = useCallback(() => {
    if (isPlaying) {
      stopAudio(false);
    } else {
      void startPlayback();
    }
  }, [isPlaying, stopAudio, startPlayback]);

  const handleSeekRevealedAudio = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (roundStatusRef.current === "playing") return;
      const audio = audioRef.current;
      if (!audio) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : previewDuration;
      const target = ratio * dur;
      try {
        audio.currentTime = target;
      } catch {
        /* ignore */
      }
      lastPositionRef.current = target;
      setElapsedSec(target);
    },
    [previewDuration]
  );

  // Smooth rAF playhead monitor & snippet cutoff
  useEffect(() => {
    if (!isPlaying) return;
    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        setIsPlaying(false);
        return;
      }
      const cur = audio.currentTime || 0;
      if (roundStatusRef.current === "playing" && cur >= unlockedLimitSec) {
        // Pausar exactamente en el límite sin volver a 0 para poder continuar desde aquí al revelarse
        audio.pause();
        lastPositionRef.current = cur;
        setElapsedSec(unlockedLimitSec);
        setIsPlaying(false);
        return;
      }
      lastPositionRef.current = cur;
      setElapsedSec(cur);
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, unlockedLimitSec, roundStatus]);

  // Load new track into <audio> whenever currentTrack changes
  useEffect(() => {
    stopAudio(true);
    setAudioError(null);
    setPreviewDuration(30);
    const audio = audioRef.current;
    if (!audio) return;
    if (currentTrack?.preview_url) {
      audio.src = currentTrack.preview_url;
      audio.load();
    } else {
      audio.removeAttribute("src");
    }
  }, [currentTrack?.id, currentTrack?.preview_url, stopAudio]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => stopAudio(true);
  }, [stopAudio]);

  // Spacebar shortcut for play/pause when not typing
  useEffect(() => {
    if (!session) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      togglePlayback();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [session, togglePlayback]);

  // Close autocomplete dropdowns on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
      if (artistSearchWrapRef.current && !artistSearchWrapRef.current.contains(e.target as Node)) {
        setArtistDropdownOpen(false);
      }
      if (
        catArtistSearchWrapRef.current &&
        !catArtistSearchWrapRef.current.contains(e.target as Node)
      ) {
        setCatArtistDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  // Debounced live artist search in Lobby ("Por artistas")
  useEffect(() => {
    if (session || configuringCategory || customModeTab !== "artists") {
      setArtistResults([]);
      setSearchingArtists(false);
      return;
    }
    const trimmed = artistQuery.trim();
    if (trimmed.length < 2) {
      setArtistResults([]);
      setSearchingArtists(false);
      return;
    }
    const ctrl = new AbortController();
    setSearchingArtists(true);
    const timer = window.setTimeout(() => {
      void searchSongPopArtists(trimmed, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setArtistResults(res.items || []);
          }
        })
        .catch(() => {
          /* ignore abort */
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingArtists(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [artistQuery, customModeTab, session, configuringCategory]);

  // Debounced live artist search inside Category Pre-Game Setup ("Añadir artista")
  useEffect(() => {
    if (!configuringCategory || session) {
      setCatArtistResults([]);
      setSearchingCatArtists(false);
      return;
    }
    const trimmed = catArtistQuery.trim();
    if (trimmed.length < 2) {
      setCatArtistResults([]);
      setSearchingCatArtists(false);
      return;
    }
    const ctrl = new AbortController();
    setSearchingCatArtists(true);
    const timer = window.setTimeout(() => {
      void searchSongPopArtists(trimmed, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setCatArtistResults(res.items || []);
          }
        })
        .catch(() => {
          /* ignore abort */
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingCatArtists(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [catArtistQuery, configuringCategory, session]);

  // Debounced live Deezer search for autocomplete
  useEffect(() => {
    if (!session || roundStatus !== "playing") {
      setRemoteSuggestions([]);
      setSearchingRemote(false);
      return;
    }
    const trimmed = query.trim();
    if (trimmed.length < 2 || selectedSuggestion) {
      setRemoteSuggestions([]);
      setSearchingRemote(false);
      return;
    }

    const ctrl = new AbortController();
    setSearchingRemote(true);
    const timer = window.setTimeout(() => {
      void searchSongPopTracks(trimmed, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setRemoteSuggestions(res.items || []);
          }
        })
        .catch(() => {
          /* ignore abort / transient network */
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingRemote(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, selectedSuggestion, session, roundStatus]);

  const filteredSuggestions = useMemo(() => {
    if (!session || selectedSuggestion) return [];
    return filterSuggestions(query, session.suggestions, remoteSuggestions);
  }, [query, session, remoteSuggestions, selectedSuggestion]);

  // Cargar créditos de productores en segundo plano al revelarse la canción
  useEffect(() => {
    if (roundStatus === "playing" || !currentTrack) {
      setTrackProducers(null);
      setLoadingProducers(false);
      return;
    }
    const ctrl = new AbortController();
    setTrackProducers(null);
    setLoadingProducers(true);
    void fetchSongPopCredits(currentTrack.artist, currentTrack.title, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setTrackProducers(res.producers || []);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTrackProducers([]);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingProducers(false);
      });
    return () => ctrl.abort();
  }, [roundStatus, currentTrack?.id, currentTrack?.artist, currentTrack?.title]);

  // --- Start sessions ---
  const resetRoundState = useCallback(() => {
    setGuesses([]);
    roundStatusRef.current = "playing";
    setRoundStatus("playing");
    setLastAwardedScore(0);
    setQuery("");
    setSelectedSuggestion(null);
    setRemoteSuggestions([]);
    setDropdownOpen(false);
    setHighlightedIdx(-1);
    setCopiedShare(false);
    setRoundBanner(null);
    setTrackProducers(null);
    setLoadingProducers(false);
    lastPositionRef.current = 0;
    setElapsedSec(0);
  }, []);

  const openCategorySetup = (cat: SongPopCategory) => {
    setLobbyError(null);
    setConfiguringCategory(cat);
    setRemovedCategoryKeys(new Set());
    setAddedCategoryArtists([]);
    setCatArtistQuery("");
    setCatArtistResults([]);
    setCatArtistDropdownOpen(false);

    const cached = categoryArtistsCacheRef.current[cat.id];
    if (cached && cached.length > 0) {
      setCategoryBaseArtists(cached);
      return;
    }

    if (cat.id === "mix-all") {
      const seen = new Set<string>();
      const all: CustomArtistSelection[] = [];
      for (const c of categories) {
        for (const name of c.artists || []) {
          const k = normalizeArtistKey(name);
          if (!seen.has(k)) {
            seen.add(k);
            all.push({ name });
          }
        }
      }
      setCategoryBaseArtists(all);
    } else if (cat.artists && cat.artists.length > 0) {
      setCategoryBaseArtists(cat.artists.map((name) => ({ name })));
    } else {
      setCategoryBaseArtists([]);
    }
  };

  const handleRemoveCategoryBaseArtist = (artist: CustomArtistSelection) => {
    const k = normalizeArtistKey(artist.name);
    setRemovedCategoryKeys((prev) => {
      const next = new Set(prev);
      next.add(k);
      return next;
    });
    if (lobbyError) setLobbyError(null);
  };

  const handleRestoreCategoryBaseArtist = (artist: CustomArtistSelection) => {
    const k = normalizeArtistKey(artist.name);
    setRemovedCategoryKeys((prev) => {
      const next = new Set(prev);
      next.delete(k);
      return next;
    });
    if (lobbyError) setLobbyError(null);
  };

  const handleAddExtraCategoryArtist = (artist: CustomArtistSelection) => {
    setLobbyError(null);
    const k = normalizeArtistKey(artist.name);
    const isBase = categoryBaseArtists.some((b) => normalizeArtistKey(b.name) === k);
    if (isBase) {
      // Si ya pertenece a la categoría pero estaba quitado, restaurarlo directamente
      setRemovedCategoryKeys((prev) => {
        if (!prev.has(k)) return prev;
        const next = new Set(prev);
        next.delete(k);
        return next;
      });
    } else {
      setAddedCategoryArtists((prev) => {
        const exists = prev.some((p) =>
          artist.deezer_id && p.deezer_id
            ? p.deezer_id === artist.deezer_id
            : normalizeArtistKey(p.name) === k
        );
        if (exists) return prev;
        return [...prev, artist];
      });
    }
    setCatArtistQuery("");
    setCatArtistResults([]);
    setCatArtistDropdownOpen(false);
  };

  const handleRemoveExtraCategoryArtist = (artist: CustomArtistSelection) => {
    const k = normalizeArtistKey(artist.name);
    setAddedCategoryArtists((prev) =>
      prev.filter((p) =>
        artist.deezer_id && p.deezer_id
          ? p.deezer_id !== artist.deezer_id
          : normalizeArtistKey(p.name) !== k
      )
    );
  };

  const handleStartCategory = async (
    cat: Pick<SongPopCategory, "id" | "name">,
    customArtistsOverride?: CustomArtistSelection[] | null
  ) => {
    const prefs = getScopePrefs(cat.id);
    setLobbyError(null);
    if (customArtistsOverride && customArtistsOverride.length === 0) {
      setLobbyError("Deja o añade al menos 1 artista para empezar la partida.");
      return;
    }
    setLaunchingId(`cat:${cat.id}`);
    try {
      const res = await startCategorySession(
        cat.id,
        [],
        12,
        prefs.minYear,
        prefs.difficulty,
        customArtistsOverride ?? null
      );
      playedIdsRef.current = new Set([res.tracks[0]?.id].filter(Boolean));
      resetRoundState();
      setConfiguringCategory(null);
      setSession({
        mode: "category",
        label: res.label || cat.name,
        categoryId: cat.id,
        selectedArtists: customArtistsOverride && customArtistsOverride.length > 0 ? customArtistsOverride : undefined,
        minYear: prefs.minYear,
        difficulty: prefs.difficulty,
        tracks: res.tracks,
        suggestions: res.suggestions,
        trackIndex: 0,
        sessionScore: 0,
        sessionWins: 0,
        sessionRounds: 0,
      });
    } catch (err) {
      setLobbyError(
        err instanceof Error ? err.message : "No se pudo cargar esa categoría ahora mismo."
      );
    } finally {
      setLaunchingId(null);
    }
  };

  const handleStartSpotify = async (
    urlOverride?: string,
    modeOverride?: "artists" | "playlist"
  ) => {
    const targetUrl = (urlOverride ?? spotifyUrl).trim();
    const targetMode = modeOverride ?? spotifySourceMode;
    const prefs = getScopePrefs("spotify");
    setLobbyError(null);

    if (!targetUrl) {
      setLobbyError("Pega un enlace de una playlist, álbum o artista público de Spotify.");
      return;
    }
    if (!isLikelySpotifyUrl(targetUrl)) {
      setLobbyError(
        "Ese enlace no parece de Spotify. Copia el enlace de compartir (open.spotify.com/playlist/...)."
      );
      return;
    }

    setLaunchingId("spotify");
    try {
      const res = await startSpotifySession(
        targetUrl,
        targetMode,
        [],
        12,
        prefs.minYear,
        prefs.difficulty
      );
      playedIdsRef.current = new Set([res.tracks[0]?.id].filter(Boolean));
      if (res.playlist) {
        const updated = saveRecentPlaylist({
          url: targetUrl,
          name: res.playlist.name,
          owner: res.playlist.owner,
          cover_url: res.playlist.cover_url,
          artist_count: res.playlist.artist_count,
          source_mode: targetMode,
        });
        setRecentPlaylists(updated);
      }
      resetRoundState();
      setSession({
        mode: "spotify",
        label: res.playlist?.name || res.label || "Playlist de Spotify",
        spotifyUrl: targetUrl,
        sourceMode: targetMode,
        minYear: prefs.minYear,
        difficulty: prefs.difficulty,
        playlist: res.playlist,
        tracks: res.tracks,
        suggestions: res.suggestions,
        trackIndex: 0,
        sessionScore: 0,
        sessionWins: 0,
        sessionRounds: 0,
      });
    } catch (err) {
      setLobbyError(
        err instanceof Error
          ? err.message
          : "No pudimos leer esa playlist de Spotify. Comprueba que sea pública."
      );
    } finally {
      setLaunchingId(null);
    }
  };

  const handleStartDaily = async () => {
    setLobbyError(null);
    setLaunchingId("daily");
    try {
      const res: SongPopDailyResponse = await fetchDailyChallenge();
      const existingResult = res.my_result ?? loadLocalDailyResult(res.day_key);
      resetRoundState();
      setSession({
        mode: "daily",
        label: `Reto Diario · ${formatDayLabel(res.day_key)}`,
        dayKey: res.day_key,
        tracks: [res.track],
        suggestions: res.suggestions,
        trackIndex: 0,
        sessionScore: existingResult?.score ?? 0,
        sessionWins: existingResult?.won ? 1 : 0,
        sessionRounds: existingResult ? 1 : 0,
      });

      if (existingResult) {
        const reconstructed: GuessEntry[] = (existingResult.guesses || []).map((g, i, arr) => {
          const isLastWin = existingResult.won && i === arr.length - 1;
          if (g === "SKIP") return { outcome: "skipped", label: "Saltado" };
          return {
            outcome: isLastWin ? "correct" : "wrong",
            label: g,
          };
        });
        setGuesses(reconstructed);
        roundStatusRef.current = existingResult.won ? "won" : "lost";
        setRoundStatus(existingResult.won ? "won" : "lost");
        setLastAwardedScore(existingResult.score);
        setDailyCompleted(true);
      }
    } catch (err) {
      setLobbyError(
        err instanceof Error ? err.message : "No se pudo cargar el Reto Diario ahora mismo."
      );
    } finally {
      setLaunchingId(null);
    }
  };

  // --- Finish round & record score ---
  const finalizeRound = useCallback(
    (won: boolean, finalGuesses: GuessEntry[]) => {
      if (!session) return;
      const attemptsUsed = finalGuesses.length;
      const score = won ? scoreForAttempt(attemptsUsed - 1, myStats.current_streak) : 0;

      // Actualizar ref síncronamente antes del siguiente frame para que el audio no se corte al límite
      roundStatusRef.current = won ? "won" : "lost";
      setRoundStatus(won ? "won" : "lost");
      setLastAwardedScore(score);

      // Reproducir automáticamente el tema revelado continuando por donde estaba
      void resumePlaybackOnReveal();

      setSession((prev) =>
        prev
          ? {
              ...prev,
              sessionScore: prev.sessionScore + score,
              sessionWins: prev.sessionWins + (won ? 1 : 0),
              sessionRounds: prev.sessionRounds + 1,
            }
          : null
      );

      // Actualización optimista local (también respalda modo Demo)
      const optimisticStats = updateLocalStats(won, score);
      setMyStats(optimisticStats);

      const guessLabels = finalGuesses.map((g) =>
        g.outcome === "skipped" ? "SKIP" : g.label
      );

      if (session.mode === "daily" && session.dayKey) {
        setDailyCompleted(true);
        saveLocalDailyResult(session.dayKey, {
          won,
          attempts: attemptsUsed,
          score,
          guesses: guessLabels,
        });
      }

      if (getToken()) {
        void submitSongPopResult({
          mode: session.mode,
          category_id: session.categoryId ?? null,
          won,
          attempts: attemptsUsed,
          score,
          guesses: guessLabels,
          day_key: session.dayKey,
        })
          .then((res) => {
            if (res.stats) setMyStats(res.stats);
            if (session.mode === "daily") {
              void fetchSongPopLeaderboard()
                .then((lb) => setLeaderboard(lb))
                .catch(() => undefined);
            }
          })
          .catch(() => {
            /* En modo offline ya tenemos los stats locales */
          });
      }
    },
    [session, myStats.current_streak, resumePlaybackOnReveal]
  );

  const handleAddCustomArtist = (artist: CustomArtistSelection) => {
    setLobbyError(null);
    setSelectedCustomArtists((prev) => {
      const exists = prev.some((p) =>
        artist.deezer_id && p.deezer_id
          ? p.deezer_id === artist.deezer_id
          : p.name.toLowerCase().trim() === artist.name.toLowerCase().trim()
      );
      if (exists || prev.length >= 15) return prev;
      return [...prev, artist];
    });
    setArtistQuery("");
    setArtistResults([]);
    setArtistDropdownOpen(false);
  };

  const handleRemoveCustomArtist = (artist: CustomArtistSelection) => {
    setSelectedCustomArtists((prev) =>
      prev.filter((p) =>
        artist.deezer_id && p.deezer_id
          ? p.deezer_id !== artist.deezer_id
          : p.name.toLowerCase().trim() !== artist.name.toLowerCase().trim()
      )
    );
  };

  const handleStartArtists = async (artistsOverride?: CustomArtistSelection[]) => {
    const list = artistsOverride ?? selectedCustomArtists;
    const prefs = getScopePrefs("artists");
    setLobbyError(null);
    if (!list.length) {
      setLobbyError("Busca y añade al menos 1 artista para crear tu lista.");
      return;
    }
    setLaunchingId("artists");
    try {
      const res = await startArtistsSession(list, [], 12, prefs.minYear, prefs.difficulty);
      playedIdsRef.current = new Set([res.tracks[0]?.id].filter(Boolean));
      const updatedMixes = saveRecentArtistMix(list, res.label);
      setRecentArtistMixes(updatedMixes);
      resetRoundState();
      setSession({
        mode: "artists",
        label: res.label,
        selectedArtists: list,
        minYear: prefs.minYear,
        difficulty: prefs.difficulty,
        tracks: res.tracks,
        suggestions: res.suggestions,
        trackIndex: 0,
        sessionScore: 0,
        sessionWins: 0,
        sessionRounds: 0,
      });
    } catch (err) {
      setLobbyError(
        err instanceof Error
          ? err.message
          : "No se pudieron cargar temas para los artistas seleccionados."
      );
    } finally {
      setLaunchingId(null);
    }
  };

  // --- Gameplay actions ---
  const handleSubmitGuess = (overrideSuggestion?: SongPopSuggestion) => {
    if (!currentTrack || roundStatus !== "playing") return;

    const chosen = overrideSuggestion ?? selectedSuggestion;
    const trimmed = query.trim();
    if (!chosen && !trimmed) return;

    const outcome = chosen
      ? evaluateGuess(
          { title: chosen.title, artist: chosen.artist, artists: chosen.artists },
          currentTrack
        )
      : evaluateGuess(trimmed, currentTrack);

    const artistLabel =
      chosen?.artists && chosen.artists.length > 1
        ? chosen.artists.join(", ")
        : chosen?.artist;
    const label = chosen ? `${artistLabel} — ${chosen.title}` : trimmed;
    const nextEntry: GuessEntry = {
      outcome,
      label,
      artist: chosen?.artist,
      title: chosen?.title,
    };

    const nextGuesses = [...guesses, nextEntry];
    setGuesses(nextGuesses);
    setQuery("");
    setSelectedSuggestion(null);
    setRemoteSuggestions([]);
    setDropdownOpen(false);
    setHighlightedIdx(-1);

    if (outcome === "correct") {
      finalizeRound(true, nextGuesses);
      return;
    }

    if (nextGuesses.length >= MAX_ATTEMPTS) {
      finalizeRound(false, nextGuesses);
      return;
    }

    // Desbloquea el siguiente tramo y reproduce automáticamente desde el inicio
    const nextLimit = SNIPPET_STEPS[nextGuesses.length];
    void startPlayback(nextLimit);
  };

  const handleSkipAttempt = () => {
    if (!currentTrack || roundStatus !== "playing") return;
    const nextGuesses: GuessEntry[] = [
      ...guesses,
      { outcome: "skipped", label: "Saltado" },
    ];
    setGuesses(nextGuesses);
    setQuery("");
    setSelectedSuggestion(null);
    setDropdownOpen(false);
    setHighlightedIdx(-1);

    if (nextGuesses.length >= MAX_ATTEMPTS) {
      finalizeRound(false, nextGuesses);
      return;
    }
    const nextLimit = SNIPPET_STEPS[nextGuesses.length];
    void startPlayback(nextLimit);
  };

  const handleGiveUp = () => {
    if (!currentTrack || roundStatus !== "playing") return;
    const nextGuesses: GuessEntry[] = [
      ...guesses,
      { outcome: "gave_up", label: "Ni idea" },
    ];
    setGuesses(nextGuesses);
    setQuery("");
    setSelectedSuggestion(null);
    setRemoteSuggestions([]);
    setDropdownOpen(false);
    setHighlightedIdx(-1);
    finalizeRound(false, nextGuesses);
  };

  const handleNextTrack = async () => {
    if (!session) return;
    stopAudio(true);
    setRoundBanner(null);

    // Desde el Reto Diario, "Seguir jugando (Infinito)" arranca Mix Infinito con las preferencias de mix-all
    if (session.mode === "daily") {
      const mixPrefs = getScopePrefs("mix-all");
      setLoadingNextBatch(true);
      try {
        const exclude = [currentTrack?.id].filter(Boolean) as string[];
        const res = await startCategorySession(
          "mix-all",
          exclude,
          12,
          mixPrefs.minYear,
          mixPrefs.difficulty
        );
        playedIdsRef.current = new Set([res.tracks[0]?.id].filter(Boolean));
        resetRoundState();
        setSession({
          mode: "category",
          label: res.label || "Mix Infinito (Todo)",
          categoryId: "mix-all",
          minYear: mixPrefs.minYear,
          difficulty: mixPrefs.difficulty,
          tracks: res.tracks,
          suggestions: res.suggestions,
          trackIndex: 0,
          sessionScore: session.sessionScore,
          sessionWins: session.sessionWins,
          sessionRounds: session.sessionRounds,
        });
      } catch (err) {
        setRoundBanner(
          err instanceof Error ? err.message : "No se pudieron cargar más canciones ahora mismo."
        );
      } finally {
        setLoadingNextBatch(false);
      }
      return;
    }

    const nextIdx = session.trackIndex + 1;
    if (nextIdx < session.tracks.length) {
      const nextTrack = session.tracks[nextIdx];
      if (nextTrack) playedIdsRef.current.add(nextTrack.id);
      resetRoundState();
      setSession((prev) => (prev ? { ...prev, trackIndex: nextIdx } : null));
      return;
    }

    // Pedir nueva tanda sin fin (con rotación automática si ya se escuchó todo el catálogo)
    setLoadingNextBatch(true);
    try {
      const exclude = [...playedIdsRef.current].slice(-180);
      const diff = session.difficulty ?? "normal";
      const res =
        session.mode === "category" && session.categoryId
          ? await startCategorySession(
              session.categoryId,
              exclude,
              12,
              session.minYear ?? null,
              diff,
              session.selectedArtists ?? null
            )
          : session.mode === "artists" && session.selectedArtists?.length
            ? await startArtistsSession(session.selectedArtists, exclude, 12, session.minYear ?? null, diff)
            : await startSpotifySession(
                session.spotifyUrl || "",
                session.sourceMode || "artists",
                exclude,
                12,
                session.minYear ?? null,
                diff
              );

      if (res.tracks.length === 0) {
        setRoundBanner("No se pudieron cargar más canciones ahora mismo. Pulsa de nuevo para reintentar.");
        return;
      }
      // Si el backend dio la vuelta a la rotación, limpiar el histórico conservando la canción entrante
      if (playedIdsRef.current.has(res.tracks[0].id)) {
        playedIdsRef.current = new Set([res.tracks[0].id]);
      } else {
        playedIdsRef.current.add(res.tracks[0].id);
      }
      resetRoundState();
      setSession((prev) =>
        prev
          ? {
              ...prev,
              tracks: res.tracks,
              suggestions: res.suggestions.length > 0 ? res.suggestions : prev.suggestions,
              trackIndex: 0,
            }
          : null
      );
    } catch (err) {
      setRoundBanner(
        err instanceof Error ? err.message : "No se pudieron cargar más canciones ahora mismo."
      );
    } finally {
      setLoadingNextBatch(false);
    }
  };

  const handleBackToLobby = () => {
    stopAudio(true);
    setSession(null);
    setConfiguringCategory(null);
    resetRoundState();
    void refreshLobbyData();
  };

  const handleCopyShare = async () => {
    if (!session) return;
    const text = buildShareText(
      session.label,
      guesses,
      roundStatus === "won",
      session.mode === "daily" ? session.dayKey : undefined
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const handlePickSuggestion = (item: SongPopSuggestion) => {
    setSelectedSuggestion(item);
    setQuery(`${item.artist} — ${item.title}`);
    setDropdownOpen(false);
    setHighlightedIdx(-1);
    searchInputRef.current?.focus();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && dropdownOpen && filteredSuggestions.length > 0) {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % filteredSuggestions.length);
    } else if (e.key === "ArrowUp" && dropdownOpen && filteredSuggestions.length > 0) {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        prev <= 0 ? filteredSuggestions.length - 1 : prev - 1
      );
    } else if (e.key === "Escape") {
      setDropdownOpen(false);
      setHighlightedIdx(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (dropdownOpen && highlightedIdx >= 0 && filteredSuggestions[highlightedIdx]) {
        handlePickSuggestion(filteredSuggestions[highlightedIdx]);
      } else if (selectedSuggestion || query.trim()) {
        handleSubmitGuess();
      }
    }
  };

  const nextExtraSec =
    guesses.length < MAX_ATTEMPTS - 1
      ? SNIPPET_STEPS[guesses.length + 1] - SNIPPET_STEPS[guesses.length]
      : 0;

  // --- Shared hidden audio element ---
  const audioElement = (
    <audio
      ref={audioRef}
      preload="auto"
      onLoadedMetadata={(e) => {
        const dur = e.currentTarget.duration;
        if (Number.isFinite(dur) && dur > 0) setPreviewDuration(dur);
      }}
      onEnded={() => {
        setIsPlaying(false);
        setElapsedSec(0);
      }}
      onError={() => {
        if (!currentTrack?.preview_url) return;
        setIsPlaying(false);
        setAudioLoading(false);
        setAudioError("El audio de esta canción no respondió. Puedes reintentar o pasar a la siguiente.");
      }}
    />
  );

  // ============================================================================
  // VISTA DE PARTIDA (GAMEPLAY ARENA)
  // ============================================================================
  if (session && currentTrack) {
    const progressRatio =
      roundStatus === "playing"
        ? Math.min(1, elapsedSec / MAX_SNIPPET_SEC)
        : Math.min(1, elapsedSec / Math.max(previewDuration, 1));
    const unlockedRatio =
      roundStatus === "playing" ? Math.min(1, unlockedLimitSec / MAX_SNIPPET_SEC) : 1;

    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[760px] space-y-4 px-4 pt-3 pb-10 sm:px-6">
        {audioElement}

        {/* Barra superior de partida */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleBackToLobby}
              leftIcon={<ArrowLeft className="h-4 w-4" />}
            >
              Lobby
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[14px] font-[680] tracking-[-0.01em] text-[var(--text)]">
                  {session.label}
                </span>
                {session.mode === "spotify" && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#1db954]/15 px-2 py-0.5 text-[11px] font-semibold text-[#1ed760]">
                    <SpotifyMark className="h-3 w-3" />
                    {session.sourceMode === "playlist" ? "Playlist" : "Sus artistas"}
                  </span>
                )}
                {session.mode === "daily" ? (
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text)]">
                    Diario
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--label-2)]">
                    <InfinityIcon className="h-3 w-3" />
                    Ilimitado
                  </span>
                )}
                {session.difficulty && session.difficulty !== "normal" && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold ${
                      session.difficulty === "ball_knowledge"
                        ? "border border-[#a855f7]/45 bg-[#a855f7]/15 text-[#d8b4fe]"
                        : "border border-[#f59e0b]/45 bg-[#f59e0b]/15 text-[#fcd34d]"
                    }`}
                  >
                    {DIFFICULTY_LABEL[session.difficulty]}
                  </span>
                )}
                {session.minYear && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/[0.08] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--text)] tabular-nums">
                    <Calendar className="h-3 w-3" />
                    {session.minYear}+
                  </span>
                )}
              </div>
              {session.playlist?.sample_artists && session.playlist.sample_artists.length > 0 && (
                <p className="truncate text-[11.5px] text-[var(--label-3)]">
                  {session.playlist.artist_count} artistas · {session.playlist.sample_artists.slice(0, 4).join(", ")}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums">
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--group)] px-2.5 py-1 text-[var(--text)]">
              <Flame className="h-3.5 w-3.5 text-[#f59e0b]" />
              {myStats.current_streak}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--group)] px-2.5 py-1 text-[var(--label-2)]">
              <Trophy className="h-3.5 w-3.5 text-[var(--text)]" />
              {session.sessionScore} pts
            </span>
          </div>
        </header>

        {roundBanner && <AlertBanner tone="warning">{roundBanner}</AlertBanner>}

        {/* Consola de audio OLED */}
        <SurfaceCard padding="md" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-2 w-2 rounded-full bg-[var(--ok)]" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--label-2)]">
                {roundStatus === "playing"
                  ? `Intento ${guesses.length + 1} de ${MAX_ATTEMPTS} · ${unlockedLimitSec}s desbloqueados`
                  : "Fragmento completo (30s)"}
              </span>
            </div>
            <span className="font-mono text-[12px] text-[var(--label-2)] tabular-nums">
              {formatSeconds(elapsedSec)} / {formatSeconds(unlockedLimitSec)}
            </span>
          </div>

          <OledDisplay className="p-4">
            {/* Barra segmentada 1s · 2s · 4s · 7s · 11s · 16s */}
            {roundStatus === "playing" ? (
              <div className="space-y-2">
                <div className="relative h-7 w-full overflow-hidden rounded-[9px] border border-white/[0.08] bg-[#18181b]">
                  {/* Zona desbloqueada */}
                  <div
                    className="absolute inset-y-0 left-0 bg-white/[0.11] transition-[width] duration-300 ease-out"
                    style={{ width: `${unlockedRatio * 100}%` }}
                  />
                  {/* Progreso de reproducción actual */}
                  <div
                    className="absolute inset-y-0 left-0 bg-white transition-[width] duration-75 ease-linear"
                    style={{ width: `${progressRatio * 100}%` }}
                  />
                  {/* Marcas de los 6 segmentos */}
                  {SNIPPET_STEPS.slice(0, -1).map((step) => (
                    <span
                      key={step}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 w-px bg-black/70"
                      style={{ left: `${(step / MAX_SNIPPET_SEC) * 100}%` }}
                    />
                  ))}
                </div>
                <div className="relative h-4 font-mono text-[10px] text-[var(--label-3)] tabular-nums">
                  {SNIPPET_STEPS.map((step, idx) => {
                    const isUnlocked = idx <= attemptIndex;
                    const leftPct = Math.max(4, Math.min(96, (step / MAX_SNIPPET_SEC) * 100));
                    return (
                      <span
                        key={step}
                        className={`absolute -translate-x-1/2 transition-colors ${
                          isUnlocked ? "font-semibold text-[var(--text)]" : "text-[var(--label-3)]"
                        }`}
                        style={{
                          left: `${leftPct}%`,
                        }}
                      >
                        {step}s
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Barra completa de 30s al revelar (clickable para saltar) */
              <div className="space-y-2">
                <div
                  role="progressbar"
                  aria-valuenow={Math.round(elapsedSec)}
                  aria-valuemax={Math.round(previewDuration)}
                  onClick={handleSeekRevealedAudio}
                  title="Toca para mover el punto de reproducción"
                  className="relative h-3 w-full cursor-pointer overflow-hidden rounded-full bg-white/[0.10]"
                >
                  <div
                    className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-75 ${
                      roundStatus === "won" ? "bg-[var(--ok)]" : "bg-white"
                    }`}
                    style={{ width: `${progressRatio * 100}%` }}
                  />
                </div>
                <div className="flex justify-between font-mono text-[10px] text-[var(--label-3)] tabular-nums">
                  <span>0:00</span>
                  <span>{formatSeconds(previewDuration)}</span>
                </div>
              </div>
            )}

            {/* Botón central de Play / Pause */}
            <div className="mt-4 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={togglePlayback}
                disabled={audioLoading}
                aria-label={isPlaying ? "Pausar fragmento" : "Reproducir fragmento"}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#ffffff] text-[#000000] transition-transform duration-150 hover:scale-[1.03] hover:bg-[#e5e5ea] active:scale-[0.96] disabled:opacity-50"
              >
                {audioLoading ? (
                  <Loader2 className="h-7 w-7 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-7 w-7 fill-current" />
                )}
              </button>
              <span className="flex items-center gap-1.5 text-[12px] text-[var(--label-2)]">
                <Volume2 className="h-3.5 w-3.5" />
                {isPlaying
                  ? "Escuchando..."
                  : roundStatus === "playing"
                    ? `Pulsa Play para oír ${unlockedLimitSec}s · Espacio`
                    : "Escucha el fragmento completo"}
              </span>
            </div>
          </OledDisplay>

          {audioError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[rgba(255,138,128,0.28)] bg-[rgba(255,138,128,0.10)] px-3.5 py-2.5 text-[12.5px] text-[var(--err)]">
              <span>{audioError}</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => void startPlayback()}>
                  Reintentar
                </Button>
                {session.mode !== "daily" && (
                  <Button size="sm" variant="ghost" onClick={() => void handleNextTrack()}>
                    Otra canción
                  </Button>
                )}
              </div>
            </div>
          )}
        </SurfaceCard>

        {/* Pistas progresivas desbloqueadas por cada skip */}
        {roundStatus === "playing" && progressiveHints.length > 0 && (
          <SurfaceCard
            padding="sm"
            className="yt-enter space-y-2 border-[rgba(212,184,138,0.3)] bg-[#191816]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--warn)]">
                <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                <span>Pistas desbloqueadas ({progressiveHints.length}/5)</span>
              </div>
              <span className="font-mono text-[10.5px] text-[var(--label-3)]">
                +1 pista en cada salto
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {progressiveHints.map((hint) => (
                <div
                  key={hint.level}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-[10px] border border-[rgba(212,184,138,0.22)] bg-black/35 px-2.5 py-1.5 text-[12px]"
                >
                  <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--warn)]">
                    {hint.label}
                  </span>
                  <span className="truncate font-medium text-[var(--text)]">{hint.value}</span>
                </div>
              ))}
            </div>
          </SurfaceCard>
        )}

        {/* Tarjeta de revelación (cuando acaba la ronda) */}
        {roundStatus !== "playing" && (
          <SurfaceCard
            padding="md"
            className={`yt-enter space-y-4 ${
              roundStatus === "won"
                ? "border-[rgba(143,214,164,0.35)]"
                : "border-[rgba(255,138,128,0.28)]"
            }`}
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              {currentTrack.cover_url ? (
                <img
                  src={currentTrack.cover_url}
                  alt={`Portada de ${currentTrack.title}`}
                  className="h-24 w-24 shrink-0 rounded-[14px] border border-[var(--border)] object-cover"
                />
              ) : (
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-[14px] border border-[var(--border)] bg-[var(--fill)]">
                  <Disc3 className="h-9 w-9 text-[var(--label-2)]" />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold ${
                      roundStatus === "won"
                        ? "bg-[rgba(143,214,164,0.16)] text-[var(--ok)]"
                        : "bg-[rgba(255,138,128,0.16)] text-[var(--err)]"
                    }`}
                  >
                    {roundStatus === "won"
                      ? `¡Acertada en ${guesses.length}/${MAX_ATTEMPTS}!`
                      : guesses[guesses.length - 1]?.outcome === "gave_up"
                        ? "Te rendiste · Ni idea"
                        : "Se acabaron los intentos"}
                  </span>
                  {roundStatus === "won" && lastAwardedScore > 0 && (
                    <span className="font-mono text-[12px] font-semibold text-[var(--ok)] tabular-nums">
                      +{lastAwardedScore} pts
                    </span>
                  )}
                </div>

                <h2 className="truncate text-[20px] font-[740] tracking-[-0.02em] text-[var(--text)]">
                  {currentTrack.title}
                </h2>
                <p className="line-clamp-2 text-[14px] font-medium text-[var(--label-2)]">
                  {currentTrack.artists && currentTrack.artists.length > 1
                    ? currentTrack.artists.join(", ")
                    : currentTrack.artist}
                  {currentTrack.album ? ` · ${currentTrack.album}` : ""}
                  {currentTrack.release_year ? ` · ${currentTrack.release_year}` : ""}
                </p>
                {loadingProducers ? (
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-[var(--label-3)]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Buscando productores...
                  </p>
                ) : trackProducers && trackProducers.length > 0 ? (
                  <p className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--separator)] bg-[#141416] px-2.5 py-1 text-[12px] text-[var(--label-2)]">
                    <SlidersHorizontal className="h-3 w-3 shrink-0 text-[var(--label-3)]" />
                    <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.04em] text-[var(--label-3)]">
                      Prod.
                    </span>
                    <span className="truncate font-semibold text-[var(--text)]">
                      {trackProducers.join(", ")}
                    </span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {session.mode !== "daily" ? (
                <Button
                  variant="primary"
                  size="md"
                  loading={loadingNextBatch}
                  onClick={() => void handleNextTrack()}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                  className="flex-1 sm:flex-none"
                >
                  Siguiente canción
                </Button>
              ) : (
                <>
                  <Button
                    variant="primary"
                    size="md"
                    loading={loadingNextBatch}
                    onClick={() => void handleNextTrack()}
                    leftIcon={<InfinityIcon className="h-4 w-4" />}
                    rightIcon={<ArrowRight className="h-4 w-4" />}
                    className="flex-1 sm:flex-none"
                  >
                    Seguir jugando (Infinito)
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={handleBackToLobby}
                    leftIcon={<Trophy className="h-4 w-4" />}
                  >
                    Ranking Diario
                  </Button>
                </>
              )}

              <Button
                variant="secondary"
                size="md"
                onClick={() => void handleCopyShare()}
                leftIcon={copiedShare ? <Check className="h-4 w-4 text-[var(--ok)]" /> : <Copy className="h-4 w-4" />}
              >
                {copiedShare ? "Copiado" : "Compartir"}
              </Button>

              {currentTrack.external_url && (
                <a
                  href={currentTrack.external_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--fill)] px-3.5 text-[13px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)] md:min-h-[38px]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {currentTrack.source === "spotify" ? "Spotify" : "Deezer"}
                </a>
              )}
            </div>
          </SurfaceCard>
        )}

        {/* Buscador con autocompletado (solo mientras la ronda está activa) */}
        {roundStatus === "playing" && (
          <SurfaceCard padding="md" className="space-y-3">
            <div ref={searchWrapRef} className="relative">
              <label htmlFor="songpop-guess-input" className="sr-only">
                Escribe el título, artista o colaboración de la canción
              </label>
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--label-3)]" />
                <input
                  id="songpop-guess-input"
                  ref={searchInputRef}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  role="combobox"
                  aria-expanded={dropdownOpen && filteredSuggestions.length > 0}
                  aria-autocomplete="list"
                  aria-controls="songpop-suggestions-list"
                  placeholder="Busca por canción, artista o colaboración..."
                  value={query}
                  onFocus={() => {
                    if (query.trim().length > 0 && !selectedSuggestion) setDropdownOpen(true);
                  }}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSelectedSuggestion(null);
                    setDropdownOpen(true);
                    setHighlightedIdx(-1);
                  }}
                  onKeyDown={handleInputKeyDown}
                  className="min-h-[46px] w-full rounded-[14px] border border-[var(--border)] bg-[#101012] py-2.5 pr-10 pl-10 text-[14.5px] text-[var(--text)] placeholder:text-[var(--label-3)] transition-colors focus:border-[var(--border-hi)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => {
                      setQuery("");
                      setSelectedSuggestion(null);
                      setDropdownOpen(false);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-2.5 flex h-8 w-8 items-center justify-center rounded-full text-[var(--label-3)] hover:bg-[var(--fill)] hover:text-[var(--text)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Lista de autocompletado */}
              {dropdownOpen && !selectedSuggestion && query.trim().length > 0 && (
                <div
                  id="songpop-suggestions-list"
                  role="listbox"
                  className="absolute right-0 left-0 z-30 mt-1.5 max-h-[300px] overflow-y-auto rounded-[16px] border border-[var(--border-hi)] bg-[#141416] p-1.5 shadow-2xl"
                >
                  {filteredSuggestions.length > 0 ? (
                    filteredSuggestions.map((item, idx) => {
                      const isHi = idx === highlightedIdx;
                      const artistsDisplay =
                        item.artists && item.artists.length > 1
                          ? item.artists.join(", ")
                          : item.artist;
                      return (
                        <button
                          key={`${item.id}-${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isHi}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onClick={() => handlePickSuggestion(item)}
                          className={`flex min-h-[48px] w-full items-center gap-3 rounded-[11px] px-2.5 py-2 text-left transition-colors ${
                            isHi ? "bg-white/[0.12] text-[var(--text)]" : "hover:bg-white/[0.06]"
                          }`}
                        >
                          {item.cover_url ? (
                            <img
                              src={item.cover_url}
                              alt=""
                              loading="lazy"
                              className="h-9 w-9 shrink-0 rounded-[8px] object-cover"
                            />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--fill)] text-[var(--label-3)]">
                              <Music2 className="h-4 w-4" />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px] font-semibold text-[var(--text)]">
                              {item.title}
                            </span>
                            <span className="block truncate text-[12px] text-[var(--label-2)]">
                              {artistsDisplay}
                            </span>
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="flex items-center justify-between px-3 py-3 text-[12.5px] text-[var(--label-2)]">
                      <span>
                        {searchingRemote
                          ? "Buscando canciones..."
                          : "Sin coincidencias exactas — puedes enviar tu texto igualmente"}
                      </span>
                      {searchingRemote && <Loader2 className="h-4 w-4 animate-spin" />}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Acciones: Adivinar / Saltar (+pista) / Ni idea */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="primary"
                size="md"
                disabled={!selectedSuggestion && !query.trim()}
                onClick={() => handleSubmitGuess()}
                className="flex-1"
              >
                Adivinar
              </Button>
              <div className="flex gap-2">
                {guesses.length < MAX_ATTEMPTS - 1 && (
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={handleSkipAttempt}
                    leftIcon={<SkipForward className="h-4 w-4" />}
                    className="flex-1 sm:flex-none"
                  >
                    Saltar (+{nextExtraSec}s · pista)
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="md"
                  onClick={handleGiveUp}
                  leftIcon={<Flag className="h-4 w-4" />}
                  className={guesses.length < MAX_ATTEMPTS - 1 ? "shrink-0" : "flex-1 sm:flex-none"}
                >
                  Ni idea
                </Button>
              </div>
            </div>
          </SurfaceCard>
        )}

        {/* 6 Ranuras de intentos */}
        <SurfaceCard padding="sm" className="space-y-1.5">
          {Array.from({ length: MAX_ATTEMPTS }, (_, idx) => {
            const entry = guesses[idx];
            const isActive = roundStatus === "playing" && idx === guesses.length;
            const stepSec = SNIPPET_STEPS[idx];

            let rowStyle =
              "border-[var(--separator)] bg-[#141416] text-[var(--label-3)]";
            let badgeText = `${stepSec}s`;
            let badgeStyle = "bg-[var(--fill)] text-[var(--label-3)]";

            if (isActive) {
              rowStyle = "border-white/30 bg-[#1f1f22] text-[var(--text)]";
              badgeStyle = "bg-white text-black";
            } else if (entry?.outcome === "correct") {
              rowStyle =
                "border-[rgba(143,214,164,0.4)] bg-[rgba(143,214,164,0.12)] text-[var(--ok)]";
              badgeText = "Correcto";
              badgeStyle = "bg-[rgba(143,214,164,0.22)] text-[var(--ok)]";
            } else if (entry?.outcome === "artist_match") {
              rowStyle =
                "border-[rgba(212,184,138,0.4)] bg-[rgba(212,184,138,0.12)] text-[var(--warn)]";
              badgeText = "Artista correcto";
              badgeStyle = "bg-[rgba(212,184,138,0.22)] text-[var(--warn)]";
            } else if (entry?.outcome === "wrong") {
              rowStyle =
                "border-[rgba(255,138,128,0.3)] bg-[rgba(255,138,128,0.09)] text-[var(--err)]";
              badgeText = "Fallado";
              badgeStyle = "bg-[rgba(255,138,128,0.18)] text-[var(--err)]";
            } else if (entry?.outcome === "gave_up") {
              rowStyle =
                "border-[rgba(255,138,128,0.25)] bg-[rgba(255,138,128,0.07)] text-[var(--err)]";
              badgeText = "Ni idea";
              badgeStyle = "bg-[rgba(255,138,128,0.16)] text-[var(--err)]";
            } else if (entry?.outcome === "skipped") {
              rowStyle =
                "border-[var(--separator)] bg-[#161618] text-[var(--label-2)]";
              badgeText = "Saltado";
              badgeStyle = "bg-[var(--fill)] text-[var(--label-2)]";
            }

            return (
              <div
                key={idx}
                className={`flex min-h-[42px] items-center justify-between gap-3 rounded-[12px] border px-3 py-2 text-[13px] transition-colors ${rowStyle}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="font-mono text-[11px] font-semibold opacity-65 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="truncate font-medium">
                    {entry ? entry.label : isActive ? "Tu turno — escucha y escribe" : "—"}
                  </span>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums ${badgeStyle}`}
                >
                  {badgeText}
                </span>
              </div>
            );
          })}
        </SurfaceCard>
      </main>
    );
  }

  // ============================================================================
  // VISTA PREVIA ANTES DE JUGAR UNA CATEGORÍA (AÑOS + NIVEL + ARTISTAS EDITABLES)
  // ============================================================================
  if (configuringCategory) {
    const catPrefs = getScopePrefs(configuringCategory.id);
    const hasCustomRoster = removedCategoryKeys.size > 0 || addedCategoryArtists.length > 0;
    const activeCount = activeCategoryArtists.length;
    const totalBase = categoryBaseArtists.length || configuringCategory.artist_count;
    const isLaunchingCat = launchingId === `cat:${configuringCategory.id}`;

    const activeKeysSet = new Set(activeCategoryArtists.map((a) => normalizeArtistKey(a.name)));

    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[860px] space-y-4 px-4 pt-3 pb-12 sm:px-6">
        {audioElement}

        {/* Barra superior */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setConfiguringCategory(null);
                setLobbyError(null);
              }}
              leftIcon={<ArrowLeft className="h-4 w-4" />}
            >
              Categorías
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: configuringCategory.accent }}
                />
                <h1 className="truncate text-[19px] font-[740] tracking-[-0.02em] text-[var(--text)]">
                  {configuringCategory.name}
                </h1>
                <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--label-2)]">
                  {configuringCategory.badge}
                </span>
              </div>
              <p className="truncate text-[12.5px] text-[var(--label-2)]">
                Configura nivel, fecha límite y artistas antes de empezar
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            loading={isLaunchingCat}
            disabled={activeCount === 0}
            onClick={() =>
              void handleStartCategory(
                configuringCategory,
                hasCustomRoster ? activeCategoryArtists : null
              )
            }
            rightIcon={<Play className="h-3.5 w-3.5 fill-current" />}
            className="hidden sm:inline-flex"
          >
            Empezar partida
          </Button>
        </header>

        {lobbyError && <AlertBanner tone="error">{lobbyError}</AlertBanner>}

        {/* Bloque 1: Nivel (Hits / Normal / Ball Knowledge) + Fecha límite (Año mínimo) */}
        <SurfaceCard padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[var(--text)]" />
              <h2 className="text-[14.5px] font-[700] tracking-[-0.01em] text-[var(--text)]">
                Ajustes de {configuringCategory.name}
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[var(--label-2)] tabular-nums">
              {DIFFICULTY_LABEL[catPrefs.difficulty]} ·{" "}
              {catPrefs.minYear ? `Desde ${catPrefs.minYear}` : "Todos los años"}
            </span>
          </div>

          {/* Nivel de temas */}
          <div className="space-y-2">
            <span className="block font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--label-2)]">
              Nivel de temas
            </span>
            <div
              role="radiogroup"
              aria-label="Nivel de conocimiento de temas"
              className="grid grid-cols-1 gap-2 sm:grid-cols-3"
            >
              {DIFFICULTY_OPTIONS.map((opt) => {
                const active = catPrefs.difficulty === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() =>
                      updateScopePrefs(configuringCategory.id, { difficulty: opt.id })
                    }
                    className={`flex min-h-[52px] flex-col justify-center rounded-[14px] border px-3.5 py-2 text-left transition-colors ${
                      active
                        ? opt.id === "ball_knowledge"
                          ? "border-[#a855f7] bg-[#a855f7]/15 text-[var(--text)]"
                          : opt.id === "hits"
                            ? "border-[#f59e0b] bg-[#f59e0b]/15 text-[var(--text)]"
                            : "border-white bg-white text-black"
                        : "border-[var(--separator)] bg-[#141416] text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-[var(--text)]"
                    }`}
                  >
                    <span className="text-[13.5px] font-[700] tracking-[-0.01em]">
                      {opt.label}
                    </span>
                    <span
                      className={`mt-0.5 text-[11.5px] ${
                        active && opt.id === "normal"
                          ? "text-black/70"
                          : active
                            ? "text-white/80"
                            : "text-[var(--label-3)]"
                      }`}
                    >
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Fecha límite · Año mínimo */}
          <div className="space-y-2 border-t border-[var(--separator)] pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[var(--label-2)]" />
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--label-2)]">
                  Fecha límite · Año mínimo
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="songpop-cat-min-year-select" className="sr-only">
                  Año mínimo de lanzamiento para {configuringCategory.name}
                </label>
                <select
                  id="songpop-cat-min-year-select"
                  value={catPrefs.minYear ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    updateScopePrefs(configuringCategory.id, { minYear: v ? Number(v) : null });
                  }}
                  className="min-h-[36px] rounded-full border border-[var(--border-hi)] bg-[#101012] px-3.5 font-mono text-[12px] font-semibold text-[var(--text)] tabular-nums focus:border-white focus:outline-none"
                >
                  <option value="">Todos los años</option>
                  {SELECTABLE_YEARS.map((y) => (
                    <option key={y} value={y}>
                      Desde {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Atajos de año mínimo">
              {YEAR_PRESETS.map((preset) => {
                const active = catPrefs.minYear === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      updateScopePrefs(configuringCategory.id, { minYear: preset.value })
                    }
                    className={`min-h-[34px] rounded-full border px-3 font-mono text-[11.5px] font-semibold tabular-nums transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[#141416] text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-[var(--text)]"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </SurfaceCard>

        {/* Bloque 2: Lista editable de artistas (píldoras compactas con foto circular a la izquierda) */}
        <SurfaceCard padding="md" className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Users className="h-4 w-4 text-[var(--text)]" />
              <h2 className="text-[14.5px] font-[700] tracking-[-0.01em] text-[var(--text)]">
                Artistas incluidos
              </h2>
              <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--text)] tabular-nums">
                {activeCount}
                {totalBase > 0 && !addedCategoryArtists.length ? `/${totalBase}` : ""} activos
              </span>
              {loadingCategoryPhotos && (
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--label-3)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Cargando fotos...
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {hasCustomRoster && (
                <button
                  type="button"
                  onClick={() => {
                    setRemovedCategoryKeys(new Set());
                    setAddedCategoryArtists([]);
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[#141416] px-2.5 py-1 text-[11.5px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restaurar
                </button>
              )}
              {activeCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setRemovedCategoryKeys(
                      new Set(categoryBaseArtists.map((a) => normalizeArtistKey(a.name)))
                    );
                    setAddedCategoryArtists([]);
                  }}
                  className="px-2 py-1 text-[11.5px] font-medium text-[var(--label-3)] transition-colors hover:text-[var(--text)]"
                >
                  Quitar todos
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setRemovedCategoryKeys(new Set())}
                  className="px-2 py-1 text-[11.5px] font-medium text-[var(--text)] transition-colors hover:underline"
                >
                  Activar todos
                </button>
              )}
            </div>
          </div>

          {/* Buscador inline para añadir artistas extra a esta categoría */}
          <div ref={catArtistSearchWrapRef} className="relative">
            <div className="relative flex items-center">
              <Plus className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--label-3)]" />
              <input
                id="songpop-cat-add-artist-input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                aria-label="Añadir un artista extra a esta categoría"
                placeholder="Añadir otro artista a esta categoría (ej. Yung Beef, Kanye, Mora)..."
                value={catArtistQuery}
                onFocus={() => {
                  if (catArtistQuery.trim().length >= 2) setCatArtistDropdownOpen(true);
                }}
                onChange={(e) => {
                  setCatArtistQuery(e.target.value);
                  setCatArtistDropdownOpen(true);
                }}
                className="min-h-[40px] w-full rounded-full border border-[var(--border)] bg-[#101012] py-1.5 pr-10 pl-9 text-[13px] text-[var(--text)] placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)] focus:outline-none"
              />
              {searchingCatArtists ? (
                <Loader2 className="absolute right-3.5 h-4 w-4 animate-spin text-[var(--label-3)]" />
              ) : catArtistQuery ? (
                <button
                  type="button"
                  aria-label="Limpiar búsqueda"
                  onClick={() => {
                    setCatArtistQuery("");
                    setCatArtistResults([]);
                    setCatArtistDropdownOpen(false);
                  }}
                  className="absolute right-2 flex h-7 w-7 items-center justify-center rounded-full text-[var(--label-3)] hover:bg-[var(--fill)] hover:text-[var(--text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            {catArtistDropdownOpen && catArtistQuery.trim().length >= 2 && (
              <div
                id="songpop-cat-add-artist-results"
                role="listbox"
                className="absolute right-0 left-0 z-30 mt-1.5 max-h-[240px] overflow-y-auto rounded-[16px] border border-[var(--border-hi)] bg-[#141416] p-1.5 shadow-2xl"
              >
                {catArtistResults.length > 0 ? (
                  catArtistResults.map((a) => {
                    const alreadyActive = activeKeysSet.has(normalizeArtistKey(a.name));
                    return (
                      <button
                        key={a.deezer_id}
                        type="button"
                        role="option"
                        aria-selected={alreadyActive}
                        disabled={alreadyActive}
                        onClick={() =>
                          handleAddExtraCategoryArtist({
                            name: a.name,
                            deezer_id: a.deezer_id,
                            picture_url: a.picture_url,
                          })
                        }
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-[11px] px-2.5 py-1.5 text-left transition-colors hover:bg-white/[0.08] disabled:opacity-50"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {a.picture_url ? (
                            <img
                              src={a.picture_url}
                              alt=""
                              className="h-7 w-7 shrink-0 rounded-full object-cover"
                            />
                          ) : (
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] font-mono text-[11px] font-bold uppercase text-[var(--label-2)]">
                              {a.name.slice(0, 1)}
                            </span>
                          )}
                          <div className="min-w-0">
                            <span className="block truncate text-[13px] font-semibold text-[var(--text)]">
                              {a.name}
                            </span>
                            {a.nb_fan > 0 && (
                              <span className="block font-mono text-[10.5px] text-[var(--label-3)] tabular-nums">
                                {a.nb_fan >= 1000
                                  ? `${(a.nb_fan / 1000).toFixed(a.nb_fan >= 100_000 ? 0 : 1)}K fans`
                                  : `${a.nb_fan} fans`}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text)]">
                          {alreadyActive ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--ok)]" />
                              Incluido
                            </>
                          ) : (
                            <>
                              <Plus className="h-3 w-3" />
                              Añadir
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <div className="px-3 py-2.5 text-[12px] text-[var(--label-2)]">
                    {searchingCatArtists
                      ? "Buscando artistas..."
                      : "No encontramos ningún artista con ese nombre."}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Píldoras compactas con foto circular a la izquierda + nombre + quitar */}
          {activeCategoryArtists.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-[11.5px] text-[var(--label-3)]">
                Toca cualquier artista para quitarlo de esta partida:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {categoryBaseArtists
                  .filter((a) => !removedCategoryKeys.has(normalizeArtistKey(a.name)))
                  .map((artist) => (
                    <button
                      key={`base-${artist.deezer_id ?? artist.name}`}
                      type="button"
                      onClick={() => handleRemoveCategoryBaseArtist(artist)}
                      title={`Quitar a ${artist.name}`}
                      className="group inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[#151518] py-0.5 pr-2 pl-0.5 text-[11.5px] font-medium text-[var(--text)] transition-colors hover:border-[rgba(255,138,128,0.5)] hover:bg-[rgba(255,138,128,0.10)]"
                    >
                      {artist.picture_url ? (
                        <img
                          src={artist.picture_url}
                          alt=""
                          loading="lazy"
                          className="h-[22px] w-[22px] shrink-0 rounded-full object-cover ring-1 ring-white/15"
                        />
                      ) : (
                        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-white/[0.09] font-mono text-[9.5px] font-bold uppercase text-[var(--label-2)]">
                          {artist.name.slice(0, 1)}
                        </span>
                      )}
                      <span className="max-w-[136px] truncate leading-none">{artist.name}</span>
                      <X className="h-3 w-3 shrink-0 text-[var(--label-3)] transition-colors group-hover:text-[var(--err)]" />
                    </button>
                  ))}

                {addedCategoryArtists.map((artist) => (
                  <button
                    key={`extra-${artist.deezer_id ?? artist.name}`}
                    type="button"
                    onClick={() => handleRemoveExtraCategoryArtist(artist)}
                    title={`Quitar artista añadido: ${artist.name}`}
                    className="group inline-flex items-center gap-1.5 rounded-full border border-[#a855f7]/55 bg-[#a855f7]/15 py-0.5 pr-2 pl-0.5 text-[11.5px] font-medium text-[var(--text)] transition-colors hover:border-[rgba(255,138,128,0.55)] hover:bg-[rgba(255,138,128,0.12)]"
                  >
                    {artist.picture_url ? (
                      <img
                        src={artist.picture_url}
                        alt=""
                        loading="lazy"
                        className="h-[22px] w-[22px] shrink-0 rounded-full object-cover ring-1 ring-[#a855f7]/50"
                      />
                    ) : (
                      <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#a855f7]/30 font-mono text-[9.5px] font-bold uppercase text-white">
                        {artist.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="max-w-[136px] truncate leading-none">{artist.name}</span>
                    <X className="h-3 w-3 shrink-0 text-[#d8b4fe] transition-colors group-hover:text-[var(--err)]" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-[14px] border border-dashed border-[var(--border)] px-4 py-5 text-center text-[12.5px] text-[var(--label-2)]">
              No hay ningún artista activo. Restaura los artistas de la categoría o busca uno arriba para añadirlo.
            </div>
          )}

          {/* Artistas quitados (toca para volver a meterlos en 1 clic) */}
          {removedCategoryArtists.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--separator)] pt-3">
              <div className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-[var(--label-3)]">
                Quitados ({removedCategoryArtists.length}) · toca para volver a incluir
              </div>
              <div className="flex flex-wrap gap-1.5">
                {removedCategoryArtists.map((artist) => (
                  <button
                    key={`removed-${artist.deezer_id ?? artist.name}`}
                    type="button"
                    onClick={() => handleRestoreCategoryBaseArtist(artist)}
                    title={`Volver a incluir a ${artist.name}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--separator)] bg-[#111113] py-0.5 pr-2 pl-0.5 text-[11.5px] font-medium text-[var(--label-3)] opacity-75 transition-all hover:border-white/35 hover:text-[var(--text)] hover:opacity-100"
                  >
                    {artist.picture_url ? (
                      <img
                        src={artist.picture_url}
                        alt=""
                        loading="lazy"
                        className="h-[20px] w-[20px] shrink-0 rounded-full object-cover grayscale"
                      />
                    ) : (
                      <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-white/[0.06] font-mono text-[9px] font-bold uppercase">
                        {artist.name.slice(0, 1)}
                      </span>
                    )}
                    <span className="max-w-[128px] truncate leading-none line-through">
                      {artist.name}
                    </span>
                    <Plus className="h-3 w-3 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </SurfaceCard>

        {/* Barra inferior de arranque */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-[11.5px] text-[var(--label-2)] tabular-nums">
            {activeCount} {activeCount === 1 ? "artista" : "artistas"} ·{" "}
            {DIFFICULTY_LABEL[catPrefs.difficulty]} ·{" "}
            {catPrefs.minYear ? `Desde ${catPrefs.minYear}` : "Todos los años"}
          </p>
          <Button
            variant="primary"
            size="lg"
            loading={isLaunchingCat}
            disabled={activeCount === 0}
            onClick={() =>
              void handleStartCategory(
                configuringCategory,
                hasCustomRoster ? activeCategoryArtists : null
              )
            }
            rightIcon={<Play className="h-4 w-4 fill-current" />}
            className="w-full sm:w-auto"
          >
            Empezar partida
          </Button>
        </div>
      </main>
    );
  }

  // ============================================================================
  // VISTA DE LOBBY
  // ============================================================================
  const activeCustomScope = customModeTab === "spotify" ? "spotify" : "artists";
  const customScopePrefs = getScopePrefs(activeCustomScope);

  return (
    <main className="yt-enter yt-safe-x mx-auto w-full max-w-[1040px] space-y-6 px-4 pt-3 pb-12 sm:px-6">
      {audioElement}

      {/* Cabecera */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <CatMascot variant="cascos" size={58} className="shrink-0" />
          <div>
            <div className="yt-eyebrow">MonchiHub · Juego Musical</div>
            <h1 className="yt-h1 mt-0.5">MonchiPop</h1>
            <p className="yt-sub mt-1">
              Adivina el tema en 6 fragmentos (1s a 16s). Categorías, Reto Diario o tu playlist de Spotify.
            </p>
          </div>
        </div>

        {/* Estadísticas personales compactas */}
        <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
            <Flame className="h-3.5 w-3.5 text-[#f59e0b]" />
            <span className="text-[var(--label-2)]">Racha</span>
            <strong className="text-[var(--text)]">{myStats.current_streak}</strong>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[var(--label-2)]" />
            <span className="text-[var(--label-2)]">Mejor</span>
            <strong className="text-[var(--text)]">{myStats.best_streak}</strong>
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
            <Trophy className="h-3.5 w-3.5 text-[var(--text)]" />
            <strong className="text-[var(--text)]">{myStats.total_points}</strong>
            <span className="text-[var(--label-3)]">pts</span>
          </div>
        </div>
      </header>

      {lobbyError && <AlertBanner tone="error">{lobbyError}</AlertBanner>}

      {/* Bloque principal: Reto Diario + Spotify Playlist / Por Artistas */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Reto Diario */}
        <SurfaceCard padding="md" className="flex flex-col justify-between gap-4 lg:col-span-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--text)]">
                <Calendar className="h-3.5 w-3.5" />
                Reto Diario · {formatDayLabel(dailyDate)}
              </span>
              {dailyCompleted ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ok)]">
                  <Check className="h-3 w-3" />
                  Completado
                </span>
              ) : (
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                  Disponible
                </span>
              )}
            </div>

            <div>
              <h2 className="text-[19px] font-[720] tracking-[-0.02em] text-[var(--text)]">
                La canción del día
              </h2>
              <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--label-2)]">
                El mismo temazo para todo MonchiHub. Tienes 6 intentos empezando en 1 segundo para entrar en el ranking de hoy.
              </p>
            </div>
          </div>

          <Button
            variant={dailyCompleted ? "secondary" : "primary"}
            size="lg"
            loading={launchingId === "daily"}
            onClick={() => void handleStartDaily()}
            leftIcon={<Headphones className="h-4 w-4" />}
            rightIcon={<ArrowRight className="h-4 w-4" />}
            className="w-full"
          >
            {dailyCompleted ? "Ver mi resultado de hoy" : "Jugar Reto Diario"}
          </Button>
        </SurfaceCard>

        {/* Partida personalizada: Link de Spotify o Elegir artistas */}
        <SurfaceCard padding="md" className="flex flex-col justify-between gap-4 lg:col-span-7">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {customModeTab === "spotify" ? (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1db954]/15 text-[#1ed760]">
                    <SpotifyMark className="h-4 w-4" />
                  </span>
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-[var(--text)]">
                    <Users className="h-4 w-4" />
                  </span>
                )}
                <h2 className="text-[18px] font-[720] tracking-[-0.02em] text-[var(--text)]">
                  {customModeTab === "spotify"
                    ? "Tu playlist de Spotify"
                    : "Crea tu lista por artistas"}
                </h2>
              </div>

              {/* Pestañas: Link de Spotify | Por artistas */}
              <div
                role="tablist"
                aria-label="Modo de partida personalizada"
                className="inline-flex rounded-full border border-[var(--border)] bg-[#101012] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={customModeTab === "spotify"}
                  onClick={() => {
                    setCustomModeTab("spotify");
                    if (lobbyError) setLobbyError(null);
                  }}
                  className={`min-h-[32px] rounded-full px-3 text-[12px] font-semibold transition-colors ${
                    customModeTab === "spotify"
                      ? "bg-white text-black"
                      : "text-[var(--label-2)] hover:text-[var(--text)]"
                  }`}
                >
                  Link Spotify
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={customModeTab === "artists"}
                  onClick={() => {
                    setCustomModeTab("artists");
                    if (lobbyError) setLobbyError(null);
                  }}
                  className={`min-h-[32px] rounded-full px-3 text-[12px] font-semibold transition-colors ${
                    customModeTab === "artists"
                      ? "bg-white text-black"
                      : "text-[var(--label-2)] hover:text-[var(--text)]"
                  }`}
                >
                  Por artistas
                </button>
              </div>
            </div>

            {customModeTab === "spotify" ? (
              <>
                <p className="text-[13px] leading-relaxed text-[var(--label-2)]">
                  Pega el enlace de cualquier playlist, álbum o artista público sin iniciar sesión.
                </p>

                {/* Input de URL + botón Jugar */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleStartSpotify();
                  }}
                  className="flex flex-col gap-2 sm:flex-row"
                >
                  <div className="relative flex-1">
                    <Link2 className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--label-3)]" />
                    <input
                      type="url"
                      inputMode="url"
                      aria-label="Enlace de playlist de Spotify"
                      placeholder="https://open.spotify.com/playlist/..."
                      value={spotifyUrl}
                      onChange={(e) => {
                        setSpotifyUrl(e.target.value);
                        if (lobbyError) setLobbyError(null);
                      }}
                      className="min-h-[44px] w-full rounded-full border border-[var(--border)] bg-[#101012] py-2 pr-4 pl-10 text-[13.5px] text-[var(--text)] placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)] focus:outline-none"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={launchingId === "spotify"}
                    rightIcon={<Play className="h-3.5 w-3.5 fill-current" />}
                    className="shrink-0"
                  >
                    Jugar
                  </Button>
                </form>

                {/* Selector de fuente: Temas de esos artistas (defecto) vs Solo la playlist */}
                <div
                  role="radiogroup"
                  aria-label="Origen de las canciones de Spotify"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={spotifySourceMode === "artists"}
                    onClick={() => setSpotifySourceMode("artists")}
                    className={`flex min-h-[48px] items-start gap-2.5 rounded-[14px] border px-3 py-2.5 text-left transition-colors ${
                      spotifySourceMode === "artists"
                        ? "border-white/40 bg-white/[0.08] text-[var(--text)]"
                        : "border-[var(--separator)] bg-[#141416] text-[var(--label-2)] hover:border-[var(--border)]"
                    }`}
                  >
                    <Users className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold">
                        Temas de sus artistas
                      </span>
                      <span className="block text-[11px] text-[var(--label-3)]">
                        Más canciones de los artistas de tu lista
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={spotifySourceMode === "playlist"}
                    onClick={() => setSpotifySourceMode("playlist")}
                    className={`flex min-h-[48px] items-start gap-2.5 rounded-[14px] border px-3 py-2.5 text-left transition-colors ${
                      spotifySourceMode === "playlist"
                        ? "border-white/40 bg-white/[0.08] text-[var(--text)]"
                        : "border-[var(--separator)] bg-[#141416] text-[var(--label-2)] hover:border-[var(--border)]"
                    }`}
                  >
                    <Music2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] font-semibold">
                        Solo la playlist
                      </span>
                      <span className="block text-[11px] text-[var(--label-3)]">
                        Únicamente los temas exactos de la lista
                      </span>
                    </span>
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-[13px] leading-relaxed text-[var(--label-2)]">
                  Busca 1 artista o mezcla varios (hasta 15) para jugar sin límite con sus canciones.
                </p>

                {/* Buscador de artistas en vivo */}
                <div ref={artistSearchWrapRef} className="relative">
                  <div className="relative flex items-center">
                    <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--label-3)]" />
                    <input
                      id="songpop-artist-picker-input"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      aria-label="Buscar artista para añadir a tu lista"
                      placeholder="Busca un artista (ej. Gloosito, Quevedo, Drake)..."
                      value={artistQuery}
                      onFocus={() => {
                        if (artistQuery.trim().length >= 2) setArtistDropdownOpen(true);
                      }}
                      onChange={(e) => {
                        setArtistQuery(e.target.value);
                        setArtistDropdownOpen(true);
                        if (lobbyError) setLobbyError(null);
                      }}
                      className="min-h-[44px] w-full rounded-full border border-[var(--border)] bg-[#101012] py-2 pr-10 pl-10 text-[13.5px] text-[var(--text)] placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)] focus:outline-none"
                    />
                    {searchingArtists ? (
                      <Loader2 className="absolute right-3.5 h-4 w-4 animate-spin text-[var(--label-3)]" />
                    ) : artistQuery ? (
                      <button
                        type="button"
                        aria-label="Limpiar búsqueda de artista"
                        onClick={() => {
                          setArtistQuery("");
                          setArtistResults([]);
                          setArtistDropdownOpen(false);
                        }}
                        className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-full text-[var(--label-3)] hover:bg-[var(--fill)] hover:text-[var(--text)]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>

                  {/* Resultados de artistas */}
                  {artistDropdownOpen && artistQuery.trim().length >= 2 && (
                    <div
                      id="songpop-artist-results"
                      role="listbox"
                      className="absolute right-0 left-0 z-30 mt-1.5 max-h-[260px] overflow-y-auto rounded-[16px] border border-[var(--border-hi)] bg-[#141416] p-1.5 shadow-2xl"
                    >
                      {artistResults.length > 0 ? (
                        artistResults.map((a) => {
                          const alreadyAdded = selectedCustomArtists.some(
                            (sel) => sel.deezer_id === a.deezer_id
                          );
                          return (
                            <button
                              key={a.deezer_id}
                              type="button"
                              role="option"
                              aria-selected={alreadyAdded}
                              disabled={alreadyAdded}
                              onClick={() =>
                                handleAddCustomArtist({
                                  name: a.name,
                                  deezer_id: a.deezer_id,
                                  picture_url: a.picture_url,
                                })
                              }
                              className="flex min-h-[46px] w-full items-center justify-between gap-3 rounded-[11px] px-2.5 py-1.5 text-left transition-colors hover:bg-white/[0.08] disabled:opacity-50"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                {a.picture_url ? (
                                  <img
                                    src={a.picture_url}
                                    alt=""
                                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-3)]">
                                    <Users className="h-4 w-4" />
                                  </span>
                                )}
                                <div className="min-w-0">
                                  <span className="block truncate text-[13.5px] font-semibold text-[var(--text)]">
                                    {a.name}
                                  </span>
                                  {a.nb_fan > 0 && (
                                    <span className="block font-mono text-[11px] text-[var(--label-3)] tabular-nums">
                                      {a.nb_fan >= 1000
                                        ? `${(a.nb_fan / 1000).toFixed(a.nb_fan >= 100_000 ? 0 : 1)}K fans`
                                        : `${a.nb_fan} fans`}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--text)]">
                                {alreadyAdded ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-[var(--ok)]" />
                                    Añadido
                                  </>
                                ) : (
                                  <>
                                    <Plus className="h-3.5 w-3.5" />
                                    Añadir
                                  </>
                                )}
                              </span>
                            </button>
                          );
                        })
                      ) : (
                        <div className="px-3 py-3 text-[12.5px] text-[var(--label-2)]">
                          {searchingArtists
                            ? "Buscando artistas..."
                            : "No encontramos ningún artista con ese nombre."}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Chips de artistas seleccionados */}
                {selectedCustomArtists.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedCustomArtists.map((a) => (
                      <span
                        key={a.deezer_id ?? a.name}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/[0.08] py-0.5 pr-2 pl-0.5 text-[12px] font-medium text-[var(--text)]"
                      >
                        {a.picture_url ? (
                          <img
                            src={a.picture_url}
                            alt=""
                            className="h-[22px] w-[22px] shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-white/10 font-mono text-[9.5px] font-bold uppercase text-[var(--label-2)]">
                            {a.name.slice(0, 1)}
                          </span>
                        )}
                        <span>{a.name}</span>
                        <button
                          type="button"
                          aria-label={`Quitar a ${a.name}`}
                          onClick={() => handleRemoveCustomArtist(a)}
                          className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--label-2)] hover:bg-white/15 hover:text-[var(--text)]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {selectedCustomArtists.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSelectedCustomArtists([])}
                        className="px-2 py-1 text-[11.5px] font-medium text-[var(--label-3)] hover:text-[var(--text)]"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                )}

                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  loading={launchingId === "artists"}
                  disabled={selectedCustomArtists.length === 0}
                  onClick={() => void handleStartArtists()}
                  rightIcon={<Play className="h-3.5 w-3.5 fill-current" />}
                  className="w-full"
                >
                  {selectedCustomArtists.length === 0
                    ? "Añade 1 o más artistas para jugar"
                    : selectedCustomArtists.length === 1
                      ? `Jugar solo con ${selectedCustomArtists[0].name}`
                      : `Jugar con ${selectedCustomArtists.length} artistas`}
                </Button>
              </>
            )}

            {/* Ajustes inline compactos (Nivel + Año) solo para Spotify o Por Artistas */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-2.5">
              <div
                role="radiogroup"
                aria-label="Nivel de temas"
                className="inline-flex rounded-full border border-[var(--border)] bg-[#101012] p-0.5"
              >
                {DIFFICULTY_OPTIONS.map((opt) => {
                  const active = customScopePrefs.difficulty === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() =>
                        updateScopePrefs(activeCustomScope, { difficulty: opt.id })
                      }
                      className={`min-h-[28px] rounded-full px-2.5 text-[11.5px] font-semibold transition-colors ${
                        active
                          ? opt.id === "ball_knowledge"
                            ? "bg-[#a855f7] text-white"
                            : opt.id === "hits"
                              ? "bg-[#f59e0b] text-black"
                              : "bg-white text-black"
                          : "text-[var(--label-2)] hover:text-[var(--text)]"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[var(--label-3)]" />
                <label htmlFor="songpop-custom-min-year" className="sr-only">
                  Año mínimo de lanzamiento
                </label>
                <select
                  id="songpop-custom-min-year"
                  value={customScopePrefs.minYear ?? ""}
                  onChange={(e) => {
                    const v = e.target.value;
                    updateScopePrefs(activeCustomScope, { minYear: v ? Number(v) : null });
                  }}
                  className="min-h-[30px] rounded-full border border-[var(--border)] bg-[#101012] px-2.5 font-mono text-[11.5px] font-semibold text-[var(--text)] tabular-nums focus:border-[var(--border-hi)] focus:outline-none"
                >
                  <option value="">Todos los años</option>
                  {SELECTABLE_YEARS.map((y) => (
                    <option key={y} value={y}>
                      Desde {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Recientes (playlists o combos de artistas según la pestaña) */}
          {customModeTab === "spotify" && recentPlaylists.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--separator)] pt-3">
              <div className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-[var(--label-3)]">
                Playlists recientes
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentPlaylists.map((pl) => (
                  <button
                    key={pl.url}
                    type="button"
                    disabled={Boolean(launchingId)}
                    onClick={() => {
                      setSpotifyUrl(pl.url);
                      setSpotifySourceMode(pl.source_mode);
                      void handleStartSpotify(pl.url, pl.source_mode);
                    }}
                    className="inline-flex max-w-[240px] items-center gap-2 rounded-full border border-[var(--border)] bg-[#141416] py-1 pr-3 pl-1.5 text-[12px] text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)]"
                  >
                    {pl.cover_url ? (
                      <img
                        src={pl.cover_url}
                        alt=""
                        className="h-5 w-5 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <SpotifyMark className="ml-1 h-3.5 w-3.5 shrink-0 text-[#1ed760]" />
                    )}
                    <span className="truncate font-medium">{pl.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {customModeTab === "artists" && recentArtistMixes.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--separator)] pt-3">
              <div className="font-mono text-[10.5px] uppercase tracking-[0.05em] text-[var(--label-3)]">
                Listas recientes
              </div>
              <div className="flex flex-wrap gap-1.5">
                {recentArtistMixes.map((mix) => (
                  <button
                    key={mix.id}
                    type="button"
                    disabled={Boolean(launchingId)}
                    onClick={() => {
                      setSelectedCustomArtists(mix.artists);
                      void handleStartArtists(mix.artists);
                    }}
                    className="inline-flex max-w-[240px] items-center gap-2 rounded-full border border-[var(--border)] bg-[#141416] py-1 pr-3 pl-2 text-[12px] text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-[var(--text)]"
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-[var(--label-3)]" />
                    <span className="truncate font-medium">{mix.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </SurfaceCard>
      </section>

      {/* Categorías curadas (toca cualquiera para elegir año, nivel y artistas antes de jugar) */}
      <section className="space-y-3">
        <div className="yt-group-label">
          <span>Categorías · Modo Ilimitado</span>
          <span className="yt-hint">Elige una para ajustar años, nivel y artistas</span>
        </div>

        {loadingLobby && categories.length === 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-[116px] w-full rounded-[20px]" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((cat) => {
              const savedPrefs = getScopePrefs(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  disabled={Boolean(launchingId)}
                  onClick={() => openCategorySetup(cat)}
                  className="group flex min-h-[116px] flex-col justify-between gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4 text-left transition-all duration-150 hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99] disabled:opacity-60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.accent }}
                      />
                      <span className="text-[15.5px] font-[700] tracking-[-0.015em] text-[var(--text)]">
                        {cat.name}
                      </span>
                    </div>
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-2)] transition-colors group-hover:bg-white group-hover:text-black">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <p className="line-clamp-2 text-[12.5px] leading-snug text-[var(--label-2)]">
                    {cat.subtitle}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[11px] text-[var(--label-3)]">
                    <span>{cat.badge}</span>
                    <div className="flex items-center gap-1.5">
                      {savedPrefs.difficulty !== "normal" && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                            savedPrefs.difficulty === "ball_knowledge"
                              ? "bg-[#a855f7]/20 text-[#d8b4fe]"
                              : "bg-[#f59e0b]/20 text-[#fcd34d]"
                          }`}
                        >
                          {DIFFICULTY_LABEL[savedPrefs.difficulty]}
                        </span>
                      )}
                      {savedPrefs.minYear && (
                        <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--text)] tabular-nums">
                          {savedPrefs.minYear}+
                        </span>
                      )}
                      <span>{cat.artist_count} artistas · ∞</span>
                    </div>
                  </div>
                </button>
              );
            })}

            {/* Mix Infinito: mezcla todas las categorías sin fin */}
            {(() => {
              const mixPrefs = getScopePrefs("mix-all");
              const totalUnique = categories.reduce((acc, c) => acc + c.artist_count, 0);
              return (
                <button
                  type="button"
                  disabled={Boolean(launchingId)}
                  onClick={() =>
                    openCategorySetup({
                      id: "mix-all",
                      name: "Mix Infinito (Todo)",
                      subtitle:
                        "Mezcla aleatoria sin fin con todos los estilos y artistas de MonchiPop.",
                      badge: "ALL · ∞",
                      accent: "#ffffff",
                      artist_count: totalUnique,
                    })
                  }
                  className="group flex min-h-[116px] flex-col justify-between gap-3 rounded-[20px] border border-white/20 bg-white/[0.04] p-4 text-left transition-all duration-150 hover:border-white/40 hover:bg-white/[0.08] active:scale-[0.99] disabled:opacity-60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Shuffle className="h-4 w-4 shrink-0 text-[var(--text)]" />
                      <span className="text-[15.5px] font-[700] tracking-[-0.015em] text-[var(--text)]">
                        Mix Infinito
                      </span>
                    </div>
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>

                  <p className="line-clamp-2 text-[12.5px] leading-snug text-[var(--label-2)]">
                    Mezcla aleatoria sin fin con todos los estilos y artistas de MonchiPop.
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 font-mono text-[11px] text-[var(--label-3)]">
                    <span>ALL · ∞</span>
                    <div className="flex items-center gap-1.5">
                      {mixPrefs.difficulty !== "normal" && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                            mixPrefs.difficulty === "ball_knowledge"
                              ? "bg-[#a855f7]/20 text-[#d8b4fe]"
                              : "bg-[#f59e0b]/20 text-[#fcd34d]"
                          }`}
                        >
                          {DIFFICULTY_LABEL[mixPrefs.difficulty]}
                        </span>
                      )}
                      {mixPrefs.minYear && (
                        <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--text)] tabular-nums">
                          {mixPrefs.minYear}+
                        </span>
                      )}
                      <span>Ilimitado</span>
                    </div>
                  </div>
                </button>
              );
            })()}
          </div>
        )}
      </section>

      {/* Ranking de MonchiHub */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="yt-group-label">
            <span>Ranking de MonchiHub</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full border border-[var(--border)] bg-[var(--group)] p-0.5">
              <button
                type="button"
                onClick={() => setLeaderboardTab("daily")}
                className={`min-h-[32px] rounded-full px-3 text-[12px] font-semibold transition-colors ${
                  leaderboardTab === "daily"
                    ? "bg-white text-black"
                    : "text-[var(--label-2)] hover:text-[var(--text)]"
                }`}
              >
                Reto Diario
              </button>
              <button
                type="button"
                onClick={() => setLeaderboardTab("overall")}
                className={`min-h-[32px] rounded-full px-3 text-[12px] font-semibold transition-colors ${
                  leaderboardTab === "overall"
                    ? "bg-white text-black"
                    : "text-[var(--label-2)] hover:text-[var(--text)]"
                }`}
              >
                Global
              </button>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Actualizar ranking"
              onClick={() => void refreshLobbyData()}
              disabled={loadingLeaderboard}
            >
              <RefreshCw className={`h-4 w-4 ${loadingLeaderboard ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>

        <SurfaceCard padding="none" className="overflow-hidden">
          {loadingLeaderboard && !leaderboard ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : leaderboardTab === "daily" ? (
            leaderboard && leaderboard.daily.length > 0 ? (
              <ul className="divide-y divide-[var(--separator)]">
                {leaderboard.daily.map((row) => (
                  <li
                    key={`${row.user_id}-${row.rank}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-[13.5px]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[12px] font-bold tabular-nums ${
                          row.rank === 1
                            ? "bg-white text-black"
                            : "bg-[var(--fill)] text-[var(--label-2)]"
                        }`}
                      >
                        {row.rank}
                      </span>
                      <span className="truncate font-semibold text-[var(--text)]">
                        @{row.username}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-[12px] tabular-nums">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          row.won
                            ? "bg-[rgba(143,214,164,0.16)] text-[var(--ok)]"
                            : "bg-[rgba(255,138,128,0.16)] text-[var(--err)]"
                        }`}
                      >
                        {row.won ? `${row.attempts}/6` : "X/6"}
                      </span>
                      <strong className="w-16 text-right text-[var(--text)]">
                        {row.score} pts
                      </strong>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-4 py-8 text-center text-[13px] text-[var(--label-2)]">
                Todavía nadie ha completado el Reto Diario de hoy. ¡Sé el primero!
              </div>
            )
          ) : leaderboard && leaderboard.overall.length > 0 ? (
            <ul className="divide-y divide-[var(--separator)]">
              {leaderboard.overall.map((row) => (
                <li
                  key={`${row.user_id}-${row.rank}`}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-[13.5px]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[12px] font-bold tabular-nums ${
                        row.rank === 1
                          ? "bg-white text-black"
                          : "bg-[var(--fill)] text-[var(--label-2)]"
                      }`}
                    >
                      {row.rank}
                    </span>
                    <div className="min-w-0">
                      <span className="block truncate font-semibold text-[var(--text)]">
                        @{row.username}
                      </span>
                      <span className="block font-mono text-[11px] text-[var(--label-3)] tabular-nums">
                        {row.games_won}/{row.games_played} acertadas · mejor racha {row.best_streak}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 font-mono text-[12px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-[var(--label-2)]">
                      <Flame className="h-3.5 w-3.5 text-[#f59e0b]" />
                      {row.current_streak}
                    </span>
                    <strong className="w-20 text-right text-[var(--text)]">
                      {row.total_points} pts
                    </strong>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-8 text-center text-[13px] text-[var(--label-2)]">
              Aún no hay puntuaciones registradas en el ranking global.
            </div>
          )}
        </SurfaceCard>
      </section>
    </main>
  );
}
