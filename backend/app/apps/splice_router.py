from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.auth import get_current_user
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

router = APIRouter(prefix="/api/splice", tags=["radar"])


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

