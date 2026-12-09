import type {
  AccessRequestItem,
  AdminOverview,
  AdminUserItem,
  BeatComment,
  BeatProject,
  BeatProjectDetail,
  BeatTrack,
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

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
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
        throw new Error(errBody.detail || `Error HTTP ${resp.status}`);
      }
      return (await resp.json()) as T;
    } catch (err) {
      if (attempt < maxAttempts && err instanceof TypeError) {
        await sleep(1400);
        continue;
      }
      throw err;
    }
  }
  throw new Error("No se pudo conectar con el servidor");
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
  return apiFetch(`/api/splice/radar?${sp.toString()}`);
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
  return apiFetch(`/api/splice/radar/search?${sp.toString()}`);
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
export async function fetchBeatProjects(): Promise<{ items: BeatProject[]; count: number }> {
  return apiFetch("/api/beats/projects");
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

export async function uploadBeatTrack(
  projectId: string,
  file: File,
  title?: string,
  notes?: string
): Promise<{ track: BeatTrack }> {
  const form = new FormData();
  form.append("file", file);
  if (title) form.append("title", title);
  if (notes) form.append("notes", notes);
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
  payload: { title?: string; active_version_id?: string; position?: number }
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/beats/tracks/${trackId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteBeatTrack(trackId: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/beats/tracks/${trackId}`, { method: "DELETE" });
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
  shareToken?: string | null
): Promise<SharedProjectResponse> {
  const headers: Record<string, string> = {};
  if (shareToken) headers["X-Share-Token"] = shareToken;
  return apiFetch(`/api/beats/share/${slug}`, { headers });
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

export async function fetchRekordboxConfig(): Promise<import("./types").RekordboxConfig> {
  return apiFetch("/api/rekordbox/config");
}

export async function updateRekordboxConfig(payload: {
  audio_format?: string;
  mp3_bitrate?: string;
  bpm_min?: number;
  bpm_max?: number;
  auto_backup?: boolean;
  export_3band_waveforms?: boolean;
  clean_metadata?: boolean;
  duration_tolerance_sec?: number;
  min_bitrate_kbps?: number;
  only_verified_results?: boolean;
  hotcue_quantize?: boolean;
  spotify_client_id?: string;
  spotify_client_secret?: string;
  cookie_text?: string;
}): Promise<import("./types").RekordboxConfig> {
  return apiFetch("/api/rekordbox/config", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchRekordboxSpotifyStatus(): Promise<import("./types").RekordboxSpotifyStatus> {
  return apiFetch("/api/rekordbox/spotify/status");
}

export async function getRekordboxSpotifyAuthUrl(): Promise<{ auth_url: string; redirect_uri: string }> {
  return apiFetch("/api/rekordbox/spotify/auth-url", { method: "POST" });
}

export async function exchangeRekordboxSpotifyCode(
  codeOrUrl: string
): Promise<import("./types").RekordboxSpotifyStatus> {
  return apiFetch("/api/rekordbox/spotify/exchange", {
    method: "POST",
    body: JSON.stringify({ code_or_url: codeOrUrl }),
  });
}

export async function logoutRekordboxSpotify(): Promise<{ ok: boolean }> {
  return apiFetch("/api/rekordbox/spotify/logout", { method: "POST" });
}

export async function parseRekordboxSources(urls: string[]): Promise<{
  items: import("./types").RekordboxParsedSource[];
  invalid: string[];
}> {
  return apiFetch("/api/rekordbox/sources/parse", {
    method: "POST",
    body: JSON.stringify({ urls }),
  });
}

export async function createOrGetRekordboxJob(jobId?: string | null): Promise<import("./types").RekordboxJobState> {
  return apiFetch("/api/rekordbox/jobs", {
    method: "POST",
    body: JSON.stringify(jobId ? { job_id: jobId } : {}),
  });
}

export async function uploadRekordboxFolderBatch(
  jobId: string,
  files: File[],
  folderName: string
): Promise<{
  batch: import("./types").RekordboxUploadedBatch;
  uploaded_batches: import("./types").RekordboxUploadedBatch[];
}> {
  const form = new FormData();
  for (const f of files) {
    form.append("files", f);
  }
  form.append("folder_name", folderName || "Carpeta local");
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/upload-folder`, {
    method: "POST",
    body: form,
  });
}

export async function uploadRekordboxTracks(
  jobId: string,
  files: File[],
  playlistName: string,
  autoCues = true,
  quantize = true
): Promise<{ added: import("./types").RekordboxTrack[]; skipped: string[]; tracks: import("./types").RekordboxTrack[] }> {
  const form = new FormData();
  for (const f of files) {
    form.append("files", f);
  }
  form.append("playlist_name", playlistName || "Mi USB");
  form.append("auto_cues", String(autoCues));
  form.append("quantize", String(quantize));
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/upload`, {
    method: "POST",
    body: form,
  });
}

export async function startRekordboxTransfer(
  jobId: string,
  payload: {
    sources: { kind: string; value: string; title: string; target_name: string }[];
    destination_mode: "usb" | "local";
    keep_pioneer: boolean;
    auto_cues?: boolean;
  }
): Promise<{ started: boolean }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/transfer/start`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchRekordboxTransferStatus(
  jobId: string
): Promise<import("./types").RekordboxTransferStatus> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/transfer/status`);
}

export async function cancelRekordboxTransfer(jobId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/transfer/cancel`, {
    method: "POST",
  });
}

export async function importBeatsToRekordbox(
  jobId: string,
  projectId: string,
  autoCues = true,
  quantize = true
): Promise<{ added: import("./types").RekordboxTrack[]; tracks: import("./types").RekordboxTrack[] }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/import-beats`, {
    method: "POST",
    body: JSON.stringify({ project_id: projectId, auto_cues: autoCues, quantize }),
  });
}

export async function deleteRekordboxTrack(
  jobId: string,
  trackId: string
): Promise<{ tracks: import("./types").RekordboxTrack[] }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/tracks/${encodeURIComponent(trackId)}`, {
    method: "DELETE",
  });
}

export async function autoRekordboxHotCues(
  jobId: string,
  opts: { trackIds?: string[]; overwrite?: boolean; quantize?: boolean; bpmMin?: number; bpmMax?: number }
): Promise<{ updated: number; protected: number; tracks: import("./types").RekordboxTrack[] }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/hotcues/auto`, {
    method: "POST",
    body: JSON.stringify({
      track_ids: opts.trackIds ?? null,
      overwrite: Boolean(opts.overwrite),
      quantize: opts.quantize ?? true,
      bpm_min: opts.bpmMin ?? 88.0,
      bpm_max: opts.bpmMax ?? 175.0,
    }),
  });
}

export async function fetchRekordboxWaveform(
  jobId: string,
  trackId: string
): Promise<import("./types").RekordboxWaveformData> {
  return apiFetch(
    `/api/rekordbox/jobs/${encodeURIComponent(jobId)}/tracks/${encodeURIComponent(trackId)}/waveform`
  );
}

export function getRekordboxAudioUrl(jobId: string, trackId: string): string {
  const token = getToken();
  const base = `${API_BASE}/api/rekordbox/jobs/${encodeURIComponent(jobId)}/tracks/${encodeURIComponent(trackId)}/audio`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export function getRekordboxCoverUrl(jobId: string, trackId: string): string {
  const token = getToken();
  const base = `${API_BASE}/api/rekordbox/jobs/${encodeURIComponent(jobId)}/tracks/${encodeURIComponent(trackId)}/cover`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function saveRekordboxHotCues(
  jobId: string,
  payload: {
    track_id: string;
    bpm?: number;
    first_beat_ms?: number;
    cues: import("./types").RekordboxHotCue[];
  }
): Promise<{ ok: boolean; track: import("./types").RekordboxTrack }> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/hotcues/save`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function exportRekordboxPioneer(
  jobId: string,
  export3band = true
): Promise<{
  ok: boolean;
  export_summary: import("./types").RekordboxExportSummary;
  staging_files: import("./types").RekordboxStagingFile[];
  tracks?: import("./types").RekordboxTrack[];
}> {
  return apiFetch(`/api/rekordbox/jobs/${encodeURIComponent(jobId)}/export`, {
    method: "POST",
    body: JSON.stringify({ export_3band: export3band }),
  });
}

export function getRekordboxZipDownloadUrl(jobId: string): string {
  const token = getToken();
  const base = `${API_BASE}/api/rekordbox/jobs/${encodeURIComponent(jobId)}/download-zip`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function fetchRekordboxStagingFile(jobId: string, relPath: string): Promise<ArrayBuffer> {
  const token = getToken();
  const res = await fetch(
    `${API_BASE}/api/rekordbox/jobs/${encodeURIComponent(jobId)}/staging-file?path=${encodeURIComponent(relPath)}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.arrayBuffer();
}


