import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Disc3, LogIn, LogOut, MonitorDown, RefreshCw } from "lucide-react";
import { DESKTOP_APP_DOWNLOAD_URL } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { GlobalAudioDock } from "./GlobalAudioDock";
import { Button } from "./ui";

interface ShellLayoutProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  user: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
  children: ReactNode;
}

const NAV_LINKS = [
  { to: "/", label: "Hub" },
  { to: "/splice", label: "Splice Vault" },
  { to: "/splice/radar", label: "Radar" },
  { to: "/beats", label: "Beats" },
  { to: "/visuals", label: "Visuals 9:16" },
];

export function ShellLayout({
  backendStatus,
  onRetryHealth,
  user,
  onOpenAuth,
  onLogout,
  children,
}: ShellLayoutProps) {
  const location = useLocation();

  const statusMeta = {
    waking: {
      led: "led-dot led-waking animate-pulse",
      label: "Despertando...",
    },
    online: {
      led: "led-dot led-online",
      label: "HF Online",
    },
    offline: {
      led: "led-dot led-offline",
      label: "Motor en reposo",
    },
  }[backendStatus];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] pb-28 text-[var(--text-primary)]">
      {/* Barra superior compartida */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[#0C0E12]">
        <div className="mx-auto flex h-[54px] max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              id="nav-brand-link"
              to="/"
              className="flex shrink-0 items-center gap-2.5 text-sm font-semibold tracking-tight text-[var(--text-primary)]"
            >
              <span className="oled-well flex h-8 w-8 items-center justify-center rounded-lg text-[var(--accent)]">
                <Disc3 className="h-4 w-4" />
              </span>
              <span>Studio Hub</span>
            </Link>

            {/* Navegación Desktop */}
            <nav
              aria-label="Módulos del estudio"
              className="hidden items-center gap-1 md:flex"
            >
              {NAV_LINKS.map((item) => {
                const isActive =
                  item.to === "/"
                    ? location.pathname === "/"
                    : location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      isActive
                        ? "studio-control text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <a
              id="nav-desktop-download-link"
              href={DESKTOP_APP_DOWNLOAD_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="Descargar Local Splice Desktop (Windows / Tauri)"
              className="oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)]"
            >
              <MonitorDown className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="hidden md:inline">App Escritorio</span>
            </a>

            {/* Indicador OLED discreto del motor Hugging Face Spaces (Flujo A) */}
            <button
              id="hf-health-pill"
              type="button"
              onClick={onRetryHealth}
              title="Estado del motor backend (clic para reintentar ping)"
              className="oled-well inline-flex h-8 items-center gap-2 rounded-lg px-2.5 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <span className={statusMeta.led} />
              <span className="hidden sm:inline">{statusMeta.label}</span>
              {backendStatus === "offline" && <RefreshCw className="h-3 w-3 opacity-70" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <Link
                  to="/profile"
                  title="Ver perfil y cuota"
                  className="oled-well hidden h-8 items-center rounded-lg px-2.5 font-mono text-[11px] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] lg:inline-flex"
                >
                  {user.username}
                </Link>
                <Button
                  id="nav-logout-btn"
                  variant="secondary"
                  size="sm"
                  onClick={onLogout}
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                >
                  Salir
                </Button>
              </div>
            ) : (
              <Button
                id="nav-login-btn"
                variant="primary"
                size="sm"
                onClick={onOpenAuth}
                leftIcon={<LogIn className="h-3.5 w-3.5" />}
              >
                Acceder
              </Button>
            )}
          </div>
        </div>

        {/* Barra de pestañas Mobile (< md) sin aplastar botones */}
        <nav
          aria-label="Módulos móvil"
          className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border-subtle)] bg-[#090B0E] px-4 py-1.5 whitespace-nowrap md:hidden"
        >
          {NAV_LINKS.map((item) => {
            const isActive =
              item.to === "/"
                ? location.pathname === "/"
                : location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Contenido de la vista activa */}
      {children}

      {/* Reproductor Global de Audio persistente (estilo dock) */}
      <GlobalAudioDock />
    </div>
  );
}
