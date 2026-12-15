import { useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Disc,
  Download,
  Film,
  Music2,
  Radar,
  Search,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { Button } from "../core/ui";
import type { User } from "../lib/types";

interface HubSelectorProps {
  isAdmin?: boolean;
  hiddenApps?: string[];
  user?: User | null;
}

interface HubModule {
  id: string;
  title: string;
  devTitle: string;
  badge: string;
  badgeTone?: "white" | "ok" | "neutral";
  description: string;
  devDescription: string;
  to: string;
  icon: typeof Music2;
  vizType: "bars" | "explorer";
  vizCap: string;
  bars?: Array<{ h0: string; h1: string; hi?: boolean }>;
  explorerLines?: Array<{ left: string; right: string }>;
}

const HUB_MODULES: HubModule[] = [
  {
    id: "beats",
    title: "Mis Beats",
    devTitle: "Beats & Masters",
    badge: "Proyectos",
    badgeTone: "white",
    description:
      "Guarda tus maquetas con versiones v1/v2, escucha ondas al instante y compártelas con un enlace privado.",
    devDescription:
      "Versionado de maquetas, picos de onda, notas con marca de tiempo, portadas WebP y enlaces /s/.",
    to: "/beats",
    icon: Disc,
    vizType: "bars",
    vizCap: "Versiones · Enlaces /s/",
    bars: [
      { h0: "38%", h1: "74%" },
      { h0: "56%", h1: "95%", hi: true },
      { h0: "44%", h1: "66%" },
      { h0: "70%", h1: "100%", hi: true },
      { h0: "50%", h1: "82%" },
      { h0: "34%", h1: "60%" },
      { h0: "62%", h1: "92%", hi: true },
      { h0: "42%", h1: "74%" },
    ],
  },
  {
    id: "radar",
    title: "Radar de Packs",
    devTitle: "Radar de Packs",
    badge: "11 fuentes",
    badgeTone: "ok",
    description:
      "Drumkits, presets de Serum/Vital y packs actualizados cada 6 h con búsqueda exacta y descarga directa.",
    devDescription:
      "Catálogo limpio vía GitHub Actions desde r/Drumkits, r/SerumPresets, Kits4Beats y AudioTools.",
    to: "/splice/radar",
    icon: Radar,
    vizType: "bars",
    vizCap: "Búsqueda exacta · Directo",
    bars: [
      { h0: "30%", h1: "58%" },
      { h0: "48%", h1: "84%" },
      { h0: "68%", h1: "96%", hi: true },
      { h0: "52%", h1: "78%" },
      { h0: "36%", h1: "64%" },
      { h0: "60%", h1: "90%", hi: true },
      { h0: "40%", h1: "70%" },
    ],
  },
  {
    id: "splice",
    title: "Librería de Sonidos",
    devTitle: "Splice Vault",
    badge: "DSP · BPM/Key",
    badgeTone: "neutral",
    description:
      "Sube tus packs en ZIP o RAR. Detectamos BPM y tonalidad automáticamente para encontrar cualquier sonido.",
    devDescription:
      "Ingesta segura ZIP/RAR con análisis DSP de BPM/Key, previews en B2 y originales WAV en Drive.",
    to: "/splice",
    icon: Music2,
    vizType: "explorer",
    vizCap: "WAV · Previews",
    explorerLines: [
      { left: "Analog_Tape_Kick_04.wav", right: "132 · Fm" },
      { left: "UKG_Reese_Sub_Loop.wav", right: "134 · Am" },
    ],
  },
  {
    id: "visuals",
    title: "Visuales 9:16",
    devTitle: "Visuals 9:16 IG",
    badge: "Local · 60 FPS",
    badgeTone: "neutral",
    description:
      "Crea vídeos verticales para Instagram Reels o Stories con tu portada y la onda real de tu beat.",
    devDescription:
      "Exportador 1080×1920 a 60 FPS en el navegador con Web Audio API, WebCodecs / FFmpeg.wasm.",
    to: "/visuals",
    icon: Film,
    vizType: "bars",
    vizCap: "1080×1920 · H.264",
    bars: [
      { h0: "45%", h1: "78%" },
      { h0: "72%", h1: "98%", hi: true },
      { h0: "60%", h1: "88%" },
      { h0: "38%", h1: "64%" },
      { h0: "66%", h1: "94%", hi: true },
      { h0: "46%", h1: "72%" },
    ],
  },
];

export function HubSelector({
  isAdmin = false,
  hiddenApps = [],
  user = null,
}: HubSelectorProps) {
  const { isDevView } = useDevView();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleModules = HUB_MODULES.filter((m) => showAllInUi || !hiddenSet.has(m.id));
  const showDesktopApp = showAllInUi || !hiddenSet.has("rekordbox");

  function handleQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      navigate("/splice/radar");
      return;
    }
    const matched = visibleModules.find(
      (m) =>
        m.title.toLowerCase().includes(q.toLowerCase()) ||
        m.id.toLowerCase().includes(q.toLowerCase()),
    );
    if (matched) {
      navigate(matched.to);
      return;
    }
    navigate(`/splice/radar?q=${encodeURIComponent(q)}`);
  }

  return (
    <main className="yt-enter mx-auto max-w-[960px] px-4 pt-4 pb-8 sm:px-6">
      <div className="yt-eyebrow">
        MonchiHub · {user?.username ? `@${user.username}` : "Tu Estudio"}
      </div>
      <h1 className="yt-h1 mt-1">{isDevView ? "Inicio (Dev)" : "Inicio"}</h1>
      <p className="yt-sub mt-1.5">
        Todas tus herramientas de producción, maquetas y packs en una sola interfaz limpia y directa.
      </p>

      {/* Buscador rápido tipo campo principal de YT to MP3 */}
      <form onSubmit={handleQuickSearch} className="yt-field mt-5">
        <Search className="h-[17px] w-[17px] shrink-0 text-[var(--label-3)]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar un pack en Radar o saltar a un módulo…"
          aria-label="Buscar pack o módulo"
        />
        <Button
          type="submit"
          variant="primary"
          size="md"
          rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
          className="!min-h-[38px]"
        >
          Buscar
        </Button>
      </form>

      {/* Módulos principales en grid de 2 columnas con mini-visualizadores */}
      <div className="yt-group-label mt-6 mb-2 px-1">
        <span>Módulos principales</span>
        <span className="yt-hint">{visibleModules.length} activos</span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {visibleModules.map((mod) => {
          const Icon = mod.icon;
          const pillClass =
            mod.badgeTone === "white"
              ? "bg-[#ffffff] text-[#000000]"
              : mod.badgeTone === "ok"
                ? "bg-[rgba(143,214,164,0.13)] text-[var(--ok)]"
                : "bg-[var(--fill)] text-[var(--label-2)]";

          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => navigate(mod.to)}
              className="yt-module-card"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
                    <Icon className="h-[17px] w-[17px]" />
                  </span>
                  <strong className="truncate text-[16px] font-[660] tracking-[-0.015em] text-[var(--text)]">
                    {isDevView ? mod.devTitle : mod.title}
                  </strong>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${pillClass}`}
                >
                  {mod.badge}
                </span>
              </div>

              <p className="text-[13px] leading-[1.42] text-[var(--label-2)]">
                {isDevView ? mod.devDescription : mod.description}
              </p>

              {mod.vizType === "bars" && mod.bars ? (
                <div className="yt-mini-viz">
                  <div className="yt-viz-bars">
                    {mod.bars.map((b, i) => (
                      <span
                        key={i}
                        className={`yt-viz-bar ${b.hi ? "hi" : ""}`}
                        style={{ "--h0": b.h0, "--h1": b.h1 } as CSSProperties}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[11px] text-[var(--label-3)]">{mod.vizCap}</span>
                </div>
              ) : mod.explorerLines ? (
                <div className="yt-explorer-mini">
                  {mod.explorerLines.map((line, i) => (
                    <div key={i} className="yt-exp-line">
                      <span className="truncate">{line.left}</span>
                      <span className="shrink-0 text-[var(--label-3)]">{line.right}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Grupo inferior: App de escritorio + accesos rápidos */}
      <div className="yt-group-label mt-6 mb-2 px-1">
        <span>Escritorio y cuenta</span>
        <span className="yt-hint">Accesos rápidos</span>
      </div>

      <div className="yt-group divide-y divide-[var(--separator)]">
        {showDesktopApp && (
          <button
            type="button"
            onClick={() => navigate("/yt-to-mp3")}
            className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--group-2)]"
          >
            <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
              <Download className="h-[17px] w-[17px]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14.5px] font-[620] text-[var(--text)]">
                YT to MP3 + RBXport (Windows)
              </div>
              <div className="truncate text-[12.5px] text-[var(--label-2)]">
                Descarga de Spotify, SoundCloud y YouTube + análisis RGB y exportación a USB Pioneer.
              </div>
            </div>
            <span className="hidden rounded-full bg-[rgba(143,214,164,0.13)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ok)] sm:inline-block">
              Escritorio
            </span>
            <span className="rounded-full bg-[#ffffff] px-3 py-1 text-[12px] font-semibold text-[#000000]">
              Abrir
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => navigate("/profile")}
          className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--group-2)]"
        >
          <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
            <UserIcon className="h-[17px] w-[17px]" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14.5px] font-[620] text-[var(--text)]">
              Tu perfil y cuota de almacenamiento
            </div>
            <div className="truncate text-[12.5px] text-[var(--label-2)]">
              Gestiona tus enlaces sociales, almacenamiento en la nube y contraseña.
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--label-3)]" />
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={() => navigate("/admin")}
            className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--group-2)]"
          >
            <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
              <ShieldCheck className="h-[17px] w-[17px]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14.5px] font-[620] text-[var(--text)]">
                Consola de Administración
              </div>
              <div className="truncate text-[12.5px] text-[var(--label-2)]">
                Solicitudes de acceso, cuentas, visibilidad de módulos y feedback.
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[var(--label-3)]" />
          </button>
        )}
      </div>
    </main>
  );
}
