import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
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
import { CatMascot, type MascotVariant } from "../../core/ui";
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
  clearDailyProgress,
  loadAbismoStats,
  loadDailyProgress,
  loadSoundEnabled,
  loadTodayDailyDive,
  pickQuestions,
  suggestAbismoAnswer,
  saveAbismoStats,
  saveDailyProgress,
  saveSoundEnabled,
  saveTodayDailyDive,
  type AbismoMode,
  type AbismoStats,
  type AnswerEvaluation,
  type DailyDiveRecord,
  type RoundRecord,
} from "./abismoEngine";
import { CatDepthHud, KrillionDescentReveal } from "./AbismoStage";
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
  const [fiestaRounds, setFiestaRounds] = useState(4);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());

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
  const [suggestion, setSuggestion] = useState<string | null>(null);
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
  const depthRef = useRef(0);
  const recordsRef = useRef<RoundRecord[]>([]);
  const committedEvalRef = useRef<AnswerEvaluation | null>(null);
  const actionLockRef = useRef(false);
  const finishedRef = useRef(false);
  const dailyDayRef = useRef<string | null>(null);
  const finishRef = useRef<((d: number, r: RoundRecord[], m: AbismoMode) => void) | null>(null);

  depthRef.current = depth;
  recordsRef.current = records;

  const currentQ = questions[roundIndex] ?? null;

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveSoundEnabled(next);
      return next;
    });
  };

  useEffect(() => {
    return () => {
      if (plungeTimerRef.current) window.clearTimeout(plungeTimerRef.current);
      if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [mode, done]);

  useEffect(() => {
    if (mode && !done && phase === "answering") {
      const id = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [mode, done, phase, roundIndex]);

  // Reloj de Contrarreloj: solo avanza mientras piensas (se pausa durante el descenso)
  useEffect(() => {
    if (mode !== "contrarreloj" || done || phase !== "answering" || !questions.length) return;
    const id = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          window.setTimeout(() => finishRef.current?.(depthRef.current, recordsRef.current, "contrarreloj"), 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [mode, done, phase, questions.length]);

  const finishDive = useCallback(
    (finalDepth: number, finalRecords: RoundRecord[], activeMode: AbismoMode) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      setDone(true);
      setPhase("answering");
      setCurrentEval(null);
      setPlunging(false);
      setStats((prev) => {
        const next: AbismoStats = {
          ...prev,
          bestDepth: Math.max(prev.bestDepth, finalDepth),
          bestByMode: {
            ...prev.bestByMode,
            [activeMode]: Math.max(prev.bestByMode?.[activeMode] || 0, finalDepth),
          },
          totalDives: prev.totalDives + 1,
        };
        saveAbismoStats(next);
        return next;
      });
      if (activeMode === "diario" && finalRecords.length > 0 && dailyDayRef.current === getMadridDayKey()) {
        clearDailyProgress();
        const saved = saveTodayDailyDive(finalDepth, finalRecords);
        setTodayDaily(saved);
      }
    },
    []
  );

  finishRef.current = finishDive;

  // Acredita los metros y actualiza el HUD justo al aterrizar el gato (sin spoilear durante la caída)
  const commitEvaluationResult = useCallback(
    (evaluation: AnswerEvaluation, q: Q, activeMode: AbismoMode, activeRoundIdx: number) => {
      if (committedEvalRef.current === evaluation) return;
      committedEvalRef.current = evaluation;

      const nextDepth = depthRef.current + evaluation.metres;
      const playerIdx = activeMode === "fiesta" ? activeRoundIdx % players : undefined;
      const newRecord: RoundRecord = {
        prompt: q.prompt,
        category: q.category,
        skipped: false,
        playerIndex: playerIdx,
        answer: evaluation.canonicalAnswer,
        metres: evaluation.metres,
        tier: evaluation.tier,
        rarity: evaluation.rarity,
        commonExample: evaluation.commonExample,
        rarestExample: evaluation.rarestExample,
      };

      depthRef.current = nextDepth;
      recordsRef.current = [...recordsRef.current, newRecord];

      setDepth(nextDepth);
      setLastDelta(evaluation.metres);
      setDeltaNonce((n) => n + 1);
      setRecords(recordsRef.current);
      setPlunging(false);

      if (activeMode === "fiesta" && playerIdx !== undefined) {
        setScores((prev) => prev.map((v, j) => (j === playerIdx ? v + evaluation.metres : v)));
      }

      setStats((prev) => {
        if (nextDepth > prev.bestDepth) setNewBestInRun(true);
        const nextStats: AbismoStats = {
          ...prev,
          bestDepth: Math.max(prev.bestDepth, nextDepth),
          bestByMode: {
            ...prev.bestByMode,
            [activeMode]: Math.max(prev.bestByMode?.[activeMode] || 0, nextDepth),
          },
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
    },
    [players]
  );

  const startDive = useCallback(
    (targetMode: AbismoMode, categoryOverride?: string) => {
      const chosenCat = categoryOverride ?? selectedCat;
      if (targetMode === "diario" && todayDaily) {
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
        depthRef.current = todayDaily.depth;
        setRecords(restored);
        recordsRef.current = restored;
        setDone(true);
        setNewBestInRun(false);
        setCopiedShare(false);
        return;
      }

      finishedRef.current = false;
      actionLockRef.current = false;
      dailyDayRef.current = targetMode === "diario" ? getMadridDayKey() : null;
      const qs = pickQuestions(targetMode, chosenCat, players, fiestaRounds);
      if (targetMode === "diario") {
        const progress = loadDailyProgress();
        if (progress && progress.records.length > 0 && progress.records.length < qs.length) {
          const restored: RoundRecord[] = progress.records.map((r) => ({
            prompt: r.prompt, category: r.category, skipped: r.skipped, answer: r.answer,
            metres: r.metres, tier: r.tierId ? RARITY_TIERS[r.tierId] : undefined,
            commonExample: r.commonExample, rarestExample: r.rarestExample,
          }));
          depthRef.current = progress.depth;
          recordsRef.current = restored;
          setMode("diario");
          setQuestions(qs);
          setRoundIndex(Math.min(progress.records.length, qs.length - 1));
          setDepth(progress.depth);
          setRecords(restored);
          setInput(""); setPhase("answering"); setCurrentEval(null);
          setRejectMsg(null); setSuggestion(null); setSkipToast(null); setDone(false);
          setNewBestInRun(false); setCopiedShare(false); setRevealed(new Set());
          return;
        }
        saveDailyProgress(0, 0, []);
      }
      seenInfiniteRef.current = new Set(qs[0] ? [qs[0].prompt] : []);
      committedEvalRef.current = null;
      depthRef.current = 0;
      recordsRef.current = [];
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
      setRejectMsg(null); setSuggestion(null);
      setSkipToast(null);
      setTimeLeft(60);
      setScores(Array(players).fill(0));
      setRecords([]);
      setDone(false);
      setNewBestInRun(false);
      setCopiedShare(false);
      setRevealed(new Set());
    },
    [players, fiestaRounds, selectedCat, todayDaily]
  );

  const advanceRound = useCallback(() => {
    if (!mode || actionLockRef.current) return;
    actionLockRef.current = true;
    window.setTimeout(() => { actionLockRef.current = false; }, 350);
    if (currentEval && currentQ) {
      commitEvaluationResult(currentEval, currentQ, mode, roundIndex);
    }
    if (mode === "diario") saveDailyProgress(depthRef.current, roundIndex + 1, recordsRef.current);
    setPhase("answering");
    setCurrentEval(null);
    setPlunging(false);
    setInput("");
    setRejectMsg(null); setSuggestion(null);

    if (roundIndex + 1 >= questions.length) {
      if (mode === "ilimitado" || mode === "contrarreloj" || mode === "tematico") {
        const fresh = pickQuestions(mode, selectedCat, players, fiestaRounds);
        const filtered = fresh.filter((q) => !seenInfiniteRef.current.has(q.prompt));
        const nextBatch = filtered.length >= 10 ? filtered : fresh;
        if (filtered.length < 10) seenInfiniteRef.current.clear();
        if (nextBatch[0]) seenInfiniteRef.current.add(nextBatch[0].prompt);
        setQuestions(nextBatch);
        setRoundIndex(0);
        return;
      }
      finishDive(depthRef.current, recordsRef.current, mode);
      return;
    }

    const nextIdx = roundIndex + 1;
    if (questions[nextIdx]) seenInfiniteRef.current.add(questions[nextIdx].prompt);
    setRoundIndex(nextIdx);
  }, [commitEvaluationResult, currentEval, currentQ, finishDive, mode, players, fiestaRounds, questions, roundIndex, selectedCat]);

  const handleSubmit = (override?: string) => {
    if (!currentQ || !mode || phase !== "answering" || actionLockRef.current) return;
    actionLockRef.current = true;
    window.setTimeout(() => { actionLockRef.current = false; }, 400);
    const raw = (override ?? input).trim();
    if (!raw) return;

    const evaluation = evaluateAbismoAnswer(raw, currentQ);
    if (!evaluation) {
      const sug = suggestAbismoAnswer(raw, currentQ.answers);
      setSuggestion(sug);
      setRejectMsg(sug ? `¿Querías decir «${sug}»?` : "No aparece en el banco. Prueba otra respuesta o salta.");
      setShakeNonce((n) => n + 1);
      abismoSfx.reject(soundEnabled);
      return;
    }

    committedEvalRef.current = null;
    setRejectMsg(null); setSuggestion(null);
    setSkipToast(null);
    setCurrentEval(evaluation);
    setPhase("revealing");
    setPlunging(true);
  };

  const handleSkip = () => {
    if (!currentQ || !mode || phase !== "answering" || actionLockRef.current) return;
    actionLockRef.current = true;
    window.setTimeout(() => { actionLockRef.current = false; }, 400);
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
    const nextRecords = [...recordsRef.current, skippedRecord];
    recordsRef.current = nextRecords;
    setRecords(nextRecords);
    setRejectMsg(null); setSuggestion(null);
    setInput("");

    setSkipToast(`Saltada · 💎 Más nicho era «${rarest}»`);
    if (skipToastTimerRef.current) window.clearTimeout(skipToastTimerRef.current);
    skipToastTimerRef.current = window.setTimeout(() => setSkipToast(null), 3200);

    if (roundIndex + 1 >= questions.length) {
      if (mode === "ilimitado" || mode === "contrarreloj" || mode === "tematico") {
        actionLockRef.current = false;
        advanceRound();
      } else {
        finishDive(depthRef.current, nextRecords, mode);
      }
      return;
    }
    if (mode === "diario") saveDailyProgress(depthRef.current, roundIndex + 1, nextRecords);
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
  // VISTA 1: LOBBY DE ABISMO (100% ESTÉTICA MONCHIHUB + GATO)
  // ============================================================================
  if (!mode) {
    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[960px] space-y-6 px-4 pt-3 pb-14 sm:px-6">
        {/* Barra superior */}
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/juegos"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Juegos
          </Link>

          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundEnabled ? "Silenciar efectos" : "Activar efectos"}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 text-[12px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white"
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{soundEnabled ? "Sonido" : "Silencio"}</span>
          </button>
        </div>

        {/* Cabecera estilo Songless / MonchiHub con el Gato */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CatMascot variant="feliz_caotico" size={62} className="shrink-0" />
            <div>
              <div className="yt-eyebrow">
                MonchiHub · Trivia Ilimitada · {BANK.length} preguntas
              </div>
              <h1 className="yt-h1 mt-0.5">Abismo</h1>
              <p className="yt-sub mt-1">
                Responde lo más nicho que se te ocurra: cuanto más rara sea tu respuesta válida, más abajo cae el gato.
              </p>
            </div>
          </div>

          {/* Estadísticas personales compactas estilo MonchiHub */}
          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] tabular-nums">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
              <Trophy className="h-3.5 w-3.5 text-white" />
              <span className="text-[var(--label-2)]">Récord</span>
              <strong className="text-white">{formatMetres(stats.bestDepth)} m</strong>
            </div>
            {stats.abismalCount > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--warn)]" />
                <strong className="text-white">{stats.abismalCount}</strong>
                <span className="text-[var(--label-3)]">abismales</span>
              </div>
            )}
            {(Object.keys(MODE_LABELS) as AbismoMode[]).filter((m) => (stats.bestByMode?.[m] || 0) > 0).map((m) => (
              <div key={m} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
                <span className="text-[var(--label-3)]">{MODE_LABELS[m]}</span>
                <strong className="text-white">{formatMetres(stats.bestByMode[m])} m</strong>
              </div>
            ))}
            {stats.bestAnswerText && (
              <div className="inline-flex max-w-[260px] items-center gap-1.5 truncate rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1.5">
                <span className="text-[var(--label-3)]">Mejor:</span>
                <strong className="truncate text-white">{stats.bestAnswerText}</strong>
                <span className="text-[var(--ok)]">+{formatMetres(stats.bestAnswerMetres)}m</span>
              </div>
            )}
          </div>
        </header>

        {/* Modos principales: Diario + Ilimitado */}
        <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {/* Diario */}
          <button
            type="button"
            onClick={() => startDive("diario")}
            className="group flex min-h-[158px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <Calendar className="h-3.5 w-3.5" />
                Reto Diario · 10 preguntas
              </span>
              {todayDaily ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[rgba(143,214,164,0.16)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ok)] tabular-nums">
                  <Check className="h-3 w-3" />
                  {formatMetres(todayDaily.depth)} m
                </span>
              ) : (
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                  Disponible
                </span>
              )}
            </div>

            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-[740] tracking-[-0.02em] text-white">Diario</h2>
                <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--label-2)]">
                  {todayDaily
                    ? "Ya completaste la inmersión de hoy. Toca para ver y compartir tu resumen."
                    : "Las mismas 10 preguntas para todo MonchiHub hoy. Baja más profundo que nadie."}
                </p>
              </div>
              <CatMascot variant={todayDaily ? "picaro" : "idle"} size={48} interactive={false} className="shrink-0" />
            </div>
          </button>

          {/* Ilimitado */}
          <button
            type="button"
            onClick={() => startDive("ilimitado")}
            className="group flex min-h-[158px] flex-col justify-between gap-4 rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-5 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                <InfinityIcon className="h-3.5 w-3.5" />
                Sin límite · {BANK.length} preguntas
              </span>
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-black transition-transform group-hover:scale-105">
                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
              </span>
            </div>

            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 className="text-[20px] font-[740] tracking-[-0.02em] text-white">Ilimitado</h2>
                <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--label-2)]">
                  Krillion infinito a tu ritmo: encadena rondas de las {categories.length} categorías sin parar.
                </p>
              </div>
              <CatMascot variant="loading" size={48} interactive={false} className="shrink-0" />
            </div>
          </button>
        </section>

        {/* Modos extra */}
        <section className="space-y-3">
          <div className="yt-group-label px-1">
            <span>Más modos</span>
            <span className="yt-hint">{categories.length} categorías</span>
          </div>

          {/* Contrarreloj */}
          <button
            type="button"
            onClick={() => startDive("contrarreloj")}
            className="group flex w-full items-center justify-between gap-4 rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4 text-left transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)] active:scale-[0.99]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-white">
                <Timer className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[16px] font-[700] text-white">Contrarreloj</h2>
                  <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--warn)]">
                    60 s
                  </span>
                </div>
                <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
                  Suma todos los metros que puedas en un minuto. El reloj se pausa mientras cae el gato.
                </p>
              </div>
            </div>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-2)] transition-colors group-hover:bg-white group-hover:text-black">
              <ArrowRight className="h-4 w-4" />
            </span>
          </button>

          {/* Temático con selector inline */}
          <div className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setCatPickerOpen((v) => !v)}
                className="flex min-w-0 flex-1 items-center gap-3.5 text-left"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-white">
                  <Layers className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-[700] text-white">Temático</h2>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--fill)] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-white">
                      {selectedCat}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
                    Elige una categoría concreta y demuestra cuánto sabes de nicho en ese tema.
                  </p>
                </div>
              </button>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCatPickerOpen((v) => !v)}
                  className="min-h-[38px] rounded-full border border-[var(--border)] bg-[var(--fill)] px-3.5 text-[12px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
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
              <div className="abismo-card-in mt-3.5 flex flex-wrap gap-1.5 border-t border-[var(--separator)] pt-3.5">
                {categories.map((c) => {
                  const active = c.name === selectedCat;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => setSelectedCat(c.name)}
                      className={`min-h-[34px] rounded-full border px-3 text-[12px] font-semibold transition-colors ${
                        active
                          ? "border-white bg-white text-black"
                          : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
                      }`}
                    >
                      {c.name}{" "}
                      <span className="font-mono text-[10px] opacity-65">({c.count})</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Fiesta local */}
          <div className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-white">
                  <Users className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[16px] font-[700] text-white">Fiesta local</h2>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 font-mono text-[9.5px] uppercase tracking-[0.04em] text-[var(--label-3)]">
                      Online · Próximamente
                    </span>
                  </div>
                  <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
                    Turnos en el mismo móvil o PC. Elige jugadores y rondas por jugador.
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <div
                  role="radiogroup"
                  aria-label="Número de jugadores"
                  className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5"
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
                          : "text-[var(--label-2)] hover:text-white"
                      }`}
                    >
                      {n}J
                    </button>
                  ))}
                </div>
                <div role="radiogroup" aria-label="Rondas por jugador" className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5">
                  {[2, 4, 6, 8].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={fiestaRounds === n}
                      onClick={() => setFiestaRounds(n)}
                      className={`min-h-[32px] min-w-[34px] rounded-full px-2.5 font-mono text-[12px] font-bold transition-colors ${fiestaRounds === n ? "bg-white text-black" : "text-[var(--label-2)] hover:text-white"}`}>
                      {n}R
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
    );
  }

  // ============================================================================
  // VISTA 2: RESUMEN FINAL DE LA INMERSIÓN
  // ============================================================================
  if (done) {
    const finalZone = getOceanZone(depth);
    const validRecords = records.filter((r) => !r.skipped);
    const rarestHit = validRecords.reduce<RoundRecord | null>(
      (best, rec) => (!best || rec.metres > best.metres ? rec : best),
      null
    );
    const abismalHits = validRecords.filter((r) => r.tier?.id === "abismal").length;
    const fiestaRanking =
      mode === "fiesta"
        ? scores
            .map((score, idx) => ({ idx, score, meta: PLAYER_COLORS[idx] }))
            .sort((a, b) => b.score - a.score)
        : [];

    const summaryMascot: MascotVariant = newBestInRun
      ? "feliz_caotico"
      : depth >= 3000
      ? "feliz_caotico"
      : depth >= 1500
      ? "picaro"
      : depth >= 500
      ? "sorprendido"
      : "cansado";

    return (
      <main className="yt-enter yt-safe-x mx-auto w-full max-w-[760px] space-y-5 px-4 pt-3 pb-14 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMode(null)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Modos
          </button>
          <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--label-2)]">
            {MODE_LABELS[mode]}
            {mode === "tematico" ? ` · ${selectedCat}` : ""}
          </span>
        </div>

        {/* Tarjeta principal del resultado con el gato */}
        <section className="rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-6 text-center sm:p-8">
          <div className="flex justify-center">
            <CatMascot variant={summaryMascot} size={84} />
          </div>

          <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.07em]"
            style={{ color: finalZone.accent }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: finalZone.accent }}
            />
            {finalZone.name} · {finalZone.subtitle}
          </div>

          <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.07em] text-[var(--label-3)]">
            Profundidad final
          </p>
          <h1 className="mt-1 font-mono text-[46px] font-[820] leading-none tracking-[-0.03em] text-white tabular-nums sm:text-[60px]">
            {formatMetres(depth)} m
          </h1>

          {newBestInRun && (
            <div className="abismo-stamp-slam mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-black">
              <Crown className="h-3.5 w-3.5" />
              Nuevo récord personal
            </div>
          )}

          {/* Podio en modo Fiesta */}
          {mode === "fiesta" && fiestaRanking.length > 0 && (
            <div className="mt-6 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
              {fiestaRanking.map((entry, rank) => (
                <div
                  key={entry.idx}
                  className="flex items-center justify-between gap-3 rounded-[16px] border px-4 py-3"
                  style={{
                    borderColor: rank === 0 ? entry.meta.border : "var(--border)",
                    backgroundColor: rank === 0 ? entry.meta.bg : "var(--surface)",
                  }}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[14px] font-bold text-white">
                      {rank === 0 ? "🥇" : rank === 1 ? "🥈" : rank === 2 ? "🥉" : `#${rank + 1}`}
                    </span>
                    <span className="text-[14px] font-bold" style={{ color: entry.meta.color }}>
                      {entry.meta.name}
                    </span>
                  </div>
                  <span className="font-mono text-[15px] font-bold text-white tabular-nums">
                    {formatMetres(entry.score)} m
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Métricas rápidas */}
          <div className="mt-6 grid grid-cols-3 gap-2">
            <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
              <span className="block font-mono text-[10px] uppercase text-[var(--label-3)]">
                Aciertos
              </span>
              <strong className="mt-0.5 block font-mono text-[18px] text-white tabular-nums">
                {validRecords.length}/{records.length}
              </strong>
            </div>
            <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
              <span className="block font-mono text-[10px] uppercase text-[var(--label-3)]">
                Abismales
              </span>
              <strong className="mt-0.5 block font-mono text-[18px] text-white tabular-nums">
                {abismalHits}
              </strong>
            </div>
            <div className="rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
              <span className="block font-mono text-[10px] uppercase text-[var(--label-3)]">
                Más nicho
              </span>
              <strong className="mt-0.5 block truncate text-[13px] font-bold text-[var(--warn)]">
                {rarestHit ? rarestHit.answer : "—"}
              </strong>
            </div>
          </div>

          {/* Botones de acción MonchiHub */}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={handleCopyShare}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[14px] font-[700] text-black transition-transform hover:bg-[var(--accent-hover)] active:scale-[0.985]"
            >
              {copiedShare ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copiedShare ? "Resultado copiado" : "Compartir resultado"}
            </button>

            {mode !== "diario" && (
              <button
                type="button"
                onClick={() => startDive(mode)}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill)] px-5 text-[14px] font-[650] text-white hover:border-[var(--border-hi)] active:scale-[0.985]"
              >
                <RotateCcw className="h-4 w-4" />
                Otra inmersión
              </button>
            )}

            <button
              type="button"
              onClick={() => setMode(null)}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 text-[14px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
            >
              Modos
            </button>
          </div>
        </section>

        {/* Bitácora pregunta a pregunta */}
        {records.length > 0 && (
          <section className="rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
            <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--label-3)]">
              Bitácora de la inmersión ({records.length})
            </h2>
            <ul className="mt-3 space-y-2">
              {records.map((rec, idx) => (
                <li
                  key={`${rec.prompt}-${idx}`}
                  className="flex items-start justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--label-3)]">
                      #{idx + 1} · {rec.category}
                      {rec.playerIndex !== undefined
                        ? ` · ${PLAYER_COLORS[rec.playerIndex]?.name}`
                        : ""}
                    </p>
                    <p className="truncate text-[13px] text-[var(--label-2)]">
                      {cleanPrompt(rec.prompt)}
                    </p>
                    <button type="button" onClick={() => setRevealed((prev) => { const n = new Set(prev); if (n.has(idx)) n.delete(idx); else n.add(idx); return n; })}
                      className="mt-1 font-mono text-[10.5px] font-semibold text-[var(--label-2)] underline underline-offset-2">
                      {revealed.has(idx) ? "Ocultar respuestas" : "Ver respuestas del banco"}
                    </button>
                    {revealed.has(idx) && (
                      <p className="mt-1.5 flex flex-wrap gap-1">
                        {(BANK.find((b) => b.prompt === rec.prompt)?.answers || []).map((a) => (
                          <span key={a} className={`rounded-full border px-2 py-0.5 text-[11px] ${a === rec.answer ? "border-white bg-white font-bold text-black" : "border-[var(--border)] text-[var(--label-2)]"}`}>{a}</span>
                        ))}
                      </p>
                    )}
                    <p className="mt-0.5 text-[13px] font-semibold text-white">
                      {rec.skipped ? (
                        <span className="text-[var(--label-3)]">
                          Saltada · 💎 {rec.rarestExample}
                        </span>
                      ) : (
                        <>
                          {rec.answer}{" "}
                          <span className="font-normal text-[var(--label-3)]">
                            · 💎 {rec.rarestExample}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    {rec.skipped ? (
                      <span className="font-mono text-[12px] text-[var(--label-3)]">0 m</span>
                    ) : (
                      <>
                        <span
                          className="block font-mono text-[14px] font-bold tabular-nums"
                          style={{ color: rec.tier?.color ?? "#ffffff" }}
                        >
                          +{formatMetres(rec.metres)} m
                        </span>
                        <span className="block font-mono text-[9.5px] uppercase text-[var(--label-3)]">
                          {rec.tier?.stamp}
                        </span>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    );
  }

  // ============================================================================
  // VISTA 3: PARTIDA ACTIVA (HUD DEL GATO + PREGUNTA + DESCENSO VERTICAL KRILLION)
  // ============================================================================
  const activePlayerIdx = mode === "fiesta" ? roundIndex % players : 0;
  const activePlayerMeta = PLAYER_COLORS[activePlayerIdx];
  const promptCatMascot: MascotVariant = rejectMsg
    ? "error"
    : depth >= 3000
    ? "feliz_caotico"
    : depth >= 1500
    ? "picaro"
    : depth >= 500
    ? "la_roca"
    : "idle";

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[720px] flex-col gap-3 px-4 pt-1 pb-24 sm:px-6">
      {/* Barra superior */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode(null)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12.5px] font-medium text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Modos
          </button>

          <span className="hidden rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11px] font-semibold text-[var(--label-2)] sm:inline-flex">
            {MODE_LABELS[mode]}
            {mode === "tematico" ? ` · ${selectedCat}` : ""}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Reloj de Contrarreloj */}
          {mode === "contrarreloj" && (
            <div
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 font-mono text-[13px] font-bold tabular-nums transition-colors ${
                timeLeft <= 10
                  ? "animate-pulse border-[rgba(255,138,128,0.5)] bg-[rgba(255,138,128,0.16)] text-[var(--err)]"
                  : "border-[var(--border)] bg-[var(--group)] text-white"
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              {timeLeft} s
            </div>
          )}

          {/* Terminar en Ilimitado */}
          {(mode === "ilimitado" || mode === "tematico") && records.length > 0 && (
            <button
              type="button"
              onClick={() => finishDive(depthRef.current, recordsRef.current, mode)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 text-[12px] font-semibold text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
            >
              Terminar
            </button>
          )}

          <button
            type="button"
            onClick={toggleSound}
            aria-label={soundEnabled ? "Silenciar efectos" : "Activar efectos"}
            className="flex h-[36px] w-[36px] items-center justify-center rounded-full border border-[var(--border)] bg-[var(--group)] text-[var(--label-2)] hover:border-[var(--border-hi)] hover:text-white"
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* HUD de profundidad con el Gato de MonchiHub */}
      <CatDepthHud
        depth={depth}
        lastDelta={lastDelta}
        deltaNonce={deltaNonce}
        plunging={plunging}
      />

      {/* Marcador de jugadores en modo Fiesta local */}
      {mode === "fiesta" && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {scores.map((sc, idx) => {
            const p = PLAYER_COLORS[idx];
            const isTurn = idx === activePlayerIdx;
            return (
              <div
                key={idx}
                className="flex items-center justify-between gap-2 rounded-[14px] border px-3 py-2 transition-all"
                style={{
                  borderColor: isTurn ? p.border : "var(--border)",
                  backgroundColor: isTurn ? p.bg : "var(--group)",
                }}
              >
                <span
                  className="truncate text-[11.5px] font-bold"
                  style={{ color: isTurn ? p.color : "var(--label-2)" }}
                >
                  {p.name}
                </span>
                <span className="font-mono text-[12px] font-bold text-white tabular-nums">
                  {formatMetres(sc)} m
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Aviso breve tras saltar */}
      {skipToast && (
        <div className="abismo-card-in rounded-[14px] border border-[var(--border)] bg-[var(--group)] px-3.5 py-2 text-center font-mono text-[12px] text-[var(--label-2)]">
          {skipToast}
        </div>
      )}

      {/* Pregunta actual */}
      <section className="flex flex-1 flex-col justify-center">
        <div className="mb-3 text-center">
          <div className="inline-flex flex-wrap items-center justify-center gap-2">
            {mode === "fiesta" && (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.05em]"
                style={{
                  color: activePlayerMeta.color,
                  borderColor: activePlayerMeta.border,
                  backgroundColor: activePlayerMeta.bg,
                }}
              >
                <Flame className="h-3 w-3" />
                Turno: {activePlayerMeta.name} · Ronda {Math.floor(roundIndex / players) + 1}/{fiestaRounds}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--label-2)]">
              {currentQ?.category}
              <span className="opacity-40">·</span>
              {roundIndex + 1}
              {mode !== "ilimitado" && mode !== "contrarreloj" && mode !== "tematico" ? `/${questions.length}` : ""}
            </span>
          </div>

          <h1
            key={currentQ?.prompt}
            className="abismo-card-in mt-2 text-[24px] font-[800] leading-[1.12] tracking-[-0.025em] text-white sm:text-[30px]"
          >
            {currentQ ? cleanPrompt(currentQ.prompt) : ""}
          </h1>
        </div>

        {/* Fase 1: Escribir respuesta (estilo MonchiHub + gato esperando) */}
        {phase === "answering" && (
          <div className="abismo-card-in rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-4 sm:p-5">
            <div className="mb-3.5 flex items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
              <CatMascot variant={promptCatMascot} size={40} interactive={false} />
              <p className="text-[13px] leading-snug text-[var(--label-2)]">
                {rejectMsg ? (<>
                  <span className="font-medium text-[var(--err)]">{rejectMsg}</span>
                  {suggestion ? <button type="button" onClick={() => { setInput(suggestion); handleSubmit(suggestion); }} className="ml-2 rounded-full bg-white px-3 py-1 text-xs font-bold text-black">Sí, esa</button> : null}</>
                ) : (
                  "Piensa en una respuesta válida pero de nicho: cuanto menos obvia sea, más profundo caerá el gato."
                )}
              </p>
            </div>

            <form onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}>
            <div key={`input-wrap-${shakeNonce}`} className={shakeNonce > 0 && rejectMsg ? "abismo-shake" : ""}>
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (rejectMsg) setRejectMsg(null); setSuggestion(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Escribe tu respuesta…"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="words"
                enterKeyHint="go"
                inputMode="text"
                spellCheck={false}
                onFocus={(e) => window.setTimeout(() => e.currentTarget.scrollIntoView({ block: "center", behavior: "smooth" }), 250)}
                className="min-h-[52px] w-full scroll-mt-24 rounded-[16px] border border-[var(--border)] bg-[var(--fill)] px-4 py-3.5 text-[17px] font-medium text-white outline-none transition-colors placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)]"
              />
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <button
                type="submit"
                disabled={!input.trim()}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full bg-white px-5 text-[15px] font-[700] text-black transition-all hover:bg-[var(--accent-hover)] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-35"
              >
                Soltar al abismo
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={handleSkip}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-[13.5px] font-semibold text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white active:scale-[0.985]"
              >
                <SkipForward className="h-4 w-4" />
                Saltar
              </button>
            </div>
            </form>
          </div>
        )}

        {/* Fase 2: Descenso vertical estilo Krillion protagonizado por el gato */}
        {phase === "revealing" && currentEval && currentQ && (
          <KrillionDescentReveal
            key={`${roundIndex}-${currentEval.canonicalAnswer}`}
            evaluation={currentEval}
            soundEnabled={soundEnabled}
            onSettled={() => commitEvaluationResult(currentEval, currentQ, mode, roundIndex)}
            onContinue={advanceRound}
            fastMode={mode === "contrarreloj"}
            autoAdvanceMs={mode === "contrarreloj" ? 950 : undefined}
          />
        )}
      </section>
    </main>
  );
}
