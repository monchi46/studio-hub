from __future__ import annotations

import asyncio
import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import jwt
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import RedirectResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.core.audio_processor import (
    analyze_beat_single_pass,
    cleanup_job_workdir,
    create_job_workdir,
    parse_filename_musical_hints,
    transcode_cover_to_webp,
    transcode_to_mp3_preview,
)
from app.core.auth import get_current_user, get_current_user_for_stream, hash_password, verify_password
from app.core.config import get_settings
from app.core.db import get_db_pool
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import DriveAuthError, drive_storage

router = APIRouter(prefix="/api/beats", tags=["beats"])

BEATS_AUDIO_EXTENSIONS = {".wav", ".mp3", ".flac", ".aiff", ".m4a", ".ogg"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
UPLOAD_CHUNK_SIZE = 64 * 1024
_BEAT_PROCESS_SEM = asyncio.Semaphore(2)


def _presign_or_none(key: str | None) -> str | None:
    if not key or not b2_storage.enabled:
        return None
    if b2_storage.use_presigned_urls:
        return b2_storage.get_presigned_url(key, expires_in=7200)
    base = b2_storage.settings.b2_public_base_url.rstrip("/")
    return f"{base}/{key.lstrip('/')}"


def _create_share_token(slug: str) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "share_slug": slug,
        "iat": now,
        "exp": now + timedelta(hours=24),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def _verify_share_token(token: str | None, slug: str) -> bool:
    if not token:
        return False
    settings = get_settings()
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        return payload.get("share_slug") == slug
    except Exception:
        return False


def _parse_peaks(raw: Any) -> list[float]:
    if isinstance(raw, list):
        return [float(x) for x in raw]
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [float(x) for x in parsed]
        except Exception:
            pass
    return []


_IG_HANDLE_RE = re.compile(r"^[A-Za-z0-9._]{1,30}$")
_KEY_RE = re.compile(r"^[A-G](#|b)?m?$")

def _normalize_style_tags(raw: Any) -> list[str]:
    if raw is None:
        return []
    values = raw.split(",") if isinstance(raw, str) else list(raw)
    out: list[str] = []
    seen: set[str] = set()
    for v in values:
        tag = str(v).strip().lstrip("#").strip().lower()[:30]
        if tag and tag not in seen:
            seen.add(tag); out.append(tag)
        if len(out) >= 10:
            break
    return out

def _normalize_collaborators(raw: Any) -> list[str]:
    if raw is None:
        return []
    values = raw.split(",") if isinstance(raw, str) else list(raw)
    out: list[str] = []
    seen: set[str] = set()
    for v in values:
        h = str(v).strip()
        h = re.sub(r"^https?://(www\.)?instagram\.com/", "", h, flags=re.I)
        h = h.strip("/").split("/")[0].split("?")[0].lstrip("@").strip()
        if not h:
            continue
        if not _IG_HANDLE_RE.match(h) or h.startswith(".") or h.endswith(".") or ".." in h:
            raise HTTPException(status_code=422, detail=f"Instagram no válido: {v}")
        if h.lower() not in seen:
            seen.add(h.lower()); out.append(h)
        if len(out) >= 10:
            break
    return out

def _normalize_key(raw: str | None) -> str | None:
    if raw is None:
        return None
    k = raw.strip().replace(" ", "")
    if not k:
        return None
    k = k[0].upper() + k[1:]
    k = k.replace("min", "m").replace("maj", "")
    if not _KEY_RE.match(k):
        raise HTTPException(status_code=422, detail=f"Key no válida: {raw}")
    return k

def _validate_bpm(raw: int | None) -> int | None:
    if raw is None:
        return None
    if not 40 <= int(raw) <= 240:
        raise HTTPException(status_code=422, detail="BPM fuera de rango (40-240)")
    return int(raw)


# ---------------------------------------------------------------------------
# Proyectos
# ---------------------------------------------------------------------------
class ProjectCreatePayload(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    cover_finish: str | None = Field(default=None, max_length=40)


class ProjectUpdatePayload(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    cover_finish: str | None = Field(default=None, max_length=40)
    cover_id: str | None = None
    is_public: bool | None = None
    allow_downloads: bool | None = None
    allow_guest_comments: bool | None = None
    share_password: str | None = Field(default=None, max_length=128)
    clear_share_password: bool = False


@router.get("/projects")
async def list_projects(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT p.id::text, p.title, p.description, p.cover_b2_key, p.cover_finish,
                   p.cover_id::text, p.share_slug, p.is_public,
                   (p.share_password_hash IS NOT NULL) AS has_password,
                   p.allow_downloads, p.allow_guest_comments, p.created_at, p.updated_at,
                   COUNT(t.id)::int AS track_count
            FROM beats.projects p
            LEFT JOIN beats.tracks t ON t.project_id = p.id
            WHERE p.owner_id = $1::uuid
            GROUP BY p.id
            ORDER BY p.updated_at DESC
            """,
            user["sub"],
        )
    items = []
    for r in rows:
        item = dict(r)
        cover_key = item.pop("cover_b2_key", None)
        item["cover_url"] = _presign_or_none(cover_key)
        items.append(item)
    return {"items": items, "count": len(items)}


@router.post("/projects", status_code=status.HTTP_201_CREATED)
async def create_project(payload: ProjectCreatePayload, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    slug = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:10].lower()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO beats.projects (owner_id, title, description, cover_finish, share_slug)
            VALUES ($1::uuid, $2, $3, $4, $5)
            RETURNING id::text, title, description, cover_b2_key, cover_finish,
                      cover_id::text, share_slug, is_public,
                      (share_password_hash IS NOT NULL) AS has_password,
                      allow_downloads, allow_guest_comments, created_at, updated_at
            """,
            user["sub"],
            payload.title.strip(),
            payload.description.strip() or None,
            payload.cover_finish,
            slug,
        )
    item = dict(row)
    item.pop("cover_b2_key", None)
    item["cover_url"] = None
    item["track_count"] = 0
    return {"project": item}


async def _load_project_detail(
    conn: Any,
    project_row: Any,
    track_id: str | None = None,
) -> dict[str, Any]:
    proj = dict(project_row)
    cover_key = proj.pop("cover_b2_key", None)
    proj["cover_url"] = _presign_or_none(cover_key)

    if track_id:
        track_rows = await conn.fetch(
            """
            SELECT id::text, project_id::text, title, bpm, musical_key, style_tags, collaborators_instagram, position,
                   active_version_id::text, created_at
            FROM beats.tracks
            WHERE project_id = $1::uuid AND id = $2::uuid
            """,
            proj["id"],
            track_id,
        )
    else:
        track_rows = await conn.fetch(
            """
            SELECT id::text, project_id::text, title, bpm, musical_key, style_tags, collaborators_instagram, position,
                   active_version_id::text, created_at
            FROM beats.tracks
            WHERE project_id = $1::uuid
            ORDER BY position ASC, created_at ASC
            """,
            proj["id"],
        )

    track_ids = [r["id"] for r in track_rows]
    versions_by_track: dict[str, list[dict[str, Any]]] = {tid: [] for tid in track_ids}
    comments_count: dict[str, int] = {}

    if track_ids:
        v_rows = await conn.fetch(
            """
            SELECT id::text, track_id::text, version_number, notes,
                   COALESCE(status, 'ready') AS status, error_message,
                   b2_stream_key, drive_file_id, original_filename,
                   duration_ms, size_bytes, peaks_json, created_at
            FROM beats.track_versions
            WHERE track_id = ANY($1::uuid[])
            ORDER BY version_number DESC
            """,
            track_ids,
        )
        for vr in v_rows:
            v = dict(vr)
            stream_key = v.pop("b2_stream_key", None)
            v["stream_url"] = _presign_or_none(stream_key) if v["status"] == "ready" else None
            v["peaks"] = _parse_peaks(v.pop("peaks_json", []))
            versions_by_track.setdefault(v["track_id"], []).append(v)

        c_rows = await conn.fetch(
            """
            SELECT track_id::text, COUNT(*)::int AS cnt
            FROM beats.comments
            WHERE track_id = ANY($1::uuid[])
            GROUP BY track_id
            """,
            track_ids,
        )
        comments_count = {cr["track_id"]: cr["cnt"] for cr in c_rows}

    tracks: list[dict[str, Any]] = []
    for tr in track_rows:
        t = dict(tr)
        v_list = versions_by_track.get(t["id"], [])
        active_v = next((v for v in v_list if v["id"] == t["active_version_id"]), None)
        if not active_v:
            active_v = next((v for v in v_list if v["status"] == "ready"), v_list[0] if v_list else None)
        t["versions"] = v_list
        t["active_version"] = active_v
        t["comment_count"] = comments_count.get(t["id"], 0)
        tracks.append(t)

    proj["tracks"] = tracks
    proj["track_count"] = len(tracks)
    return proj


@router.get("/projects/{project_id}")
async def get_project_detail(project_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id::text, owner_id::text, title, description, cover_b2_key, cover_finish,
                   cover_id::text, share_slug, is_public,
                   (share_password_hash IS NOT NULL) AS has_password,
                   allow_downloads, allow_guest_comments, created_at, updated_at
            FROM beats.projects
            WHERE id = $1::uuid AND owner_id = $2::uuid
            """,
            project_id,
            user["sub"],
        )
        if not row:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        detail = await _load_project_detail(conn, row)
    return detail


@router.patch("/projects/{project_id}")
async def update_project(
    project_id: str,
    payload: ProjectUpdatePayload,
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        existing = await conn.fetchrow(
            "SELECT id::text, cover_b2_key FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            project_id,
            user["sub"],
        )
        if not existing:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

        sets = ["updated_at = NOW()"]
        params: list[Any] = [project_id, user["sub"]]

        if payload.title is not None:
            params.append(payload.title.strip())
            sets.append(f"title = ${len(params)}")
        if payload.description is not None:
            params.append(payload.description.strip() or None)
            sets.append(f"description = ${len(params)}")
        if payload.cover_finish is not None:
            params.append(payload.cover_finish or None)
            sets.append(f"cover_finish = ${len(params)}")
        if payload.cover_id is not None:
            if payload.cover_id == "":
                sets.append("cover_id = NULL, cover_b2_key = NULL")
            else:
                c_key = await conn.fetchval(
                    "SELECT b2_key FROM beats.user_covers WHERE id = $1::uuid AND user_id = $2::uuid",
                    payload.cover_id,
                    user["sub"],
                )
                if not c_key:
                    raise HTTPException(status_code=404, detail="Portada no encontrada")
                params.append(payload.cover_id)
                p1 = len(params)
                params.append(c_key)
                p2 = len(params)
                sets.append(f"cover_id = ${p1}::uuid, cover_b2_key = ${p2}")
        if payload.is_public is not None:
            params.append(payload.is_public)
            sets.append(f"is_public = ${len(params)}")
        if payload.allow_downloads is not None:
            params.append(payload.allow_downloads)
            sets.append(f"allow_downloads = ${len(params)}")
        if payload.allow_guest_comments is not None:
            params.append(payload.allow_guest_comments)
            sets.append(f"allow_guest_comments = ${len(params)}")
        if payload.clear_share_password:
            sets.append("share_password_hash = NULL")
        elif payload.share_password is not None and payload.share_password.strip():
            params.append(hash_password(payload.share_password.strip()))
            sets.append(f"share_password_hash = ${len(params)}")

        row = await conn.fetchrow(
            f"""
            UPDATE beats.projects
            SET {", ".join(sets)}
            WHERE id = $1::uuid AND owner_id = $2::uuid
            RETURNING id::text, owner_id::text, title, description, cover_b2_key, cover_finish,
                      cover_id::text, share_slug, is_public,
                      (share_password_hash IS NOT NULL) AS has_password,
                      allow_downloads, allow_guest_comments, created_at, updated_at
            """,
            *params,
        )
        detail = await _load_project_detail(conn, row)
    return detail


@router.delete("/projects/{project_id}")
async def delete_project(project_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        v_rows = await conn.fetch(
            """
            SELECT tv.b2_stream_key, tv.size_bytes
            FROM beats.track_versions tv
            JOIN beats.tracks t ON t.id = tv.track_id
            JOIN beats.projects p ON p.id = t.project_id
            WHERE p.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            project_id,
            user["sub"],
        )
        deleted_id = await conn.fetchval(
            "DELETE FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid RETURNING id::text",
            project_id,
            user["sub"],
        )
        if not deleted_id:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

        freed_bytes = sum(int(r["size_bytes"] or 0) for r in v_rows)
        if freed_bytes > 0:
            await conn.execute(
                "UPDATE core.users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $2) WHERE id = $1::uuid",
                user["sub"],
                freed_bytes,
            )

    delete_tasks = [
        b2_storage.delete_object_async(r["b2_stream_key"])
        for r in v_rows
        if r["b2_stream_key"]
    ]
    if delete_tasks:
        await asyncio.gather(*delete_tasks, return_exceptions=True)

    return {"deleted": True, "id": deleted_id}


# ---------------------------------------------------------------------------
# Portadas (800x800 WebP en B2)
# ---------------------------------------------------------------------------
@router.get("/covers")
async def list_user_covers(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id::text, b2_key, created_at
            FROM beats.user_covers
            WHERE user_id = $1::uuid
            ORDER BY created_at DESC
            """,
            user["sub"],
        )
    return {
        "items": [
            {"id": r["id"], "cover_url": _presign_or_none(r["b2_key"]), "created_at": r["created_at"]}
            for r in rows
        ]
    }


@router.post("/projects/{project_id}/cover")
async def upload_project_cover(
    project_id: str,
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="Archivo de imagen sin nombre")
    ext = Path(file.filename).suffix.lower()
    if ext not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Formato de portada inválido (.png, .jpg, .webp)")
    if not b2_storage.enabled:
        raise HTTPException(status_code=503, detail="Backblaze B2 no configurado para portadas")

    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchval(
            "SELECT id FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            project_id,
            user["sub"],
        )
        if not proj:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")

    workdir = create_job_workdir()
    try:
        raw_path = workdir / f"raw{ext}"
        webp_path = workdir / "cover.webp"
        with raw_path.open("wb") as dst:
            while True:
                chunk = await file.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                dst.write(chunk)

        await asyncio.to_thread(transcode_cover_to_webp, raw_path, webp_path, 800)

        b2_key = f"beats-covers/{user['sub']}/{secrets.token_hex(8)}.webp"
        cover_url = await b2_storage.upload_preview_async(webp_path, b2_key, content_type="image/webp")

        async with pool.acquire() as conn:
            cover_id = await conn.fetchval(
                """
                INSERT INTO beats.user_covers (user_id, b2_key)
                VALUES ($1::uuid, $2)
                RETURNING id::text
                """,
                user["sub"],
                b2_key,
            )
            await conn.execute(
                """
                UPDATE beats.projects
                SET cover_id = $2::uuid, cover_b2_key = $3, cover_finish = NULL, updated_at = NOW()
                WHERE id = $1::uuid
                """,
                project_id,
                cover_id,
                b2_key,
            )
        return {"cover_id": cover_id, "cover_url": cover_url}
    finally:
        cleanup_job_workdir(workdir)


# ---------------------------------------------------------------------------
# Pistas y Versiones (202 Accepted Async Pipeline: MP3 Stream B2 + Drive + Picos)
# ---------------------------------------------------------------------------
MAX_AUDIO_UPLOAD_BYTES = 180 * 1024 * 1024  # 180 MB hard cap per audio upload


async def _save_audio_upload_to_workdir(
    file: UploadFile,
    workdir: Path,
    max_bytes: int | None = None,
) -> tuple[Path, str, int]:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Archivo de audio sin nombre")
    safe_name = Path(file.filename).name
    ext = Path(safe_name).suffix.lower()
    if ext not in BEATS_AUDIO_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Formato no soportado. Usa .wav, .mp3, .flac, .aiff, .m4a u .ogg",
        )
    effective_limit = MAX_AUDIO_UPLOAD_BYTES if max_bytes is None else min(MAX_AUDIO_UPLOAD_BYTES, max_bytes)
    if effective_limit <= 0:
        raise HTTPException(status_code=413, detail="Has superado tu cuota de almacenamiento")

    local_audio = workdir / safe_name
    size_bytes = 0
    try:
        with local_audio.open("wb") as dst:
            while True:
                chunk = await file.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                size_bytes += len(chunk)
                if size_bytes > effective_limit:
                    raise HTTPException(
                        status_code=413,
                        detail=(
                            "Has superado tu cuota de almacenamiento"
                            if max_bytes is not None and effective_limit == max_bytes
                            else "El archivo supera el límite máximo permitido (180 MB)"
                        ),
                    )
                dst.write(chunk)
    except HTTPException:
        local_audio.unlink(missing_ok=True)
        raise
    if size_bytes == 0:
        local_audio.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="El archivo de audio está vacío")
    return local_audio, safe_name, size_bytes


async def _process_beat_version_bg(
    *,
    version_id: str,
    track_id: str,
    project_id: str,
    user_id: str,
    username: str = "",
    workdir: Path,
    local_audio: Path,
    safe_name: str,
    size_bytes: int,
) -> None:
    """
    Procesa el audio en segundo plano sin bloquear el event loop ni retener conexiones a Neon:
    1) Análisis PCM en una sola pasada (duración + picos + BPM + Key)
    2) Transcodificación rápida a MP3 universal (compatible con iOS Safari, Chrome, Firefox, Android)
    3) Subida en paralelo a Backblaze B2 (stream ligero) y Google Drive (original sin pérdida)
    4) Actualización atómica en Neon marcando status = 'ready'
    """
    try:
        async with _BEAT_PROCESS_SEM:
            hint_bpm, hint_key = parse_filename_musical_hints(safe_name)
            duration_ms, peaks, dsp_bpm, dsp_key = await asyncio.to_thread(
                analyze_beat_single_pass,
                local_audio,
                hint_bpm is None,
                hint_key is None,
                160,
            )
            bpm = hint_bpm if hint_bpm is not None else dsp_bpm
            musical_key = hint_key if hint_key is not None else dsp_key

            async def _upload_drive() -> str | None:
                if not drive_storage.enabled:
                    return None
                return await drive_storage.upload_file_async(
                    local_audio,
                    safe_name,
                    subfolder="Beats_Masters",
                    user_folder=username or user_id,
                )

            async def _encode_and_upload_b2() -> str | None:
                if not b2_storage.enabled:
                    return None
                ext_l = local_audio.suffix.lower()
                if ext_l == ".mp3" and size_bytes <= 12 * 1024 * 1024:
                    # Si ya es un MP3 ligero, subimos directamente sin recodificar
                    stream_path = local_audio
                else:
                    stream_path = workdir / f"{secrets.token_hex(8)}.mp3"
                    await asyncio.to_thread(transcode_to_mp3_preview, local_audio, stream_path, "3")
                b2_key = f"beats-stream/{user_id}/{secrets.token_hex(8)}.mp3"
                await b2_storage.upload_preview_async(stream_path, b2_key, content_type="audio/mpeg")
                return b2_key

            drive_result, b2_result = await asyncio.gather(
                _upload_drive(),
                _encode_and_upload_b2(),
                return_exceptions=True,
            )
            drive_file_id = None if isinstance(drive_result, BaseException) else drive_result
            b2_stream_key = None if isinstance(b2_result, BaseException) else b2_result
            warning_message: str | None = None
            if isinstance(drive_result, BaseException) and b2_stream_key:
                # La preview B2 sí subió: el beat queda usable y solo falta
                # el original en Drive. Antes, gather sin return_exceptions
                # marcaba error y se perdía también la preview ya subida.
                warning_message = (
                    "Preview lista, pero el original no se guardó en Google "
                    "Drive: la conexión ha caducado. Vuelve a autorizar "
                    "Drive y resube el original."
                    if isinstance(drive_result, DriveAuthError)
                    else "Preview lista, pero el original no se guardó en Google Drive."
                )
            elif isinstance(drive_result, BaseException) or isinstance(b2_result, BaseException):
                # Sin preview no hay beat usable: limpia lo que sí subió.
                if b2_stream_key:
                    await b2_storage.delete_object_async(b2_stream_key)
                raise (
                    drive_result
                    if isinstance(drive_result, BaseException)
                    else b2_result
                )

            pool = get_db_pool()
            async with pool.acquire() as conn:
                updated_ver = await conn.fetchval(
                    """
                    UPDATE beats.track_versions
                    SET status = 'ready',
                        error_message = $7,
                        b2_stream_key = $2,
                        drive_file_id = $3,
                        duration_ms = $4,
                        size_bytes = $5,
                        peaks_json = $6::jsonb
                    WHERE id = $1::uuid
                    RETURNING id::text
                    """,
                    version_id,
                    b2_stream_key,
                    drive_file_id,
                    duration_ms,
                    size_bytes,
                    json.dumps(peaks),
                    warning_message,
                )
                if not updated_ver:
                    # La pista o el proyecto fueron eliminados mientras procesaba
                    if b2_stream_key:
                        await b2_storage.delete_object_async(b2_stream_key)
                    return

                await conn.execute(
                    """
                    UPDATE beats.tracks
                    SET active_version_id = $2::uuid,
                        bpm = COALESCE(bpm, $3),
                        musical_key = COALESCE(musical_key, $4)
                    WHERE id = $1::uuid
                    """,
                    track_id,
                    version_id,
                    bpm,
                    musical_key,
                )
                await conn.execute(
                    "UPDATE core.users SET storage_used_bytes = storage_used_bytes + $2 WHERE id = $1::uuid",
                    user_id,
                    size_bytes,
                )
                await conn.execute(
                    "UPDATE beats.projects SET updated_at = NOW() WHERE id = $1::uuid",
                    project_id,
                )
    except Exception as exc:
        err_text = (
            "No se pudo guardar en Google Drive: la conexión ha caducado "
            "(invalid_grant). Vuelve a autorizar Google Drive y reintenta "
            "la subida."
            if isinstance(exc, DriveAuthError)
            else str(exc)[:280] or "Error al procesar el archivo de audio"
        )
        try:
            pool = get_db_pool()
            async with pool.acquire() as conn:
                await conn.execute(
                    """
                    UPDATE beats.track_versions
                    SET status = 'error', error_message = $2
                    WHERE id = $1::uuid
                    """,
                    version_id,
                    err_text,
                )
        except Exception:
            pass
    finally:
        cleanup_job_workdir(workdir)


@router.post("/projects/{project_id}/tracks", status_code=status.HTTP_202_ACCEPTED)
async def upload_new_track(
    project_id: str,
    file: UploadFile = File(...),
    title: str = Form(default=""),
    notes: str = Form(default=""),
    style_tags: str = Form(default=""),
    collaborators_instagram: str = Form(default=""),
    bpm: int | None = Form(default=None),
    musical_key: str = Form(default=""),
    user: dict = Depends(get_current_user),
):
    # Manual manda; si no, hint del nombre (incl. tres cifras); DSP solo si falta.
    user_bpm = _validate_bpm(bpm)
    user_key = _normalize_key(musical_key)
    clean_tags = _normalize_style_tags(style_tags)
    clean_collabs = _normalize_collaborators(collaborators_instagram)
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        proj = await conn.fetchval(
            "SELECT id FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            project_id,
            user_id,
        )
        if not proj:
            raise HTTPException(status_code=404, detail="Proyecto no encontrado")
        u_row = await conn.fetchrow(
            "SELECT storage_used_bytes, storage_quota_bytes FROM core.users WHERE id = $1::uuid",
            user_id,
        )
        if not u_row:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")

    workdir = create_job_workdir()
    try:
        remaining_bytes = max(0, int(u_row["storage_quota_bytes"]) - int(u_row["storage_used_bytes"]))
        local_audio, safe_name, size_bytes = await _save_audio_upload_to_workdir(
            file, workdir, max_bytes=remaining_bytes
        )
        if int(u_row["storage_used_bytes"]) + size_bytes > int(u_row["storage_quota_bytes"]):
            cleanup_job_workdir(workdir)
            raise HTTPException(status_code=413, detail="Has superado tu cuota de almacenamiento")

        hint_bpm, hint_key = parse_filename_musical_hints(safe_name)
        title_bpm, title_key = parse_filename_musical_hints(title)
        resolved_bpm = user_bpm if user_bpm is not None else (hint_bpm if hint_bpm is not None else title_bpm)
        resolved_key = user_key or hint_key or title_key
        resolved_title = (title.strip() or Path(safe_name).stem)[:160]

        async with pool.acquire() as conn:
            next_pos = await conn.fetchval(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM beats.tracks WHERE project_id = $1::uuid",
                project_id,
            )
            t_row = await conn.fetchrow(
                """
                INSERT INTO beats.tracks (project_id, title, bpm, musical_key, style_tags, collaborators_instagram, position)
                VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
                RETURNING id::text, project_id::text, title, bpm, musical_key, style_tags, collaborators_instagram, position,
                          active_version_id::text, created_at
                """,
                project_id,
                resolved_title,
                resolved_bpm,
                resolved_key,
                clean_tags,
                clean_collabs,
                int(next_pos or 0),
            )
            v_row = await conn.fetchrow(
                """
                INSERT INTO beats.track_versions (
                    track_id, version_number, notes, status, original_filename, size_bytes
                )
                VALUES ($1::uuid, 1, $2, 'processing', $3, $4)
                RETURNING id::text, track_id::text, version_number, notes, status, error_message,
                          drive_file_id, original_filename, duration_ms, size_bytes, created_at
                """,
                t_row["id"],
                notes.strip() or None,
                safe_name,
                size_bytes,
            )
            await conn.execute(
                "UPDATE beats.tracks SET active_version_id = $2::uuid WHERE id = $1::uuid",
                t_row["id"],
                v_row["id"],
            )
            await conn.execute(
                "UPDATE beats.projects SET updated_at = NOW() WHERE id = $1::uuid",
                project_id,
            )
    except HTTPException:
        cleanup_job_workdir(workdir)
        raise
    except Exception:
        cleanup_job_workdir(workdir)
        raise

    asyncio.create_task(
        _process_beat_version_bg(
            version_id=v_row["id"],
            track_id=t_row["id"],
            project_id=project_id,
            user_id=user_id,
            username=user.get("username") or user_id,
            workdir=workdir,
            local_audio=local_audio,
            safe_name=safe_name,
            size_bytes=size_bytes,
        )
    )

    version = dict(v_row)
    version["stream_url"] = None
    version["peaks"] = []

    track = dict(t_row)
    track["active_version_id"] = v_row["id"]
    track["versions"] = [version]
    track["active_version"] = version
    track["comment_count"] = 0
    return {"track": track}


@router.post("/tracks/{track_id}/versions", status_code=status.HTTP_202_ACCEPTED)
async def upload_track_version(
    track_id: str,
    file: UploadFile = File(...),
    notes: str = Form(default=""),
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        t_row = await conn.fetchrow(
            """
            SELECT t.id::text, t.project_id::text
            FROM beats.tracks t
            JOIN beats.projects p ON p.id = t.project_id
            WHERE t.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            track_id,
            user_id,
        )
        if not t_row:
            raise HTTPException(status_code=404, detail="Pista no encontrada")
        u_row = await conn.fetchrow(
            "SELECT storage_used_bytes, storage_quota_bytes FROM core.users WHERE id = $1::uuid",
            user_id,
        )
        if not u_row:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")

    workdir = create_job_workdir()
    try:
        remaining_bytes = max(0, int(u_row["storage_quota_bytes"]) - int(u_row["storage_used_bytes"]))
        local_audio, safe_name, size_bytes = await _save_audio_upload_to_workdir(
            file, workdir, max_bytes=remaining_bytes
        )
        if int(u_row["storage_used_bytes"]) + size_bytes > int(u_row["storage_quota_bytes"]):
            cleanup_job_workdir(workdir)
            raise HTTPException(status_code=413, detail="Has superado tu cuota de almacenamiento")

        async with pool.acquire() as conn:
            next_ver = await conn.fetchval(
                "SELECT COALESCE(MAX(version_number), 0) + 1 FROM beats.track_versions WHERE track_id = $1::uuid",
                track_id,
            )
            v_row = await conn.fetchrow(
                """
                INSERT INTO beats.track_versions (
                    track_id, version_number, notes, status, original_filename, size_bytes
                )
                VALUES ($1::uuid, $2, $3, 'processing', $4, $5)
                RETURNING id::text, track_id::text, version_number, notes, status, error_message,
                          drive_file_id, original_filename, duration_ms, size_bytes, created_at
                """,
                track_id,
                int(next_ver or 1),
                notes.strip() or None,
                safe_name,
                size_bytes,
            )
            await conn.execute(
                "UPDATE beats.projects SET updated_at = NOW() WHERE id = $1::uuid",
                t_row["project_id"],
            )
    except HTTPException:
        cleanup_job_workdir(workdir)
        raise
    except Exception:
        cleanup_job_workdir(workdir)
        raise

    asyncio.create_task(
        _process_beat_version_bg(
            version_id=v_row["id"],
            track_id=track_id,
            project_id=t_row["project_id"],
            user_id=user_id,
            username=user.get("username") or user_id,
            workdir=workdir,
            local_audio=local_audio,
            safe_name=safe_name,
            size_bytes=size_bytes,
        )
    )

    version = dict(v_row)
    version["stream_url"] = None
    version["peaks"] = []
    return {"version": version}


class TrackUpdatePayload(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    active_version_id: str | None = None
    position: int | None = None
    bpm: int | None = None
    musical_key: str | None = Field(default=None, max_length=8)
    style_tags: list[str] | None = None
    collaborators_instagram: list[str] | None = None


@router.patch("/tracks/{track_id}")
async def update_track(
    track_id: str,
    payload: TrackUpdatePayload,
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        owner_ok = await conn.fetchval(
            """
            SELECT 1 FROM beats.tracks t
            JOIN beats.projects p ON p.id = t.project_id
            WHERE t.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            track_id,
            user["sub"],
        )
        if not owner_ok:
            raise HTTPException(status_code=404, detail="Pista no encontrada")

        sets = []
        params: list[Any] = [track_id]
        if payload.title is not None:
            params.append(payload.title.strip())
            sets.append(f"title = ${len(params)}")
        if payload.active_version_id is not None:
            params.append(payload.active_version_id)
            sets.append(f"active_version_id = ${len(params)}::uuid")
        if payload.position is not None:
            params.append(payload.position)
            sets.append(f"position = ${len(params)}")
        # model_fields_set distingue «no enviado» de «borrar» (null / [])
        if "bpm" in payload.model_fields_set:
            params.append(_validate_bpm(payload.bpm))
            sets.append(f"bpm = ${len(params)}")
        if "musical_key" in payload.model_fields_set:
            params.append(_normalize_key(payload.musical_key))
            sets.append(f"musical_key = ${len(params)}")
        if "style_tags" in payload.model_fields_set:
            params.append(_normalize_style_tags(payload.style_tags))
            sets.append(f"style_tags = ${len(params)}")
        if "collaborators_instagram" in payload.model_fields_set:
            params.append(_normalize_collaborators(payload.collaborators_instagram))
            sets.append(f"collaborators_instagram = ${len(params)}")

        if sets:
            await conn.execute(f"UPDATE beats.tracks SET {', '.join(sets)} WHERE id = $1::uuid", *params)
    return {"ok": True}


@router.delete("/tracks/{track_id}")
async def delete_track(track_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        v_rows = await conn.fetch(
            """
            SELECT tv.b2_stream_key, tv.size_bytes
            FROM beats.track_versions tv
            JOIN beats.tracks t ON t.id = tv.track_id
            JOIN beats.projects p ON p.id = t.project_id
            WHERE t.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            track_id,
            user["sub"],
        )
        deleted = await conn.fetchval(
            """
            DELETE FROM beats.tracks t
            USING beats.projects p
            WHERE t.project_id = p.id AND t.id = $1::uuid AND p.owner_id = $2::uuid
            RETURNING t.id::text
            """,
            track_id,
            user["sub"],
        )
        if not deleted:
            raise HTTPException(status_code=404, detail="Pista no encontrada")

        freed = sum(int(r["size_bytes"] or 0) for r in v_rows if r["b2_stream_key"])
        if freed > 0:
            await conn.execute(
                "UPDATE core.users SET storage_used_bytes = GREATEST(0, storage_used_bytes - $2) WHERE id = $1::uuid",
                user["sub"],
                freed,
            )

    del_tasks = [
        b2_storage.delete_object_async(r["b2_stream_key"])
        for r in v_rows
        if r["b2_stream_key"]
    ]
    if del_tasks:
        await asyncio.gather(*del_tasks, return_exceptions=True)
    return {"deleted": True, "id": deleted}


@router.get("/versions/{version_id}/download")
async def download_version_original(
    version_id: str,
    format: Literal["original", "mp3"] = Query(default="original"),
    range_header: str | None = Header(default=None, alias="Range"),
    user: dict = Depends(get_current_user_for_stream),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT tv.original_filename, tv.drive_file_id, tv.b2_stream_key, t.title AS track_title
            FROM beats.track_versions tv
            JOIN beats.tracks t ON t.id = tv.track_id
            JOIN beats.projects p ON p.id = t.project_id
            WHERE tv.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            version_id,
            user["sub"],
        )
    if not row:
        raise HTTPException(status_code=404, detail="Versión no encontrada")

    if format == "mp3" or (not row["drive_file_id"] and row["b2_stream_key"]):
        if not row["b2_stream_key"] or not b2_storage.enabled:
            raise HTTPException(status_code=404, detail="Versión MP3 no disponible todavía")
        stem = Path(row["original_filename"] or row["track_title"] or "beat").stem
        mp3_url = b2_storage.get_presigned_download_url(row["b2_stream_key"], f"{stem}.mp3")
        return RedirectResponse(url=mp3_url, status_code=302)

    if not row["drive_file_id"]:
        raise HTTPException(status_code=404, detail="Original no disponible en Google Drive")
    if not drive_storage.enabled:
        raise HTTPException(status_code=503, detail="Google Drive OAuth no configurado")

    status_code, headers, chunk_stream = await drive_storage.stream_file_range(
        row["drive_file_id"],
        range_header=range_header,
    )
    fname = row["original_filename"] or "beat.wav"
    headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return StreamingResponse(chunk_stream, status_code=status_code, headers=headers)


# ---------------------------------------------------------------------------
# Comentarios con marca de tiempo
# ---------------------------------------------------------------------------
class CommentCreatePayload(BaseModel):
    body: str = Field(..., min_length=1, max_length=1000)
    timestamp_sec: float | None = Field(default=None, ge=0.0)
    version_id: str | None = None
    author_name: str | None = Field(default=None, max_length=80)


@router.get("/tracks/{track_id}/comments")
async def list_track_comments(track_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        owner_ok = await conn.fetchval(
            """
            SELECT 1 FROM beats.tracks t
            JOIN beats.projects p ON p.id = t.project_id
            WHERE t.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            track_id,
            user["sub"],
        )
        if not owner_ok:
            raise HTTPException(status_code=404, detail="Pista no encontrada")
        rows = await conn.fetch(
            """
            SELECT id::text, track_id::text, version_id::text, author_user_id::text,
                   author_name, timestamp_sec, body, created_at
            FROM beats.comments
            WHERE track_id = $1::uuid
            ORDER BY COALESCE(timestamp_sec, 0) ASC, created_at ASC
            """,
            track_id,
        )
    return {"items": [dict(r) for r in rows]}


@router.post("/tracks/{track_id}/comments", status_code=status.HTTP_201_CREATED)
async def add_track_comment(
    track_id: str,
    payload: CommentCreatePayload,
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        owner_ok = await conn.fetchval(
            """
            SELECT 1 FROM beats.tracks t
            JOIN beats.projects p ON p.id = t.project_id
            WHERE t.id = $1::uuid AND p.owner_id = $2::uuid
            """,
            track_id,
            user["sub"],
        )
        if not owner_ok:
            raise HTTPException(status_code=404, detail="Pista no encontrada")
        row = await conn.fetchrow(
            """
            INSERT INTO beats.comments (track_id, version_id, author_user_id, author_name, timestamp_sec, body)
            VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6)
            RETURNING id::text, track_id::text, version_id::text, author_user_id::text,
                      author_name, timestamp_sec, body, created_at
            """,
            track_id,
            payload.version_id,
            user["sub"],
            user["username"],
            payload.timestamp_sec,
            payload.body.strip(),
        )
    return {"comment": dict(row)}


@router.delete("/comments/{comment_id}")
async def delete_comment(comment_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        deleted = await conn.fetchval(
            """
            DELETE FROM beats.comments c
            USING beats.tracks t, beats.projects p
            WHERE c.track_id = t.id AND t.project_id = p.id
              AND c.id = $1::uuid AND p.owner_id = $2::uuid
            RETURNING c.id::text
            """,
            comment_id,
            user["sub"],
        )
        if not deleted:
            raise HTTPException(status_code=404, detail="Comentario no encontrado")
    return {"deleted": True, "id": deleted}


# ---------------------------------------------------------------------------
# Enlaces compartidos /s/{slug} (públicos o protegidos por contraseña)
# ---------------------------------------------------------------------------
class ShareUnlockPayload(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)



@router.get("/tracks/search")
async def search_tracks(
    q: str = Query(default=""),
    tag: str = Query(default=""),
    musical_key: str = Query(default=""),
    collaborator: str = Query(default=""),
    bpm_min: int | None = Query(default=None),
    bpm_max: int | None = Query(default=None),
    user: dict = Depends(get_current_user),
):
    """Busca beats del usuario por nombre, tags, key, BPM y colaboraciones."""
    pool = get_db_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT t.id::text, t.project_id::text, t.title, t.bpm, t.musical_key,
                   t.style_tags, t.collaborators_instagram, t.position,
                   t.active_version_id::text, t.created_at,
                   p.title AS project_title, p.share_slug AS project_share_slug,
                   p.cover_b2_key, p.cover_finish
            FROM beats.tracks t
            JOIN beats.projects p ON p.id = t.project_id
            WHERE p.owner_id = $1::uuid
            ORDER BY t.created_at DESC
            LIMIT 500
            """,
            user["sub"],
        )
    items = []
    all_keys: set[str] = set()
    # Facetas para chips y sugerencias: primero los más usados y, a igual
    # uso, los más recientes (las filas vienen de más nuevo a más viejo).
    facet_counts: dict[str, dict[str, list[int]]] = {"tags": {}, "collaborators": {}}
    for idx, r in enumerate(rows):
        item = dict(r)
        item["cover_url"] = _presign_or_none(item.pop("cover_b2_key", None))
        for name, values in (("tags", item.get("style_tags") or []),
                             ("collaborators", item.get("collaborators_instagram") or [])):
            for v in values:
                entry = facet_counts[name].setdefault(v, [0, idx])
                entry[0] += 1
        if item.get("musical_key"):
            all_keys.add(item["musical_key"])
        items.append(item)
    def facet_list(name: str) -> list[str]:
        return [v for v, _ in sorted(facet_counts[name].items(),
                                      key=lambda kv: (-kv[1][0], kv[1][1], kv[0].lower()))]
    needle = q.strip().lower().lstrip("@")
    def matches(it: dict[str, Any]) -> bool:
        if tag and tag.lower() not in [t.lower() for t in (it.get("style_tags") or [])]:
            return False
        if musical_key and (it.get("musical_key") or "").lower() != musical_key.lower():
            return False
        if collaborator and collaborator.lower().lstrip("@") not in [c.lower() for c in (it.get("collaborators_instagram") or [])]:
            return False
        if bpm_min is not None and not (it.get("bpm") and it["bpm"] >= bpm_min):
            return False
        if bpm_max is not None and not (it.get("bpm") and it["bpm"] <= bpm_max):
            return False
        if needle:
            hay = " ".join([
                it.get("title") or "", it.get("project_title") or "",
                it.get("musical_key") or "", str(it.get("bpm") or ""),
                " ".join(it.get("style_tags") or []),
                " ".join(it.get("collaborators_instagram") or []),
            ]).lower()
            if needle not in hay:
                return False
        return True
    filtered = [it for it in items if matches(it)][:100]
    # active_version mínimo para compatibilidad de tipos en el front
    for it in filtered:
        it.setdefault("versions", []); it.setdefault("active_version", None); it.setdefault("comment_count", 0)
    return {
        "items": filtered,
        "facets": {
            "tags": facet_list("tags"), "keys": sorted(all_keys),
            "collaborators": facet_list("collaborators"),
        },
    }

@router.get("/share/{slug}")
async def get_shared_project(
    slug: str,
    track_id: str | None = Query(default=None),
    x_share_token: str | None = Header(default=None, alias="X-Share-Token"),
):
    from uuid import UUID

    clean_track_id: str | None = None
    if track_id:
        try:
            clean_track_id = str(UUID(track_id.strip()))
        except ValueError:
            raise HTTPException(status_code=404, detail="Beat compartido no encontrado")

    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT p.id::text, p.owner_id::text, p.title, p.description, p.cover_b2_key, p.cover_finish,
                   p.cover_id::text, p.share_slug, p.is_public, p.share_password_hash,
                   p.allow_downloads, p.allow_guest_comments, p.created_at, p.updated_at,
                   u.username AS owner_username, u.instagram_handle, u.soundcloud_url, u.spotify_url
            FROM beats.projects p
            JOIN core.users u ON u.id = p.owner_id
            WHERE p.share_slug = $1
            """,
            slug,
        )
        if not row or not row["is_public"]:
            raise HTTPException(status_code=404, detail="Enlace compartido no encontrado o privado")

        has_pw = bool(row["share_password_hash"])
        if has_pw and not _verify_share_token(x_share_token, slug):
            return {
                "requires_password": True,
                "title": row["title"],
                "owner_username": row["owner_username"],
                "cover_finish": row["cover_finish"],
                "cover_url": _presign_or_none(row["cover_b2_key"]),
            }

        detail = await _load_project_detail(conn, row, track_id=clean_track_id)
        if clean_track_id and not detail["tracks"]:
            raise HTTPException(status_code=404, detail="Beat compartido no encontrado")
        detail.pop("share_password_hash", None)
        detail["requires_password"] = False
        detail["has_password"] = has_pw
    return detail


@router.post("/share/{slug}/unlock")
async def unlock_shared_project(slug: str, payload: ShareUnlockPayload):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT is_public, share_password_hash FROM beats.projects WHERE share_slug = $1",
            slug,
        )
    if not row or not row["is_public"]:
        raise HTTPException(status_code=404, detail="Enlace compartido no encontrado")
    if not row["share_password_hash"] or not verify_password(payload.password, row["share_password_hash"]):
        raise HTTPException(status_code=401, detail="Contraseña incorrecta")
    return {"share_token": _create_share_token(slug)}


@router.get("/share/{slug}/tracks/{track_id}/comments")
async def list_shared_track_comments(
    slug: str,
    track_id: str,
    x_share_token: str | None = Header(default=None, alias="X-Share-Token"),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchrow(
            """
            SELECT p.is_public, p.share_password_hash
            FROM beats.projects p
            JOIN beats.tracks t ON t.project_id = p.id
            WHERE p.share_slug = $1 AND t.id = $2::uuid
            """,
            slug,
            track_id,
        )
        if not proj or not proj["is_public"]:
            raise HTTPException(status_code=404, detail="Pista compartida no encontrada")
        if proj["share_password_hash"] and not _verify_share_token(x_share_token, slug):
            raise HTTPException(status_code=401, detail="Enlace protegido por contraseña")

        rows = await conn.fetch(
            """
            SELECT id::text, track_id::text, version_id::text, author_user_id::text,
                   author_name, timestamp_sec, body, created_at
            FROM beats.comments
            WHERE track_id = $1::uuid
            ORDER BY COALESCE(timestamp_sec, 0) ASC, created_at ASC
            """,
            track_id,
        )
    return {"items": [dict(r) for r in rows]}


@router.post("/share/{slug}/tracks/{track_id}/comments", status_code=status.HTTP_201_CREATED)
async def add_shared_track_comment(
    slug: str,
    track_id: str,
    payload: CommentCreatePayload,
    x_share_token: str | None = Header(default=None, alias="X-Share-Token"),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchrow(
            """
            SELECT p.is_public, p.share_password_hash, p.allow_guest_comments
            FROM beats.projects p
            JOIN beats.tracks t ON t.project_id = p.id
            WHERE p.share_slug = $1 AND t.id = $2::uuid
            """,
            slug,
            track_id,
        )
        if not proj or not proj["is_public"]:
            raise HTTPException(status_code=404, detail="Pista compartida no encontrada")
        if proj["share_password_hash"] and not _verify_share_token(x_share_token, slug):
            raise HTTPException(status_code=401, detail="Enlace protegido por contraseña")
        if not proj["allow_guest_comments"]:
            raise HTTPException(status_code=403, detail="Los comentarios de invitados están desactivados")

        author = (payload.author_name or "Invitado").strip()[:80] or "Invitado"
        row = await conn.fetchrow(
            """
            INSERT INTO beats.comments (track_id, version_id, author_name, timestamp_sec, body)
            VALUES ($1::uuid, $2::uuid, $3, $4, $5)
            RETURNING id::text, track_id::text, version_id::text, author_user_id::text,
                      author_name, timestamp_sec, body, created_at
            """,
            track_id,
            payload.version_id,
            author,
            payload.timestamp_sec,
            payload.body.strip(),
        )
    return {"comment": dict(row)}


@router.get("/share/{slug}/versions/{version_id}/download")
async def download_shared_version_original(
    slug: str,
    version_id: str,
    share_token: str | None = Query(default=None),
    format: Literal["original", "mp3"] = Query(default="original"),
    range_header: str | None = Header(default=None, alias="Range"),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT p.is_public, p.share_password_hash, p.allow_downloads,
                   tv.original_filename, tv.drive_file_id, tv.b2_stream_key, t.title AS track_title
            FROM beats.track_versions tv
            JOIN beats.tracks t ON t.id = tv.track_id
            JOIN beats.projects p ON p.id = t.project_id
            WHERE p.share_slug = $1 AND tv.id = $2::uuid
            """,
            slug,
            version_id,
        )
    if not row or not row["is_public"]:
        raise HTTPException(status_code=404, detail="Archivo no encontrado")
    if row["share_password_hash"] and not _verify_share_token(share_token, slug):
        raise HTTPException(status_code=401, detail="Enlace protegido por contraseña")
    if not row["allow_downloads"]:
        raise HTTPException(status_code=403, detail="Las descargas están desactivadas en este proyecto")

    if format == "mp3" or (not row["drive_file_id"] and row["b2_stream_key"]):
        if not row["b2_stream_key"] or not b2_storage.enabled:
            raise HTTPException(status_code=404, detail="Versión MP3 no disponible todavía")
        stem = Path(row["original_filename"] or row["track_title"] or "beat").stem
        mp3_url = b2_storage.get_presigned_download_url(row["b2_stream_key"], f"{stem}.mp3")
        return RedirectResponse(url=mp3_url, status_code=302)

    if not row["drive_file_id"] or not drive_storage.enabled:
        raise HTTPException(status_code=404, detail="Original no disponible en Drive")

    status_code, headers, chunk_stream = await drive_storage.stream_file_range(
        row["drive_file_id"],
        range_header=range_header,
    )
    fname = row["original_filename"] or "beat.wav"
    headers["Content-Disposition"] = f'attachment; filename="{fname}"'
    return StreamingResponse(chunk_stream, status_code=status_code, headers=headers)
