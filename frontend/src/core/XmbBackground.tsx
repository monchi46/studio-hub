import { useEffect, useState } from "react";
import "./XmbBackground.css";

/*
 * MonchiHub — Fondo XMB gris (estilo PS3, adaptado).
 *
 * Ondas de seda en grises planos sobre el lienzo #1a1a1a. Solo CSS/SVG:
 * sin WebGL, sin vídeo, sin librerías nuevas, sin blur ni brillo.
 * Las tres capas son rellenos planos (#262626 / #2e2e2e / #3a3a3a) con
 * opacidad baja; se mueven solo con transform (translateX), que es lo
 * más barato que puede animar el navegador.
 *
 * Protecciones de rendimiento:
 *  - Se pausa cuando la pestaña queda oculta (visibilitychange).
 *  - Se detiene con prefers-reduced-motion (regla en XmbBackground.css).
 *  - Es puramente decorativo: aria-hidden y pointer-events: none.
 *  - Solo se monta en la pantalla inicial (HubSelector), nunca dentro
 *    de Beats, Visuales, Rekordbox ni ningún otro módulo.
 */

const WAVES = [
  { fill: "#262626", opacity: 0.55, duration: "90s", top: "38%" },
  { fill: "#2e2e2e", opacity: 0.45, duration: "70s", top: "52%" },
  { fill: "#3a3a3a", opacity: 0.35, duration: "55s", top: "66%" },
];

// Dos ciclos de onda idénticos (0-1200 y 1200-2400) para que el
// translateX del -50% sea un bucle perfecto, sin salto visible.
const WAVE_PATH =
  "M0,150 C200,80 400,220 600,150 C800,80 1000,220 1200,150 " +
  "C1400,80 1600,220 1800,150 C2000,80 2200,220 2400,150 " +
  "L2400,300 L0,300 Z";

export function XmbBackground() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const onVisibility = () => setPaused(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  return (
    <div aria-hidden="true" className="xmb-bg pointer-events-none absolute inset-0 overflow-hidden">
      {WAVES.map((wave) => (
        <svg
          key={wave.fill}
          className="xmb-bg-wave"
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
    </div>
  );
}
