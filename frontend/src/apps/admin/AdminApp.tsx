import { useCallback, useEffect, useState } from "react";
import {
  Bug,
  Check,
  Database,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Lightbulb,
  Mail,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  EmptyState,
  Input,
  OledDisplay,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import {
  adminLogin,
  approveAccessRequest,
  createAdminUser,
  deleteAdminFeedback,
  deleteAdminUser,
  fetchAccessRequests,
  fetchAdminFeedback,
  fetchAdminOverview,
  fetchAdminUsers,
  rejectAccessRequest,
  setToken,
  updateAdminAppsVisibility,
  updateAdminFeedbackStatus,
} from "../../lib/api";
import type {
  AccessRequestItem,
  AdminOverview,
  AdminUserItem,
  FeedbackItem,
  User,
} from "../../lib/types";

const HUB_APP_CONTROLS = [
  { id: "splice", label: "Splice Vault", desc: "Librería de samples, DSP y Kit Builder" },
  { id: "radar", label: "Radar de Packs", desc: "Buscador en Reddit, AudioTools y Kits4Beats" },
  { id: "beats", label: "Beats & Masters", desc: "Proyectos, maquetas, versiones y /s/" },
  { id: "visuals", label: "Visuals 9:16 IG", desc: "Exportador de Reels MP4 en el navegador" },
  { id: "desktop", label: "App de Escritorio", desc: "Enlace de descarga de la app Tauri" },
];

interface AdminAppProps {
  user: User | null;
  onAuthSuccess: (user: User) => void;
  onHiddenAppsChange?: (hiddenApps: string[]) => void;
}

export default function AdminApp({ user, onAuthSuccess, onHiddenAppsChange }: AdminAppProps) {
  const isAdmin = user?.role === "admin";

  // Gate de acceso administrador
  const [adminUser, setAdminUser] = useState("");
  const [adminPass, setAdminPass] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Datos del panel
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [hiddenApps, setHiddenApps] = useState<string[]>(user?.hidden_apps ?? []);
  const [savingAppId, setSavingAppId] = useState<string | null>(null);
  const [requests, setRequests] = useState<AccessRequestItem[]>([]);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [banner, setBanner] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    null
  );

  // Estado de botones por solicitud
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  // Formulario de creación manual de cuenta
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"producer" | "admin">("producer");
  const [creatingUser, setCreatingUser] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadingData(true);
    try {
      const [ov, reqs, usrs, fb] = await Promise.all([
        fetchAdminOverview(),
        fetchAccessRequests(),
        fetchAdminUsers(),
        fetchAdminFeedback(),
      ]);
      setOverview(ov);
      if (ov.hidden_apps) {
        setHiddenApps(ov.hidden_apps);
        onHiddenAppsChange?.(ov.hidden_apps);
      }
      setRequests(reqs.items);
      setUsers(usrs.items);
      setFeedbacks(fb.items);
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo cargar el panel de administración",
      });
    } finally {
      setLoadingData(false);
    }
  }, [onHiddenAppsChange]);

  async function handleToggleFeedbackStatus(fb: FeedbackItem) {
    const nextStatus = fb.status === "resolved" ? "open" : "resolved";
    try {
      await updateAdminFeedbackStatus(fb.id, nextStatus);
      setFeedbacks((prev) =>
        prev.map((item) => (item.id === fb.id ? { ...item, status: nextStatus } : item))
      );
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo actualizar el estado",
      });
    }
  }

  async function handleDeleteFeedback(fb: FeedbackItem) {
    try {
      await deleteAdminFeedback(fb.id);
      setFeedbacks((prev) => prev.filter((item) => item.id !== fb.id));
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo eliminar el feedback",
      });
    }
  }

  async function handleToggleAppVisibility(appId: string) {
    const isCurrentlyHidden = hiddenApps.includes(appId);
    const nextHidden = isCurrentlyHidden
      ? hiddenApps.filter((id) => id !== appId)
      : [...hiddenApps, appId];

    setSavingAppId(appId);
    setBanner(null);
    setHiddenApps(nextHidden);
    try {
      const res = await updateAdminAppsVisibility(nextHidden);
      setHiddenApps(res.hidden_apps);
      onHiddenAppsChange?.(res.hidden_apps);
    } catch (err) {
      setHiddenApps(hiddenApps);
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo actualizar la visibilidad",
      });
    } finally {
      setSavingAppId(null);
    }
  }

  useEffect(() => {
    if (isAdmin) {
      void loadDashboard();
    }
  }, [isAdmin, loadDashboard]);

  async function handleAdminGateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const res = await adminLogin(adminUser, adminPass);
      setToken(res.access_token);
      onAuthSuccess(res.user);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Acceso denegado");
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleApprove(req: AccessRequestItem) {
    setBusyRequestId(req.id);
    setBanner(null);
    try {
      await approveAccessRequest(req.id);
      setBanner({
        tone: "success",
        text: `Cuenta aprobada y activada para ${req.username}.`,
      });
      await loadDashboard();
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo aprobar la solicitud",
      });
    } finally {
      setBusyRequestId(null);
    }
  }

  async function handleReject(req: AccessRequestItem) {
    setBusyRequestId(req.id);
    setBanner(null);
    try {
      await rejectAccessRequest(req.id);
      setBanner({ tone: "info", text: `Solicitud de ${req.username} rechazada.` });
      await loadDashboard();
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo rechazar la solicitud",
      });
    } finally {
      setBusyRequestId(null);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    setBanner(null);
    try {
      await createAdminUser({
        username: newUsername,
        password: newPassword,
        role: newRole,
      });
      setBanner({ tone: "success", text: `Usuario ${newUsername} creado.` });
      setNewUsername("");
      setNewPassword("");
      setNewRole("producer");
      await loadDashboard();
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo crear el usuario",
      });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleDeleteUser(u: AdminUserItem) {
    setBanner(null);
    try {
      await deleteAdminUser(u.id);
      setBanner({ tone: "info", text: `Cuenta ${u.username} eliminada.` });
      await loadDashboard();
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo eliminar el usuario",
      });
    }
  }

  if (!isAdmin) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-140px)] max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <SurfaceCard padding="lg">
          <div className="mb-5 flex items-center gap-3">
            <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                Consola de Administración
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Acceso privado restringido al administrador de Studio Hub.
              </p>
            </div>
          </div>

          {user && user.role !== "admin" && (
            <div className="mb-4">
              <AlertBanner tone="warning">
                Has iniciado sesión como <strong>{user.username}</strong> (productor). Introduce
                credenciales de administrador para continuar.
              </AlertBanner>
            </div>
          )}

          <form onSubmit={(e) => void handleAdminGateSubmit(e)} className="space-y-4">
            <Input
              id="admin-username"
              type="text"
              required
              label="Usuario administrador"
              placeholder="admin"
              value={adminUser}
              onChange={(e) => setAdminUser(e.target.value)}
              leftIcon={<UserIcon className="h-3.5 w-3.5" />}
            />
            <Input
              id="admin-password"
              type="password"
              required
              label="Contraseña"
              placeholder="••••••••"
              value={adminPass}
              onChange={(e) => setAdminPass(e.target.value)}
              leftIcon={<KeyRound className="h-3.5 w-3.5" />}
            />

            {loginError && <AlertBanner tone="error">{loginError}</AlertBanner>}

            <Button
              id="admin-login-submit"
              type="submit"
              variant="primary"
              size="lg"
              loading={loginLoading}
              className="w-full"
            >
              Entrar al Panel Admin
            </Button>
          </form>
        </SurfaceCard>
      </main>
    );
  }

  const pendingCount = overview?.stats.pending_requests_count ?? 0;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Panel de Administración
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Gestión de solicitudes de acceso, cuentas de productores y estado del Hub oficial.
            </p>
          </div>
        </div>

        <Button
          variant="oled"
          size="sm"
          onClick={() => void loadDashboard()}
          loading={loadingData}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Actualizar estado
        </Button>
      </div>

      {banner && <AlertBanner tone={banner.tone}>{banner.text}</AlertBanner>}

      {/* Estado general de la infraestructura y métricas */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Base de Datos & Storage
            </span>
            <Database className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="mt-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Neon PostgreSQL</span>
              <TagBadge>{overview?.services.neon_db || "..."}</TagBadge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Backblaze B2</span>
              <TagBadge>{overview?.services.backblaze_b2 || "..."}</TagBadge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Google Drive</span>
              <TagBadge>{overview?.services.google_drive_oauth || "..."}</TagBadge>
            </div>
          </div>
        </SurfaceCard>

        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Solicitudes Pendientes
            </span>
            <Mail className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <OledDisplay className="mt-3 px-3 py-2 font-mono text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {pendingCount}
          </OledDisplay>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Esperando aprobación y contraseña
          </p>
        </SurfaceCard>

        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Cuentas Activas
            </span>
            <Users className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <OledDisplay className="mt-3 px-3 py-2 font-mono text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {overview?.stats.users_count ?? 0}
          </OledDisplay>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Productores y administradores en Neon
          </p>
        </SurfaceCard>

        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Catálogo en la Nube
            </span>
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="mt-3 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Samples Splice</span>
              <span>{overview?.stats.samples_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Favoritos</span>
              <span>{overview?.stats.favorites_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Radar Items</span>
              <span>{overview?.stats.radar_items_count ?? 0}</span>
            </div>
          </div>
        </SurfaceCard>
      </section>

      {/* Visibilidad de Apps para usuarios no admin */}
      <section aria-label="Visibilidad de aplicaciones">
        <SurfaceCard padding="lg">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Visibilidad de Apps (No Admin)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Oculta módulos a los productores normales. Tú como administrador siempre verás todas las apps.
              </p>
            </div>
            <TagBadge>{hiddenApps.length} ocultas</TagBadge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {HUB_APP_CONTROLS.map((app) => {
              const isHidden = hiddenApps.includes(app.id);
              const busy = savingAppId === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleAppVisibility(app.id)}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                    isHidden
                      ? "border-amber-500/40 bg-amber-500/10"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {app.label}
                    </span>
                    {isHidden ? (
                      <EyeOff className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Eye className="h-4 w-4 shrink-0 text-emerald-400" />
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-muted)]">
                    {app.desc}
                  </p>
                  <span
                    className={`mt-3 inline-flex w-fit rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${
                      isHidden
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    {busy ? "Guardando..." : isHidden ? "Oculta a no admin" : "Visible"}
                  </span>
                </button>
              );
            })}
          </div>
        </SurfaceCard>
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Solicitudes de acceso */}
        <section className="lg:col-span-7">
          <SurfaceCard padding="lg">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Solicitudes de Acceso
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Aprueba o rechaza solicitudes (el usuario ya eligió su contraseña).
                </p>
              </div>
              <TagBadge>{requests.length} total</TagBadge>
            </div>

            {requests.length === 0 ? (
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title="Sin solicitudes todavía"
                description="Cuando alguien pulse 'Pedir acceso' en el login del Hub aparecerá aquí."
              />
            ) : (
              <div className="space-y-3">
                {requests.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-[var(--text-primary)]">
                            {req.username}
                          </span>
                          <TagBadge>
                            {req.status === "pending"
                              ? "Pendiente"
                              : req.status === "approved"
                                ? "Aprobada"
                                : "Rechazada"}
                          </TagBadge>
                        </div>
                        {req.message && (
                          <p className="mt-1 text-xs text-[var(--text-muted)]">“{req.message}”</p>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {new Date(req.created_at).toLocaleDateString("es-ES")}
                      </span>
                    </div>

                    {req.status === "pending" && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
                        <Button
                          variant="primary"
                          size="sm"
                          loading={busyRequestId === req.id}
                          onClick={() => void handleApprove(req)}
                          leftIcon={<Check className="h-3.5 w-3.5" />}
                        >
                          Aprobar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyRequestId === req.id}
                          onClick={() => void handleReject(req)}
                          leftIcon={<X className="h-3.5 w-3.5" />}
                        >
                          Rechazar
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </section>

        {/* Crear cuenta manual + Lista de cuentas */}
        <section className="space-y-6 lg:col-span-5">
          <SurfaceCard padding="lg">
            <div className="mb-4 flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Crear Cuenta Manualmente
              </h2>
            </div>

            <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-3">
              <Input
                id="create-user-name"
                type="text"
                required
                minLength={2}
                label="Usuario"
                placeholder="DJInvitado"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
              />
              <Input
                id="create-user-password"
                type="text"
                required
                minLength={4}
                label="Contraseña inicial"
                placeholder="Mínimo 4 caracteres"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                  Rol
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as "producer" | "admin")}
                  className="oled-well h-9 w-full rounded-lg px-3 text-xs text-[var(--text-primary)] focus:outline-none"
                >
                  <option value="producer">Productor (acceso normal)</option>
                  <option value="admin">Administrador</option>
                </select>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={creatingUser}
                className="w-full"
              >
                Crear cuenta
              </Button>
            </form>
          </SurfaceCard>

          <SurfaceCard padding="lg">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Cuentas Registradas
              </h2>
              <TagBadge>{users.length}</TagBadge>
            </div>
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {u.username}
                      </span>
                      <TagBadge>{u.role}</TagBadge>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      Alta: {new Date(u.created_at).toLocaleDateString("es-ES")}
                    </p>
                  </div>
                  {u.id !== user?.id && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title="Eliminar usuario"
                      onClick={() => void handleDeleteUser(u)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </SurfaceCard>
        </section>
      </div>

      {/* Bandeja de Sugerencias y Bugs */}
      <section aria-label="Sugerencias y bugs de usuarios">
        <SurfaceCard padding="lg">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[var(--accent)]" />
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Sugerencias y Bugs
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Mensajes enviados por los productores desde el botón Feedback del Hub.
                </p>
              </div>
            </div>
            <TagBadge>
              {feedbacks.filter((f) => f.status === "open").length} abiertos / {feedbacks.length} total
            </TagBadge>
          </div>

          {feedbacks.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title="Sin sugerencias ni bugs todavía"
              description="Cuando algún usuario envíe feedback desde la barra superior aparecerá aquí."
            />
          ) : (
            <div className="space-y-3">
              {feedbacks.map((fb) => {
                const isBug = fb.kind === "bug";
                const isResolved = fb.status === "resolved";
                return (
                  <div
                    key={fb.id}
                    className={`rounded-lg border p-3.5 transition-opacity ${
                      isResolved
                        ? "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/35 opacity-65"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-medium ${
                            isBug
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-sky-500/15 text-sky-300"
                          }`}
                        >
                          {isBug ? <Bug className="h-3 w-3" /> : <Lightbulb className="h-3 w-3" />}
                          {isBug ? "Bug" : "Sugerencia"}
                        </span>
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          @{fb.username}
                        </span>
                        {fb.page_path && (
                          <span className="rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                            {fb.page_path}
                          </span>
                        )}
                        <TagBadge>{isResolved ? "Resuelto" : "Abierto"}</TagBadge>
                      </div>

                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {new Date(fb.created_at).toLocaleString("es-ES", {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>

                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                      {fb.message}
                    </p>

                    <div className="mt-3 flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleToggleFeedbackStatus(fb)}
                        leftIcon={<Check className="h-3.5 w-3.5" />}
                      >
                        {isResolved ? "Reabrir" : "Marcar resuelto"}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleDeleteFeedback(fb)}
                        title="Eliminar feedback"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SurfaceCard>
      </section>
    </main>
  );
}
