import { Link } from "react-router-dom";
import { ArrowUpRight, Disc, Download, Film, HardDrive, MonitorDown, Music2, Radar } from "lucide-react";
import { EngineBadge, OledDisplay, SurfaceCard } from "../core/ui";
import { DESKTOP_APP_DOWNLOAD_URL } from "../lib/api";
import type { BackendStatus, HealthResponse } from "../lib/types";

interface HubSelectorProps {
  backendStatus: BackendStatus;
  healthData: HealthResponse | null;
}

interface LauncherItem {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  to: string;
  icon: typeof Music2;
  engine: "local" | "cloud" | "cron";
  requiresBackend: boolean;
}

const LAUNCHER_APPS: LauncherItem[] = [
  {
    id: "splice",
    title: "Splice Vault",
    subtitle: "Librería & Motor DSP",
    description:
      "Ingesta segura de packs ZIP/RAR con análisis DSP de BPM y Key, previews Opus instantáneas en B2 y originales WAV en streaming desde Drive.",
    to: "/splice",
    icon: Music2,
    engine: "cloud",
    requiresBackend: true,
  },
  {
    id: "visuals",
    title: "Visuals 9:16 IG",
    subtitle: "Exportador MP4 en Cliente",
    description:
      "Generador de Reels 1080×1920 a 60 FPS en el navegador con espectro Web Audio API, Safe Zones de Instagram y exportación H.264 + AAC.",
    to: "/visuals",
    icon: Film,
    engine: "local",
    requiresBackend: false,
  },
  {
    id: "radar",
    title: "Radar de Packs",
    subtitle: "Descubrimiento Sin Ruido",
    description:
      "Catálogo limpio actualizado cada 6 horas vía GitHub Actions desde r/Drumkits, r/SerumPresets, Kits4Beats y AudioTools.",
    to: "/splice/radar",
    icon: Radar,
    engine: "cron",
    requiresBackend: true,
  },
];

export function HubSelector({ backendStatus, healthData }: HubSelectorProps) {
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      {/* Encabezado limpio sin clichés visuales */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Lanzador de Aplicaciones
          </h1>
          <p className="mt-1.5 max-w-[64ch] text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
            Selecciona un módulo de trabajo. Las herramientas locales abren en 0 ms; el motor cloud
            en Hugging Face Spaces se activa en segundo plano mientras navegas.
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
          <span className="text-[var(--text-secondary)]">MOTOR HF:</span>
          <span className="font-semibold uppercase text-[var(--text-primary)]">
            {backendStatus === "online"
              ? "ONLINE"
              : backendStatus === "waking"
                ? "DESPERTANDO..."
                : "REPOSO"}
          </span>
        </OledDisplay>
      </header>

      {/* Grid de aplicaciones modulares */}
      <section aria-label="Aplicaciones disponibles" className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {LAUNCHER_APPS.map((app) => {
          const Icon = app.icon;
          const statusText = !app.requiresBackend
            ? "Ejecución inmediata en navegador"
            : backendStatus === "online"
              ? "Conectado a Neon + B2 + Drive"
              : backendStatus === "waking"
                ? "Despertando contenedor Docker..."
                : "Modo demo local disponible";

          return (
            <Link
              id={`hub-card-${app.id}`}
              key={app.id}
              to={app.to}
              className="studio-panel group flex flex-col justify-between rounded-xl p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <EngineBadge mode={app.engine} />
                </div>

                <div className="mt-5">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    {app.subtitle}
                  </p>
                  <h2 className="mt-1 flex items-center justify-between text-base font-semibold tracking-tight text-[var(--text-primary)]">
                    <span>{app.title}</span>
                    <ArrowUpRight className="h-4 w-4 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)]" />
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {app.description}
                  </p>
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
                <span className="text-[var(--text-muted)]">{statusText}</span>
                <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                  Abrir módulo
                </span>
              </div>
            </Link>
          );
        })}

        {/* App de Escritorio Local Splice (Tauri) */}
        <a
          id="hub-card-desktop"
          href={DESKTOP_APP_DOWNLOAD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="studio-panel group flex flex-col justify-between rounded-xl p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820]"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
                <MonitorDown className="h-5 w-5" />
              </div>
              <EngineBadge mode="local" />
            </div>

            <div className="mt-5">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Tauri + Motor Local
              </p>
              <h2 className="mt-1 flex items-center justify-between text-base font-semibold tracking-tight text-[var(--text-primary)]">
                <span>App de Escritorio</span>
                <Download className="h-4 w-4 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-y-0.5 group-hover:text-[var(--accent)]" />
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                Versión standalone para Windows con Drag &amp; Drop directo al DAW, Watch Folder /
                Cuarentena, renderizado VST local y búsqueda CLAP offline.
              </p>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
            <span className="text-[var(--text-muted)]">Instalador nativo</span>
            <span className="font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
              Descargar app
            </span>
          </div>
        </a>

        {/* Módulo preparado para escalabilidad (Beats & Masters) */}
        <SurfaceCard padding="md" className="flex flex-col justify-between opacity-85">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--text-muted)]">
                <Disc className="h-5 w-5" />
              </div>
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                Schema listo
              </span>
            </div>

            <div className="mt-5">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Plantilla de Escalabilidad
              </p>
              <h2 className="mt-1 text-base font-semibold tracking-tight text-[var(--text-secondary)]">
                Beats & Masters
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                Infraestructura preparada en Neon (<code className="text-[var(--text-secondary)]">beats.tracks</code>),
                Backblaze B2 (<code className="text-[var(--text-secondary)]">/beats-stream/</code>) y Google Drive.
              </p>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 font-mono text-[11px] text-[var(--text-muted)]">
            <span>docs/ADDING_NEW_APP.md</span>
            <span>3 pasos</span>
          </div>
        </SurfaceCard>
      </section>

      {/* Telemetría de almacenamiento compartido */}
      <section aria-label="Estado de servicios compartidos" className="mt-8">
        <OledDisplay className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
            <span>Infraestructura Zero-Cost Compartida</span>
          </div>

          <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
            <TelemetryNode
              name="NEON PGVECTOR"
              state={healthData?.services.neon_db ?? (backendStatus === "waking" ? "waking" : "standby")}
            />
            <TelemetryNode
              name="BACKBLAZE B2"
              state={healthData?.services.backblaze_b2 ?? (backendStatus === "waking" ? "waking" : "standby")}
            />
            <TelemetryNode
              name="DRIVE OAUTH"
              state={healthData?.services.google_drive_oauth ?? (backendStatus === "waking" ? "waking" : "standby")}
            />
          </div>
        </OledDisplay>
      </section>
    </main>
  );
}

function TelemetryNode({ name, state }: { name: string; state: string }) {
  const ok = state === "connected" || state === "configured";
  return (
    <div className="flex items-center gap-2">
      <span className={`led-dot ${ok ? "led-online" : "led-offline"}`} />
      <span className="text-[var(--text-muted)]">{name}:</span>
      <span className="text-[var(--text-primary)]">{state}</span>
    </div>
  );
}
