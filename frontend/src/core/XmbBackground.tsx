import { useEffect, useState } from "react";
import "./XmbBackground.css";

/*
 * MonchiHub — Fondo XMB rojo (estilo PS3, adaptado).
 *
 * Fondo rojo profundo a pantalla completa con ondas de seda rojas
 * fluidas, como el menú XMB de la PS3: base roja (#8e0d13 → #b3121b),
 * ondas luminosas en varios tonos de rojo y una línea de brillo
 * blanca. Solo CSS/SVG: sin WebGL, sin vídeo, sin librerías nuevas,
 * sin blur pesado. Las ondas se mueven solo con transform
 * (translateX) y las motas solo con opacity, que es lo más barato
 * que puede animar el navegador.
 *
 * Protecciones de rendimiento:
 *  - Se pausa cuando la pestaña queda oculta (visibilitychange).
 *  - Se detiene con prefers-reduced-motion (regla en XmbBackground.css).
 *  - Es puramente decorativo: aria-hidden y pointer-events: none.
 *  - Solo se monta en la pantalla inicial (HubSelector), nunca dentro
 *    de Beats, Visuales, Rekordbox ni ningún otro módulo.
 */

// Ondas de seda: rellenos rojos luminosos sobre la base roja oscura.
// Dos de ellas van en sentido contrario para dar profundidad, como
// las ondas cruzadas de la PS3.
const WAVES = [
  { fill: "#c81e1e", opacity: 0.55, duration: "26s", top: "6%", reverse: false },
  { fill: "#e5484d", opacity: 0.5, duration: "22s", top: "28%", reverse: true },
  { fill: "#ff6b6b", opacity: 0.38, duration: "30s", top: "52%", reverse: false },
  { fill: "#d42a2a", opacity: 0.5, duration: "24s", top: "74%", reverse: true },
];

// Dos ciclos de onda idénticos (0-1200 y 1200-2400) para que el
// translateX del -50% sea un bucle perfecto, sin salto visible.
// Amplitud grande (crestas en y=20, valles en y=280): ondas altas
// y visibles a pantalla completa, no solo en la parte baja.
const WAVE_PATH =
  "M0,150 C200,20 400,280 600,150 C800,20 1000,280 1200,150 " +
  "C1400,20 1600,280 1800,150 C2000,20 2200,280 2400,150 " +
  "L2400,300 L0,300 Z";

// Solo la cresta de la onda, como línea de brillo blanca.
const WAVE_LINE =
  "M0,150 C200,20 400,280 600,150 C800,20 1000,280 1200,150 " +
  "C1400,20 1600,280 1800,150 C2000,20 2200,280 2400,150";

// Motas de luz flotando, como las partículas del fondo de la PS3.
const SPARKS = [
  { left: "8%", top: "18%", size: 4, delay: "0s", duration: "5s" },
  { left: "22%", top: "64%", size: 3, delay: "1.2s", duration: "6s" },
  { left: "38%", top: "12%", size: 3, delay: "2.1s", duration: "4.5s" },
  { left: "47%", top: "78%", size: 5, delay: "0.6s", duration: "7s" },
  { left: "58%", top: "30%", size: 3, delay: "1.8s", duration: "5.5s" },
  { left: "66%", top: "8%", size: 4, delay: "0.9s", duration: "6.5s" },
  { left: "74%", top: "58%", size: 3, delay: "2.6s", duration: "4.8s" },
  { left: "83%", top: "22%", size: 5, delay: "1.5s", duration: "6.2s" },
  { left: "91%", top: "70%", size: 3, delay: "0.3s", duration: "5.2s" },
  { left: "15%", top: "88%", size: 4, delay: "2.9s", duration: "6.8s" },
];

export function XmbBackground() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const onVisibility = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return (
    <div aria-hidden="true" className="xmb-bg pointer-events-none absolute inset-0 overflow-hidden">
      {/* Base roja profunda a pantalla completa */}
      <div className="xmb-bg-base" />
      {WAVES.map((wave) => (
        <svg
          key={`${wave.fill}-${wave.top}`}
          className={`xmb-bg-wave${wave.reverse ? " xmb-bg-wave--reverse" : ""}`}
          style={{
            top: wave.top,
            animationDuration: wave.duration,
            animationPlayState: paused ? "paused" : "running",
          }}
          viewBox="0 0 2400 300"
          preserveAspectRatio="none"
        >
          <path d={WAVE_PATH} fill={wave.fill} fillOpacity={wave.opacity} />
        </svg>
      ))}
      {/* Línea de brillo sobre la onda central */}
      <svg
        className="xmb-bg-wave"
        style={{
          top: "44%",
          animationDuration: "28s",
          animationPlayState: paused ? "paused" : "running",
        }}
        viewBox="0 0 2400 300"
        preserveAspectRatio="none"
      >
        <path
          d={WAVE_LINE}
          fill="none"
          stroke="#ffffff"
          strokeOpacity={0.5}
          strokeWidth={3}
        />
      </svg>
      {/* Motas de luz */}
      {SPARKS.map((spark, index) => (
        <span
          key={index}
          className="xmb-bg-sparkle"
          style={{
            left: spark.left,
            top: spark.top,
            width: spark.size,
            height: spark.size,
            animationDelay: spark.delay,
            animationDuration: spark.duration,
            animationPlayState: paused ? "paused" : "running",
          }}
        />
      ))}
    </div>
  );
}
