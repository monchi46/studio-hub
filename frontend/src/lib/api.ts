import type {
  AccessRequestItem,
  AdminOverview,
  AdminUserItem,
  BeatComment,
  BeatProject,
  BeatProjectDetail,
  BeatTrack,
  BeatTrackSearchResponse,
  BeatVersion,
  FeedbackItem,
  HealthResponse,
  RadarItem,
  RadarSourceStat,
  SampleFacets,
  SampleItem,
  SharedProjectResponse,
  User,
  UserCover,
} from "./types";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:7860").replace(/\/$/, "");
const TOKEN_KEY = "studio_hub_jwt";
export const DESKTOP_APP_DOWNLOAD_URL =
  import.meta.env.VITE_DESKTOP_APP_URL || "https://github.com/monchi46/studio-hub/releases";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs?: number
): Promise<T> {
  // Timeout duro opcional: sin él, una petición colgada dejaba la UI
  // en "buscando…" para siempre.
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs && !init.signal) {
    const ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(), timeoutMs);
    init = { ...init, signal: ctrl.signal };
  }
  try {
    return await apiFetchInner<T>(path, init);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function apiFetchInner<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const method = (init.method || "GET").toUpperCase();
  const maxAttempts = method === "GET" ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
      if ((resp.status === 502 || resp.status === 503 || resp.status === 504) && attempt < maxAttempts) {
        await sleep(1400);
        continue;
      }
      if (!resp.ok) {
        if (
          resp.status === 401 &&
          token &&
          !path.startsWith("/api/auth/login") &&
          !path.startsWith("/api/admin/login") &&
          !path.startsWith("/api/beats/share/")
        ) {
          setToken(null);
          window.dispatchEvent(new CustomEvent("studiohub:unauthorized"));
        }
        const errBody = await resp.json().catch(() => ({ detail: resp.statusText }));
        throw new ApiError(errBody.detail || `Error HTTP ${resp.status}`, resp.status);
      }
      return (await resp.json()) as T;
    } catch (err) {
      if (attempt < maxAttempts && err instanceof TypeError && !init.signal?.aborted) {
        await sleep(1400);
        continue;
      }
      throw err;
    }
  }
  throw new ApiError("No se pudo conectar con el servidor", 0);
}

/**
 * Flujo A: Petición silenciosa GET /api/health para despertar el backend.
 */
export async function pingBackendHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 14000);
  if (signal) {
    signal.addEventListener("abort", () => ctrl.abort(), { once: true });
  }
  try {
    const resp = await fetch(`${API_BASE}/api/health`, { signal: ctrl.signal });
    if (!resp.ok) {
      throw new Error(`Health check failed: ${resp.status}`);
    }
    return (await resp.json()) as HealthResponse;
  } finally {
    clearTimeout(timer);
  }
}

export async function loginUser(username: string, password: string): Promise<{ access_token: string; user: User }> {
  return apiFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export async function requestAccess(
  username: string,
  password: string,
  message = ""
): Promise<{ ok: boolean; message: string }> {
  return apiFetch("/api/auth/request-access", {
    method: "POST",
    body: JSON.stringify({ username, password, message }),
  });
}

export async function fetchCurrentUser(): Promise<User> {
  return apiFetch("/api/auth/me");
}

export async function adminLogin(
  username: string,
  password: string
): Promise<{ access_token: string; user: User }> {
  return apiFetch("/api/admin/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export async function fetchAdminOverview(): Promise<AdminOverview> {
  return apiFetch("/api/admin/overview");
}

export async function updateAdminAppsVisibility(
  hiddenApps: string[]
): Promise<{ ok: boolean; hidden_apps: string[] }> {
  return apiFetch("/api/admin/apps-visibility", {
    method: "PUT",
    body: JSON.stringify({ hidden_apps: hiddenApps }),
  });
}

export async function submitFeedback(payload: {
  kind: "suggestion" | "bug";
  message: string;
  page_path?: string;
}): Promise<{ ok: boolean; feedback: FeedbackItem }> {
  return apiFetch("/api/auth/feedback", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminFeedback(): Promise<{ items: FeedbackItem[] }> {
  return apiFetch("/api/admin/feedback");
}

export async function updateAdminFeedbackStatus(
  feedbackId: string,
  status: "open" | "resolved"
): Promise<{ ok: boolean; id: string; status: string }> {
  return apiFetch(`/api/admin/feedback/${feedbackId}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export async function deleteAdminFeedback(feedbackId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/feedback/${feedbackId}`, {
    method: "DELETE",
  });
}

export async function fetchAccessRequests(): Promise<{ items: AccessRequestItem[] }> {
  return apiFetch("/api/admin/requests");
}

export async function approveAccessRequest(
  requestId: string,
  payload?: { role?: "producer" | "admin"; password?: string }
): Promise<{ ok: boolean; user: AdminUserItem }> {
  return apiFetch(`/api/admin/requests/${requestId}/approve`, {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export async function rejectAccessRequest(requestId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/requests/${requestId}/reject`, {
    method: "POST",
  });
}

export async function deleteAccessRequest(requestId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/requests/${requestId}`, {
    method: "DELETE",
  });
}

export async function fetchAdminUsers(): Promise<{ items: AdminUserItem[] }> {
  return apiFetch("/api/admin/users");
}

export async function createAdminUser(payload: {
  username: string;
  password: string;
  role: "producer" | "admin";
}): Promise<{ user: AdminUserItem }> {
  return apiFetch("/api/admin/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateAdminUserRole(
  userId: string,
  role: "producer" | "admin"
): Promise<{ ok: boolean; user: AdminUserItem }> {
  return apiFetch(`/api/admin/users/${userId}/role`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export async function deleteAdminUser(userId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/users/${userId}`, {
    method: "DELETE",
  });
}

export async function fetchSampleFacets(): Promise<SampleFacets> {
  return apiFetch("/api/splice/facets");
}

export async function fetchSamples(params: {
  q?: string;
  category?: string;
  favoritesOnly?: boolean;
  bpmMin?: number;
  bpmMax?: number;
  musicalKey?: string;
  tag?: string;
  synthName?: string;
  sort?: string;
}): Promise<{ items: SampleItem[]; count: number }> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.category && params.category !== "all") sp.set("category", params.category);
  if (params.favoritesOnly) sp.set("favorites_only", "true");
  if (params.bpmMin) sp.set("bpm_min", String(params.bpmMin));
  if (params.bpmMax) sp.set("bpm_max", String(params.bpmMax));
  if (params.musicalKey) sp.set("musical_key", params.musicalKey);
  if (params.tag) sp.set("tag", params.tag);
  if (params.synthName) sp.set("synth_name", params.synthName);
  if (params.sort && params.sort !== "recent") sp.set("sort", params.sort);
  return apiFetch(`/api/splice/samples?${sp.toString()}`);
}

export async function fetchSimilarSamples(
  sampleId: string,
  limit = 12
): Promise<{ items: SampleItem[]; count: number }> {
  return apiFetch(`/api/splice/samples/${sampleId}/similar?limit=${limit}`);
}

export async function downloadCustomKitZip(name: string, sampleIds: string[]): Promise<Blob> {
  const token = getToken();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const resp = await fetch(`${API_BASE}/api/splice/kit-download`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name, sample_ids: sampleIds }),
  });
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(errBody.detail || `Error HTTP ${resp.status}`);
  }
  return resp.blob();
}

export async function toggleSampleFavorite(
  sampleId: string
): Promise<{ sample_id: string; is_favorite: boolean }> {
  return apiFetch(`/api/splice/samples/${sampleId}/favorite`, {
    method: "POST",
  });
}

export async function uploadPackOrSample(
  file: File,
  packName?: string
): Promise<{ uploaded: SampleItem[]; uploaded_count: number; skipped_duplicates: string[] }> {
  const form = new FormData();
  form.append("file", file);
  if (packName) form.append("pack_name", packName);
  return apiFetch("/api/splice/upload", {
    method: "POST",
    body: form,
  });
}

export function getSampleDownloadUrl(sampleId: string): string {
  const token = getToken();
  const base = `${API_BASE}/api/splice/samples/${sampleId}/download`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function fetchRadarItems(params: {
  source?: string;
  category?: string;
  q?: string;
  includeDismissed?: boolean;
  savedOnly?: boolean;
} = {}): Promise<{ items: RadarItem[]; count: number }> {
  const sp = new URLSearchParams();
  if (params.source && params.source !== "all") sp.set("source", params.source);
  if (params.category && params.category !== "all") sp.set("category", params.category);
  if (params.q) sp.set("q", params.q);
  if (params.includeDismissed) sp.set("include_dismissed", "true");
  if (params.savedOnly) sp.set("saved_only", "true");
  // Corto: en búsqueda compite con el plazo duro de 6,5 s de la vista;
  // si Neon no responde en 6 s, el resto de vías ya ha dado lo suyo.
  return apiFetch(`/api/splice/radar?${sp.toString()}`, {}, 6000);
}

export async function fetchRadarSources(): Promise<{ sources: RadarSourceStat[] }> {
  return apiFetch("/api/splice/radar/sources");
}

export async function syncRadarLive(): Promise<{
  fetched: number;
  inserted: number;
  by_source?: Record<string, number>;
}> {
  return apiFetch("/api/splice/radar/sync", { method: "POST" });
}

export async function ingestBrowserRadarItems(
  items: Array<{
    title: string;
    source: string;
    category: string;
    url: string;
    author: string | null;
    thumbnail_url: string | null;
    summary: string | null;
    created_utc: number | null;
  }>
): Promise<{ ingested: number; inserted: number }> {
  if (items.length === 0) return { ingested: 0, inserted: 0 };
  return apiFetch("/api/splice/radar/ingest", {
    method: "POST",
    body: JSON.stringify({ items: items.slice(0, 150) }),
  });
}

export async function searchRadarSourcesLive(params: {
  q: string;
  source?: string;
  category?: string;
  includeDismissed?: boolean;
  savedOnly?: boolean;
}): Promise<{ items: RadarItem[]; count: number; live_fetched: number }> {
  const sp = new URLSearchParams();
  sp.set("q", params.q);
  if (params.source && params.source !== "all") sp.set("source", params.source);
  if (params.category && params.category !== "all") sp.set("category", params.category);
  if (params.includeDismissed) sp.set("include_dismissed", "true");
  if (params.savedOnly) sp.set("saved_only", "true");
  // El backend acota la búsqueda en vivo a ~4,5-5,5 s; 7 s aquí es el
  // plazo duro para que la UI nunca se quede colgada (la vista corta
  // el render a los 6,5 s y descarta lo que llegue después).
  return apiFetch(`/api/splice/radar/search?${sp.toString()}`, {}, 7000);
}

export interface RadarDownloadResolution {
  ok: boolean;
  download_url: string | null;
  host: string | null;
  mode: "redirect" | "open_tab" | null;
  fallback_url: string;
}

/**
 * Resuelve el enlace de descarga directa de un ítem del Radar: el
 * backend sigue el post original y devuelve el host de descarga
 * (Mega, Drive, MediaFire…) o, si no lo encuentra, el fallback al
 * post. Los ids sintéticos del navegador (`live-reddit-…`) y del
 * demo no existen en Neon, así que no se mandan como item_id.
 */
export async function resolveRadarDownload(
  item: Pick<RadarItem, "id" | "url" | "source" | "title">
): Promise<RadarDownloadResolution> {
  const isSyntheticId =
    item.id.startsWith("live-reddit-") ||
    item.id.startsWith("radar-demo-") ||
    item.id.startsWith("tg-personal-");
  return apiFetch(
    "/api/splice/radar/resolve-download",
    {
      method: "POST",
      body: JSON.stringify({
        ...(isSyntheticId ? {} : { item_id: item.id }),
        url: item.url,
        source: item.source,
        title: item.title,
      }),
    },
    8000
  );
}

export async function fetchRadarTelegramStatus(): Promise<import("./types").RadarTelegramStatus> {
  return apiFetch("/api/splice/radar/telegram/status");
}

export async function startRadarTelegramAuth(
  phone: string
): Promise<{ status: string; phone_hint: string; phone_code_hash: string }> {
  return apiFetch("/api/splice/radar/telegram/auth/start", {
    method: "POST",
    body: JSON.stringify({ phone }),
  });
}

export async function verifyRadarTelegramAuth(
  code: string,
  password?: string
): Promise<{
  status: "connected" | "needs_2fa";
  phone_hint?: string;
  telegram_username?: string | null;
  telegram_name?: string | null;
}> {
  return apiFetch("/api/splice/radar/telegram/auth/verify", {
    method: "POST",
    body: JSON.stringify({ code, ...(password ? { password } : {}) }),
  });
}

export async function disconnectRadarTelegram(): Promise<{ ok: boolean; connected: boolean }> {
  return apiFetch("/api/splice/radar/telegram/auth", { method: "DELETE" });
}

export async function joinRadarTelegramCommunity(
  maxBatch = 6
): Promise<import("./types").RadarTelegramJoinResult> {
  return apiFetch(
    "/api/splice/radar/telegram/join-community",
    {
      method: "POST",
      body: JSON.stringify({ max_batch: maxBatch }),
    },
    90000
  );
}

export async function importRadarTelegramGroups(payload: {
  text: string;
  default_category?: string;
  addlist_url?: string;
}): Promise<{ parsed: number; upserted: number; total_groups: number }> {
  return apiFetch("/api/splice/radar/telegram/groups/import", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteRadarTelegramGroup(groupId: string): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/splice/radar/telegram/groups/${groupId}`, { method: "DELETE" });
}

export async function toggleRadarTelegramSharedIndexer(
  enabled: boolean
): Promise<{ ok: boolean; is_shared_indexer: boolean }> {
  return apiFetch("/api/splice/radar/telegram/shared-indexer", {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

export async function syncRadarTelegramNow(): Promise<{ fetched: number; inserted: number }> {
  return apiFetch("/api/splice/radar/telegram/sync", { method: "POST" }, 45000);
}

export async function fetchRecommendedRadarItems(
  limit = 6
): Promise<{ items: RadarItem[]; count: number }> {
  return apiFetch(`/api/splice/radar/recommended?limit=${limit}`);
}

export async function toggleSaveRadarItem(
  itemId: string
): Promise<{ ok: boolean; id: string; is_saved: boolean }> {
  return apiFetch(`/api/splice/radar/${itemId}/save`, { method: "POST" });
}

export async function dismissRadarItem(itemId: string): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/splice/radar/${itemId}/dismiss`, { method: "POST" });
}

export async function restoreRadarItem(itemId: string): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/splice/radar/${itemId}/restore`, { method: "POST" });
}

// ---------------------------------------------------------------------------
// Perfil de Usuario (misma cuenta core.users del Hub)
// ---------------------------------------------------------------------------
export async function updateUserProfile(payload: {
  instagram_handle?: string | null;
  tiktok_handle?: string | null;
  soundcloud_url?: string | null;
  spotify_url?: string | null;
  youtube_url?: string | null;
}): Promise<User> {
  return apiFetch("/api/auth/profile", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function changeUserPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; message: string }> {
  return apiFetch("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
}

// ---------------------------------------------------------------------------
// Beats & Masters Studio
// ---------------------------------------------------------------------------
type BeatProjectsResponse = { items: BeatProject[]; count: number };

// Caché en memoria de la librería de Beats: entrar en el apartado no
// debe esperar a Render/Neon si ya se cargó en esta sesión. La página
// pinta lo cacheado al instante y revalida en segundo plano.
let beatProjectsCache: { data: BeatProjectsResponse; at: number } | null = null;
let beatProjectsInFlight: Promise<BeatProjectsResponse> | null = null;
export const BEAT_PROJECTS_CACHE_TTL_MS = 60_000;

export function peekBeatProjectsCache(): BeatProjectsResponse | null {
  return beatProjectsCache?.data ?? null;
}

export function invalidateBeatProjectsCache(): void {
  beatProjectsCache = null;
}

export async function fetchBeatProjects(
  options: { force?: boolean } = {}
): Promise<BeatProjectsResponse> {
  if (
    !options.force &&
    beatProjectsCache &&
    Date.now() - beatProjectsCache.at < BEAT_PROJECTS_CACHE_TTL_MS
  ) {
    return beatProjectsCache.data;
  }
  if (!beatProjectsInFlight) {
    beatProjectsInFlight = apiFetch<BeatProjectsResponse>("/api/beats/projects")
      .then((data) => {
        beatProjectsCache = { data, at: Date.now() };
        return data;
      })
      .finally(() => {
        beatProjectsInFlight = null;
      });
  }
  return beatProjectsInFlight;
}

export async function createBeatProject(payload: {
  title: string;
  description?: string;
  cover_finish?: string | null;
}): Promise<{ project: BeatProject }> {
  return apiFetch("/api/beats/projects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchBeatProjectDetail(projectId: string): Promise<BeatProjectDetail> {
  return apiFetch(`/api/beats/projects/${projectId}`);
}

export async function updateBeatProject(
  projectId: string,
  payload: {
    title?: string;
    description?: string;
    cover_finish?: string | null;
    cover_id?: string | null;
    is_public?: boolean;
    allow_downloads?: boolean;
    allow_guest_comments?: boolean;
    share_password?: string;
    clear_share_password?: boolean;
  }
): Promise<BeatProjectDetail> {
  return apiFetch(`/api/beats/projects/${projectId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteBeatProject(projectId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/beats/projects/${projectId}`, { method: "DELETE" });
}

export async function fetchUserCovers(): Promise<{ items: UserCover[] }> {
  return apiFetch("/api/beats/covers");
}

export async function uploadBeatProjectCover(
  projectId: string,
  file: File
): Promise<{ cover_id: string; cover_url: string }> {
  const form = new FormData();
  form.append("file", file);
  return apiFetch(`/api/beats/projects/${projectId}/cover`, {
    method: "POST",
    body: form,
  });
}

export interface BeatTrackMetaInput {
  style_tags?: string[];
  collaborators_instagram?: string[];
  bpm?: number | null;
  musical_key?: string | null;
}

export async function uploadBeatTrack(
  projectId: string,
  file: File,
  title?: string,
  notes?: string,
  meta?: BeatTrackMetaInput
): Promise<{ track: BeatTrack }> {
  const form = new FormData();
  form.append("file", file);
  if (title) form.append("title", title);
  if (notes) form.append("notes", notes);
  if (meta?.style_tags?.length) form.append("style_tags", meta.style_tags.join(","));
  if (meta?.collaborators_instagram?.length)
    form.append("collaborators_instagram", meta.collaborators_instagram.join(","));
  if (meta?.bpm) form.append("bpm", String(meta.bpm));
  if (meta?.musical_key) form.append("musical_key", meta.musical_key);
  return apiFetch(`/api/beats/projects/${projectId}/tracks`, {
    method: "POST",
    body: form,
  });
}

export async function uploadBeatTrackVersion(
  trackId: string,
  file: File,
  notes?: string
): Promise<{ version: BeatVersion }> {
  const form = new FormData();
  form.append("file", file);
  if (notes) form.append("notes", notes);
  return apiFetch(`/api/beats/tracks/${trackId}/versions`, {
    method: "POST",
    body: form,
  });
}

export async function updateBeatTrack(
  trackId: string,
  payload: { title?: string; active_version_id?: string; position?: number } & BeatTrackMetaInput
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/beats/tracks/${trackId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteBeatTrack(trackId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/beats/tracks/${trackId}`, { method: "DELETE" });
}

export async function searchBeatTracks(params: {
  q?: string; tag?: string; musical_key?: string; collaborator?: string;
  bpm_min?: number; bpm_max?: number;
}): Promise<BeatTrackSearchResponse> {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== "") qs.set(k, String(v));
  });
  return apiFetch(`/api/beats/tracks/search?${qs.toString()}`);
}

export function getBeatVersionDownloadUrl(
  versionId: string,
  format: "original" | "mp3" = "original"
): string {
  const token = getToken();
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  if (format !== "original") params.set("format", format);
  const qs = params.toString();
  const base = `${API_BASE}/api/beats/versions/${versionId}/download`;
  return qs ? `${base}?${qs}` : base;
}

export async function fetchBeatComments(trackId: string): Promise<{ items: BeatComment[] }> {
  return apiFetch(`/api/beats/tracks/${trackId}/comments`);
}

export async function addBeatComment(
  trackId: string,
  payload: { body: string; timestamp_sec?: number | null; version_id?: string | null }
): Promise<{ comment: BeatComment }> {
  return apiFetch(`/api/beats/tracks/${trackId}/comments`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteBeatComment(commentId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/beats/comments/${commentId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Enlaces Compartidos (/s/:slug)
// ---------------------------------------------------------------------------
export async function fetchSharedProject(
  slug: string,
  shareToken?: string | null,
  trackId?: string | null
): Promise<SharedProjectResponse> {
  const headers: Record<string, string> = {};
  if (shareToken) headers["X-Share-Token"] = shareToken;
  const qs = trackId ? `?track_id=${encodeURIComponent(trackId)}` : "";
  return apiFetch(`/api/beats/share/${slug}${qs}`, { headers });
}

export async function unlockSharedProject(
  slug: string,
  password: string
): Promise<{ share_token: string }> {
  return apiFetch(`/api/beats/share/${slug}/unlock`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export async function fetchSharedComments(
  slug: string,
  trackId: string,
  shareToken?: string | null
): Promise<{ items: BeatComment[] }> {
  const headers: Record<string, string> = {};
  if (shareToken) headers["X-Share-Token"] = shareToken;
  return apiFetch(`/api/beats/share/${slug}/tracks/${trackId}/comments`, { headers });
}

export async function addSharedComment(
  slug: string,
  trackId: string,
  payload: { body: string; timestamp_sec?: number | null; author_name?: string; version_id?: string | null },
  shareToken?: string | null
): Promise<{ comment: BeatComment }> {
  const headers: Record<string, string> = {};
  if (shareToken) headers["X-Share-Token"] = shareToken;
  return apiFetch(`/api/beats/share/${slug}/tracks/${trackId}/comments`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

export function getSharedVersionDownloadUrl(
  slug: string,
  versionId: string,
  shareToken?: string | null,
  format: "original" | "mp3" = "original"
): string {
  const params = new URLSearchParams();
  if (shareToken) params.set("share_token", shareToken);
  if (format !== "original") params.set("format", format);
  const qs = params.toString();
  const base = `${API_BASE}/api/beats/share/${slug}/versions/${versionId}/download`;
  return qs ? `${base}?${qs}` : base;
}
