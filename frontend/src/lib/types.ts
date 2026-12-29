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
  hidden_apps?: string[];
  storage_used_bytes?: number;
  storage_quota_bytes?: number;
  instagram_handle?: string | null;
  tiktok_handle?: string | null;
  soundcloud_url?: string | null;
  spotify_url?: string | null;
  youtube_url?: string | null;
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
  peaks?: number[] | null;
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

export interface RadarTelegramGroup {
  id: string;
  invite_url: string;
  username: string | null;
  title: string;
  category: string;
  is_public: boolean;
  last_synced_at: string | null;
}

export interface RadarTelegramStatus {
  configured: boolean;
  connected: boolean;
  phone_hint: string | null;
  telegram_username: string | null;
  telegram_name: string | null;
  is_shared_indexer: boolean;
  has_shared_indexer: boolean;
  addlist_url: string;
  groups_count: number;
  public_groups_count: number;
  groups: RadarTelegramGroup[];
}

export interface RadarTelegramJoinResult {
  joined: string[];
  already_joined: string[];
  failed: Array<{ title: string; reason: string }>;
  remaining: number;
  flood_wait_seconds: number;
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
  server?: {
    uptime_seconds: number;
    db_latency_ms: number;
    b2_bucket: string;
  };
  storage?: {
    neon_db_bytes: number;
    neon_quota_bytes?: number;
    splice_bytes: number;
    beats_bytes: number;
    total_media_bytes: number;
    media_quota_bytes?: number;
    beats_projects_count: number;
    beats_versions_count: number;
  };
  stats: {
    users_count: number;
    pending_requests_count: number;
    samples_count: number;
    favorites_count: number;
    radar_items_count: number;
    beats_count: number;
    open_feedback_count?: number;
  };
  hidden_apps?: string[];
}

export interface FeedbackItem {
  id: string;
  user_id: string | null;
  username: string;
  kind: "suggestion" | "bug" | string;
  page_path: string | null;
  message: string;
  status: "open" | "resolved" | string;
  created_at: string;
}

export interface AdminUserItem {
  id: string;
  email: string;
  username: string;
  role: string;
  created_at: string;
  samples_count?: number;
  splice_bytes?: number;
  beats_projects_count?: number;
  beats_tracks_count?: number;
  beats_bytes?: number;
  total_bytes?: number;
}

export interface BeatVersion {
  id: string;
  track_id: string;
  version_number: number;
  notes: string | null;
  status?: "processing" | "ready" | "error" | string;
  error_message?: string | null;
  drive_file_id: string | null;
  original_filename: string | null;
  duration_ms: number;
  size_bytes: number;
  stream_url: string | null;
  peaks: number[];
  created_at: string;
}

export interface BeatTrack {
  id: string;
  project_id: string;
  title: string;
  bpm: number | null;
  musical_key: string | null;
  style_tags?: string[];
  collaborators_instagram?: string[];
  position: number;
  active_version_id: string | null;
  versions: BeatVersion[];
  active_version: BeatVersion | null;
  comment_count: number;
  created_at: string;
}

export interface BeatProject {
  id: string;
  title: string;
  description: string | null;
  cover_url: string | null;
  cover_finish: string | null;
  cover_id: string | null;
  share_slug: string;
  is_public: boolean;
  has_password: boolean;
  allow_downloads: boolean;
  allow_guest_comments: boolean;
  track_count: number;
  created_at: string;
  updated_at: string;
}

export interface BeatProjectDetail extends BeatProject {
  tracks: BeatTrack[];
}

export interface BeatComment {
  id: string;
  track_id: string;
  version_id: string | null;
  author_user_id: string | null;
  author_name: string;
  timestamp_sec: number | null;
  body: string;
  created_at: string;
}

export interface UserCover {
  id: string;
  cover_url: string | null;
  created_at: string;
}

export interface SharedProjectResponse {
  requires_password: boolean;
  title: string;
  owner_username?: string;
  cover_finish?: string | null;
  cover_url?: string | null;
  id?: string;
  description?: string | null;
  share_slug?: string;
  has_password?: boolean;
  allow_downloads?: boolean;
  allow_guest_comments?: boolean;
  instagram_handle?: string | null;
  soundcloud_url?: string | null;
  spotify_url?: string | null;
  tracks?: BeatTrack[];
}

export interface BeatTrackSearchItem extends BeatTrack {
  project_title: string;
  project_share_slug: string;
  cover_url: string | null;
  cover_finish: string | null;
}
export interface BeatTrackSearchResponse {
  items: BeatTrackSearchItem[];
  facets: { tags: string[]; keys: string[]; collaborators: string[] };
}
