from __future__ import annotations

import asyncpg
from fastapi import HTTPException, status

from app.core.config import get_settings

_pool: asyncpg.Pool | None = None


async def init_db_pool() -> None:
    global _pool
    settings = get_settings()
    if not settings.is_db_configured:
        _pool = None
        return
    _pool = await asyncpg.create_pool(
        dsn=settings.database_url,
        min_size=0,
        max_size=10,
        max_inactive_connection_lifetime=45.0,
        command_timeout=30.0,
        statement_cache_size=0,
    )


async def close_db_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_db_pool() -> asyncpg.Pool:
    if _pool is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Base de datos Neon no configurada (DATABASE_URL ausente).",
        )
    return _pool


async def check_db_health() -> bool:
    if _pool is None:
        return False
    try:
        async with _pool.acquire() as conn:
            await conn.fetchval("SELECT 1")
        return True
    except Exception:
        return False


VALID_HUB_APPS = ("splice", "radar", "beats", "visuals", "editor", "rekordbox", "monchisync", "desktop", "digicam", "songpop")


async def ensure_core_schema(pool: asyncpg.Pool) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            """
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
            CREATE INDEX IF NOT EXISTS idx_core_feedback_status_created
                ON core.feedback (status, created_at DESC);
            """
        )


async def get_hidden_apps(conn: asyncpg.Connection) -> list[str]:
    import json

    raw = await conn.fetchval(
        "SELECT value_json FROM core.hub_settings WHERE key = 'hidden_apps'"
    )
    if raw is None:
        return []
    parsed = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(parsed, list):
        return []
    return [app for app in parsed if isinstance(app, str) and app in VALID_HUB_APPS]


async def set_hidden_apps(conn: asyncpg.Connection, hidden_apps: list[str]) -> list[str]:
    import json

    sanitized = [app for app in dict.fromkeys(hidden_apps) if app in VALID_HUB_APPS]
    await conn.execute(
        """
        INSERT INTO core.hub_settings (key, value_json, updated_at)
        VALUES ('hidden_apps', $1::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET
            value_json = EXCLUDED.value_json,
            updated_at = NOW()
        """,
        json.dumps(sanitized),
    )
    return sanitized


async def ensure_splice_schema(pool: asyncpg.Pool) -> None:
    async with pool.acquire() as conn:
        try:
            await conn.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
            await conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_splice_radar_title_trgm "
                "ON splice.radar_items USING GIN (title gin_trgm_ops)"
            )
        except Exception:
            pass  # sin pg_trgm se sigue con tsvector + ILIKE
        await conn.execute(
            """
            ALTER TABLE splice.samples ADD COLUMN IF NOT EXISTS lufs DOUBLE PRECISION;
            ALTER TABLE splice.samples ADD COLUMN IF NOT EXISTS synth_name TEXT;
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
            CREATE INDEX IF NOT EXISTS idx_splice_samples_user_created ON splice.samples (user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_splice_radar_source_pub ON splice.radar_items (source, published_at DESC);
            DELETE FROM splice.radar_items WHERE source IN ('Rekkerd', 'Bedroom Producers Blog', 'r/SamplePacks');
            ALTER TABLE splice.radar_items ADD COLUMN IF NOT EXISTS download_url TEXT;
            ALTER TABLE splice.radar_items ADD COLUMN IF NOT EXISTS download_host TEXT;
            ALTER TABLE splice.radar_items ADD COLUMN IF NOT EXISTS download_checked_at TIMESTAMPTZ;
            CREATE TABLE IF NOT EXISTS splice.radar_query_cache (
                query_key TEXT PRIMARY KEY,
                result_count INTEGER NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE INDEX IF NOT EXISTS idx_splice_radar_title_tsv
                ON splice.radar_items USING GIN (to_tsvector('simple', title));
            CREATE TABLE IF NOT EXISTS splice.telegram_sessions (
                user_id UUID PRIMARY KEY REFERENCES core.users(id) ON DELETE CASCADE,
                session_encrypted TEXT NOT NULL,
                phone_hint TEXT,
                telegram_username TEXT,
                telegram_name TEXT,
                is_shared_indexer BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE TABLE IF NOT EXISTS splice.radar_telegram_groups (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                invite_url TEXT NOT NULL UNIQUE,
                username TEXT,
                title TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'drumkit',
                enabled BOOLEAN NOT NULL DEFAULT TRUE,
                added_by UUID REFERENCES core.users(id) ON DELETE SET NULL,
                last_synced_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE TABLE IF NOT EXISTS splice.radar_telegram_config (
                id INTEGER PRIMARY KEY DEFAULT 1,
                addlist_url TEXT,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            """
        )


async def ensure_beats_schema(pool: asyncpg.Pool) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            """
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS storage_used_bytes BIGINT NOT NULL DEFAULT 0;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS storage_quota_bytes BIGINT NOT NULL DEFAULT 2147483648;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS instagram_handle TEXT;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS tiktok_handle TEXT;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS soundcloud_url TEXT;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS spotify_url TEXT;
            ALTER TABLE core.users ADD COLUMN IF NOT EXISTS youtube_url TEXT;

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
                project_id UUID REFERENCES beats.projects(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                bpm INTEGER,
                musical_key TEXT,
                position INTEGER NOT NULL DEFAULT 0,
                active_version_id UUID,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES beats.projects(id) ON DELETE CASCADE;
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS active_version_id UUID;
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS bpm INTEGER;
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS musical_key TEXT;
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS style_tags TEXT[] NOT NULL DEFAULT '{}';
            ALTER TABLE beats.tracks ADD COLUMN IF NOT EXISTS collaborators_instagram TEXT[] NOT NULL DEFAULT '{}';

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

            ALTER TABLE beats.track_versions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready';
            ALTER TABLE beats.track_versions ADD COLUMN IF NOT EXISTS error_message TEXT;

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

            CREATE INDEX IF NOT EXISTS idx_beats_covers_user ON beats.user_covers (user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_beats_projects_owner_updated ON beats.projects (owner_id, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_beats_tracks_style_tags ON beats.tracks USING GIN (style_tags);
            CREATE INDEX IF NOT EXISTS idx_beats_tracks_collabs ON beats.tracks USING GIN (collaborators_instagram);
            CREATE INDEX IF NOT EXISTS idx_beats_tracks_project_pos ON beats.tracks (project_id, position ASC);
            CREATE INDEX IF NOT EXISTS idx_beats_versions_track_num ON beats.track_versions (track_id, version_number DESC);
            CREATE INDEX IF NOT EXISTS idx_beats_comments_track_ts ON beats.comments (track_id, created_at ASC);
            """
        )


async def ensure_songpop_schema(pool: asyncpg.Pool) -> None:
    async with pool.acquire() as conn:
        await conn.execute(
            """
            CREATE SCHEMA IF NOT EXISTS songpop;

            CREATE TABLE IF NOT EXISTS songpop.user_stats (
                user_id UUID PRIMARY KEY REFERENCES core.users(id) ON DELETE CASCADE,
                username TEXT NOT NULL,
                total_points INTEGER NOT NULL DEFAULT 0,
                games_played INTEGER NOT NULL DEFAULT 0,
                games_won INTEGER NOT NULL DEFAULT 0,
                current_streak INTEGER NOT NULL DEFAULT 0,
                best_streak INTEGER NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );

            CREATE TABLE IF NOT EXISTS songpop.daily_results (
                day_key TEXT NOT NULL,
                user_id UUID NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
                username TEXT NOT NULL,
                won BOOLEAN NOT NULL,
                attempts INTEGER NOT NULL,
                score INTEGER NOT NULL DEFAULT 0,
                guesses_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                PRIMARY KEY (day_key, user_id)
            );

            CREATE INDEX IF NOT EXISTS idx_songpop_stats_points
                ON songpop.user_stats (total_points DESC, best_streak DESC);
            CREATE INDEX IF NOT EXISTS idx_songpop_daily_rank
                ON songpop.daily_results (day_key, won DESC, attempts ASC, score DESC, created_at ASC);
            """
        )
