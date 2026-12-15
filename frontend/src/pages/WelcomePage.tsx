import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import {
  Disc,
  Film,
  KeyRound,
  MessageSquare,
  Music2,
  Radar,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import { AlertBanner, Button, CatMascot, Input, SurfaceCard } from "../core/ui";
import { loginUser, requestAccess, setToken } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";

interface WelcomePageProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  onAuthSuccess: (user: User) => void;
}

const SUITE_MODULES = [
  {
    icon: Disc,
    title: "Mis Beats",
    tag: "Versiones",
    desc: "Maquetas con control de versiones, onda interactiva, notas y enlaces privados.",
    bars: ["36%", "78%", "54%", "92%", "48%", "68%"],
  },
  {
    icon: Radar,
    title: "Radar de Packs",
    tag: "11 fuentes",
    desc: "Drumkits y presets actualizados cada 6 h con búsqueda exacta y descarga directa.",
    bars: ["44%", "64%", "90%", "52%", "76%", "42%"],
  },
  {
    icon: Music2,
    title: "Librería de Sonidos",
    tag: "BPM / Key",
    desc: "Colección privada de samples, loops y presets con análisis automático.",
    bars: ["58%", "40%", "84%", "62%", "94%", "50%"],
  },
  {
    icon: Film,
    title: "Visuales 9:16",
    tag: "60 FPS",
    desc: "Vídeos verticales para Reels con tu portada y onda real listos para subir.",
    bars: ["42%", "88%", "66%", "48%", "80%", "58%"],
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
    waking: { led: "led-dot led-waking", label: "Servidor · Activando…" },
    online: { led: "led-dot led-online", label: "Servidor · Online" },
    offline: { led: "led-dot led-offline", label: "Servidor · En reposo" },
  }[backendStatus];

  return (
    <div className="flex min-h-dvh flex-col justify-between bg-[var(--bg)] text-[var(--text)]">
      {/* Topbar discreta tipo YT to MP3 */}
      <header className="yt-shell-header mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 pt-5 pb-2 sm:px-6">
        <button
          type="button"
          onClick={onRetryHealth}
          title="Estado del servidor (clic para comprobar)"
          className="yt-pill-btn"
        >
          <span className={statusMeta.led} />
          <span>{statusMeta.label}</span>
          {backendStatus === "offline" && <RefreshCw className="h-3 w-3 opacity-70" />}
        </button>

        <Link to="/admin" className="yt-pill-btn">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Consola Admin</span>
        </Link>
      </header>

      {/* Cuerpo principal */}
      <main className="yt-enter yt-safe-x mx-auto grid w-full max-w-6xl flex-1 items-center gap-8 px-4 py-8 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:py-12">
        {/* Columna izquierda */}
        <section className="lg:col-span-7">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="yt-eyebrow">MonchiHub · Estudio Privado Cloud</div>
              <h1 className="yt-h1 mt-2 !text-[clamp(30px,4.5vw,42px)]">
                Bienvenido a MonchiHub.
              </h1>
            </div>
            <CatMascot
              variant={backendStatus === "waking" ? "loading" : backendStatus === "offline" ? "cansado" : "idle"}
              size={84}
              className="hidden sm:inline-block"
            />
          </div>
          <p className="yt-sub mt-3">
            Tu espacio centralizado de producción musical: librería privada de samples, maquetas con
            control de versiones, buscador de packs y herramientas visuales.
          </p>

          <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {SUITE_MODULES.map((mod) => {
              const Icon = mod.icon;
              return (
                <div key={mod.title} className="yt-module-card !cursor-default">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
                        <Icon className="h-4 w-4" />
                      </span>
                      <strong className="text-[14.5px] font-[640] text-[var(--text)]">
                        {mod.title}
                      </strong>
                    </div>
                    <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--label-2)]">
                      {mod.tag}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-relaxed text-[var(--label-2)]">{mod.desc}</p>
                  <div className="yt-mini-viz !h-[34px] !py-1.5">
                    <div className="yt-viz-bars !h-[18px]">
                      {mod.bars.map((h, i) => (
                        <span
                          key={i}
                          className={`yt-viz-bar ${i % 2 === 1 ? "hi" : ""}`}
                          style={{ "--h0": h, "--h1": h } as CSSProperties}
                        />
                      ))}
                    </div>
                    <span className="font-mono text-[10px] text-[var(--label-3)]">Incluido</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Columna derecha: Acceso / Solicitud */}
        <section className="lg:col-span-5">
          <SurfaceCard padding="lg">
            <div className="mb-5">
              <div className="yt-eyebrow">Acceso</div>
              <h2 className="mt-1 text-[20px] font-[720] tracking-[-0.02em] text-[var(--text)]">
                {mode === "login" ? "Entrar con tu usuario" : "Solicitar acceso al Hub"}
              </h2>
              <p className="mt-1 text-[13px] text-[var(--label-2)]">
                {mode === "login"
                  ? "Introduce tus credenciales para acceder a todos los módulos."
                  : "Elige tu usuario y contraseña; podrás entrar en cuanto el admin apruebe tu solicitud."}
              </p>
            </div>

            <div className="yt-pill-strip mb-5 grid w-full grid-cols-2">
              <button
                id="welcome-tab-login"
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                  setSuccessMsg(null);
                }}
                className={`yt-pill-tab py-2 ${mode === "login" ? "active" : ""}`}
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
                className={`yt-pill-tab py-2 ${mode === "request" ? "active" : ""}`}
              >
                Pedir acceso
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Input
                id="welcome-username"
                type="text"
                required
                minLength={2}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                label="Usuario"
                placeholder="Tu nombre de productor"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                leftIcon={<UserIcon className="h-4 w-4" />}
              />

              <Input
                id="welcome-password"
                type="password"
                required
                minLength={4}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                enterKeyHint="go"
                label={mode === "login" ? "Contraseña" : "Contraseña deseada"}
                placeholder="Mínimo 4 caracteres"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                leftIcon={<KeyRound className="h-4 w-4" />}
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
                  leftIcon={<MessageSquare className="h-4 w-4" />}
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

      <footer className="yt-safe-x mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] text-[12px] text-[var(--label-3)] sm:px-6">
        <span>MonchiHub · Acceso privado con cuenta única</span>
        <div className="flex items-center gap-4">
          <Link to="/privacidad" className="inline-flex min-h-[44px] items-center hover:text-[var(--text)] md:min-h-0">
            Privacidad
          </Link>
          <Link to="/terminos" className="inline-flex min-h-[44px] items-center hover:text-[var(--text)] md:min-h-0">
            Términos
          </Link>
        </div>
      </footer>
    </div>
  );
}

export default WelcomePage;
