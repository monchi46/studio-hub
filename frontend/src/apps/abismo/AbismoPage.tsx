import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Compass,
  Copy,
  Crown,
  Flame,
  Infinity as InfinityIcon,
  Layers,
  Play,
  RotateCcw,
  SkipForward,
  Sparkles,
  Timer,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { BANK, type Q } from "./bank";
import {
  PLAYER_COLORS,
  RARITY_TIERS,
  abismoSfx,
  buildAbismoShareText,
  evaluateAbismoAnswer,
  formatMetres,
  getMadridDayKey,
  getOceanZone,
  loadAbismoStats,
  loadSoundEnabled,
  loadTodayDailyDive,
  pickQuestions,
  saveAbismoStats,
  saveSoundEnabled,
  saveTodayDailyDive,
  type AbismoMode,
  type AbismoStats,
  type AnswerEvaluation,
  type DailyDiveRecord,
  type RoundRecord,
} from "./abismoEngine";
import { AbyssBackdrop, DiverDepthHud, KrillExplorerMark, RarityRevealCard } from "./AbismoStage";
import "./abismo.css";

const MODE_LABELS: Record<AbismoMode, string> = {
  diario: "Diario",
  ilimitado: "Ilimitado",
  tematico: "Temático",
  contrarreloj: "Contrarreloj",
  fiesta: "Fiesta local",
};

function cleanPrompt(prompt: string): string {
  return prompt.replace(/\.\s*$/, "").trim();
}

export default function AbismoPage() {
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of BANK) {
      counts.set(q.category, (counts.get(q.category) || 0) + 1);
    }
    return [...counts.entries()].map(([name, count]) => ({ name, count }));
  }, []);

  // --- Estado persistente ---
  const [stats, setStats] = useState<AbismoStats>(() => loadAbismoStats());
  const [todayDaily, setTodayDaily] = useState<DailyDiveRecord | null>(() => loadTodayDailyDive());
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => loadSoundEnabled());

  // --- Configuración de lobby ---
  const [mode, setMode] = useState<AbismoMode | null>(null);
  const [selectedCat, setSelectedCat] = useState<string>(() => categories[0]?.name || "Geografía");
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [players, setPlayers] = useState(2);

  // --- Estado de partida ---
  const [questions, setQuestions] = useState<Q[]>([]);
  const [roundIndex, setRoundIndex] = useState(0);
  const [input, setInput] = useState("");
  const [depth, setDepth] = useState(0);
  const [lastDelta, setLastDelta] = useState(0);
  const [deltaNonce, setDeltaNonce] = useState(0);
  const [plunging, setPlunging] = useState(false);
  const [phase, setPhase] = useState<"answering" | "revealing">("answering");
  const [currentEval, setCurrentEval] = useState<AnswerEvaluation | null>(null);
  const [rejectMsg, setRejectMsg] = useState<string | null>(null);
  const [shakeNonce, setShakeNonce] = useState(0);
  const [skipToast, setSkipToast] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState(60);
  const [scores, setScores] = useState<number[]>([]);
  const [records, setRecords] = useState<RoundRecord[]>([]);
  const [done, setDone] = useState(false);
  const [newBestInRun, setNewBestInRun] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const plungeTimerRef = useRef<number | null>(null);
  const skipToastTimerRef = useRef<number | null>(null);
  const seenInfiniteRef = useRef<Set<string>>(new Set());

  const currentQ = questions[roundIndex] ?? null;

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveSoundEnabled(next);
      return next;
    });
  };

  // Limpiar timers al desmontar
  useEffect(() => {
    return () => {
      if (plungeTimerRef.current) window.clearTimeout(plungeTimerRef.current);
      if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    };
  }, []);

  // Scroll arriba al cambiar de vista (lobby / partida / resumen)
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [mode, done]);

  // Enfocar el input al entrar en fase de respuesta
  useEffect(() => {
    if (mode && !done && phase === "answering") {
      const id = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [mode, done, phase, roundIndex]);

  // Reloj de contrarreloj: solo corre mientras el jugador piensa (se pausa en la animación de revelación)
  useEffect(() => {
    if (mode !== "contrarreloj" || done || phase !== "answering" || !questions.length) return;
    const id = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setDone(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [mode, done, phase, questions.length]);

  const triggerPlunge = useCallback(() => {
    setPlunging(true);
    if (plungeTimerRef.current) window.clearTimeout(plungeTimerRef.current);
    plungeTimerRef.current = window.setTimeout(() => setPlunging(false), 1100);
  }, []);

  const finishDive = useCallback(
    (finalDepth: number, finalRecords: RoundRecord[], activeMode: AbismoMode) => {
      setDone(true);
      setPhase("answering");
      setCurrentEval(null);
      setStats((prev) => {
        const next: AbismoStats = {
          ...prev,
          bestDepth: Math.max(prev.bestDepth, finalDepth),
          totalDives: prev.totalDives + 1,
        };
        saveAbismoStats(next);
        return next;
      });
      if (activeMode === "diario" && finalRecords.length > 0) {
        const saved = saveTodayDailyDive(finalDepth, finalRecords);
        setTodayDaily(saved);
      }
    },
    []
  );

  const startDive = useCallback(
    (targetMode: AbismoMode, categoryOverride?: string) => {
      const chosenCat = categoryOverride ?? selectedCat;
      if (targetMode === "diario" && todayDaily) {
        // Abrir directamente el resumen del diario completado hoy
        const restored: RoundRecord[] = todayDaily.records.map((r) => ({
          prompt: r.prompt,
          category: r.category,
          skipped: r.skipped,
          answer: r.answer,
          metres: r.metres,
          tier: r.tierId ? RARITY_TIERS[r.tierId] : undefined,
          commonExample: r.commonExample,
          rarestExample: r.rarestExample,
        }));
        setMode("diario");
        setQuestions([]);
        setDepth(todayDaily.depth);
        setRecords(restored);
        setDone(true);
        setNewBestInRun(false);
        setCopiedShare(false);
        return;
      }

      const qs = pickQuestions(targetMode, chosenCat, players);
      seenInfiniteRef.current = new Set(qs[0] ? [qs[0].prompt] : []);
      setMode(targetMode);
      setQuestions(qs);
      setRoundIndex(0);
      setInput("");
      setDepth(0);
      setLastDelta(0);
      setDeltaNonce(0);
      setPlunging(false);
      setPhase("answering");
      setCurrentEval(null);
      setRejectMsg(null);
      setSkipToast(null);
      setTimeLeft(60);
      setScores(Array(players).fill(0));
      setRecords([]);
      setDone(false);
      setNewBestInRun(false);
      setCopiedShare(false);
    },
    [players, selectedCat, todayDaily]
  );

  const advanceRound = useCallback(() => {
    if (!mode) return;
    setPhase("answering");
    setCurrentEval(null);
    setInput("");
    setRejectMsg(null);

    if (roundIndex + 1 >= questions.length) {
      if (mode === "ilimitado" || mode === "contrarreloj") {
        // Nueva tanda sin repetir inmediatamente las recientes
        const fresh = pickQuestions(mode, selectedCat, players);
        const filtered = fresh.filter((q) => !seenInfiniteRef.current.has(q.prompt));
        const nextBatch = filtered.length >= 10 ? filtered : fresh;
        if (filtered.length < 10) seenInfiniteRef.current.clear();
        if (nextBatch[0]) seenInfiniteRef.current.add(nextBatch[0].prompt);
        setQuestions(nextBatch);
        setRoundIndex(0);
        return;
      }
      finishDive(depth, records, mode);
      return;
    }

    const nextIdx = roundIndex + 1;
    if (questions[nextIdx]) seenInfiniteRef.current.add(questions[nextIdx].prompt);
    setRoundIndex(nextIdx);
  }, [depth, finishDive, mode, players, questions, records, roundIndex, selectedCat]);

  const handleSubmit = () => {
    if (!currentQ || !mode || phase !== "answering") return;
    const raw = input.trim();
    if (!raw) return;

    const evaluation = evaluateAbismoAnswer(raw, currentQ);
    if (!evaluation) {
      setRejectMsg("No aparece en el banco. Prueba otra respuesta o salta.");
      setShakeNonce((n) => n + 1);
      abismoSfx.reject(soundEnabled);
      return;
    }

    const nextDepth = depth + evaluation.metres;
    const playerIdx = mode === "fiesta" ? roundIndex % players : undefined;
    const newRecord: RoundRecord = {
      prompt: currentQ.prompt,
      category: currentQ.category,
      skipped: false,
      playerIndex: playerIdx,
      answer: evaluation.canonicalAnswer,
      metres: evaluation.metres,
      tier: evaluation.tier,
      rarity: evaluation.rarity,
      commonExample: evaluation.commonExample,
      rarestExample: evaluation.rarestExample,
    };

    setRejectMsg(null);
    setSkipToast(null);
    setCurrentEval(evaluation);
    setPhase("revealing");
    setDepth(nextDepth);
    setLastDelta(evaluation.metres);
    setDeltaNonce((n) => n + 1);
    setRecords((prev) => [...prev, newRecord]);
    triggerPlunge();

    if (mode === "fiesta" && playerIdx !== undefined) {
      setScores((prev) => prev.map((v, j) => (j === playerIdx ? v + evaluation.metres : v)));
    }

    setStats((prev) => {
      const beatBest = nextDepth > prev.bestDepth;
      if (beatBest) setNewBestInRun(true);
      const nextStats: AbismoStats = {
        ...prev,
        bestDepth: Math.max(prev.bestDepth, nextDepth),
        totalAnswers: prev.totalAnswers + 1,
        abismalCount: prev.abismalCount + (evaluation.tier.id === "abismal" ? 1 : 0),
        bestAnswerText:
          evaluation.metres >= prev.bestAnswerMetres
            ? evaluation.canonicalAnswer
            : prev.bestAnswerText,
        bestAnswerMetres: Math.max(prev.bestAnswerMetres, evaluation.metres),
      };
      saveAbismoStats(nextStats);
      return nextStats;
    });
  };

  const handleSkip = () => {
    if (!currentQ || !mode || phase !== "answering") return;
    const rarest = currentQ.answers[currentQ.answers.length - 1];
    const common = currentQ.answers[0];
    const playerIdx = mode === "fiesta" ? roundIndex % players : undefined;
    const skippedRecord: RoundRecord = {
      prompt: currentQ.prompt,
      category: currentQ.category,
      skipped: true,
      playerIndex: playerIdx,
      metres: 0,
      commonExample: common,
      rarestExample: rarest,
    };
    const nextRecords = [...records, skippedRecord];
    setRecords(nextRecords);
    setRejectMsg(null);
    setInput("");

    setSkipToast(`Saltada · 💎 Abismal era «${rarest}»`);
    if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    skipToastTimerRef.current = window.setTimeout(() => setSkipToast(null), 3200);

    if (roundIndex + 1 >= questions.length) {
      if (mode === "ilimitado" || mode === "contrarreloj") {
        advanceRound();
      } else {
        finishDive(depth, nextRecords, mode);
      }
      return;
    }
    const nextIdx = roundIndex + 1;
    if (questions[nextIdx]) seenInfiniteRef.current.add(questions[nextIdx].prompt);
    setRoundIndex(nextIdx);
  };

  const handleCopyShare = async () => {
    if (!mode) return;
    const modeLabel = mode === "tematico" ? `${MODE_LABELS[mode]} · ${selectedCat}` : MODE_LABELS[mode];
    const text = buildAbismoShareText(
      modeLabel,
      depth,
      records,
      mode === "diario" ? getMadridDayKey() : undefined
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      /* ignore */
    }
  };

  // ============================================================================
  // VISTA 1: LOBBY DE ABISMO
  // ============================================================================
  if (!mode) {
    const bestZone = getOceanZone(stats.bestDepth);
    return (
      <div className="relative min-h-[calc(100dvh-88px)]">
        <AbyssBackdrop depth={Math.min(1800, stats.bestDepth)} plunging={false} />

        <main className="yt-enter yt-safe-x relative z-10 mx-auto w-full max-w-[820px] space-y-5 px-4 pt-3 pb-12 sm:px-6">
          {/* Barra superior */}
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/juegos"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/12 bg-black/45 px-3.5 text-[12.5px] font-medium text-white/75 backdrop-blur-md transition-colors hover:border-white/25 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Juegos
            </Link>

            <div className="flex items-center gap-2">
              {stats.bestDepth > 0 && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/45 px-3 py-1.5 font-mono text-[11.5px] text-white/85 tabular-nums backdrop-blur-md">
                  <Trophy className="h-3.5 w-3.5" style={{ color: bestZone.accent }} />
                  <span>{formatMetres(stats.bestDepth)} m</span>
                </div>
              )}
              <button
                type="button"
                onClick={toggleSound}
                aria-label={soundEnabled ? "Silenciar efectos" : "Activar efectos"}
                className="flex h-[38px] w-[38px] items-center justify-center rounded-full border border-white/12 bg-black/45 text-white/75 backdrop-blur-md transition-colors hover:border-white/25 hover:text-white"
              >
                {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Hero inmersivo */}
          <header className="rounded-[26px] border border-white/[0.11] bg-black/45 p-5 backdrop-blur-md sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-2">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-[#38bdf8]">
                  Trivia ilimitada · {BANK.length} preguntas · {categories.length} categorías
                </p>
                <h1 className="text-[36px] font-[820] leading-[1.02] tracking-[-0.03em] text-white sm:text-[46px]">
                  Abismo
                </h1>
                <p className="max-w-[50ch] text-[14px] leading-relaxed text-white/70">
                  Las respuestas obvias apenas te hunden. Busca respuestas válidas que casi nadie diría para descender hacia el fondo del océano.
                </p>
              </div>

              <div className="abismo-diver-bob hidden h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-black/50 sm:flex">
                <KrillExplorerMark accent="#22d3ee" className="h-11 w-11" />
              </div>
            </div>

            {/* Resumen rápido de estadísticas personales */}
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3.5 font-mono text-[11px] text-white/65 tabular-nums">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1">
                <Trophy className="h-3 w-3 text-[#38bdf8]" />
                Récord: <strong className="text-white">{formatMetres(stats.bestDepth)} m</strong>
              </span>
              {stats.abismalCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#22d3ee]/12 px-2.5 py-1 text-[#22d3ee]">
                  <Sparkles className="h-3 w-3" />
                  {stats.abismalCount} abismales
                </span>
              )}
              {stats.bestAnswerText && (
                <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-full bg-white/[0.06] px-2.5 py-1">
                  💎 Mejor: <strong className="truncate text-white">{stats.bestAnswerText}</strong> (+
                  {formatMetres(stats.bestAnswerMetres)} m)
                </span>
              )}
            </div>
          </header>

          {/* Modos principales: Diario + Ilimitado */}
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* Diario */}
            <button
              type="button"
              onClick={() => startDive("diario")}
              className="group flex min-h-[144px] flex-col justify-between gap-3 rounded-[22px] border border-[#22d3ee]/30 bg-black/50 p-5 text-left backdrop-blur-md transition-all hover:border-[#22d3ee]/60 hover:bg-black/60 active:scale-[0.99]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#22d3ee]/15 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[#22d3ee]">
                  <Calendar className="h-3 w-3" />
                  Reto Diario · 10 preguntas
                </span>
                {todayDaily ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--ok)] tabular-nums">
                    <Check className="h-3 w-3" />
                    {formatMetres(todayDaily.depth)} m
                  </span>
                ) : (
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                    <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                  </span>
                )}
              </div>
              <div>
                <h2 className="text-[20px] font-[760] tracking-[-0.02em] text-white">Diario</h2>
                <p className="mt-0.5 text-[13px] text-white/65">
                  {todayDaily
                    ? "Ya completaste la inmersión de hoy. Toca para ver y compartir tu resumen."
                    : "Las mismas 10 preguntas para todos hoy. Consigue la mayor profundidad."}
                </p>
              </div>
            </button>

            {/* Ilimitado */}
            <button
              type="button"
              onClick={() => startDive("ilimitado")}
              className="group flex min-h-[144px] flex-col justify-between gap-3 rounded-[22px] border border-white/15 bg-black/50 p-5 text-left backdrop-blur-md transition-all hover:border-white/35 hover:bg-black/60 active:scale-[0.99]"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-white/85">
                  <InfinityIcon className="h-3.5 w-3.5" />
                  Sin límite · A tu ritmo
                </span>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors group-hover:bg-white group-hover:text-black">
                  <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                </span>
              </div>
              <div>
                <h2 className="text-[20px] font-[760] tracking-[-0.02em] text-white">Ilimitado</h2>
                <p className="mt-0.5 text-[13px] text-white/65">
                  Krillion sin fin: encadena preguntas de todas las categorías hasta donde quieras llegar.
                </p>
              </div>
            </button>
          </section>

          {/* Modos extra: Contrarreloj, Temático (con selector integrado) y Fiesta local */}
          <section className="grid grid-cols-1 gap-3">
            {/* Contrarreloj */}
            <button
              type="button"
              onClick={() => startDive("contrarreloj")}
              className="group flex items-center justify-between gap-4 rounded-[20px] border border-white/12 bg-black/45 p-4 text-left backdrop-blur-md transition-all hover:border-white/30 hover:bg-black/60 active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#f59e0b]/30 bg-[#f59e0b]/12 text-[#fbbf24]">
                  <Timer className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[16.5px] font-[720] text-white">Contrarreloj</h2>
                    <span className="rounded-full bg-[#f59e0b]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#fbbf24]">
                      60 s
                    </span>
                  </div>
                  <p className="text-[12.5px] text-white/60">
                    Baja todo lo que puedas en un minuto. El reloj se pausa durante las animaciones.
                  </p>
                </div>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors group-hover:bg-white group-hover:text-black">
                <ArrowRight className="h-4 w-4" />
              </span>
            </button>

            {/* Temático con selector de categoría integrado */}
            <div className="rounded-[20px] border border-white/12 bg-black/45 p-4 backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setCatPickerOpen((v) => !v)}
                  className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#a855f7]/35 bg-[#a855f7]/14 text-[#c084fc]">
                    <Layers className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16.5px] font-[720] text-white">Temático</h2>
                      <span className="rounded-full bg-[#a855f7]/18 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#d8b4fe]">
                        {selectedCat}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-white/60">
                      Elige una de las {categories.length} categorías del banco y juega solo de ese tema.
                    </p>
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCatPickerOpen((v) => !v)}
                    className="min-h-[38px] rounded-full border border-white/15 bg-white/[0.06] px-3 text-[12px] font-semibold text-white/85 hover:bg-white/12"
                  >
                    {catPickerOpen ? "Ocultar" : "Cambiar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => startDive("tematico", selectedCat)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-white px-4 text-[12.5px] font-[700] text-black active:scale-95"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Jugar
                  </button>
                </div>
              </div>

              {catPickerOpen && (
                <div className="abismo-card-in mt-3.5 flex flex-wrap gap-1.5 border-t border-white/10 pt-3">
                  {categories.map((c) => {
                    const active = c.name === selectedCat;
                    return (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => setSelectedCat(c.name)}
                        className={`min-h-[34px] rounded-full border px-3 text-[12px] font-semibold transition-colors ${
                          active
                            ? "border-[#c084fc] bg-[#a855f7]/25 text-white"
                            : "border-white/12 bg-white/[0.04] text-white/70 hover:border-white/25 hover:text-white"
                        }`}
                      >
                        {c.name}{" "}
                        <span className="font-mono text-[10px] opacity-60">({c.count})</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Fiesta local con selector de jugadores integrado */}
            <div className="rounded-[20px] border border-white/12 bg-black/45 p-4 backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3.5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#2dd4bf]/35 bg-[#2dd4bf]/14 text-[#2dd4bf]">
                    <Users className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16.5px] font-[720] text-white">Fiesta local</h2>
                      <span className="rounded-full border border-white/12 bg-white/[0.05] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.04em] text-white/50">
                        Online · Próximamente
                      </span>
                    </div>
                    <p className="text-[12.5px] text-white/60">
                      Turnos en el mismo móvil o PC (4 rondas por jugador).
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div
                    role="radiogroup"
                    aria-label="Número de jugadores"
                    className="inline-flex rounded-full border border-white/15 bg-black/50 p-0.5"
                  >
                    {[2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        role="radio"
                        aria-checked={players === n}
                        onClick={() => setPlayers(n)}
                        className={`min-h-[32px] min-w-[34px] rounded-full px-2.5 font-mono text-[12px] font-bold transition-colors ${
                          players === n
                            ? "bg-white text-black"
                            : "text-white/65 hover:text-white"
                        }`}
                      >
                        {n}J
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => startDive("fiesta")}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-white px-4 text-[12.5px] font-[700] text-black active:scale-95"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Jugar
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  // ============================================================================
  // VISTA 2: RESUMEN FINAL DE INMERSIÓN
  // ============================================================================
  if (done) {
    const finalZone = getOceanZone(depth);
    const rankedPlayers =
      mode === "fiesta"
        ? scores
            .map((score, idx) => ({ idx, score, meta: PLAYER_COLORS[idx % PLAYER_COLORS.length] }))
            .sort((a, b) => b.score - a.score)
        : [];
    const answeredCount = records.filter((r) => !r.skipped).length;
    const abismalesHit = records.filter((r) => r.tier?.id === "abismal").length;

    return (
      <div className="relative min-h-[calc(100dvh-88px)]">
        <AbyssBackdrop depth={depth} plunging={false} />

        <main className="yt-enter yt-safe-x relative z-10 mx-auto w-full max-w-[760px] space-y-5 px-4 pt-4 pb-12 sm:px-6">
          {/* Tarjeta principal de profundidad final */}
          <section className="abismo-card-in rounded-[28px] border border-white/15 bg-black/55 p-6 text-center backdrop-blur-md">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-white/15 bg-black/50">
              <div className="abismo-diver-bob">
                <KrillExplorerMark accent={finalZone.accent} className="h-10 w-10" />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em]"
                style={{
                  borderColor: `${finalZone.accent}66`,
                  backgroundColor: `${finalZone.accent}18`,
                  color: finalZone.accent,
                }}
              >
                <Compass className="h-3.5 w-3.5" />
                {finalZone.name}
              </span>
              {newBestInRun && (
                <span className="abismo-stamp-slam inline-flex items-center gap-1 rounded-full bg-[#fbbf24]/20 px-3 py-1 font-mono text-[11px] font-bold text-[#fbbf24]">
                  <Crown className="h-3.5 w-3.5" />
                  ¡Nuevo récord!
                </span>
              )}
            </div>

            <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.08em] text-white/50">
              Profundidad final · {MODE_LABELS[mode]}
              {mode === "tematico" ? ` (${selectedCat})` : ""}
            </p>
            <h1 className="mt-1 font-mono text-[52px] font-[850] leading-none tracking-tight text-white tabular-nums sm:text-[64px]">
              {formatMetres(depth)} m
            </h1>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3 font-mono text-[12px] text-white/65 tabular-nums">
              <span>{answeredCount}/{records.length} respondidas</span>
              {abismalesHit > 0 && (
                <span className="text-[#22d3ee]">💎 {abismalesHit} abismales</span>
              )}
              <span>Récord: {formatMetres(stats.bestDepth)} m</span>
            </div>

            {/* Podio de Fiesta local */}
            {mode === "fiesta" && rankedPlayers.length > 0 && (
              <div className="mt-5 grid gap-2 text-left">
                {rankedPlayers.map((p, rank) => (
                  <div
                    key={p.idx}
                    className="flex items-center justify-between gap-3 rounded-[16px] border px-4 py-3"
                    style={{
                      backgroundColor: rank === 0 ? p.meta.bg : "rgba(255,255,255,0.04)",
                      borderColor: rank === 0 ? p.meta.border : "rgba(255,255,255,0.10)",
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-lg">
                        {rank === 0 ? "🥇" : rank === 1 ? "🥈" : rank === 2 ? "🥉" : `#${rank + 1}`}
                      </span>
                      <span className="font-bold text-white">{p.meta.name}</span>
                    </div>
                    <span
                      className="font-mono text-[15px] font-bold tabular-nums"
                      style={{ color: p.meta.color }}
                    >
                      {formatMetres(p.score)} m
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Acciones */}
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => void handleCopyShare()}
                className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14px] font-[700] text-black transition-transform active:scale-[0.985]"
              >
                {copiedShare ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-700" />
                    Resultado copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    Compartir resultado
                  </>
                )}
              </button>

              {mode !== "diario" && (
                <button
                  type="button"
                  onClick={() => startDive(mode)}
                  className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/10 px-5 text-[14px] font-[650] text-white transition-colors hover:bg-white/15"
                >
                  <RotateCcw className="h-4 w-4" />
                  Otra inmersión
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMode(null);
                  setDone(false);
                }}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-white/12 bg-black/50 px-5 text-[14px] font-semibold text-white/80 hover:text-white"
              >
                Modos
              </button>
            </div>
          </section>

          {/* Registro completo de la inmersión (qué respondiste vs qué era 1 en un abismo) */}
          {records.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="px-1 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-white/55">
                Bitácora de la inmersión ({records.length})
              </h2>
              <div className="space-y-2">
                {records.map((rec, idx) => (
                  <article
                    key={`${rec.prompt}-${idx}`}
                    className="rounded-[18px] border border-white/10 bg-black/45 p-3.5 backdrop-blur-md"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.05em] text-white/45">
                          #{idx + 1} · {rec.category}
                          {rec.playerIndex !== undefined
                            ? ` · J${rec.playerIndex + 1}`
                            : ""}
                        </span>
                        <p className="mt-0.5 text-[13.5px] font-semibold text-white">
                          {cleanPrompt(rec.prompt)}
                        </p>
                      </div>
                      {rec.skipped ? (
                        <span className="shrink-0 rounded-full bg-white/[0.07] px-2.5 py-0.5 font-mono text-[11px] text-white/50">
                          Saltada · 0 m
                        </span>
                      ) : (
                        <span
                          className="shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums"
                          style={{
                            borderColor: rec.tier?.border,
                            backgroundColor: rec.tier?.bg,
                            color: rec.tier?.color,
                          }}
                        >
                          {rec.tier?.emoji} +{formatMetres(rec.metres)} m
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-2 text-[12px]">
                      <span className="text-white/75">
                        {rec.skipped ? (
                          <span className="text-white/40">Sin respuesta</span>
                        ) : (
                          <>
                            Tu respuesta: <strong className="text-white">{rec.answer}</strong>
                          </>
                        )}
                      </span>
                      <span className="font-mono text-[11px] text-[#22d3ee]/85">
                        💎 {rec.rarestExample}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </main>
      </div>
    );
  }

  // ============================================================================
  // VISTA 3: PARTIDA EN CURSO (GAMEPLAY)
  // ============================================================================
  const activePlayerIdx = mode === "fiesta" ? roundIndex % players : 0;
  const activePlayerMeta = PLAYER_COLORS[activePlayerIdx % PLAYER_COLORS.length];
  const isLastRound =
    mode !== "ilimitado" && mode !== "contrarreloj" && roundIndex + 1 >= questions.length;
  const timeCritical = mode === "contrarreloj" && timeLeft <= 10;

  return (
    <div className="relative min-h-[calc(100dvh-88px)]">
      <AbyssBackdrop depth={depth} plunging={plunging} />

      <main className="yt-safe-x relative z-10 mx-auto flex min-h-[calc(100dvh-110px)] w-full max-w-[740px] flex-col gap-4 px-4 pt-3 pb-10 sm:px-6">
        {/* Cabecera de partida */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMode(null);
                setDone(false);
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/12 bg-black/45 px-3 text-[12.5px] font-medium text-white/80 backdrop-blur-md hover:border-white/25 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Modos
            </button>

            <span className="rounded-full border border-white/12 bg-black/45 px-2.5 py-1 font-mono text-[11px] font-semibold text-white/80 backdrop-blur-md">
              {MODE_LABELS[mode]}
              {mode === "tematico" ? ` · ${selectedCat}` : ""}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {mode === "contrarreloj" && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[12.5px] font-bold tabular-nums backdrop-blur-md transition-colors ${
                  timeCritical
                    ? "animate-pulse border-red-400/60 bg-red-500/20 text-red-200"
                    : "border-[#fbbf24]/35 bg-black/50 text-[#fbbf24]"
                }`}
              >
                <Timer className="h-3.5 w-3.5" />
                {timeLeft}s
              </span>
            )}

            {mode === "ilimitado" && records.length > 0 && (
              <button
                type="button"
                onClick={() => finishDive(depth, records, mode)}
                className="min-h-[36px] rounded-full border border-white/15 bg-white/10 px-3 text-[11.5px] font-semibold text-white hover:bg-white/20"
              >
                Terminar
              </button>
            )}

            <button
              type="button"
              onClick={toggleSound}
              aria-label={soundEnabled ? "Silenciar efectos" : "Activar efectos"}
              className="flex h-[36px] w-[36px] items-center justify-center rounded-full border border-white/12 bg-black/45 text-white/75 backdrop-blur-md hover:text-white"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Telemetría viva de profundidad + krill sumergiéndose */}
        <DiverDepthHud
          depth={depth}
          lastDelta={lastDelta}
          deltaNonce={deltaNonce}
          plunging={plunging}
        />

        {/* Marcador de jugadores en modo Fiesta local */}
        {mode === "fiesta" && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {scores.map((sc, idx) => {
              const pMeta = PLAYER_COLORS[idx % PLAYER_COLORS.length];
              const isTurn = idx === activePlayerIdx;
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-[14px] border px-3 py-2 font-mono text-[11.5px] backdrop-blur-md transition-all"
                  style={{
                    backgroundColor: isTurn ? pMeta.bg : "rgba(0,0,0,0.4)",
                    borderColor: isTurn ? pMeta.border : "rgba(255,255,255,0.08)",
                    transform: isTurn ? "scale(1.02)" : "scale(1)",
                  }}
                >
                  <span className="font-bold" style={{ color: isTurn ? pMeta.color : "rgba(255,255,255,0.6)" }}>
                    J{idx + 1}
                  </span>
                  <span className="font-semibold text-white tabular-nums">{formatMetres(sc)} m</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Toast breve al saltar */}
        {skipToast && (
          <div className="abismo-card-in rounded-[14px] border border-[#22d3ee]/25 bg-black/60 px-3.5 py-2 text-center font-mono text-[11.5px] text-white/85 backdrop-blur-md">
            {skipToast}
          </div>
        )}

        {/* Tarjeta de pregunta */}
        {currentQ && (
          <section
            key={`q-${roundIndex}-${currentQ.prompt}`}
            className="abismo-card-in my-auto space-y-4 py-2"
          >
            <div className="text-center">
              <div className="inline-flex flex-wrap items-center justify-center gap-2">
                {mode === "fiesta" && (
                  <span
                    className="rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.04em]"
                    style={{
                      borderColor: activePlayerMeta.border,
                      backgroundColor: activePlayerMeta.bg,
                      color: activePlayerMeta.color,
                    }}
                  >
                    Turno · {activePlayerMeta.name}
                  </span>
                )}
                <span className="rounded-full border border-white/12 bg-black/45 px-3 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/65 backdrop-blur-md">
                  {currentQ.category} · {roundIndex + 1}
                  {mode !== "ilimitado" && mode !== "contrarreloj" ? `/${questions.length}` : ""}
                </span>
              </div>

              <h1 className="mt-3 text-[26px] font-[820] leading-[1.12] tracking-[-0.025em] text-white sm:text-[34px]">
                {cleanPrompt(currentQ.prompt)}
              </h1>

              {phase === "answering" && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-white/55">
                  <Flame className="h-3.5 w-3.5 text-[#38bdf8]" />
                  Piensa una respuesta válida que casi nadie diría
                </p>
              )}
            </div>

            {/* FASE A: Responder */}
            {phase === "answering" ? (
              <div className="space-y-2.5 pt-2">
                {rejectMsg && (
                  <p
                    key={`rej-${shakeNonce}`}
                    className="abismo-shake rounded-[14px] border border-[rgba(255,138,128,0.38)] bg-[rgba(255,138,128,0.12)] px-3.5 py-2 text-center text-[13px] font-medium text-[#ffb4ad]"
                  >
                    {rejectMsg}
                  </p>
                )}

                <div
                  key={`inp-wrap-${shakeNonce}`}
                  className={shakeNonce > 0 && rejectMsg ? "abismo-shake" : ""}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      if (rejectMsg) setRejectMsg(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSubmit();
                      }
                    }}
                    placeholder="Escribe una respuesta…"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Tu respuesta"
                    className={`min-h-[54px] w-full rounded-[18px] border bg-black/55 px-4 text-[17px] text-white placeholder:text-white/35 backdrop-blur-md transition-colors focus:outline-none ${
                      rejectMsg
                        ? "border-[rgba(255,138,128,0.55)]"
                        : "border-white/18 focus:border-[#38bdf8]/75"
                    }`}
                  />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={!input.trim()}
                    className="flex min-h-[50px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[15px] font-[760] text-black transition-all active:scale-[0.985] disabled:opacity-35"
                  >
                    <span>Sumergirse</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handleSkip}
                    className="flex min-h-[50px] items-center justify-center gap-1.5 rounded-full border border-white/14 bg-black/45 px-5 text-[14px] font-semibold text-white/75 backdrop-blur-md transition-colors hover:border-white/30 hover:text-white"
                  >
                    <SkipForward className="h-4 w-4" />
                    <span>Saltar</span>
                  </button>
                </div>
              </div>
            ) : (
              /* FASE B: Revelación animada de rareza estilo Krillion × OneInAMoon */
              currentEval && (
                <RarityRevealCard
                  evaluation={currentEval}
                  soundEnabled={soundEnabled}
                  autoAdvanceMs={mode === "contrarreloj" ? 1150 : null}
                  onNext={advanceRound}
                  nextLabel={isLastRound ? "Ver profundidad final" : "Siguiente pregunta"}
                />
              )
            )}
          </section>
        )}
      </main>
    </div>
  );
}
