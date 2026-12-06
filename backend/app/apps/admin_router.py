from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import (
    create_access_token,
    get_current_admin,
    hash_password,
    verify_password,
)
from app.core.config import get_settings
from app.core.db import check_db_health, get_db_pool, get_hidden_apps, set_hidden_apps
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import drive_storage

router = APIRouter(prefix="/api/admin", tags=["admin"])


class AdminLoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class ApproveRequestPayload(BaseModel):
    password: str | None = Field(default=None, max_length=128)


class CreateUserPayload(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)
    role: Literal["producer", "admin"] = "producer"


class AppsVisibilityPayload(BaseModel):
    hidden_apps: list[str] = Field(default_factory=list)


@router.post("/login")
async def admin_login(payload: AdminLoginRequest):
    pool = get_db_pool()
    identifier = payload.username.strip().lower()

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id::text, email, username, role, password_hash
            FROM core.users
            WHERE (LOWER(username) = $1 OR LOWER(COALESCE(email, '')) = $1) AND role = 'admin'
            LIMIT 1
            """,
            identifier,
        )
        hidden_apps = await get_hidden_apps(conn)

    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciales de administrador incorrectas",
        )

    token = create_access_token(row["id"], row["email"], row["username"], row["role"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": row["id"],
            "email": row["email"] or "",
            "username": row["username"],
            "role": row["role"],
            "hidden_apps": hidden_apps,
        },
    }


@router.get("/overview")
async def admin_overview(_admin: dict = Depends(get_current_admin)):
    settings = get_settings()
    pool = get_db_pool()
    db_ok = await check_db_health()

    async with pool.acquire() as conn:
        counts = await conn.fetchrow(
            """
            SELECT
                (SELECT COUNT(*) FROM core.users) AS users_count,
                (SELECT COUNT(*) FROM core.access_requests WHERE status = 'pending') AS pending_requests_count,
                (SELECT COUNT(*) FROM splice.samples) AS samples_count,
                (SELECT COUNT(*) FROM splice.favorites) AS favorites_count,
                (SELECT COUNT(*) FROM splice.radar_items) AS radar_items_count,
                (SELECT COUNT(*) FROM beats.tracks) AS beats_count,
                (SELECT COUNT(*) FROM core.feedback WHERE status = 'open') AS open_feedback_count
            """
        )
        hidden_apps = await get_hidden_apps(conn)

    return {
        "services": {
            "neon_db": "connected" if db_ok else ("configured_unreachable" if settings.is_db_configured else "not_configured"),
            "backblaze_b2": "configured" if b2_storage.enabled else "not_configured",
            "google_drive_oauth": "configured" if drive_storage.enabled else "not_configured",
        },
        "stats": dict(counts) if counts else {},
        "hidden_apps": hidden_apps,
    }


@router.put("/apps-visibility")
async def update_apps_visibility(
    payload: AppsVisibilityPayload,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        saved = await set_hidden_apps(conn, payload.hidden_apps)
    return {"ok": True, "hidden_apps": saved}


class FeedbackStatusPayload(BaseModel):
    status: Literal["open", "resolved"]


@router.get("/feedback")
async def list_feedback(_admin: dict = Depends(get_current_admin)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id::text, user_id::text, username, kind, page_path, message, status, created_at
            FROM core.feedback
            ORDER BY (status = 'open') DESC, created_at DESC
            LIMIT 200
            """
        )
    return {"items": [dict(r) for r in rows]}


@router.patch("/feedback/{feedback_id}")
async def update_feedback_status(
    feedback_id: str,
    payload: FeedbackStatusPayload,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            "UPDATE core.feedback SET status = $2 WHERE id = $1::uuid",
            feedback_id,
            payload.status,
        )
    if res.endswith("0"):
        raise HTTPException(status_code=404, detail="Feedback no encontrado")
    return {"ok": True, "id": feedback_id, "status": payload.status}


@router.delete("/feedback/{feedback_id}")
async def delete_feedback(
    feedback_id: str,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        res = await conn.execute("DELETE FROM core.feedback WHERE id = $1::uuid", feedback_id)
    if res.endswith("0"):
        raise HTTPException(status_code=404, detail="Feedback no encontrado")
    return {"ok": True}


@router.get("/requests")
async def list_access_requests(_admin: dict = Depends(get_current_admin)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id::text, COALESCE(email, '') AS email, username, message, status, created_at, reviewed_at
            FROM core.access_requests
            ORDER BY (status = 'pending') DESC, created_at DESC
            """
        )
    return {"items": [dict(r) for r in rows]}


@router.post("/requests/{request_id}/approve")
async def approve_access_request(
    request_id: str,
    payload: ApproveRequestPayload | None = None,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()

    async with pool.acquire() as conn:
        req = await conn.fetchrow(
            "SELECT id::text, email, username, password_hash, status FROM core.access_requests WHERE id = $1::uuid",
            request_id,
        )
        if not req:
            raise HTTPException(status_code=404, detail="Solicitud no encontrada")
        if req["status"] != "pending":
            raise HTTPException(status_code=400, detail="La solicitud ya fue procesada")

        existing = await conn.fetchrow(
            "SELECT id FROM core.users WHERE LOWER(username) = $1",
            req["username"].lower(),
        )
        if existing:
            raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese usuario")

        override_pw = (payload.password if payload else None) or ""
        if override_pw.strip():
            pw_hash = hash_password(override_pw.strip())
        elif req["password_hash"]:
            pw_hash = req["password_hash"]
        else:
            raise HTTPException(status_code=400, detail="Indica una contraseña para esta solicitud")

        user_row = await conn.fetchrow(
            """
            INSERT INTO core.users (email, username, password_hash, role)
            VALUES ($1, $2, $3, 'producer')
            RETURNING id::text, COALESCE(email, '') AS email, username, role, created_at
            """,
            req["email"],
            req["username"],
            pw_hash,
        )
        await conn.execute(
            "UPDATE core.access_requests SET status = 'approved', reviewed_at = NOW() WHERE id = $1::uuid",
            request_id,
        )

    return {"ok": True, "user": dict(user_row)}


@router.post("/requests/{request_id}/reject")
async def reject_access_request(
    request_id: str,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            """
            UPDATE core.access_requests
            SET status = 'rejected', reviewed_at = NOW()
            WHERE id = $1::uuid AND status = 'pending'
            """,
            request_id,
        )
    if res.endswith("0"):
        raise HTTPException(status_code=404, detail="Solicitud pendiente no encontrada")
    return {"ok": True}


@router.get("/users")
async def list_users(_admin: dict = Depends(get_current_admin)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id::text, COALESCE(email, '') AS email, username, role, created_at
            FROM core.users
            ORDER BY created_at DESC
            """
        )
    return {"items": [dict(r) for r in rows]}


@router.post("/users", status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: CreateUserPayload,
    _admin: dict = Depends(get_current_admin),
):
    pool = get_db_pool()
    username = payload.username.strip()
    pw_hash = hash_password(payload.password)

    async with pool.acquire() as conn:
        existing = await conn.fetchrow(
            "SELECT id FROM core.users WHERE LOWER(username) = $1",
            username.lower(),
        )
        if existing:
            raise HTTPException(status_code=409, detail="Ese usuario ya está registrado")

        row = await conn.fetchrow(
            """
            INSERT INTO core.users (username, password_hash, role)
            VALUES ($1, $2, $3)
            RETURNING id::text, COALESCE(email, '') AS email, username, role, created_at
            """,
            username,
            pw_hash,
            payload.role,
        )
    return {"user": dict(row)}


@router.delete("/users/{user_id}")
async def delete_user(
    user_id: str,
    admin: dict = Depends(get_current_admin),
):
    if user_id == admin["sub"]:
        raise HTTPException(status_code=400, detail="No puedes eliminar tu propia cuenta de administrador")

    pool = get_db_pool()
    async with pool.acquire() as conn:
        res = await conn.execute("DELETE FROM core.users WHERE id = $1::uuid", user_id)
    if res.endswith("0"):
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    return {"ok": True}
