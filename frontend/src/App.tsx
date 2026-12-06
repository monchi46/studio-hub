import { Component, Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { PlayerProvider } from "./core/audio/PlayerContext";
import { AuthModal, LoginView } from "./core/LoginView";
import { ShellLayout } from "./core/ShellLayout";
import { AlertBanner, Skeleton } from "./core/ui";
import { fetchCurrentUser, getToken, pingBackendHealth, setToken } from "./lib/api";
import type { BackendStatus, HealthResponse, User } from "./lib/types";
import { HubSelector } from "./pages/HubSelector";

const SpliceApp = lazy(() => import("./apps/splice/SpliceApp"));
const RadarView = lazy(() => import("./apps/splice/RadarView"));
const VisualsApp = lazy(() => import("./apps/visuals/VisualsApp"));
const AdminApp = lazy(() => import("./apps/admin/AdminApp"));
const BeatsLibraryPage = lazy(() => import("./apps/beats/BeatsLibraryPage"));
const BeatsProjectPage = lazy(() => import("./apps/beats/BeatsProjectPage"));
const BeatsSharedPage = lazy(() => import("./apps/beats/BeatsSharedPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));

const DEMO_USER_STORAGE_KEY = "studio_hub_demo_user";

function RouteSkeleton() {
  return (
    <div className="mx-auto max-w-7xl space-y-4 px-4 py-8 sm:px-6">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
          <AlertBanner tone="error">
            Error al renderizar la vista: {this.state.error.message}
          </AlertBanner>
        </main>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("waking");
  const [healthData, setHealthData] = useState<HealthResponse | null>(null);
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

  const checkHealth = useCallback(async () => {
    setBackendStatus("waking");
    try {
      const data = await pingBackendHealth();
      setHealthData(data);
      setBackendStatus("online");
    } catch {
      setBackendStatus("offline");
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    if (!getToken()) {
      setAuthChecking(false);
      return;
    }
    fetchCurrentUser()
      .then((u) => setUser(u))
      .catch(() => setToken(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const handleAuthSuccess = useCallback((u: User) => {
    setUser(u);
    if (u.id === "demo-producer") {
      sessionStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(u));
    }
  }, []);

  function handleLogout() {
    setToken(null);
    sessionStorage.removeItem(DEMO_USER_STORAGE_KEY);
    setUser(null);
  }

  const isDemoSession = user?.id === "demo-producer";

  return (
    <BrowserRouter>
      <PlayerProvider>
        <ShellLayout
          backendStatus={backendStatus}
          onRetryHealth={() => void checkHealth()}
          user={user}
          onOpenAuth={() => setAuthModalOpen(true)}
          onLogout={handleLogout}
        >
          <RouteErrorBoundary>
            <Routes>
              <Route
                path="/"
                element={<HubSelector backendStatus={backendStatus} healthData={healthData} />}
              />
              <Route
                path="/login"
                element={<LoginView backendStatus={backendStatus} onSuccess={handleAuthSuccess} />}
              />
              <Route
                path="/splice"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : user ? (
                    <Suspense fallback={<RouteSkeleton />}>
                      <SpliceApp initialDemoMode={isDemoSession} />
                    </Suspense>
                  ) : (
                    <LoginView
                      backendStatus={backendStatus}
                      onSuccess={handleAuthSuccess}
                      contextLabel="Inicia sesión para abrir tu bóveda privada de Splice Vault"
                    />
                  )
                }
              />
              <Route
                path="/splice/radar"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : user ? (
                    <Suspense fallback={<RouteSkeleton />}>
                      <RadarView initialDemoMode={isDemoSession} />
                    </Suspense>
                  ) : (
                    <LoginView
                      backendStatus={backendStatus}
                      onSuccess={handleAuthSuccess}
                      contextLabel="Inicia sesión para consultar tu Radar de packs y presets"
                    />
                  )
                }
              />
              <Route
                path="/visuals"
                element={
                  <Suspense fallback={<RouteSkeleton />}>
                    <VisualsApp />
                  </Suspense>
                }
              />
              <Route
                path="/beats"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : user ? (
                    <Suspense fallback={<RouteSkeleton />}>
                      <BeatsLibraryPage />
                    </Suspense>
                  ) : (
                    <LoginView
                      backendStatus={backendStatus}
                      onSuccess={handleAuthSuccess}
                      contextLabel="Inicia sesión para abrir tus proyectos de Beats & Masters"
                    />
                  )
                }
              />
              <Route
                path="/beats/:projectId"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : user ? (
                    <Suspense fallback={<RouteSkeleton />}>
                      <BeatsProjectPage />
                    </Suspense>
                  ) : (
                    <LoginView
                      backendStatus={backendStatus}
                      onSuccess={handleAuthSuccess}
                      contextLabel="Inicia sesión para gestionar este proyecto de Beats"
                    />
                  )
                }
              />
              <Route
                path="/s/:slug"
                element={
                  <Suspense fallback={<RouteSkeleton />}>
                    <BeatsSharedPage />
                  </Suspense>
                }
              />
              <Route
                path="/profile"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : user ? (
                    <Suspense fallback={<RouteSkeleton />}>
                      <ProfilePage user={user} onUserUpdated={handleAuthSuccess} />
                    </Suspense>
                  ) : (
                    <LoginView
                      backendStatus={backendStatus}
                      onSuccess={handleAuthSuccess}
                      contextLabel="Inicia sesión para ver tu perfil y cuota"
                    />
                  )
                }
              />
              <Route
                path="/admin"
                element={
                  authChecking ? (
                    <RouteSkeleton />
                  ) : (
                    <Suspense fallback={<RouteSkeleton />}>
                      <AdminApp user={user} onAuthSuccess={handleAuthSuccess} />
                    </Suspense>
                  )
                }
              />
            </Routes>
          </RouteErrorBoundary>

          <AuthModal
            open={authModalOpen}
            onClose={() => setAuthModalOpen(false)}
            backendStatus={backendStatus}
            onSuccess={handleAuthSuccess}
          />
        </ShellLayout>
      </PlayerProvider>
    </BrowserRouter>
  );
}

export default App;
