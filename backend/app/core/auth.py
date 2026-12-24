from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings

bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1)
    return f"scrypt${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt, hex_dk = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        dk = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1)
        return hmac.compare_digest(dk.hex(), hex_dk)
    except Exception:
        return False


def create_access_token(user_id: str, email: str | None, username: str, role: str = "producer") -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email or "",
        "username": username,
        "role": role,
        "iat": now,
        "exp": now + timedelta(hours=settings.jwt_expire_hours),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    try:
        return jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido o expirado",
        ) from exc


async def _refresh_user_from_db(payload: dict[str, Any]) -> dict[str, Any]:
    """El rol va dentro del JWT al iniciar sesión; si un admin cambia el rol
    de alguien, su token viejo seguiría diciendo el rol anterior hasta
    caducar (y no podría entrar al panel). Se lee el usuario de la base de
    datos en cada petición para que el rol vigente sea el de la BD."""
    from uuid import UUID

    try:
        user_id = str(UUID(str(payload.get("sub", ""))))
    except (ValueError, AttributeError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token inválido o expirado",
        ) from exc

    try:
        from app.core.db import get_db_pool

        pool = get_db_pool()
    except HTTPException:
        # Sin base de datos configurada se usa el token tal cual.
        return payload

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id::text, email, username, role FROM core.users WHERE id = $1::uuid",
            user_id,
        )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="La cuenta ya no existe",
        )
    refreshed = dict(payload)
    refreshed["sub"] = row["id"]
    refreshed["email"] = row["email"] or ""
    refreshed["username"] = row["username"]
    refreshed["role"] = row["role"]
    return refreshed


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if creds is None or not creds.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticación JWT requerida",
        )
    return await _refresh_user_from_db(decode_access_token(creds.credentials))


async def get_current_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acceso restringido a administradores",
        )
    return user


async def ensure_default_admin(pool: Any) -> None:
    """Crea o migra el usuario administrador inicial a monchi / simon4611."""
    if pool is None:
        return
    settings = get_settings()
    target_user = "monchi"
    target_pw_hash = hash_password("simon4611")
    async with pool.acquire() as conn:
        monchi_exists = await conn.fetchval(
            "SELECT 1 FROM core.users WHERE LOWER(username) = $1 LIMIT 1",
            target_user,
        )
        if monchi_exists:
            return

        legacy_admin_id = await conn.fetchval(
            "SELECT id FROM core.users WHERE LOWER(username) = 'admin' AND role = 'admin' LIMIT 1"
        )
        if legacy_admin_id:
            await conn.execute(
                """
                UPDATE core.users
                SET username = $1, email = $1, password_hash = $2
                WHERE id = $3
                """,
                target_user,
                target_pw_hash,
                legacy_admin_id,
            )
            return

        exists = await conn.fetchval("SELECT 1 FROM core.users WHERE role = 'admin' LIMIT 1")
        if exists:
            return

        admin_user = settings.admin_username.strip().lower()
        pw_hash = hash_password(settings.admin_password)
        conflict = await conn.fetchval("SELECT id FROM core.users WHERE LOWER(email) = $1", admin_user)
        if conflict:
            await conn.execute(
                "UPDATE core.users SET role = 'admin', username = $1, password_hash = $2 WHERE id = $3",
                settings.admin_username.strip(),
                pw_hash,
                conflict,
            )
        else:
            await conn.execute(
                """
                INSERT INTO core.users (email, username, password_hash, role)
                VALUES ($1, $2, $3, 'admin')
                """,
                admin_user,
                settings.admin_username.strip(),
                pw_hash,
            )


async def get_current_user_for_stream(
    token: str | None = None,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    """
    Permite validar JWT tanto por cabecera Authorization: Bearer como por query param ?token=
    para que las descargas en streaming con soporte HTTP Range funcionen directamente en el navegador.
    """
    raw_token = creds.credentials if (creds and creds.credentials) else token
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticación JWT requerida para descargar",
        )
    return await _refresh_user_from_db(decode_access_token(raw_token))

