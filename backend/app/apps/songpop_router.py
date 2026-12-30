from __future__ import annotations

import asyncio
import hashlib
import json
import random
import re
import time
import unicodedata
from datetime import datetime, timezone
from typing import Any, Literal
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field

from app.core.auth import bearer_scheme, decode_access_token, get_current_user
from app.core.db import get_db_pool

router = APIRouter(prefix="/api/songpop", tags=["songpop"])

MADRID_TZ = ZoneInfo("Europe/Madrid")
DEEZER_BASE = "https://api.deezer.com"
HTTP_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
}

# Caché en memoria (TTL corto porque las URLs preview de Deezer caducan en ~15 min)
_ARTIST_TRACKS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_PLAYLIST_META_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_DAILY_TRACK_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_ARTIST_TTL_SEC = 600.0
_PLAYLIST_TTL_SEC = 480.0
_DAILY_TTL_SEC = 600.0

CATEGORIES: list[dict[str, Any]] = [
    {
        "id": "urbano-es",
        "name": "Urbano España",
        "subtitle": "Quevedo, Saiko, C. Tangana, Morad, Rels B, Dellafuente…",
        "badge": "ES",
        "accent": "#F59E0B",
        "artists": [
            "Quevedo",
            "Saiko",
            "C. Tangana",
            "Rosalía",
            "Morad",
            "Beny Jr",
            "Rels B",
            "Dellafuente",
            "Cruz Cafuné",
            "Yung Beef",
            "Bad Gyal",
            "Kidd Keo",
            "JC Reyes",
            "Omar Montes",
            "Recycled J",
            "Natos y Waor",
            "Delaossa",
            "Kaydy Cain",
            "La Zowi",
            "Sticky M.A.",
        ],
    },
    {
        "id": "hiphop-en",
        "name": "Hip Hop Inglés",
        "subtitle": "Kendrick, Travis Scott, Drake, Kanye, Future, Playboi Carti…",
        "badge": "US",
        "accent": "#EF4444",
        "artists": [
            "Kendrick Lamar",
            "Travis Scott",
            "Drake",
            "Kanye West",
            "Future",
            "Metro Boomin",
            "21 Savage",
            "Playboi Carti",
            "J. Cole",
            "Tyler, The Creator",
            "A$AP Rocky",
            "Don Toliver",
            "Gunna",
            "Lil Uzi Vert",
            "Baby Keem",
            "Eminem",
            "50 Cent",
            "Snoop Dogg",
            "Outkast",
            "Mobb Deep",
        ],
    },
    {
        "id": "reggaeton",
        "name": "Reggaetón & Latin",
        "subtitle": "Bad Bunny, Feid, Rauw Alejandro, Myke Towers, Eladio, Duki…",
        "badge": "LATAM",
        "accent": "#10B981",
        "artists": [
            "Bad Bunny",
            "Feid",
            "Rauw Alejandro",
            "Myke Towers",
            "Mora",
            "Eladio Carrion",
            "Jhayco",
            "Karol G",
            "Anuel AA",
            "Ozuna",
            "Daddy Yankee",
            "Don Omar",
            "Tainy",
            "Young Miko",
            "Bizarrap",
            "Duki",
            "Trueno",
            "Arcangel",
            "Peso Pluma",
            "Nicky Jam",
        ],
    },
    {
        "id": "uk-drill",
        "name": "UK Rap & Drill",
        "subtitle": "Central Cee, Dave, Stormzy, Skepta, Headie One, J Hus…",
        "badge": "UK",
        "accent": "#38BDF8",
        "artists": [
            "Central Cee",
            "Dave",
            "Stormzy",
            "Skepta",
            "Headie One",
            "AJ Tracey",
            "Fredo",
            "Aitch",
            "J Hus",
            "Little Simz",
            "Lancey Foux",
            "Nemzzz",
            "Digga D",
            "Knucks",
            "ArrDee",
            "Potter Payper",
        ],
    },
    {
        "id": "rnb-soul",
        "name": "R&B & Neo-Soul",
        "subtitle": "The Weeknd, Frank Ocean, SZA, Brent Faiyaz, Kali Uchis…",
        "badge": "R&B",
        "accent": "#A855F7",
        "artists": [
            "The Weeknd",
            "Frank Ocean",
            "SZA",
            "Brent Faiyaz",
            "Bryson Tiller",
            "Daniel Caesar",
            "Kali Uchis",
            "Summer Walker",
            "PARTYNEXTDOOR",
            "Giveon",
            "Steve Lacy",
            "Chris Brown",
            "Usher",
            "Bruno Mars",
            "Anderson .Paak",
            "Alicia Keys",
        ],
    },
    {
        "id": "pop-global",
        "name": "Hits & Electrónica",
        "subtitle": "Daft Punk, Fred again.., Billie Eilish, Dua Lipa, Tame Impala…",
        "badge": "GLOBAL",
        "accent": "#EC4899",
        "artists": [
            "Daft Punk",
            "Fred again..",
            "Billie Eilish",
            "Dua Lipa",
            "Tame Impala",
            "Arctic Monkeys",
            "Post Malone",
            "Doja Cat",
            "Ariana Grande",
            "Rihanna",
            "Gorillaz",
            "Calvin Harris",
            "Disclosure",
            "Kaytranada",
            "Coldplay",
            "Justin Bieber",
        ],
    },
]

CATEGORY_BY_ID: dict[str, dict[str, Any]] = {c["id"]: c for c in CATEGORIES}

# Pool curado para el Reto Diario (temas icónicos con preview muy reconocible desde el 1er segundo)
DAILY_SEED_ARTISTS: list[str] = [
    "Quevedo",
    "Bad Bunny",
    "Kendrick Lamar",
    "Travis Scott",
    "C. Tangana",
    "Rosalía",
    "Drake",
    "The Weeknd",
    "Feid",
    "Rauw Alejandro",
    "Kanye West",
    "Daft Punk",
    "Central Cee",
    "Rels B",
    "SZA",
    "Future",
    "Morad",
    "Saiko",
    "Billie Eilish",
    "Bizarrap",
    "Frank Ocean",
    "Myke Towers",
    "Dellafuente",
    "Eminem",
    "Tame Impala",
    "Eladio Carrion",
    "Duki",
    "Dua Lipa",
    "Playboi Carti",
    "Cruz Cafuné",
]


def _normalize_text(text: str) -> str:
    raw = (text or "").replace("\u00a0", " ").strip().lower()
    raw = unicodedata.normalize("NFKD", raw)
    raw = "".join(ch for ch in raw if not unicodedata.combining(ch))
    raw = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", raw)
    raw = re.sub(r"\b(feat\.?|ft\.?|with|remix|remastered|radio edit|version|live)\b.*", " ", raw)
    raw = re.sub(r"[^a-z0-9]+", " ", raw).strip()
    return raw


def _today_madrid_key() -> str:
    return datetime.now(MADRID_TZ).strftime("%Y-%m-%d")


async def _get_optional_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any] | None:
    if creds is None or not creds.credentials:
        return None
    try:
        payload = decode_access_token(creds.credentials)
        pool = get_db_pool()
        async with pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT id::text AS id, username, role FROM core.users WHERE id = $1::uuid",
                payload.get("sub"),
            )
        if not row:
            return None
        return {"sub": row["id"], "username": row["username"], "role": row["role"]}
    except Exception:
        return None


def _deezer_track_to_item(raw: dict[str, Any], fallback_artist: str = "") -> dict[str, Any] | None:
    preview = (raw.get("preview") or "").strip()
    if not preview:
        return None
    title = (raw.get("title_short") or raw.get("title") or "").strip()
    full_title = (raw.get("title") or title).strip()
    artist_obj = raw.get("artist") or {}
    artist_name = (artist_obj.get("name") or fallback_artist or "").strip()
    if not title or not artist_name:
        return None

    contributors = raw.get("contributors") or []
    artists_list: list[str] = []
    for c in contributors:
        name = (c.get("name") or "").strip()
        if name and name not in artists_list:
            artists_list.append(name)
    if artist_name not in artists_list:
        artists_list.insert(0, artist_name)

    album_obj = raw.get("album") or {}
    cover = (
        album_obj.get("cover_big")
        or album_obj.get("cover_medium")
        or album_obj.get("cover")
        or artist_obj.get("picture_big")
        or ""
    )

    dz_id = str(raw.get("id") or "")
    return {
        "id": f"dz:{dz_id}" if dz_id else f"dz:{_normalize_text(artist_name)}:{_normalize_text(title)}",
        "deezer_id": dz_id or None,
        "title": full_title,
        "short_title": title,
        "artist": artist_name,
        "artists": artists_list,
        "album": (album_obj.get("title") or "").strip(),
        "cover_url": cover,
        "preview_url": preview,
        "external_url": (raw.get("link") or "").strip(),
        "source": "deezer",
    }


async def _fetch_deezer_artist_tracks(
    client: httpx.AsyncClient,
    artist_name: str,
    limit: int = 15,
) -> list[dict[str, Any]]:
    cache_key = _normalize_text(artist_name)
    now = time.monotonic()
    cached = _ARTIST_TRACKS_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _ARTIST_TTL_SEC:
        return cached[1]

    tracks: list[dict[str, Any]] = []
    try:
        r = await client.get(
            f"{DEEZER_BASE}/search/artist",
            params={"q": artist_name, "limit": 5},
        )
        if r.status_code == 200:
            data = r.json().get("data") or []
            norm_target = _normalize_text(artist_name)
            chosen = None
            for cand in data:
                if _normalize_text(cand.get("name", "")) == norm_target:
                    chosen = cand
                    break
            if chosen is None and data:
                chosen = data[0]

            if chosen and chosen.get("id"):
                top_r = await client.get(
                    f"{DEEZER_BASE}/artist/{chosen['id']}/top",
                    params={"limit": max(limit, 15)},
                )
                if top_r.status_code == 200:
                    for raw in top_r.json().get("data") or []:
                        item = _deezer_track_to_item(raw, fallback_artist=chosen.get("name", artist_name))
                        if item:
                            tracks.append(item)

        if len(tracks) < 3:
            sr = await client.get(
                f"{DEEZER_BASE}/search",
                params={"q": f'artist:"{artist_name}"', "limit": 12},
            )
            if sr.status_code == 200:
                for raw in sr.json().get("data") or []:
                    item = _deezer_track_to_item(raw, fallback_artist=artist_name)
                    if item:
                        tracks.append(item)
    except Exception:
        return []

    deduped = _dedupe_tracks(tracks)
    if deduped:
        _ARTIST_TRACKS_CACHE[cache_key] = (now, deduped)
        if len(_ARTIST_TRACKS_CACHE) > 260:
            # Limpieza básica de caché antiguo
            oldest = sorted(_ARTIST_TRACKS_CACHE.items(), key=lambda kv: kv[1][0])[:60]
            for k, _ in oldest:
                _ARTIST_TRACKS_CACHE.pop(k, None)
    return deduped


async def _resolve_deezer_single_track(
    client: httpx.AsyncClient,
    title: str,
    artist: str,
) -> dict[str, Any] | None:
    clean_title = re.sub(r"\([^)]*\)|\[[^\]]*\]", "", title).strip() or title
    primary_artist = artist.split(",")[0].strip() if artist else ""
    queries = [
        f'track:"{clean_title}" artist:"{primary_artist}"' if primary_artist else clean_title,
        f"{clean_title} {primary_artist}".strip(),
    ]
    norm_title = _normalize_text(clean_title)
    norm_artist = _normalize_text(primary_artist)

    for q in queries:
        try:
            r = await client.get(f"{DEEZER_BASE}/search", params={"q": q, "limit": 6})
            if r.status_code != 200:
                continue
            rows = r.json().get("data") or []
            best: dict[str, Any] | None = None
            best_score = -1
            for raw in rows:
                item = _deezer_track_to_item(raw)
                if not item:
                    continue
                t_norm = _normalize_text(item["title"])
                a_norm = _normalize_text(item["artist"])
                score = 0
                if t_norm == norm_title:
                    score += 5
                elif norm_title and (norm_title in t_norm or t_norm in norm_title):
                    score += 3
                if norm_artist and (norm_artist in a_norm or a_norm in norm_artist):
                    score += 4
                if score > best_score:
                    best_score = score
                    best = item
            if best and best_score >= 3:
                return best
        except Exception:
            continue
    return None


def _dedupe_tracks(tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for t in tracks:
        key = f"{_normalize_text(t.get('artist', ''))}::{_normalize_text(t.get('short_title') or t.get('title', ''))}"
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(t)
    return out


def _build_suggestions(tracks: list[dict[str, Any]]) -> list[dict[str, str]]:
    seen: set[str] = set()
    out: list[dict[str, str]] = []
    for t in tracks:
        key = f"{_normalize_text(t['artist'])}::{_normalize_text(t['title'])}"
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                "id": t["id"],
                "title": t["title"],
                "artist": t["artist"],
                "cover_url": t.get("cover_url") or "",
            }
        )
    return out


def _extract_spotify_target(raw_url: str) -> tuple[str, str] | None:
    text = (raw_url or "").strip()
    if not text:
        return None
    # URI formato spotify:playlist:ID
    m_uri = re.search(r"spotify:(playlist|album|artist):([A-Za-z0-9]{10,40})", text)
    if m_uri:
        return m_uri.group(1), m_uri.group(2)
    # URL open.spotify.com/(intl-xx/)?(playlist|album|artist)/ID
    m_url = re.search(
        r"open\.spotify\.com/(?:intl-[a-z]{2}/)?(?:embed/)?(playlist|album|artist)/([A-Za-z0-9]{10,40})",
        text,
    )
    if m_url:
        return m_url.group(1), m_url.group(2)
    return None


async def _parse_spotify_public_url(
    client: httpx.AsyncClient,
    raw_url: str,
) -> dict[str, Any]:
    target = _extract_spotify_target(raw_url)
    # Resolver enlaces cortos spotify.link / sp.ti si hace falta
    if target is None and re.search(r"https?://(spotify\.link|sp\.ti)/", raw_url or ""):
        try:
            rr = await client.get(raw_url.strip(), follow_redirects=True)
            target = _extract_spotify_target(str(rr.url))
        except Exception:
            target = None

    if target is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Pega un enlace válido de playlist, álbum o artista público de Spotify (ej. https://open.spotify.com/playlist/...).",
        )

    kind, spotify_id = target
    cache_key = f"{kind}:{spotify_id}"
    now = time.monotonic()
    cached = _PLAYLIST_META_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _PLAYLIST_TTL_SEC:
        return cached[1]

    embed_url = f"https://open.spotify.com/embed/{kind}/{spotify_id}"
    try:
        resp = await client.get(embed_url, follow_redirects=True)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"No se pudo conectar con Spotify: {exc}",
        ) from exc

    if resp.status_code == 404:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No se encontró esa playlist en Spotify. Comprueba que sea pública.",
        )
    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Spotify devolvió HTTP {resp.status_code}. Asegúrate de que la playlist sea pública.",
        )

    html = resp.text
    m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.S)
    if not m:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="No se pudieron leer las canciones de esa playlist (comprueba que sea pública y no colaborativa privada).",
        )

    try:
        payload = json.loads(m.group(1))
        entity = (
            payload.get("props", {})
            .get("pageProps", {})
            .get("state", {})
            .get("data", {})
            .get("entity", {})
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Formato inesperado al leer la playlist de Spotify.",
        ) from exc

    raw_tracks = entity.get("trackList") or []
    if not raw_tracks:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Esta playlist no tiene canciones visibles (puede estar vacía o ser privada).",
        )

    cover_sources = (entity.get("coverArt") or {}).get("sources") or []
    playlist_cover = cover_sources[0].get("url", "") if cover_sources else ""
    playlist_name = (entity.get("name") or entity.get("title") or "Playlist de Spotify").strip()
    owner_name = (entity.get("subtitle") or "Spotify").strip()

    parsed_tracks: list[dict[str, Any]] = []
    artist_counts: dict[str, int] = {}
    artist_display: dict[str, str] = {}

    for idx, t in enumerate(raw_tracks):
        title = (t.get("title") or "").replace("\u00a0", " ").strip()
        subtitle = (t.get("subtitle") or "").replace("\u00a0", " ").strip()
        if not title:
            continue
        artists = [a.strip() for a in subtitle.split(",") if a.strip()]
        if not artists and kind == "artist":
            artists = [playlist_name]
        primary_artist = artists[0] if artists else owner_name
        audio_preview = (t.get("audioPreview") or {}).get("url") or ""
        uri = (t.get("uri") or "").strip()
        track_id = uri.split(":")[-1] if ":" in uri else f"sp-{spotify_id}-{idx}"
        external_url = f"https://open.spotify.com/track/{track_id}" if ":" in uri else raw_url.strip()

        parsed_tracks.append(
            {
                "id": f"sp:{track_id}",
                "title": title,
                "short_title": title,
                "artist": primary_artist,
                "artists": artists or [primary_artist],
                "album": playlist_name if kind == "album" else "",
                "cover_url": playlist_cover,
                "preview_url": audio_preview,
                "external_url": external_url,
                "source": "spotify",
            }
        )

        # Ponderar más al artista principal que a los featurings
        for pos, a in enumerate(artists[:3]):
            norm_a = _normalize_text(a)
            if not norm_a:
                continue
            artist_counts[norm_a] = artist_counts.get(norm_a, 0) + (2 if pos == 0 else 1)
            artist_display.setdefault(norm_a, a)

    ordered_artists = [
        artist_display[k]
        for k, _ in sorted(artist_counts.items(), key=lambda kv: kv[1], reverse=True)
    ]

    result = {
        "kind": kind,
        "id": spotify_id,
        "name": playlist_name,
        "owner": owner_name,
        "cover_url": playlist_cover,
        "source_url": f"https://open.spotify.com/{kind}/{spotify_id}",
        "tracks": parsed_tracks,
        "artists": ordered_artists,
    }
    _PLAYLIST_META_CACHE[cache_key] = (now, result)
    return result


class CategorySessionRequest(BaseModel):
    category_id: str = Field(min_length=1, max_length=64)
    count: int = Field(default=12, ge=3, le=30)
    exclude_ids: list[str] = Field(default_factory=list, max_length=200)


class SpotifySessionRequest(BaseModel):
    url: str = Field(min_length=8, max_length=512)
    source_mode: Literal["artists", "playlist"] = "artists"
    count: int = Field(default=12, ge=3, le=30)
    exclude_ids: list[str] = Field(default_factory=list, max_length=200)


class GameResultRequest(BaseModel):
    mode: Literal["daily", "category", "spotify"]
    category_id: str | None = Field(default=None, max_length=64)
    won: bool
    attempts: int = Field(ge=1, le=7)
    score: int = Field(ge=0, le=5000)
    guesses: list[str] = Field(default_factory=list, max_length=8)
    day_key: str | None = Field(default=None, max_length=16)


@router.get("/categories")
async def list_categories(user: dict[str, Any] | None = Depends(_get_optional_user)):
    day_key = _today_madrid_key()
    my_stats: dict[str, Any] | None = None
    daily_done = False

    if user:
        try:
            pool = get_db_pool()
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    """
                    SELECT total_points, games_played, games_won, current_streak, best_streak
                    FROM songpop.user_stats
                    WHERE user_id = $1::uuid
                    """,
                    user["sub"],
                )
                if row:
                    my_stats = dict(row)
                daily_row = await conn.fetchrow(
                    "SELECT won, attempts, score FROM songpop.daily_results WHERE day_key = $1 AND user_id = $2::uuid",
                    day_key,
                    user["sub"],
                )
                daily_done = daily_row is not None
        except Exception:
            pass

    return {
        "daily_date": day_key,
        "daily_completed": daily_done,
        "categories": [
            {
                "id": c["id"],
                "name": c["name"],
                "subtitle": c["subtitle"],
                "badge": c["badge"],
                "accent": c["accent"],
                "artist_count": len(c["artists"]),
            }
            for c in CATEGORIES
        ],
        "my_stats": my_stats,
    }


@router.post("/session/category")
async def create_category_session(payload: CategorySessionRequest):
    cat = CATEGORY_BY_ID.get(payload.category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Categoría no encontrada.")

    artists = list(cat["artists"])
    random.shuffle(artists)
    selected_artists = artists[: min(12, len(artists))]

    sem = asyncio.Semaphore(6)
    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=10.0) as client:
        async def _load(name: str):
            async with sem:
                return await _fetch_deezer_artist_tracks(client, name, limit=12)

        batches = await asyncio.gather(*(_load(a) for a in selected_artists))

    all_tracks = _dedupe_tracks([t for batch in batches for t in batch])
    if not all_tracks:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No se pudieron cargar previews de audio ahora mismo. Inténtalo de nuevo en unos segundos.",
        )

    exclude_set = set(payload.exclude_ids)
    eligible = [t for t in all_tracks if t["id"] not in exclude_set]
    if len(eligible) < payload.count:
        eligible = list(all_tracks)

    # Mezclar equilibrando artistas (máximo 2 canciones por artista en la misma tanda)
    random.shuffle(eligible)
    picked: list[dict[str, Any]] = []
    per_artist: dict[str, int] = {}
    for t in eligible:
        ak = _normalize_text(t["artist"])
        if per_artist.get(ak, 0) >= 2:
            continue
        per_artist[ak] = per_artist.get(ak, 0) + 1
        picked.append(t)
        if len(picked) >= payload.count:
            break
    if len(picked) < payload.count:
        for t in eligible:
            if t not in picked:
                picked.append(t)
                if len(picked) >= payload.count:
                    break

    return {
        "mode": "category",
        "category_id": cat["id"],
        "label": cat["name"],
        "tracks": picked,
        "suggestions": _build_suggestions(all_tracks),
    }


@router.post("/session/spotify")
async def create_spotify_session(payload: SpotifySessionRequest):
    sem = asyncio.Semaphore(6)
    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=12.0) as client:
        sp = await _parse_spotify_public_url(client, payload.url)
        playlist_tracks: list[dict[str, Any]] = sp["tracks"]
        playlist_artists: list[str] = sp["artists"]

        if payload.source_mode == "artists":
            # Modo por defecto: coge los artistas de la playlist y trae canciones de su catálogo real
            pool_artists = list(playlist_artists[:24])
            if len(pool_artists) > 12:
                # Mantener los top 4 más frecuentes + 8 aleatorios para variedad en cada ronda
                head = pool_artists[:4]
                tail = pool_artists[4:]
                random.shuffle(tail)
                chosen_artists = head + tail[:8]
            else:
                chosen_artists = pool_artists

            async def _load_artist(name: str):
                async with sem:
                    return await _fetch_deezer_artist_tracks(client, name, limit=15)

            batches = await asyncio.gather(*(_load_artist(a) for a in chosen_artists))
            artist_tracks = _dedupe_tracks([t for batch in batches for t in batch])
            # Mezclar también pistas con preview directo de la playlist como respaldo
            direct_sp = [t for t in playlist_tracks if t.get("preview_url")]
            all_tracks = _dedupe_tracks(artist_tracks + direct_sp)
        else:
            # Modo "Solo canciones de la playlist": usar sus temas exactos (y completar preview/cover con Deezer)
            candidates = list(playlist_tracks)
            random.shuffle(candidates)
            slice_for_round = candidates[: min(max(payload.count + 8, 18), len(candidates))]

            async def _enrich(sp_track: dict[str, Any]) -> dict[str, Any] | None:
                async with sem:
                    dz = await _resolve_deezer_single_track(client, sp_track["title"], sp_track["artist"])
                    if dz:
                        # Conservar el enlace de Spotify y la lista de artistas originales si conviene
                        return {
                            **dz,
                            "id": sp_track["id"],
                            "preview_url": sp_track.get("preview_url") or dz["preview_url"],
                            "external_url": sp_track.get("external_url") or dz["external_url"],
                            "artists": sp_track.get("artists") or dz["artists"],
                        }
                    if sp_track.get("preview_url"):
                        return sp_track
                    return None

            resolved = await asyncio.gather(*(_enrich(t) for t in slice_for_round))
            all_tracks = _dedupe_tracks([t for t in resolved if t is not None])

    if not all_tracks:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No se encontraron previews de audio reproducibles para esta playlist. Prueba con otra playlist pública o cambia a modo 'Temas de esos artistas'.",
        )

    exclude_set = set(payload.exclude_ids)
    eligible = [t for t in all_tracks if t["id"] not in exclude_set]
    if len(eligible) < min(payload.count, len(all_tracks)):
        eligible = list(all_tracks)

    random.shuffle(eligible)
    picked: list[dict[str, Any]] = []
    per_artist: dict[str, int] = {}
    max_per_artist = 2 if len(playlist_artists) >= 5 else 4
    for t in eligible:
        ak = _normalize_text(t["artist"])
        if per_artist.get(ak, 0) >= max_per_artist:
            continue
        per_artist[ak] = per_artist.get(ak, 0) + 1
        picked.append(t)
        if len(picked) >= payload.count:
            break
    if len(picked) < min(payload.count, len(eligible)):
        for t in eligible:
            if t not in picked:
                picked.append(t)
                if len(picked) >= payload.count:
                    break

    # Sugerencias: todas las pistas resueltas + nombres de las canciones de la playlist
    all_suggestions = _build_suggestions(all_tracks + playlist_tracks)

    return {
        "mode": "spotify",
        "source_mode": payload.source_mode,
        "label": sp["name"],
        "playlist": {
            "id": sp["id"],
            "kind": sp["kind"],
            "name": sp["name"],
            "owner": sp["owner"],
            "cover_url": sp["cover_url"],
            "source_url": sp["source_url"],
            "track_count": len(playlist_tracks),
            "artist_count": len(playlist_artists),
            "sample_artists": playlist_artists[:10],
        },
        "tracks": picked,
        "suggestions": all_suggestions,
    }


@router.get("/daily")
async def get_daily_challenge(user: dict[str, Any] | None = Depends(_get_optional_user)):
    day_key = _today_madrid_key()
    now = time.monotonic()

    cached = _DAILY_TRACK_CACHE.get(day_key)
    daily_payload: dict[str, Any] | None = None
    if cached and (now - cached[0]) < _DAILY_TTL_SEC:
        daily_payload = cached[1]

    if daily_payload is None:
        digest = int(hashlib.sha256(f"monchihub-songpop-daily-{day_key}".encode()).hexdigest(), 16)
        primary_idx = digest % len(DAILY_SEED_ARTISTS)
        # Probar artista principal del día y vecinos por si alguno no devuelve tracks
        candidate_artists = [
            DAILY_SEED_ARTISTS[(primary_idx + offset) % len(DAILY_SEED_ARTISTS)]
            for offset in range(6)
        ]

        async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=10.0) as client:
            batches = await asyncio.gather(
                *(_fetch_deezer_artist_tracks(client, a, limit=12) for a in candidate_artists)
            )

        chosen_track: dict[str, Any] | None = None
        for b_idx, batch in enumerate(batches):
            if batch:
                track_idx = (digest >> (4 + b_idx)) % min(len(batch), 8)
                chosen_track = batch[track_idx]
                break

        if chosen_track is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No se pudo preparar el Reto Diario ahora mismo. Inténtalo en unos segundos.",
            )

        suggestion_pool = _dedupe_tracks([t for batch in batches for t in batch])
        daily_payload = {
            "day_key": day_key,
            "track": chosen_track,
            "suggestions": _build_suggestions(suggestion_pool),
        }
        _DAILY_TRACK_CACHE[day_key] = (now, daily_payload)

    already_played = False
    my_result: dict[str, Any] | None = None
    if user:
        try:
            pool = get_db_pool()
            async with pool.acquire() as conn:
                row = await conn.fetchrow(
                    """
                    SELECT won, attempts, score, guesses_json, created_at
                    FROM songpop.daily_results
                    WHERE day_key = $1 AND user_id = $2::uuid
                    """,
                    day_key,
                    user["sub"],
                )
            if row:
                already_played = True
                raw_g = row["guesses_json"]
                parsed_g = json.loads(raw_g) if isinstance(raw_g, str) else (raw_g or [])
                my_result = {
                    "won": row["won"],
                    "attempts": row["attempts"],
                    "score": row["score"],
                    "guesses": parsed_g,
                }
        except Exception:
            pass

    return {
        **daily_payload,
        "already_played": already_played,
        "my_result": my_result,
    }


@router.get("/search")
async def search_tracks(q: str = Query(min_length=2, max_length=100)):
    query = q.strip()
    if len(query) < 2:
        return {"items": []}
    try:
        async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=6.0) as client:
            r = await client.get(f"{DEEZER_BASE}/search", params={"q": query, "limit": 12})
            if r.status_code != 200:
                return {"items": []}
            rows = r.json().get("data") or []
    except Exception:
        return {"items": []}

    items: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw in rows:
        title = (raw.get("title") or "").strip()
        artist = ((raw.get("artist") or {}).get("name") or "").strip()
        if not title or not artist:
            continue
        key = f"{_normalize_text(artist)}::{_normalize_text(title)}"
        if key in seen:
            continue
        seen.add(key)
        album = raw.get("album") or {}
        items.append(
            {
                "id": f"dz:{raw.get('id', key)}",
                "title": title,
                "artist": artist,
                "cover_url": album.get("cover_small") or album.get("cover_medium") or "",
            }
        )
        if len(items) >= 10:
            break
    return {"items": items}


@router.post("/result")
async def submit_result(
    payload: GameResultRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    day_key = payload.day_key or _today_madrid_key()
    user_id = user["sub"]
    username = user.get("username") or "usuario"

    try:
        pool = get_db_pool()
    except HTTPException:
        return {"saved": False, "stats": None}

    async with pool.acquire() as conn:
        daily_inserted = False
        if payload.mode == "daily":
            res = await conn.execute(
                """
                INSERT INTO songpop.daily_results (day_key, user_id, username, won, attempts, score, guesses_json)
                VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::jsonb)
                ON CONFLICT (day_key, user_id) DO NOTHING
                """,
                day_key,
                user_id,
                username,
                payload.won,
                payload.attempts,
                payload.score,
                json.dumps(payload.guesses),
            )
            daily_inserted = res.endswith("1")

        # En daily solo suma stats globales si es el primer intento oficial del día
        should_update_stats = payload.mode != "daily" or daily_inserted
        if should_update_stats:
            row = await conn.fetchrow(
                """
                INSERT INTO songpop.user_stats (
                    user_id, username, total_points, games_played, games_won, current_streak, best_streak, updated_at
                )
                VALUES (
                    $1::uuid, $2, $3, 1, $4, $5, $5, NOW()
                )
                ON CONFLICT (user_id) DO UPDATE SET
                    username = EXCLUDED.username,
                    total_points = songpop.user_stats.total_points + EXCLUDED.total_points,
                    games_played = songpop.user_stats.games_played + 1,
                    games_won = songpop.user_stats.games_won + EXCLUDED.games_won,
                    current_streak = CASE
                        WHEN EXCLUDED.games_won = 1 THEN songpop.user_stats.current_streak + 1
                        ELSE 0
                    END,
                    best_streak = GREATEST(
                        songpop.user_stats.best_streak,
                        CASE
                            WHEN EXCLUDED.games_won = 1 THEN songpop.user_stats.current_streak + 1
                            ELSE 0
                        END
                    ),
                    updated_at = NOW()
                RETURNING total_points, games_played, games_won, current_streak, best_streak
                """,
                user_id,
                username,
                payload.score if payload.won else 0,
                1 if payload.won else 0,
                1 if payload.won else 0,
            )
        else:
            row = await conn.fetchrow(
                """
                SELECT total_points, games_played, games_won, current_streak, best_streak
                FROM songpop.user_stats
                WHERE user_id = $1::uuid
                """,
                user_id,
            )

    return {
        "saved": True,
        "daily_recorded": daily_inserted,
        "stats": dict(row) if row else None,
    }


@router.get("/leaderboard")
async def get_leaderboard(user: dict[str, Any] | None = Depends(_get_optional_user)):
    day_key = _today_madrid_key()
    try:
        pool = get_db_pool()
    except HTTPException:
        return {"daily_date": day_key, "daily": [], "overall": [], "me": None}

    async with pool.acquire() as conn:
        daily_rows = await conn.fetch(
            """
            SELECT user_id::text AS user_id, username, won, attempts, score, created_at
            FROM songpop.daily_results
            WHERE day_key = $1
            ORDER BY won DESC, attempts ASC, score DESC, created_at ASC
            LIMIT 25
            """,
            day_key,
        )
        overall_rows = await conn.fetch(
            """
            SELECT user_id::text AS user_id, username, total_points, games_played, games_won, current_streak, best_streak
            FROM songpop.user_stats
            ORDER BY total_points DESC, best_streak DESC, games_won DESC
            LIMIT 25
            """
        )
        me_row = None
        if user:
            me_row = await conn.fetchrow(
                """
                SELECT user_id::text AS user_id, username, total_points, games_played, games_won, current_streak, best_streak
                FROM songpop.user_stats
                WHERE user_id = $1::uuid
                """,
                user["sub"],
            )

    return {
        "daily_date": day_key,
        "daily": [
            {
                "rank": idx + 1,
                "user_id": r["user_id"],
                "username": r["username"],
                "won": r["won"],
                "attempts": r["attempts"],
                "score": r["score"],
            }
            for idx, r in enumerate(daily_rows)
        ],
        "overall": [
            {
                "rank": idx + 1,
                "user_id": r["user_id"],
                "username": r["username"],
                "total_points": r["total_points"],
                "games_played": r["games_played"],
                "games_won": r["games_won"],
                "current_streak": r["current_streak"],
                "best_streak": r["best_streak"],
            }
            for idx, r in enumerate(overall_rows)
        ],
        "me": dict(me_row) if me_row else None,
    }
