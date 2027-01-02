import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Bug,
  CheckCircle2,
  Clapperboard,
  Code2,
  Disc,
  Film,
  Gamepad2,
  Home,
  LayoutGrid,
  Lightbulb,
  LogIn,
  LogOut,
  MessageSquarePlus,
  Music2,
  Radar,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  Wrench,
} from "lucide-react";
import { submitFeedback } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { HUB_CHANGELOG } from "./changelog";
import { useDevView } from "./DevViewContext";
import { useIsMobile } from "./useIsMobile";
import { AlertBanner, Button, CatMascot, Modal } from "./ui";

interface ShellLayoutProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  user: User | null;
  hiddenApps?: string[];
  onOpenAuth: () => void;
  onLogout: () => void;
  authChecking?: boolean;
  children: ReactNode;
  hubMode?: boolean;
}

const NAV_ITEMS = [
  { id: "hub", to: "/", label: "Inicio", shortLabel: "Inicio", devLabel: "Hub", icon: Home },
  { id: "beats", to: "/beats", label: "Beats", shortLabel: "Beats", devLabel: "Beats", icon: Disc },
  { id: "radar", to: "/splice/radar", label: "Radar", shortLabel: "Radar", devLabel: "Radar", icon: Radar },
  { id: "splice", to: "/splice", label: "Sonidos", shortLabel: "Sonidos", devLabel: "Splice", icon: Music2 },
  { id: "visuals", to: "/visuals", label: "Visuales", shortLabel: "Visuales", devLabel: "Visuals", icon: Film },
  { id: "editor", to: "/editor", label: "Editor", shortLabel: "Editor", devLabel: "Editor", icon: Clapperboard },
  { id: "juegos", to: "/juegos", label: "Juegos", shortLabel: "Juegos", devLabel: "Juegos", icon: Gamepad2 },
  { id: "aplicaciones", to: "/aplicaciones", label: "Aplicaciones", shortLabel: "Apps", devLabel: "Apps", icon: LayoutGrid },
];

export function ShellLayout({
  backendStatus,
  onRetryHealth,
  user,
  hiddenApps = [],
  onOpenAuth,
  onLogout,
  authChecking = false,
  children,
}: ShellLayoutProps) {
  const location = useLocation();
  const { isDevView, canToggleDevView, toggleDevView } = useDevView();
  const isMobile = useIsMobile();
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackKind, setFeedbackKind] = useState<"suggestion" | "bug">("suggestion");
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const isAdmin = user?.role === "admin";
  // En móvil la barra de arriba (Online + usuario/engranaje) solo vive en la
  // página principal; dentro de cada app no aparece. Escritorio intacto.
  const isHubHome = location.pathname === "/";
  const isEditorWorkspace = /^\/editor\/.+/.test(location.pathname);
  const isVisualsMobileFullscreen = isMobile && location.pathname === "/visuals";
  const showShellHeader = !isEditorWorkspace && !isVisualsMobileFullscreen && (!isMobile || isHubHome);
  const showShellTabbar = !isEditorWorkspace && !isVisualsMobileFullscreen;
  // Sin barra en móvil, el contenido asume el safe-area superior (isla/notch)
  // para que el título de la app no quede debajo; el respiro lo da el
  // pt-4/pt-2 que ya trae cada app, sin hueco extra. Excepción: el proyecto
  // de Beats (/beats/:id), el Editor (/editor/:id), Visuales móvil y /s/:slug
  // ya aplican env(safe-area-inset-top) en su cabecera propia.
  const contentOwnsSafeTop =
    /^\/beats\/.+/.test(location.pathname) ||
    isEditorWorkspace ||
    isVisualsMobileFullscreen ||
    location.pathname.startsWith("/s/");
  const contentNeedsSafeTop = isMobile && !isHubHome && !contentOwnsSafeTop;
  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const visibleLinks = NAV_ITEMS.filter((item) => showAllInUi || !hiddenSet.has(item.id));

  // Tab pill glide: la píldora activa de la barra inferior viaja a la
  // pestaña nueva; el borde delantero llega primero y el trasero alcanza
  // después (transiciones asimétricas según la dirección del salto).
  const navRef = useRef<HTMLElement>(null);
  const glidePrevRef = useRef<{ left: number; width: number } | null>(null);
  const [glide, setGlide] = useState<{
    left: number;
    width: number;
    transition: string;
  } | null>(null);

  useEffect(() => {
    function measure(animate: boolean) {
      const nav = navRef.current;
      if (!nav) return;
      const active = nav.querySelector<HTMLElement>(".yt-tab.active");
      if (!active) {
        setGlide(null);
        glidePrevRef.current = null;
        return;
      }
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      const prev = glidePrevRef.current;
      glidePrevRef.current = next;
      if (!animate || !prev) {
        setGlide({ ...next, transition: "none" });
        return;
      }
      const movingRight = next.left + next.width / 2 > prev.left + prev.width / 2;
      // Delantero primero: a la derecha manda el ancho (borde derecho),
      // a la izquierda manda el left; el otro borde llega con retraso.
      const transition = movingRight
        ? "width 0.2s var(--ease), left 0.38s var(--ease) 0.06s"
        : "left 0.2s var(--ease), width 0.38s var(--ease) 0.06s";
      setGlide({ ...next, transition });
    }
    measure(true);
    const onResize = () => measure(false);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // visibleLinks cambia con móvil/devView: remedimos al cambiar la barra.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, isMobile, isDevView, hiddenApps.join(",")]);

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
      led: "led-dot led-waking",
      label: "Servidor · Activando…",
      short: "Activando…",
    },
    online: {
      led: "led-dot led-online",
      label: "Servidor · Online",
      short: "Online",
    },
    offline: {
      led: "led-dot led-offline",
      label: "Servidor · En reposo",
      short: "En reposo",
    },
  }[backendStatus];

  return (
    <div className="min-h-dvh overflow-x-clip bg-[var(--bg)] text-[var(--text)]">
      {/* Escudo opaco en el safe-area superior para eliminar la viñeta de iOS PWA */}
      <div aria-hidden="true" className="mh-ios-status-shield" />
      {/* Barra superior discreta tipo YT to MP3 escritorio.
          En móvil solo en la principal (ver showShellHeader). */}
      {showShellHeader && (
      <header className="yt-shell-header mx-auto flex w-full max-w-6xl flex-nowrap items-center justify-between gap-2 px-4 pt-4 pb-2 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <CatMascot
            variant={backendStatus === "offline" ? "llorando" : backendStatus === "waking" ? "loading" : "idle"}
            size={30}
            className="hidden shrink-0 sm:inline-block"
          />
          <button
            id="hf-health-pill"
            type="button"
            onClick={onRetryHealth}
            title="Estado del servidor (clic para comprobar)"
            className="yt-pill-btn min-w-0"
          >
            <span className={statusMeta.led} />
            <span className="hidden sm:inline">{statusMeta.label}</span>
            <span className="truncate sm:hidden">{statusMeta.short}</span>
            {backendStatus === "offline" && <RefreshCw className="h-3 w-3 opacity-70" />}
          </button>

          {canToggleDevView && !isMobile && (
            <button
              id="nav-dev-view-toggle"
              type="button"
              onClick={toggleDevView}
              title={isDevView ? "Cambiar a Vista Usuario normal" : "Cambiar a Vista Desarrollador"}
              className={`yt-pill-btn font-mono ${
                isDevView ? "!border-white !bg-[#232326] !text-white" : ""
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{isDevView ? "Vista Dev" : "Vista Usuario"}</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {!isMobile && (
          <button
            id="nav-changelog-btn"
            type="button"
            onClick={() => setChangelogOpen(true)}
            title="Ver novedades y correcciones"
            className="yt-pill-btn"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Novedades</span>
          </button>
          )}

          {user && !isMobile && (
            <button
              id="nav-feedback-btn"
              type="button"
              onClick={() => {
                setFeedbackError(null);
                setFeedbackSuccess(null);
                setFeedbackOpen(true);
              }}
              title="Enviar sugerencia o reportar un bug"
              className="yt-pill-btn"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Feedback</span>
            </button>
          )}

          {isAdmin && !isMobile && (
            <Link
              to="/admin"
              className={`yt-pill-btn ${
                location.pathname === "/admin" ? "!border-white !bg-[#232326] !text-white" : ""
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Admin</span>
            </Link>
          )}

          {authChecking && !user ? (
            <span className="yt-pill-btn" aria-label="Verificando sesión">Sesión…</span>
          ) : user ? (
            <>
              <Link
                to="/profile"
                title="Ver perfil y cuota"
                className={`yt-pill-btn ${
                  location.pathname === "/profile" ? "!border-white !bg-[#232326] !text-white" : ""
                }`}
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span className="max-w-[72px] truncate sm:max-w-[96px]">{user.username}</span>
              </Link>
              {!isMobile && (
              <button
                id="nav-logout-btn"
                type="button"
                onClick={onLogout}
                title="Cerrar sesión"
                className="yt-pill-btn"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Salir</span>
              </button>
              )}
            </>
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

          {isMobile && (
            <button
              id="nav-options-btn"
              type="button"
              onClick={() => setOptionsOpen(true)}
              title="Opciones de usuario"
              aria-label="Opciones de usuario"
              className="yt-pill-btn shrink-0 !px-3"
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>
      )}

      {/* Contenido de la vista activa con espacio inferior para la barra flotante.
          Sin barra superior (móvil dentro de una app) el contenido asume el
          safe-area de arriba para no meterse bajo el notch. */}
      <div className={`yt-shell-content ${showShellTabbar ? "pb-24" : ""} ${contentNeedsSafeTop ? "yt-shell-content--no-topbar" : ""}`}>
        {children}
      </div>

      {/* Barra de navegación inferior flotante (idéntica a YT to MP3 escritorio) */}
      {showShellTabbar && (
      <nav
        ref={navRef}
        aria-label="Navegación principal de MonchiHub"
        className={`yt-tabbar ${glide ? "yt-tabbar--glide" : ""}`}
      >
        {glide && (
          <span
            aria-hidden="true"
            className="mh-tab-glide"
            style={{ left: glide.left, width: glide.width, transition: glide.transition }}
          />
        )}
        {visibleLinks.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.to === "/"
              ? location.pathname === "/"
              : item.to === "/aplicaciones"
                ? ["/aplicaciones", "/yt-to-mp3", "/rekordbox", "/monchi-sync", "/monchi-editor"].includes(location.pathname)
                : item.to === "/juegos"
                  ? ["/juegos", "/songpop", "/abismo", "/higher-lower", "/cadena-feats", "/adivina-portada"].includes(location.pathname)
                : location.pathname === item.to ||
                  (item.to === "/beats" && location.pathname.startsWith("/beats/")) ||
                  (item.to === "/editor" && location.pathname.startsWith("/editor/"));

          return (
            <Link
              key={item.id}
              to={item.to}
              aria-current={isActive ? "page" : undefined}
              onClick={() => {
                // Tocar la pestaña activa vuelve arriba, como en las apps
                if (isActive) window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className={`yt-tab ${isActive ? "active" : ""}`}
            >
              <Icon className="h-[17px] w-[17px] shrink-0" />
              <span className="hidden min-[480px]:inline">
                {isDevView ? item.devLabel : item.label}
              </span>
              <span className="min-[480px]:hidden">{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>
      )}


      {/* Opciones de usuario (engranaje móvil): reutiliza rutas y modales existentes */}
      <Modal open={optionsOpen} onClose={() => setOptionsOpen(false)} title="Opciones">
        <div className="space-y-2">
          {user && (
            <Link
              to="/profile"
              onClick={() => setOptionsOpen(false)}
              className="flex min-h-[48px] items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-[14px] font-[560] text-[var(--text)]"
            >
              <UserIcon className="h-4 w-4 opacity-70" />
              Perfil y cuota · {user.username}
            </Link>
          )}
          {isAdmin && (
            <Link
              to="/admin"
              onClick={() => setOptionsOpen(false)}
              className="flex min-h-[48px] items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-[14px] font-[560] text-[var(--text)]"
            >
              <ShieldCheck className="h-4 w-4 opacity-70" />
              Admin
            </Link>
          )}
          <button
            type="button"
            onClick={() => {
              setOptionsOpen(false);
              setChangelogOpen(true);
            }}
            className="flex min-h-[48px] w-full items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-left text-[14px] font-[560] text-[var(--text)]"
          >
            <Sparkles className="h-4 w-4 opacity-70" />
            Novedades
          </button>
          {user && (
            <button
              type="button"
              onClick={() => {
                setOptionsOpen(false);
                setFeedbackError(null);
                setFeedbackSuccess(null);
                setFeedbackOpen(true);
              }}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-left text-[14px] font-[560] text-[var(--text)]"
            >
              <MessageSquarePlus className="h-4 w-4 opacity-70" />
              Sugerencias y bugs
            </button>
          )}
          {canToggleDevView && (
            <button
              type="button"
              onClick={() => {
                toggleDevView();
                setOptionsOpen(false);
              }}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-left text-[14px] font-[560] text-[var(--text)]"
            >
              <Code2 className="h-4 w-4 opacity-70" />
              {isDevView ? "Cambiar a Vista Usuario" : "Cambiar a Vista Desarrollador"}
            </button>
          )}
          {user ? (
            <button
              type="button"
              onClick={() => {
                setOptionsOpen(false);
                onLogout();
              }}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-left text-[14px] font-[560] text-[var(--text)]"
            >
              <LogOut className="h-4 w-4 opacity-70" />
              Cerrar sesión
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setOptionsOpen(false);
                onOpenAuth();
              }}
              className="flex min-h-[48px] w-full items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-left text-[14px] font-[560] text-[var(--text)]"
            >
              <LogIn className="h-4 w-4 opacity-70" />
              Acceder
            </button>
          )}
        </div>
      </Modal>

      {/* Modal de Sugerencias / Bugs */}
      <Modal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        title="Sugerencias y Bugs"
        subtitle="Envía ideas o reporta cualquier fallo directamente al administrador."
      >
        <form onSubmit={(e) => void handleSendFeedback(e)} className="space-y-4">
          <div className="flex items-center justify-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-3.5 py-2.5">
            <CatMascot
              variant={feedbackKind === "bug" ? "taladro" : "picaro"}
              size={58}
              className="shrink-0"
            />
            <p className="text-[12.5px] leading-snug text-[var(--label-2)]">
              {feedbackKind === "bug"
                ? "Cuéntanos qué se ha roto para taladrar el bug cuanto antes."
                : "¿Tienes una idea buena para MonchiHub? Suéltala aquí."}
            </p>
          </div>

          <div className="yt-pill-strip grid w-full grid-cols-2">
            <button
              type="button"
              onClick={() => setFeedbackKind("suggestion")}
              className={`yt-pill-tab flex items-center justify-center gap-1.5 ${
                feedbackKind === "suggestion" ? "active" : ""
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5" />
              Sugerencia
            </button>
            <button
              type="button"
              onClick={() => setFeedbackKind("bug")}
              className={`yt-pill-tab flex items-center justify-center gap-1.5 ${
                feedbackKind === "bug" ? "active" : ""
              }`}
            >
              <Bug className="h-3.5 w-3.5" />
              Reportar Bug
            </button>
          </div>

          <div>
            <label
              htmlFor="feedback-message"
              className="mb-1.5 block text-[12px] font-semibold uppercase tracking-[0.03em] text-[var(--label-2)]"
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
              enterKeyHint="send"
              value={feedbackMsg}
              onChange={(e) => setFeedbackMsg(e.target.value)}
              placeholder={
                feedbackKind === "bug"
                  ? "Ej. Al subir un WAV desde Safari..."
                  : "Ej. Estaría genial poder..."
              }
              className="w-full rounded-[16px] border border-[var(--border)] bg-[var(--fill)] p-3.5 text-[13.5px] text-[var(--text)] placeholder:text-[var(--label-3)] transition-colors focus:border-[rgba(255,255,255,0.42)] focus:bg-[var(--fill-2)] focus:outline-none"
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
        <div className="mb-3 flex items-center gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-3.5 py-2.5">
          <CatMascot variant="feliz_caotico" size={54} className="shrink-0" />
          <p className="text-[12.5px] leading-snug text-[var(--label-2)]">
            Todas las mejoras recientes de <span className="font-semibold text-[var(--text)]">monchihub</span>, recién salidas del horno.
          </p>
        </div>
        <div className="max-h-[60dvh] space-y-3 overflow-y-auto overscroll-contain pr-1">
          {HUB_CHANGELOG.map((entry) => (
            <div
              key={entry.id}
              className="rounded-[18px] border border-[var(--border)] bg-[var(--group)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full bg-[#ffffff] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#000000]">
                  {entry.version}
                </span>
                <span className="font-mono text-[11px] text-[var(--label-3)]">{entry.date}</span>
              </div>
              <h3 className="mt-2 text-[14.5px] font-[640] text-[var(--text)]">{entry.title}</h3>

              {entry.features.length > 0 && (
                <div className="mt-3 space-y-1">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ok)]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Nuevas funciones
                  </p>
                  <ul className="space-y-1 text-[12.5px] leading-relaxed text-[var(--label-2)]">
                    {entry.features.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {entry.fixes.length > 0 && (
                <div className="mt-3 space-y-1">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--label-2)]">
                    <Wrench className="h-3.5 w-3.5" />
                    Errores corregidos
                  </p>
                  <ul className="space-y-1 text-[12.5px] leading-relaxed text-[var(--label-2)]">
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
