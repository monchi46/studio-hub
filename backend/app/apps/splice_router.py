from __future__ import annotations

import asyncio
import re
import shutil
import tempfile
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from app.core.audio_processor import (
    cleanup_job_workdir,
    create_job_workdir,
    extract_whitelisted_assets,
    transcode_to_opus_preview,
)
from app.core.auth import get_current_user, get_current_user_for_stream
from app.core.config import get_settings
from app.core.db import get_db_pool
from app.core.radar_fetcher import (
    ALL_RADAR_SOURCE_NAMES,
    classify_category,
    clean_html_summary,
    dedupe_radar_items,
    is_dead_radar_item,
    reddit_post_id_from_url,
    verify_reddit_posts_alive,
    fetch_all_radar_items,
    is_gate_download_url,
    query_term_sets,
    query_tokens,
    relevance_score,
    resolve_radar_download,
    source_priority,
    search_all_radar_sources,
)
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import drive_storage
from app.core.telegram_radar import (
    TELETHON_AVAILABLE,
    decrypt_telegram_session,
    encrypt_telegram_session,
    fetch_public_channel_web,
    fetch_telegram_groups_recent,
    join_telegram_groups_safe,
    parse_telegram_groups_txt,
    search_telegram_with_session,
    start_telegram_login,
    verify_telegram_login,
)

router = APIRouter(prefix="/api/splice", tags=["splice"])


def _format_sample_rows(rows: list[Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    use_presigned = b2_storage.enabled and b2_storage.use_presigned_urls
    for r in rows:
        item = dict(r)
        preview_key = item.pop("b2_preview_key", None)
        if use_presigned and preview_key:
            item["b2_preview_url"] = b2_storage.get_presigned_url(preview_key)
        items.append(item)
    return items


@router.get("/facets")
async def get_sample_facets(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            WITH base AS (
                SELECT bpm, musical_key, synth_name, tags
                FROM splice.samples
                WHERE user_id = $1::uuid OR user_id IS NULL
            ),
            keys_agg AS (
                SELECT COALESCE(array_agg(DISTINCT musical_key ORDER BY musical_key), '{}') AS keys
                FROM base
                WHERE musical_key IS NOT NULL AND musical_key <> ''
            ),
            stats_agg AS (
                SELECT MIN(bpm) AS bpm_min, MAX(bpm) AS bpm_max, COUNT(*)::int AS total_count
                FROM base
            ),
            tags_agg AS (
                SELECT COALESCE(jsonb_agg(jsonb_build_object('tag', tag, 'count', cnt)), '[]'::jsonb) AS tags
                FROM (
                    SELECT t AS tag, COUNT(*)::int AS cnt
                    FROM base, UNNEST(base.tags) AS t
                    GROUP BY t
                    ORDER BY cnt DESC, t ASC
                    LIMIT 30
                ) sub_t
            ),
            synths_agg AS (
                SELECT COALESCE(jsonb_agg(jsonb_build_object('synth', synth_name, 'count', cnt)), '[]'::jsonb) AS synths
                FROM (
                    SELECT synth_name, COUNT(*)::int AS cnt
                    FROM base
                    WHERE synth_name IS NOT NULL AND synth_name <> ''
                    GROUP BY synth_name
                    ORDER BY cnt DESC, synth_name ASC
                ) sub_s
            )
            SELECT keys_agg.keys, stats_agg.bpm_min, stats_agg.bpm_max, stats_agg.total_count,
                   tags_agg.tags, synths_agg.synths
            FROM keys_agg, stats_agg, tags_agg, synths_agg
            """,
            user_id,
        )
    if not row:
        return {"keys": [], "tags": [], "synths": [], "bpm_min": None, "bpm_max": None, "total_count": 0}

    import json as _json

    raw_tags = row["tags"]
    raw_synths = row["synths"]
    tags_list = _json.loads(raw_tags) if isinstance(raw_tags, str) else list(raw_tags or [])
    synths_list = _json.loads(raw_synths) if isinstance(raw_synths, str) else list(raw_synths or [])
    return {
        "keys": list(row["keys"] or []),
        "tags": tags_list,
        "synths": synths_list,
        "bpm_min": row["bpm_min"],
        "bpm_max": row["bpm_max"],
        "total_count": int(row["total_count"] or 0),
    }


@router.get("/samples")
async def list_samples(
    q: str = Query(default="", max_length=120),
    category: str = Query(default="all"),
    favorites_only: bool = Query(default=False),
    bpm_min: int | None = Query(default=None, ge=40, le=240),
    bpm_max: int | None = Query(default=None, ge=40, le=240),
    musical_key: str = Query(default="", max_length=16),
    tag: str = Query(default="", max_length=40),
    synth_name: str = Query(default="", max_length=60),
    sort: str = Query(default="recent"),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    conditions = ["(s.user_id = $1::uuid OR s.user_id IS NULL)"]
    params: list[Any] = [user["sub"]]

    if q.strip():
        for token in q.strip().split()[:5]:
            params.append(f"%{token}%")
            p_idx = len(params)
            conditions.append(
                f"(s.filename ILIKE ${p_idx} OR COALESCE(s.pack_name, '') ILIKE ${p_idx} OR array_to_string(s.tags, ' ') ILIKE ${p_idx})"
            )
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
    if musical_key.strip():
        params.append(musical_key.strip())
        conditions.append(f"LOWER(COALESCE(s.musical_key, '')) = LOWER(${len(params)})")
    if tag.strip():
        params.append(tag.strip().lower())
        conditions.append(f"${len(params)} = ANY(s.tags)")
    if synth_name.strip():
        params.append(synth_name.strip())
        conditions.append(f"LOWER(COALESCE(s.synth_name, '')) = LOWER(${len(params)})")

    order_map = {
        "recent": "s.created_at DESC",
        "bpm_asc": "s.bpm ASC NULLS LAST, s.created_at DESC",
        "bpm_desc": "s.bpm DESC NULLS LAST, s.created_at DESC",
        "name": "s.filename ASC",
        "duration": "s.duration_ms DESC",
    }
    order_sql = order_map.get(sort, "s.created_at DESC")

    where_sql = " AND ".join(conditions)
    params.extend([limit, offset])

    query_sql = f"""
        SELECT s.id::text, s.filename, s.pack_name, s.format, s.category, s.duration_ms,
               s.bpm, s.musical_key, s.lufs, s.synth_name, s.size_bytes, s.sha256_hash,
               s.drive_file_id, s.b2_preview_url, s.b2_preview_key, s.tags,
               (s.embedding IS NOT NULL) AS has_embedding, s.created_at,
               (f.user_id IS NOT NULL) AS is_favorite
        FROM splice.samples s
        LEFT JOIN splice.favorites f
               ON f.sample_id = s.id AND f.user_id = $1::uuid
        WHERE {where_sql}
        ORDER BY {order_sql}
        LIMIT ${len(params) - 1} OFFSET ${len(params)}
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(query_sql, *params)

    items = _format_sample_rows(rows)
    return {"items": items, "count": len(items)}


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_pack_or_sample(
    file: UploadFile = File(...),
    pack_name: str = Form(default=""),
    user: dict = Depends(get_current_user),
):
    """
    Flujo B optimizado: Ingesta segura sin bloquear el event loop ni retener conexiones a Neon.
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="Archivo sin nombre")

    from app.core.audio_processor import transcode_to_mp3_preview

    pool = get_db_pool()
    workdir = create_job_workdir()
    uploaded_results: list[dict[str, Any]] = []
    skipped_duplicates: list[str] = []

    try:
        safe_name = Path(file.filename).name
        local_upload = workdir / safe_name
        with local_upload.open("wb") as dst:
            while True:
                chunk = await file.read(65536)
                if not chunk:
                    break
                dst.write(chunk)

        assets = await asyncio.to_thread(extract_whitelisted_assets, local_upload, workdir)
        if not assets:
            raise HTTPException(
                status_code=400,
                detail="No se encontraron archivos válidos (.wav, .flac, .mp3, .aiff, .fxp, .vital, .mid).",
            )

        user_id = user["sub"]
        resolved_pack = pack_name.strip() or Path(safe_name).stem

        # 1. Consultar duplicados de golpe en una sola query rápida
        all_hashes = [a.sha256_hash for a in assets]
        async with pool.acquire() as conn:
            existing_rows = await conn.fetch(
                "SELECT sha256_hash FROM splice.samples WHERE sha256_hash = ANY($1::text[])",
                all_hashes,
            )
        existing_hashes = {r["sha256_hash"] for r in existing_rows}

        for asset in assets:
            if asset.sha256_hash in existing_hashes:
                skipped_duplicates.append(asset.filename)
                continue

            drive_subfolder = "Splice_WAVs" if asset.is_audio else "Presets"
            b2_preview_key: str | None = None

            async def _upload_drive() -> str | None:
                if not drive_storage.enabled:
                    return None
                return await drive_storage.upload_file_async(
                    asset.path,
                    asset.filename,
                    subfolder=drive_subfolder,
                    user_folder=user.get("username") or user_id,
                )

            async def _encode_and_upload_b2() -> tuple[str | None, str | None]:
                if not (asset.is_audio and b2_storage.enabled):
                    return None, None
                mp3_path = workdir / f"{asset.sha256_hash}.mp3"
                await asyncio.to_thread(transcode_to_mp3_preview, asset.path, mp3_path, "4")
                key = f"splice-previews/{asset.sha256_hash}.mp3"
                url = await b2_storage.upload_preview_async(mp3_path, key, content_type="audio/mpeg")
                mp3_path.unlink(missing_ok=True)
                return key, url

            drive_file_id, (b2_preview_key, b2_preview_url) = await asyncio.gather(
                _upload_drive(),
                _encode_and_upload_b2(),
            )

            embedding_literal = (
                "[" + ",".join(f"{x:.6f}" for x in asset.embedding) + "]"
                if asset.embedding
                else None
            )
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    """
                    INSERT INTO splice.samples (
                        user_id, filename, pack_name, format, category,
                        duration_ms, bpm, musical_key, lufs, synth_name,
                        size_bytes, sha256_hash, drive_file_id, b2_preview_url,
                        b2_preview_key, tags, embedding
                    )
                    VALUES (
                        $1::uuid, $2, $3, $4, $5,
                        $6, $7, $8, $9, $10,
                        $11, $12, $13, $14,
                        $15, $16, $17::vector
                    )
                    ON CONFLICT (sha256_hash) DO NOTHING
                    RETURNING id::text, filename, pack_name, format, category,
                              duration_ms, bpm, musical_key, lufs, synth_name,
                              size_bytes, drive_file_id, b2_preview_url, tags, created_at
                    """,
                    user_id,
                    asset.filename,
                    resolved_pack,
                    asset.ext,
                    asset.category,
                    asset.duration_ms,
                    asset.bpm,
                    asset.musical_key,
                    asset.lufs,
                    asset.synth_name,
                    asset.size_bytes,
                    asset.sha256_hash,
                    drive_file_id,
                    b2_preview_url,
                    b2_preview_key,
                    asset.tags or [],
                    embedding_literal,
                )
            if row:
                uploaded_results.append(dict(row))
                existing_hashes.add(asset.sha256_hash)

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
        await b2_storage.delete_object_async(row["b2_preview_key"])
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



@router.get("/samples/{sample_id}/similar")
async def find_similar_samples(
    sample_id: str,
    limit: int = Query(default=15, ge=1, le=50),
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        target_emb = await conn.fetchval(
            """
            SELECT embedding::text
            FROM splice.samples
            WHERE id = $1::uuid AND (user_id = $2::uuid OR user_id IS NULL)
            """,
            sample_id,
            user_id,
        )
        if not target_emb:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Este sample aún no tiene embedding DSP para comparar.",
            )

        rows = await conn.fetch(
            """
            SELECT s.id::text, s.filename, s.pack_name, s.format, s.category, s.duration_ms,
                   s.bpm, s.musical_key, s.lufs, s.synth_name, s.size_bytes, s.sha256_hash,
                   s.drive_file_id, s.b2_preview_url, s.b2_preview_key, s.tags,
                   (s.embedding IS NOT NULL) AS has_embedding, s.created_at,
                   (f.user_id IS NOT NULL) AS is_favorite,
                   GREATEST(0.0, 1.0 - (s.embedding <=> $2::vector)) AS similarity
            FROM splice.samples s
            LEFT JOIN splice.favorites f
                   ON f.sample_id = s.id AND f.user_id = $1::uuid
            WHERE (s.user_id = $1::uuid OR s.user_id IS NULL)
              AND s.id <> $3::uuid
              AND s.embedding IS NOT NULL
            ORDER BY s.embedding <=> $2::vector ASC
            LIMIT $4
            """,
            user_id,
            target_emb,
            sample_id,
            limit,
        )

    items = _format_sample_rows(rows)
    return {"items": items, "count": len(items)}


class KitDownloadRequest(BaseModel):
    name: str = Field(default="StudioHub_Kit", min_length=1, max_length=120)
    sample_ids: list[str] = Field(..., min_length=1, max_length=100)


def _sanitize_kit_name(raw_name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_\-\s]+", "", raw_name).strip().replace(" ", "_")
    return cleaned or "StudioHub_Kit"


def _cleanup_temp_dir(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


@router.post("/kit-download")
async def export_custom_kit_zip(
    payload: KitDownloadRequest,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
):
    if not drive_storage.enabled:
        raise HTTPException(status_code=503, detail="Google Drive OAuth no configurado para exportar kits")

    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT id::text, filename, drive_file_id
            FROM splice.samples
            WHERE id = ANY($1::uuid[])
              AND (user_id = $2::uuid OR user_id IS NULL)
              AND drive_file_id IS NOT NULL
            """,
            payload.sample_ids,
            user_id,
        )

    if not rows:
        raise HTTPException(status_code=404, detail="No se encontraron archivos originales en Drive para el kit")

    row_by_id = {r["id"]: r for r in rows}
    kit_name = _sanitize_kit_name(payload.name)
    workdir = Path(tempfile.mkdtemp(prefix=f"{kit_name}_"))
    zip_path = workdir / f"{kit_name}.zip"

    used_names: dict[str, int] = {}
    added = 0

    try:
        with zipfile.ZipFile(zip_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            for sid in payload.sample_ids:
                row = row_by_id.get(sid)
                if not row:
                    continue
                base_name = Path(row["filename"]).name
                lower_key = base_name.lower()
                if lower_key in used_names:
                    used_names[lower_key] += 1
                    arc_filename = f"{Path(base_name).stem}_{used_names[lower_key]}{Path(base_name).suffix}"
                else:
                    used_names[lower_key] = 1
                    arc_filename = base_name

                local_file = workdir / arc_filename
                await drive_storage.download_to_path(row["drive_file_id"], local_file)
                zf.write(local_file, arcname=f"{kit_name}/{arc_filename}")
                local_file.unlink(missing_ok=True)
                added += 1
    except Exception as exc:
        _cleanup_temp_dir(workdir)
        raise HTTPException(status_code=500, detail=f"Error al construir el kit ZIP: {exc}") from exc

    if added == 0:
        _cleanup_temp_dir(workdir)
        raise HTTPException(status_code=404, detail="No se pudieron descargar archivos para el kit")

    background_tasks.add_task(_cleanup_temp_dir, workdir)
    return FileResponse(path=zip_path, filename=f"{kit_name}.zip", media_type="application/zip")


_last_radar_auto_sync: float | None = None
_radar_sync_running: bool = False


async def _upsert_radar_items(conn: Any, items: list[dict[str, Any]]) -> int:
    """Inserción masiva por lotes (UNNEST) en una única query SQL (~300x más rápida que fila a fila)."""
    if not items:
        return 0
    deduped: dict[str, dict[str, Any]] = {}
    for it in items:
        if is_dead_radar_item(it):
            continue
        u = (it.get("url") or "").strip()
        if u:
            deduped[u] = it
    rows_in = list(deduped.values())
    if not rows_in:
        return 0

    titles = [it["title"] for it in rows_in]
    sources = [it["source"] for it in rows_in]
    categories = [it["category"] for it in rows_in]
    urls = [it["url"].strip() for it in rows_in]
    authors = [it.get("author") for it in rows_in]
    thumbs = [it.get("thumbnail_url") for it in rows_in]
    summaries = [it.get("summary") for it in rows_in]
    pub_dates = [it["published_at"] for it in rows_in]

    inserted_rows = await conn.fetch(
        """
        INSERT INTO splice.radar_items
            (title, source, category, url, author, thumbnail_url, summary, published_at)
        SELECT * FROM UNNEST(
            $1::text[], $2::text[], $3::text[], $4::text[],
            $5::text[], $6::text[], $7::text[], $8::timestamptz[]
        )
        ON CONFLICT (url) DO UPDATE SET
            thumbnail_url = COALESCE(EXCLUDED.thumbnail_url, splice.radar_items.thumbnail_url),
            summary = COALESCE(splice.radar_items.summary, EXCLUDED.summary)
        RETURNING (xmax = 0) AS inserted
        """,
        titles,
        sources,
        categories,
        urls,
        authors,
        thumbs,
        summaries,
        pub_dates,
    )
    return sum(1 for r in inserted_rows if r["inserted"])


async def _purge_dead_reddit_items() -> None:
    """Limpieza en background de posts Reddit muertos ya en Neon:
    primero los evidentes por metadatos guardados, después verifica
    por IDs en Arctic los de índice/caché sin autor y borra solo los
    confirmados muertos. Nunca en la ruta síncrona de búsqueda."""
    try:
        pool = get_db_pool()
        async with pool.acquire() as conn:
            await conn.execute(
                "DELETE FROM splice.radar_items WHERE source LIKE 'r/%' AND ("
                "lower(coalesce(author,'')) IN ('[deleted]','[removed]') OR "
                "lower(coalesce(summary,'')) IN ('[deleted]','[removed]'))"
            )
            rows = await conn.fetch(
                "SELECT id, url FROM splice.radar_items "
                "WHERE source LIKE 'r/%' AND url LIKE '%reddit.com/r/%/comments/%' "
                "ORDER BY published_at DESC LIMIT 50"
            )
        by_post_id = {}
        for r in rows:
            pid = reddit_post_id_from_url(r["url"])
            if pid:
                by_post_id[pid] = r["id"]
        alive = await verify_reddit_posts_alive(list(by_post_id))
        dead_ids = [by_post_id[pid] for pid, ok in alive.items() if not ok and pid in by_post_id]
        if dead_ids:
            async with pool.acquire() as conn:
                await conn.execute(
                    "DELETE FROM splice.radar_items WHERE id = ANY($1::uuid[])", dead_ids
                )
            # La caché de consultas puede seguir contando muertos:
            # se invalida para que la próxima búsqueda rebusque.
            async with pool.acquire() as conn:
                await conn.execute("DELETE FROM splice.radar_query_cache")
    except Exception:
        pass


async def _background_radar_sync() -> None:
    global _last_radar_auto_sync, _radar_sync_running
    if _radar_sync_running:
        return
    _radar_sync_running = True
    try:
        fresh = await fetch_all_radar_items(limit_per_sub=40)
        if fresh:
            pool = get_db_pool()
            async with pool.acquire() as conn:
                await _upsert_radar_items(conn, fresh)
            _last_radar_auto_sync = time.monotonic()
        await _purge_dead_reddit_items()
    except Exception:
        pass
    finally:
        _radar_sync_running = False


def _radar_token_conditions(params: list[Any], query: str) -> list[str]:
    """Condiciones ILIKE por token canónico: buscar "drumkit" encuentra
    "drum kit" guardado y al revés (query_tokens separa los compuestos,
    y cada token casa como subcadena: drum+kit están en "Drumkit").
    Con alias de artista ("playboi carti" -> "carti") vale cualquiera
    de los conjuntos: sin esto, lo encontrado en vivo por el alias se
    guardaba en Neon y la relectura lo descartaba por no contener
    todos los tokens del nombre completo."""
    set_conditions: list[str] = []
    for tokens in query_term_sets(query):
        conds: list[str] = []
        for tok in tokens[:6]:
            params.append(f"%{tok}%")
            p_idx = len(params)
            conds.append(
                f"(r.title ILIKE ${p_idx} OR COALESCE(r.summary, '') ILIKE ${p_idx})"
            )
        if conds:
            set_conditions.append("(" + " AND ".join(conds) + ")")
    if not set_conditions:
        return []
    return ["(" + " OR ".join(set_conditions) + ")"]


def _radar_rows_relevant_deduped(rows: list[Any], query: str, limit: int) -> list[dict[str, Any]]:
    """Filtra por relevancia real y deduplica filas de Neon ya guardadas."""
    items = [dict(r) for r in rows]
    if query.strip():
        scored = []
        for it in items:
            score = relevance_score(it.get("title") or "", it.get("summary"), query)
            if score is not None:
                scored.append((score, it))
        scored.sort(key=lambda x: x[1]["published_at"], reverse=True)
        scored.sort(key=lambda x: source_priority(x[1].get("source")))
        scored.sort(key=lambda x: x[0])
        items = [it for _, it in scored]
    return dedupe_radar_items(items)[:limit]


@router.get("/radar")
async def list_radar_items(
    source: str = Query(default="all"),
    category: str = Query(default="all"),
    q: str = Query(default="", max_length=120),
    include_dismissed: bool = Query(default=False),
    saved_only: bool = Query(default=False),
    limit: int = Query(default=120, ge=1, le=250),
    user: dict = Depends(get_current_user),
):
    """
    Flujo D: Devuelve al instante desde Neon sin bloquear nunca la respuesta HTTP;
    si el caché está obsoleto (>15 min), lanza la actualización en segundo plano.
    """
    pool = get_db_pool()
    user_id = user["sub"]

    now = time.monotonic()
    is_stale = _last_radar_auto_sync is None or (now - _last_radar_auto_sync) > 900
    if is_stale and not _radar_sync_running:
        asyncio.create_task(_background_radar_sync())

    async with pool.acquire() as conn:

        conditions = [
            "NOT (r.source LIKE 'r/%' AND ("
            "lower(coalesce(r.author,'')) IN ('[deleted]','[removed]') OR "
            "lower(coalesce(r.summary,'')) IN ('[deleted]','[removed]')))"
        ]
        params: list[Any] = [user_id]

        if not include_dismissed:
            conditions.append("d.radar_item_id IS NULL")
        if saved_only:
            conditions.append("sv.radar_item_id IS NOT NULL")
        if source == "Telegram":
            conditions.append("r.source LIKE 'TG · %'")
        elif source != "all":
            params.append(source)
            conditions.append(f"r.source = ${len(params)}")
        if category != "all":
            params.append(category)
            conditions.append(f"r.category = ${len(params)}")
        if q.strip():
            conditions.extend(_radar_token_conditions(params, q))

        where_sql = " AND ".join(conditions)
        params.append(500 if q.strip() else limit)

        if source == "all" and not q.strip() and not saved_only:
            # Intercala de 2 en 2 los posts más recientes de cada fuente activa
            rows = await conn.fetch(
                f"""
                WITH ranked AS (
                    SELECT r.id::text, r.title, r.source, r.category, r.url, r.author,
                           r.thumbnail_url, r.summary, r.published_at,
                           (d.radar_item_id IS NOT NULL) AS is_dismissed,
                           (sv.radar_item_id IS NOT NULL) AS is_saved,
                           ROW_NUMBER() OVER (PARTITION BY r.source ORDER BY r.published_at DESC) AS rn
                    FROM splice.radar_items r
                    LEFT JOIN splice.radar_dismissed d
                           ON d.radar_item_id = r.id AND d.user_id = $1::uuid
                    LEFT JOIN splice.radar_saved sv
                           ON sv.radar_item_id = r.id AND sv.user_id = $1::uuid
                    WHERE {where_sql}
                )
                SELECT id, title, source, category, url, author, thumbnail_url, summary,
                       published_at, is_dismissed, is_saved
                FROM ranked
                ORDER BY ((rn - 1) / 2) ASC, published_at DESC
                LIMIT ${len(params)}
                """,
                *params,
            )
        else:
            rows = await conn.fetch(
                f"""
                SELECT r.id::text, r.title, r.source, r.category, r.url, r.author,
                       r.thumbnail_url, r.summary, r.published_at,
                       (d.radar_item_id IS NOT NULL) AS is_dismissed,
                       (sv.radar_item_id IS NOT NULL) AS is_saved
                FROM splice.radar_items r
                LEFT JOIN splice.radar_dismissed d
                       ON d.radar_item_id = r.id AND d.user_id = $1::uuid
                LEFT JOIN splice.radar_saved sv
                       ON sv.radar_item_id = r.id AND sv.user_id = $1::uuid
                WHERE {where_sql}
                ORDER BY r.published_at DESC
                LIMIT ${len(params)}
                """,
                *params,
            )
    items = _radar_rows_relevant_deduped(rows, q, limit)
    return {"items": items, "count": len(items)}


@router.get("/radar/sources")
async def list_radar_sources(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT r.source, COUNT(*)::int AS count
            FROM splice.radar_items r
            LEFT JOIN splice.radar_dismissed d
                   ON d.radar_item_id = r.id AND d.user_id = $1::uuid
            WHERE d.radar_item_id IS NULL
            GROUP BY r.source
            ORDER BY count DESC, r.source ASC
            """,
            user_id,
        )
    counts = {r["source"]: r["count"] for r in rows}
    tg_count = sum(cnt for src, cnt in counts.items() if src.startswith("TG · "))
    sources = [{"source": "Telegram", "count": tg_count}] + [
        {"source": name, "count": counts.get(name, 0)} for name in ALL_RADAR_SOURCE_NAMES
    ]
    return {"sources": sources}


class BrowserRadarItemIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    source: str = Field(..., min_length=1, max_length=80)
    category: str = Field(default="pack", max_length=40)
    url: str = Field(..., min_length=5, max_length=1000)
    author: str | None = Field(default=None, max_length=120)
    thumbnail_url: str | None = Field(default=None, max_length=1000)
    summary: str | None = Field(default=None, max_length=600)
    created_utc: float | None = None


class BrowserRadarIngestRequest(BaseModel):
    items: list[BrowserRadarItemIn] = Field(default_factory=list, max_length=150)


@router.post("/radar/ingest")
async def ingest_browser_radar_items(
    payload: BrowserRadarIngestRequest,
    _user: dict = Depends(get_current_user),
):
    """
    Recibe resultados consultados directamente desde el navegador del usuario (IP residencial
    contra Reddit JSON) y los persiste en Neon sin duplicados para unificar todo en el Hub.
    """
    if not payload.items:
        return {"ingested": 0, "inserted": 0}

    allowed_sources = set(ALL_RADAR_SOURCE_NAMES)
    normalized: list[dict[str, Any]] = []
    for raw in payload.items:
        if raw.source not in allowed_sources or not raw.url.startswith("http"):
            continue
        pub_dt = (
            datetime.fromtimestamp(raw.created_utc, tz=timezone.utc)
            if raw.created_utc
            else datetime.now(timezone.utc)
        )
        title_clean = raw.title.replace("\x00", "").strip()[:300]
        normalized.append(
            {
                "title": title_clean,
                "source": raw.source,
                "category": classify_category(title_clean, raw.category),
                "url": raw.url.strip(),
                "author": raw.author,
                "thumbnail_url": raw.thumbnail_url if (raw.thumbnail_url or "").startswith("http") else None,
                "summary": clean_html_summary(raw.summary),
                "published_at": pub_dt,
            }
        )

    if not normalized:
        return {"ingested": 0, "inserted": 0}

    pool = get_db_pool()
    async with pool.acquire() as conn:
        inserted = await _upsert_radar_items(conn, normalized)
    return {"ingested": len(normalized), "inserted": inserted}


async def _load_telegram_context(conn: Any, user_id: str) -> tuple[list[dict[str, Any]], str | None, str | None]:
    """Loads enabled community Telegram groups, optional shared indexer session, and optional personal user session."""
    group_rows = await conn.fetch(
        """
        SELECT id::text, invite_url, username, title, category
        FROM splice.radar_telegram_groups
        WHERE enabled = TRUE
        ORDER BY created_at DESC
        """
    )
    groups = [dict(r) for r in group_rows]

    shared_session: str | None = None
    user_session: str | None = None
    try:
        shared_enc = await conn.fetchval(
            "SELECT session_encrypted FROM splice.telegram_sessions WHERE is_shared_indexer = TRUE ORDER BY updated_at DESC LIMIT 1"
        )
        if shared_enc:
            shared_session = decrypt_telegram_session(shared_enc)
    except Exception:
        shared_session = None

    try:
        user_enc = await conn.fetchval(
            "SELECT session_encrypted FROM splice.telegram_sessions WHERE user_id = $1::uuid",
            user_id,
        )
        if user_enc:
            user_session = decrypt_telegram_session(user_enc)
    except Exception:
        user_session = None

    return groups, shared_session, user_session


@router.post("/radar/sync")
async def sync_radar_live(user: dict = Depends(get_current_user)):
    """
    Sincronización en vivo bajo demanda desde el botón del Radar.
    Consulta todas las fuentes Reddit + RSS + grupos de Telegram configurados y guarda novedades en Neon.
    """
    global _last_radar_auto_sync
    pool = get_db_pool()
    async with pool.acquire() as conn:
        tg_groups, shared_session, _ = await _load_telegram_context(conn, user["sub"])

    reddit_task = fetch_all_radar_items(limit_per_sub=40)
    tg_task = (
        fetch_telegram_groups_recent(tg_groups, shared_session_str=shared_session, limit_per_group=20)
        if tg_groups
        else asyncio.sleep(0, result=[])
    )
    reddit_items, tg_items = await asyncio.gather(reddit_task, tg_task, return_exceptions=True)
    all_items: list[dict[str, Any]] = []
    if isinstance(reddit_items, list):
        all_items.extend(reddit_items)
    if isinstance(tg_items, list):
        all_items.extend(tg_items)

    if not all_items:
        return {"fetched": 0, "inserted": 0, "by_source": {}}

    by_source: dict[str, int] = {}
    for it in all_items:
        by_source[it["source"]] = by_source.get(it["source"], 0) + 1

    async with pool.acquire() as conn:
        inserted = await _upsert_radar_items(conn, all_items)
        if tg_groups:
            await conn.execute("UPDATE splice.radar_telegram_groups SET last_synced_at = NOW() WHERE enabled = TRUE")
    _last_radar_auto_sync = time.monotonic()

    return {"fetched": len(all_items), "inserted": inserted, "by_source": by_source}


@router.get("/radar/search")
async def search_radar_sources_live(
    background_tasks: BackgroundTasks,
    q: str = Query(..., min_length=1, max_length=120),
    source: str = Query(default="all"),
    category: str = Query(default="all"),
    include_dismissed: bool = Query(default=False),
    saved_only: bool = Query(default=False),
    limit: int = Query(default=250, ge=1, le=500),
    user: dict = Depends(get_current_user),
):
    """
    Busca en vivo en las fuentes configuradas (Reddit + AudioTools + Kits4Beats + Telegram),
    guarda los resultados públicos nuevos en Neon y devuelve todos los resultados combinados
    (incluyendo los grupos privados del usuario si tiene Telegram enlazado).
    """
    clean_q = q.strip()
    user_id = user["sub"]
    if source == "all" and not saved_only:
        background_tasks.add_task(_background_radar_full_search, clean_q, source)

    cache_key = f"{source}|{category}|{clean_q.lower()}"
    cache_fresh = False
    tg_groups: list[dict[str, Any]] = []
    shared_tg_session: str | None = None
    user_tg_session: str | None = None

    pool = get_db_pool()
    try:
        async with pool.acquire() as conn0:
            age = await conn0.fetchval(
                "SELECT EXTRACT(EPOCH FROM (NOW() - updated_at)) FROM splice.radar_query_cache WHERE query_key = $1",
                cache_key,
            )
            cache_fresh = age is not None and float(age) < 21600
            if source in ("all", "Telegram"):
                tg_groups, shared_tg_session, user_tg_session = await _load_telegram_context(conn0, user_id)
    except Exception:
        cache_fresh = False

    async def _search_tg_shared() -> list[dict[str, Any]]:
        if source not in ("all", "Telegram") or not tg_groups:
            return []
        found: list[dict[str, Any]] = []
        seen: set[str] = set()
        pub_groups = [g for g in tg_groups if g.get("username")]
        if pub_groups:
            batches = await asyncio.gather(
                *[
                    fetch_public_channel_web(
                        g["username"], g["title"], g.get("category", "drumkit"), query=clean_q, limit=12
                    )
                    for g in pub_groups[:15]
                ],
                return_exceptions=True,
            )
            for b in batches:
                if isinstance(b, list):
                    for it in b:
                        if it["url"] not in seen:
                            seen.add(it["url"])
                            found.append(it)
        if shared_tg_session:
            try:
                mt_items = await search_telegram_with_session(
                    shared_tg_session, clean_q, tg_groups, include_user_dialogs=False, limit_per_chat=10, max_total=35
                )
                for it in mt_items:
                    if it["url"] not in seen:
                        seen.add(it["url"])
                        found.append(it)
            except Exception:
                pass
        return found

    async def _search_tg_personal() -> list[dict[str, Any]]:
        if source not in ("all", "Telegram") or not user_tg_session:
            return []
        try:
            return await search_telegram_with_session(
                user_tg_session, clean_q, tg_groups, include_user_dialogs=True, limit_per_chat=10, max_total=30
            )
        except Exception:
            return []

    reddit_live_task = (
        asyncio.sleep(0, result=[])
        if (cache_fresh or source == "Telegram")
        else search_all_radar_sources(clean_q, target_source=source, limit_per_source=25)
    )
    tg_shared_task = asyncio.sleep(0, result=[]) if cache_fresh else _search_tg_shared()
    tg_personal_task = _search_tg_personal()

    try:
        reddit_live, tg_shared_live, tg_personal_live = await asyncio.wait_for(
            asyncio.gather(reddit_live_task, tg_shared_task, tg_personal_task, return_exceptions=True),
            timeout=6.5,
        )
    except Exception:
        reddit_live, tg_shared_live, tg_personal_live = [], [], []

    live_items: list[dict[str, Any]] = []
    if isinstance(reddit_live, list):
        live_items.extend(reddit_live)
    if isinstance(tg_shared_live, list):
        live_items.extend(tg_shared_live)
    personal_items: list[dict[str, Any]] = tg_personal_live if isinstance(tg_personal_live, list) else []

    async with pool.acquire() as conn:
        if live_items:
            await _upsert_radar_items(conn, live_items)
        try:
            await conn.execute(
                "INSERT INTO splice.radar_query_cache (query_key, result_count, updated_at) "
                "VALUES ($1, $2, NOW()) ON CONFLICT (query_key) DO UPDATE "
                "SET result_count = EXCLUDED.result_count, updated_at = NOW()",
                cache_key,
                len(live_items),
            )
        except Exception:
            pass

        conditions = [
            "NOT (r.source LIKE 'r/%' AND ("
            "lower(coalesce(r.author,'')) IN ('[deleted]','[removed]') OR "
            "lower(coalesce(r.summary,'')) IN ('[deleted]','[removed]')))"
        ]
        params: list[Any] = [user_id]

        if not include_dismissed:
            conditions.append("d.radar_item_id IS NULL")
        if saved_only:
            conditions.append("sv.radar_item_id IS NOT NULL")
        if source == "Telegram":
            conditions.append("r.source LIKE 'TG · %'")
        elif source != "all":
            params.append(source)
            conditions.append(f"r.source = ${len(params)}")
        if category != "all":
            params.append(category)
            conditions.append(f"r.category = ${len(params)}")

        first_token_idx = len(params) + 1
        token_conditions = _radar_token_conditions(params, clean_q)
        token_sql = " AND ".join(token_conditions) if token_conditions else "1=1"
        conditions.append(f"({token_sql})")

        where_sql = " AND ".join(conditions)
        params.append(500)
        title_boost = f"(CASE WHEN r.title ILIKE ${first_token_idx} THEN 0 ELSE 1 END)," if first_token_idx else ""
        source_boost = (
            "(CASE WHEN r.source LIKE 'TG · %' THEN 1 "
            "WHEN r.source = 'r/Drumkits' THEN 0 WHEN r.source = 'r/kitsupplyyy' THEN 1 "
            "WHEN r.source = 'Kits4Beats' THEN 2 WHEN r.source = 'AudioTools' THEN 3 "
            "WHEN r.source = 'r/tradingdrumkits' THEN 4 WHEN r.source = 'r/freedrumkits' THEN 5 "
            "WHEN r.source = 'r/LoopKits' THEN 6 ELSE 7 END),"
        )

        rows = await conn.fetch(
            f"""
            SELECT r.id::text, r.title, r.source, r.category, r.url, r.author,
                   r.thumbnail_url, r.summary, r.published_at,
                   (d.radar_item_id IS NOT NULL) AS is_dismissed,
                   (sv.radar_item_id IS NOT NULL) AS is_saved
            FROM splice.radar_items r
            LEFT JOIN splice.radar_dismissed d
                   ON d.radar_item_id = r.id AND d.user_id = $1::uuid
            LEFT JOIN splice.radar_saved sv
                   ON sv.radar_item_id = r.id AND sv.user_id = $1::uuid
            WHERE {where_sql}
            ORDER BY {title_boost} {source_boost} r.published_at DESC
            LIMIT ${len(params)}
            """,
            *params,
        )

    items = _radar_rows_relevant_deduped(rows, clean_q, limit)

    # Merge user's private Telegram group results (never leaked to shared DB)
    if personal_items and not saved_only:
        existing_urls = {it["url"] for it in items}
        for idx, p_it in enumerate(personal_items):
            if p_it["url"] in existing_urls:
                continue
            if category != "all" and p_it.get("category") != category:
                continue
            existing_urls.add(p_it["url"])
            pub = p_it.get("published_at")
            items.insert(
                0,
                {
                    "id": f"tg-personal-{idx}-{abs(hash(p_it['url'])) % 100000}",
                    "title": p_it["title"],
                    "source": p_it["source"],
                    "category": p_it.get("category", "drumkit"),
                    "url": p_it["url"],
                    "author": p_it.get("author"),
                    "thumbnail_url": p_it.get("thumbnail_url"),
                    "summary": p_it.get("summary"),
                    "published_at": pub.isoformat() if hasattr(pub, "isoformat") else str(pub or ""),
                    "is_dismissed": False,
                    "is_saved": False,
                },
            )
        items = items[:limit]

    return {
        "items": items,
        "count": len(items),
        "live_fetched": len(live_items) + len(personal_items),
    }


_last_radar_background: dict[str, float] = {}


async def _background_radar_full_search(query: str, source: str) -> None:
    """Vias lentas (Reddit-servidor, indice) fuera del request: lo que
    encuentren queda en Neon para la siguiente busqueda."""
    key = f"{source}|{query.lower()}"
    now = time.monotonic()
    if now - _last_radar_background.get(key, 0.0) < 1800:
        return
    _last_radar_background[key] = now
    try:
        items = await search_all_radar_sources(query, target_source=source, limit_per_source=25, full=True)
        if items:
            pool = get_db_pool()
            async with pool.acquire() as conn:
                await _upsert_radar_items(conn, items)
    except Exception:
        pass


class RadarResolveDownloadRequest(BaseModel):
    item_id: str | None = None
    url: str = Field(..., min_length=5, max_length=1000)
    source: str = Field(default="", max_length=80)
    title: str | None = Field(default=None, max_length=300)


@router.post("/radar/resolve-download")
async def resolve_radar_download_endpoint(
    payload: RadarResolveDownloadRequest,
    _user: dict = Depends(get_current_user),
):
    """Boton Descargar: enlace real del post o fallback al post."""
    pool = get_db_pool()
    item_uuid = None
    if payload.item_id:
        try:
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    "SELECT id::text, url, source, download_url, download_host "
                    "FROM splice.radar_items WHERE id = $1::uuid", payload.item_id)
            if row:
                item_uuid = row["id"]
                # Cache anterior a PR #24: un gate de PasteIndex
                # guardado como download_url abre la raiz de
                # Kits4Beats desde MonchiHub (Referer + verificacion
                # humana). Se descarta, se re-resuelve y el UPDATE de
                # abajo sobrescribe la fila con el post/host directo.
                if row["download_url"] and not is_gate_download_url(row["download_url"]) \
                        and row["download_host"] != "PasteIndex":
                    return {"ok": True, "download_url": row["download_url"],
                            "host": row["download_host"],
                            "mode": "open_tab" if row["download_host"] in ("Mega", "MediaFire", "Kits4Beats") else "redirect",
                            "fallback_url": row["url"],
                            "gate": row["download_host"] == "Kits4Beats"}
        except Exception:
            item_uuid = None
    result = await resolve_radar_download(payload.url, payload.source)
    if item_uuid:
        try:
            async with pool.acquire() as conn:
                await conn.execute(
                    "UPDATE splice.radar_items SET download_url = $2, download_host = $3, "
                    "download_checked_at = NOW() WHERE id = $1::uuid",
                    item_uuid, result.get("download_url"), result.get("host"))
        except Exception:
            pass
    return result


@router.get("/radar/recommended")
async def list_recommended_radar_items(
    limit: int = Query(default=6, ge=1, le=24),
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            WITH top_per_source AS (
                SELECT r.id::text, r.title, r.source, r.category, r.url, r.author,
                       r.thumbnail_url, r.summary, r.published_at, FALSE AS is_dismissed,
                       (sv.radar_item_id IS NOT NULL) AS is_saved,
                       ROW_NUMBER() OVER (PARTITION BY r.source ORDER BY r.published_at DESC) AS rn
                FROM splice.radar_items r
                LEFT JOIN splice.radar_dismissed d
                       ON d.radar_item_id = r.id AND d.user_id = $1::uuid
                LEFT JOIN splice.radar_saved sv
                       ON sv.radar_item_id = r.id AND sv.user_id = $1::uuid
                WHERE d.radar_item_id IS NULL
                  AND r.category IN ('drumkit', 'preset', 'pack', 'plugin')
            )
            SELECT id, title, source, category, url, author, thumbnail_url, summary,
                   published_at, is_dismissed, is_saved
            FROM top_per_source
            WHERE rn = 1
            ORDER BY published_at DESC
            LIMIT $2
            """,
            user_id,
            limit,
        )
    return {"items": [dict(r) for r in rows], "count": len(rows)}


@router.post("/radar/{item_id}/save")
async def toggle_save_radar_item(item_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        exists = await conn.fetchval("SELECT 1 FROM splice.radar_items WHERE id = $1::uuid", item_id)
        if not exists:
            raise HTTPException(status_code=404, detail="Publicación de radar no encontrada")
        deleted = await conn.fetchval(
            """
            DELETE FROM splice.radar_saved
            WHERE user_id = $1::uuid AND radar_item_id = $2::uuid
            RETURNING 1
            """,
            user_id,
            item_id,
        )
        if deleted:
            return {"ok": True, "id": item_id, "is_saved": False}

        await conn.execute(
            """
            INSERT INTO splice.radar_saved (user_id, radar_item_id)
            VALUES ($1::uuid, $2::uuid)
            ON CONFLICT (user_id, radar_item_id) DO NOTHING
            """,
            user_id,
            item_id,
        )
        return {"ok": True, "id": item_id, "is_saved": True}


@router.post("/radar/{item_id}/dismiss")
async def dismiss_radar_item(item_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        exists = await conn.fetchval("SELECT 1 FROM splice.radar_items WHERE id = $1::uuid", item_id)
        if not exists:
            raise HTTPException(status_code=404, detail="Publicación de radar no encontrada")
        await conn.execute(
            """
            INSERT INTO splice.radar_dismissed (user_id, radar_item_id)
            VALUES ($1::uuid, $2::uuid)
            ON CONFLICT (user_id, radar_item_id) DO NOTHING
            """,
            user_id,
            item_id,
        )
    return {"ok": True, "id": item_id, "is_dismissed": True}


@router.post("/radar/{item_id}/restore")
async def restore_radar_item(item_id: str, user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        await conn.execute(
            "DELETE FROM splice.radar_dismissed WHERE user_id = $1::uuid AND radar_item_id = $2::uuid",
            user_id,
            item_id,
        )
    return {"ok": True, "id": item_id, "is_dismissed": False}


# ─── Radar × Telegram (cuenta personal opcional + grupos comunitarios .txt + addlist + indexador compartido) ───


class TelegramAuthStartRequest(BaseModel):
    phone: str = Field(..., min_length=6, max_length=32)


class TelegramAuthVerifyRequest(BaseModel):
    code: str = Field(default="", max_length=16)
    password: str | None = Field(default=None, max_length=128)


class TelegramGroupsImportRequest(BaseModel):
    text: str = Field(default="", max_length=60000)
    default_category: str = Field(default="drumkit", max_length=30)
    addlist_url: str | None = Field(default=None, max_length=300)


class TelegramSharedIndexerRequest(BaseModel):
    enabled: bool = True


class TelegramJoinCommunityRequest(BaseModel):
    max_batch: int = Field(default=6, ge=1, le=12)


@router.get("/radar/telegram/status")
async def get_radar_telegram_status(user: dict = Depends(get_current_user)):
    settings = get_settings()
    pool = get_db_pool()
    user_id = user["sub"]
    async with pool.acquire() as conn:
        sess = await conn.fetchrow(
            """
            SELECT phone_hint, telegram_username, telegram_name, is_shared_indexer, updated_at
            FROM splice.telegram_sessions
            WHERE user_id = $1::uuid
            """,
            user_id,
        )
        has_shared = bool(
            await conn.fetchval(
                "SELECT 1 FROM splice.telegram_sessions WHERE is_shared_indexer = TRUE LIMIT 1"
            )
        )
        addlist_url = await conn.fetchval(
            "SELECT addlist_url FROM splice.radar_telegram_config WHERE id = 1"
        )
        group_rows = await conn.fetch(
            """
            SELECT id::text, invite_url, username, title, category, enabled, last_synced_at
            FROM splice.radar_telegram_groups
            WHERE enabled = TRUE
            ORDER BY created_at DESC
            """
        )

    groups = [
        {
            "id": r["id"],
            "invite_url": r["invite_url"],
            "username": r["username"],
            "title": r["title"],
            "category": r["category"],
            "is_public": bool(r["username"]),
            "last_synced_at": r["last_synced_at"].isoformat() if r["last_synced_at"] else None,
        }
        for r in group_rows
    ]
    return {
        "configured": bool(settings.is_telegram_configured and TELETHON_AVAILABLE),
        "connected": bool(sess),
        "phone_hint": sess["phone_hint"] if sess else None,
        "telegram_username": sess["telegram_username"] if sess else None,
        "telegram_name": sess["telegram_name"] if sess else None,
        "is_shared_indexer": bool(sess["is_shared_indexer"]) if sess else False,
        "has_shared_indexer": has_shared,
        "addlist_url": addlist_url or "",
        "groups_count": len(groups),
        "public_groups_count": sum(1 for g in groups if g["is_public"]),
        "groups": groups,
    }


@router.post("/radar/telegram/auth/start")
async def radar_telegram_auth_start(
    payload: TelegramAuthStartRequest,
    user: dict = Depends(get_current_user),
):
    try:
        return await start_telegram_login(user["sub"], payload.phone)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.post("/radar/telegram/auth/verify")
async def radar_telegram_auth_verify(
    payload: TelegramAuthVerifyRequest,
    user: dict = Depends(get_current_user),
):
    try:
        res = await verify_telegram_login(user["sub"], payload.code, payload.password)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))

    if res.get("status") == "needs_2fa":
        return res

    encrypted = encrypt_telegram_session(res["session_str"])
    pool = get_db_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            """
            INSERT INTO splice.telegram_sessions
                (user_id, session_encrypted, phone_hint, telegram_username, telegram_name, updated_at)
            VALUES ($1::uuid, $2, $3, $4, $5, NOW())
            ON CONFLICT (user_id) DO UPDATE SET
                session_encrypted = EXCLUDED.session_encrypted,
                phone_hint = EXCLUDED.phone_hint,
                telegram_username = EXCLUDED.telegram_username,
                telegram_name = EXCLUDED.telegram_name,
                updated_at = NOW()
            """,
            user["sub"],
            encrypted,
            res["phone_hint"],
            res.get("telegram_username"),
            res.get("telegram_name"),
        )
    return {
        "status": "connected",
        "phone_hint": res["phone_hint"],
        "telegram_username": res.get("telegram_username"),
        "telegram_name": res.get("telegram_name"),
    }


@router.delete("/radar/telegram/auth")
async def radar_telegram_auth_disconnect(user: dict = Depends(get_current_user)):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        await conn.execute(
            "DELETE FROM splice.telegram_sessions WHERE user_id = $1::uuid",
            user["sub"],
        )
    return {"ok": True, "connected": False}


@router.post("/radar/telegram/join-community")
async def radar_telegram_join_community(
    payload: TelegramJoinCommunityRequest,
    user: dict = Depends(get_current_user),
):
    pool = get_db_pool()
    async with pool.acquire() as conn:
        groups, _, user_session = await _load_telegram_context(conn, user["sub"])
    if not user_session:
        raise HTTPException(
            status_code=400,
            detail="Conecta primero tu cuenta de Telegram para auto-unirte a los grupos, o usa el botón de carpeta/enlaces.",
        )
    if not groups:
        return {"joined": [], "already_joined": [], "failed": [], "remaining": 0, "flood_wait_seconds": 0}
    try:
        return await join_telegram_groups_safe(user_session, groups, max_batch=payload.max_batch)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.post("/radar/telegram/groups/import")
async def radar_telegram_import_groups(
    payload: TelegramGroupsImportRequest,
    user: dict = Depends(get_current_user),
):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Solo el administrador puede gestionar la lista de grupos.")

    parsed = parse_telegram_groups_txt(payload.text, payload.default_category) if payload.text.strip() else []
    pool = get_db_pool()
    inserted = 0
    async with pool.acquire() as conn:
        if payload.addlist_url is not None:
            clean_addlist = payload.addlist_url.strip()
            if clean_addlist and not clean_addlist.startswith("http"):
                clean_addlist = f"https://{clean_addlist}"
            await conn.execute(
                """
                INSERT INTO splice.radar_telegram_config (id, addlist_url, updated_at)
                VALUES (1, $1, NOW())
                ON CONFLICT (id) DO UPDATE SET addlist_url = EXCLUDED.addlist_url, updated_at = NOW()
                """,
                clean_addlist or None,
            )

        for g in parsed:
            res = await conn.execute(
                """
                INSERT INTO splice.radar_telegram_groups
                    (invite_url, username, title, category, enabled, added_by)
                VALUES ($1, $2, $3, $4, TRUE, $5::uuid)
                ON CONFLICT (invite_url) DO UPDATE SET
                    username = COALESCE(EXCLUDED.username, splice.radar_telegram_groups.username),
                    title = EXCLUDED.title,
                    category = EXCLUDED.category,
                    enabled = TRUE
                """,
                g["invite_url"],
                g["username"],
                g["title"],
                g["category"],
                user["sub"],
            )
            if res:
                inserted += 1

        total = await conn.fetchval(
            "SELECT COUNT(*)::int FROM splice.radar_telegram_groups WHERE enabled = TRUE"
        )
    return {"parsed": len(parsed), "upserted": inserted, "total_groups": total}


@router.delete("/radar/telegram/groups/{group_id}")
async def radar_telegram_delete_group(
    group_id: str,
    user: dict = Depends(get_current_user),
):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Solo el administrador puede eliminar grupos.")
    pool = get_db_pool()
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM splice.radar_telegram_groups WHERE id = $1::uuid", group_id)
    return {"ok": True, "id": group_id}


@router.post("/radar/telegram/shared-indexer")
async def radar_telegram_toggle_shared_indexer(
    payload: TelegramSharedIndexerRequest,
    user: dict = Depends(get_current_user),
):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Solo el administrador puede activar el indexador compartido.")
    pool = get_db_pool()
    async with pool.acquire() as conn:
        exists = await conn.fetchval(
            "SELECT 1 FROM splice.telegram_sessions WHERE user_id = $1::uuid",
            user["sub"],
        )
        if not exists:
            raise HTTPException(
                status_code=400,
                detail="Primero conecta tu cuenta de Telegram para usarla como indexador compartido.",
            )
        await conn.execute(
            "UPDATE splice.telegram_sessions SET is_shared_indexer = $2, updated_at = NOW() WHERE user_id = $1::uuid",
            user["sub"],
            bool(payload.enabled),
        )
    return {"ok": True, "is_shared_indexer": bool(payload.enabled)}


@router.post("/radar/telegram/sync")
async def radar_telegram_sync_now(user: dict = Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Solo el administrador puede forzar la sincronización de Telegram.")
    pool = get_db_pool()
    async with pool.acquire() as conn:
        groups, shared_session, user_session = await _load_telegram_context(conn, user["sub"])
    if not groups:
        return {"fetched": 0, "inserted": 0}
    items = await fetch_telegram_groups_recent(
        groups, shared_session_str=shared_session or user_session, limit_per_group=25
    )
    inserted = 0
    if items:
        async with pool.acquire() as conn:
            inserted = await _upsert_radar_items(conn, items)
            await conn.execute("UPDATE splice.radar_telegram_groups SET last_synced_at = NOW() WHERE enabled = TRUE")
    return {"fetched": len(items), "inserted": inserted}

