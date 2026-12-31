from __future__ import annotations

import asyncio
import hashlib
import json
import random
import re
import time
import unicodedata
from datetime import datetime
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
# Caché permanente en memoria para años de lanzamiento, productores y fotos de artistas
_ALBUM_YEAR_CACHE: dict[str, int | None] = {}
_PRODUCER_CREDITS_CACHE: dict[str, list[str]] = {}
_ARTIST_PROFILE_CACHE: dict[str, dict[str, Any]] = {}
_ARTIST_TTL_SEC = 600.0
_PLAYLIST_TTL_SEC = 480.0
_DAILY_TTL_SEC = 600.0

# IDs exactos de Deezer para evitar homónimos extranjeros y acelerar la carga
PINNED_DEEZER_ARTIST_IDS: dict[str, int] = {
    "gloosito": 109932252,
    "mda": 91025,
    "lilkovo": 69069992,
    "superreservao": 170532647,
    "yung naik": 56924862,
    "granuxi": 169890497,
    "cartier manson": 220537945,
    "yung brandy": 144929112,
    "8belial": 173960747,
    "disobey": 1433801,
    "yyy891": 141314832,
    "roomtrash6": 197046147,
    "cybernene": 159528882,
    "el bugg": 125987672,
    "d valentino": 12404886,
    "c mari": 115382932,
    "l0rna": 180882107,
    "metrika": 362768,
    "mvrk": 7378270,
    "rojuu": 12317948,
    "sticky m a": 7022547,
    "albany": 391466,
    "soto asa": 13020955,
    "juicy bae": 14951557,
    "john pollon": 73481502,
    "l haine": 64895882,
    "bon calso": 14896651,
    "clutchill": 55113012,
    "dafresito": 13349047,
    "slappy av": 131267452,
    "xiyo": 94248242,
    "baby pantera": 59466302,
    "el virtual": 15248775,
    "hoke": 13877079,
    "ergo pro": 15295877,
    "ill pekeno": 55819022,
    "israel b": 12382106,
    "rusowsky": 14547813,
    "ralphie choo": 79131832,
    "nusar3000": 154570411,
    "bb trickz": 209030007,
    "lablackie": 116608172,
    "barry b": 1764491,
    "parkineos": 129587632,
    "pimp flaco": 12349258,
    "kinder malo": 11098924,
    "grecas": 154376052,
    "d basto": 62889342,
    "chus santana": 9800766,
    "yung prado": 59396502,
    "orslok": 124980442,
    "abhir": 51111972,
    "tarchi": 117549332,
}

CATEGORIES: list[dict[str, Any]] = [
    {
        "id": "under-es",
        "name": "Under Español",
        "subtitle": "Gloosito, Mda, 8belial, Disobey, El Bugg, Lilkovo, superreservao, l0rna…",
        "badge": "UNDER ES",
        "accent": "#A855F7",
        "artists": [
            "Gloosito",
            "Mda",
            "8belial",
            "DISOBEY",
            "yyy891",
            "roomtrash6",
            "cybernene",
            "El Bugg",
            "D. Valentino",
            "C Marí",
            "l0rna",
            "Metrika",
            "MVRK",
            "Lilkovo",
            "superreservao",
            "Yung Naik",
            "Granuxi",
            "cartier manson",
            "Yung Brandy",
            "Rojuu",
            "Sticky M.A.",
            "Albany",
            "Soto Asa",
            "Juicy BAE",
            "John Pollõn",
            "L'haine",
            "Bon Calso",
            "Clutchill",
            "Dafresito",
            "Slappy Av",
            "Xiyo",
            "Baby Pantera",
            "El Virtual",
            "Hoke",
            "Ergo Pro",
            "Ill Pekeño",
            "Israel B",
            "Rusowsky",
            "Ralphie Choo",
            "Nusar3000",
            "bb trickz",
            "LaBlackie",
            "Barry B",
            "Parkineos",
            "Grecas",
            "D.Basto",
            "Chus Santana",
            "Yung Prado",
            "Abhir",
        ],
    },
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
            "La Pantera",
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
        "accent": "#EC4899",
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
        "accent": "#34D399",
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
    "Gloosito",
    "8belial",
    "Rusowsky",
]


def _normalize_text(text: str) -> str:
    raw = (text or "").replace("\u00a0", " ").strip().lower()
    raw = unicodedata.normalize("NFKD", raw)
    raw = "".join(ch for ch in raw if not unicodedata.combining(ch))
    raw = re.sub(r"\([^)]*\)|\[[^\]]*\]", " ", raw)
    raw = re.sub(r"\b(feat\.?|ft\.?|with|remix|remastered|radio edit|version|live)\b.*", " ", raw)
    raw = re.sub(r"[^a-z0-9]+", " ", raw).strip()
    return raw


def _parse_year(date_str: Any) -> int | None:
    if not date_str:
        return None
    m = re.match(r"^\s*(\d{4})", str(date_str))
    if not m:
        return None
    y = int(m.group(1))
    return y if 1950 <= y <= 2035 else None


def _today_madrid_key() -> str:
    return datetime.now(MADRID_TZ).strftime("%Y-%m-%d")


async def _deezer_get_json(
    client: httpx.AsyncClient,
    path: str,
    params: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Llamada segura a Deezer con reintento automático si salta límite de cuota (code 4)."""
    url = f"{DEEZER_BASE}{path}"
    for attempt in range(2):
        try:
            r = await client.get(url, params=params)
            if r.status_code != 200:
                return {}
            data = r.json()
            if isinstance(data, dict) and isinstance(data.get("error"), dict):
                if data["error"].get("code") == 4 and attempt == 0:
                    await asyncio.sleep(0.45)
                    continue
                return {}
            return data if isinstance(data, dict) else {}
        except Exception:
            if attempt == 0:
                await asyncio.sleep(0.2)
                continue
            return {}
    return {}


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


def _extract_featured_artists(title: str) -> list[str]:
    """Extrae colaboradores de expresiones como (feat. A, B & C), (ft. X), [with Y], (con Z)."""
    if not title:
        return []
    found: list[str] = []
    # Buscar dentro de paréntesis/corchetes o al final del título tras feat./ft./with/con
    patterns = [
        r"[\(\[]\s*(?:feat\.?|ft\.?|featuring|with|con)\s+([^\)\]]+)[\)\]]",
        r"\b(?:feat\.?|ft\.?|featuring)\s+([^\(\[\-–]+)$",
    ]
    for pat in patterns:
        for m in re.finditer(pat, title, flags=re.IGNORECASE):
            chunk = m.group(1).strip()
            for part in re.split(r"\s*(?:,|&|\bx\b|×|\by\b|/|\+)\s*", chunk, flags=re.IGNORECASE):
                cleaned = part.strip(" .-_")
                if len(cleaned) >= 2 and cleaned not in found:
                    found.append(cleaned)
    return found


def _deezer_track_to_item(
    raw: dict[str, Any],
    fallback_artist: str = "",
    fallback_album: dict[str, Any] | None = None,
    release_year: int | None = None,
) -> dict[str, Any] | None:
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
    seen_norm: set[str] = set()

    def _add_artist(name: str) -> None:
        cleaned = (name or "").strip()
        n = _normalize_text(cleaned)
        if cleaned and n and n not in seen_norm:
            seen_norm.add(n)
            artists_list.append(cleaned)

    _add_artist(artist_name)
    for c in contributors:
        _add_artist(c.get("name") or "")
    for feat in _extract_featured_artists(full_title):
        _add_artist(feat)

    album_obj = raw.get("album") or fallback_album or {}
    album_id = str(album_obj.get("id") or "")
    cover = (
        album_obj.get("cover_big")
        or album_obj.get("cover_medium")
        or album_obj.get("cover")
        or (fallback_album or {}).get("cover_big")
        or (fallback_album or {}).get("cover_medium")
        or artist_obj.get("picture_big")
        or ""
    )

    year = (
        release_year
        or _parse_year(raw.get("release_date"))
        or _parse_year(album_obj.get("release_date"))
        or (_ALBUM_YEAR_CACHE.get(album_id) if album_id else None)
    )
    if album_id and year is not None:
        _ALBUM_YEAR_CACHE[album_id] = year

    dz_id = str(raw.get("id") or "")
    return {
        "id": f"dz:{dz_id}" if dz_id else f"dz:{_normalize_text(artist_name)}:{_normalize_text(title)}",
        "deezer_id": dz_id or None,
        "album_id": album_id or None,
        "rank": int(raw.get("rank") or 0),
        "title": full_title,
        "short_title": title,
        "artist": artist_name,
        "artists": artists_list,
        "album": (album_obj.get("title") or (fallback_album or {}).get("title") or "").strip(),
        "release_year": year,
        "cover_url": cover,
        "preview_url": preview,
        "external_url": (raw.get("link") or "").strip(),
        "source": "deezer",
    }


async def _attach_release_years(
    client: httpx.AsyncClient,
    tracks: list[dict[str, Any]],
    sem: asyncio.Semaphore | None = None,
) -> None:
    """Completa release_year en tracks que todavía no lo tienen consultando /album/{id} con caché."""
    missing_album_ids: list[str] = []
    seen: set[str] = set()
    for t in tracks:
        if t.get("release_year") is not None:
            continue
        aid = t.get("album_id")
        if not aid:
            continue
        if aid in _ALBUM_YEAR_CACHE:
            t["release_year"] = _ALBUM_YEAR_CACHE[aid]
            continue
        if aid not in seen:
            seen.add(aid)
            missing_album_ids.append(aid)

    if not missing_album_ids:
        return

    local_sem = sem or asyncio.Semaphore(5)

    async def _fetch_album_year(aid: str) -> None:
        async with local_sem:
            data = await _deezer_get_json(client, f"/album/{aid}")
            yr = _parse_year(data.get("release_date"))
            _ALBUM_YEAR_CACHE[aid] = yr

    await asyncio.gather(*(_fetch_album_year(aid) for aid in missing_album_ids[:24]))

    for t in tracks:
        if t.get("release_year") is None and t.get("album_id"):
            t["release_year"] = _ALBUM_YEAR_CACHE.get(t["album_id"])


def _apply_difficulty_filter(
    tracks: list[dict[str, Any]],
    difficulty: Literal["hits", "normal", "ball_knowledge"],
) -> list[dict[str, Any]]:
    """Filtra por popularidad real (rank de Deezer): hits (más conocidos), normal (todo) o ball_knowledge (deep cuts)."""
    if not tracks or difficulty == "normal" or len(tracks) <= 2:
        return tracks
    ranked = sorted(tracks, key=lambda t: int(t.get("rank") or 0), reverse=True)
    if difficulty == "hits":
        keep = max(3, min(6, (len(ranked) + 1) // 2))
        return ranked[:keep]
    # ball_knowledge: descartar los hits más mainstream y quedarse con los menos conocidos / deep cuts
    drop_top = min(5, max(1, len(ranked) // 3))
    deep_cuts = ranked[drop_top:]
    return deep_cuts if len(deep_cuts) >= 2 else ranked[1:]


async def _fetch_deezer_artist_tracks(
    client: httpx.AsyncClient,
    artist_name: str,
    limit: int = 15,
    min_year: int | None = None,
    artist_id_override: int | None = None,
    difficulty: Literal["hits", "normal", "ball_knowledge"] = "normal",
) -> list[dict[str, Any]]:
    norm_key = _normalize_text(artist_name)
    cache_id = f"id:{artist_id_override}" if artist_id_override else norm_key
    cache_key = f"{cache_id}::y{min_year or 0}::d{difficulty}"
    now = time.monotonic()
    cached = _ARTIST_TRACKS_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _ARTIST_TTL_SEC:
        return cached[1]

    tracks: list[dict[str, Any]] = []
    artist_id: int | None = artist_id_override or PINNED_DEEZER_ARTIST_IDS.get(norm_key)
    display_name = artist_name

    try:
        if artist_id is None:
            data = await _deezer_get_json(client, "/search/artist", {"q": artist_name, "limit": 5})
            rows = data.get("data") or []
            chosen = None
            for cand in rows:
                if _normalize_text(cand.get("name", "")) == norm_key:
                    chosen = cand
                    break
            if chosen is None and rows:
                chosen = rows[0]
            if chosen and chosen.get("id"):
                artist_id = int(chosen["id"])
                display_name = chosen.get("name") or artist_name

        albums_data: list[dict[str, Any]] = []
        if artist_id is not None:
            top_limit = (
                max(limit, 35)
                if difficulty == "ball_knowledge"
                else (min(limit, 12) if difficulty == "hits" and min_year is None else max(limit, 20))
            )
            # Pedir /albums en paralelo si hay filtro de año o si es Ball Knowledge (para sacar deep cuts de discos)
            if min_year is not None or difficulty == "ball_knowledge":
                top_res, alb_res = await asyncio.gather(
                    _deezer_get_json(client, f"/artist/{artist_id}/top", {"limit": top_limit}),
                    _deezer_get_json(client, f"/artist/{artist_id}/albums", {"limit": 25}),
                )
                albums_data = alb_res.get("data") or []
            else:
                top_res = await _deezer_get_json(
                    client, f"/artist/{artist_id}/top", {"limit": top_limit}
                )

            for alb in albums_data:
                aid = str(alb.get("id") or "")
                yr = _parse_year(alb.get("release_date"))
                if aid and yr is not None:
                    _ALBUM_YEAR_CACHE[aid] = yr

            for raw in top_res.get("data") or []:
                item = _deezer_track_to_item(raw, fallback_artist=display_name)
                if item:
                    tracks.append(item)

            need_album_tracks = len(tracks) < 4 or difficulty == "ball_knowledge"
            if not need_album_tracks and min_year is not None:
                await _attach_release_years(client, tracks)
                recent_in_top = [
                    t for t in tracks if t.get("release_year") is not None and t["release_year"] >= min_year
                ]
                need_album_tracks = len(recent_in_top) < 4

            if need_album_tracks:
                if not albums_data:
                    alb_res = await _deezer_get_json(
                        client, f"/artist/{artist_id}/albums", {"limit": 15}
                    )
                    albums_data = alb_res.get("data") or []
                    for alb in albums_data:
                        aid = str(alb.get("id") or "")
                        yr = _parse_year(alb.get("release_date"))
                        if aid and yr is not None:
                            _ALBUM_YEAR_CACHE[aid] = yr

                eligible_albums = []
                for alb in albums_data:
                    yr = _parse_year(alb.get("release_date"))
                    if min_year is not None and (yr is None or yr < min_year):
                        continue
                    eligible_albums.append((yr or 0, alb))
                if difficulty == "ball_knowledge" and len(eligible_albums) > 3:
                    # En Ball Knowledge variar entre discos/EPs para encontrar cortes profundos
                    random.shuffle(eligible_albums)
                else:
                    eligible_albums.sort(key=lambda pair: pair[0], reverse=True)

                for yr, alb in eligible_albums[:3]:
                    alb_id = alb.get("id")
                    if not alb_id:
                        continue
                    tr_res = await _deezer_get_json(
                        client,
                        f"/album/{alb_id}/tracks",
                        {"limit": 12 if difficulty == "ball_knowledge" else 8},
                    )
                    for raw in tr_res.get("data") or []:
                        item = _deezer_track_to_item(
                            raw,
                            fallback_artist=display_name,
                            fallback_album=alb,
                            release_year=yr or None,
                        )
                        if item:
                            tracks.append(item)

        if len(tracks) < 2 and min_year is None:
            sr = await _deezer_get_json(
                client, "/search", {"q": f'artist:"{artist_name}"', "limit": 12}
            )
            for raw in sr.get("data") or []:
                item = _deezer_track_to_item(raw, fallback_artist=display_name)
                if item:
                    tracks.append(item)

        if min_year is not None and tracks:
            await _attach_release_years(client, tracks)
            tracks = [
                t for t in tracks if t.get("release_year") is not None and t["release_year"] >= min_year
            ]
    except Exception:
        return []

    deduped = _apply_difficulty_filter(_dedupe_tracks(tracks), difficulty)
    if deduped:
        _ARTIST_TRACKS_CACHE[cache_key] = (now, deduped)
        if len(_ARTIST_TRACKS_CACHE) > 420:
            oldest = sorted(_ARTIST_TRACKS_CACHE.items(), key=lambda kv: kv[1][0])[:80]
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
        data = await _deezer_get_json(client, "/search", {"q": q, "limit": 6})
        rows = data.get("data") or []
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


def _strip_internal_fields(tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{k: v for k, v in t.items() if k not in ("album_id", "rank")} for t in tracks]


def _build_suggestions(tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for t in tracks:
        key = f"{_normalize_text(t['artist'])}::{_normalize_text(t['title'])}"
        if key in seen:
            continue
        seen.add(key)
        artists_list = t.get("artists") or [t["artist"]]
        out.append(
            {
                "id": t["id"],
                "title": t["title"],
                "artist": t["artist"],
                "artists": artists_list,
                "cover_url": t.get("cover_url") or "",
            }
        )
    return out


def _pick_endless_batch(
    all_tracks: list[dict[str, Any]],
    exclude_ids: list[str],
    count: int,
    max_per_artist: int = 2,
) -> list[dict[str, Any]]:
    """Selecciona una tanda variada y garantiza rotación infinita (wrap-around sin repetir la última)."""
    if not all_tracks:
        return []
    exclude_set = set(exclude_ids)
    eligible = [t for t in all_tracks if t["id"] not in exclude_set]
    if not eligible:
        # Ya se jugaron todas las canciones de este pool -> reiniciar rotación evitando repetir las últimas 2
        recent = set(exclude_ids[-2:]) if len(all_tracks) > 2 else set(exclude_ids[-1:])
        eligible = [t for t in all_tracks if t["id"] not in recent] or list(all_tracks)
    elif len(eligible) < min(count, len(all_tracks)):
        # Priorizar las no jugadas y rellenar el resto con wrap-around
        rest = [t for t in all_tracks if t["id"] in exclude_set]
        random.shuffle(eligible)
        random.shuffle(rest)
        eligible = eligible + rest
    else:
        random.shuffle(eligible)

    picked: list[dict[str, Any]] = []
    per_artist: dict[str, int] = {}
    for t in eligible:
        ak = _normalize_text(t["artist"])
        if per_artist.get(ak, 0) >= max_per_artist:
            continue
        per_artist[ak] = per_artist.get(ak, 0) + 1
        picked.append(t)
        if len(picked) >= count:
            break
    if len(picked) < min(count, len(eligible)):
        for t in eligible:
            if t not in picked:
                picked.append(t)
                if len(picked) >= count:
                    break
    return picked


def _extract_spotify_target(raw_url: str) -> tuple[str, str] | None:
    text = (raw_url or "").strip()
    if not text:
        return None
    m_uri = re.search(r"spotify:(playlist|album|artist):([A-Za-z0-9]{10,40})", text)
    if m_uri:
        return m_uri.group(1), m_uri.group(2)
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
    album_release_year = _parse_year((entity.get("releaseDate") or {}).get("isoString"))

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
                "release_year": album_release_year if kind == "album" else None,
                "cover_url": playlist_cover,
                "preview_url": audio_preview,
                "external_url": external_url,
                "source": "spotify",
            }
        )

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


DifficultyMode = Literal["hits", "normal", "ball_knowledge"]


class CustomArtistInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    deezer_id: int | None = Field(default=None, ge=1)


class CategorySessionRequest(BaseModel):
    category_id: str = Field(min_length=1, max_length=64)
    count: int = Field(default=12, ge=3, le=30)
    exclude_ids: list[str] = Field(default_factory=list, max_length=250)
    min_year: int | None = Field(default=None, ge=1960, le=2035)
    difficulty: DifficultyMode = "normal"
    custom_artists: list[CustomArtistInput] | None = Field(default=None, max_length=220)


class SpotifySessionRequest(BaseModel):
    url: str = Field(min_length=8, max_length=512)
    source_mode: Literal["artists", "playlist"] = "artists"
    count: int = Field(default=12, ge=3, le=30)
    exclude_ids: list[str] = Field(default_factory=list, max_length=250)
    min_year: int | None = Field(default=None, ge=1960, le=2035)
    difficulty: DifficultyMode = "normal"


class ArtistsSessionRequest(BaseModel):
    artists: list[CustomArtistInput] = Field(min_length=1, max_length=15)
    count: int = Field(default=12, ge=3, le=30)
    exclude_ids: list[str] = Field(default_factory=list, max_length=250)
    min_year: int | None = Field(default=None, ge=1960, le=2035)
    difficulty: DifficultyMode = "normal"


class GameResultRequest(BaseModel):
    mode: Literal["daily", "category", "spotify", "artists"]
    category_id: str | None = Field(default=None, max_length=64)
    won: bool
    attempts: int = Field(ge=1, le=7)
    score: int = Field(ge=0, le=5000)
    guesses: list[str] = Field(default_factory=list, max_length=8)
    day_key: str | None = Field(default=None, max_length=16)


def _get_category_artist_names(category_id: str) -> tuple[str, list[str]]:
    if category_id == "mix-all":
        all_cat_artists: list[str] = []
        seen_a: set[str] = set()
        for c in CATEGORIES:
            for a in c["artists"]:
                na = _normalize_text(a)
                if na not in seen_a:
                    seen_a.add(na)
                    all_cat_artists.append(a)
        return "Mix Infinito (Todo)", all_cat_artists
    cat = CATEGORY_BY_ID.get(category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Categoría no encontrada.")
    return cat["name"], list(cat["artists"])


def _clean_artist_picture(url: str | None) -> str:
    val = (url or "").strip()
    if not val or "/artist//" in val:
        return ""
    return val


async def _resolve_artist_profile(
    client: httpx.AsyncClient,
    artist_name: str,
) -> dict[str, Any]:
    norm_key = _normalize_text(artist_name)
    cached = _ARTIST_PROFILE_CACHE.get(norm_key)
    if cached is not None:
        return {**cached, "name": artist_name}

    pinned_id = PINNED_DEEZER_ARTIST_IDS.get(norm_key)
    deezer_id: int | None = pinned_id
    picture_url = ""

    try:
        if pinned_id is not None:
            data = await _deezer_get_json(client, f"/artist/{pinned_id}")
            picture_url = _clean_artist_picture(
                data.get("picture_small") or data.get("picture_medium") or data.get("picture")
            )
        else:
            data = await _deezer_get_json(client, "/search/artist", {"q": artist_name, "limit": 4})
            rows = data.get("data") or []
            chosen = None
            for cand in rows:
                if _normalize_text(cand.get("name", "")) == norm_key:
                    chosen = cand
                    break
            if chosen is None and rows:
                chosen = rows[0]
            if chosen:
                if chosen.get("id"):
                    deezer_id = int(chosen["id"])
                picture_url = _clean_artist_picture(
                    chosen.get("picture_small")
                    or chosen.get("picture_medium")
                    or chosen.get("picture")
                )
    except Exception:
        pass

    profile = {
        "name": artist_name,
        "deezer_id": deezer_id,
        "picture_url": picture_url,
    }
    if deezer_id is not None or picture_url:
        _ARTIST_PROFILE_CACHE[norm_key] = profile
    return profile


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
                "artists": c["artists"],
            }
            for c in CATEGORIES
        ],
        "my_stats": my_stats,
    }


@router.get("/categories/{category_id}/artists")
async def list_category_artists(category_id: str):
    _, artist_names = _get_category_artist_names(category_id)
    sem = asyncio.Semaphore(10)
    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=10.0) as client:
        async def _load_profile(name: str):
            async with sem:
                return await _resolve_artist_profile(client, name)

        profiles = await asyncio.gather(*(_load_profile(a) for a in artist_names))

    return {
        "category_id": category_id,
        "artists": profiles,
    }


@router.post("/session/category")
async def create_category_session(payload: CategorySessionRequest):
    label, default_artists = _get_category_artist_names(payload.category_id)

    artist_entries: list[tuple[str, int | None]] = []
    if payload.custom_artists is not None:
        seen_custom: set[str] = set()
        for item in payload.custom_artists:
            clean_name = item.name.strip()
            if not clean_name:
                continue
            key = f"id:{item.deezer_id}" if item.deezer_id else _normalize_text(clean_name)
            if not key or key in seen_custom:
                continue
            seen_custom.add(key)
            artist_entries.append((clean_name, item.deezer_id))
        if not artist_entries:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selecciona al menos 1 artista para empezar la partida.",
            )
    else:
        artist_entries = [(name, None) for name in default_artists]

    random.shuffle(artist_entries)
    selected_artists = artist_entries[: min(12, len(artist_entries))]
    per_artist_fetch = 20 if len(selected_artists) <= 2 else (15 if len(selected_artists) <= 5 else 12)
    max_per_artist = 6 if len(selected_artists) == 1 else (4 if len(selected_artists) <= 4 else 2)

    sem = asyncio.Semaphore(5)
    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=14.0) as client:
        async def _load(entry: tuple[str, int | None]):
            name, aid = entry
            async with sem:
                return await _fetch_deezer_artist_tracks(
                    client,
                    name,
                    limit=per_artist_fetch,
                    min_year=payload.min_year,
                    artist_id_override=aid,
                    difficulty=payload.difficulty,
                )

        batches = await asyncio.gather(*(_load(a) for a in selected_artists))
        all_tracks = _dedupe_tracks([t for batch in batches for t in batch])

        # Si hay filtro estricto de año y salieron pocos temas, probamos una segunda tanda de artistas
        if payload.min_year is not None and len(all_tracks) < 6 and len(artist_entries) > len(selected_artists):
            extra_artists = artist_entries[len(selected_artists) : len(selected_artists) + 8]
            extra_batches = await asyncio.gather(*(_load(a) for a in extra_artists))
            all_tracks = _dedupe_tracks(all_tracks + [t for batch in extra_batches for t in batch])

        # Adjuntar release_year para mostrar el año al revelar (cuando no había min_year)
        if all_tracks and payload.min_year is None:
            picked_preview = _pick_endless_batch(
                all_tracks, payload.exclude_ids, payload.count, max_per_artist=max_per_artist
            )
            await _attach_release_years(client, picked_preview, sem=sem)
            picked = picked_preview
        else:
            picked = _pick_endless_batch(
                all_tracks, payload.exclude_ids, payload.count, max_per_artist=max_per_artist
            )

    if not all_tracks:
        if payload.min_year is not None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"No se encontraron temas de estos artistas a partir de {payload.min_year}. Prueba a bajar la fecha límite.",
            )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="No se pudieron cargar previews de audio ahora mismo. Inténtalo de nuevo en unos segundos.",
        )

    return {
        "mode": "category",
        "category_id": payload.category_id,
        "label": label,
        "min_year": payload.min_year,
        "difficulty": payload.difficulty,
        "tracks": _strip_internal_fields(picked),
        "suggestions": _build_suggestions(all_tracks),
    }


@router.post("/session/spotify")
async def create_spotify_session(payload: SpotifySessionRequest):
    sem = asyncio.Semaphore(5)
    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=14.0) as client:
        sp = await _parse_spotify_public_url(client, payload.url)
        playlist_tracks: list[dict[str, Any]] = sp["tracks"]
        playlist_artists: list[str] = sp["artists"]

        if payload.source_mode == "artists":
            pool_artists = list(playlist_artists[:28])
            if len(pool_artists) > 12:
                head = pool_artists[:4]
                tail = pool_artists[4:]
                random.shuffle(tail)
                chosen_artists = head + tail[:8]
            else:
                chosen_artists = pool_artists

            async def _load_artist(name: str):
                async with sem:
                    return await _fetch_deezer_artist_tracks(
                        client,
                        name,
                        limit=15,
                        min_year=payload.min_year,
                        difficulty=payload.difficulty,
                    )

            batches = await asyncio.gather(*(_load_artist(a) for a in chosen_artists))
            artist_tracks = _dedupe_tracks([t for batch in batches for t in batch])

            # Solo mezclar pistas directas de Spotify si es modo Normal y sin filtro estricto
            if payload.min_year is None and payload.difficulty == "normal":
                direct_sp = [t for t in playlist_tracks if t.get("preview_url")]
            else:
                direct_sp = []
            all_tracks = _dedupe_tracks(artist_tracks + direct_sp)
        else:
            candidates = list(playlist_tracks)
            random.shuffle(candidates)
            slice_limit = (
                32
                if (payload.min_year is not None or payload.difficulty != "normal")
                else max(payload.count + 8, 18)
            )
            slice_for_round = candidates[: min(slice_limit, len(candidates))]

            async def _enrich(sp_track: dict[str, Any]) -> dict[str, Any] | None:
                async with sem:
                    dz = await _resolve_deezer_single_track(client, sp_track["title"], sp_track["artist"])
                    if dz:
                        return {
                            **dz,
                            "id": sp_track["id"],
                            "preview_url": sp_track.get("preview_url") or dz["preview_url"],
                            "external_url": sp_track.get("external_url") or dz["external_url"],
                            "artists": sp_track.get("artists") or dz["artists"],
                            "release_year": dz.get("release_year") or sp_track.get("release_year"),
                        }
                    if sp_track.get("preview_url"):
                        return sp_track
                    return None

            resolved = await asyncio.gather(*(_enrich(t) for t in slice_for_round))
            all_tracks = _dedupe_tracks([t for t in resolved if t is not None])
            if all_tracks:
                await _attach_release_years(client, all_tracks, sem=sem)
            if payload.min_year is not None:
                all_tracks = [
                    t
                    for t in all_tracks
                    if t.get("release_year") is not None and t["release_year"] >= payload.min_year
                ]
            if payload.difficulty != "normal" and len(all_tracks) >= 6:
                ranked = sorted(all_tracks, key=lambda t: int(t.get("rank") or 0), reverse=True)
                mid = max(4, len(ranked) // 2)
                all_tracks = ranked[:mid] if payload.difficulty == "hits" else ranked[len(ranked) - mid :]

        if not all_tracks:
            if payload.min_year is not None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"No se encontraron canciones de esta selección a partir de {payload.min_year}. Prueba a bajar o quitar la fecha límite.",
                )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="No se encontraron previews de audio reproducibles para esta playlist. Prueba con otra playlist pública o cambia a modo 'Temas de sus artistas'.",
            )

        max_per_artist = 2 if len(playlist_artists) >= 5 else 4
        picked = _pick_endless_batch(
            all_tracks, payload.exclude_ids, payload.count, max_per_artist=max_per_artist
        )
        if payload.min_year is None and picked:
            await _attach_release_years(client, picked, sem=sem)

    all_suggestions = _build_suggestions(all_tracks + playlist_tracks)

    return {
        "mode": "spotify",
        "source_mode": payload.source_mode,
        "label": sp["name"],
        "min_year": payload.min_year,
        "difficulty": payload.difficulty,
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
        "tracks": _strip_internal_fields(picked),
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
            if chosen_track is not None:
                await _attach_release_years(client, [chosen_track])

        if chosen_track is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="No se pudo preparar el Reto Diario ahora mismo. Inténtalo en unos segundos.",
            )

        suggestion_pool = _dedupe_tracks([t for batch in batches for t in batch])
        daily_payload = {
            "day_key": day_key,
            "track": _strip_internal_fields([chosen_track])[0],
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


@router.post("/session/artists")
async def create_artists_session(payload: ArtistsSessionRequest):
    # Deduplicar artistas seleccionados preservando orden
    dedup_artists: list[CustomArtistInput] = []
    seen_a: set[str] = set()
    for a in payload.artists:
        clean_name = a.name.strip()
        key = f"id:{a.deezer_id}" if a.deezer_id else _normalize_text(clean_name)
        if not clean_name or not key or key in seen_a:
            continue
        seen_a.add(key)
        dedup_artists.append(CustomArtistInput(name=clean_name, deezer_id=a.deezer_id))

    if not dedup_artists:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selecciona al menos un artista para empezar.",
        )

    sem = asyncio.Semaphore(5)
    per_artist_limit = 25 if len(dedup_artists) == 1 else (18 if len(dedup_artists) <= 3 else 14)

    async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=14.0) as client:
        async def _load(a: CustomArtistInput):
            async with sem:
                return await _fetch_deezer_artist_tracks(
                    client,
                    a.name,
                    limit=per_artist_limit,
                    min_year=payload.min_year,
                    artist_id_override=a.deezer_id,
                    difficulty=payload.difficulty,
                )

        batches = await asyncio.gather(*(_load(a) for a in dedup_artists))
        all_tracks = _dedupe_tracks([t for batch in batches for t in batch])

        if not all_tracks:
            if payload.min_year is not None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"No se encontraron temas con preview desde {payload.min_year} para los artistas elegidos. Prueba a bajar la fecha límite.",
                )
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="No se encontraron previews reproducibles para los artistas seleccionados.",
            )

        max_per_artist = payload.count if len(dedup_artists) == 1 else (4 if len(dedup_artists) <= 3 else 2)
        picked = _pick_endless_batch(
            all_tracks, payload.exclude_ids, payload.count, max_per_artist=max_per_artist
        )
        if payload.min_year is None and picked:
            await _attach_release_years(client, picked, sem=sem)

    names = [a.name for a in dedup_artists]
    if len(names) == 1:
        label = names[0]
    elif len(names) == 2:
        label = f"{names[0]} & {names[1]}"
    else:
        label = f"{names[0]}, {names[1]} +{len(names) - 2}"

    return {
        "mode": "artists",
        "label": label,
        "min_year": payload.min_year,
        "difficulty": payload.difficulty,
        "selected_artists": [{"name": a.name, "deezer_id": a.deezer_id} for a in dedup_artists],
        "tracks": _strip_internal_fields(picked),
        "suggestions": _build_suggestions(all_tracks),
    }


def _walk_yt_video_renderers(obj: Any, out: list[tuple[str, str, str, str]]) -> None:
    if isinstance(obj, dict):
        vr = obj.get("videoRenderer")
        if isinstance(vr, dict):
            vid = vr.get("videoId")
            title = "".join(r.get("text", "") for r in (vr.get("title") or {}).get("runs") or [])
            owner = "".join(r.get("text", "") for r in (vr.get("ownerText") or {}).get("runs") or [])
            meta_snips = vr.get("detailedMetadataSnippets") or []
            snippet = ""
            if meta_snips and isinstance(meta_snips[0], dict):
                snippet = "".join(
                    r.get("text", "")
                    for r in (meta_snips[0].get("snippetText") or {}).get("runs") or []
                )
            if vid:
                out.append((vid, title, owner, snippet))
        for v in obj.values():
            _walk_yt_video_renderers(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _walk_yt_video_renderers(v, out)


def _extract_yt_description(obj: Any) -> str:
    if isinstance(obj, dict):
        for key in ("attributedDescriptionBodyText", "attributedDescription"):
            block = obj.get(key)
            if isinstance(block, dict) and block.get("content"):
                return str(block["content"])
        for v in obj.values():
            res = _extract_yt_description(v)
            if res:
                return res
    elif isinstance(obj, list):
        for v in obj:
            res = _extract_yt_description(v)
            if res:
                return res
    return ""


def _parse_producers_from_text(desc: str, vtitle: str, is_topic: bool) -> list[str]:
    prods: list[str] = []
    seen_norm: set[str] = set()

    def _add(name: str) -> None:
        cleaned = name.strip(" @.,;-()\r\n")
        if not (2 <= len(cleaned) <= 45) or cleaned.isdigit() or cleaned.lower().startswith("http"):
            return
        n = _normalize_text(cleaned)
        if n and n not in seen_norm:
            seen_norm.add(n)
            prods.append(cleaned)

    in_video_section = False
    for raw_ln in desc.splitlines():
        ln = raw_ln.strip()
        if not is_topic and re.match(
            r"^(?:video|videoclip|film|directed|director|visuals|c[áa]mara|edici[óo]n|producci[óo]n\s+audiovisual)\b",
            ln,
            re.I,
        ):
            in_video_section = True
            continue
        if in_video_section and not ln:
            in_video_section = False
            continue
        if in_video_section:
            continue

        pm = re.match(
            r"^(?:Music\s*Producer|Producer|Co-Producer|Productor(?:es)?(?:\s*musical(?:es)?)?|Produced\s*by|Producido\s*por|Prod\.?|Beat(?:maker)?(?:\s*by)?)\s*[:\-]\s*(.+)$",
            ln,
            re.I,
        )
        if pm:
            val = pm.group(1).strip()
            val = re.split(
                r"(?:https?://|\||•|\bmix\b|\bmaster\b|\bmezcla\b|\bvideo\b)",
                val,
                maxsplit=1,
                flags=re.I,
            )[0].strip(" .,;-")
            for p in re.split(r"\s*(?:,|&|\by\b|/|\+|×)\s*", val, flags=re.I):
                _add(p)

    if not prods:
        for src in (vtitle, desc[:450]):
            im = re.search(
                r"(?:\(\s*|\b)(?:prod\.?\s*(?:by)?|producido\s*por)\s*[:.]?\s*([^)\n\r\|•]{2,55})",
                src,
                re.I,
            )
            if im:
                val = im.group(1).strip(" .,;-)")
                for p in re.split(r"\s*(?:,|&|\by\b|/|\+)\s*", val, flags=re.I):
                    _add(p)
                if prods:
                    break
    return prods[:6]


@router.get("/credits")
async def get_track_credits(
    artist: str = Query(min_length=1, max_length=120),
    title: str = Query(min_length=1, max_length=160),
):
    """Obtiene los productores reales de una canción (YouTube Topic oficial + canal del artista) con caché."""
    clean_title = re.sub(r"\([^)]*\)|\[[^\]]*\]", "", title).strip() or title.strip()
    primary_artist = artist.split(",")[0].strip() or artist.strip()
    cache_key = f"{_normalize_text(primary_artist)}::{_normalize_text(clean_title)}"
    if cache_key in _PRODUCER_CREDITS_CACHE:
        return {"producers": _PRODUCER_CREDITS_CACHE[cache_key]}

    ctx = {"client": {"clientName": "WEB", "clientVersion": "2.20250101.00.00", "hl": "en", "gl": "US"}}
    na = _normalize_text(primary_artist)
    nt = _normalize_text(clean_title)
    producers: list[str] = []

    try:
        async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=8.0) as client:
            r = await client.post(
                "https://www.youtube.com/youtubei/v1/search",
                json={"context": ctx, "query": f"{primary_artist} {clean_title} audio"},
            )
            vids: list[tuple[str, str, str, str]] = []
            if r.status_code == 200:
                _walk_yt_video_renderers(r.json(), vids)

            if not any("provided to youtube" in s.lower() or "topic" in o.lower() for _, _, o, s in vids[:8]):
                r2 = await client.post(
                    "https://www.youtube.com/youtubei/v1/search",
                    json={"context": ctx, "query": f'"{clean_title}" "{primary_artist}" "Provided to YouTube"'},
                )
                if r2.status_code == 200:
                    _walk_yt_video_renderers(r2.json(), vids)

            scored: list[tuple[int, str, str, str]] = []
            seen: set[str] = set()
            for vid, vt, owner, snip in vids:
                if vid in seen:
                    continue
                seen.add(vid)
                vtl = vt.lower()
                if any(
                    bad in vtl
                    for bad in (
                        "remix ia",
                        "type beat",
                        "flp",
                        "karaoke",
                        "instrumental",
                        "cover",
                        "slowed",
                        "nightcore",
                        "reaction",
                        "live",
                        "en vivo",
                    )
                ):
                    continue
                no = _normalize_text(owner)
                nt_v = _normalize_text(vt)
                if nt and nt not in nt_v and not any(w in nt_v for w in nt.split() if len(w) >= 3):
                    continue
                score = 0
                if "provided to youtube" in snip.lower() or "topic" in owner.lower():
                    score += 10
                if na and (na in no or no in na):
                    score += 5
                if score == 0:
                    continue
                scored.append((score, vid, vt, owner))

            scored.sort(key=lambda x: x[0], reverse=True)
            for _, vid, vt, _owner in scored[:3]:
                nr = await client.post(
                    "https://www.youtube.com/youtubei/v1/next",
                    json={"context": ctx, "videoId": vid},
                )
                if nr.status_code != 200:
                    continue
                desc = _extract_yt_description(nr.json())
                is_topic = "Provided to YouTube" in desc or "Auto-generated by YouTube" in desc
                found = _parse_producers_from_text(desc, vt, is_topic)
                if found:
                    producers = found
                    break
    except Exception:
        producers = []

    if len(_PRODUCER_CREDITS_CACHE) > 800:
        _PRODUCER_CREDITS_CACHE.clear()
    _PRODUCER_CREDITS_CACHE[cache_key] = producers
    return {"producers": producers}


@router.get("/artists/search")
async def search_artists(q: str = Query(min_length=2, max_length=80)):
    query = q.strip()
    if len(query) < 2:
        return {"items": []}
    try:
        async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=6.0) as client:
            data = await _deezer_get_json(client, "/search/artist", {"q": query, "limit": 10})
            rows = data.get("data") or []
    except Exception:
        return {"items": []}

    items: list[dict[str, Any]] = []
    seen_ids: set[int] = set()
    for raw in rows:
        aid = raw.get("id")
        name = (raw.get("name") or "").strip()
        if not aid or not name or int(aid) in seen_ids:
            continue
        seen_ids.add(int(aid))
        items.append(
            {
                "deezer_id": int(aid),
                "name": name,
                "picture_url": raw.get("picture_medium") or raw.get("picture_small") or "",
                "nb_fan": int(raw.get("nb_fan") or 0),
            }
        )
        if len(items) >= 8:
            break
    return {"items": items}


@router.get("/search")
async def search_tracks(q: str = Query(min_length=2, max_length=100)):
    query = q.strip()
    if len(query) < 2:
        return {"items": []}
    try:
        async with httpx.AsyncClient(headers=HTTP_HEADERS, timeout=6.0) as client:
            data = await _deezer_get_json(client, "/search", {"q": query, "limit": 16})
            rows = data.get("data") or []
    except Exception:
        return {"items": []}

    items: list[dict[str, Any]] = []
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

        artists_list: list[str] = [artist]
        seen_a = {_normalize_text(artist)}
        for c in raw.get("contributors") or []:
            cname = (c.get("name") or "").strip()
            cn = _normalize_text(cname)
            if cname and cn and cn not in seen_a:
                seen_a.add(cn)
                artists_list.append(cname)
        for feat in _extract_featured_artists(title):
            fn = _normalize_text(feat)
            if fn and fn not in seen_a:
                seen_a.add(fn)
                artists_list.append(feat)

        album = raw.get("album") or {}
        items.append(
            {
                "id": f"dz:{raw.get('id', key)}",
                "title": title,
                "artist": artist,
                "artists": artists_list,
                "cover_url": album.get("cover_small") or album.get("cover_medium") or "",
            }
        )
        if len(items) >= 12:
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
