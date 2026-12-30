from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.apps import admin_router, auth_router, beats_router, songpop_router, splice_router
from app.core.auth import ensure_default_admin
from app.core.config import get_settings
from app.core.db import (
    check_db_health,
    close_db_pool,
    ensure_beats_schema,
    ensure_core_schema,
    ensure_songpop_schema,
    ensure_splice_schema,
    get_db_pool,
    init_db_pool,
)
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import drive_storage


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db_pool()
    try:
        pool = get_db_pool()
        await ensure_core_schema(pool)
        await ensure_default_admin(pool)
        await ensure_splice_schema(pool)
        await ensure_beats_schema(pool)
        await ensure_songpop_schema(pool)
    except (RuntimeError, HTTPException):
        pass
    if b2_storage.enabled:
        asyncio.create_task(asyncio.to_thread(b2_storage.ensure_bucket_cors))
    yield
    await close_db_pool()


settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version="1.1.0",
    lifespan=lifespan,
)

_tauri_origins = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
_cors_origins = list(dict.fromkeys([*(settings.cors_origin_list or []), *_tauri_origins])) if settings.cors_origin_list else ["*"]

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "Content-Disposition"],
)


@app.get("/api/health")
async def health_check():
    """
    Flujo A: Endpoint ligero para el 'Despertar Silencioso' desde HubSelector.
    """
    db_ok = await check_db_health()
    return {
        "status": "online",
        # Diagnóstico de redespliegue (Render inyecta RENDER_GIT_COMMIT):
        # sin esto no se podía saber si el backend ya ejecutaba el
        # código nuevo o seguía en el anterior.
        "commit": (os.getenv("RENDER_GIT_COMMIT") or "")[:12] or None,
        "services": {
            "neon_db": "connected" if db_ok else ("configured_unreachable" if settings.is_db_configured else "not_configured"),
            "backblaze_b2": "configured" if b2_storage.enabled else "not_configured",
            "google_drive_oauth": "configured" if drive_storage.enabled else "not_configured",
        },
    }


app.include_router(auth_router.router)
app.include_router(splice_router.router)
app.include_router(beats_router.router)
app.include_router(admin_router.router)
app.include_router(songpop_router.router)
