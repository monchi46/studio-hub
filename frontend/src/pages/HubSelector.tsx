import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, ChevronRight, Disc, Download, Film, HardDrive, MonitorDown, Music2, Radar } from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { EngineBadge, OledDisplay } from "../core/ui";
import { XmbBackground } from "../core/XmbBackground";
import { DESKTOP_APP_DOWNLOAD_URL } from "../lib/api";
import type { BackendStatus, HealthResponse } from "../lib/types";

interface HubSelectorProps {
  backendStatus: BackendStatus;
  healthData: HealthResponse | null;
  isAdmin?: boolean;
  hiddenApps?: string[];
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

interface XmbItem extends LauncherItem {
  external?: boolean;
}

const DESKTOP_ITEM: XmbItem = {
  id: "desktop",
  title: "App de Escritorio",
  devTitle: "App de Escritorio",
  subtitle: "Programa para Windows",
  devSubtitle: "Tauri + Motor Local",
  description:
    "Programa para tu ordenador con arrastrar y soltar directo a tu DAW, escucha instantánea de tus carpetas y búsqueda rápida sin internet.",
  devDescription:
    "Versión standalone para Windows con Drag & Drop al DAW, Watch Folder / Cuarentena, renderizado VST local y búsqueda CLAP offline.",
  to: DESKTOP_APP_DOWNLOAD_URL,
  icon: MonitorDown,
  engine: "local",
  requiresBackend: false,
  external: true,
};

// Filas verticales del panel del módulo seleccionado (estilo XMB).
// Solo la fila "Abrir" navega; las demás son información del módulo.
const XMB_ROWS = ["open", "status", "engine"] as const;

export function HubSelector({
  backendStatus,
  healthData,
  isAdmin = false,
  hiddenApps = [],
}: HubSelectorProps) {
  const { isDevView } = useDevView();
  const navigate = useNavigate();
  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleApps = LAUNCHER_APPS.filter((app) => showAllInUi || !hiddenSet.has(app.id));
  const showDesktop = showAllInUi || !hiddenSet.has("desktop");

  // Categorías XMB: los módulos visibles más la app de escritorio.
  const items: XmbItem[] = showDesktop ? [...visibleApps, DESKTOP_ITEM] : visibleApps;

  const [selected, setSelected] = useState(0);
  const [rowFocus, setRowFocus] = useState(0);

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
    setRowFocus(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);

  const active = items[selected] ?? items[0];
  if (!active) return null;

  const statusText = (app: XmbItem) =>
    !app.requiresBackend
      ? isDevView
        ? "Ejecución inmediata en navegador"
        : "Funciona directo en tu navegador"
      : backendStatus === "online"
        ? isDevView
          ? "Conectado a Neon + B2 + Drive"
          : "Conectado a tu nube"
        : backendStatus === "waking"
          ? isDevView
            ? "Activando contenedor..."
            : "Conectando..."
          : isDevView
            ? "Modo demo local disponible"
            : "Modo sin conexión";

  const openItem = (app: XmbItem) => {
    if (app.external) {
      window.open(app.to, "_blank", "noopener,noreferrer");
    } else {
      void navigate(app.to);
    }
  };

  // Navegación XMB por teclado: ←/→ cambia de categoría, ↑/↓ mueve el
  // foco por las filas verticales, Enter abre la fila enfocada (o el
  // módulo si la fila es informativa).
  const onXmbKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSelected((prev) => (prev - 1 + items.length) % items.length);
      setRowFocus(0);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSelected((prev) => (prev + 1) % items.length);
      setRowFocus(0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setRowFocus((prev) => (prev - 1 + XMB_ROWS.length) % XMB_ROWS.length);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setRowFocus((prev) => (prev + 1) % XMB_ROWS.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      openItem(active);
    }
  };

  const isHiddenForUsers = (app: XmbItem) => isAdmin && hiddenSet.has(app.id);

  return (
    <main className="relative mx-auto min-h-[78vh] w-full max-w-7xl px-4 py-8 text-white sm:px-6 sm:py-10">
      <XmbBackground />

      <div className="relative z-10">
        {/* Encabezado limpio */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/20 pb-6">
          <div>
            <h1 className="xmb-glow text-2xl font-medium tracking-tight text-white sm:text-3xl">
              {isDevView ? "Lanzador de Aplicaciones (Dev)" : "Tu Estudio"}
            </h1>
            <p className="mt-1.5 max-w-[64ch] text-xs leading-relaxed text-white/70 sm:text-sm">
              {isDevView
                ? "Vista de desarrollador: herramientas locales en 0 ms y motor cloud en segundo plano."
                : "Elige dónde quieres trabajar hoy. Todos tus sonidos, beats y visuales reunidos en un solo lugar."}
            </p>
          </div>

          <OledDisplay className="flex items-center gap-3 px-3.5 py-2 font-mono text-[11px]">
            <span
              className={`led-dot ${
                backendStatus === "online"
                  ? "led-online"
                  : backendStatus === "waking"
                    ? "led-waking animate-pulse"
                    : "led-offline"
              }`}
            />
            <span className="text-[var(--text-secondary)]">
              {isDevView ? "SERVIDOR:" : "ESTUDIO:"}
            </span>
            <span className="font-semibold uppercase text-[var(--text-primary)]">
              {backendStatus === "online"
                ? isDevView
                  ? "ONLINE"
                  : "LISTO"
                : backendStatus === "waking"
                  ? isDevView
                    ? "ACTIVANDO..."
                    : "CONECTANDO..."
                  : isDevView
                    ? "REPOSO"
                    : "SIN CONEXIÓN"}
            </span>
          </OledDisplay>
        </header>

        {/* XMB: fila horizontal de categorías */}
        <section
          aria-label="Herramientas disponibles"
          className="mt-7 outline-none"
          tabIndex={0}
          onKeyDown={onXmbKeyDown}
        >
          <ul
            role="tablist"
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
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={isDevView ? app.devTitle : app.title}
                    onClick={() => {
                      setSelected(index);
                      setRowFocus(0);
                    }}
                    onDoubleClick={() => openItem(app)}
                    className="flex w-28 flex-col items-center gap-2 rounded-2xl px-1 py-2 outline-none transition-all duration-300 sm:w-36"
                  >
                    <span
                      className={`flex items-center justify-center rounded-full border transition-all duration-300 ${
                        isSelected
                          ? "xmb-icon-glow h-24 w-24 border-white bg-white/15 text-white ring-2 ring-white/70 sm:h-32 sm:w-32"
                          : "h-16 w-16 border-white/25 bg-white/5 text-white/60 hover:text-white sm:h-20 sm:w-20"
                      }`}
                    >
                      <Icon className={isSelected ? "h-11 w-11 sm:h-14 sm:w-14" : "h-7 w-7 sm:h-8 sm:w-8"} />
                    </span>
                    <span
                      className={`text-center leading-tight ${
                        isSelected
                          ? "xmb-glow text-sm font-semibold text-white sm:text-base"
                          : "text-xs font-medium text-white/60"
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

          {/* XMB: columna vertical del módulo seleccionado */}
          <div className="mt-4 rounded-2xl border border-white/20 bg-black/30 p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-[11px] uppercase tracking-wider text-white/60">
                {isDevView ? active.devSubtitle : active.subtitle}
              </p>
              {isHiddenForUsers(active) && (
                <span className="rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                  Oculta a usuarios
                </span>
              )}
              {isDevView && <EngineBadge mode={active.engine} />}
            </div>

            <h2 className="xmb-glow mt-2 text-2xl font-medium tracking-tight text-white sm:text-3xl">
              {isDevView ? active.devTitle : active.title}
            </h2>
            <p className="mt-2 max-w-[72ch] text-sm leading-relaxed text-white/80 sm:text-base">
              {isDevView ? active.devDescription : active.description}
            </p>

            <ul className="mt-5 space-y-1 border-t border-white/15 pt-3">
              <li>
                {active.external ? (
                  <a
                    id={`hub-card-${active.id}`}
                    href={active.to}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`flex w-full items-center justify-between rounded-[12px] px-3 py-2.5 text-sm font-medium transition-colors ${
                      rowFocus === 0
                        ? "bg-white/25 text-white shadow-[inset_3px_0_0_#ffffff]"
                        : "text-white/90"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Download className="h-4 w-4" />
                      Descargar app
                    </span>
                    <ArrowUpRight className="h-4 w-4" />
                  </a>
                ) : (
                  <Link
                    id={`hub-card-${active.id}`}
                    to={active.to}
                    className={`flex w-full items-center justify-between rounded-[12px] px-3 py-3 text-base font-semibold transition-colors ${
                      rowFocus === 0
                        ? "bg-white/25 text-white shadow-[inset_3px_0_0_#ffffff]"
                        : "text-white"
                    }`}
                  >
                    <span>{isDevView ? "Abrir módulo" : "Abrir"}</span>
                    <ArrowUpRight className="h-5 w-5" />
                  </Link>
                )}
              </li>
              <li
                className={`flex items-center justify-between rounded-[12px] px-3 py-2.5 text-sm ${
                  rowFocus === 1 ? "bg-white/20 shadow-[inset_3px_0_0_#ffffff]" : ""
                }`}
              >
                <span className="text-white/60">Estado</span>
                <span className="text-white">{statusText(active)}</span>
              </li>
              <li
                className={`flex items-center justify-between rounded-[12px] px-3 py-2.5 text-sm ${
                  rowFocus === 2 ? "bg-white/20 shadow-[inset_3px_0_0_#ffffff]" : ""
                }`}
              >
                <span className="text-white/60">Motor</span>
                <span className="font-mono text-white">
                  {active.engine === "local"
                    ? "local"
                    : active.engine === "cron"
                      ? "cron · cada 6 h"
                      : "cloud"}
                </span>
              </li>
            </ul>
          </div>
        </section>

        {/* Estado de tu nube */}
        <section aria-label="Estado de tu nube" className="mt-8">
          <OledDisplay className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
              <HardDrive className="h-4 w-4 text-[var(--accent)]" />
              <span>{isDevView ? "Infraestructura Zero-Cost Compartida" : "Conexión del Estudio"}</span>
            </div>

            <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
              <TelemetryNode
                name={isDevView ? "NEON PGVECTOR" : "BASE DE DATOS"}
                state={healthData?.services.neon_db ?? (backendStatus === "waking" ? "waking" : "standby")}
                isDevView={isDevView}
              />
              <TelemetryNode
                name={isDevView ? "BACKBLAZE B2" : "AUDIO EN LA NUBE"}
                state={healthData?.services.backblaze_b2 ?? (backendStatus === "waking" ? "waking" : "standby")}
                isDevView={isDevView}
              />
              <TelemetryNode
                name={isDevView ? "DRIVE OAUTH" : "COPIA EN DRIVE"}
                state={healthData?.services.google_drive_oauth ?? (backendStatus === "waking" ? "waking" : "standby")}
                isDevView={isDevView}
              />
            </div>
          </OledDisplay>
        </section>
      </div>
    </main>
  );
}

function TelemetryNode({
  name,
  state,
  isDevView,
}: {
  name: string;
  state: string;
  isDevView: boolean;
}) {
  const ok = state === "connected" || state === "configured";
  const label = isDevView ? state : ok ? "activo" : state === "waking" ? "conectando" : "en espera";
  return (
    <div className="flex items-center gap-2">
      <span className={`led-dot ${ok ? "led-online" : "led-offline"}`} />
      <span className="text-[var(--text-muted)]">{name}:</span>
      <span className="text-[var(--text-primary)]">{label}</span>
    </div>
  );
}
