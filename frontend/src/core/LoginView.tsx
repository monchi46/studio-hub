import { useState } from "react";
import { Disc3, KeyRound, MessageSquare, Sparkles, User as UserIcon } from "lucide-react";
import { loginUser, requestAccess, setToken } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { AlertBanner, Button, Input, Modal, SurfaceCard } from "./ui";

interface AuthFormProps {
  backendStatus: BackendStatus;
  onSuccess: (user: User) => void;
  idPrefix?: string;
}

export function StudioAuthForm({
  backendStatus,
  onSuccess,
  idPrefix = "login",
}: AuthFormProps) {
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
        const res = await loginUser(username, password);
        setToken(res.access_token);
        onSuccess(res.user);
      } else {
        const res = await requestAccess(username, password, message);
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

  function enterOfflineDemoSession() {
    onSuccess({
      id: "demo-producer",
      email: "",
      username: "Producer Demo",
      role: "producer",
    });
  }

  return (
    <div>
      {/* Selector segmentado monocromo tipo YT to MP3 */}
      <div className="yt-pill-strip mb-5 grid w-full grid-cols-2">
        <button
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
          id={`${idPrefix}-username`}
          type="text"
          required
          minLength={2}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          label="Usuario"
          placeholder="Monchi808"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          leftIcon={<UserIcon className="h-4 w-4" />}
        />

        <Input
          id={`${idPrefix}-password`}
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
            id={`${idPrefix}-message`}
            type="text"
            maxLength={400}
            label="Nota para el administrador (opcional)"
            placeholder="Ej. Productor de beats / invitación"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            leftIcon={<MessageSquare className="h-4 w-4" />}
          />
        )}

        {error && <AlertBanner tone="error">{error}</AlertBanner>}
        {successMsg && <AlertBanner tone="success">{successMsg}</AlertBanner>}

        <Button
          id={`${idPrefix}-submit`}
          type="submit"
          variant="primary"
          size="lg"
          loading={loading}
          className="w-full"
        >
          {mode === "login" ? "Entrar al estudio" : "Pedir acceso al admin"}
        </Button>
      </form>

      {backendStatus !== "online" && (
        <div className="mt-5 border-t border-[var(--separator)] pt-4">
          <p className="text-[12px] leading-relaxed text-[var(--label-3)]">
            El servidor está despertando o en reposo. Puedes iniciar una sesión local de prueba
            para explorar la interfaz.
          </p>
          <Button
            id={`${idPrefix}-demo-btn`}
            variant="secondary"
            size="sm"
            onClick={enterOfflineDemoSession}
            leftIcon={<Sparkles className="h-3.5 w-3.5" />}
            className="mt-2.5 w-full"
          >
            Entrar en Modo Demo Local
          </Button>
        </div>
      )}
    </div>
  );
}

export function LoginView({
  backendStatus,
  onSuccess,
  contextLabel,
}: {
  backendStatus: BackendStatus;
  onSuccess: (user: User) => void;
  contextLabel?: string;
}) {
  return (
    <main className="yt-enter mx-auto flex min-h-[calc(100dvh-140px)] max-w-md flex-col justify-center px-4 py-10 sm:px-6">
      <SurfaceCard padding="lg">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
            <Disc3 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[18px] font-[720] tracking-[-0.02em] text-[var(--text)]">
              Acceso a MonchiHub
            </h1>
            <p className="text-[12.5px] text-[var(--label-2)]">
              {contextLabel || "Sesión única para Beats, Sonidos, Radar y Visuales"}
            </p>
          </div>
        </div>

        <StudioAuthForm
          backendStatus={backendStatus}
          onSuccess={onSuccess}
          idPrefix="page-login"
        />
      </SurfaceCard>
    </main>
  );
}

export function AuthModal({
  open,
  onClose,
  backendStatus,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  backendStatus: BackendStatus;
  onSuccess: (user: User) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Identificación de Productor"
      subtitle="Sesión compartida entre todos los módulos de MonchiHub."
    >
      <StudioAuthForm
        backendStatus={backendStatus}
        onSuccess={(u) => {
          onSuccess(u);
          onClose();
        }}
        idPrefix="modal-login"
      />
    </Modal>
  );
}
