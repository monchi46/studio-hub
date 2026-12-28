import { useEffect, useState } from "react";
import { Check, LogIn, LogOut, RefreshCw, User as UserIcon } from "lucide-react";
import { CatMascot, Modal } from "../../core/ui";
import type { BackendStatus, User } from "../../lib/types";
import {
  checkDesktopUpdates,
  fetchDesktopCapabilities,
  installDesktopUpdate,
  type DesktopCapabilities,
  type DesktopUpdateInfo,
} from "./desktopBridge";

interface DesktopEditorBarProps {
  user: User | null;
  backendStatus: BackendStatus;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function DesktopEditorBar({
  user,
  backendStatus,
  onOpenAuth,
  onLogout,
}: DesktopEditorBarProps) {
  const [caps, setCaps] = useState<DesktopCapabilities | null>(null);
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  useEffect(() => {
    void fetchDesktopCapabilities().then((c) => {
      if (c) setCaps(c);
    });
    void checkDesktopUpdates()
      .then((u) => {
        if (u) setUpdateInfo(u);
      })
      .catch(() => undefined);
  }, []);

  async function handleCheckUpdates() {
    setChecking(true);
    setUpdateError(null);
    try {
      const info = await checkDesktopUpdates();
      if (info) {
        setUpdateInfo(info);
        setUpdateModalOpen(true);
      }
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : "Error comprobando actualizaciones");
      setUpdateModalOpen(true);
    } finally {
      setChecking(false);
    }
  }

  async function handleInstallUpdate() {
    if (!updateInfo?.download_url) return;
    setInstalling(true);
    setUpdateError(null);
    try {
      await installDesktopUpdate(updateInfo.download_url);
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : "No se pudo instalar la actualización");
      setInstalling(false);
    }
  }

  return (
    <>
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#141414] px-3 text-[12px] text-white select-none">
        <div className="flex items-center gap-2">
          <CatMascot variant="cascos" size={20} interactive={false} />
          <span className="font-semibold tracking-tight text-white">Monchi Editor</span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#8c8c8c]">
            {caps?.version ? `v${caps.version}` : "…"}
          </span>
          {caps?.gpu_label && (
            <span className="hidden rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#8c8c8c] sm:inline">
              {caps.gpu_label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCheckUpdates()}
            disabled={checking}
            className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
              updateInfo?.has_update
                ? "border-white bg-white text-black hover:bg-[#e5e5ea]"
                : "border-white/10 bg-[#202020] text-[#b5b5b5] hover:border-white/25 hover:text-white"
            }`}
            title="Comprobar actualizaciones de Monchi Editor"
          >
            <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
            <span>
              {updateInfo?.has_update
                ? `Actualizar a v${updateInfo.latest_version}`
                : checking
                  ? "Comprobando…"
                  : "Actualizar"}
            </span>
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-white/10 bg-[#202020] px-2.5 text-[11px] text-white">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    backendStatus === "online"
                      ? "bg-emerald-400"
                      : backendStatus === "waking"
                        ? "bg-amber-300"
                        : "bg-red-400"
                  }`}
                />
                <UserIcon className="h-3 w-3 text-[#8c8c8c]" />
                <span>{user.username}</span>
              </span>
              <button
                type="button"
                onClick={onLogout}
                title="Cerrar sesión de MonchiHub"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/10 bg-[#202020] text-[#8c8c8c] hover:border-white/25 hover:text-white"
              >
                <LogOut className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex h-6 items-center gap-1.5 rounded-full border border-white/15 bg-[#262626] px-2.5 text-[11px] font-medium text-white hover:bg-[#303030]"
              title="Conectar cuenta de MonchiHub para usar Mis beats"
            >
              <LogIn className="h-3 w-3" />
              <span>Conectar MonchiHub</span>
            </button>
          )}
        </div>
      </div>

      <Modal
        open={updateModalOpen}
        onClose={() => !installing && setUpdateModalOpen(false)}
        title="Actualizaciones de Monchi Editor"
      >
        <div className="space-y-3 text-[13px] text-[#d4d4d8]">
          {updateError && (
            <div className="rounded-[12px] border border-[#ff453a]/40 bg-[#ff453a]/10 p-3 text-[12px] text-[#ff7b72]">
              {updateError}
            </div>
          )}
          {updateInfo?.has_update ? (
            <>
              <p>
                Hay una versión nueva disponible:{" "}
                <strong className="font-mono text-white">v{updateInfo.latest_version}</strong>{" "}
                <span className="font-mono text-xs text-[#8c8c8c]">
                  (tienes v{updateInfo.current_version})
                </span>
              </p>
              {updateInfo.notes && (
                <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-[12px] border border-white/10 bg-[#141414] p-3 font-sans text-[12px] text-[#b5b5b5]">
                  {updateInfo.notes}
                </pre>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={installing}
                  onClick={() => setUpdateModalOpen(false)}
                  className="rounded-full border border-white/15 bg-[#262626] px-4 py-2 text-[12px] font-semibold text-white hover:bg-[#303030]"
                >
                  Más tarde
                </button>
                <button
                  type="button"
                  disabled={installing || !updateInfo.download_url}
                  onClick={() => void handleInstallUpdate()}
                  className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12px] font-bold text-black hover:bg-[#e5e5ea] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${installing ? "animate-spin" : ""}`} />
                  {installing ? "Descargando e instalando…" : "Actualizar y reiniciar"}
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-2.5 rounded-[12px] border border-white/10 bg-[#141414] p-3">
              <Check className="h-4 w-4 text-emerald-400" />
              <span>
                Tienes la última versión instalada (
                <strong className="font-mono">
                  {updateInfo?.current_version
                    ? `v${updateInfo.current_version}`
                    : caps?.version
                      ? `v${caps.version}`
                      : "actual"}
                </strong>
                ).
              </span>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
