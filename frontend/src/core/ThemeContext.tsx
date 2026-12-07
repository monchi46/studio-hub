import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { applyBeatsTheme } from "../apps/beats/theme";

export type HubThemeMode = "dark" | "light";

const HUB_THEME_KEY = "hub_theme";

interface ThemeContextValue {
  theme: HubThemeMode;
  setTheme: (next: HubThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<HubThemeMode>(() => {
    try {
      const saved = localStorage.getItem(HUB_THEME_KEY);
      return saved === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });

  useEffect(() => {
    document.documentElement.dataset.hubTheme = theme;
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem(HUB_THEME_KEY, theme);
    } catch {
      // Ignorar errores de almacenamiento
    }
    applyBeatsTheme(theme);
  }, [theme]);

  const setTheme = useCallback((next: HubThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useHubTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
