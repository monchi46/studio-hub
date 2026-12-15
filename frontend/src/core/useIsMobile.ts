import { useEffect, useState } from "react";

/**
 * true en pantallas <768px (mismo corte que el breakpoint `md` de Tailwind).
 * Se usa para ocultar YT to MP3 en móvil y para el inicio en rejilla.
 * Escucha cambios (rotación / redimensionar) sin recargar.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}
