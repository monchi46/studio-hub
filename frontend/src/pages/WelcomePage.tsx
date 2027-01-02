import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { MonchiHubPortal } from "../core/LoginView";
import type { BackendStatus, User } from "../lib/types";

interface WelcomePageProps {
  backendStatus: BackendStatus;
  onRetryHealth: () => void;
  onAuthSuccess: (user: User) => void;
}

/**
 * Portal de acceso simple: gato + «MonchiHub» + iniciar sesión o pedir
 * acceso. Sin escaparate de módulos ni barra superior.
 */
export function WelcomePage({ backendStatus, onRetryHealth, onAuthSuccess }: WelcomePageProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg)] text-[var(--text)]">
      <main className="yt-enter mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 pt-[calc(env(safe-area-inset-top,0px)+24px)] pb-8 sm:px-6">
        <MonchiHubPortal
          backendStatus={backendStatus}
          onSuccess={onAuthSuccess}
          idPrefix="welcome"
        />

        <Link
          to="/"
          className="mt-5 inline-flex min-h-[44px] items-center rounded-full border border-white/15 bg-[#262626] px-5 text-[13px] font-medium text-white hover:bg-[#323232]"
        >
          Entrar sin sesión
        </Link>

        {backendStatus !== "online" && (
          <button
            type="button"
            onClick={onRetryHealth}
            className="mt-5 inline-flex min-h-[44px] items-center gap-1.5 px-2 text-[12px] text-[var(--label-3)] hover:text-[var(--text)]"
          >
            <span
              className={`led-dot ${backendStatus === "waking" ? "led-waking" : "led-offline"}`}
            />
            {backendStatus === "waking"
              ? "Servidor despertando… toca para comprobar"
              : "Servidor en reposo · toca para comprobar"}
            <RefreshCw className="h-3 w-3 opacity-70" />
          </button>
        )}
      </main>

      <footer className="mx-auto flex w-full max-w-md items-center justify-center gap-5 px-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] text-[12px] text-[var(--label-3)]">
        <Link
          to="/privacidad"
          className="inline-flex min-h-[44px] items-center hover:text-[var(--text)] md:min-h-0"
        >
          Privacidad
        </Link>
        <Link
          to="/terminos"
          className="inline-flex min-h-[44px] items-center hover:text-[var(--text)] md:min-h-0"
        >
          Términos
        </Link>
      </footer>
    </div>
  );
}

export default WelcomePage;
