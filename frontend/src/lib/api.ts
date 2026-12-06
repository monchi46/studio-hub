import type {
  AccessRequestItem,
  AdminOverview,
  AdminUserItem,
  HealthResponse,
  RadarItem,
  SampleItem,
  User,
} from "./types";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:7860").replace(/\/$/, "");
const TOKEN_KEY = "studio_hub_jwt";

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

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({ detail: resp.statusText }));
    throw new Error(errBody.detail || `Error HTTP ${resp.status}`);
  }
  return resp.json() as Promise<T>;
}

/**
 * Flujo A: Petición silenciosa GET /api/health para despertar el backend.
 */
export async function pingBackendHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const resp = await fetch(`${API_BASE}/api/health`, { signal });
  if (!resp.ok) {
    throw new Error(`Health check failed: ${resp.status}`);
  }
  return resp.json() as Promise<HealthResponse>;
}

export async function loginUser(email: string, password: string): Promise<{ access_token: string; user: User }> {
  return apiFetch("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export async function requestAccess(
  email: string,
  username: string,
  message = ""
): Promise<{ ok: boolean; message: string }> {
  return apiFetch("/api/auth/request-access", {
    method: "POST",
    body: JSON.stringify({ email, username, message }),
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

export async function fetchAccessRequests(): Promise<{ items: AccessRequestItem[] }> {
  return apiFetch("/api/admin/requests");
}

export async function approveAccessRequest(
  requestId: string,
  password: string
): Promise<{ ok: boolean; user: AdminUserItem }> {
  return apiFetch(`/api/admin/requests/${requestId}/approve`, {
    method: "POST",
    body: JSON.stringify({ password }),
  });
}

export async function rejectAccessRequest(requestId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/requests/${requestId}/reject`, {
    method: "POST",
  });
}

export async function fetchAdminUsers(): Promise<{ items: AdminUserItem[] }> {
  return apiFetch("/api/admin/users");
}

export async function createAdminUser(payload: {
  email: string;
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

export async function fetchSamples(params: {
  q?: string;
  category?: string;
  favoritesOnly?: boolean;
  bpmMin?: number;
  bpmMax?: number;
}): Promise<{ items: SampleItem[]; count: number }> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.category && params.category !== "all") sp.set("category", params.category);
  if (params.favoritesOnly) sp.set("favorites_only", "true");
  if (params.bpmMin) sp.set("bpm_min", String(params.bpmMin));
  if (params.bpmMax) sp.set("bpm_max", String(params.bpmMax));
  return apiFetch(`/api/splice/samples?${sp.toString()}`);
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

export async function fetchRadarItems(source = "all"): Promise<{ items: RadarItem[]; count: number }> {
  const sp = new URLSearchParams();
  if (source !== "all") sp.set("source", source);
  return apiFetch(`/api/splice/radar?${sp.toString()}`);
}
