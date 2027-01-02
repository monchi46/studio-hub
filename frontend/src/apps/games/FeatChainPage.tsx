import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Copy,
  Flag,
  Flame,
  GitBranch,
  Infinity as InfinityIcon,
  Lightbulb,
  Music2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CatMascot, type MascotVariant } from "../../core/ui";
import {
  ARTIST_BY_ID,
  FEAT_SCENES,
  buildEasyCandidates,
  findShortestFeatPath,
  getDailyFeatChallenge,
  getEdgeBetween,
  pickFeatChallenge,
  searchFeatArtists,
  type FeatArtist,
  type FeatChallenge,
  type FeatScene,
} from "./featGraph";
import {
  gamesSfx,
  getMadridDayKey,
  loadGamesSoundEnabled,
  saveGamesSoundEnabled,
} from "./gamesShared";

interface FeatStats {
  solved: number;
  streak: number;
  bestStreak: number;
}

interface DailyFeatSave {
  dayKey: string;
  won: boolean;
  steps: number;
  parSteps: number;
  path: string[];
}

const STATS_KEY = "monchihub-feats-stats-v1";
const DAILY_KEY = "monchihub-feats-daily-v1";

function loadStats(): FeatStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { solved: 0, streak: 0, bestStreak: 0 };
    const p = JSON.parse(raw);
    return {
      solved: Number(p.solved) || 0,
      streak: Number(p.streak) || 0,
      bestStreak: Number(p.bestStreak) || 0,
    };
  } catch {
    return { solved: 0, streak: 0, bestStreak: 0 };
  }
}

function saveStats(s: FeatStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function loadTodayDaily(): DailyFeatSave | null {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as DailyFeatSave;
    return p.dayKey === getMadridDayKey() ? p : null;
  } catch {
    return null;
  }
}

function saveTodayDaily(rec: DailyFeatSave): void {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify(rec));
  } catch {
    /* ignore */
  }
}

export default function FeatChainPage() {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadGamesSoundEnabled());
  const [stats, setStats] = useState<FeatStats>(() => loadStats());
  const [todayDaily, setTodayDaily] = useState<DailyFeatSave | null>(() => loadTodayDaily());

  // Lobby config
  const [scene, setScene] = useState<FeatScene>("es_latam");
  const [easyMode, setEasyMode] = useState<boolean>(true);

  // Active game state
  const [mode, setMode] = useState<"daily" | "infinite" | null>(null);
  const [challenge, setChallenge] = useState<FeatChallenge | null>(null);
  const [chain, setChain] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hintText, setHintText] = useState<string | null>(null);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [status, setStatus] = useState<"playing" | "won" | "gave_up">("playing");
  const [copied, setCopied] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveGamesSoundEnabled(next);
      return next;
    });
  };

  const startRound = useCallback(
    (nextMode: "daily" | "infinite", nextScene?: FeatScene) => {
      const activeScene = nextScene ?? scene;
      if (nextMode === "daily" && todayDaily) {
        const dailyChal = getDailyFeatChallenge();
        setMode("daily");
        setChallenge(dailyChal);
        setChain(todayDaily.path);
        setStatus(todayDaily.won ? "won" : "gave_up");
        setQuery("");
        setErrorMsg(null);
        setHintText(null);
        setHintsUsed(0);
        setCopied(false);
        return;
      }

      const prevKey = challenge ? `${challenge.startId}->${challenge.targetId}` : undefined;
      const nextChal =
        nextMode === "daily"
          ? getDailyFeatChallenge()
          : pickFeatChallenge(activeScene, Math.random, prevKey);

      setMode(nextMode);
      setChallenge(nextChal);
      setChain([nextChal.startId]);
      setStatus("playing");
      setQuery("");
      setErrorMsg(null);
      setHintText(null);
      setHintsUsed(0);
      setCopied(false);
    },
    [challenge, scene, todayDaily]
  );

  const currentId = chain[chain.length - 1] ?? null;
  const visitedSet = useMemo(() => new Set(chain), [chain]);

  const suggestions = useMemo(() => {
    if (!challenge || status !== "playing" || !query.trim()) return [];
    return searchFeatArtists(query, challenge.scene, visitedSet);
  }, [challenge, query, status, visitedSet]);

  const easyCandidates = useMemo(() => {
    if (!challenge || !currentId || status !== "playing" || !easyMode) return [];
    return buildEasyCandidates(currentId, challenge.targetId, challenge.scene, visitedSet);
  }, [challenge, currentId, easyMode, status, visitedSet]);

  const handleSelectArtist = useCallback(
    (artist: FeatArtist) => {
      if (!challenge || !currentId || status !== "playing") return;
      if (visitedSet.has(artist.id)) {
        setErrorMsg(`${artist.name} ya está en tu cadena.`);
        return;
      }

      const edge = getEdgeBetween(currentId, artist.id);
      if (!edge) {
        gamesSfx.wrong(soundEnabled);
        setErrorMsg(
          `No hay colaboración directa entre ${ARTIST_BY_ID[currentId]?.name} y ${artist.name}.`
        );
        return;
      }

      const nextChain = [...chain, artist.id];
      setChain(nextChain);
      setQuery("");
      setErrorMsg(null);
      setHintText(null);

      if (artist.id === challenge.targetId) {
        setStatus("won");
        gamesSfx.win(soundEnabled);
        const steps = nextChain.length - 1;
        setStats((prev) => {
          const nextStreak = prev.streak + 1;
          const next: FeatStats = {
            solved: prev.solved + 1,
            streak: nextStreak,
            bestStreak: Math.max(prev.bestStreak, nextStreak),
          };
          saveStats(next);
          return next;
        });
        if (mode === "daily") {
          const rec: DailyFeatSave = {
            dayKey: getMadridDayKey(),
            won: true,
            steps,
            parSteps: challenge.parSteps,
            path: nextChain,
          };
          saveTodayDaily(rec);
          setTodayDaily(rec);
        }
      } else {
        gamesSfx.correct(soundEnabled);
      }
    },
    [chain, challenge, currentId, mode, soundEnabled, status, visitedSet]
  );

  const handleUndo = () => {
    if (chain.length <= 1 || status !== "playing") return;
    setChain((prev) => prev.slice(0, -1));
    setErrorMsg(null);
    setHintText(null);
  };

  const handleHint = () => {
    if (!challenge || !currentId || status !== "playing") return;
    const pathFromHere = findShortestFeatPath(currentId, challenge.targetId, challenge.scene);
    if (!pathFromHere || pathFromHere.length < 2) {
      setHintText("Prueba a deshacer un paso: desde aquí te has alejado del objetivo.");
      return;
    }
    const nextId = pathFromHere[1];
    const nextArtist = ARTIST_BY_ID[nextId];
    const edge = getEdgeBetween(currentId, nextId);
    gamesSfx.hint(soundEnabled);
    setHintsUsed((h) => h + 1);
    if (!hintText && edge) {
      setHintText(
        `Pista de canción: busca con quién sacó ${ARTIST_BY_ID[currentId]?.name} el tema «${edge.song}» (${edge.year}).`
      );
    } else if (nextArtist && edge) {
      setHintText(
        `Siguiente salto óptimo: ${nextArtist.name} (por «${edge.song}»).`
      );
    }
  };

  const handleGiveUp = () => {
    if (!challenge || status !== "playing") return;
    setStatus("gave_up");
    gamesSfx.wrong(soundEnabled);
    setStats((prev) => {
      const next = { ...prev, streak: 0 };
      saveStats(next);
      return next;
    });
    if (mode === "daily") {
      const rec: DailyFeatSave = {
        dayKey: getMadridDayKey(),
        won: false,
        steps: chain.length - 1,
        parSteps: challenge.parSteps,
        path: chain,
      };
      saveTodayDaily(rec);
      setTodayDaily(rec);
    }
  };

  const handleCopyShare = async () => {
    if (!challenge) return;
    const startName = ARTIST_BY_ID[challenge.startId]?.name ?? "";
    const targetName = ARTIST_BY_ID[challenge.targetId]?.name ?? "";
    const steps = chain.length - 1;
    const links = Array.from({ length: Math.max(1, steps) }, () => "🔗").join("");
    const text =
      status === "won"
        ? `🔗 Cadena de Feats · MonchiHub\n${startName} → ${targetName}\nResuelto en ${steps} saltos (óptimo: ${challenge.parSteps})\n${links}`
        : `🔗 Cadena de Feats · MonchiHub\n${startName} → ${targetName}\nNo pude cerrarla hoy 😅`;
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
  if (!mode || !challenge) {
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
            <CatMascot variant="vueltas" size={62} className="shrink-0" />
            <div>
              <div className="yt-eyebrow">MonchiHub · 6 Grados Musicales</div>
              <h1 className="yt-h1 mt-0.5">Cadena de Feats</h1>
              <p className="yt-sub mt-1">
                Conecta dos artistas saltando solo por colaboraciones reales. Todos los retos tienen camino garantizado de 2 a 4 pasos.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Trophy className="h-3.5 w-3.5 text-white" />
              <span className="text-[var(--label-2)]">Resueltas</span>
              <strong className="text-white">{stats.solved}</strong>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Flame className="h-3.5 w-3.5 text-[var(--warn)]" />
              <span className="text-[var(--label-2)]">Racha</span>
              <strong className="text-white">{stats.streak}</strong>
            </div>
          </div>
        </header>

        {/* Configuración rápida: Escena + Modo fácil */}
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5 space-y-4">
          <div>
            <div className="yt-group-label mb-2.5">
              <span>Elige escena</span>
              <span className="yt-hint">Colaboraciones verificadas</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {FEAT_SCENES.map((s) => {
                const active = scene === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setScene(s.id)}
                    className={`rounded-[16px] border px-3.5 py-3 text-left transition-colors ${
                      active
                        ? "border-white bg-white text-black"
                        : "border-[var(--border)] bg-[var(--surface)] text-white hover:border-[var(--border-hi)]"
                    }`}
                  >
                    <span className="block text-[14px] font-[700]">{s.label}</span>
                    <span
                      className={`mt-0.5 block text-[11.5px] ${
                        active ? "text-black/65" : "text-[var(--label-3)]"
                      }`}
                    >
                      {s.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--separator)] pt-3.5">
            <div>
              <p className="text-[14px] font-semibold text-white">Modo fácil con 6 opciones</p>
              <p className="text-[12.5px] text-[var(--label-2)]">
                Te muestra 6 artistas posibles en cada paso (también puedes escribir en el buscador cuando quieras).
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={easyMode}
              onClick={() => setEasyMode((v) => !v)}
              className={`min-h-[36px] rounded-full border px-4 font-mono text-[12px] font-bold transition-colors ${
                easyMode
                  ? "border-white bg-white text-black"
                  : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)]"
              }`}
            >
              {easyMode ? "Activado" : "Solo buscador"}
            </button>
          </div>
        </section>

        {/* Modos: Diario + Ilimitado */}
        <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <button
            type="button"
            onClick={() => startRound("daily")}
            className="group flex min-h-[156px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <Calendar className="h-3.5 w-3.5" />
                Reto Diario · {getMadridDayKey()}
              </span>
              {todayDaily ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ok)]">
                  <Check className="h-3 w-3" />
                  {todayDaily.won ? `${todayDaily.steps} saltos` : "Jugado"}
                </span>
              ) : (
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                  Disponible
                </span>
              )}
            </div>
            <div>
              <h2 className="text-[20px] font-[740] text-white">Cadena del Día</h2>
              <p className="mt-1 text-[13.5px] text-[var(--label-2)]">
                La misma pareja de artistas para todo MonchiHub hoy. Intenta clavarla en el mínimo de saltos.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => startRound("infinite", scene)}
            className="group flex min-h-[156px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <InfinityIcon className="h-3.5 w-3.5" />
                Ilimitado · {FEAT_SCENES.find((s) => s.id === scene)?.label}
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>
            <div>
              <h2 className="text-[20px] font-[740] text-white">Cadena Infinita</h2>
              <p className="mt-1 text-[13.5px] text-[var(--label-2)]">
                Encadena retos uno tras otro en tu escena favorita y sube tu racha.
              </p>
            </div>
          </button>
        </section>
      </main>
    );
  }

  // ============================================================================
  // PARTIDA ACTIVA Y RESULTADO
  // ============================================================================
  const startArtist = ARTIST_BY_ID[challenge.startId];
  const targetArtist = ARTIST_BY_ID[challenge.targetId];
  const currentArtist = currentId ? ARTIST_BY_ID[currentId] : startArtist;
  const stepsTaken = chain.length - 1;

  const moodCat: MascotVariant =
    status === "won"
      ? "feliz_caotico"
      : status === "gave_up"
      ? "cansado"
      : errorMsg
      ? "error"
      : stepsTaken > 0
      ? "picaro"
      : "idle";

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[740px] flex-col gap-4 px-4 pt-2 pb-24 sm:px-6">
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
            {mode === "daily" ? "Reto Diario" : FEAT_SCENES.find((s) => s.id === challenge.scene)?.label}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5 font-mono text-[11.5px] text-[var(--label-2)] tabular-nums">
            Saltos: <strong className="text-white">{stepsTaken}</strong> · Óptimo:{" "}
            <strong className="text-[var(--ok)]">{challenge.parSteps}</strong>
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

      {/* Cabecera de objetivo */}
      <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--label-3)]">
              Conecta por colaboraciones reales
            </p>
            <h1 className="mt-1 flex flex-wrap items-center gap-2 text-[20px] font-[800] tracking-[-0.02em] text-white sm:text-[24px]">
              <span>{startArtist?.name}</span>
              <ArrowRight className="h-5 w-5 text-[var(--label-3)]" />
              <span className="text-[var(--ok)]">{targetArtist?.name}</span>
            </h1>
          </div>
          <CatMascot variant={moodCat} size={48} interactive={false} className="shrink-0" />
        </div>

        {/* Cadena visual paso a paso */}
        <div className="mt-4 space-y-1.5">
          {chain.map((id, idx) => {
            const art = ARTIST_BY_ID[id];
            const prevId = idx > 0 ? chain[idx - 1] : null;
            const edge = prevId ? getEdgeBetween(prevId, id) : null;
            const isTarget = id === challenge.targetId;
            return (
              <div key={`${id}-${idx}`} className="flex flex-col items-center">
                {edge && (
                  <div className="my-1 flex items-center gap-1.5 rounded-full border border-[rgba(143,214,164,0.3)] bg-[rgba(143,214,164,0.1)] px-3 py-0.5 font-mono text-[11px] text-[var(--ok)]">
                    <Music2 className="h-3 w-3" />
                    <span>
                      {edge.song} ({edge.year})
                    </span>
                  </div>
                )}
                <div
                  className={`flex w-full items-center justify-between rounded-[14px] border px-3.5 py-2.5 ${
                    isTarget
                      ? "border-[rgba(143,214,164,0.55)] bg-[rgba(143,214,164,0.12)]"
                      : idx === chain.length - 1
                      ? "border-white/35 bg-[var(--fill)]"
                      : "border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 font-mono text-[11px] font-bold text-white">
                      {idx === 0 ? "A" : isTarget ? "✓" : idx}
                    </span>
                    <div>
                      <span className="text-[14.5px] font-bold text-white">{art?.name}</span>
                      <span className="ml-2 font-mono text-[10.5px] text-[var(--label-3)]">
                        {art?.tag}
                      </span>
                    </div>
                  </div>
                  {idx === chain.length - 1 && status === "playing" && (
                    <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
                      Actual
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          {status === "playing" && (
            <div className="flex flex-col items-center pt-1">
              <ArrowDown className="h-4 w-4 text-[var(--label-3)]" />
              <div className="mt-1 flex w-full items-center justify-between rounded-[14px] border border-dashed border-[var(--border-hi)] bg-[var(--surface)]/60 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[rgba(143,214,164,0.18)] font-mono text-[11px] font-bold text-[var(--ok)]">
                    B
                  </span>
                  <div>
                    <span className="text-[14.5px] font-bold text-[var(--ok)]">
                      {targetArtist?.name}
                    </span>
                    <span className="ml-2 font-mono text-[10.5px] text-[var(--label-3)]">
                      Meta · {targetArtist?.tag}
                    </span>
                  </div>
                </div>
                <GitBranch className="h-4 w-4 text-[var(--label-3)]" />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Controles durante la partida */}
      {status === "playing" && (
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5 space-y-3.5">
          {errorMsg && (
            <p className="rounded-[12px] border border-[rgba(255,138,128,0.35)] bg-[rgba(255,138,128,0.1)] px-3.5 py-2 text-[13px] font-medium text-[var(--err)]">
              {errorMsg}
            </p>
          )}
          {hintText && (
            <p className="rounded-[12px] border border-[rgba(212,184,138,0.35)] bg-[rgba(212,184,138,0.1)] px-3.5 py-2 text-[13px] font-medium text-[var(--warn)]">
              💡 {hintText}
            </p>
          )}

          {/* Buscador con autocompletado */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--label-3)]" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && suggestions.length > 0) {
                  e.preventDefault();
                  handleSelectArtist(suggestions[0]);
                }
              }}
              placeholder={`¿Con quién ha hecho feat ${currentArtist?.name}?`}
              autoComplete="off"
              className="w-full rounded-[14px] border border-[var(--border)] bg-[var(--fill)] py-3 pr-4 pl-10 text-[15px] text-white outline-none placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)]"
            />
            {suggestions.length > 0 && (
              <div className="mt-1.5 max-h-[210px] overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-1">
                {suggestions.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => handleSelectArtist(art)}
                    className="flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[14px] text-white hover:bg-[var(--fill)]"
                  >
                    <span className="font-semibold">{art.name}</span>
                    <span className="font-mono text-[11px] text-[var(--label-3)]">{art.tag}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Sugerencias rápidas en Modo Fácil */}
          {easyMode && easyCandidates.length > 0 && (
            <div>
              <p className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.06em] text-[var(--label-3)]">
                O elige un candidato rápido (hay al menos 1 conexión válida)
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {easyCandidates.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => handleSelectArtist(art)}
                    className="min-h-[42px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--fill)] active:scale-[0.98]"
                  >
                    <span className="block truncate text-[13.5px] font-semibold text-white">
                      {art.name}
                    </span>
                    <span className="block truncate font-mono text-[10px] text-[var(--label-3)]">
                      {art.tag}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Acciones de ayuda */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleUndo}
                disabled={chain.length <= 1}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12.5px] font-semibold text-[var(--label-2)] hover:text-white disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
                Deshacer
              </button>
              <button
                type="button"
                onClick={handleHint}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[rgba(212,184,138,0.35)] bg-[rgba(212,184,138,0.1)] px-3.5 text-[12.5px] font-semibold text-[var(--warn)] hover:bg-[rgba(212,184,138,0.18)]"
              >
                <Lightbulb className="h-3.5 w-3.5" />
                Pista{hintsUsed > 0 ? ` (${hintsUsed})` : ""}
              </button>
            </div>

            <button
              type="button"
              onClick={handleGiveUp}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-[12.5px] font-semibold text-[var(--label-3)] hover:text-[var(--err)]"
            >
              <Flag className="h-3.5 w-3.5" />
              Ver solución
            </button>
          </div>
        </section>
      )}

      {/* Resultado tras ganar o ver solución */}
      {status !== "playing" && (
        <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11px] font-bold uppercase"
                style={{
                  color: status === "won" ? "var(--ok)" : "var(--err)",
                  backgroundColor:
                    status === "won" ? "rgba(143,214,164,0.14)" : "rgba(255,138,128,0.14)",
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {status === "won"
                  ? stepsTaken <= challenge.parSteps
                    ? `¡Cadena perfecta en ${stepsTaken} saltos!`
                    : `¡Conectado en ${stepsTaken} saltos!`
                  : "Camino óptimo desvelado"}
              </span>
              <p className="mt-2 text-[13.5px] text-[var(--label-2)]">
                Ruta más corta posible ({challenge.parSteps} saltos):
              </p>
            </div>
          </div>

          {/* Mostrar la ruta óptima con sus canciones reales */}
          <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-2">
            {challenge.optimalPath.map((id, idx) => {
              const art = ARTIST_BY_ID[id];
              const nextId = challenge.optimalPath[idx + 1];
              const edge = nextId ? getEdgeBetween(id, nextId) : null;
              return (
                <div key={id} className="text-[13.5px]">
                  <strong className="text-white">{art?.name}</strong>
                  {edge && (
                    <span className="ml-2 font-mono text-[11.5px] text-[var(--ok)]">
                      ── «{edge.song}» ({edge.year}) →
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14px] font-[700] text-black hover:bg-[var(--accent-hover)]"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copiado" : "Compartir resultado"}
            </button>
            <button
              type="button"
              onClick={() => startRound("infinite", challenge.scene)}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill)] px-5 text-[14px] font-[650] text-white hover:border-[var(--border-hi)]"
            >
              <RotateCcw className="h-4 w-4" />
              Siguiente cadena
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
