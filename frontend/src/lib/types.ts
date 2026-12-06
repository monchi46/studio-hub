export type BackendStatus = "waking" | "online" | "offline";

export interface HealthResponse {
  status: string;
  services: {
    neon_db: string;
    backblaze_b2: string;
    google_drive_oauth: string;
  };
}

export interface User {
  id: string;
  email: string;
  username: string;
  role?: string;
}

export interface SampleItem {
  id: string;
  filename: string;
  pack_name: string | null;
  format: string;
  category: "one-shot" | "loop" | "preset" | "midi" | string;
  duration_ms: number;
  bpm: number | null;
  musical_key: string | null;
  lufs?: number | null;
  synth_name?: string | null;
  size_bytes: number;
  sha256_hash: string;
  drive_file_id: string | null;
  b2_preview_url: string | null;
  tags: string[];
  has_embedding?: boolean;
  similarity?: number;
  is_favorite?: boolean;
  created_at: string;
}

export interface SampleFacets {
  keys: string[];
  tags: { tag: string; count: number }[];
  synths: { synth: string; count: number }[];
  bpm_min: number | null;
  bpm_max: number | null;
  total_count: number;
}

export interface RadarItem {
  id: string;
  title: string;
  source: string;
  category: string;
  url: string;
  author: string | null;
  thumbnail_url: string | null;
  summary: string | null;
  published_at: string;
  is_dismissed?: boolean;
  is_saved?: boolean;
}

export interface RadarSourceStat {
  source: string;
  count: number;
}

export interface AccessRequestItem {
  id: string;
  email: string;
  username: string;
  message: string;
  status: "pending" | "approved" | "rejected" | string;
  created_at: string;
  reviewed_at: string | null;
}

export interface AdminOverview {
  services: {
    neon_db: string;
    backblaze_b2: string;
    google_drive_oauth: string;
  };
  stats: {
    users_count: number;
    pending_requests_count: number;
    samples_count: number;
    favorites_count: number;
    radar_items_count: number;
    beats_count: number;
  };
}

export interface AdminUserItem {
  id: string;
  email: string;
  username: string;
  role: string;
  created_at: string;
}
