import { useEffect, useRef, useState } from "react";

export type MascotVariant =
  | "idle"
  | "cascos"
  | "ovillo"
  | "vinilo"
  | "vueltas"
  | "mosca"
  | "cansado"
  | "loading"
  | "lengua"
  | "error"
  | "sorprendido";

export const MASCOT_SRC: Record<MascotVariant, string> = {
  idle: "/mascot/idle_sentado.gif",
  cascos: "/mascot/cascos_musica.gif",
  ovillo: "/mascot/ovillo_lana.gif",
  vinilo: "/mascot/oliendo_vinilo.gif",
  vueltas: "/mascot/dando_vueltas.gif",
  mosca: "/mascot/persiguiendo_mosca.gif",
  cansado: "/mascot/tirado_cansado.gif",
  loading: "/mascot/meme_dando_vueltas.gif",
  lengua: "/mascot/meme_lengua.gif",
  error: "/mascot/meme_muyapenado.gif",
  sorprendido: "/mascot/meme_sorprendido.gif",
};

const MASCOT_LABEL: Record<MascotVariant, string> = {
  idle: "Gatito Monchi sentado",
  cascos: "Gatito escuchando música con cascos",
  ovillo: "Gatito jugando con un ovillo de lana",
  vinilo: "Gatito oliendo un vinilo",
  vueltas: "Gatito dando vueltas en su espalda",
  mosca: "Gatito persiguiendo una mosca",
  cansado: "Gatito cansado en el suelo",
  loading: "Gatito dando volteretas cargando",
  lengua: "Gatito sacando la lengua",
  error: "Gatito muy apenado por un error",
  sorprendido: "Gatito sorprendido",
};

export interface CatMascotProps {
  variant: MascotVariant;
  /** Size in px (multiples of 32/64 look sharpest, e.g. 48, 64, 80, 96, 128). */
  size?: number;
  className?: string;
  alt?: string;
  /** Click the cat to trigger a brief playful tongue-blep easter egg (default: true). */
  interactive?: boolean;
}

export function CatMascot({
  variant,
  size = 64,
  className = "",
  alt,
  interactive = true,
}: CatMascotProps) {
  const [blepping, setBlepping] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const activeVariant: MascotVariant = blepping ? "lengua" : variant;

  function handlePoke() {
    if (!interactive || variant === "lengua") return;
    setBlepping(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setBlepping(false), 1600);
  }

  return (
    <img
      src={MASCOT_SRC[activeVariant]}
      alt={alt ?? MASCOT_LABEL[activeVariant]}
      width={size}
      height={size}
      draggable={false}
      onClick={interactive ? handlePoke : undefined}
      title={interactive && variant !== "lengua" ? "Púlsame" : undefined}
      style={{
        width: size,
        height: size,
        imageRendering: "pixelated",
      }}
      className={`inline-block shrink-0 select-none object-contain ${
        interactive && variant !== "lengua"
          ? "cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-95"
          : ""
      } ${className}`}
    />
  );
}
