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

-- 3. Schema BEATS (Reservado para futura app de demos/masters)
CREATE SCHEMA IF NOT EXISTS beats;

CREATE TABLE IF NOT EXISTS beats.tracks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES core.users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    bpm INTEGER,
    musical_key TEXT,
    b2_stream_url TEXT,
    b2_cover_url TEXT,
    drive_master_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
