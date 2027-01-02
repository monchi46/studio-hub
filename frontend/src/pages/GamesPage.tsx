import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Gamepad2,
  GitBranch,
  Headphones,
  Image as ImageIcon,
  Waves,
} from "lucide-react";
import { CatMascot, type MascotVariant } from "../core/ui";

const GAMES: Array<{
  id: string;
  title: string;
  badge: string;
  desc: string;
  to: string;
  icon: typeof Headphones;
  mascot: MascotVariant;
}> = [
  {
    id: "songpop",
    title: "Songless",
    badge: "Spotify · Diario",
    desc: "Adivina el tema desde 1 segundo con categorías, Reto Diario y tus playlists.",
    to: "/songpop",
    icon: Headphones,
    mascot: "cantando",
  },
  {
    id: "abismo",
    title: "Abismo",
    badge: "Trivia · Ilimitado",
    desc: "Responde lo más nicho que se te ocurra: cuanto más rara sea tu respuesta válida, más profundo baja el gato.",
    to: "/abismo",
    icon: Waves,
    mascot: "buzo",
  },
  {
    id: "higher-lower",
    title: "Higher or Lower",
    badge: "Oyentes · Años · Spotify",
    desc: "¿Quién tiene más oyentes o qué disco salió antes? Duelos justos con artistas conocidos y tus playlists.",
    to: "/higher-lower",
    icon: ArrowUpDown,
    mascot: "dj_mesa",
  },
  {
    id: "adivina-portada",
    title: "Adivina la Portada",
    badge: "Pixelado · Diario · Spotify",
    desc: "La portada empieza súper pixelada y con cada intento se enfoca más y desbloquea pistas.",
    to: "/adivina-portada",
    icon: ImageIcon,
    mascot: "camara",
  },
  {
    id: "cadena-feats",
    title: "Cadena de Feats",
    badge: "6 Grados · Diario",
    desc: "Conecta dos artistas saltando solo por colaboraciones reales, con modo fácil y camino garantizado.",
    to: "/cadena-feats",
    icon: GitBranch,
    mascot: "vueltas",
  },
];

export default function GamesPage({ hiddenApps = [] }: { hiddenApps?: string[] }) {
  const games = GAMES.filter((g) => !hiddenApps.includes(g.id));
  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[960px] flex-col px-4 pt-2 pb-12 sm:px-6 md:pt-4">
      <Link
        to="/"
        className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--label-2)] hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Volver al inicio
      </Link>
      <header className="mt-6 mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="yt-eyebrow flex items-center gap-2">
            <Gamepad2 className="h-3.5 w-3.5" />
            MonchiHub · Para jugar · {games.length} juegos
          </p>
          <h1 className="yt-h1 mt-1">Juegos</h1>
          <p className="yt-sub mt-1.5">
            Todos los juegos musicales y de trivia de MonchiHub en un solo sitio.
          </p>
        </div>
        <CatMascot variant="gamer" size={72} className="hidden shrink-0 sm:inline-block" />
      </header>
      <section className="grid gap-3 md:grid-cols-2">
        {games.map((g) => {
          const Icon = g.icon;
          return (
            <article key={g.id} className="yt-module-card !cursor-default !gap-4 !p-5">
              <div className="flex items-start justify-between gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)]">
                  <Icon className="h-5 w-5" />
                </span>
                <CatMascot variant={g.mascot} size={52} />
              </div>
              <div className="space-y-2">
                <h2 className="text-[17px] font-[700]">{g.title}</h2>
                <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--label-3)]">
                  {g.badge}
                </p>
                <p className="text-[13.5px] leading-[1.45] text-[var(--label-2)]">{g.desc}</p>
              </div>
              <Link
                to={g.to}
                className="mt-auto inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-white px-4 text-[13.5px] font-[650] text-black transition-colors hover:bg-[var(--accent-hover)]"
              >
                Jugar a {g.title}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </article>
          );
        })}
      </section>
    </main>
  );
}
