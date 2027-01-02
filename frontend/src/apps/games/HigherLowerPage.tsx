import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  Check,
  Copy,
  Crown,
  Disc3,
  Flame,
  Infinity as InfinityIcon,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CatMascot, type MascotVariant } from "../../core/ui";
import { startSpotifySession, type SongPopTrack } from "../songpop/songpopApi";
import {
  formatMillions,
  gamesSfx,
  getMadridDayKey,
  hashSeed,
  loadGamesSoundEnabled,
  mulberry32,
  resolveAlbumCoverUrl,
  resolveArtistImageUrl,
  saveGamesSoundEnabled,
  shuffleWithRng,
} from "./gamesShared";
import {
  HIGHER_LOWER_ARTISTS,
  HIGHER_LOWER_PACKS,
  HIGHER_LOWER_RELEASES,
  type HigherLowerPack,
} from "./higherLowerBank";

type MetricKind = "listeners" | "year";
type PlayScope = "daily" | "infinite" | "spotify";

interface DuelCardItem {
  id: string;
  title: string;
  subtitle: string;
  value: number; // listeners in millions OR release year
  accent: string;
  signatureAlbum?: string;
  directCoverUrl?: string;
  kind: MetricKind;
}

interface HlStats {
  bestStreak: number;
  bestYearStreak: number;
  totalCorrect: number;
}

interface HlDailyRecord {
  dayKey: string;
  score: number;
  total: number;
  history: boolean[];
}

const STATS_KEY = "monchihub-hl-stats-v1";
const DAILY_KEY = "monchihub-hl-daily-v1";
const DAILY_ROUNDS = 10;

function loadStats(): HlStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { bestStreak: 0, bestYearStreak: 0, totalCorrect: 0 };
    const p = JSON.parse(raw);
    return {
      bestStreak: Number(p.bestStreak) || 0,
      bestYearStreak: Number(p.bestYearStreak) || 0,
      totalCorrect: Number(p.totalCorrect) || 0,
    };
  } catch {
    return { bestStreak: 0, bestYearStreak: 0, totalCorrect: 0 };
  }
}

function saveStats(s: HlStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function loadTodayDaily(): HlDailyRecord | null {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HlDailyRecord;
    return parsed.dayKey === getMadridDayKey() ? parsed : null;
  } catch {
    return null;
  }
}

function saveTodayDaily(rec: HlDailyRecord): void {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(rec));
  } catch {
    /* ignore */
  }
}

function buildArtistDeck(pack: HigherLowerPack): DuelCardItem[] {
  const list =
    pack === "all"
      ? HIGHER_LOWER_ARTISTS
      : HIGHER_LOWER_ARTISTS.filter((a) => a.pack === pack);
  return list.map((a) => ({
    id: a.id,
    title: a.name,
    subtitle: `${a.tag} · ${a.signature}`,
    value: a.monthlyListenersM,
    accent: a.accent,
    signatureAlbum: a.signature,
    kind: "listeners",
  }));
}

function buildReleaseDeck(pack: HigherLowerPack): DuelCardItem[] {
  const list =
    pack === "all"
      ? HIGHER_LOWER_RELEASES
      : HIGHER_LOWER_RELEASES.filter((r) => r.pack === pack);
  return list.map((r) => ({
    id: r.id,
    title: r.title,
    subtitle: r.artist,
    value: r.year,
    accent: r.accent,
    signatureAlbum: r.title,
    kind: "year",
  }));
}

function tracksToYearDeck(tracks: SongPopTrack[]): DuelCardItem[] {
  const seen = new Set<string>();
  const out: DuelCardItem[] = [];
  for (const t of tracks) {
    if (!t.release_year || t.release_year < 1970) continue;
    const key = `${t.artist.toLowerCase()}::${t.title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: t.id,
      title: t.short_title || t.title,
      subtitle: t.artist,
      value: t.release_year,
      accent: "#8fd6a4",
      directCoverUrl: t.cover_url,
      kind: "year",
    });
  }
  return out;
}

/**
 * Elige el siguiente rival con curva justa:
 * - Rondas 0..2: busca una diferencia clara para que el jugador coja racha y confianza.
 * - Rondas 3+: va cerrando la diferencia para duelos más emocionantes.
 */
function pickFairChallenger(
  current: DuelCardItem,
  pool: DuelCardItem[],
  usedIds: Set<string>,
  roundIdx: number,
  rng: () => number
): DuelCardItem {
  let available = pool.filter((item) => !usedIds.has(item.id) && item.value !== current.value);
  if (available.length === 0) {
    available = pool.filter((item) => item.id !== current.id && item.value !== current.value);
  }
  if (available.length === 0) {
    return pool.find((item) => item.id !== current.id) ?? current;
  }

  const diff = (item: DuelCardItem) => Math.abs(item.value - current.value);

  if (current.kind === "listeners") {
    const easy = available.filter((x) => diff(x) >= 12);
    const mid = available.filter((x) => diff(x) >= 4 && diff(x) <= 26);
    const tense = available.filter((x) => diff(x) >= 1.2 && diff(x) <= 14);
    const bucket =
      roundIdx < 3 && easy.length > 0
        ? easy
        : roundIdx < 7 && mid.length > 0
        ? mid
        : tense.length > 0
        ? tense
        : available;
    return bucket[Math.floor(rng() * bucket.length)];
  } else {
    const easy = available.filter((x) => diff(x) >= 4);
    const mid = available.filter((x) => diff(x) >= 2 && diff(x) <= 7);
    const tense = available.filter((x) => diff(x) >= 1 && diff(x) <= 4);
    const bucket =
      roundIdx < 3 && easy.length > 0
        ? easy
        : roundIdx < 7 && mid.length > 0
        ? mid
        : tense.length > 0
        ? tense
        : available;
    return bucket[Math.floor(rng() * bucket.length)];
  }
}

function formatMetric(value: number, kind: MetricKind): string {
  return kind === "listeners" ? formatMillions(value) : String(Math.round(value));
}

function DuelArtwork({
  item,
  url,
}: {
  item: DuelCardItem;
  url: string | null;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url, item.id]);

  const initials = item.title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={item.title}
        onError={() => setFailed(true)}
        className="h-20 w-20 shrink-0 rounded-[16px] border border-[var(--border)] object-cover sm:h-24 sm:w-24"
      />
    );
  }

  return (
    <div
      className="flex h-20 w-20 shrink-0 items-center justify-center rounded-[16px] border border-[var(--border)] font-mono text-[22px] font-[800] text-white sm:h-24 sm:w-24"
      style={{
        background: `linear-gradient(135deg, ${item.accent}33 0%, #161618 100%)`,
      }}
    >
      {initials || "♪"}
    </div>
  );
}

export default function HigherLowerPage() {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadGamesSoundEnabled());
  const [stats, setStats] = useState<HlStats>(() => loadStats());
  const [todayDaily, setTodayDaily] = useState<HlDailyRecord | null>(() => loadTodayDaily());

  // Lobby config
  const [metric, setMetric] = useState<MetricKind>("listeners");
  const [pack, setPack] = useState<HigherLowerPack>("all");
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [spotifyLoading, setSpotifyLoading] = useState(false);
  const [spotifyError, setSpotifyError] = useState<string | null>(null);

  // Active game state
  const [scope, setScope] = useState<PlayScope | null>(null);
  const [scopeLabel, setScopeLabel] = useState("");
  const [pool, setPool] = useState<DuelCardItem[]>([]);
  const [leftItem, setLeftItem] = useState<DuelCardItem | null>(null);
  const [rightItem, setRightItem] = useState<DuelCardItem | null>(null);
  const [roundIdx, setRoundIdx] = useState(0);
  const [streak, setStreak] = useState(0);
  const [dailyHistory, setDailyHistory] = useState<boolean[]>([]);
  const [phase, setPhase] = useState<"choosing" | "revealing" | "over">("choosing");
  const [lastCorrect, setLastCorrect] = useState<boolean | null>(null);
  const [displayValue, setDisplayValue] = useState(0);
  const [newRecord, setNewRecord] = useState(false);
  const [copied, setCopied] = useState(false);
  const [artMap, setArtMap] = useState<Record<string, string | null>>({});

  const usedIdsRef = useRef<Set<string>>(new Set());
  const rngRef = useRef<() => number>(Math.random);
  const nextTimerRef = useRef<number | null>(null);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveGamesSoundEnabled(next);
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (nextTimerRef.current) window.clearTimeout(nextTimerRef.current);
    };
  }, []);

  // Resolver portadas / fotos de las tarjetas activas
  useEffect(() => {
    const items = [leftItem, rightItem].filter(Boolean) as DuelCardItem[];
    let active = true;
    for (const item of items) {
      if (item.directCoverUrl) {
        setArtMap((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: item.directCoverUrl! }));
        continue;
      }
      if (item.id in artMap) continue;
      const fetcher =
        item.kind === "listeners"
          ? resolveArtistImageUrl(item.title, item.signatureAlbum)
          : resolveAlbumCoverUrl(item.title, item.subtitle);
      void fetcher.then((url) => {
        if (!active) return;
        setArtMap((prev) => ({ ...prev, [item.id]: url }));
      });
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftItem?.id, rightItem?.id]);

  const startGame = useCallback(
    (
      nextScope: PlayScope,
      nextMetric: MetricKind,
      customDeck?: DuelCardItem[],
      customLabel?: string
    ) => {
      if (nextTimerRef.current) window.clearTimeout(nextTimerRef.current);

      if (nextScope === "daily" && todayDaily) {
        setScope("daily");
        setScopeLabel(`Reto Diario · ${todayDaily.dayKey}`);
        setStreak(todayDaily.score);
        setDailyHistory(todayDaily.history);
        setPhase("over");
        setNewRecord(false);
        setCopied(false);
        return;
      }

      const rng =
        nextScope === "daily"
          ? mulberry32(hashSeed(`monchihub-hl-daily-${getMadridDayKey()}`))
          : Math.random;
      rngRef.current = rng;

      const deck =
        customDeck ??
        (nextScope === "daily"
          ? buildArtistDeck("all")
          : nextMetric === "listeners"
          ? buildArtistDeck(pack)
          : buildReleaseDeck(pack));

      const shuffled = shuffleWithRng(deck, rng);
      const first = shuffled[0];
      const used = new Set<string>([first.id]);
      const second = pickFairChallenger(first, shuffled, used, 0, rng);
      used.add(second.id);
      usedIdsRef.current = used;

      setMetric(nextScope === "daily" ? "listeners" : nextMetric);
      setScope(nextScope);
      setScopeLabel(
        customLabel ??
          (nextScope === "daily"
            ? `Reto Diario · ${DAILY_ROUNDS} duelos`
            : `${nextMetric === "listeners" ? "Oyentes" : "¿Cuál salió antes?"} · ${
                HIGHER_LOWER_PACKS.find((p) => p.id === pack)?.label ?? "Mix"
              }`)
      );
      setPool(shuffled);
      setLeftItem(first);
      setRightItem(second);
      setRoundIdx(0);
      setStreak(0);
      setDailyHistory([]);
      setPhase("choosing");
      setLastCorrect(null);
      setDisplayValue(0);
      setNewRecord(false);
      setCopied(false);
    },
    [pack, todayDaily]
  );

  const handleStartSpotify = async () => {
    const clean = spotifyUrl.trim();
    if (!clean) return;
    setSpotifyLoading(true);
    setSpotifyError(null);
    try {
      const res = await startSpotifySession(clean, "playlist", [], 30, null, "hits");
      const deck = tracksToYearDeck(res.tracks);
      if (deck.length < 6) {
        setSpotifyError("Esta playlist no tiene suficientes temas con año de lanzamiento. Prueba otra.");
        return;
      }
      startGame("spotify", "year", deck, `Spotify · ${res.playlist?.name || res.label}`);
    } catch (err) {
      setSpotifyError(
        err instanceof Error
          ? err.message
          : "No se pudo cargar la playlist ahora mismo (comprueba que el servidor esté online)."
      );
    } finally {
      setSpotifyLoading(false);
    }
  };

  const advanceToNextDuel = useCallback(
    (wonRound: boolean, nextRoundNumber: number, nextHistory: boolean[], nextStreakVal: number) => {
      if (!rightItem || !scope) return;

      if (scope === "daily") {
        if (nextRoundNumber >= DAILY_ROUNDS) {
          const score = nextHistory.filter(Boolean).length;
          const rec: HlDailyRecord = {
            dayKey: getMadridDayKey(),
            score,
            total: DAILY_ROUNDS,
            history: nextHistory,
          };
          saveTodayDaily(rec);
          setTodayDaily(rec);
          setStreak(score);
          setPhase("over");
          gamesSfx.win(soundEnabled);
          return;
        }
      } else if (!wonRound) {
        setPhase("over");
        return;
      }

      const nextLeft = rightItem;
      const nextRight = pickFairChallenger(
        nextLeft,
        pool,
        usedIdsRef.current,
        nextRoundNumber,
        rngRef.current
      );
      usedIdsRef.current.add(nextRight.id);

      setLeftItem(nextLeft);
      setRightItem(nextRight);
      setRoundIdx(nextRoundNumber);
      setStreak(nextStreakVal);
      setPhase("choosing");
      setLastCorrect(null);
      setDisplayValue(0);
    },
    [pool, rightItem, scope, soundEnabled]
  );

  const handleGuess = useCallback(
    (choice: "higher" | "lower") => {
      if (phase !== "choosing" || !leftItem || !rightItem || !scope) return;

      // En "Oyentes": higher = más oyentes, lower = menos oyentes
      // En "¿Cuál salió antes?": higher = más reciente (año >=), lower = salió antes (año <=)
      const isCorrect =
        choice === "higher"
          ? rightItem.value >= leftItem.value
          : rightItem.value <= leftItem.value;

      setPhase("revealing");
      setLastCorrect(isCorrect);

      const startVal = rightItem.kind === "year" ? 1995 : 0;
      const targetVal = rightItem.value;
      const t0 = performance.now();
      const duration = 680;
      let lastTickStep = -1;

      const step = (now: number) => {
        const p = Math.min(1, (now - t0) / duration);
        const eased = 1 - Math.pow(1 - p, 3);
        const current = startVal + (targetVal - startVal) * eased;
        setDisplayValue(rightItem.kind === "year" ? Math.round(current) : Number(current.toFixed(1)));

        const tickStep = Math.floor(p * 6);
        if (tickStep > lastTickStep && p < 0.96) {
          lastTickStep = tickStep;
          gamesSfx.tick(soundEnabled, p);
        }

        if (p < 1) {
          requestAnimationFrame(step);
        } else {
          setDisplayValue(targetVal);
          if (isCorrect) {
            gamesSfx.correct(soundEnabled);
          } else {
            gamesSfx.wrong(soundEnabled);
          }

          const nextHistory = [...dailyHistory, isCorrect];
          setDailyHistory(nextHistory);
          const nextStreakVal = isCorrect ? streak + 1 : streak;
          if (isCorrect) {
            setStreak(nextStreakVal);
            setStats((prev) => {
              const beat =
                metric === "listeners"
                  ? nextStreakVal > prev.bestStreak
                  : nextStreakVal > prev.bestYearStreak;
              if (beat && scope !== "daily") setNewRecord(true);
              const updated: HlStats = {
                bestStreak:
                  metric === "listeners"
                    ? Math.max(prev.bestStreak, nextStreakVal)
                    : prev.bestStreak,
                bestYearStreak:
                  metric === "year"
                    ? Math.max(prev.bestYearStreak, nextStreakVal)
                    : prev.bestYearStreak,
                totalCorrect: prev.totalCorrect + 1,
              };
              saveStats(updated);
              return updated;
            });
          }

          nextTimerRef.current = window.setTimeout(() => {
            advanceToNextDuel(isCorrect, roundIdx + 1, nextHistory, nextStreakVal);
          }, 1150);
        }
      };

      requestAnimationFrame(step);
    },
    [advanceToNextDuel, dailyHistory, leftItem, metric, phase, rightItem, roundIdx, scope, soundEnabled, streak]
  );

  // Atajos de teclado (Flecha arriba / Flecha abajo)
  useEffect(() => {
    if (!scope || phase !== "choosing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        handleGuess("higher");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        handleGuess("lower");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleGuess, phase, scope]);

  const shareText = useMemo(() => {
    if (scope === "daily") {
      const strip = dailyHistory.map((ok) => (ok ? "🟢" : "🔴")).join("");
      return `⬆️⬇️ Higher or Lower · Diario ${getMadridDayKey()}\n${streak}/${DAILY_ROUNDS} aciertos\n${strip}`;
    }
    return `⬆️⬇️ Higher or Lower · MonchiHub\n${scopeLabel}\nRacha: ${streak} aciertos seguidos 🔥`;
  }, [dailyHistory, scope, scopeLabel, streak]);

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  // ============================================================================
  // LOBBY
  // ============================================================================
  if (!scope) {
    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[960px] space-y-6 px-4 pt-3 pb-16 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/juegos"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Juegos
          </Link>

          <button
            type="button"
            onClick={toggleSound}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 text-[12px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? "Sonido" : "Silencio"}</span>
          </button>
        </div>

        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CatMascot variant="dj_mesa" size={62} className="shrink-0" />
            <div>
              <div className="yt-eyebrow">MonchiHub · Duelo Musical</div>
              <h1 className="yt-h1 mt-0.5">Higher or Lower</h1>
              <p className="yt-sub mt-1">
                Solo artistas y discos que conoces de verdad. Acierta quién tiene más oyentes o qué disco salió antes.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Trophy className="h-3.5 w-3.5 text-white" />
              <span className="text-[var(--label-2)]">Récord</span>
              <strong className="text-white">{stats.bestStreak}</strong>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Disc3 className="h-3.5 w-3.5 text-[var(--ok)]" />
              <span className="text-[var(--label-2)]">Años</span>
              <strong className="text-white">{stats.bestYearStreak}</strong>
            </div>
          </div>
        </header>

        {/* Selector de escena */}
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
          <div className="yt-group-label mb-3">
            <span>Elige qué música quieres que salga</span>
            <span className="yt-hint">Sin nombres imposibles</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {HIGHER_LOWER_PACKS.map((p) => {
              const active = pack === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPack(p.id)}
                  className={`rounded-[16px] border px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--surface)] text-white hover:border-[var(--border-hi)]"
                  }`}
                >
                  <span className="block text-[13.5px] font-[700]">{p.label}</span>
                  <span
                    className={`mt-0.5 block text-[11px] ${
                      active ? "text-black/65" : "text-[var(--label-3)]"
                    }`}
                  >
                    {p.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Modos principales */}
        <section className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {/* Reto Diario */}
          <button
            type="button"
            onClick={() => startGame("daily", "listeners")}
            className="group flex min-h-[168px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white">
                <Calendar className="h-3 w-3" />
                Diario · {DAILY_ROUNDS} duelos
              </span>
              {todayDaily ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ok)]">
                  <Check className="h-3 w-3" />
                  {todayDaily.score}/{todayDaily.total}
                </span>
              ) : (
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                  Hoy
                </span>
              )}
            </div>
            <div>
              <h2 className="text-[19px] font-[740] text-white">Reto Diario</h2>
              <p className="mt-1 text-[13px] text-[var(--label-2)]">
                Los mismos 10 duelos de oyentes mensuales para todo MonchiHub hoy.
              </p>
            </div>
          </button>

          {/* Ilimitado Oyentes */}
          <button
            type="button"
            onClick={() => startGame("infinite", "listeners")}
            className="group flex min-h-[168px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white">
                <Users className="h-3 w-3" />
                Oyentes Spotify
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <div>
              <h2 className="text-[19px] font-[740] text-white">Racha de Artistas</h2>
              <p className="mt-1 text-[13px] text-[var(--label-2)]">
                ¿Quién tiene más oyentes mensuales? Empieza fácil y se va apretando.
              </p>
            </div>
          </button>

          {/* Ilimitado ¿Cuál salió antes? */}
          <button
            type="button"
            onClick={() => startGame("infinite", "year")}
            className="group flex min-h-[168px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white">
                <InfinityIcon className="h-3 w-3" />
                Discos icónicos
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-white transition-colors group-hover:bg-white group-hover:text-black">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <div>
              <h2 className="text-[19px] font-[740] text-white">¿Cuál salió antes?</h2>
              <p className="mt-1 text-[13px] text-[var(--label-2)]">
                Enfrenta discos míticos y acierta si salió antes o después.
              </p>
            </div>
          </button>
        </section>

        {/* Jugar con tu propia playlist de Spotify */}
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-[16px] font-[700] text-white">
                <Link2 className="h-4 w-4 text-[var(--ok)]" />
                Juega con tu Playlist de Spotify
              </h2>
              <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
                Pega el enlace de cualquier playlist pública y jugamos a «¿Cuál salió antes?» solo con tus temas.
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              value={spotifyUrl}
              onChange={(e) => {
                setSpotifyUrl(e.target.value);
                if (spotifyError) setSpotifyError(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void handleStartSpotify()}
              placeholder="https://open.spotify.com/playlist/..."
              className="flex-1 rounded-[14px] border border-[var(--border)] bg-[var(--fill)] px-3.5 py-2.5 text-[14px] text-white outline-none placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)]"
            />
            <button
              type="button"
              onClick={() => void handleStartSpotify()}
              disabled={spotifyLoading || !spotifyUrl.trim()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-white px-5 text-[13.5px] font-[700] text-black disabled:opacity-35"
            >
              {spotifyLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              Jugar con mi playlist
            </button>
          </div>
          {spotifyError && <p className="mt-2 text-[12.5px] text-[var(--err)]">{spotifyError}</p>}
        </section>
      </main>
    );
  }

  // ============================================================================
  // PANTALLA FINAL
  // ============================================================================
  if (phase === "over") {
    const endMascot: MascotVariant =
      newRecord || streak >= 7 ? "feliz_caotico" : streak >= 4 ? "picaro" : "cansado";

    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[680px] space-y-5 px-4 pt-4 pb-20 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setScope(null)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Modos
          </button>
          <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11px] text-[var(--label-2)]">
            {scopeLabel}
          </span>
        </div>

        <section className="rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-6 text-center sm:p-8">
          <div className="flex justify-center">
            <CatMascot variant={endMascot} size={84} />
          </div>

          <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--label-3)]">
            {scope === "daily" ? "Resultado del Reto Diario" : "Racha conseguida"}
          </p>
          <h1 className="mt-1 font-mono text-[52px] font-[820] leading-none text-white tabular-nums">
            {scope === "daily" ? `${streak}/${DAILY_ROUNDS}` : streak}
          </h1>

          {newRecord && (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 font-mono text-[11px] font-bold uppercase text-black">
              <Crown className="h-3.5 w-3.5" />
              Nuevo récord personal
            </div>
          )}

          {scope === "daily" && dailyHistory.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {dailyHistory.map((ok, idx) => (
                <span
                  key={idx}
                  className={`h-3 w-6 rounded-full ${ok ? "bg-[var(--ok)]" : "bg-[var(--err)]"}`}
                />
              ))}
            </div>
          )}

          {scope !== "daily" && leftItem && rightItem && (
            <div className="mt-5 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[13px] text-[var(--label-2)]">
              <strong className="text-white">{rightItem.title}</strong> tiene{" "}
              <strong className="font-mono text-white">
                {formatMetric(rightItem.value, rightItem.kind)}
                {rightItem.kind === "listeners" ? " oyentes" : ""}
              </strong>{" "}
              frente a <strong className="text-white">{leftItem.title}</strong> (
              <span className="font-mono text-white">
                {formatMetric(leftItem.value, leftItem.kind)}
              </span>
              ).
            </div>
          )}

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14px] font-[700] text-black hover:bg-[var(--accent-hover)]"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copiado" : "Compartir resultado"}
            </button>

            {scope !== "daily" && (
              <button
                type="button"
                onClick={() => startGame(scope, metric, scope === "spotify" ? pool : undefined, scopeLabel)}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill)] px-5 text-[14px] font-[650] text-white hover:border-[var(--border-hi)]"
              >
                <RotateCcw className="h-4 w-4" />
                Otra vez
              </button>
            )}

            <button
              type="button"
              onClick={() => setScope(null)}
              className="inline-flex min-h-[46px] items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 text-[14px] font-semibold text-[var(--label-2)] hover:text-white"
            >
              Modos
            </button>
          </div>
        </section>
      </main>
    );
  }

  // ============================================================================
  // PARTIDA ACTIVA
  // ============================================================================
  const reactionCat: MascotVariant =
    phase === "revealing"
      ? lastCorrect
        ? streak >= 4
          ? "feliz_caotico"
          : "picaro"
        : "llorando"
      : streak >= 5
      ? "dj_mesa"
      : "idle";

  const isYear = metric === "year";

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[860px] flex-col gap-4 px-4 pt-2 pb-24 sm:px-6">
      {/* Barra superior */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setScope(null)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Modos
          </button>
          <span className="hidden rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11px] text-[var(--label-2)] sm:inline-flex">
            {scopeLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[12px] tabular-nums">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
            <Flame className="h-3.5 w-3.5 text-[var(--warn)]" />
            <span className="text-[var(--label-2)]">{scope === "daily" ? "Duelo" : "Racha"}</span>
            <strong className="text-white">
              {scope === "daily" ? `${roundIdx + 1}/${DAILY_ROUNDS}` : streak}
            </strong>
          </div>
          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundEnabled ? "Silenciar" : "Activar sonido"}
            className="flex h-[36px] w-[36px] items-center justify-center rounded-full border border-[var(--border)] bg-[var(--group)] text-[var(--label-2)] hover:text-white"
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Progreso diario */}
      {scope === "daily" && (
        <div className="flex gap-1.5">
          {Array.from({ length: DAILY_ROUNDS }).map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                idx < dailyHistory.length
                  ? dailyHistory[idx]
                    ? "bg-[var(--ok)]"
                    : "bg-[var(--err)]"
                  : idx === roundIdx
                  ? "bg-white"
                  : "bg-[var(--fill)]"
              }`}
            />
          ))}
        </div>
      )}

      {/* Cabecera pregunta + gato reactivo */}
      <div className="flex items-center justify-between gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--group)] px-4 py-3">
        <div className="min-w-0">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--label-3)]">
            {isYear ? "Fecha de lanzamiento" : "Oyentes mensuales en Spotify"}
          </p>
          <h1 className="mt-0.5 text-[18px] font-[760] tracking-[-0.02em] text-white sm:text-[21px]">
            {isYear
              ? `¿«${rightItem?.title}» salió antes o después que «${leftItem?.title}»?`
              : `¿${rightItem?.title} tiene más o menos oyentes que ${leftItem?.title}?`}
          </h1>
        </div>
        <CatMascot variant={reactionCat} size={46} interactive={false} className="shrink-0" />
      </div>

      {/* Arena VS */}
      {leftItem && rightItem && (
        <section className="relative grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Tarjeta A (Referencia conocida) */}
          <article className="flex flex-col justify-between gap-5 rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-5">
            <div className="flex items-center gap-4">
              <DuelArtwork item={leftItem} url={artMap[leftItem.id] ?? null} />
              <div className="min-w-0">
                <span className="font-mono text-[10px] uppercase tracking-[0.07em] text-[var(--label-3)]">
                  Referencia
                </span>
                <h2 className="mt-0.5 truncate text-[22px] font-[800] tracking-[-0.02em] text-white">
                  {leftItem.title}
                </h2>
                <p className="truncate text-[13px] text-[var(--label-2)]">{leftItem.subtitle}</p>
              </div>
            </div>

            <div className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-center">
              <span className="block font-mono text-[10px] uppercase tracking-[0.07em] text-[var(--label-3)]">
                {isYear ? "Año de lanzamiento" : "Oyentes mensuales"}
              </span>
              <span className="mt-1 block font-mono text-[38px] font-[820] leading-none text-white tabular-nums sm:text-[44px]">
                {formatMetric(leftItem.value, leftItem.kind)}
              </span>
              {!isYear && (
                <span className="mt-1 block text-[12px] text-[var(--label-3)]">
                  millones al mes aprox.
                </span>
              )}
            </div>
          </article>

          {/* Tarjeta B (Reto) */}
          <article
            className="flex flex-col justify-between gap-5 rounded-[24px] border bg-[var(--group)] p-5 transition-colors"
            style={{
              borderColor:
                phase === "revealing"
                  ? lastCorrect
                    ? "rgba(143, 214, 164, 0.55)"
                    : "rgba(255, 138, 128, 0.55)"
                  : "var(--border-hi)",
            }}
          >
            <div className="flex items-center gap-4">
              <DuelArtwork item={rightItem} url={artMap[rightItem.id] ?? null} />
              <div className="min-w-0">
                <span className="font-mono text-[10px] uppercase tracking-[0.07em] text-white/70">
                  ¿Más o menos?
                </span>
                <h2 className="mt-0.5 truncate text-[22px] font-[800] tracking-[-0.02em] text-white">
                  {rightItem.title}
                </h2>
                <p className="truncate text-[13px] text-[var(--label-2)]">{rightItem.subtitle}</p>
              </div>
            </div>

            {phase === "choosing" ? (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleGuess("higher")}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full bg-white px-5 text-[15px] font-[740] text-black transition-transform hover:bg-[var(--accent-hover)] active:scale-[0.98]"
                >
                  {isYear ? <ArrowRight className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
                  {isYear ? "Salió después (más nuevo)" : "Más oyentes"}
                </button>
                <button
                  type="button"
                  onClick={() => handleGuess("lower")}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full border border-[var(--border-hi)] bg-[var(--fill)] px-5 text-[15px] font-[700] text-white transition-transform hover:bg-[var(--fill-2)] active:scale-[0.98]"
                >
                  {isYear ? <ArrowLeft className="h-4 w-4" /> : <ArrowDown className="h-4 w-4" />}
                  {isYear ? "Salió antes (más antiguo)" : "Menos oyentes"}
                </button>
              </div>
            ) : (
              <div
                className="rounded-[18px] border px-4 py-4 text-center"
                style={{
                  borderColor: lastCorrect
                    ? "rgba(143, 214, 164, 0.45)"
                    : "rgba(255, 138, 128, 0.45)",
                  backgroundColor: lastCorrect
                    ? "rgba(143, 214, 164, 0.10)"
                    : "rgba(255, 138, 128, 0.10)",
                }}
              >
                <span
                  className="block font-mono text-[10.5px] font-bold uppercase tracking-[0.07em]"
                  style={{ color: lastCorrect ? "var(--ok)" : "var(--err)" }}
                >
                  {lastCorrect ? "¡Acierto! Seguimos" : "Fallaste"}
                </span>
                <span className="mt-1 block font-mono text-[38px] font-[820] leading-none text-white tabular-nums sm:text-[44px]">
                  {formatMetric(displayValue, rightItem.kind)}
                </span>
                <span className="mt-1 block text-[12px] text-[var(--label-2)]">
                  {isYear ? "año de salida" : "millones al mes aprox."}
                </span>
              </div>
            )}
          </article>
        </section>
      )}
    </main>
  );
}
