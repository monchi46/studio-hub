import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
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
  Search,
  Server,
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
  CatMascot,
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
  deleteAccessRequest,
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
  updateAdminUserRole,
} from "../../lib/api";
import type {
  AccessRequestItem,
  AdminOverview,
  AdminUserItem,
  FeedbackItem,
  User,
} from "../../lib/types";

function formatBytes(bytes = 0): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatUptime(sec = 0): string {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${sec % 60}s`;
}

const HUB_APP_CONTROLS = [
  { id: "splice", label: "Splice Vault", desc: "Librería de samples, DSP y Kit Builder" },
  { id: "radar", label: "Radar de Packs", desc: "Buscador en Reddit, AudioTools y Kits4Beats" },
  { id: "beats", label: "Beats & Masters", desc: "Proyectos, maquetas, versiones y /s/" },
  { id: "visuals", label: "Visuals 9:16 IG", desc: "Exportador de Reels MP4 en el navegador" },
  { id: "editor", label: "Editor de Vídeos", desc: "Editor tipo CapCut en el navegador con exportación MP4" },
  { id: "rekordbox", label: "Pioneer USB Sync", desc: "Preparador de USB Rekordbox, Beatgrid y Hot Cues" },
  { id: "digicam", label: "Digicam", desc: "Looks digicam para foto y vídeo con stickers, en el navegador" },
  { id: "songpop", label: "MonchiPop", desc: "Juego de adivinar canciones por fragmentos con categorías, Reto Diario y playlists de Spotify" },
  { id: "monchisync", label: "MonchiSync (FL Studio)", desc: "App de bandeja de Windows para subir exports de FL Studio a Mis Beats" },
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

  // Filtros de solicitudes y usuarios
  const [requestFilter, setRequestFilter] = useState<"all" | "pending" | "approved" | "rejected">(
    "all"
  );
  const [requestSearch, setRequestSearch] = useState("");
  const [approveRoles, setApproveRoles] = useState<Record<string, "producer" | "admin">>({});
  const [userSearch, setUserSearch] = useState("");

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
    const chosenRole = approveRoles[req.id] || "producer";
    try {
      await approveAccessRequest(req.id, { role: chosenRole });
      setBanner({
        tone: "success",
        text: `Cuenta aprobada (${chosenRole}) y activada para ${req.username}.`,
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

  async function handleDeleteRequest(req: AccessRequestItem) {
    setBusyRequestId(req.id);
    setBanner(null);
    try {
      await deleteAccessRequest(req.id);
      setRequests((prev) => prev.filter((item) => item.id !== req.id));
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo eliminar la solicitud",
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

  const [updatingRoleId, setUpdatingRoleId] = useState<string | null>(null);

  async function handleToggleUserRole(u: AdminUserItem) {
    const nextRole: "producer" | "admin" = u.role === "admin" ? "producer" : "admin";
    setBanner(null);
    setUpdatingRoleId(u.id);
    try {
      await updateAdminUserRole(u.id, nextRole);
      setUsers((prev) =>
        prev.map((item) => (item.id === u.id ? { ...item, role: nextRole } : item))
      );
      setBanner({
        tone: "success",
        text:
          nextRole === "admin"
            ? `${u.username} ahora es administrador.`
            : `Rol de administrador quitado a ${u.username}.`,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        text: err instanceof Error ? err.message : "No se pudo cambiar el rol del usuario",
      });
    } finally {
      setUpdatingRoleId(null);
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

  const filteredRequests = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    return requests.filter((req) => {
      if (requestFilter !== "all" && req.status !== requestFilter) return false;
      if (!q) return true;
      return (
        req.username.toLowerCase().includes(q) ||
        (req.message || "").toLowerCase().includes(q) ||
        (req.email || "").toLowerCase().includes(q)
      );
    });
  }, [requestFilter, requestSearch, requests]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.username.toLowerCase().includes(q) || u.role.toLowerCase().includes(q)
    );
  }, [userSearch, users]);

  if (!isAdmin) {
    return (
      <main className="yt-enter mx-auto flex min-h-[calc(100dvh-140px)] max-w-md flex-col justify-center px-4 py-10 sm:px-6">
        <SurfaceCard padding="lg">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="yt-eyebrow">MonchiHub · Admin</div>
              <h1 className="mt-0.5 text-[18px] font-[720] tracking-[-0.02em] text-[var(--text)]">
                Consola de Administración
              </h1>
              <p className="text-[12.5px] text-[var(--label-2)]">
                Acceso privado restringido al administrador de MonchiHub.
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
              leftIcon={<UserIcon className="h-4 w-4" />}
            />
            <Input
              id="admin-password"
              type="password"
              required
              label="Contraseña"
              placeholder="••••••••"
              value={adminPass}
              onChange={(e) => setAdminPass(e.target.value)}
              leftIcon={<KeyRound className="h-4 w-4" />}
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
    <main className="yt-enter mx-auto max-w-6xl space-y-4 overflow-x-clip px-3 pt-3 pb-10 sm:space-y-6 sm:px-6 sm:pt-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
        <div className="flex items-center gap-3.5">
          <CatMascot variant={loadingData ? "loading" : "lengua"} size={48} />
          <div>
            <div className="yt-eyebrow">MonchiHub · Consola</div>
            <h1 className="yt-h1 mt-1">Panel de Administración</h1>
            <p className="yt-sub mt-1">
              Gestión de solicitudes de acceso, cuentas de productores y visibilidad de módulos.
            </p>
          </div>
        </div>

        <Button
          variant="oled"
          size="sm"
          className="w-full justify-center sm:w-auto"
          onClick={() => void loadDashboard()}
          loading={loadingData}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
        >
          Actualizar estado
        </Button>
      </div>

      {banner && <AlertBanner tone={banner.tone}>{banner.text}</AlertBanner>}

      {/* Estado de servidores, almacenamiento global y métricas */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Estado de Servidores
            </span>
            <Server className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="mt-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">API Backend</span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[var(--status-online)]">
                <Activity className="h-3 w-3" />
                {overview?.server ? formatUptime(overview.server.uptime_seconds) : "..."}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Neon PostgreSQL</span>
              <span className="font-mono text-[11px] text-[var(--text-primary)]">
                {overview?.services.neon_db === "connected"
                  ? `OK · ${overview?.server?.db_latency_ms ?? 0}ms`
                  : overview?.services.neon_db || "..."}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Backblaze B2</span>
              <TagBadge>
                {overview?.services.backblaze_b2 === "configured"
                  ? overview?.server?.b2_bucket || "OK"
                  : "off"}
              </TagBadge>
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
              Almacenamiento Global
            </span>
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
          </div>
          {(() => {
            const used = overview?.storage?.total_media_bytes ?? 0;
            const quota = overview?.storage?.media_quota_bytes ?? 10 * 1024 ** 3;
            const free = Math.max(0, quota - used);
            const usedPct = Math.min(100, (used / Math.max(1, quota)) * 100);
            const splicePct = Math.min(100, ((overview?.storage?.splice_bytes ?? 0) / Math.max(1, quota)) * 100);
            const beatsPct = Math.min(100 - splicePct, ((overview?.storage?.beats_bytes ?? 0) / Math.max(1, quota)) * 100);
            return (
              <>
                <OledDisplay className="mt-3 flex items-baseline justify-between px-3 py-2 font-mono tabular-nums">
                  <span className="text-lg font-medium text-[var(--text-primary)]">
                    {formatBytes(used)}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    / {formatBytes(quota)} ({usedPct.toFixed(1)}%)
                  </span>
                </OledDisplay>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="flex h-full w-full">
                    <div className="bg-[var(--accent)]" style={{ width: `${Math.max(splicePct > 0 ? 1 : 0, splicePct)}%` }} />
                    <div className="bg-white" style={{ width: `${Math.max(beatsPct > 0 ? 1 : 0, beatsPct)}%` }} />
                  </div>
                </div>
                <div className="mt-2 space-y-1 font-mono text-[11px] tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-[var(--status-online)]">Disponible libre</span>
                    <span className="text-[var(--status-online)]">{formatBytes(free)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-[var(--text-secondary)]">● Splice</span>
                    <span>{formatBytes(overview?.storage?.splice_bytes ?? 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-white">● Beats</span>
                    <span>{formatBytes(overview?.storage?.beats_bytes ?? 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-sans text-[var(--text-muted)]">Base de datos</span>
                    <span>
                      {formatBytes(overview?.storage?.neon_db_bytes ?? 0)} /{" "}
                      {formatBytes(overview?.storage?.neon_quota_bytes ?? 512 * 1024 ** 2)}
                    </span>
                  </div>
                </div>
              </>
            );
          })()}
        </SurfaceCard>

        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Solicitudes & Cola
            </span>
            <Mail className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <OledDisplay className="mt-3 px-3 py-2 font-mono text-2xl font-medium tabular-nums text-[var(--text-primary)]">
            {pendingCount}
          </OledDisplay>
          <div className="mt-2 space-y-1 text-[11px] text-[var(--text-muted)]">
            <div className="flex items-center justify-between">
              <span>Pendientes</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">{pendingCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Feedback abierto</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {overview?.stats.open_feedback_count ?? 0}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Cuentas activas</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {overview?.stats.users_count ?? 0}
              </span>
            </div>
          </div>
        </SurfaceCard>

        <SurfaceCard padding="md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Catálogo en la Nube
            </span>
            <Database className="h-4 w-4 text-[var(--accent)]" />
          </div>
          <div className="mt-3 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Samples Splice</span>
              <span>{overview?.stats.samples_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Proyectos Beats</span>
              <span>{overview?.storage?.beats_projects_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Pistas / Versiones</span>
              <span>
                {overview?.stats.beats_count ?? 0} / {overview?.storage?.beats_versions_count ?? 0}
              </span>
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
              <h2 className="text-sm font-medium text-[var(--text-primary)]">
                Visibilidad de Apps (No Admin)
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Oculta módulos a los productores normales. Tú como administrador siempre verás todas las apps.
              </p>
            </div>
            <TagBadge>{hiddenApps.length} ocultas</TagBadge>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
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
                      ? "border-[var(--accent)]/40 bg-[var(--accent)]/10"
                      : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 hover:border-[var(--border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {app.label}
                    </span>
                    {isHidden ? (
                      <EyeOff className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    ) : (
                      <Eye className="h-4 w-4 shrink-0 text-[var(--status-online)]" />
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-[var(--text-muted)]">
                    {app.desc}
                  </p>
                  <span
                    className={`mt-3 inline-flex w-fit rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${
                      isHidden
                        ? "bg-[var(--accent)]/20 text-[var(--accent)]"
                        : "bg-[var(--status-online)]/15 text-[var(--status-online)]"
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
        <section className="min-w-0 lg:col-span-7">
          <SurfaceCard padding="lg">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium text-[var(--text-primary)]">
                  Solicitudes de Acceso
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Filtra, asigna rol al aprobar o limpia el historial de solicitudes.
                </p>
              </div>
              <TagBadge>
                {requests.filter((r) => r.status === "pending").length} pendientes / {requests.length} total
              </TagBadge>
            </div>

            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { id: "all", label: "Todas" },
                    { id: "pending", label: "Pendientes" },
                    { id: "approved", label: "Aprobadas" },
                    { id: "rejected", label: "Rechazadas" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRequestFilter(tab.id)}
                    className={`inline-flex min-h-[44px] items-center rounded-full px-2.5 py-1 text-xs font-medium transition-colors md:min-h-0 ${
                      requestFilter === tab.id
                        ? "studio-control text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-48">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={requestSearch}
                  onChange={(e) => setRequestSearch(e.target.value)}
                  placeholder="Buscar usuario..."
                  className="oled-well h-8 w-full rounded-[12px] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>
            </div>

            {filteredRequests.length === 0 ? (
              <EmptyState
                mascot="la_roca"
                icon={<Mail className="h-5 w-5" />}
                title={requests.length === 0 ? "Sin solicitudes todavía" : "Sin resultados con este filtro"}
                description={
                  requests.length === 0
                    ? "Cuando alguien pulse 'Pedir acceso' en el login del Hub aparecerá aquí."
                    : "Prueba cambiando el filtro de estado o el texto de búsqueda."
                }
              />
            ) : (
              <div className="max-h-[34rem] space-y-3 overflow-y-auto overscroll-contain pr-1">
                {filteredRequests.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 p-3.5"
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
                      <div className="text-right font-mono text-[11px] text-[var(--text-muted)]">
                        <div>{new Date(req.created_at).toLocaleDateString("es-ES")}</div>
                        {req.reviewed_at && (
                          <div className="text-[10px]">
                            Rev: {new Date(req.reviewed_at).toLocaleDateString("es-ES")}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                      {req.status === "pending" ? (
                        <>
                          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                            <select
                              aria-label={`Rol para ${req.username}`}
                              value={approveRoles[req.id] || "producer"}
                              onChange={(e) =>
                                setApproveRoles((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value as "producer" | "admin",
                                }))
                              }
                              className="oled-well h-10 w-full rounded-[12px] px-2.5 text-xs text-[var(--text-primary)] focus:outline-none sm:h-8 sm:w-auto"
                            >
                              <option value="producer">Rol: Productor</option>
                              <option value="admin">Rol: Admin</option>
                            </select>
                            <Button
                              variant="primary"
                              size="sm"
                              className="flex-1 justify-center sm:flex-none"
                              loading={busyRequestId === req.id}
                              onClick={() => void handleApprove(req)}
                              leftIcon={<Check className="h-3.5 w-3.5" />}
                            >
                              Aprobar
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="flex-1 justify-center sm:flex-none"
                              disabled={busyRequestId === req.id}
                              onClick={() => void handleReject(req)}
                              leftIcon={<X className="h-3.5 w-3.5" />}
                            >
                              Rechazar
                            </Button>
                          </div>
                        </>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Solicitud procesada
                        </span>
                      )}

                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyRequestId === req.id}
                        onClick={() => void handleDeleteRequest(req)}
                        title="Eliminar del historial"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--untitled-red)]" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </section>

        {/* Crear cuenta manual + Lista de cuentas */}
        <section className="min-w-0 space-y-6 lg:col-span-5">
          <SurfaceCard padding="lg">
            <div className="mb-4 flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-sm font-medium text-[var(--text-primary)]">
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
                  className="oled-well h-9 w-full rounded-[12px] px-3 text-xs text-[var(--text-primary)] focus:outline-none"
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
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-[var(--accent)]" />
                <div>
                  <h2 className="text-sm font-medium text-[var(--text-primary)]">
                    Cuentas & Almacenamiento por Usuario
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Disponible total:{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {formatBytes(overview?.storage?.media_quota_bytes ?? 10 * 1024 ** 3)}
                    </span>{" "}
                    · Libre:{" "}
                    <span className="font-mono text-[var(--status-online)]">
                      {formatBytes(
                        Math.max(
                          0,
                          (overview?.storage?.media_quota_bytes ?? 10 * 1024 ** 3) -
                            (overview?.storage?.total_media_bytes ?? 0)
                        )
                      )}
                    </span>
                  </p>
                </div>
              </div>
              <TagBadge>{users.length} cuentas</TagBadge>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Filtrar por usuario o rol..."
                className="oled-well h-8 w-full rounded-[12px] pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>

            <div className="max-h-[28rem] space-y-2.5 overflow-y-auto overscroll-contain pr-1">
              {filteredUsers.map((u) => {
                const quotaBytes = Math.max(
                  1,
                  overview?.storage?.media_quota_bytes ?? 10 * 1024 ** 3
                );
                const maxUserBytes = Math.max(
                  1,
                  ...users.map((item) => item.total_bytes ?? 0)
                );
                const totalBytes = u.total_bytes ?? 0;
                const spliceBytes = u.splice_bytes ?? 0;
                const beatsBytes = u.beats_bytes ?? 0;
                const splicePct = (spliceBytes / maxUserBytes) * 100;
                const beatsPct = (beatsBytes / maxUserBytes) * 100;
                const quotaPct = (totalBytes / quotaBytes) * 100;

                return (
                  <div
                    key={u.id}
                    className="rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/60 px-3.5 py-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface)] text-sm font-semibold text-[var(--text-primary)]">
                        {u.username.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="min-w-0 truncate text-sm font-semibold text-[var(--text-primary)]">
                            {u.username}
                          </span>
                          <TagBadge>{u.role}</TagBadge>
                        </div>
                        <p className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                          Alta: {new Date(u.created_at).toLocaleDateString("es-ES")} ·{" "}
                          {formatBytes(totalBytes)} · {quotaPct.toFixed(1)}%
                        </p>
                      </div>
                      {u.id !== user?.id && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="shrink-0"
                          title="Eliminar usuario"
                          aria-label={`Eliminar a ${u.username}`}
                          onClick={() => void handleDeleteUser(u)}
                        >
                          <Trash2 className="h-4 w-4 text-[var(--untitled-red)]" />
                        </Button>
                      )}
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div className="flex h-full w-full">
                        <div className="bg-[var(--accent)]" style={{ width: `${splicePct}%` }} />
                        <div className="bg-white" style={{ width: `${beatsPct}%` }} />
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[var(--text-secondary)]">
                      <span>
                        ● Sonidos: {u.samples_count ?? 0} ({formatBytes(spliceBytes)})
                      </span>
                      <span>
                        ● Beats: {u.beats_projects_count ?? 0} proy · {u.beats_tracks_count ?? 0}{" "}
                        pistas ({formatBytes(beatsBytes)})
                      </span>
                    </div>
                    {u.id !== user?.id && (
                      <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                        <Button
                          variant={u.role === "admin" ? "ghost" : "primary"}
                          size="sm"
                          className="w-full justify-center sm:w-auto"
                          disabled={updatingRoleId === u.id}
                          title={
                            u.role === "admin"
                              ? "Quitar rol de administrador"
                              : "Hacer administrador"
                          }
                          onClick={() => void handleToggleUserRole(u)}
                          leftIcon={<ShieldCheck className="h-3.5 w-3.5" />}
                        >
                          {updatingRoleId === u.id
                            ? "Guardando…"
                            : u.role === "admin"
                              ? "Quitar admin"
                              : "Hacer admin"}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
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
                <h2 className="text-sm font-medium text-[var(--text-primary)]">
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
              mascot="taladro"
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
                    className={`rounded-[16px] border p-3.5 transition-opacity ${
                      isResolved
                        ? "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/35 opacity-65"
                        : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium ${
                            isBug
                              ? "bg-[var(--untitled-red)]/15 text-[var(--untitled-red)]"
                              : "bg-white/[0.06] text-[var(--text-secondary)]"
                          }`}
                        >
                          {isBug ? <Bug className="h-3 w-3" /> : <Lightbulb className="h-3 w-3" />}
                          {isBug ? "Bug" : "Sugerencia"}
                        </span>
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          @{fb.username}
                        </span>
                        {fb.page_path && (
                          <span className="rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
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
                        <Trash2 className="h-3.5 w-3.5 text-[var(--untitled-red)]" />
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
