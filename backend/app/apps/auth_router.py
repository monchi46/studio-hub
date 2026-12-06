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


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    username: str = Field(..., min_length=2, max_length=60)
    password: str = Field(..., min_length=6, max_length=128)


class LoginRequest(BaseModel):
    email: str
    password: str


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: dict


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest):
    pool = get_db_pool()
    email = payload.email.strip().lower()
    pw_hash = hash_password(payload.password)

    async with pool.acquire() as conn:
        existing = await conn.fetchrow("SELECT id FROM core.users WHERE email = $1", email)
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="El email ya está registrado")

        row = await conn.fetchrow(
            """
            INSERT INTO core.users (email, username, password_hash)
            VALUES ($1, $2, $3)
            RETURNING id::text, email, username, role, created_at
            """,
            email,
            payload.username.strip(),
            pw_hash,
        )

    token = create_access_token(row["id"], row["email"], row["username"])
    return AuthResponse(access_token=token, user=dict(row))


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest):
    pool = get_db_pool()
    email = payload.email.strip().lower()

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id::text, email, username, role, password_hash FROM core.users WHERE email = $1",
            email,
        )

    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenciales incorrectas")

    token = create_access_token(row["id"], row["email"], row["username"])
    user_data = {k: row[k] for k in ("id", "email", "username", "role")}
    return AuthResponse(access_token=token, user=user_data)


@router.get("/me")
async def me(user: dict = Depends(get_current_user)):
    return {
        "id": user["sub"],
        "email": user["email"],
        "username": user["username"],
    }
