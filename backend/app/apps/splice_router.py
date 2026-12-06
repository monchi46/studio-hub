from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse

from app.core.audio_processor import (
    cleanup_job_workdir,
    create_job_workdir,
    extract_whitelisted_assets,
    transcode_to_opus_preview,
)
from app.core.auth import get_current_user, get_current_user_for_stream
from app.core.db import get_db_pool
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import drive_storage

router = APIRouter(prefix="/api/splice", tags=["splice"])


@router.get("/samples")
async def list_samples(
    q: str = Query(default="", max_length=120),
    category: str = Query(default="all"),
    favorites_only: bool = Query(default=False),
    bpm_min: int | None = Query(default=None, ge=40, le=240),
    bpm_max: int | None = Query(default=None, ge=40, le=240),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    conditions = ["(s.user_id = $1::uuid OR s.user_id IS NULL)"]
    params: list[Any] = [user["sub"]]

    if q.strip():
        params.append(f"%{q.strip()}%")
        conditions.append(f"(s.filename ILIKE ${len(params)} OR COALESCE(s.pack_name, '') ILIKE ${len(params)})")
    if category != "all":
        params.append(category)
        conditions.append(f"s.category = ${len(params)}")
    if favorites_only:
        conditions.append("f.user_id IS NOT NULL")
    if bpm_min is not None:
        params.append(bpm_min)
        conditions.append(f"s.bpm >= ${len(params)}")
    if bpm_max is not None:
        params.append(bpm_max)
        conditions.append(f"s.bpm <= ${len(params)}")

    where_sql = " AND ".join(conditions)
    params.extend([limit, offset])

    query_sql = f"""
        SELECT s.id::text, s.filename, s.pack_name, s.format, s.category, s.duration_ms,
               s.bpm, s.musical_key, s.size_bytes, s.sha256_hash, s.drive_file_id,
               s.b2_preview_url, s.b2_preview_key, s.tags, s.created_at,
               (f.user_id IS NOT NULL) AS is_favorite
        FROM splice.samples s
        LEFT JOIN splice.favorites f
               ON f.sample_id = s.id AND f.user_id = $1::uuid
        WHERE {where_sql}
        ORDER BY s.created_at DESC
        LIMIT ${len(params) - 1} OFFSET ${len(params)}
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(query_sql, *params)

    items: list[dict[str, Any]] = []
    use_presigned = b2_storage.enabled and b2_storage.use_presigned_urls
    for r in rows:
        item = dict(r)
        preview_key = item.pop("b2_preview_key", None)
        if use_presigned and preview_key:
            item["b2_preview_url"] = b2_storage.get_presigned_url(preview_key)
        items.append(item)

    return {"items": items, "count": len(items)}


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_pack_or_sample(
    file: UploadFile = File(...),
    pack_name: str = Form(default=""),
    user: dict = Depends(get_current_user),
):
    """
    Flujo B: Ingesta segura en /tmp/studio-hub (100% privada con JWT):
    1. Descomprime con lista blanca (.wav, .flac, .mp3, .aiff, .fxp, .vital, .mid)
    2. Analiza duración, BPM y tonalidad (heurística + DSP ligero) y deduplica por sha256_hash
    3. Sube original a Google Drive (/StudioHub/Splice_WAVs o /Presets)
    4. Transcodifica preview Opus (80k) con FFmpeg y sube a Backblaze B2 (/splice-previews/)
    5. Registra en Neon (schema splice) y limpia /tmp
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="Archivo sin nombre")

    pool = get_db_pool()
    workdir = create_job_workdir()
    uploaded_results: list[dict[str, Any]] = []
    skipped_duplicates: list[str] = []

    try:
        safe_name = Path(file.filename).name
        local_upload = workdir / safe_name
        with local_upload.open("wb") as dst:
            shutil.copyfileobj(file.file, dst)

        assets = extract_whitelisted_assets(local_upload, workdir)
        if not assets:
            raise HTTPException(
                status_code=400,
                detail="No se encontraron archivos válidos (.wav, .flac, .mp3, .aiff, .fxp, .vital, .mid).",
            )

        user_id = user["sub"]
        resolved_pack = pack_name.strip() or Path(safe_name).stem

        async with pool.acquire() as conn:
            for asset in assets:
                exists = await conn.fetchval(
                    "SELECT id FROM splice.samples WHERE sha256_hash = $1",
                    asset.sha256_hash,
                )
                if exists:
                    skipped_duplicates.append(asset.filename)
                    continue

                drive_subfolder = "Splice_WAVs" if asset.is_audio else "Presets"
                drive_file_id = None
                if drive_storage.enabled:
                    drive_file_id = drive_storage.upload_file(
                        asset.path,
                        asset.filename,
                        subfolder=drive_subfolder,
                    )

                b2_preview_url = None
                b2_preview_key = None
                if asset.is_audio and b2_storage.enabled:
                    opus_path = workdir / f"{asset.sha256_hash}.opus"
                    transcode_to_opus_preview(asset.path, opus_path, bitrate="80k")
                    b2_preview_key = f"splice-previews/{asset.sha256_hash}.opus"
                    b2_preview_url = b2_storage.upload_preview(
                        opus_path,
                        b2_preview_key,
                        content_type="audio/ogg; codecs=opus",
                    )

                row = await conn.fetchrow(
                    """
                    INSERT INTO splice.samples (
                        user_id, filename, pack_name, format, category,
                        duration_ms, bpm, musical_key, size_bytes, sha256_hash,
                        drive_file_id, b2_preview_url, b2_preview_key
                    )
                    VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                    RETURNING id::text, filename, pack_name, format, category,
                              duration_ms, bpm, musical_key, size_bytes,
                              drive_file_id, b2_preview_url, created_at
                    """,
                    user_id,
                    asset.filename,
                    resolved_pack,
                    asset.ext,
                    asset.category,
                    asset.duration_ms,
                    asset.bpm,
                    asset.musical_key,
                    asset.size_bytes,
                    asset.sha256_hash,
                    drive_file_id,
                    b2_preview_url,
                    b2_preview_key,
                )
                uploaded_results.append(dict(row))

        return {
            "uploaded": uploaded_results,
            "uploaded_count": len(uploaded_results),
            "skipped_duplicates": skipped_duplicates,
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        cleanup_job_workdir(workdir)


@router.get("/samples/{sample_id}/download")
async def download_original_sample(
    sample_id: str,
    range_header: str | None = Header(default=None, alias="Range"),
    user: dict = Depends(get_current_user_for_stream),
):
    """
    Flujo C: Streaming por fragmentos (chunks) con soporte de cabeceras HTTP Range
    directamente desde Google Drive sin cargar el WAV completo en RAM (requiere JWT).
    """
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT filename, drive_file_id
            FROM splice.samples
            WHERE id = $1::uuid AND (user_id = $2::uuid OR user_id IS NULL)
            """,
            sample_id,
            user["sub"],
        )

    if not row:
        raise HTTPException(status_code=404, detail="Sample no encontrado")
    if not row["drive_file_id"]:
        raise HTTPException(status_code=404, detail="El archivo original no está en Google Drive")
    if not drive_storage.enabled:
        raise HTTPException(status_code=503, detail="Google Drive OAuth no configurado")

    status_code, headers, chunk_stream = await drive_storage.stream_file_range(
        row["drive_file_id"],
        range_header=range_header,
    )
    headers["Content-Disposition"] = f'attachment; filename="{row["filename"]}"'
    return StreamingResponse(chunk_stream, status_code=status_code, headers=headers)


@router.delete("/samples/{sample_id}")
async def delete_sample(sample_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            DELETE FROM splice.samples
            WHERE id = $1::uuid AND (user_id = $2::uuid OR user_id IS NULL)
            RETURNING b2_preview_key
            """,
            sample_id,
            user["sub"],
        )
    if not row:
        raise HTTPException(status_code=404, detail="Sample no encontrado")
    if row["b2_preview_key"]:
        b2_storage.delete_object(row["b2_preview_key"])
    return {"deleted": True, "id": sample_id}


@router.post("/samples/{sample_id}/favorite")
async def toggle_sample_favorite(sample_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        exists = await conn.fetchval(
            "SELECT 1 FROM splice.samples WHERE id = $1::uuid AND (user_id = $2::uuid OR user_id IS NULL)",
            sample_id,
            user_id,
        )
        if not exists:
            raise HTTPException(status_code=404, detail="Sample no encontrado")

        deleted = await conn.fetchval(
            """
            DELETE FROM splice.favorites
            WHERE user_id = $1::uuid AND sample_id = $2::uuid
            RETURNING 1
            """,
            user_id,
            sample_id,
        )
        if deleted:
            return {"sample_id": sample_id, "is_favorite": False}

        await conn.execute(
            """
            INSERT INTO splice.favorites (user_id, sample_id)
            VALUES ($1::uuid, $2::uuid)
            ON CONFLICT (user_id, sample_id) DO NOTHING
            """,
            user_id,
            sample_id,
        )
        return {"sample_id": sample_id, "is_favorite": True}



@router.get("/radar")
async def list_radar_items(
    source: str = Query(default="all"),
    limit: int = Query(default=60, ge=1, le=200),
    _user: dict = Depends(get_current_user),
):
    """
    Flujo D: Lee los packs descubiertos por GitHub Actions (radar_cron.yml) en Neon.
    """
    pool = get_db_pool()
    async with pool.acquire() as conn:
        if source == "all":
            rows = await conn.fetch(
                """
                SELECT id::text, title, source, category, url, author, thumbnail_url, summary, published_at
                FROM splice.radar_items
                ORDER BY published_at DESC
                LIMIT $1
                """,
                limit,
            )
        else:
            rows = await conn.fetch(
                """
                SELECT id::text, title, source, category, url, author, thumbnail_url, summary, published_at
                FROM splice.radar_items
                WHERE source = $1
                ORDER BY published_at DESC
                LIMIT $2
                """,
                source,
                limit,
            )
    return {"items": [dict(r) for r in rows], "count": len(rows)}
