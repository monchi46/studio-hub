import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Copy,
  Eye,
  Flame,
  Infinity as InfinityIcon,
  Lightbulb,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Search,
  SkipForward,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CatMascot, type MascotVariant } from "../../core/ui";
import { startSpotifySession, type SongPopTrack } from "../songpop/songpopApi";
import {
  COVER_BANK,
  COVER_PACKS,
  getDailyCover,
  matchCoverGuess,
  type CoverItem,
  type CoverPack,
} from "./coverBank";
import {
  gamesSfx,
  getMadridDayKey,
  loadGamesSoundEnabled,
  normalizeMusicText,
  resolveAlbumCoverUrl,
  saveGamesSoundEnabled,
  shuffleWithRng,
} from "./gamesShared";

const MAX_ATTEMPTS = 6;
// Resolución en píxeles de la portada según el intento (1 -> súper pixelada, 6 -> bastante clara)
const PIXEL_LEVELS = [8, 13, 21, 34, 54, 88] as const;

interface CoverGuessLog {
  text: string;
  kind: "exact" | "same_artist" | "miss" | "skip";
}

interface CoverStats {
  won: number;
  played: number;
  streak: number;
  bestStreak: number;
}

interface DailyCoverSave {
  dayKey: string;
  won: boolean;
  attempts: number;
  coverId: string;
  log: CoverGuessLog[];
}

const STATS_KEY = "monchihub-cover-stats-v1";
const DAILY_KEY = "monchihub-cover-daily-v1";

function loadStats(): CoverStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { won: 0, played: 0, streak: 0, bestStreak: 0 };
    const p = JSON.parse(raw);
    return {
      won: Number(p.won) || 0,
      played: Number(p.played) || 0,
      streak: Number(p.streak) || 0,
      bestStreak: Number(p.bestStreak) || 0,
    };
  } catch {
    return { won: 0, played: 0, streak: 0, bestStreak: 0 };
  }
}

function saveStats(s: CoverStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function loadTodayDaily(): DailyCoverSave | null {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as DailyCoverSave;
    return p.dayKey === getMadridDayKey() ? p : null;
  } catch {
    return null;
  }
}

function saveTodayDaily(rec: DailyCoverSave): void {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(rec));
  } catch {
    /* ignore */
  }
}

function getArtistInitials(artist: string): string {
  return artist
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]?.toUpperCase() ?? ""}.`)
    .join(" ");
}

function tracksToCoverPool(tracks: SongPopTrack[]): CoverItem[] {
  const seen = new Set<string>();
  const out: CoverItem[] = [];
  for (const t of tracks) {
    if (!t.cover_url) continue;
    const albumName = (t.album || t.short_title || t.title).trim();
    const key = `${normalizeMusicText(t.artist)}::${normalizeMusicText(albumName)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `sp-${t.id}`,
      album: albumName,
      artist: t.artist,
      year: t.release_year || 2023,
      genre: "Tu playlist de Spotify",
      pack: "all" as Exclude<CoverPack, "all">,
      colors: ["#262629", "#8fd6a4"],
      coverUrl: t.cover_url,
    });
  }
  return out;
}

/**
 * Lienzo pixelado progresivo:
 * Dibuja la portada oficial en un canvas diminuto (8x8 -> 88x88) y la reescala
 * con imageSmoothingEnabled=false para lograr pixelado nítido sin errores CORS.
 * Si la imagen tarda o falla sin red, dibuja una composición geométrica con los colores del disco.
 */
function PixelatedCoverCanvas({
  cover,
  imageUrl,
  pixelGrid,
  revealed,
}: {
  cover: CoverItem;
  imageUrl: string | null;
  pixelGrid: number;
  revealed: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    setLoadedImg(null);
    if (!imageUrl) return;
    let active = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (active) setLoadedImg(img);
    };
    img.onerror = () => {
      if (active) setLoadedImg(null);
    };
    img.src = imageUrl;
    return () => {
      active = false;
    };
  }, [imageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = 320;
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);

    if (loadedImg) {
      if (revealed) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(loadedImg, 0, 0, size, size);
      } else {
        const off = document.createElement("canvas");
        off.width = pixelGrid;
        off.height = pixelGrid;
        const octx = off.getContext("2d");
        if (octx) {
          octx.imageSmoothingEnabled = true;
          octx.drawImage(loadedImg, 0, 0, pixelGrid, pixelGrid);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(off, 0, 0, pixelGrid, pixelGrid, 0, 0, size, size);
        }
      }
      return;
    }

    // Respaldo estilizado determinista si no hay conexión
    const [c1, c2] = cover.colors;
    const off = document.createElement("canvas");
    const grid = revealed ? 64 : pixelGrid;
    off.width = grid;
    off.height = grid;
    const octx = off.getContext("2d");
    if (octx) {
      const grad = octx.createLinearGradient(0, 0, grid, grid);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      octx.fillStyle = grad;
      octx.fillRect(0, 0, grid, grid);
      octx.fillStyle = "rgba(255,255,255,0.16)";
      octx.beginPath();
      octx.arc(grid * 0.5, grid * 0.5, grid * 0.28, 0, Math.PI * 2);
      octx.fill();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, 0, 0, grid, grid, 0, 0, size, size);
    }
  }, [cover, loadedImg, pixelGrid, revealed]);

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[290px] overflow-hidden rounded-[20px] border border-[var(--border-hi)] bg-[#0b0b0d] sm:max-w-[320px]">
      <canvas ref={canvasRef} className="h-full w-full block" />
      {!revealed && (
        <span className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-full border border-white/15 bg-black/75 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white/85 backdrop-blur-sm">
          {pixelGrid}×{pixelGrid} px
        </span>
      )}
    </div>
  );
}

export default function CoverGuessPage() {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadGamesSoundEnabled());
  const [stats, setStats] = useState<CoverStats>(() => loadStats());
  const [todayDaily, setTodayDaily] = useState<DailyCoverSave | null>(() => loadTodayDaily());

  // Lobby config
  const [pack, setPack] = useState<CoverPack>("all");
  const [spotifyUrl, setSpotifyUrl] = useState("");
  const [spotifyLoading, setSpotifyLoading] = useState(false);
  const [spotifyError, setSpotifyError] = useState<string | null>(null);

  // Active game state
  const [mode, setMode] = useState<"daily" | "infinite" | "spotify" | null>(null);
  const [modeLabel, setModeLabel] = useState("");
  const [deck, setDeck] = useState<CoverItem[]>([]);
  const [deckIdx, setDeckIdx] = useState(0);
  const [target, setTarget] = useState<CoverItem | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [log, setLog] = useState<CoverGuessLog[]>([]);
  const [status, setStatus] = useState<"playing" | "won" | "lost">("playing");
  const [copied, setCopied] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveGamesSoundEnabled(next);
      return next;
    });
  };

  // Cargar URL HD de la portada actual
  useEffect(() => {
    if (!target) {
      setCoverUrl(null);
      return;
    }
    if (target.coverUrl) {
      setCoverUrl(target.coverUrl);
      return;
    }
    let active = true;
    setCoverUrl(null);
    void resolveAlbumCoverUrl(target.album, target.artist).then((url) => {
      if (active) setCoverUrl(url);
    });
    return () => {
      active = false;
    };
  }, [target]);

  const startSession = useCallback(
    (nextMode: "daily" | "infinite" | "spotify", customDeck?: CoverItem[], customLabel?: string) => {
      if (nextMode === "daily") {
        const dailyItem = getDailyCover();
        setMode("daily");
        setModeLabel(`Reto Diario · ${getMadridDayKey()}`);
        setDeck(COVER_BANK);
        setDeckIdx(0);
        setTarget(dailyItem);
        setQuery("");
        setCopied(false);
        if (todayDaily && todayDaily.coverId === dailyItem.id) {
          setLog(todayDaily.log);
          setStatus(todayDaily.won ? "won" : "lost");
        } else {
          setLog([]);
          setStatus("playing");
        }
        return;
      }

      const pool =
        customDeck ??
        (pack === "all" ? COVER_BANK : COVER_BANK.filter((c) => c.pack === pack));
      const shuffled = shuffleWithRng(pool);
      setMode(nextMode);
      setModeLabel(
        customLabel ??
          `Ilimitado · ${COVER_PACKS.find((p) => p.id === pack)?.label ?? "Mix"}`
      );
      setDeck(shuffled);
      setDeckIdx(0);
      setTarget(shuffled[0] ?? null);
      setLog([]);
      setQuery("");
      setStatus("playing");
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
      const covers = tracksToCoverPool(res.tracks);
      if (covers.length < 4) {
        setSpotifyError("Esta playlist no tiene suficientes portadas distintas. Prueba otra.");
        return;
      }
      startSession("spotify", covers, `Spotify · ${res.playlist?.name || res.label}`);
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

  const searchCatalog = useMemo(() => {
    if (mode === "spotify") return deck;
    return COVER_BANK;
  }, [deck, mode]);

  const suggestions = useMemo(() => {
    const norm = normalizeMusicText(query);
    if (!norm || status !== "playing") return [];
    return searchCatalog
      .filter((item) => {
        const hay = normalizeMusicText(
          `${item.album} ${item.artist} ${(item.aliases ?? []).join(" ")}`
        );
        return hay.includes(norm);
      })
      .slice(0, 7);
  }, [query, searchCatalog, status]);

  const finalizeRound = useCallback(
    (won: boolean, nextLog: CoverGuessLog[]) => {
      setStatus(won ? "won" : "lost");
      if (won) gamesSfx.win(soundEnabled);
      else gamesSfx.wrong(soundEnabled);

      setStats((prev) => {
        const nextStreak = won ? prev.streak + 1 : 0;
        const next: CoverStats = {
          won: prev.won + (won ? 1 : 0),
          played: prev.played + 1,
          streak: nextStreak,
          bestStreak: Math.max(prev.bestStreak, nextStreak),
        };
        saveStats(next);
        return next;
      });

      if (mode === "daily" && target) {
        const rec: DailyCoverSave = {
          dayKey: getMadridDayKey(),
          won,
          attempts: nextLog.length,
          coverId: target.id,
          log: nextLog,
        };
        saveTodayDaily(rec);
        setTodayDaily(rec);
      }
    },
    [mode, soundEnabled, target]
  );

  const submitGuessText = useCallback(
    (raw: string) => {
      if (!target || status !== "playing") return;
      const clean = raw.trim();
      if (!clean) return;

      const res = matchCoverGuess(clean, target, searchCatalog);
      const displayLabel = res.matchedItem
        ? `${res.matchedItem.album} — ${res.matchedItem.artist}`
        : clean;
      const entry: CoverGuessLog = { text: displayLabel, kind: res.kind };
      const nextLog = [...log, entry];
      setLog(nextLog);
      setQuery("");

      if (res.kind === "exact") {
        finalizeRound(true, nextLog);
      } else {
        if (res.kind === "same_artist") gamesSfx.hint(soundEnabled);
        else gamesSfx.wrong(soundEnabled);
        if (nextLog.length >= MAX_ATTEMPTS) {
          finalizeRound(false, nextLog);
        }
      }
    },
    [finalizeRound, log, searchCatalog, soundEnabled, status, target]
  );

  const handleSkipFocus = () => {
    if (!target || status !== "playing") return;
    const nextLog: CoverGuessLog[] = [...log, { text: "Más nitidez (+pista)", kind: "skip" }];
    setLog(nextLog);
    setQuery("");
    gamesSfx.tick(soundEnabled, nextLog.length / MAX_ATTEMPTS);
    if (nextLog.length >= MAX_ATTEMPTS) {
      finalizeRound(false, nextLog);
    }
  };

  const handleNextCover = () => {
    if (!deck.length) return;
    const nextIdx = deckIdx + 1;
    if (nextIdx >= deck.length) {
      const reshuffled = shuffleWithRng(deck);
      setDeck(reshuffled);
      setDeckIdx(0);
      setTarget(reshuffled[0]);
    } else {
      setDeckIdx(nextIdx);
      setTarget(deck[nextIdx]);
    }
    setLog([]);
    setQuery("");
    setStatus("playing");
    setCopied(false);
    window.setTimeout(() => inputRef.current?.focus(), 60);
  };

  const handleCopyShare = async () => {
    if (!target) return;
    const squares = Array.from({ length: MAX_ATTEMPTS }, (_, idx) => {
      const e = log[idx];
      if (!e) return "⬛";
      if (e.kind === "exact") return "🟩";
      if (e.kind === "same_artist") return "🟨";
      if (e.kind === "skip") return "⬜";
      return "🟥";
    }).join("");
    const text = `🖼️ Adivina la Portada · MonchiHub\n${
      mode === "daily" ? `Diario ${getMadridDayKey()}` : modeLabel
    } · ${status === "won" ? `${log.length}/${MAX_ATTEMPTS}` : `X/${MAX_ATTEMPTS}`}\n${squares}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  // ============================================================================
  // LOBBY
  // ============================================================================
  if (!mode || !target) {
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
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 text-[12px] font-medium text-[var(--label-2)] hover:text-white"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? "Sonido" : "Silencio"}</span>
          </button>
        </div>

        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CatMascot variant="camara" size={62} className="shrink-0" />
            <div>
              <div className="yt-eyebrow">MonchiHub · Portadas Icónicas</div>
              <h1 className="yt-h1 mt-0.5">Adivina la Portada</h1>
              <p className="yt-sub mt-1">
                La portada empieza súper pixelada y con cada fallo o salto se enfoca un poco más y te da una pista nueva.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Trophy className="h-3.5 w-3.5 text-white" />
              <span className="text-[var(--label-2)]">Acertadas</span>
              <strong className="text-white">{stats.won}</strong>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Flame className="h-3.5 w-3.5 text-[var(--warn)]" />
              <span className="text-[var(--label-2)]">Mejor racha</span>
              <strong className="text-white">{stats.bestStreak}</strong>
            </div>
          </div>
        </header>

        {/* Selector de pack */}
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
          <div className="yt-group-label mb-2.5">
            <span>Pack de portadas</span>
            <span className="yt-hint">{COVER_BANK.length} discos míticos</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {COVER_PACKS.map((p) => {
              const active = pack === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPack(p.id)}
                  className={`rounded-[16px] border px-3.5 py-3 text-left transition-colors ${
                    active
                      ? "border-white bg-white text-black"
                      : "border-[var(--border)] bg-[var(--surface)] text-white hover:border-[var(--border-hi)]"
                  }`}
                >
                  <span className="block text-[14px] font-[700]">{p.label}</span>
                  <span
                    className={`mt-0.5 block text-[11.5px] ${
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

        {/* Diario + Ilimitado */}
        <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <button
            type="button"
            onClick={() => startSession("daily")}
            className="group flex min-h-[156px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <Calendar className="h-3.5 w-3.5" />
                Portada del Día
              </span>
              {todayDaily ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ok)]">
                  <Check className="h-3 w-3" />
                  {todayDaily.won ? `${todayDaily.attempts}/${MAX_ATTEMPTS}` : "Jugada"}
                </span>
              ) : (
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                  Disponible
                </span>
              )}
            </div>
            <div>
              <h2 className="text-[20px] font-[740] text-white">Reto Diario</h2>
              <p className="mt-1 text-[13.5px] text-[var(--label-2)]">
                La misma portada pixelada para todo MonchiHub hoy. ¿En cuántos intentos la sacas?
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => startSession("infinite")}
            className="group flex min-h-[156px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <InfinityIcon className="h-3.5 w-3.5" />
                Sin límite · {COVER_PACKS.find((p) => p.id === pack)?.label}
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <div>
              <h2 className="text-[20px] font-[740] text-white">Modo Ilimitado</h2>
              <p className="mt-1 text-[13.5px] text-[var(--label-2)]">
                Encadena portadas icónicas sin parar y construye tu mejor racha.
              </p>
            </div>
          </button>
        </section>

        {/* Jugar con tu playlist de Spotify */}
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
          <h2 className="flex items-center gap-2 text-[16px] font-[700] text-white">
            <Link2 className="h-4 w-4 text-[var(--ok)]" />
            Juega con las portadas de tu Playlist de Spotify
          </h2>
          <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
            Pega una playlist pública de Spotify y adivina las portadas de los discos que tú escuchas.
          </p>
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
              Cargar portadas
            </button>
          </div>
          {spotifyError && <p className="mt-2 text-[12.5px] text-[var(--err)]">{spotifyError}</p>}
        </section>
      </main>
    );
  }

  // ============================================================================
  // PARTIDA ACTIVA Y RESULTADO
  // ============================================================================
  const attemptIdx = Math.min(log.length, MAX_ATTEMPTS - 1);
  const pixelGrid = PIXEL_LEVELS[attemptIdx];
  const revealed = status !== "playing";

  const unlockedHints: Array<{ label: string; value: string }> = [];
  if (log.length >= 1 || revealed) unlockedHints.push({ label: "Año", value: String(target.year) });
  if (log.length >= 2 || revealed) unlockedHints.push({ label: "Escena", value: target.genre });
  if (log.length >= 3 && log.length < 4 && !revealed) {
    unlockedHints.push({ label: "Iniciales", value: getArtistInitials(target.artist) });
  }
  if (log.length >= 4 || revealed) unlockedHints.push({ label: "Artista", value: target.artist });
  if (log.length >= 5 && !revealed) {
    const words = target.album.trim().split(/\s+/).length;
    unlockedHints.push({
      label: "Título",
      value: `${words} ${words === 1 ? "palabra" : "palabras"} · Empieza por «${target.album[0]?.toUpperCase()}»`,
    });
  }

  const lastEntry = log[log.length - 1];
  const catVariant: MascotVariant =
    status === "won"
      ? log.length <= 2
        ? "feliz_caotico"
        : "picaro"
      : status === "lost"
      ? "llorando"
      : lastEntry?.kind === "same_artist"
      ? "sorprendido"
      : lastEntry?.kind === "miss"
      ? "error"
      : "camara";

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[700px] flex-col gap-4 px-4 pt-2 pb-24 sm:px-6">
      {/* Barra superior */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode(null)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Modos
          </button>
          <span className="hidden rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11px] text-[var(--label-2)] sm:inline-flex">
            {modeLabel}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5 font-mono text-[11.5px] text-[var(--label-2)] tabular-nums">
            Intento <strong className="text-white">{Math.min(log.length + (revealed ? 0 : 1), MAX_ATTEMPTS)}/{MAX_ATTEMPTS}</strong>
          </span>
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

      {/* Tarjeta principal con la portada pixelada */}
      <section className="rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CatMascot variant={catVariant} size={42} interactive={false} />
            <div>
              <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--label-3)]">
                {revealed ? "Portada desvelada" : "Enfoque progresivo"}
              </p>
              <p className="text-[13.5px] font-semibold text-white">
                {status === "won"
                  ? `¡Clavada en el intento ${log.length}!`
                  : status === "lost"
                  ? "Se acabaron los intentos"
                  : lastEntry?.kind === "same_artist"
                  ? "¡Mismo artista! Pero es otro disco suyo"
                  : "¿De qué disco es esta portada?"}
              </p>
            </div>
          </div>

          {/* Barra de 6 intentos */}
          <div className="flex gap-1">
            {Array.from({ length: MAX_ATTEMPTS }).map((_, idx) => {
              const e = log[idx];
              const color = !e
                ? idx === log.length && !revealed
                  ? "bg-white/60"
                  : "bg-[var(--fill)]"
                : e.kind === "exact"
                ? "bg-[var(--ok)]"
                : e.kind === "same_artist"
                ? "bg-[var(--warn)]"
                : e.kind === "skip"
                ? "bg-white/30"
                : "bg-[var(--err)]";
              return <span key={idx} className={`h-2 w-4 rounded-full ${color}`} />;
            })}
          </div>
        </div>

        {/* Portada pixelada -> HD */}
        <PixelatedCoverCanvas
          cover={target}
          imageUrl={coverUrl}
          pixelGrid={pixelGrid}
          revealed={revealed}
        />

        {/* Pistas desbloqueadas */}
        {unlockedHints.length > 0 && (
          <div className="mt-3.5 flex flex-wrap justify-center gap-1.5">
            {unlockedHints.map((h) => (
              <span
                key={h.label}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 font-mono text-[11px] text-[var(--label-2)]"
              >
                <Lightbulb className="h-3 w-3 text-[var(--warn)]" />
                <span className="text-[var(--label-3)]">{h.label}:</span>
                <strong className="text-white">{h.value}</strong>
              </span>
            ))}
          </div>
        )}

        {/* Desvelado */}
        {revealed && (
          <div className="mt-4 rounded-[18px] border border-[var(--border-hi)] bg-[var(--surface)] p-4 text-center">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 font-mono text-[10.5px] font-bold uppercase"
              style={{
                color: status === "won" ? "var(--ok)" : "var(--err)",
                backgroundColor:
                  status === "won" ? "rgba(143,214,164,0.14)" : "rgba(255,138,128,0.14)",
              }}
            >
              <Sparkles className="h-3 w-3" />
              {status === "won" ? "¡Acertaste!" : "Era este disco"}
            </span>
            <h2 className="mt-2 text-[22px] font-[800] text-white">{target.album}</h2>
            <p className="text-[14px] text-[var(--label-2)]">
              {target.artist} · {target.year}
            </p>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={handleCopyShare}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14px] font-[700] text-black hover:bg-[var(--accent-hover)]"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copiado" : "Compartir"}
              </button>
              {mode !== "daily" ? (
                <button
                  type="button"
                  onClick={handleNextCover}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill)] px-5 text-[14px] font-[650] text-white hover:border-[var(--border-hi)]"
                >
                  Siguiente portada
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startSession("infinite")}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill)] px-5 text-[14px] font-[650] text-white hover:border-[var(--border-hi)]"
                >
                  <RotateCcw className="h-4 w-4" />
                  Jugar Ilimitado
                </button>
              )}
            </div>
          </div>
        )}

        {/* Buscador y botones durante la partida */}
        {!revealed && (
          <div className="mt-4 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-3)]" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (suggestions.length > 0) {
                      submitGuessText(`${suggestions[0].album} ${suggestions[0].artist}`);
                    } else {
                      submitGuessText(query);
                    }
                  }
                }}
                placeholder="Escribe el álbum o artista…"
                autoComplete="off"
                className="w-full rounded-[14px] border border-[var(--border)] bg-[var(--fill)] py-3 pr-4 pl-10 text-[15px] text-white outline-none placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)]"
              />
              {suggestions.length > 0 && (
                <div className="mt-1.5 max-h-[200px] overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-1">
                  {suggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => submitGuessText(`${item.album} ${item.artist}`)}
                      className="flex w-full items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-left text-[13.5px] text-white hover:bg-[var(--fill)]"
                    >
                      <span className="truncate font-semibold">{item.album}</span>
                      <span className="shrink-0 font-mono text-[11px] text-[var(--label-3)]">
                        {item.artist}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => submitGuessText(query)}
                disabled={!query.trim()}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14.5px] font-[700] text-black disabled:opacity-35"
              >
                Comprobar
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleSkipFocus}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-[13px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
              >
                <Eye className="h-4 w-4" />
                Enfocar más (+pista)
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Historial de intentos */}
        {log.length > 0 && (
          <ul className="mt-4 space-y-1.5 border-t border-[var(--separator)] pt-3">
            {log.map((entry, idx) => (
              <li
                key={idx}
                className="flex items-center justify-between rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px]"
              >
                <span className="truncate text-white">
                  <span className="mr-2 font-mono text-[11px] text-[var(--label-3)]">
                    #{idx + 1}
                  </span>
                  {entry.text}
                </span>
                <span
                  className="shrink-0 font-mono text-[10.5px] font-bold uppercase"
                  style={{
                    color:
                      entry.kind === "exact"
                        ? "var(--ok)"
                        : entry.kind === "same_artist"
                        ? "var(--warn)"
                        : entry.kind === "skip"
                        ? "var(--label-3)"
                        : "var(--err)",
                  }}
                >
                  {entry.kind === "exact"
                    ? "Acierto"
                    : entry.kind === "same_artist"
                    ? "Mismo artista"
                    : entry.kind === "skip"
                    ? "Pista"
                    : "Fallo"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
