import { useEffect, useState } from "react";
import "./XmbBackground.css";

/*
 * MonchiHub — Fondo XMB gris (estilo PS3, adaptado).
 *
 * Ondas de seda en grises planos sobre el lienzo #1a1a1a. Solo CSS/SVG:
 * sin WebGL, sin vídeo, sin librerías nuevas, sin blur ni brillo.
 * Las tres capas grises son rellenos planos (#333333 / #404040 /
 * #4d4d4d) con opacidad alta (0,65-0,75) y duraciones de 25-30 s, para
 * que la animación se vea claramente también en móvil, donde antes
 * (opacidad 0,35-0,55, 55-90 s) casi no se notaba. Una cuarta onda
 * fina en amarillo #f5c518 (opacidad 0,25, solo trazo) marca el acento
 * sin dominar. Se mueven solo con transform (translateX), que es lo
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
  { fill: "#333333", opacity: 0.75, duration: "30s", top: "30%" },
  { fill: "#404040", opacity: 0.7, duration: "27s", top: "48%" },
  { fill: "#4d4d4d", opacity: 0.65, duration: "25s", top: "66%" },
];

// Dos ciclos de onda idénticos (0-1200 y 1200-2400) para que el
// translateX del -50% sea un bucle perfecto, sin salto visible.
// Amplitud mayor que antes (crestas en y=40, valles en y=260) para
// que las ondas sean más altas y visibles.
const WAVE_PATH =
  "M0,150 C200,40 400,260 600,150 C800,40 1000,260 1200,150 " +
  "C1400,40 1600,260 1800,150 C2000,40 2200,260 2400,150 " +
  "L2400,300 L0,300 Z";

// Solo la cresta de la onda, como trazo fino amarillo.
const WAVE_LINE =
  "M0,150 C200,40 400,260 600,150 C800,40 1000,260 1200,150 " +
  "C1400,40 1600,260 1800,150 C2000,40 2200,260 2400,150";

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
      <svg
        className="xmb-bg-wave"
        style={{
          top: "58%",
          animationDuration: "28s",
          animationPlayState: paused ? "paused" : "running",
        }}
        viewBox="0 0 2400 300"
        preserveAspectRatio="none"
      >
        <path
          d={WAVE_LINE}
          fill="none"
          stroke="#f5c518"
          strokeOpacity={0.25}
          strokeWidth={4}
        />
      </svg>
    </div>
  );
}
