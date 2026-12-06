import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

const STORAGE_KEY = "studio_hub_dev_view";

interface DevViewContextValue {
  isDevView: boolean;
  canToggleDevView: boolean;
  toggleDevView: () => void;
}

const DevViewContext = createContext<DevViewContextValue>({
  isDevView: false,
  canToggleDevView: false,
  toggleDevView: () => {},
});

export function DevViewProvider({
  isAdmin,
  children,
}: {
  isAdmin: boolean;
  children: ReactNode;
}) {
  const [rawDevView, setRawDevView] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const toggleDevView = useCallback(() => {
    setRawDevView((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignorar errores de almacenamiento
      }
      return next;
    });
  }, []);

  return (
    <DevViewContext.Provider
      value={{
        isDevView: isAdmin && rawDevView,
        canToggleDevView: isAdmin,
        toggleDevView,
      }}
    >
      {children}
    </DevViewContext.Provider>
  );
}

export function useDevView(): DevViewContextValue {
  return useContext(DevViewContext);
}
