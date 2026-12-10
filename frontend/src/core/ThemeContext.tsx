import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { applyBeatsTheme } from "../apps/beats/theme";

/*
 * MonchiHub es SOLO modo oscuro (estética [untitled]).
 * Cambios frente a la versión anterior:
 *  - HubThemeMode ya no admite el modo claro: es solo "dark".
 *  - No se lee localStorage buscando un tema guardado: siempre "dark".
 *  - setTheme y toggleTheme se conservan por compatibilidad de firma, pero
 *    no tienen efecto. El botón de cambio de tema se eliminó de ShellLayout.
 *  - Se fija documentElement.dataset.theme = "dark" para que los tokens de
 *    untitled-ui-kit/tokens.css apliquen su variante oscura.
 * No se toca ninguna otra lógica: el provider y el hook son los mismos.
 */

export type HubThemeMode = "dark";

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
  const [theme] = useState<HubThemeMode>("dark");

  useEffect(() => {
    document.documentElement.dataset.hubTheme = "dark";
    document.documentElement.dataset.theme = "dark";
    document.documentElement.classList.add("dark");
    try {
      localStorage.setItem(HUB_THEME_KEY, "dark");
    } catch {
      // Ignorar errores de almacenamiento
    }
    applyBeatsTheme("dark");
  }, []);

  const setTheme = useCallback((_next: HubThemeMode) => {
    // Sin efecto: MonchiHub no tiene modo claro.
  }, []);

  const toggleTheme = useCallback(() => {
    // Sin efecto: MonchiHub no tiene modo claro.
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
