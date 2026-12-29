import { useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  FolderPlus,
  Link2,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { AlertBanner, Button, Modal, TagBadge } from "../../core/ui";
import {
  deleteRadarTelegramGroup,
  disconnectRadarTelegram,
  importRadarTelegramGroups,
  joinRadarTelegramCommunity,
  startRadarTelegramAuth,
  syncRadarTelegramNow,
  toggleRadarTelegramSharedIndexer,
  verifyRadarTelegramAuth,
} from "../../lib/api";
import type { RadarTelegramJoinResult, RadarTelegramStatus } from "../../lib/types";

interface RadarTelegramModalProps {
  open: boolean;
  onClose: () => void;
  status: RadarTelegramStatus | null;
  isAdmin: boolean;
  demoMode: boolean;
  onRefreshStatus: () => Promise<void>;
  onAfterSync: () => Promise<void>;
}

export function RadarTelegramModal({
  open,
  onClose,
  status,
  isAdmin,
  demoMode,
  onRefreshStatus,
  onAfterSync,
}: RadarTelegramModalProps) {
  const [tab, setTab] = useState<"community" | "account" | "admin">("community");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Account auth state
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password2fa, setPassword2fa] = useState("");
  const [authStep, setAuthStep] = useState<"phone" | "code" | "2fa">("phone");

  // Join community result
  const [joinResult, setJoinResult] = useState<RadarTelegramJoinResult | null>(null);

  // Admin import state
  const [groupsTxt, setGroupsTxt] = useState("");
  const [defaultCat, setDefaultCat] = useState("drumkit");
  const [addlistUrl, setAddlistUrl] = useState(status?.addlist_url ?? "");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const groups = status?.groups ?? [];
  const effectiveAddlist = status?.addlist_url || "";

  async function handleStartAuth() {
    if (!phone.trim()) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await startRadarTelegramAuth(phone.trim());
      setAuthStep("code");
      setNotice(`Código enviado a tu app de Telegram (${res.phone_hint}).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo iniciar sesión en Telegram.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyAuth() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await verifyRadarTelegramAuth(
        code.trim(),
        authStep === "2fa" ? password2fa : undefined
      );
      if (res.status === "needs_2fa") {
        setAuthStep("2fa");
        setNotice("Tu cuenta tiene verificación en dos pasos. Introduce tu contraseña de Telegram.");
        return;
      }
      setAuthStep("phone");
      setPhone("");
      setCode("");
      setPassword2fa("");
      setNotice(`Telegram conectado como ${res.telegram_name || res.telegram_username || "tu cuenta"}.`);
      await onRefreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Código o contraseña incorrectos.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await disconnectRadarTelegram();
      setNotice("Cuenta de Telegram desvinculada.");
      await onRefreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo desvincular Telegram.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinCommunityBatch() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await joinRadarTelegramCommunity(6);
      setJoinResult(res);
      if (res.flood_wait_seconds > 0) {
        setNotice(
          `Te uniste a ${res.joined.length} grupos (ya estabas en ${res.already_joined.length}). Telegram pide esperar ${res.flood_wait_seconds}s para evitar spam.`
        );
      } else {
        setNotice(
          `Unido a ${res.joined.length} grupos nuevos${res.already_joined.length ? ` · ya estabas en ${res.already_joined.length}` : ""}${res.remaining > 0 ? ` · quedan ${res.remaining} por unir` : ""}.`
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo unir a los grupos.");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportGroups() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await importRadarTelegramGroups({
        text: groupsTxt,
        default_category: defaultCat,
        addlist_url: addlistUrl,
      });
      setGroupsTxt("");
      setNotice(
        res.parsed > 0
          ? `${res.parsed} grupos importados (total activos: ${res.total_groups}).`
          : "Configuración de carpeta guardada."
      );
      await onRefreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error importando la lista de grupos.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGroup(groupId: string) {
    setError(null);
    try {
      await deleteRadarTelegramGroup(groupId);
      await onRefreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar el grupo.");
    }
  }

  async function handleToggleSharedIndexer() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const next = !status?.is_shared_indexer;
      await toggleRadarTelegramSharedIndexer(next);
      setNotice(
        next
          ? "Indexador compartido activado: todos los usuarios verán los kits de estos grupos sin conectar su Telegram."
          : "Indexador compartido desactivado."
      );
      await onRefreshStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cambiar el indexador compartido.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncTelegram() {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await syncRadarTelegramNow();
      setNotice(`Telegram sincronizado: ${res.fetched} mensajes leídos, ${res.inserted} nuevos en Radar.`);
      await onRefreshStatus();
      await onAfterSync();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error sincronizando Telegram.");
    } finally {
      setBusy(false);
    }
  }

  function handleTxtFilePicked(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setGroupsTxt((prev) => (prev ? `${prev}\n${reader.result}` : (reader.result as string)));
      }
    };
    reader.readAsText(file);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Radar × Telegram"
      subtitle="Busca kits en grupos de Telegram sin conectar tu cuenta, únete a los grupos de la comunidad o enlaza tu Telegram personal."
    >
      <div className="space-y-4">
        {demoMode && (
          <AlertBanner tone="warning">
            En modo demo local no hay conexión con el backend. Inicia sesión en tu cuenta para usar Telegram en vivo.
          </AlertBanner>
        )}

        {/* Pestañas */}
        <div className="yt-pill-strip flex flex-wrap items-center">
          <button
            type="button"
            onClick={() => setTab("community")}
            className={`yt-pill-tab ${tab === "community" ? "active" : ""}`}
          >
            Grupos ({groups.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("account")}
            className={`yt-pill-tab ${tab === "account" ? "active" : ""}`}
          >
            Mi Telegram {status?.connected ? "· Conectado" : "(opcional)"}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setAddlistUrl(status?.addlist_url ?? "");
                setTab("admin");
              }}
              className={`yt-pill-tab ${tab === "admin" ? "active" : ""}`}
            >
              Admin (.txt)
            </button>
          )}
        </div>

        {error && <AlertBanner tone="error">{error}</AlertBanner>}
        {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

        {/* TAB 1: GRUPOS DE LA COMUNIDAD */}
        {tab === "community" && (
          <div className="space-y-3">
            <div className="rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text)]">
                    Búsqueda automática sin cuenta
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[var(--label-2)]">
                    {status?.has_shared_indexer
                      ? "Todos los grupos configurados (públicos y privados) ya están activos en el buscador de Radar para todo el mundo."
                      : `${status?.public_groups_count ?? 0} canales públicos activos en Radar automáticamente para todos los usuarios sin iniciar sesión en Telegram.`}
                  </p>
                </div>
                {(status?.has_shared_indexer || (status?.public_groups_count ?? 0) > 0) && (
                  <TagBadge tone="accent">
                    <Check className="h-3 w-3" />
                    Activo
                  </TagBadge>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {effectiveAddlist && (
                  <a
                    href={effectiveAddlist}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full bg-white px-4 text-[12.5px] font-semibold text-black hover:bg-[#e5e5ea]"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    Unirme a todos en 1 clic (Carpeta Telegram)
                  </a>
                )}

                {status?.connected && groups.length > 0 && (
                  <Button
                    type="button"
                    variant={effectiveAddlist ? "secondary" : "primary"}
                    size="sm"
                    loading={busy}
                    leftIcon={<Users className="h-3.5 w-3.5" />}
                    onClick={() => void handleJoinCommunityBatch()}
                  >
                    Auto-unirme en lote seguro ({groups.length})
                  </Button>
                )}

                {!effectiveAddlist && !status?.connected && groups.length > 0 && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={<Link2 className="h-3.5 w-3.5" />}
                    onClick={() => setTab("account")}
                  >
                    Conectar Telegram para auto-unirme
                  </Button>
                )}
              </div>

              {joinResult && (joinResult.failed.length > 0 || joinResult.remaining > 0) && (
                <p className="text-[11px] text-[var(--label-3)]">
                  {joinResult.remaining > 0
                    ? `Quedan ${joinResult.remaining} grupos: pulsa de nuevo en unos segundos para continuar sin riesgo de bloqueo.`
                    : ""}
                  {joinResult.failed.length > 0
                    ? ` (${joinResult.failed.length} invitaciones no válidas o privadas)`
                    : ""}
                </p>
              )}
            </div>

            {groups.length === 0 ? (
              <p className="rounded-[12px] border border-[var(--border)] bg-[var(--fill)] px-3.5 py-4 text-center text-[12px] text-[var(--label-2)]">
                Todavía no hay grupos de Telegram cargados.
                {isAdmin ? ' Ve a la pestaña "Admin (.txt)" para subir tu lista de enlaces.' : ""}
              </p>
            ) : (
              <div className="max-h-[260px] divide-y divide-[var(--separator)] overflow-y-auto rounded-[14px] border border-[var(--border)] bg-[var(--group)]">
                {groups.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--text)]">{g.title}</p>
                      <p className="truncate font-mono text-[10.5px] text-[var(--label-3)]">
                        {g.is_public ? `@${g.username} · Público` : "Enlace de invitación · Privado"} · {g.category}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <a
                        href={g.invite_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--fill)] px-2.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--border-hi)]"
                      >
                        <span>Unirme</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteGroup(g.id)}
                          aria-label={`Eliminar ${g.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] text-[var(--label-3)] hover:border-[#ff453a] hover:text-[#ff453a]"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: CONECTAR CUENTA PERSONAL */}
        {tab === "account" && (
          <div className="space-y-3">
            {!status?.configured && !demoMode && (
              <AlertBanner tone="warning">
                Faltan <code>TELEGRAM_API_ID</code> y <code>TELEGRAM_API_HASH</code> en las variables de entorno del servidor (se crean gratis en my.telegram.org). Los canales públicos siguen funcionando sin esto.
              </AlertBanner>
            )}

            {status?.connected ? (
              <div className="space-y-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-semibold text-[var(--text)]">
                      {status.telegram_name || "Telegram conectado"}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--label-3)]">
                      {status.telegram_username ? `@${status.telegram_username} · ` : ""}
                      {status.phone_hint}
                    </p>
                  </div>
                  <TagBadge tone="accent">
                    <ShieldCheck className="h-3 w-3" />
                    Sesión cifrada
                  </TagBadge>
                </div>
                <p className="text-[11.5px] text-[var(--label-2)]">
                  Al buscar en Radar también se consultarán tus propios grupos y canales de Telegram (tus resultados privados solo los ves tú).
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  leftIcon={<LogOut className="h-3.5 w-3.5" />}
                  onClick={() => void handleDisconnect()}
                >
                  Desvincular mi Telegram
                </Button>
              </div>
            ) : (
              <div className="space-y-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-4">
                <p className="text-[12px] text-[var(--label-2)]">
                  Enlazar tu cuenta es <strong className="text-[var(--text)]">opcional</strong>: amplía la búsqueda de Radar a los grupos privados en los que ya estés metido y permite auto-unirte a los grupos de la comunidad.
                </p>

                {authStep === "phone" && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                      Teléfono de Telegram (con prefijo)
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+34 600 112 233"
                      className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 font-mono text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={busy}
                      disabled={demoMode || !status?.configured || !phone.trim()}
                      leftIcon={<Send className="h-3.5 w-3.5" />}
                      onClick={() => void handleStartAuth()}
                    >
                      Enviar código a mi Telegram
                    </Button>
                  </div>
                )}

                {authStep === "code" && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                      Código recibido en Telegram
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="12345"
                      className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 font-mono text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={busy}
                        disabled={!code.trim()}
                        onClick={() => void handleVerifyAuth()}
                      >
                        Verificar y conectar
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setAuthStep("phone")}
                      >
                        Cambiar teléfono
                      </Button>
                    </div>
                  </div>
                )}

                {authStep === "2fa" && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                      Contraseña 2FA de Telegram
                    </label>
                    <input
                      type="password"
                      value={password2fa}
                      onChange={(e) => setPassword2fa(e.target.value)}
                      placeholder="Tu contraseña en la nube de Telegram"
                      className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] px-3 py-2 text-[13px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      loading={busy}
                      disabled={!password2fa}
                      onClick={() => void handleVerifyAuth()}
                    >
                      Confirmar 2FA
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: ADMIN (.txt + addlist + indexador compartido) */}
        {tab === "admin" && isAdmin && (
          <div className="space-y-3">
            <div className="space-y-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
                  Importar grupos (.txt o pegados)
                </span>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text)] hover:border-[var(--border-hi)]"
                >
                  <Upload className="h-3 w-3" />
                  Subir .txt
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    handleTxtFilePicked(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>

              <textarea
                rows={4}
                value={groupsTxt}
                onChange={(e) => setGroupsTxt(e.target.value)}
                placeholder={`Un enlace por línea, por ejemplo:\nhttps://t.me/drumkitsgratis\nhttps://t.me/+AbCdEf12345 | Kits Privados | drumkit\n@serumpresets | Serum Presets | preset`}
                className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--fill)] p-2.5 font-mono text-[11.5px] text-[var(--text)] focus:border-[var(--border-hi)] focus:outline-none"
              />

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[10.5px] text-[var(--label-3)]">
                    Categoría por defecto
                  </label>
                  <select
                    value={defaultCat}
                    onChange={(e) => setDefaultCat(e.target.value)}
                    className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 text-[12px] text-[var(--text)]"
                  >
                    <option value="drumkit">Drumkits</option>
                    <option value="preset">Presets</option>
                    <option value="pack">Sample Packs</option>
                    <option value="plugin">Plugins / VST</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-[var(--label-3)]">
                    Carpeta 1-clic (t.me/addlist/…) — opcional
                  </label>
                  <input
                    type="url"
                    value={addlistUrl}
                    onChange={(e) => setAddlistUrl(e.target.value)}
                    placeholder="https://t.me/addlist/..."
                    className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--fill)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  loading={busy}
                  onClick={() => void handleImportGroups()}
                >
                  Guardar lista y carpeta
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void handleSyncTelegram()}
                >
                  Sincronizar Telegram ahora
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--group)] p-3.5">
              <div>
                <p className="text-[12.5px] font-semibold text-[var(--text)]">
                  Usar mi Telegram como indexador compartido
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--label-2)]">
                  Permite buscar también en los grupos privados de tu lista para todos los usuarios sin que tengan que conectar su cuenta.
                </p>
              </div>
              <Button
                type="button"
                variant={status?.is_shared_indexer ? "primary" : "secondary"}
                size="sm"
                loading={busy}
                disabled={!status?.connected}
                onClick={() => void handleToggleSharedIndexer()}
              >
                {status?.is_shared_indexer ? "Activo" : "Activar"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
