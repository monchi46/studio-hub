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
  | "sorprendido"
  | "picaro"
  | "la_roca"
  | "lagrima"
  | "llorando"
  | "feliz_caotico"
  | "taladro"
  | "camara"
  | "claqueta"
  | "buzo"
  | "gamer"
  | "cantando"
  | "nube_sync"
  | "dj_mesa"
  | "turbo";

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
  picaro: "/mascot/meme_picaro.gif",
  la_roca: "/mascot/meme_la_roca.gif",
  lagrima: "/mascot/meme_lagrima_dramatica.gif",
  llorando: "/mascot/meme_llorando_triste.gif",
  feliz_caotico: "/mascot/meme_feliz_caotico.gif",
  taladro: "/mascot/meme_taladro.gif",
  camara: "/mascot/camara_digicam.gif",
  claqueta: "/mascot/editor_claqueta.gif",
  buzo: "/mascot/abismo_buzo.gif",
  gamer: "/mascot/juegos_mando.gif",
  cantando: "/mascot/songless_cantando.gif",
  nube_sync: "/mascot/monchisync_nube.gif",
  dj_mesa: "/mascot/dj_mesa.gif",
  turbo: "/mascot/spedup_turbo.gif",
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
  picaro: "Gatito con sonrisa pícara",
  la_roca: "Gatito levantando una ceja",
  lagrima: "Gatito con lágrima dramática",
  llorando: "Gatito llorando triste",
  feliz_caotico: "Gatito feliz caótico",
  taladro: "Mini gatito taladrando al gatito bizco",
  camara: "Gatito sacando fotos con su digicam",
  claqueta: "Gatito director con claqueta de cine",
  buzo: "Gatito buceando en el abismo",
  gamer: "Gatito jugando con un mando retro",
  cantando: "Gatito cantando con micrófono",
  nube_sync: "Gatito sincronizando beats a la nube",
  dj_mesa: "Gatito DJ con gafas de sol y mesa",
  turbo: "Gatito en modo spedup a toda velocidad",
};

const POKE_REACTIONS: MascotVariant[] = [
  "lengua",
  "picaro",
  "la_roca",
  "feliz_caotico",
  "taladro",
  "sorprendido",
  "camara",
  "dj_mesa",
  "turbo",
];

export interface CatMascotProps {
  variant: MascotVariant;
  /** Size in px (multiples of 32/64 look sharpest, e.g. 48, 64, 80, 96, 128). */
  size?: number;
  className?: string;
  alt?: string;
  /** Click the cat to trigger a brief playful meme reaction easter egg (default: true). */
  interactive?: boolean;
}

export function CatMascot({
  variant,
  size = 64,
  className = "",
  alt,
  interactive = true,
}: CatMascotProps) {
  const [pokeVariant, setPokeVariant] = useState<MascotVariant | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const activeVariant: MascotVariant = pokeVariant ?? variant;

  function handlePoke() {
    if (!interactive) return;
    const pool = POKE_REACTIONS.filter((v) => v !== variant);
    const next = pool[Math.floor(Math.random() * pool.length)] ?? "lengua";
    setPokeVariant(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setPokeVariant(null), 1800);
  }

  return (
    <img
      src={MASCOT_SRC[activeVariant]}
      alt={alt ?? MASCOT_LABEL[activeVariant]}
      width={size}
      height={size}
      draggable={false}
      onClick={interactive ? handlePoke : undefined}
      title={interactive ? "Púlsame" : undefined}
      style={{
        width: size,
        height: size,
        imageRendering: "pixelated",
      }}
      className={`inline-block shrink-0 select-none object-contain ${
        interactive
          ? "cursor-pointer transition-transform duration-150 hover:scale-105 active:scale-95"
          : ""
      } ${className}`}
    />
  );
}
