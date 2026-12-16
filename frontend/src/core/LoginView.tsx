import { useState } from "react";
import { KeyRound, MessageSquare, Sparkles, User as UserIcon } from "lucide-react";
import { loginUser, requestAccess, setToken } from "../lib/api";
import type { BackendStatus, User } from "../lib/types";
import { AlertBanner, Button, CatMascot, Input, Modal } from "./ui";

interface AuthFormProps {
  backendStatus: BackendStatus;
  onSuccess: (user: User) => void;
  idPrefix?: string;
}

/**
 * Formulario único de acceso: solo iniciar sesión o pedir acceso.
 * Al pedir acceso bien, ventanita con el gato: «Ya has pedido acceso».
 */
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
  const [requestedMsg, setRequestedMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "login") {
        const res = await loginUser(username.trim(), password);
        setToken(res.access_token);
        onSuccess(res.user);
      } else {
        const res = await requestAccess(username.trim(), password, message.trim());
        setRequestedMsg(res.message);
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

  function switchMode(next: "login" | "request") {
    setMode(next);
    setError(null);
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-center">
        <CatMascot variant={mode === "login" ? "picaro" : "la_roca"} size={64} />
      </div>

      {/* Solo dos cosas: iniciar sesión o pedir acceso */}
      <div className="yt-pill-strip mb-5 grid w-full grid-cols-2">
        <button
          id={`${idPrefix}-tab-login`}
          type="button"
          onClick={() => switchMode("login")}
          className={`yt-pill-tab py-2 ${mode === "login" ? "active" : ""}`}
        >
          Iniciar sesión
        </button>
        <button
          id={`${idPrefix}-tab-request`}
          type="button"
          onClick={() => switchMode("request")}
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
          placeholder="Tu nombre de productor"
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

        <Button
          id={`${idPrefix}-submit`}
          type="submit"
          variant="primary"
          size="lg"
          loading={loading}
          className="w-full"
        >
          {mode === "login" ? "Iniciar sesión" : "Pedir acceso"}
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

      {/* Ventanita al pedir acceso: gato + «Ya has pedido acceso» */}
      <Modal
        open={requestedMsg !== null}
        onClose={() => setRequestedMsg(null)}
        title="Ya has pedido acceso"
        maxWidthClass="max-w-sm"
      >
        <div className="flex flex-col items-center text-center">
          <CatMascot variant="cascos" size={96} />
          <p className="mt-3 text-[13.5px] leading-relaxed text-[var(--label-2)]">
            {requestedMsg}
          </p>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--label-3)]">
            Cuando el admin apruebe tu solicitud podrás entrar con tu usuario y contraseña.
          </p>
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="mt-5 w-full"
            onClick={() => {
              setRequestedMsg(null);
              switchMode("login");
            }}
          >
            Vale
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** Portal simple: gato + «MonchiHub» + el formulario. Nada más. */
export function MonchiHubPortal({
  backendStatus,
  onSuccess,
  idPrefix = "portal",
}: AuthFormProps) {
  return (
    <div className="flex w-full max-w-[380px] flex-col items-center">
      <CatMascot variant="idle" size={96} />
      <h1 className="mt-3 text-[28px] font-[760] tracking-[-0.02em] text-[var(--text)]">
        MonchiHub
      </h1>
      <div className="mt-6 w-full">
        <StudioAuthForm
          backendStatus={backendStatus}
          onSuccess={onSuccess}
          idPrefix={idPrefix}
        />
      </div>
    </div>
  );
}

export function LoginView({
  backendStatus,
  onSuccess,
}: {
  backendStatus: BackendStatus;
  onSuccess: (user: User) => void;
  contextLabel?: string;
}) {
  return (
    <main className="yt-enter mx-auto flex min-h-[calc(100dvh-140px)] w-full max-w-md flex-col items-center justify-center px-4 py-10 sm:px-6">
      <MonchiHubPortal
        backendStatus={backendStatus}
        onSuccess={onSuccess}
        idPrefix="page-login"
      />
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
    <Modal open={open} onClose={onClose} title="MonchiHub" maxWidthClass="max-w-sm">
      <div className="flex flex-col items-center">
        <CatMascot variant="idle" size={80} />
        <div className="mt-5 w-full">
          <StudioAuthForm
            backendStatus={backendStatus}
            onSuccess={(u) => {
              onSuccess(u);
              onClose();
            }}
            idPrefix="modal-login"
          />
        </div>
      </div>
    </Modal>
  );
}
