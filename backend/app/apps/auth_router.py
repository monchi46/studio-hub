from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.core.db import get_db_pool, get_hidden_apps

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AccessRequestPayload(BaseModel):
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=4, max_length=128)
    message: str = Field(default="", max_length=400)


class LoginRequest(BaseModel):
    username: str | None = Field(default=None, max_length=254)
    email: str | None = Field(default=None, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


@router.post("/register", status_code=status.HTTP_403_FORBIDDEN)
async def register():
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="El registro público está desactivado. Pide acceso al administrador.",
    )


@router.post("/request-access", status_code=status.HTTP_201_CREATED)
async def request_access(payload: AccessRequestPayload):
    pool = get_db_pool()
    username = payload.username.strip()
    username_lower = username.lower()
    pw_hash = hash_password(payload.password)
    message = payload.message.strip()

    async with pool.acquire() as conn:
        existing_user = await conn.fetchrow(
            "SELECT id FROM core.users WHERE LOWER(username) = $1 OR LOWER(COALESCE(email, '')) = $1",
            username_lower,
        )
        if existing_user:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ese usuario ya está registrado.",
            )

        existing_req = await conn.fetchrow(
            "SELECT id FROM core.access_requests WHERE LOWER(username) = $1 AND status = 'pending'",
            username_lower,
        )
        if existing_req:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ya hay una solicitud pendiente para ese usuario.",
            )

        row = await conn.fetchrow(
            """
            INSERT INTO core.access_requests (username, password_hash, message)
            VALUES ($1, $2, $3)
            RETURNING id::text, username, status, created_at
            """,
            username,
            pw_hash,
            message,
        )

    return {
        "ok": True,
        "message": "Solicitud enviada al administrador. Podrás entrar con tu usuario y contraseña cuando la apruebe.",
        "request": dict(row),
    }


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest):
    pool = get_db_pool()
    raw_identifier = (payload.username or payload.email or "").strip().lower()
    if not raw_identifier:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Introduce tu usuario")

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id::text, email, username, role, password_hash
            FROM core.users
            WHERE LOWER(username) = $1 OR LOWER(COALESCE(email, '')) = $1
            LIMIT 1
            """,
            raw_identifier,
        )
        hidden_apps = await get_hidden_apps(conn)

    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario o contraseña incorrectos")

    token = create_access_token(row["id"], row["email"], row["username"], row["role"])
    user_data = {
        "id": row["id"],
        "email": row["email"] or "",
        "username": row["username"],
        "role": row["role"],
        "hidden_apps": hidden_apps,
    }
    return AuthResponse(access_token=token, user=user_data)


class ProfileUpdatePayload(BaseModel):
    instagram_handle: str | None = Field(default=None, max_length=100)
    tiktok_handle: str | None = Field(default=None, max_length=100)
    soundcloud_url: str | None = Field(default=None, max_length=512)
    spotify_url: str | None = Field(default=None, max_length=512)
    youtube_url: str | None = Field(default=None, max_length=512)


class ChangePasswordPayload(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=4, max_length=128)


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id::text, email, username, role,
                   storage_used_bytes, storage_quota_bytes,
                   instagram_handle, tiktok_handle, soundcloud_url, spotify_url, youtube_url
            FROM core.users
            WHERE id = $1::uuid
            """,
            user["sub"],
        )
        hidden_apps = await get_hidden_apps(conn)
    if not row:
        return {
            "id": user["sub"],
            "email": user["email"],
            "username": user["username"],
            "role": user.get("role", "producer"),
            "hidden_apps": hidden_apps,
        }
    data = dict(row)
    data["email"] = data.get("email") or ""
    data["hidden_apps"] = hidden_apps
    return data


@router.patch("/profile")
async def update_profile(payload: ProfileUpdatePayload, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            UPDATE core.users
            SET instagram_handle = $2,
                tiktok_handle = $3,
                soundcloud_url = $4,
                spotify_url = $5,
                youtube_url = $6
            WHERE id = $1::uuid
            RETURNING id::text, email, username, role,
                      storage_used_bytes, storage_quota_bytes,
                      instagram_handle, tiktok_handle, soundcloud_url, spotify_url, youtube_url
            """,
            user["sub"],
            (payload.instagram_handle or "").strip() or None,
            (payload.tiktok_handle or "").strip() or None,
            (payload.soundcloud_url or "").strip() or None,
            (payload.spotify_url or "").strip() or None,
            (payload.youtube_url or "").strip() or None,
        )
    if not row:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    data = dict(row)
    data["email"] = data.get("email") or ""
    return data


@router.post("/change-password")
async def change_password(payload: ChangePasswordPayload, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        pw_hash = await conn.fetchval(
            "SELECT password_hash FROM core.users WHERE id = $1::uuid",
            user["sub"],
        )
        if not pw_hash or not verify_password(payload.current_password, pw_hash):
            raise HTTPException(status_code=400, detail="La contraseña actual no es correcta")
        new_hash = hash_password(payload.new_password)
        await conn.execute(
            "UPDATE core.users SET password_hash = $2 WHERE id = $1::uuid",
            user["sub"],
            new_hash,
        )
    return {"ok": True, "message": "Contraseña actualizada correctamente"}


class FeedbackPayload(BaseModel):
    kind: Literal["suggestion", "bug"] = "suggestion"
    message: str = Field(..., min_length=3, max_length=1500)
    page_path: str | None = Field(default=None, max_length=200)


@router.post("/feedback", status_code=status.HTTP_201_CREATED)
async def submit_feedback(payload: FeedbackPayload, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO core.feedback (user_id, username, kind, page_path, message)
            VALUES ($1::uuid, $2, $3, $4, $5)
            RETURNING id::text, user_id::text, username, kind, page_path, message, status, created_at
            """,
            user["sub"],
            user["username"],
            payload.kind,
            (payload.page_path or "").strip() or None,
            payload.message.strip(),
        )
    return {"ok": True, "feedback": dict(row)}
