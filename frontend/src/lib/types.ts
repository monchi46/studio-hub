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

export interface RekordboxHotCue {
  slot: number;
  time_ms: number;
  label: string;
}

export interface RekordboxTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre?: string;
  playlist_name: string;
  filename: string;
  bpm: number;
  key: string;
  first_beat_ms: number;
  duration_ms: number;
  duration_sec: number;
  size_bytes: number;
  bitrate?: number;
  exported_cdj?: boolean;
  hot_cues: RekordboxHotCue[];
}

export interface RekordboxFolderCount {
  name: string;
  count: number;
}

export interface RekordboxFailedTrack {
  artist?: string;
  title?: string;
  name?: string;
  reason?: string;
  source?: string;
}

export interface RekordboxExportSummary {
  exported_tracks: number;
  playlists: string[];
  folders?: RekordboxFolderCount[];
  zip_size_bytes: number;
  file_count: number;
  failed_tracks?: RekordboxFailedTrack[];
  fallback_tracks?: RekordboxFailedTrack[];
}

export interface RekordboxStagingFile {
  path: string;
  size_bytes: number;
}

export interface RekordboxUploadedBatch {
  id: string;
  name: string;
  path: string;
  track_count: number;
  size_bytes: number;
}

export interface RekordboxJobState {
  job_id: string;
  tracks: RekordboxTrack[];
  uploaded_batches?: RekordboxUploadedBatch[];
  export_ready: boolean;
  export_summary: RekordboxExportSummary | null;
  staging_files: RekordboxStagingFile[];
}

export interface RekordboxWaveformData {
  track: RekordboxTrack;
  duration_ms: number;
  bpm: number;
  first_beat_ms: number;
  low?: number[];
  mid?: number[];
  high?: number[];
  peaks: number[];
  cues: RekordboxHotCue[];
}

export interface RekordboxConfig {
  audio_format: "mp3" | "aiff" | "wav" | "flac" | string;
  mp3_bitrate: string;
  bpm_min: number;
  bpm_max: number;
  auto_backup: boolean;
  export_3band_waveforms: boolean;
  clean_metadata: boolean;
  duration_tolerance_sec: number;
  min_bitrate_kbps: number;
  only_verified_results: boolean;
  hotcue_quantize: boolean;
  spotify_client_id: string;
  spotify_client_secret_set: boolean;
  spotify_redirect_uri: string;
  cookie_set: boolean;
  server_cookie_available?: boolean;
}

export interface RekordboxSpotifyPlaylist {
  id: string;
  kind: string;
  name: string;
  url?: string;
  track_count: number;
}

export interface RekordboxSpotifyStatus {
  connected: boolean;
  has_credentials: boolean;
  redirect_uri: string;
  user_name?: string;
  user_id?: string;
  product?: string;
  playlists?: RekordboxSpotifyPlaylist[];
}

export interface RekordboxParsedSource {
  platform: "spotify" | "soundcloud" | string;
  kind: string;
  value: string;
  title: string;
  track_count: number | null;
}

export interface RekordboxLiveTrack {
  n: number;
  artist: string;
  title: string;
  folder: string;
  status: "done" | "skipped" | "error" | "active" | "queued";
  reason?: string;
  progress: number;
  duration: number;
  phase?: string;
}

export interface RekordboxLogEntry {
  t: string;
  msg: string;
}

export interface RekordboxTransferProgress {
  fraction: number;
  phase: string;
  playlist: string;
  song: string;
  status: "idle" | "running" | "completed" | "error";
  summary: RekordboxExportSummary | null;
  error: string | null;
  failed_tracks: RekordboxFailedTrack[];
  fallback_tracks?: RekordboxFailedTrack[];
}

export interface RekordboxTransferStatus {
  busy: boolean;
  progress: RekordboxTransferProgress;
  logs: RekordboxLogEntry[];
  tracks_live: RekordboxLiveTrack[];
  tracks: RekordboxTrack[];
  export_summary: RekordboxExportSummary | null;
  staging_files: RekordboxStagingFile[];
}


