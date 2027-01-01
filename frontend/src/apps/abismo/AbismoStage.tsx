import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, Crown, Sparkles } from "lucide-react";
import {
  OCEAN_ZONES,
  abismoSfx,
  formatMetres,
  getOceanZone,
  getTierForRarity,
  type AnswerEvaluation,
} from "./abismoEngine";

// Burbujas deterministas (cero re-cálculos en render)
const BUBBLES = Array.from({ length: 16 }, (_, idx) => {
  const seed = (idx * 37 + 13) % 100;
  const size = 3 + (idx % 4) * 2.5;
  const left = 4 + ((idx * 19 + seed) % 92);
  const dur = 8 + (idx % 6) * 2.2;
  const delay = -((idx * 1.7) % 11);
  const drift = ((idx % 2 === 0 ? 1 : -1) * (10 + (idx % 5) * 6));
  const alpha = idx % 3 === 0 ? 0.34 : 0.18;
  return { id: idx, size, left, dur, delay, drift, alpha };
});

const BURST_PARTICLES = Array.from({ length: 14 }, (_, idx) => {
  const angle = (idx / 14) * Math.PI * 2 + (idx % 2) * 0.18;
  const dist = 48 + (idx % 3) * 24;
  return {
    id: idx,
    bx: `${Math.round(Math.cos(angle) * dist)}px`,
    by: `${Math.round(Math.sin(angle) * dist)}px`,
    size: 4 + (idx % 3) * 2,
  };
});

/** Fondo oceánico vivo que oscurece y cambia de espectro según tu profundidad */
export function AbyssBackdrop({
  depth,
  plunging,
}: {
  depth: number;
  plunging: boolean;
}) {
  const zone = getOceanZone(depth);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 z-0 overflow-hidden transition-colors duration-1000 ${
        plunging ? "abismo-stage--plunging" : ""
      }`}
      style={{
        background: `radial-gradient(120% 70% at 50% -10%, ${zone.bgTop} 0%, ${zone.bgMid} 48%, ${zone.bgBottom} 100%)`,
      }}
    >
      {/* Rayos de luz solar en zonas superficiales que se disuelven al bajar al abismo */}
      <div
        className="abismo-god-ray absolute -top-24 left-1/2 h-[72vh] w-[140vw] -translate-x-1/2 transition-opacity duration-1000"
        style={{
          opacity: zone.rayOpacity,
          background:
            "repeating-linear-gradient(108deg, rgba(125,211,252,0.18) 0px, rgba(125,211,252,0.18) 34px, transparent 34px, transparent 118px)",
          maskImage: "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, transparent 100%)",
          WebkitMaskImage: "linear-gradient(to bottom, rgba(0,0,0,0.95) 0%, transparent 100%)",
        }}
      />

      {/* Halo bioluminiscente sutil en el fondo cuando pasas de 1.500 m */}
      <div
        className="absolute inset-x-0 bottom-0 h-[45vh] transition-opacity duration-1000"
        style={{
          opacity: depth >= 1500 ? 0.35 : 0.08,
          background: `radial-gradient(75% 65% at 50% 100%, ${zone.accent}33 0%, transparent 72%)`,
        }}
      />

      {/* Burbujas / nieve marina ascendente */}
      {BUBBLES.map((b) => (
        <span
          key={b.id}
          className="abismo-bubble"
          style={
            {
              left: `${b.left}%`,
              width: `${b.size}px`,
              height: `${b.size}px`,
              background:
                depth >= 2500 && b.id % 3 === 0
                  ? zone.accent
                  : "rgba(224, 242, 254, 0.72)",
              boxShadow:
                depth >= 2500 && b.id % 3 === 0
                  ? `0 0 10px ${zone.accent}`
                  : "none",
              "--bubble-dur": `${b.dur}s`,
              "--bubble-delay": `${b.delay}s`,
              "--bubble-drift": `${b.drift}px`,
              "--bubble-alpha": b.alpha,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Icono SVG minimalista de krill / sumergible bioluminiscente para el medidor de profundidad */
export function KrillExplorerMark({
  accent,
  className = "h-7 w-7",
}: {
  accent: string;
  className?: string;
}) {
  return (
    <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" className={className}>
      {/* Cuerpo curvo estilo krill estilizado */}
      <path
        d="M11 15C14 9.5 23 9 28 14C31.5 17.5 31 24 26.5 27.5C23.5 29.8 19 30.2 15.5 29"
        stroke={accent}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M14.5 19.5C17.5 16.5 22.5 17 24.5 20.5"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeOpacity="0.85"
      />
      {/* Antenas */}
      <path
        d="M11.5 14.5C8.5 12 6.5 12 5 13.5M10.5 17C7.5 16.5 5.8 17.5 4.8 19.2"
        stroke={accent}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeOpacity="0.8"
      />
      {/* Ojo bioluminiscente */}
      <circle cx="14.2" cy="14.2" r="2.2" fill="#ffffff" />
      <circle cx="14.5" cy="14.2" r="0.9" fill="#020617" />
      {/* Cola */}
      <path
        d="M15.5 29L10.5 32.5M15.5 29L13 34.2"
        stroke={accent}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Telemetría viva de inmersión: odómetro rodante + krill buceando + barra de zonas oceánicas */
export function DiverDepthHud({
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

    const duration = Math.min(950, Math.max(420, Math.abs(endVal - startVal) * 0.9));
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
  const maxVisualDepth = 6000;
  const pct = Math.min(100, (displayDepth / maxVisualDepth) * 100);

  return (
    <div className="relative rounded-[20px] border border-white/[0.11] bg-black/45 px-3.5 py-3 backdrop-blur-md">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {/* Ojo de buey con el krill sumergiéndose */}
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/55">
            {plunging && (
              <span
                key={`sonar-${deltaNonce}`}
                aria-hidden="true"
                className="abismo-sonar-ring pointer-events-none absolute inset-0 rounded-full border-2"
                style={{ borderColor: zone.accent }}
              />
            )}
            <div className={plunging ? "abismo-diver-plunge" : "abismo-diver-bob"}>
              <KrillExplorerMark accent={zone.accent} className="h-7 w-7" />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[22px] font-[760] leading-none tracking-tight text-white tabular-nums sm:text-[25px]">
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
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: zone.accent, boxShadow: `0 0 8px ${zone.accent}` }}
              />
              <span className="truncate font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/70">
                {zone.name}
              </span>
            </div>
          </div>
        </div>

        {!compact && (
          <div className="hidden text-right sm:block">
            <span className="block font-mono text-[10px] uppercase tracking-[0.05em] text-white/40">
              Zona actual
            </span>
            <span className="block font-mono text-[11px] text-white/70">
              {zone.subtitle.split("·")[1]?.trim() || zone.subtitle}
            </span>
          </div>
        )}
      </div>

      {/* Barra de profundidad con marcas de capas oceánicas */}
      <div className="mt-3 space-y-1.5">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className="h-full rounded-full transition-[width,background-color] duration-300 ease-out"
            style={{
              width: `${Math.max(2, pct)}%`,
              background: `linear-gradient(90deg, #38bdf8 0%, ${zone.accent} 100%)`,
              boxShadow: `0 0 12px ${zone.accent}88`,
            }}
          />
          {OCEAN_ZONES.slice(1).map((z) => {
            const left = Math.min(98, (z.minDepth / maxVisualDepth) * 100);
            return (
              <span
                key={z.id}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 w-px bg-black/75"
                style={{ left: `${left}%` }}
              />
            );
          })}
        </div>
        <div className="flex justify-between font-mono text-[9.5px] text-white/40 tabular-nums">
          <span>0 m</span>
          <span className={displayDepth >= 500 ? "text-white/75" : ""}>500 m</span>
          <span className={displayDepth >= 1500 ? "text-white/75" : ""}>1.5k</span>
          <span className={displayDepth >= 3000 ? "text-white/75" : ""}>3k</span>
          <span className={displayDepth >= 5000 ? "font-semibold text-[#22d3ee]" : ""}>5k+</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Animación central inspirada en Krillion original y OneInAMoon:
 * 1) El marcador con tu respuesta se desliza con suspense por la escala de rareza
 *    mientras los metros suben y suenan ticks ascendentes.
 * 2) Al aterrizar, cae el sello de rango con rebote + ráfaga bioluminiscente
 *    y muestra la respuesta más común y el "1 en un abismo".
 * Tocar o pulsar Enter acelera si aún está animando; si ya aterrizó, avanza.
 */
export function RarityRevealCard({
  evaluation,
  soundEnabled,
  autoAdvanceMs,
  onNext,
  nextLabel = "Siguiente pregunta",
}: {
  evaluation: AnswerEvaluation;
  soundEnabled: boolean;
  autoAdvanceMs?: number | null;
  onNext: () => void;
  nextLabel?: string;
}) {
  const [animRarity, setAnimRarity] = useState(0);
  const [animMetres, setAnimMetres] = useState(0);
  const [landed, setLanded] = useState(false);

  const rafRef = useRef<number | null>(null);
  const skippedRef = useRef(false);
  const lastStepTickRef = useRef(-1);

  const finishImmediately = () => {
    if (skippedRef.current) return;
    skippedRef.current = true;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setAnimRarity(evaluation.rarity);
    setAnimMetres(evaluation.metres);
    setLanded(true);
    abismoSfx.impact(evaluation.tier.id, soundEnabled);
  };

  useEffect(() => {
    skippedRef.current = false;
    lastStepTickRef.current = -1;
    setAnimRarity(0);
    setAnimMetres(0);
    setLanded(false);

    // Duración ligeramente mayor cuanto más rara sea (más suspense tipo Krillion!)
    const duration = Math.round(720 + evaluation.rarity * 620);
    const t0 = performance.now();

    const frame = (now: number) => {
      if (skippedRef.current) return;
      const p = Math.min(1, (now - t0) / duration);
      // Ease-out quartic: sale rápido y frena con suspense al cruzar umbrales
      const eased = 1 - Math.pow(1 - p, 4);
      const curR = evaluation.rarity * eased;
      const curM = Math.round(evaluation.metres * eased);

      setAnimRarity(curR);
      setAnimMetres(curM);

      // Ticks sonoros cada ~9% de recorrido para sensación de ruleta/escala viva
      const bucket = Math.floor(curR * 11);
      if (bucket > lastStepTickRef.current && p < 0.96) {
        lastStepTickRef.current = bucket;
        abismoSfx.tick(curR, soundEnabled);
      }

      if (p < 1) {
        rafRef.current = requestAnimationFrame(frame);
      } else {
        skippedRef.current = true;
        setAnimRarity(evaluation.rarity);
        setAnimMetres(evaluation.metres);
        setLanded(true);
        abismoSfx.impact(evaluation.tier.id, soundEnabled);
      }
    };

    rafRef.current = requestAnimationFrame(frame);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [evaluation, soundEnabled]);

  // Auto-avance suave en modo contrarreloj tras aterrizar el sello
  useEffect(() => {
    if (!landed || !autoAdvanceMs) return;
    const timer = window.setTimeout(onNext, autoAdvanceMs);
    return () => window.clearTimeout(timer);
  }, [landed, autoAdvanceMs, onNext]);

  // Atajo Enter / Espacio: primero salta la animación, luego pasa a la siguiente pregunta
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.code !== "Space") return;
      e.preventDefault();
      if (!landed) {
        finishImmediately();
      } else {
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landed, onNext, evaluation]);

  const liveTier = useMemo(() => getTierForRarity(animRarity), [animRarity]);
  const markerPct = Math.max(4, Math.min(96, animRarity * 100));
  const showBurst = landed && (evaluation.tier.id === "rara" || evaluation.tier.id === "abismal");

  return (
    <div
      onClick={() => {
        if (!landed) finishImmediately();
      }}
      className="abismo-card-in relative overflow-hidden rounded-[24px] border bg-black/60 p-4 backdrop-blur-md transition-colors duration-300 sm:p-5"
      style={{
        borderColor: landed ? evaluation.tier.border : "rgba(255,255,255,0.14)",
        boxShadow: landed ? `0 0 36px -12px ${evaluation.tier.glow}` : "none",
      }}
    >
      {/* Cabecera: tu respuesta + contador rodante de metros */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/45">
            Tu respuesta
          </span>
          <h2 className="mt-0.5 truncate text-[22px] font-[760] tracking-[-0.02em] text-white sm:text-[26px]">
            {evaluation.canonicalAnswer}
          </h2>
        </div>

        <div className="text-right">
          <span
            className="block font-mono text-[28px] font-[800] leading-none tracking-tight tabular-nums sm:text-[32px]"
            style={{ color: liveTier.color }}
          >
            +{formatMetres(animMetres)} m
          </span>
          <span className="mt-1 block font-mono text-[10.5px] uppercase tracking-[0.05em] text-white/50">
            {landed ? `~${evaluation.rarityPercent}% la diría` : "Calculando profundidad…"}
          </span>
        </div>
      </div>

      {/* Escala horizontal de rareza con marcador deslizante (Krillion × OneInAMoon) */}
      <div className="mt-5 space-y-2">
        <div className="relative pt-7">
          {/* Etiqueta flotante deslizándose sobre la barra */}
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.04em] shadow-lg transition-colors duration-150"
            style={{
              left: `${markerPct}%`,
              backgroundColor: "#090d16",
              borderColor: liveTier.border,
              color: liveTier.color,
            }}
          >
            {liveTier.emoji} {liveTier.stamp}
          </div>

          {/* Barra con 5 segmentos de rareza */}
          <div className="relative h-4 w-full overflow-hidden rounded-full border border-white/10 bg-white/[0.06]">
            {/* Relleno animado */}
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max(3, animRarity * 100)}%`,
                background:
                  "linear-gradient(90deg, #94a3b8 0%, #38bdf8 28%, #2dd4bf 55%, #a855f7 80%, #22d3ee 100%)",
                boxShadow: `0 0 18px ${liveTier.glow}`,
              }}
            />
            {/* Líneas divisorias de umbrales */}
            {[24, 48, 74, 92].map((pct) => (
              <span
                key={pct}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 w-px bg-black/75"
                style={{ left: `${pct}%` }}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.04em] text-white/45">
          <span>Todo el mundo</span>
          <span>Rara</span>
          <span className="text-[#22d3ee]/85">1 en un abismo</span>
        </div>
      </div>

      {/* Sello de impacto al aterrizar + partículas bioluminiscentes */}
      <div className="relative mt-5 flex min-h-[60px] flex-col items-center justify-center">
        {landed ? (
          <>
            {showBurst && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                {BURST_PARTICLES.map((pt) => (
                  <span
                    key={pt.id}
                    className="abismo-burst-dot"
                    style={
                      {
                        width: `${pt.size}px`,
                        height: `${pt.size}px`,
                        backgroundColor:
                          pt.id % 2 === 0 ? evaluation.tier.color : "#ffffff",
                        boxShadow: `0 0 10px ${evaluation.tier.color}`,
                        "--bx": pt.bx,
                        "--by": pt.by,
                      } as CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            <div
              className="abismo-stamp-slam inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-mono text-[13px] font-black uppercase tracking-[0.08em]"
              style={{
                backgroundColor: evaluation.tier.bg,
                borderColor: evaluation.tier.border,
                color: evaluation.tier.color,
                boxShadow: `0 0 24px ${evaluation.tier.glow}`,
              }}
            >
              {evaluation.isTopRarest ? (
                <Crown className="h-4 w-4 shrink-0" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" />
              )}
              <span>
                {evaluation.isTopRarest
                  ? "¡LA MÁS RARA DEL BANCO!"
                  : `${evaluation.tier.stamp} · ${evaluation.tier.label}`}
              </span>
            </div>

            <p className="mt-2 font-mono text-[11.5px] text-white/60 tabular-nums">
              Puesto #{evaluation.rankFromRarest} más rara de {evaluation.totalAnswers} respuestas
            </p>
          </>
        ) : (
          <p className="font-mono text-[11px] uppercase tracking-[0.06em] text-white/40">
            Toca o pulsa Enter para acelerar
          </p>
        )}
      </div>

      {/* Comparativa: más común vs 1 en un abismo (aparece al aterrizar) */}
      {landed && (
        <div className="abismo-card-in mt-4 space-y-3 border-t border-white/10 pt-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="rounded-[14px] border border-white/[0.08] bg-white/[0.04] px-3 py-2">
              <span className="block font-mono text-[9.5px] uppercase tracking-[0.06em] text-white/45">
                Más común
              </span>
              <span className="mt-0.5 block truncate text-[13px] font-semibold text-white/80">
                {evaluation.commonExample}
              </span>
            </div>

            <div className="rounded-[14px] border border-[#22d3ee]/25 bg-[#22d3ee]/[0.07] px-3 py-2">
              <span className="block font-mono text-[9.5px] uppercase tracking-[0.06em] text-[#22d3ee]/85">
                💎 1 en un abismo
              </span>
              <span className="mt-0.5 block truncate text-[13px] font-semibold text-white">
                {evaluation.rarestExample}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onNext}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full bg-white px-5 text-[14.5px] font-[700] text-black transition-transform active:scale-[0.985]"
          >
            <span>{nextLabel}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
