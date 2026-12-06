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
        min_size=1,
        max_size=10,
        command_timeout=30,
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


async def ensure_splice_schema(pool: asyncpg.Pool) -> None:
    async with pool.acquire() as conn:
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
            DELETE FROM splice.radar_items WHERE source IN ('Rekkerd', 'Bedroom Producers Blog', 'r/SamplePacks');
            """
        )
