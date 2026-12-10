import { useEffect, useState } from "react";

/*
 * MonchiHub es SOLO modo oscuro (estética [untitled]).
 * Cambios frente a la versión anterior:
 *  - BeatsThemeMode ya no admite el modo claro: es solo "dark".
 *  - getBeatsTheme ya no lee localStorage: siempre devuelve "dark".
 *  - applyBeatsTheme ya no guarda un tema: fija "dark" y emite el evento
 *    con "dark" por compatibilidad con los oyentes existentes.
 *  - useBeatsTheme devuelve siempre "dark" y su actualizador no tiene efecto.
 * Los botones de cambio de tema de BeatsLibraryPage, BeatsProjectPage,
 * BeatsSharedPage y ProfilePage deben eliminarse (ver
 * src/apps/beats/STYLE_PATCH.md): si se dejan, llamarían a un actualizador
 * sin efecto y parecerían rotos.
 */

export type BeatsThemeMode = "dark";

export function getBeatsTheme(): BeatsThemeMode {
  return "dark";
}

export function applyBeatsTheme(_mode: BeatsThemeMode): void {
  try {
    localStorage.setItem("untitled_beats_theme", "dark");
  } catch {
    // Ignorar errores de almacenamiento
  }
  window.dispatchEvent(new CustomEvent("beats-theme-change", { detail: "dark" }));
}

export function useBeatsTheme(): [BeatsThemeMode, (mode: BeatsThemeMode) => void] {
  const [mode, setMode] = useState<BeatsThemeMode>("dark");

  useEffect(() => {
    const onChange = (e: Event) => {
      const next = (e as CustomEvent<BeatsThemeMode>).detail;
      if (next === "dark") setMode("dark");
    };
    window.addEventListener("beats-theme-change", onChange);
    return () => window.removeEventListener("beats-theme-change", onChange);
  }, []);

  const update = (_next: BeatsThemeMode) => {
    // Sin efecto: MonchiHub no tiene modo claro.
  };

  return [mode, update];
}
