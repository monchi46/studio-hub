import { Link } from "react-router-dom";
import { ArrowUpRight, Disc, Download, Film, HardDrive, MonitorDown, Music2, Radar } from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { EngineBadge, OledDisplay } from "../core/ui";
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

export function HubSelector({
  backendStatus,
  healthData,
  isAdmin = false,
  hiddenApps = [],
}: HubSelectorProps) {
  const { isDevView } = useDevView();
  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleApps = LAUNCHER_APPS.filter((app) => showAllInUi || !hiddenSet.has(app.id));
  const showDesktop = showAllInUi || !hiddenSet.has("desktop");

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      {/* Encabezado limpio */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            {isDevView ? "Lanzador de Aplicaciones (Dev)" : "Tu Estudio"}
          </h1>
          <p className="mt-1.5 max-w-[64ch] text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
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

      {/* Grid de aplicaciones */}
      <section aria-label="Herramientas disponibles" className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visibleApps.map((app) => {
          const Icon = app.icon;
          const isHiddenForUsers = isAdmin && hiddenSet.has(app.id);
          const statusText = !app.requiresBackend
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

          return (
            <Link
              id={`hub-card-${app.id}`}
              key={app.id}
              to={app.to}
              className="group flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isHiddenForUsers && (
                      <span className="rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                        Oculta a usuarios
                      </span>
                    )}
                    {isDevView && <EngineBadge mode={app.engine} />}
                  </div>
                </div>

                <div className="mt-5">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    {isDevView ? app.devSubtitle : app.subtitle}
                  </p>
                  <h2 className="mt-1 flex items-center justify-between text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    <span>{isDevView ? app.devTitle : app.title}</span>
                    <ArrowUpRight className="h-4 w-4 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)]" />
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {isDevView ? app.devDescription : app.description}
                  </p>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
                <span className="text-[var(--text-muted)]">{statusText}</span>
                <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                  {isDevView ? "Abrir módulo" : "Abrir"}
                </span>
              </div>
            </Link>
          );
        })}

        {/* App de Escritorio */}
        {showDesktop && (
          <a
            id="hub-card-desktop"
            href={DESKTOP_APP_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
                  <MonitorDown className="h-5 w-5" />
                </div>
                <div className="flex items-center gap-1.5">
                  {isAdmin && hiddenSet.has("desktop") && (
                    <span className="rounded-md border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                      Oculta a usuarios
                    </span>
                  )}
                  {isDevView && <EngineBadge mode="local" />}
                </div>
              </div>

              <div className="mt-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  {isDevView ? "Tauri + Motor Local" : "Programa para Windows"}
                </p>
                <h2 className="mt-1 flex items-center justify-between text-base font-semibold tracking-tight text-[var(--text-primary)]">
                  <span>App de Escritorio</span>
                  <Download className="h-4 w-4 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-y-0.5 group-hover:text-[var(--accent)]" />
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isDevView
                    ? "Versión standalone para Windows con Drag & Drop al DAW, Watch Folder / Cuarentena, renderizado VST local y búsqueda CLAP offline."
                    : "Programa para tu ordenador con arrastrar y soltar directo a tu DAW, escucha instantánea de tus carpetas y búsqueda rápida sin internet."}
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
              <span className="text-[var(--text-muted)]">
                {isDevView ? "Instalador nativo" : "Instalador para Windows"}
              </span>
              <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                Descargar app
              </span>
            </div>
          </a>
        )}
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
