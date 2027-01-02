import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import { PlayerProvider, useGlobalPlayer } from "./core/audio/PlayerContext";
import { DevViewProvider } from "./core/DevViewContext";
import { ThemeProvider } from "./core/ThemeContext";
import { AuthModal } from "./core/LoginView";
import { ShellLayout } from "./core/ShellLayout";
import { AlertBanner, CatMascot, Skeleton } from "./core/ui";
import { ApiError, fetchBeatProjects, fetchCurrentUser, getToken, pingBackendHealth, setToken } from "./lib/api";
import type { BackendStatus, User } from "./lib/types";
import { HubSelector } from "./pages/HubSelector";
import { PrivacyPage, TermsPage } from "./pages/LegalPages";
import { WelcomePage } from "./pages/WelcomePage";
import { isMonchiEditorDesktop } from "./apps/editor/desktopBridge";

const DesktopEditorBar = lazy(() =>
  import("./apps/editor/DesktopEditorBar").then((m) => ({ default: m.DesktopEditorBar }))
);
const SpliceApp = lazy(() => import("./apps/splice/SpliceApp"));
const RadarView = lazy(() => import("./apps/splice/RadarView"));
const VisualsApp = lazy(() => import("./apps/visuals/VisualsApp"));
const EditorProjectsPage = lazy(() => import("./apps/editor/EditorProjectsPage"));
const EditorWorkspacePage = lazy(() => import("./apps/editor/EditorWorkspacePage"));
const YtToMp3Page = lazy(() => import("./apps/ytmp3/YtToMp3Page"));
const MonchiSyncPage = lazy(() => import("./apps/monchisync/MonchiSyncPage"));
const DigicamPage = lazy(() => import("./apps/digicam/DigicamPage"));
const SongPopPage = lazy(() => import("./apps/songpop/SongPopPage"));
const MonchiEditorDownloadPage = lazy(() => import("./apps/editor/MonchiEditorDownloadPage"));
const AdminApp = lazy(() => import("./apps/admin/AdminApp"));
const BeatsLibraryPage = lazy(() => import("./apps/beats/BeatsLibraryPage"));
const BeatsProjectPage = lazy(() => import("./apps/beats/BeatsProjectPage"));
const BeatsSharedPage = lazy(() => import("./apps/beats/BeatsSharedPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const ApplicationsPage = lazy(() => import("./pages/ApplicationsPage"));
const GamesPage = lazy(() => import("./pages/GamesPage"));
const AbismoPage = lazy(() => import("./apps/abismo/AbismoPage"));
const HigherLowerPage = lazy(() => import("./apps/games/HigherLowerPage"));
const FeatChainPage = lazy(() => import("./apps/games/FeatChainPage"));
const CoverGuessPage = lazy(() => import("./apps/games/CoverGuessPage"));

const DEMO_USER_STORAGE_KEY = "studio_hub_demo_user";

function RouteSkeleton() {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6" role="status">
      <div className="flex flex-col items-center justify-center gap-2 py-4">
        <CatMascot variant="loading" size={76} interactive={false} />
        <span className="font-mono text-xs text-[var(--label-2)]">Cargando…</span>
      </div>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function BootLoadingScreen({ sessionCheck = false }: { sessionCheck?: boolean }) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!sessionCheck) return;
    const timer = window.setTimeout(() => setSlow(true), 5000);
    return () => window.clearTimeout(timer);
  }, [sessionCheck]);

  return (
    <div
      className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] px-6 text-center text-[var(--text-secondary)]"
      role="status"
    >
      {slow ? (
        <>
          <CatMascot variant="cansado" size={112} interactive={false} />
          <span className="max-w-sm text-sm leading-relaxed">
            Parece que nadie se conectó recientemente, puede que tarde 20-30 segundos en cargar...
          </span>
          <span className="max-w-sm text-sm leading-relaxed">
            Espera por favor, estamos arrancando.
          </span>
        </>
      ) : (
        <>
          <CatMascot variant="loading" size={88} interactive={false} />
          <span className="font-mono text-xs">Verificando sesión...</span>
        </>
      )}
    </div>
  );
}

class RouteErrorBoundaryInner extends Component<
  { children: ReactNode; resetKey?: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey?: string }) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <main className="mx-auto flex max-w-2xl flex-col items-center gap-4 px-4 py-12 text-center sm:px-6">
          <CatMascot variant="error" size={96} />
          <div className="w-full text-left">
            <AlertBanner tone="error">
              Error al renderizar la vista: {this.state.error.message}
            </AlertBanner>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black hover:bg-[#e5e5ea]"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                window.location.assign("/");
              }}
              className="rounded-full border border-white/15 bg-[#262626] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#323232]"
            >
              Volver al inicio
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname, key } = useLocation();
  return (
    <RouteErrorBoundaryInner resetKey={`${pathname}:${key}`}>
      {children}
    </RouteErrorBoundaryInner>
  );
}

function getAppSection(pathname: string): string {
  if (pathname.startsWith("/beats")) return "beats";
  if (pathname.startsWith("/splice/radar")) return "radar";
  if (pathname.startsWith("/splice")) return "splice";
  if (pathname.startsWith("/visuals")) return "visuals";
  if (pathname.startsWith("/editor")) return "editor";
  if (pathname.startsWith("/songpop")) return "songpop";
  if (pathname.startsWith("/aplicaciones")) return "aplicaciones";
  if (
    pathname.startsWith("/juegos") ||
    pathname.startsWith("/abismo") ||
    pathname.startsWith("/higher-lower") ||
    pathname.startsWith("/cadena-feats") ||
    pathname.startsWith("/adivina-portada")
  )
    return "juegos";
  if (pathname.startsWith("/rekordbox") || pathname.startsWith("/yt-to-mp3")) return "rekordbox";
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/s/")) return "share";
  return "hub";
}

function RouteAudioGuard() {
  const { pathname } = useLocation();
  const { stopPlayback } = useGlobalPlayer();
  const prevSectionRef = useRef(getAppSection(pathname));

  useEffect(() => {
    const nextSection = getAppSection(pathname);
    if (nextSection !== prevSectionRef.current) {
      prevSectionRef.current = nextSection;
      stopPlayback();
    }
  }, [pathname, stopPlayback]);

  return null;
}

/**
 * Scroll entre rutas: al entrar en un módulo se empieza arriba (antes se
 * heredaba la posición de la lista anterior y aterrizabas a mitad de
 * página); con el botón atrás se restaura donde estabas.
 */
function ScrollManager() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const positionsRef = useRef(new Map<string, number>());

  useEffect(() => {
    const saved = positionsRef.current.get(location.key);
    window.scrollTo(0, navigationType === "POP" && saved ? saved : 0);
    const onScroll = () => positionsRef.current.set(location.key, window.scrollY);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [location.key, navigationType]);

  return null;
}

function AuthRequired({ label, onOpenAuth }: { label: string; onOpenAuth: () => void }) {
  useEffect(() => {
    onOpenAuth();
    // Solo al entrar en el módulo: si cancela, queda el botón sin reabrir en bucle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="yt-enter mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center sm:px-6">
      <CatMascot variant="picaro" size={96} />
      <h1 className="mt-4 text-[24px] font-[720] tracking-[-0.02em] text-[var(--text)]">
        {label} necesita sesión
      </h1>
      <p className="mt-2 max-w-sm text-[14px] leading-relaxed text-[var(--label-2)]">
        Inicia sesión y volverás directamente aquí. El resto de MonchiHub puedes usarlo sin cuenta.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onOpenAuth}
          className="min-h-[44px] rounded-full bg-white px-5 text-[14px] font-semibold text-black hover:bg-[#e5e5ea]"
        >
          Iniciar sesión
        </button>
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center rounded-full border border-white/15 bg-[#262626] px-5 text-[14px] font-medium text-white hover:bg-[#323232]"
        >
          Volver al inicio
        </Link>
      </div>
    </main>
  );
}

function LoginRoute({
  authChecking,
  user,
  backendStatus,
  onRetryHealth,
  onAuthSuccess,
}: {
  authChecking: boolean;
  user: User | null;
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  onAuthSuccess: (user: User) => void;
}) {
  const location = useLocation();
  const rawNext = new URLSearchParams(location.search).get("next") || "/";
  const next =
    rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.startsWith("/login")
      ? rawNext
      : "/";
  if (authChecking) return <BootLoadingScreen sessionCheck />;
  if (user) return <Navigate to={next} replace />;
  return (
    <WelcomePage
      backendStatus={backendStatus}
      onRetryHealth={onRetryHealth}
      onAuthSuccess={onAuthSuccess}
    />
  );
}

export function App() {
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("waking");
  const [user, setUser] = useState<User | null>(() => {
    try {
      const savedDemo = sessionStorage.getItem(DEMO_USER_STORAGE_KEY);
      return savedDemo ? (JSON.parse(savedDemo) as User) : null;
    } catch {
      return null;
    }
  });
  const [authChecking, setAuthChecking] = useState<boolean>(() => Boolean(getToken()));
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const checkHealth = useCallback(async (): Promise<boolean> => {
    setBackendStatus((prev) => (prev === "online" ? "online" : "waking"));
    try {
      await pingBackendHealth();
      setBackendStatus("online");
      return true;
    } catch {
      setBackendStatus("offline");
      return false;
    }
  }, []);

  // Auto-wake resiliente ante arranque en frío de Render Free (~20-40s)
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const runWakeLoop = async (attempt: number) => {
      if (cancelled) return;
      const ok = await checkHealth();
      if (!ok && !cancelled && attempt < 12) {
        setBackendStatus("waking");
        timer = setTimeout(() => void runWakeLoop(attempt + 1), 4000);
      }
    };

    void runWakeLoop(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [checkHealth]);

  useEffect(() => {
    if (!getToken()) {
      setAuthChecking(false);
      return;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const verifySession = async (attempt: number) => {
      if (cancelled) return;
      try {
        const u = await fetchCurrentUser();
        if (!cancelled) {
          setUser(u);
          setAuthChecking(false);
        }
      } catch (err) {
        if (cancelled) return;
        const isUnauthorized = err instanceof ApiError && err.status === 401;
        if (isUnauthorized) {
          setToken(null);
          setUser(null);
          setAuthChecking(false);
          return;
        }
        // Error transitorio (Render despertando 502/503/504 o corte de red):
        // mantener el JWT y reintentar con backoff sin expulsar al usuario.
        if (attempt < 7) {
          const delayMs = Math.min(2500 * attempt, 8000);
          retryTimer = setTimeout(() => void verifySession(attempt + 1), delayMs);
        } else {
          setAuthChecking(false);
        }
      }
    };

    void verifySession(1);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  // Prefetch en idle: al entrar en Beats el chunk y los proyectos ya
  // están, sin waterfall clic -> chunk -> skeleton -> API.
  useEffect(() => {
    if (!user || user.id === "demo-producer") return;
    const run = () => {
      void import("./apps/beats/BeatsLibraryPage");
      void fetchBeatProjects().catch(() => undefined);
    };
    const idle = window.requestIdleCallback?.(run, { timeout: 3000 });
    const timer = idle === undefined ? window.setTimeout(run, 1200) : undefined;
    return () => {
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [user]);

  useEffect(() => {
    const onAuthRequired = () => setAuthModalOpen(true);
    window.addEventListener("studiohub:auth-required", onAuthRequired);
    return () => window.removeEventListener("studiohub:auth-required", onAuthRequired);
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      sessionStorage.removeItem(DEMO_USER_STORAGE_KEY);
      setUser(null);
    };
    window.addEventListener("studiohub:unauthorized", onUnauthorized);
    return () => window.removeEventListener("studiohub:unauthorized", onUnauthorized);
  }, []);

  const handleAuthSuccess = useCallback((u: User) => {
    setUser(u);
    if (u.id === "demo-producer") {
      sessionStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(u));
    }
    window.dispatchEvent(new CustomEvent("studiohub:auth-success"));
  }, []);

  function handleLogout() {
    setToken(null);
    sessionStorage.removeItem(DEMO_USER_STORAGE_KEY);
    setUser(null);
  }

  const [hiddenApps, setHiddenApps] = useState<string[]>([]);

  useEffect(() => {
    if (user?.hidden_apps) {
      setHiddenApps(user.hidden_apps);
    } else if (!user) {
      setHiddenApps([]);
    }
  }, [user]);

  const isDemoSession = user?.id === "demo-producer";
  const isAdmin = user?.role === "admin";
  const isDesktopStandalone = isMonchiEditorDesktop();

  if (isDesktopStandalone) {
    return (
      <ThemeProvider>
        <BrowserRouter>
          <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#1a1a1a] text-white">
            <Suspense fallback={<div className="h-9 shrink-0 border-b border-white/[0.08] bg-[#141414]" />}>
              <DesktopEditorBar
                user={user}
                backendStatus={backendStatus}
                onOpenAuth={() => setAuthModalOpen(true)}
                onLogout={handleLogout}
              />
            </Suspense>
            <div className="relative min-h-0 flex-1 overflow-y-auto">
              <RouteErrorBoundary>
                <Suspense fallback={<RouteSkeleton />}>
                  <Routes>
                    <Route path="/editor" element={<EditorProjectsPage />} />
                    <Route
                      path="/editor/:projectId"
                      element={
                        <EditorWorkspacePage
                          userInstagramHandle={user?.instagram_handle ?? undefined}
                        />
                      }
                    />
                    <Route path="*" element={<Navigate to="/editor" replace />} />
                  </Routes>
                </Suspense>
              </RouteErrorBoundary>
            </div>
            <AuthModal
              open={authModalOpen}
              onClose={() => setAuthModalOpen(false)}
              backendStatus={backendStatus}
              onSuccess={(u) => {
                handleAuthSuccess(u);
                setAuthModalOpen(false);
              }}
            />
          </div>
        </BrowserRouter>
      </ThemeProvider>
    );
  }

  const withShell = (node: ReactNode, hubMode = false) => (
    <ShellLayout
      backendStatus={backendStatus}
      onRetryHealth={() => void checkHealth()}
      user={user}
      hiddenApps={hiddenApps}
      onOpenAuth={() => setAuthModalOpen(true)}
      onLogout={handleLogout}
      authChecking={authChecking}
      hubMode={hubMode}
    >
      <RouteErrorBoundary>{node}</RouteErrorBoundary>
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        backendStatus={backendStatus}
        onSuccess={handleAuthSuccess}
      />
    </ShellLayout>
  );

  const renderHidden = () =>
    withShell(
      <main className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6">
        <AlertBanner tone="warning">
          Este módulo está oculto actualmente por el administrador.
        </AlertBanner>
      </main>
    );

  // Módulos locales/públicos: se entra sin sesión. Si hay token guardado se
  // verifica en segundo plano sin bloquear la entrada.
  const renderPublic = (node: ReactNode, appId?: string, hubMode = false) => {
    if (user && appId && !isAdmin && hiddenApps.includes(appId)) return renderHidden();
    return withShell(<Suspense fallback={<RouteSkeleton />}>{node}</Suspense>, hubMode);
  };

  // Solo lo que usa datos de cuenta en el backend pide sesión. La URL no
  // cambia: al iniciar sesión se abre directamente el módulo pedido.
  const renderProtected = (node: ReactNode, appId?: string, label = "Este módulo") => {
    if (authChecking) return <BootLoadingScreen sessionCheck />;
    if (!user) {
      return withShell(
        <AuthRequired key={label} label={label} onOpenAuth={() => setAuthModalOpen(true)} />
      );
    }
    if (appId && !isAdmin && hiddenApps.includes(appId)) return renderHidden();
    return withShell(<Suspense fallback={<RouteSkeleton />}>{node}</Suspense>);
  };

  return (
    <ThemeProvider>
      <BrowserRouter>
        <DevViewProvider isAdmin={isAdmin}>
        <PlayerProvider>
          <ScrollManager />
          <RouteAudioGuard />
          <Routes>
          {/* Enlace compartido público /s/:slug accesible sin cuenta del Hub */}
          <Route
            path="/s/:slug"
            element={
              user ? (
                withShell(
                  <Suspense fallback={<RouteSkeleton />}>
                    <BeatsSharedPage />
                  </Suspense>
                )
              ) : (
                <RouteErrorBoundary>
                  <Suspense fallback={<BootLoadingScreen />}>
                    <BeatsSharedPage />
                  </Suspense>
                </RouteErrorBoundary>
              )
            }
          />

          {/* Consola de administración con su propio gate de credenciales */}
          <Route
            path="/admin"
            element={
              authChecking ? (
                <BootLoadingScreen sessionCheck />
              ) : user ? (
                withShell(
                  <Suspense fallback={<RouteSkeleton />}>
                    <AdminApp
                      user={user}
                      onAuthSuccess={handleAuthSuccess}
                      onHiddenAppsChange={setHiddenApps}
                    />
                  </Suspense>
                )
              ) : (
                <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
                  <RouteErrorBoundary>
                    <Suspense fallback={<BootLoadingScreen />}>
                      <AdminApp
                        user={null}
                        onAuthSuccess={handleAuthSuccess}
                        onHiddenAppsChange={setHiddenApps}
                      />
                    </Suspense>
                  </RouteErrorBoundary>
                </div>
              )
            }
          />

          {/* Inicio público: módulos visibles sin sesión */}
          <Route
            path="/"
            element={renderPublic(
              <HubSelector
                isAdmin={isAdmin}
                hiddenApps={hiddenApps}
                user={user}
              />,
              undefined,
              true,
            )}
          />
          <Route
            path="/login"
            element={
              <LoginRoute
                authChecking={authChecking}
                user={user}
                backendStatus={backendStatus}
                onRetryHealth={() => void checkHealth()}
                onAuthSuccess={handleAuthSuccess}
              />
            }
          />
          <Route
            path="/splice"
            element={renderProtected(<SpliceApp initialDemoMode={isDemoSession} />, "splice", "Sonidos")}
          />
          <Route
            path="/splice/radar"
            element={renderProtected(
              <RadarView initialDemoMode={isDemoSession} isAdmin={user?.role === "admin"} />,
              "radar",
              "Radar"
            )}
          />
          <Route path="/visuals" element={renderPublic(<VisualsApp />, "visuals")} />
          <Route path="/editor" element={renderPublic(<EditorProjectsPage />, "editor")} />
          <Route
            path="/editor/:projectId"
            element={renderPublic(
              <EditorWorkspacePage userInstagramHandle={user?.instagram_handle ?? undefined} />,
              "editor"
            )}
          />
          <Route path="/yt-to-mp3" element={renderPublic(<YtToMp3Page />, "rekordbox")} />
          <Route path="/rekordbox" element={renderPublic(<YtToMp3Page />, "rekordbox")} />
          <Route path="/monchi-sync" element={renderPublic(<MonchiSyncPage />, "monchisync")} />
          <Route path="/digicam" element={renderPublic(<DigicamPage />, "digicam")} />
          <Route path="/songpop" element={renderPublic(<SongPopPage />, "songpop")} />
          <Route path="/abismo" element={renderPublic(<AbismoPage />, "abismo")} />
          <Route path="/higher-lower" element={renderPublic(<HigherLowerPage />, "higher-lower")} />
          <Route path="/cadena-feats" element={renderPublic(<FeatChainPage />, "cadena-feats")} />
          <Route path="/adivina-portada" element={renderPublic(<CoverGuessPage />, "adivina-portada")} />
          <Route path="/juegos" element={renderPublic(<GamesPage hiddenApps={hiddenApps} />)} />
          <Route path="/monchi-editor" element={renderPublic(<MonchiEditorDownloadPage />, "editor")} />
          <Route
            path="/aplicaciones"
            element={renderPublic(
              <ApplicationsPage hiddenApps={hiddenApps} isAdmin={isAdmin} />
            )}
          />
          <Route path="/beats" element={renderProtected(<BeatsLibraryPage />, "beats", "Beats")} />
          <Route
            path="/beats/:projectId"
            element={renderProtected(<BeatsProjectPage />, "beats", "Beats")}
          />
          <Route
            path="/profile"
            element={renderProtected(
              user ? <ProfilePage user={user} onUserUpdated={handleAuthSuccess} /> : null,
              undefined,
              "Tu perfil"
            )}
          />
          {/* Páginas legales públicas, accesibles sin login (OAuth de Google) */}
          <Route path="/privacidad" element={<PrivacyPage />} />
          <Route path="/terminos" element={<TermsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </PlayerProvider>
      </DevViewProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
