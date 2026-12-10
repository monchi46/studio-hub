import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, ChevronRight, Disc, Film, HardDrive, Music2, Radar } from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { XmbBackground } from "../core/XmbBackground";
import type { User } from "../lib/types";

interface HubSelectorProps {
  isAdmin?: boolean;
  hiddenApps?: string[];
  user?: User | null;
}

interface LauncherItem {
  id: string;
  title: string;
  devTitle: string;
  subtitle: string;
  devSubtitle: string;
  description: string;
  devDescription: string;
  to: string;
  icon: typeof Music2;
  engine: "local" | "cloud" | "cron";
  requiresBackend: boolean;
}

const LAUNCHER_APPS: LauncherItem[] = [
  {
    id: "splice",
    title: "Librería de Sonidos",
    devTitle: "Splice Vault",
    subtitle: "Samples, loops y presets",
    devSubtitle: "Librería & Motor DSP",
    description:
      "Sube tus packs en ZIP o RAR. Detectamos el BPM y la tonalidad automáticamente para que encuentres cualquier sonido en segundos.",
    devDescription:
      "Ingesta segura de packs ZIP/RAR con análisis DSP de BPM y Key, previews MP3 instantáneas en B2 y originales WAV en streaming desde Drive.",
    to: "/splice",
    icon: Music2,
    engine: "cloud",
    requiresBackend: true,
  },
  {
    id: "beats",
    title: "Mis Beats",
    devTitle: "Beats & Masters",
    subtitle: "Maquetas, versiones y enlaces",
    devSubtitle: "Proyectos, Versiones & Share",
    description:
      "Guarda tus beats, sube nuevas versiones, deja notas en el minuto exacto y compártelos con un enlace privado.",
    devDescription:
      "Sube maquetas con versionado v1/v2, picos de onda, comentarios con marca de tiempo, portadas WebP y enlaces compartidos /s/.",
    to: "/beats",
    icon: Disc,
    engine: "cloud",
    requiresBackend: true,
  },
  {
    id: "visuals",
    title: "Visuales para Reels",
    devTitle: "Visuals 9:16 IG",
    subtitle: "Vídeos verticales 9:16",
    devSubtitle: "Exportador MP4 en Cliente",
    description:
      "Crea vídeos para Instagram Reels o Stories con tu portada, la onda real de tu beat y tu estilo en segundos.",
    devDescription:
      "Generador de Reels 1080×1920 a 60 FPS en el navegador con Web Audio API, WebCodecs / FFmpeg.wasm y exportación H.264 + AAC.",
    to: "/visuals",
    icon: Film,
    engine: "local",
    requiresBackend: false,
  },
  {
    id: "radar",
    title: "Buscador de Packs",
    devTitle: "Radar de Packs",
    subtitle: "Nuevos kits y presets",
    devSubtitle: "Descubrimiento Sin Ruido",
    description:
      "Descubre nuevos drumkits, sonidos y presets actualizados cada día de las mejores comunidades de producción.",
    devDescription:
      "Catálogo limpio actualizado cada 6 horas vía GitHub Actions desde r/Drumkits, r/SerumPresets, Kits4Beats y AudioTools.",
    to: "/splice/radar",
    icon: Radar,
    engine: "cron",
    requiresBackend: true,
  },
  {
    id: "rekordbox",
    title: "Pioneer USB Sync",
    devTitle: "Rekordbox USB Engine",
    subtitle: "Prepara tu USB para CDJ / XDJ",
    devSubtitle: "Beatgrid Zero-Drift + ANLZ",
    description:
      "Analiza BPM, tonalidad Camelot, añade Hot Cues visuales y exporta tu música en formato nativo Rekordbox (PIONEER/ + Contents/).",
    devDescription:
      "Pipeline rbox + librosa/scipy con detección de transientes <150Hz, editor Canvas de Hot Cues y exportación ZIP o directa a USB.",
    to: "/rekordbox",
    icon: HardDrive,
    engine: "cloud",
    requiresBackend: true,
  },
];

// Número de notificaciones de ejemplo: no hay sistema de
// notificaciones real, es solo el cuadro de usuario del mockup.
const EXAMPLE_NOTIFICATIONS = 4;

function formatMadridDateTime(now: Date): string {
  const parts = new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Europe/Madrid",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")} ${get("hour")}:${get("minute")}`;
}

export function HubSelector({
  isAdmin = false,
  hiddenApps = [],
  user = null,
}: HubSelectorProps) {
  const { isDevView } = useDevView();
  const navigate = useNavigate();
  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleApps = LAUNCHER_APPS.filter((app) => showAllInUi || !hiddenSet.has(app.id));

  // Categorías XMB: solo los módulos visibles. La App de Escritorio
  // ya no sale en la fila del hub.
  const items: LauncherItem[] = visibleApps;

  const [selected, setSelected] = useState(0);

  // Reloj del cuadro de usuario: fecha y hora en español
  // (Europe/Madrid), actualizado cada 30 segundos.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // Pista de scroll en móvil: la fila XMB cabe ~3 módulos en pantalla
  // estrecha y el resto solo se descubre deslizando. La pista solo se
  // muestra en móvil (sm:hidden) y solo mientras quede contenido por
  // descubrir a la derecha; desaparece al llegar al final.
  const rowRef = useRef<HTMLUListElement>(null);
  const [canScrollMore, setCanScrollMore] = useState(false);
  const updateScrollHint = () => {
    const el = rowRef.current;
    if (!el) return;
    setCanScrollMore(
      el.scrollWidth > el.clientWidth + 4 &&
        el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    );
  };
  useEffect(() => {
    updateScrollHint();
    window.addEventListener("resize", updateScrollHint);
    return () => window.removeEventListener("resize", updateScrollHint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  // Si cambia la lista visible (p. ej. el admin oculta un módulo),
  // la selección nunca puede quedar fuera de rango.
  useEffect(() => {
    setSelected((prev) => Math.min(prev, Math.max(items.length - 1, 0)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  const active = items[selected] ?? items[0];
  if (!active) return null;

  const openItem = (app: LauncherItem) => {
    void navigate(app.to);
  };

  // Navegación XMB por teclado: ←/→ cambia de categoría, Enter abre.
  const onXmbKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSelected((prev) => (prev - 1 + items.length) % items.length);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSelected((prev) => (prev + 1) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      openItem(active);
    }
  };

  const username = user?.username ?? "monchi";

  return (
    <main className="relative flex min-h-dvh w-full flex-col text-white">
      <XmbBackground />

      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pb-8 pt-20 sm:px-6 sm:pb-10 sm:pt-24">
        {/* Encabezado: título y cuadro de usuario, solo en el hub.
            Sin estado del estudio en ningún sitio del hub. */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="xmb-glow text-3xl font-medium tracking-tight text-white sm:text-4xl">
            {isDevView ? "Lanzador de Aplicaciones (Dev)" : "Tu Estudio"}
          </h1>

          <div
            aria-label="Usuario"
            className="rounded-xl border border-white/25 bg-black/30 px-4 py-3 text-right shadow-lg"
          >
            <div className="flex items-center justify-end gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-sm font-semibold uppercase text-white">
                {username.charAt(0)}
              </span>
              <span className="flex items-center gap-1.5 font-mono text-xs text-white/90">
                <Bell className="h-3.5 w-3.5" />
                {EXAMPLE_NOTIFICATIONS}
              </span>
              <span className="font-mono text-sm font-medium text-white">
                {formatMadridDateTime(now)}
              </span>
            </div>
            <Link
              to="/profile"
              className="mt-1.5 block text-sm text-white/90 hover:text-white hover:underline"
            >
              {username}
            </Link>
          </div>
        </header>

        {/* XMB: fila horizontal de categorías. Un solo clic abre. */}
        <section
          aria-label="Herramientas disponibles"
          className="mt-10 flex flex-1 flex-col justify-center outline-none sm:mt-14"
          tabIndex={0}
          onKeyDown={onXmbKeyDown}
        >
          <ul
            role="list"
            aria-label="Módulos de MonchiHub"
            ref={rowRef}
            onScroll={updateScrollHint}
            className="flex items-start gap-3 overflow-x-auto pb-2 sm:gap-5"
          >
            {items.map((app, index) => {
              const Icon = app.icon;
              const isSelected = index === selected;
              return (
                <li key={app.id} className="shrink-0">
                  <button
                    type="button"
                    aria-label={isDevView ? app.devTitle : app.title}
                    onMouseEnter={() => setSelected(index)}
                    onFocus={() => setSelected(index)}
                    onClick={() => openItem(app)}
                    className="flex w-28 flex-col items-center gap-2 rounded-2xl px-1 py-2 outline-none sm:w-36"
                  >
                    <span
                      className={`flex h-24 w-24 items-center justify-center rounded-full border transition-transform duration-300 sm:h-32 sm:w-32 ${
                        isSelected
                          ? "xmb-icon-glow scale-110 border-white bg-white/15 text-white ring-2 ring-white/70"
                          : "border-white/25 bg-white/5 text-white/60 hover:text-white"
                      }`}
                    >
                      <Icon className="h-11 w-11 sm:h-14 sm:w-14" />
                    </span>
                    <span
                      className={`text-center text-sm leading-tight sm:text-base ${
                        isSelected
                          ? "xmb-glow font-semibold text-white"
                          : "font-medium text-white/60"
                      }`}
                    >
                      {isDevView ? app.devTitle : app.title}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`h-1 w-12 rounded-full ${
                        isSelected ? "bg-white shadow-[0_0_10px_rgba(255,255,255,0.9)]" : "bg-transparent"
                      }`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Pista de scroll, solo móvil y solo mientras haya más módulos */}
          {canScrollMore && (
            <p
              aria-hidden="true"
              className="mt-1 flex items-center justify-end gap-1 font-mono text-[11px] text-white/70 sm:hidden"
            >
              Desliza para ver más módulos
              <ChevronRight className="h-3.5 w-3.5 animate-pulse text-white" />
              <ChevronRight className="-ml-2.5 h-3.5 w-3.5 animate-pulse text-white" />
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
