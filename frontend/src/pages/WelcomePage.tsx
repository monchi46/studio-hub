import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Disc,
  Disc3,
  Film,
  KeyRound,
  MessageSquare,
  Music2,
  Radar,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { AlertBanner, Button, Input, OledDisplay, SurfaceCard } from "../core/ui";
import { loginUser, requestAccess, setToken } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";

interface WelcomePageProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  onAuthSuccess: (user: User) => void;
}

const SUITE_MODULES = [
  {
    icon: Music2,
    title: "Librería de Sonidos",
    desc: "Tu colección privada de samples, loops y presets con detección automática de BPM y tonalidad.",
  },
  {
    icon: Disc,
    title: "Mis Beats",
    desc: "Proyectos con versiones, onda interactiva, notas en el minuto exacto y enlaces para compartir.",
  },
  {
    icon: Radar,
    title: "Buscador de Packs",
    desc: "Encuentra nuevos drumkits y presets actualizados cada día en un solo lugar.",
  },
  {
    icon: Film,
    title: "Visuales para Reels",
    desc: "Crea vídeos verticales para Instagram con tu portada y la onda del beat listos para subir.",
  },
];

export function WelcomePage({ backendStatus, onRetryHealth, onAuthSuccess }: WelcomePageProps) {
  const [mode, setMode] = useState<"login" | "request">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await loginUser(username.trim(), password);
        setToken(res.access_token);
        onAuthSuccess(res.user);
      } else {
        const res = await requestAccess(username.trim(), password, message.trim());
        setSuccessMsg(res.message);
        setUsername("");
        setPassword("");
        setMessage("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo completar la operación");
    } finally {
      setLoading(false);
    }
  }

  const statusMeta = {
    waking: {
      led: "led-dot led-waking animate-pulse",
      label: "Activando servidor...",
    },
    online: {
      led: "led-dot led-online",
      label: "Servidor listo",
    },
    offline: {
      led: "led-dot led-offline",
      label: "Servidor en reposo",
    },
  }[backendStatus];

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Cabecera minimalista de bienvenida */}
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5 text-sm font-semibold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
              <Disc3 className="h-4 w-4" />
            </span>
            <span>MonchiHub</span>
          </div>

          <button
            type="button"
            onClick={onRetryHealth}
            title="Estado del servidor cloud (clic para reintentar)"
            className="oled-well inline-flex h-8 items-center gap-2 rounded-lg px-3 font-mono text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <span className={statusMeta.led} />
            <span>{statusMeta.label}</span>
            {backendStatus === "offline" && <RefreshCw className="h-3 w-3 opacity-70" />}
          </button>
        </div>
      </header>

      {/* Cuerpo principal en dos columnas equilibradas */}
      <main className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:py-16">
        {/* Columna izquierda: Identidad editorial y ecosistema */}
        <section className="lg:col-span-7">
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            Estudio Privado Cloud
          </div>

          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
            Bienvenido a MonchiHub.
          </h1>
          <p className="mt-3 max-w-[58ch] text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            Tu espacio centralizado de producción musical: librería privada de samples, maquetas con
            control de versiones, descubrimiento de packs y herramientas visuales. Inicia sesión con
            tu cuenta o solicita acceso al administrador.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {SUITE_MODULES.map((mod) => {
              const Icon = mod.icon;
              return (
                <div
                  key={mod.title}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">{mod.title}</h2>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {mod.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Columna derecha: Tarjeta de Acceso / Solicitud */}
        <section className="lg:col-span-5">
          <SurfaceCard padding="lg">
            <div className="mb-5">
              <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                {mode === "login" ? "Entrar con tu usuario" : "Solicitar acceso al Hub"}
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {mode === "login"
                  ? "Introduce tus credenciales para acceder a todos los módulos."
                  : "Elige tu usuario y contraseña; podrás entrar en cuanto el admin apruebe tu solicitud."}
              </p>
            </div>

            {/* Selector segmentado */}
            <OledDisplay className="mb-5 grid grid-cols-2 gap-1 p-1">
              <button
                id="welcome-tab-login"
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`h-9 rounded-md text-xs font-medium transition-colors ${
                  mode === "login"
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Iniciar sesión
              </button>
              <button
                id="welcome-tab-request"
                type="button"
                onClick={() => {
                  setMode("request");
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`h-9 rounded-md text-xs font-medium transition-colors ${
                  mode === "request"
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Pedir acceso
              </button>
            </OledDisplay>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Input
                id="welcome-username"
                type="text"
                required
                minLength={2}
                autoComplete="username"
                label="Usuario"
                placeholder="Tu nombre de productor"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                leftIcon={<UserIcon className="h-3.5 w-3.5" />}
              />

              <Input
                id="welcome-password"
                type="password"
                required
                minLength={4}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                label={mode === "login" ? "Contraseña" : "Contraseña deseada"}
                placeholder="Mínimo 4 caracteres"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                leftIcon={<KeyRound className="h-3.5 w-3.5" />}
              />

              {mode === "request" && (
                <Input
                  id="welcome-message"
                  type="text"
                  maxLength={400}
                  label="Mensaje para el administrador (opcional)"
                  placeholder="Ej. Soy colaborador / productor invitado"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  leftIcon={<MessageSquare className="h-3.5 w-3.5" />}
                />
              )}

              {error && <AlertBanner tone="error">{error}</AlertBanner>}
              {successMsg && <AlertBanner tone="success">{successMsg}</AlertBanner>}

              <Button
                id="welcome-submit"
                type="submit"
                variant="primary"
                size="lg"
                loading={loading}
                className="w-full"
              >
                {mode === "login" ? "Iniciar sesión" : "Enviar solicitud de acceso"}
              </Button>
            </form>
          </SurfaceCard>
        </section>
      </main>

      {/* Pie discreto */}
      <footer className="border-t border-[var(--border-subtle)] py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 text-xs text-[var(--text-muted)] sm:px-6">
          <span>MonchiHub · Acceso privado con cuenta única</span>
          <Link
            to="/admin"
            className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)]"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Consola Admin</span>
          </Link>
        </div>
      </footer>
    </div>
  );
}

export default WelcomePage;
