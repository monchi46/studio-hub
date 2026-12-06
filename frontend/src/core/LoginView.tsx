import { useState } from "react";
import { Disc3, KeyRound, Mail, MessageSquare, Sparkles, User as UserIcon } from "lucide-react";
import { loginUser, requestAccess, setToken } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { AlertBanner, Button, Input, Modal, OledDisplay, SurfaceCard } from "./ui";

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
  const [email, setEmail] = useState("");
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
        const res = await loginUser(email, password);
        setToken(res.access_token);
        onSuccess(res.user);
      } else {
        const res = await requestAccess(email, username, message);
        setSuccessMsg(res.message);
        setEmail("");
        setUsername("");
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
      email: "producer@studiohub.local",
      username: "Producer Demo",
      role: "producer",
    });
  }

  return (
    <div>
      {/* Selector segmentado de modo */}
      <OledDisplay className="mb-5 grid grid-cols-2 gap-1 p-1">
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
            setSuccessMsg(null);
          }}
          className={`h-8 rounded-md text-xs font-medium transition-colors ${
            mode === "login"
              ? "studio-control text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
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
          className={`h-8 rounded-md text-xs font-medium transition-colors ${
            mode === "request"
              ? "studio-control text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Solicitar acceso
        </button>
      </OledDisplay>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input
          id={`${idPrefix}-email`}
          type={mode === "login" ? "text" : "email"}
          required
          label={mode === "login" ? "Correo electrónico o usuario" : "Correo electrónico"}
          placeholder="producer@studiohub.audio"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          leftIcon={<Mail className="h-3.5 w-3.5" />}
        />

        {mode === "request" && (
          <>
            <Input
              id={`${idPrefix}-username`}
              type="text"
              required
              minLength={2}
              label="Alias de productor / DJ"
              placeholder="Monchi 808"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              leftIcon={<UserIcon className="h-3.5 w-3.5" />}
            />
            <Input
              id={`${idPrefix}-message`}
              type="text"
              maxLength={400}
              label="Nota para el administrador (opcional)"
              placeholder="Ej. Productor de beats / invitación"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              leftIcon={<MessageSquare className="h-3.5 w-3.5" />}
            />
          </>
        )}

        {mode === "login" && (
          <Input
            id={`${idPrefix}-password`}
            type="password"
            required
            minLength={4}
            label="Contraseña"
            placeholder="Tu contraseña"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            leftIcon={<KeyRound className="h-3.5 w-3.5" />}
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
          {mode === "login" ? "Entrar al estudio" : "Enviar solicitud al admin"}
        </Button>
      </form>

      {backendStatus !== "online" && (
        <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            El motor de Hugging Face no está conectado ahora mismo. Puedes iniciar una sesión local
            de prueba para explorar la interfaz y el dock de audio.
          </p>
          <Button
            id={`${idPrefix}-demo-btn`}
            variant="oled"
            size="sm"
            onClick={enterOfflineDemoSession}
            leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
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
    <main className="mx-auto flex min-h-[calc(100vh-140px)] max-w-md flex-col justify-center px-4 py-10 sm:px-6">
      <SurfaceCard padding="lg">
        <div className="mb-5 flex items-center gap-3">
          <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
            <Disc3 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              Acceso a Studio Hub
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              {contextLabel || "Sesión JWT única para Splice Vault, Favoritos y Radar"}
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
      subtitle="Sesión JWT compartida entre todos los módulos de Studio Hub."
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
