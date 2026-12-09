import { useEffect, useState } from "react";

export type BeatsThemeMode = "light" | "dark";

const THEME_KEY = "untitled_beats_theme";

export function getBeatsTheme(): BeatsThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "light" ? "light" : "dark";
}

export function applyBeatsTheme(mode: BeatsThemeMode): void {
  localStorage.setItem(THEME_KEY, mode);
  window.dispatchEvent(new CustomEvent("beats-theme-change", { detail: mode }));
}

export function useBeatsTheme(): [BeatsThemeMode, (mode: BeatsThemeMode) => void] {
  const [mode, setMode] = useState<BeatsThemeMode>(getBeatsTheme);

  useEffect(() => {
    const onChange = (e: Event) => {
      const next = (e as CustomEvent<BeatsThemeMode>).detail;
      if (next === "light" || next === "dark") setMode(next);
    };
    window.addEventListener("beats-theme-change", onChange);
    return () => window.removeEventListener("beats-theme-change", onChange);
  }, []);

  const update = (next: BeatsThemeMode) => {
    setMode(next);
    applyBeatsTheme(next);
  };

  return [mode, update];
}
