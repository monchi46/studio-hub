from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.core.db import get_db_pool

router = APIRouter(prefix="/api/auth", tags=["auth"])


class AccessRequestPayload(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    username: str = Field(..., min_length=2, max_length=60)
    message: str = Field(default="", max_length=400)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=1, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


@router.post("/register", status_code=status.HTTP_403_FORBIDDEN)
async def register():
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="El registro público está desactivado. Solicita acceso al administrador.",
    )


@router.post("/request-access", status_code=status.HTTP_201_CREATED)
async def request_access(payload: AccessRequestPayload):
    pool = get_db_pool()
    email = payload.email.strip().lower()
    username = payload.username.strip()
    message = payload.message.strip()

    async with pool.acquire() as conn:
        existing_user = await conn.fetchrow(
            "SELECT id FROM core.users WHERE LOWER(email) = $1",
            email,
        )
        if existing_user:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ya existe una cuenta registrada con ese correo.",
            )

        existing_req = await conn.fetchrow(
            "SELECT id FROM core.access_requests WHERE LOWER(email) = $1 AND status = 'pending'",
            email,
        )
        if existing_req:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Ya tienes una solicitud pendiente de aprobación.",
            )

        row = await conn.fetchrow(
            """
            INSERT INTO core.access_requests (email, username, message)
            VALUES ($1, $2, $3)
            RETURNING id::text, email, username, status, created_at
            """,
            email,
            username,
            message,
        )

    return {
        "ok": True,
        "message": "Solicitud enviada al administrador. Recibirás tus credenciales cuando sea aprobada.",
        "request": dict(row),
    }


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest):
    pool = get_db_pool()
    identifier = payload.email.strip().lower()

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id::text, email, username, role, password_hash
            FROM core.users
            WHERE LOWER(email) = $1 OR LOWER(username) = $1
            LIMIT 1
            """,
            identifier,
        )

    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenciales incorrectas")

    token = create_access_token(row["id"], row["email"], row["username"], row["role"])
    user_data = {k: row[k] for k in ("id", "email", "username", "role")}
    return AuthResponse(access_token=token, user=user_data)


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    return {
        "id": user["sub"],
        "email": user["email"],
        "username": user["username"],
        "role": user.get("role", "producer"),
    }
