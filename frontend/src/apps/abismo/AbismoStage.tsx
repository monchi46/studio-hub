import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowRight, Crown, Sparkles } from "lucide-react";
import { CatMascot } from "../../core/ui";
import {
  OCEAN_ZONES,
  RARITY_TIER_LIST,
  abismoSfx,
  formatMetres,
  getOceanZone,
  getTierForMetres,
  type AnswerEvaluation,
} from "./abismoEngine";

// Partículas sutiles que suben dentro del pozo durante la caída para dar sensación de velocidad vertical
const SHAFT_DUST = Array.from({ length: 14 }, (_, idx) => {
  const left = 10 + ((idx * 17 + 9) % 76);
  const size = idx % 3 === 0 ? 3 : 2;
  const dur = 1.8 + (idx % 5) * 0.45;
  const delay = -((idx * 0.55) % 2.5);
  const alpha = idx % 3 === 0 ? 0.34 : 0.16;
  return { id: idx, left, size, dur, delay, alpha };
});

const BURST_PARTICLES = Array.from({ length: 12 }, (_, idx) => {
  const angle = (idx / 12) * Math.PI * 2 + (idx % 2) * 0.2;
  const dist = 42 + (idx % 3) * 20;
  return {
    id: idx,
    bx: `${Math.round(Math.cos(angle) * dist)}px`,
    by: `${Math.round(Math.sin(angle) * dist)}px`,
    size: 4 + (idx % 3) * 1.5,
  };
});

// Geometría del pozo vertical estilo Krillion (0 m arriba -> 1.000 m abajo)
const TRACK_HEIGHT = 720;
const TOP_PAD = 42;
const USABLE_SPAN = 626; // 0 m = 42px, 1.000 m = 668px
const VIEWPORT_HEIGHT = 232;
const RULER_TICKS = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];

function metresToY(m: number): number {
  const clamped = Math.max(0, Math.min(1000, m));
  return TOP_PAD + (clamped / 1000) * USABLE_SPAN;
}

/** Telemetría de profundidad estilo MonchiHub: gato reactivo + odómetro + barra por zonas */
export function CatDepthHud({
  depth,
  lastDelta,
  deltaNonce,
  plunging,
  compact = false,
}: {
  depth: number;
  lastDelta: number;
  deltaNonce: number;
  plunging: boolean;
  compact?: boolean;
}) {
  const [displayDepth, setDisplayDepth] = useState(depth);
  const prevDepthRef = useRef(depth);

  useEffect(() => {
    const startVal = prevDepthRef.current;
    const endVal = depth;
    if (startVal === endVal) return;

    const duration = Math.min(900, Math.max(380, Math.abs(endVal - startVal) * 0.8));
    let raf = 0;
    const t0 = performance.now();

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayDepth(Math.round(startVal + (endVal - startVal) * eased));
      if (p < 1) {
        raf = requestAnimationFrame(step);
      } else {
        prevDepthRef.current = endVal;
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      prevDepthRef.current = endVal;
    };
  }, [depth]);

  const zone = getOceanZone(displayDepth);
  const maxVisualDepth = 5500;
  const pct = Math.min(100, (displayDepth / maxVisualDepth) * 100);

  return (
    <div className="rounded-[18px] border border-[var(--border)] bg-[var(--group)] px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* Gato MonchiHub en su cápsula de profundidad */}
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)]">
            {plunging && (
              <span
                key={`ring-${deltaNonce}`}
                aria-hidden="true"
                className="abismo-impact-ring pointer-events-none absolute inset-0 rounded-xl border"
                style={{ borderColor: zone.accent }}
              />
            )}
            <CatMascot
              variant={plunging ? "loading" : zone.mascot}
              size={34}
              interactive={false}
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[20px] font-[760] leading-none tracking-tight text-white tabular-nums sm:text-[22px]">
                {formatMetres(displayDepth)} m
              </span>
              {lastDelta > 0 && deltaNonce > 0 && (
                <span
                  key={`delta-${deltaNonce}`}
                  className="abismo-float-delta inline-block font-mono text-[12px] font-bold tabular-nums"
                  style={{ color: zone.accent }}
                >
                  +{formatMetres(lastDelta)} m
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: zone.accent }}
              />
              <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--label-2)]">
                {zone.name}
              </span>
            </div>
          </div>
        </div>

        {!compact && (
          <div className="hidden text-right sm:block">
            <span className="block font-mono text-[9.5px] uppercase tracking-[0.05em] text-[var(--label-3)]">
              Profundidad acumulada
            </span>
            <span className="block font-mono text-[11px] text-[var(--label-2)]">
              {zone.subtitle}
            </span>
          </div>
        )}
      </div>

      {/* Barra limpia de progreso de zonas estilo MonchiHub */}
      <div className="mt-2">
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--fill)]">
          <div
            className="h-full rounded-full transition-[width] duration-300 ease-out"
            style={{
              width: `${Math.max(pct, displayDepth > 0 ? 3 : 0)}%`,
              backgroundColor: zone.accent,
            }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-[var(--label-3)] tabular-nums">
          {OCEAN_ZONES.map((z, idx) => (
            <span
              key={z.id}
              className={
                displayDepth >= z.minDepth ? "font-semibold text-[var(--label-2)]" : ""
              }
            >
              {idx === 0 ? "0 m" : idx === 4 ? "5k+" : `${z.minDepth >= 1000 ? `${z.minDepth / 1000}k` : `${z.minDepth} m`}`}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Animación vertical estilo Krillion protagonizada por el gato de MonchiHub:
 * El gato cae poco a poco por el pozo (0 m → 1.000 m) atravesando capas y marcas de
 * profundidad según cuánto de nicho sea tu respuesta, con cámara que sigue el descenso
 * y aterrizaje con reacción del gato.
 */
export function KrillionDescentReveal({
  evaluation,
  soundEnabled,
  onContinue,
  onSettled,
  fastMode = false,
  autoAdvanceMs,
}: {
  evaluation: AnswerEvaluation;
  soundEnabled: boolean;
  onContinue: () => void;
  onSettled?: () => void;
  fastMode?: boolean;
  autoAdvanceMs?: number;
}) {
  const [liveMetres, setLiveMetres] = useState(0);
  const [settled, setSettled] = useState(false);

  const rafRef = useRef<number | null>(null);
  const settledRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  // Duración proporcional a lo nicho que sea la respuesta:
  // Respuesta obvia (~50 m) para pronto arriba; respuesta nicho/abismal (~900 m) sigue bajando con suspense!
  const descentDuration = useMemo(() => {
    const base = 580 + (evaluation.metres / 1000) * 1920; // 600 ms → 2.500 ms
    return Math.round(fastMode ? base * 0.58 : base);
  }, [evaluation.metres, fastMode]);

  const skipToEnd = () => {
    if (settledRef.current) return;
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    settledRef.current = true;
    setLiveMetres(evaluation.metres);
    setSettled(true);
    abismoSfx.impact(evaluation.tier.id, soundEnabled);
    onSettledRef.current?.();
  };

  useEffect(() => {
    settledRef.current = false;
    setLiveMetres(0);
    setSettled(false);

    const startTime = performance.now();
    let lastHundredTick = 0;
    let lastTierId = getTierForMetres(0).id;

    const frame = (now: number) => {
      const p = Math.min(1, (now - startTime) / descentDuration);
      // Curva estilo Krillion: baja constante y legible "poco a poco" y frena suave al acercarse a la profundidad real
      const eased = 0.35 * p + 0.65 * (1 - Math.pow(1 - p, 2.8));
      const mNow = Math.round(evaluation.metres * eased);
      setLiveMetres(mNow);

      // Tick de audio al cruzar cada marca de 100 m o al cambiar de capa
      const hundredBucket = Math.floor(mNow / 100);
      const liveTierNow = getTierForMetres(mNow);
      if (hundredBucket > lastHundredTick || liveTierNow.id !== lastTierId) {
        lastHundredTick = hundredBucket;
        lastTierId = liveTierNow.id;
        abismoSfx.tick(Math.min(1, mNow / 1000), soundEnabled);
      }

      if (p < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else {
        settledRef.current = true;
        setLiveMetres(evaluation.metres);
        setSettled(true);
        abismoSfx.impact(evaluation.tier.id, soundEnabled);
        onSettledRef.current?.();
      }
    };

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [evaluation, descentDuration, soundEnabled]);

  // Avance automático opcional en modo Contrarreloj
  useEffect(() => {
    if (!settled || !autoAdvanceMs) return;
    const id = window.setTimeout(onContinue, autoAdvanceMs);
    return () => window.clearTimeout(id);
  }, [settled, autoAdvanceMs, onContinue]);

  // Enter / Espacio: si sigue bajando, termina el descenso; si ya aterrizó, pasa a la siguiente pregunta
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (!settledRef.current) {
          skipToEnd();
        } else {
          onContinue();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onContinue]);

  const activeTier = settled ? evaluation.tier : getTierForMetres(liveMetres);
  const catY = metresToY(liveMetres);
  const maxScroll = TRACK_HEIGHT - VIEWPORT_HEIGHT;
  const cameraY = Math.max(0, Math.min(maxScroll, catY - VIEWPORT_HEIGHT * 0.54));
  const minimapPct = Math.min(100, (liveMetres / 1000) * 100);
  const showBurst =
    settled && (evaluation.tier.id === "rara" || evaluation.tier.id === "abismal");

  return (
    <div className="abismo-card-in rounded-[22px] border border-[var(--border)] bg-[var(--group)] p-3.5 sm:p-4">
      {/* Cabecera: Tu respuesta + contador de metros vivo */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--label-3)]">
            Tu respuesta
          </span>
          <p className="mt-0.5 truncate text-[19px] font-[760] leading-tight tracking-[-0.02em] text-white sm:text-[22px]">
            {evaluation.canonicalAnswer}
          </p>
        </div>

        <div className="text-right">
          <span
            className="block font-mono text-[24px] font-[800] leading-none tracking-tight tabular-nums sm:text-[27px]"
            style={{ color: activeTier.color }}
          >
            +{formatMetres(liveMetres)} m
          </span>
          <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-[0.05em] text-[var(--label-3)] tabular-nums">
            {settled ? `~${evaluation.rarityPercent}% la diría` : "Bajando al abismo…"}
          </span>
        </div>
      </div>

      {/* POZO VERTICAL ESTILO KRILLION (cámara siguiendo al gato mientras desciende poco a poco) */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => {
          if (!settled) skipToEnd();
        }}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !settled) {
            e.preventDefault();
            skipToEnd();
          }
        }}
        aria-label={settled ? `Profundidad alcanzada: ${evaluation.metres} metros` : "Toca para acelerar el descenso"}
        className={`relative mt-3 overflow-hidden rounded-[16px] border border-[var(--border)] bg-[#08080a] select-none ${
          !settled ? "abismo-shaft--dropping cursor-pointer" : ""
        }`}
        style={{ height: VIEWPORT_HEIGHT }}
      >
        {/* Polvo ascendente que da sensación física de caída vertical */}
        {SHAFT_DUST.map((d) => (
          <span
            key={d.id}
            aria-hidden="true"
            className="abismo-shaft-dust"
            style={
              {
                left: `${d.left}%`,
                width: `${d.size}px`,
                height: `${d.size}px`,
                "--dust-dur": `${d.dur}s`,
                "--dust-delay": `${d.delay}s`,
                "--dust-alpha": settled ? d.alpha * 0.35 : d.alpha,
              } as CSSProperties
            }
          />
        ))}

        {/* Pista vertical deslizable (0 m arriba → 1.000 m abajo) */}
        <div
          className="relative w-full will-change-transform"
          style={{
            height: TRACK_HEIGHT,
            transform: `translate3d(0, ${-cameraY}px, 0)`,
          }}
        >
          {/* Bandas de profundidad sombreadas de más clara arriba a negro absoluto abajo */}
          {RARITY_TIER_LIST.map((t, idx) => {
            const topPx = metresToY(t.minMetres);
            const bottomPx = idx === RARITY_TIER_LIST.length - 1 ? TRACK_HEIGHT : metresToY(RARITY_TIER_LIST[idx + 1].minMetres);
            const shadeAlphas = [0.065, 0.042, 0.026, 0.014, 0];
            const isActiveLayer = activeTier.id === t.id;
            return (
              <div
                key={t.id}
                className="pointer-events-none absolute inset-x-0 border-t border-white/[0.06]"
                style={{
                  top: topPx,
                  height: bottomPx - topPx,
                  backgroundColor: `rgba(255, 255, 255, ${shadeAlphas[idx]})`,
                }}
              >
                <span
                  className="absolute right-8 top-1.5 font-mono text-[9px] font-semibold uppercase tracking-[0.08em] transition-colors duration-200"
                  style={{
                    color: isActiveLayer ? t.color : "rgba(235,235,245,0.28)",
                  }}
                >
                  {t.layerName}
                </span>
              </div>
            );
          })}

          {/* Regla vertical de metros cada 100 m */}
          {RULER_TICKS.map((tick) => {
            const y = metresToY(tick);
            const passed = liveMetres >= tick;
            return (
              <div
                key={tick}
                className="pointer-events-none absolute inset-x-0 flex items-center"
                style={{ top: y }}
              >
                <span
                  className={`w-[58px] pr-2 text-right font-mono text-[10px] tabular-nums transition-colors duration-150 ${
                    passed ? "font-semibold text-white/75" : "text-white/25"
                  }`}
                >
                  {formatMetres(tick)} m
                </span>
                <div
                  className="h-px flex-1 border-t border-dashed transition-colors duration-150"
                  style={{
                    borderColor: passed
                      ? "rgba(255, 255, 255, 0.14)"
                      : "rgba(255, 255, 255, 0.05)",
                  }}
                />
                <div className="w-7" />
              </div>
            );
          })}

          {/* Estela vertical desde 0 m hasta donde ha bajado el gato */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-[94px] w-[3px] -translate-x-1/2 rounded-full"
            style={{
              top: TOP_PAD,
              height: Math.max(0, catY - TOP_PAD),
              background: `linear-gradient(180deg, rgba(255,255,255,0.12) 0%, ${activeTier.color} 100%)`,
              boxShadow: `0 0 12px ${activeTier.glow}`,
            }}
          />

          {/* Línea horizontal de aterrizaje cuando el gato frena */}
          {settled && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-16 h-px"
              style={{
                top: catY,
                background: `linear-gradient(90deg, transparent 0%, ${activeTier.color} 22%, ${activeTier.color} 78%, transparent 100%)`,
                opacity: 0.65,
              }}
            />
          )}

          {/* EL GATO DE MONCHIHUB BAJANDO EN EL POZO */}
          <div
            className="pointer-events-none absolute left-[94px] flex -translate-y-1/2 items-center gap-3"
            style={{ top: catY }}
          >
            {/* Cápsula del gato alineada sobre la línea vertical */}
            <div
              className="relative -ml-[26px] flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl border bg-[#121214]"
              style={{
                borderColor: settled ? activeTier.border : "rgba(255,255,255,0.22)",
                boxShadow: settled ? `0 0 22px ${activeTier.glow}` : "0 8px 20px rgba(0,0,0,0.55)",
              }}
            >
              {settled && (
                <span
                  aria-hidden="true"
                  className="abismo-impact-ring pointer-events-none absolute inset-0 rounded-2xl border-2"
                  style={{ borderColor: activeTier.color }}
                />
              )}

              {/* Partículas de celebración al aterrizar en Muy nicho o Abismal */}
              {showBurst &&
                BURST_PARTICLES.map((p) => (
                  <span
                    key={p.id}
                    aria-hidden="true"
                    className="abismo-burst-dot"
                    style={
                      {
                        width: `${p.size}px`,
                        height: `${p.size}px`,
                        backgroundColor: p.id % 2 === 0 ? activeTier.color : "#ffffff",
                        "--bx": p.bx,
                        "--by": p.by,
                      } as CSSProperties
                    }
                  />
                ))}

              <div className={settled ? "abismo-cat-land" : "abismo-cat-fall"}>
                <CatMascot
                  variant={settled ? evaluation.tier.mascot : "loading"}
                  size={40}
                  interactive={false}
                />
              </div>
            </div>

            {/* Etiqueta flotante junto al gato */}
            <div className="min-w-0 pr-8">
              {settled ? (
                <div className="abismo-stamp-slam inline-flex flex-col items-start gap-0.5">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-[800] uppercase tracking-[0.06em]"
                    style={{
                      color: evaluation.tier.id === "abismal" ? "#000000" : evaluation.tier.color,
                      backgroundColor:
                        evaluation.tier.id === "abismal" ? "#ffffff" : evaluation.tier.bg,
                      borderColor: evaluation.tier.border,
                    }}
                  >
                    {evaluation.tier.id === "abismal" ? (
                      <Crown className="h-3 w-3" />
                    ) : evaluation.tier.id === "rara" ? (
                      <Sparkles className="h-3 w-3" />
                    ) : null}
                    {evaluation.tier.stamp} · {evaluation.tier.label}
                  </span>
                  <span className="pl-1 text-[11.5px] font-medium text-[var(--label-2)]">
                    {evaluation.tier.reaction}
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#161618]/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-white/90 tabular-nums">
                  <ArrowDown className="h-3 w-3 animate-bounce" style={{ color: activeTier.color }} />
                  <span>{formatMetres(liveMetres)} m</span>
                  <span className="text-white/40">·</span>
                  <span style={{ color: activeTier.color }}>{activeTier.stamp}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Viñetas superior e inferior para enmarcar el pozo OLED */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-7 bg-gradient-to-b from-[#08080a] to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[#08080a] to-transparent"
        />

        {/* Mini-regla global a la derecha (0 m → 1.000 m completo a golpe de vista) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-3 bottom-3 flex w-2 flex-col items-center"
        >
          <div className="relative h-full w-1 overflow-hidden rounded-full bg-white/10">
            <div
              className="w-full rounded-full"
              style={{
                height: `${Math.max(minimapPct, 2)}%`,
                backgroundColor: activeTier.color,
              }}
            />
          </div>
          <span
            className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black"
            style={{
              top: `${minimapPct}%`,
              backgroundColor: activeTier.color,
              boxShadow: `0 0 8px ${activeTier.glow}`,
            }}
          />
        </div>

        {/* Aviso sutil de toque para acelerar mientras baja */}
        {!settled && (
          <span className="pointer-events-none absolute bottom-2 left-3 font-mono text-[10px] uppercase tracking-[0.06em] text-white/35">
            Toca o pulsa Enter para saltar caída
          </span>
        )}
      </div>

      {/* Pie tras aterrizar: puesto + comparativa común vs nicho + botón blanco MonchiHub */}
      <div
        className={`transition-opacity duration-200 ${
          settled ? "opacity-100" : "pointer-events-none opacity-40"
        }`}
      >
        <p className="mt-2.5 text-center font-mono text-[10.5px] text-[var(--label-3)] tabular-nums">
          {evaluation.isTopRarest
            ? `¡La respuesta más nicho del banco! (#1 de ${evaluation.totalAnswers})`
            : `Puesto #${evaluation.rankFromRarest} más nicho de ${evaluation.totalAnswers} respuestas`}
        </p>

        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
            <span className="block font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--label-3)]">
              Más común (Superficie)
            </span>
            <span className="mt-0.5 block truncate text-[13px] font-semibold text-[var(--label-2)]">
              {evaluation.commonExample}
            </span>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hi)] bg-[var(--surface)] px-3 py-2">
            <span className="block font-mono text-[9.5px] uppercase tracking-[0.06em] text-white/75">
              💎 Más nicho (1.000 m)
            </span>
            <span className="mt-0.5 block truncate text-[13px] font-semibold text-white">
              {evaluation.rarestExample}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!settled) {
              skipToEnd();
            } else {
              onContinue();
            }
          }}
          className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-white px-5 text-[14.5px] font-[700] text-black transition-transform hover:bg-[var(--accent-hover)] active:scale-[0.985]"
        >
          <span>{settled ? "Siguiente pregunta" : "Ver resultado"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
