import { Link } from "react-router-dom";
import { ArrowUpRight, Disc, Download, Film, HardDrive, MonitorDown, Music2, Radar } from "lucide-react";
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
    title: "Librería de Sonidos",
    subtitle: "Samples, loops y presets",
    description:
      "Sube tus packs en ZIP o RAR. Detectamos el BPM y la tonalidad automáticamente para que encuentres cualquier sonido en segundos.",
    to: "/splice",
    icon: Music2,
    engine: "cloud",
    requiresBackend: true,
  },
  {
    id: "beats",
    title: "Mis Beats",
    subtitle: "Maquetas, versiones y enlaces",
    description:
      "Guarda tus beats, sube nuevas versiones, deja notas en el minuto exacto y compártelos con un enlace privado.",
    to: "/beats",
    icon: Disc,
    engine: "cloud",
    requiresBackend: true,
  },
  {
    id: "visuals",
    title: "Visuales para Reels",
    subtitle: "Vídeos verticales 9:16",
    description:
      "Crea vídeos para Instagram Reels o Stories con tu portada, la onda real de tu beat y tu estilo en segundos.",
    to: "/visuals",
    icon: Film,
    engine: "local",
    requiresBackend: false,
  },
  {
    id: "radar",
    title: "Buscador de Packs",
    subtitle: "Nuevos kits y presets",
    description:
      "Descubre nuevos drumkits, sonidos y presets actualizados cada día de las mejores comunidades de producción.",
    to: "/splice/radar",
    icon: Radar,
    engine: "cron",
    requiresBackend: true,
  },
];

export function HubSelector({
  backendStatus,
  healthData,
  isAdmin = false,
  hiddenApps = [],
}: HubSelectorProps) {
  const hiddenSet = new Set(hiddenApps);
  const visibleApps = LAUNCHER_APPS.filter((app) => isAdmin || !hiddenSet.has(app.id));
  const showDesktop = isAdmin || !hiddenSet.has("desktop");

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
      {/* Encabezado limpio */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Tu Estudio
          </h1>
          <p className="mt-1.5 max-w-[64ch] text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
            Elige dónde quieres trabajar hoy. Todos tus sonidos, beats y visuales reunidos en un solo lugar.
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
          <span className="text-[var(--text-secondary)]">ESTUDIO:</span>
          <span className="font-semibold uppercase text-[var(--text-primary)]">
            {backendStatus === "online"
              ? "LISTO"
              : backendStatus === "waking"
                ? "CONECTANDO..."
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
            ? "Funciona directo en tu navegador"
            : backendStatus === "online"
              ? "Conectado a tu nube"
              : backendStatus === "waking"
                ? "Conectando..."
                : "Modo sin conexión";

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
                  <div className="flex items-center gap-1.5">
                    {isHiddenForUsers && (
                      <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                        Oculta a usuarios
                      </span>
                    )}
                    <EngineBadge mode={app.engine} />
                  </div>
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
                  Abrir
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
            className="studio-panel group flex flex-col justify-between rounded-xl p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820]"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
                  <MonitorDown className="h-5 w-5" />
                </div>
                <div className="flex items-center gap-1.5">
                  {isAdmin && hiddenSet.has("desktop") && (
                    <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                      Oculta a usuarios
                    </span>
                  )}
                  <EngineBadge mode="local" />
                </div>
              </div>

              <div className="mt-5">
                <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Programa para Windows
                </p>
                <h2 className="mt-1 flex items-center justify-between text-base font-semibold tracking-tight text-[var(--text-primary)]">
                  <span>App de Escritorio</span>
                  <Download className="h-4 w-4 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-y-0.5 group-hover:text-[var(--accent)]" />
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  Programa para tu ordenador con arrastrar y soltar directo a tu DAW, escucha instantánea de tus carpetas y búsqueda rápida sin internet.
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
              <span className="text-[var(--text-muted)]">Instalador para Windows</span>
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
            <span>Conexión del Estudio</span>
          </div>

          <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
            <TelemetryNode
              name="BASE DE DATOS"
              state={healthData?.services.neon_db ?? (backendStatus === "waking" ? "waking" : "standby")}
            />
            <TelemetryNode
              name="AUDIO EN LA NUBE"
              state={healthData?.services.backblaze_b2 ?? (backendStatus === "waking" ? "waking" : "standby")}
            />
            <TelemetryNode
              name="COPIA EN DRIVE"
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
  const label = ok ? "activo" : state === "waking" ? "conectando" : "en espera";
  return (
    <div className="flex items-center gap-2">
      <span className={`led-dot ${ok ? "led-online" : "led-offline"}`} />
      <span className="text-[var(--text-muted)]">{name}:</span>
      <span className="text-[var(--text-primary)]">{label}</span>
    </div>
  );
}
