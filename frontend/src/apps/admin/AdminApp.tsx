import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Database,
  HardDrive,
  KeyRound,
  Mail,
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
  deleteAdminUser,
  fetchAccessRequests,
  fetchAdminOverview,
  fetchAdminUsers,
  rejectAccessRequest,
  setToken,
} from "../../lib/api";
import type { AccessRequestItem, AdminOverview, AdminUserItem, User } from "../../lib/types";

interface AdminAppProps {
  user: User | null;
  onAuthSuccess: (user: User) => void;
}

export default function AdminApp({ user, onAuthSuccess }: AdminAppProps) {
  const isAdmin = user?.role === "admin";

  // Gate de acceso administrador
  const [adminUser, setAdminUser] = useState("");
  const [adminPass, setAdminPass] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Datos del panel
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [requests, setRequests] = useState<AccessRequestItem[]>([]);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [banner, setBanner] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    null
  );

  // Contraseñas por solicitud al aprobar
  const [approvePasswords, setApprovePasswords] = useState<Record<string, string>>({});
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  // Formulario de creación manual de cuenta
  const [newEmail, setNewEmail] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"producer" | "admin">("producer");
  const [creatingUser, setCreatingUser] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadingData(true);
    try {
      const [ov, reqs, usrs] = await Promise.all([
        fetchAdminOverview(),
        fetchAccessRequests(),
        fetchAdminUsers(),
      ]);
      setOverview(ov);
      setRequests(reqs.items);
      setUsers(usrs.items);
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo cargar el panel de administración",
      });
    } finally {
      setLoadingData(false);
    }
  }, []);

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
    const pw = (approvePasswords[req.id] || "").trim();
    if (pw.length < 4) {
      setBanner({
        tone: "error",
        text: `Asigna una contraseña de al menos 4 caracteres para ${req.username}.`,
      });
      return;
    }
    setBusyRequestId(req.id);
    setBanner(null);
    try {
      await approveAccessRequest(req.id, pw);
      setBanner({
        tone: "success",
        text: `Cuenta creada para ${req.username} (${req.email}).`,
      });
      setApprovePasswords((prev) => {
        const copy = { ...prev };
        delete copy[req.id];
        return copy;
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
      setBanner({ tone: "info", text: `Solicitud de ${req.email} rechazada.` });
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
        email: newEmail,
        username: newUsername,
        password: newPassword,
        role: newRole,
      });
      setBanner({ tone: "success", text: `Usuario ${newUsername} (${newEmail}) creado.` });
      setNewEmail("");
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
                  Asigna una contraseña para aprobar y crear la cuenta al instante.
                </p>
              </div>
              <TagBadge>{requests.length} total</TagBadge>
            </div>

            {requests.length === 0 ? (
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title="Sin solicitudes todavía"
                description="Cuando alguien pulse 'Solicitar acceso' en el login del Hub aparecerá aquí."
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
                        <p className="font-mono text-xs text-[var(--text-secondary)]">{req.email}</p>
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
                        <input
                          type="text"
                          placeholder="Contraseña para el usuario (mín. 4)"
                          value={approvePasswords[req.id] || ""}
                          onChange={(e) =>
                            setApprovePasswords((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          className="oled-well h-8 flex-1 rounded-md px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                        />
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
                id="create-user-email"
                type="email"
                required
                label="Correo electrónico"
                placeholder="dj@studiohub.audio"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
              />
              <Input
                id="create-user-name"
                type="text"
                required
                minLength={2}
                label="Alias / Usuario"
                placeholder="DJ Invitado"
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
                    <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {u.email}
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
    </main>
  );
}
