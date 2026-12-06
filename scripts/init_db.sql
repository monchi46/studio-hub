-- ==============================================================================
-- Studio Hub - DDL de Inicialización para Neon (PostgreSQL + pgvector)
-- Organizado por schemas aislados por app: core, splice, beats
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Schema CORE (Usuarios y sesiones compartidas entre todas las apps)
CREATE SCHEMA IF NOT EXISTS core;

CREATE TABLE IF NOT EXISTS core.users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'producer',
    storage_used_bytes BIGINT NOT NULL DEFAULT 0,
    storage_quota_bytes BIGINT NOT NULL DEFAULT 2147483648,
    instagram_handle TEXT,
    tiktok_handle TEXT,
    soundcloud_url TEXT,
    spotify_url TEXT,
    youtube_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_core_users_username_lower ON core.users (LOWER(username));

CREATE TABLE IF NOT EXISTS core.access_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_core_access_requests_status ON core.access_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS core.hub_settings (
    key TEXT PRIMARY KEY,
    value_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS core.feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES core.users(id) ON DELETE SET NULL,
    username TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'suggestion',
    page_path TEXT,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_core_feedback_status_created ON core.feedback (status, created_at DESC);

-- 2. Schema SPLICE (Samples, presets, embeddings y radar de descubrimiento)
CREATE SCHEMA IF NOT EXISTS splice;

CREATE TABLE IF NOT EXISTS splice.samples (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES core.users(id) ON DELETE SET NULL,
    filename TEXT NOT NULL,
    pack_name TEXT,
    format TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'one-shot', -- one-shot | loop | preset | midi
    duration_ms INTEGER NOT NULL DEFAULT 0,
    bpm INTEGER,
    musical_key TEXT,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    sha256_hash TEXT UNIQUE NOT NULL,
    drive_file_id TEXT,
    b2_preview_url TEXT,
    b2_preview_key TEXT,
    lufs DOUBLE PRECISION,
    synth_name TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}',
    embedding vector(128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_splice_samples_created_at ON splice.samples (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_splice_samples_bpm ON splice.samples (bpm);
CREATE INDEX IF NOT EXISTS idx_splice_samples_key ON splice.samples (musical_key);
CREATE INDEX IF NOT EXISTS idx_splice_samples_format ON splice.samples (format);

CREATE TABLE IF NOT EXISTS splice.favorites (
    user_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
    sample_id UUID NOT NULL REFERENCES splice.samples(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, sample_id)
);

CREATE INDEX IF NOT EXISTS idx_splice_favorites_user ON splice.favorites (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS splice.radar_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    source TEXT NOT NULL,       -- ej. 'r/Drumkits', 'r/SerumPresets', 'Kits4Beats', 'AudioTools'
    category TEXT NOT NULL DEFAULT 'pack',
    url TEXT UNIQUE NOT NULL,
    author TEXT,
    thumbnail_url TEXT,
    summary TEXT,
    published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_splice_radar_published ON splice.radar_items (published_at DESC);

CREATE TABLE IF NOT EXISTS splice.radar_dismissed (
    user_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
    radar_item_id UUID NOT NULL REFERENCES splice.radar_items(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, radar_item_id)
);

CREATE TABLE IF NOT EXISTS splice.radar_saved (
    user_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
    radar_item_id UUID NOT NULL REFERENCES splice.radar_items(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, radar_item_id)
);

-- 3. Schema BEATS (Proyectos, pistas, versiones, portadas, comentarios y enlaces compartidos)
CREATE SCHEMA IF NOT EXISTS beats;

CREATE TABLE IF NOT EXISTS beats.user_covers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
    b2_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS beats.projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    cover_b2_key TEXT,
    cover_finish TEXT,
    cover_id UUID REFERENCES beats.user_covers(id) ON DELETE SET NULL,
    share_slug TEXT UNIQUE NOT NULL,
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    share_password_hash TEXT,
    allow_downloads BOOLEAN NOT NULL DEFAULT FALSE,
    allow_guest_comments BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS beats.tracks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES beats.projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    bpm INTEGER,
    musical_key TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    active_version_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS beats.track_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    track_id UUID NOT NULL REFERENCES beats.tracks(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'ready',
    error_message TEXT,
    b2_stream_key TEXT,
    drive_file_id TEXT,
    original_filename TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    peaks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS beats.comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    track_id UUID NOT NULL REFERENCES beats.tracks(id) ON DELETE CASCADE,
    version_id UUID REFERENCES beats.track_versions(id) ON DELETE SET NULL,
    author_user_id UUID REFERENCES core.users(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    timestamp_sec DOUBLE PRECISION,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_splice_samples_user_created ON splice.samples (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_splice_radar_source_pub ON splice.radar_items (source, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_beats_covers_user ON beats.user_covers (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_beats_projects_owner_updated ON beats.projects (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_beats_tracks_project_pos ON beats.tracks (project_id, position ASC);
CREATE INDEX IF NOT EXISTS idx_beats_versions_track_num ON beats.track_versions (track_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_beats_comments_track_ts ON beats.comments (track_id, created_at ASC);
