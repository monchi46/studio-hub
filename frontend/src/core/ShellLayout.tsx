import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Bug,
  CheckCircle2,
  Code2,
  Disc3,
  Lightbulb,
  LogIn,
  LogOut,
  MessageSquarePlus,
  MonitorDown,
  Moon,
  RefreshCw,
  Send,
  Sparkles,
  Sun,
  Wrench,
} from "lucide-react";
import { DESKTOP_APP_DOWNLOAD_URL, submitFeedback } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { HUB_CHANGELOG } from "./changelog";
import { useDevView } from "./DevViewContext";
import { useHubTheme } from "./ThemeContext";
import { AlertBanner, Button, Modal } from "./ui";

interface ShellLayoutProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  user: User | null;
  hiddenApps?: string[];
  onOpenAuth: () => void;
  onLogout: () => void;
  children: ReactNode;
}

const NAV_LINKS = [
  { id: "hub", to: "/", label: "Inicio", devLabel: "Hub" },
  { id: "splice", to: "/splice", label: "Sonidos", devLabel: "Splice Vault" },
  { id: "radar", to: "/splice/radar", label: "Packs", devLabel: "Radar" },
  { id: "beats", to: "/beats", label: "Beats", devLabel: "Beats" },
  { id: "visuals", to: "/visuals", label: "Visuales", devLabel: "Visuals 9:16" },
  { id: "rekordbox", to: "/rekordbox", label: "USB DJ", devLabel: "Pioneer USB" },
];

export function ShellLayout({
  backendStatus,
  onRetryHealth,
  user,
  hiddenApps = [],
  onOpenAuth,
  onLogout,
  children,
}: ShellLayoutProps) {
  const location = useLocation();
  const { isDevView, canToggleDevView, toggleDevView } = useDevView();
  const { theme, toggleTheme } = useHubTheme();
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackKind, setFeedbackKind] = useState<"suggestion" | "bug">("suggestion");
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const isAdmin = user?.role === "admin";
  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleLinks = NAV_LINKS.filter((item) => showAllInUi || !hiddenSet.has(item.id));
  const showDesktopDownload = showAllInUi || !hiddenSet.has("desktop");

  async function handleSendFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (feedbackMsg.trim().length < 3) return;
    setFeedbackSending(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      await submitFeedback({
        kind: feedbackKind,
        message: feedbackMsg.trim(),
        page_path: location.pathname,
      });
      setFeedbackMsg("");
      setFeedbackSuccess("¡Gracias! Tu mensaje ha llegado al panel de administración.");
      setTimeout(() => {
        setFeedbackOpen(false);
        setFeedbackSuccess(null);
      }, 1400);
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "No se pudo enviar el feedback");
    } finally {
      setFeedbackSending(false);
    }
  }

  const statusMeta = {
    waking: {
      led: "led-dot led-waking animate-pulse",
      label: "Activando...",
    },
    online: {
      led: "led-dot led-online",
      label: "Online",
    },
    offline: {
      led: "led-dot led-offline",
      label: "En reposo",
    },
  }[backendStatus];

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Barra superior compartida */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur">
        <div className="mx-auto flex h-[54px] max-w-7xl items-center justify-between gap-2 px-3 sm:gap-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              id="nav-brand-link"
              to="/"
              className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-[var(--text-primary)]"
            >
              <span className="oled-well flex h-8 w-8 items-center justify-center rounded-lg text-[var(--accent)]">
                <Disc3 className="h-4 w-4" />
              </span>
              <span className="hidden xs:inline sm:inline">Studio Hub</span>
            </Link>

            {/* Navegación Desktop */}
            <nav
              aria-label="Módulos del estudio"
              className="hidden items-center gap-1 md:flex"
            >
              {visibleLinks.map((item) => {
                const isActive =
                  item.to === "/"
                    ? location.pathname === "/"
                    : location.pathname === item.to ||
                      (item.to === "/beats" && location.pathname.startsWith("/beats/"));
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
                    {isDevView ? item.devLabel : item.label}
                  </Link>
                );
              })}
              {isAdmin && (
                <Link
                  to="/admin"
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    location.pathname === "/admin"
                      ? "studio-control text-[var(--accent)]"
                      : "text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--accent)]"
                  }`}
                >
                  Admin
                </Link>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              id="nav-changelog-btn"
              type="button"
              onClick={() => setChangelogOpen(true)}
              title="Ver novedades y correcciones"
              className="oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)] sm:px-2.5"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="hidden lg:inline">Novedades</span>
            </button>

            <button
              id="nav-theme-toggle"
              type="button"
              onClick={toggleTheme}
              title={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
              aria-label={theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
              className="oled-well inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)]"
            >
              {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            {canToggleDevView && (
              <button
                id="nav-dev-view-toggle"
                type="button"
                onClick={toggleDevView}
                title={isDevView ? "Cambiar a Vista Usuario normal" : "Cambiar a Vista Desarrollador"}
                className={`oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-2 font-mono text-[11px] font-medium transition-colors sm:px-2.5 ${
                  isDevView
                    ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                    : "text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isDevView ? "Vista Dev" : "Vista Usuario"}</span>
              </button>
            )}

            {user && (
              <button
                id="nav-feedback-btn"
                type="button"
                onClick={() => {
                  setFeedbackError(null);
                  setFeedbackSuccess(null);
                  setFeedbackOpen(true);
                }}
                title="Enviar sugerencia o reportar un bug"
                className="oled-well inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)] sm:px-2.5"
              >
                <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span className="hidden sm:inline">Feedback</span>
              </button>
            )}

            {showDesktopDownload && (
              <a
                id="nav-desktop-download-link"
                href={DESKTOP_APP_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="Descargar App de Escritorio"
                className="oled-well hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)] md:inline-flex"
              >
                <MonitorDown className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span className="hidden lg:inline">App Escritorio</span>
              </a>
            )}

            <button
              id="hf-health-pill"
              type="button"
              onClick={onRetryHealth}
              title="Estado del servidor (clic para comprobar)"
              className="oled-well hidden h-8 items-center gap-2 rounded-lg px-2.5 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:inline-flex"
            >
              <span className={statusMeta.led} />
              <span className="hidden md:inline">{statusMeta.label}</span>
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

        {/* Barra de pestañas Mobile (< md) */}
        <nav
          aria-label="Módulos móvil"
          className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 whitespace-nowrap md:hidden"
        >
          {visibleLinks.map((item) => {
            const isActive =
              item.to === "/"
                ? location.pathname === "/"
                : location.pathname === item.to ||
                  (item.to === "/beats" && location.pathname.startsWith("/beats/"));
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
                {isDevView ? item.devLabel : item.label}
              </Link>
            );
          })}
          {isAdmin && (
            <Link
              to="/admin"
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                location.pathname === "/admin"
                  ? "studio-control text-[var(--accent)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--accent)]"
              }`}
            >
              Admin
            </Link>
          )}
        </nav>
      </header>

      {/* Contenido de la vista activa */}
      {children}

      {/* Modal de Sugerencias / Bugs */}
      <Modal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        title="Sugerencias y Bugs"
        subtitle="Envía ideas o reporta cualquier fallo directamente al administrador."
      >
        <form onSubmit={(e) => void handleSendFeedback(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFeedbackKind("suggestion")}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                feedbackKind === "suggestion"
                  ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5" />
              Sugerencia
            </button>
            <button
              type="button"
              onClick={() => setFeedbackKind("bug")}
              className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                feedbackKind === "bug"
                  ? "border-rose-500/60 bg-rose-500/15 text-rose-300"
                  : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Bug className="h-3.5 w-3.5" />
              Reportar Bug
            </button>
          </div>

          <div>
            <label
              htmlFor="feedback-message"
              className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              {feedbackKind === "bug"
                ? "¿Qué ha fallado y cómo reproducirlo?"
                : "¿Qué te gustaría añadir o mejorar en el Hub?"}
            </label>
            <textarea
              id="feedback-message"
              required
              minLength={3}
              maxLength={1500}
              rows={4}
              value={feedbackMsg}
              onChange={(e) => setFeedbackMsg(e.target.value)}
              placeholder={
                feedbackKind === "bug"
                  ? "Ej. Al subir un WAV desde Safari..."
                  : "Ej. Estaría genial poder..."
              }
              className="oled-well w-full rounded-lg p-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {feedbackError && <AlertBanner tone="error">{feedbackError}</AlertBanner>}
          {feedbackSuccess && <AlertBanner tone="success">{feedbackSuccess}</AlertBanner>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setFeedbackOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={feedbackSending}
              leftIcon={<Send className="h-3.5 w-3.5" />}
            >
              Enviar
            </Button>
          </div>
        </form>
      </Modal>

      {/* Tablón de Novedades y Actualizaciones */}
      <Modal
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
        title="Novedades y Actualizaciones"
      >
        <div className="max-h-[68vh] space-y-5 overflow-y-auto pr-1">
          {HUB_CHANGELOG.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]">
                  {entry.version}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {entry.date}
                </span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                {entry.title}
              </h3>

              {entry.features.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Nuevas funciones
                  </p>
                  <ul className="space-y-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {entry.features.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {entry.fixes.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                    <Wrench className="h-3.5 w-3.5" />
                    Errores corregidos
                  </p>
                  <ul className="space-y-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {entry.fixes.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
