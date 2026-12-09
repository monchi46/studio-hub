"""
Integración oficial con la cuenta de Spotify del usuario mediante spotipy (SpotifyOAuth)
adaptada para servidor web multiusuario (redirect callback o pegado de URL).
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import spotipy
from spotipy.cache_handler import CacheFileHandler
from spotipy.oauth2 import SpotifyOAuth

SPOTIFY_SCOPES = " ".join([
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-library-read",
])
LIKED_SONGS_ID = "__liked_songs__"


def resolve_credentials(client_id: str = "", client_secret: str = "") -> tuple[str, str]:
    cid = (client_id or os.environ.get("SPOTIPY_CLIENT_ID") or "").strip()
    csec = (client_secret or os.environ.get("SPOTIPY_CLIENT_SECRET") or "").strip()
    return cid, csec


def has_cached_session(cache_path: Path) -> bool:
    return cache_path.exists() and cache_path.is_file() and cache_path.stat().st_size > 0


def clear_spotify_session(cache_path: Path) -> None:
    if cache_path.exists():
        cache_path.unlink(missing_ok=True)


def build_oauth_manager(
    client_id: str,
    client_secret: str,
    cache_path: Path,
    redirect_uri: str,
    state: str | None = None,
) -> SpotifyOAuth:
    cid, csec = resolve_credentials(client_id, client_secret)
    if not cid or not csec:
        raise ValueError("Faltan credenciales de la API de Spotify (Client ID y Client Secret).")
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_handler = CacheFileHandler(cache_path=str(cache_path))
    return SpotifyOAuth(
        client_id=cid,
        client_secret=csec,
        redirect_uri=redirect_uri,
        state=state,
        scope=SPOTIFY_SCOPES,
        cache_handler=cache_handler,
        open_browser=False,
        show_dialog=False,
    )


def get_authorize_url(
    client_id: str,
    client_secret: str,
    cache_path: Path,
    redirect_uri: str,
    state: str | None = None,
) -> str:
    oauth = build_oauth_manager(client_id, client_secret, cache_path, redirect_uri, state=state)
    return oauth.get_authorize_url(state=state)


def exchange_code_or_url(
    client_id: str,
    client_secret: str,
    cache_path: Path,
    redirect_uri: str,
    code_or_url: str,
) -> spotipy.Spotify:
    raw = (code_or_url or "").strip()
    code = raw
    if "code=" in raw:
        parsed = urlparse(raw)
        qs = parse_qs(parsed.query)
        if qs.get("code"):
            code = qs["code"][0]
    oauth = build_oauth_manager(client_id, client_secret, cache_path, redirect_uri)
    oauth.get_access_token(code, as_dict=False, check_cache=False)
    return spotipy.Spotify(auth_manager=oauth)


def get_cached_spotify_client(
    client_id: str,
    client_secret: str,
    cache_path: Path,
    redirect_uri: str,
) -> spotipy.Spotify:
    oauth = build_oauth_manager(client_id, client_secret, cache_path, redirect_uri)
    token_info = oauth.validate_token(oauth.cache_handler.get_cached_token())
    if not token_info:
        raise RuntimeError("No hay sesión activa de Spotify.")
    return spotipy.Spotify(auth_manager=oauth)


def fetch_user_profile_and_playlists(sp: spotipy.Spotify) -> dict[str, Any]:
    user = sp.current_user() or {}
    display_name = str(user.get("display_name") or user.get("id") or "Usuario Spotify")

    saved_page = sp.current_user_saved_tracks(limit=1, offset=0) or {}
    liked_total = int(saved_page.get("total") or 0)

    items: list[dict[str, Any]] = [
        {
            "id": LIKED_SONGS_ID,
            "kind": "spotify_liked",
            "name": "Canciones que te gustan",
            "track_count": liked_total,
            "is_public": False,
            "is_collaborative": False,
            "owner": display_name,
            "url": "https://open.spotify.com/collection/tracks",
        }
    ]

    offset = 0
    limit = 50
    while True:
        page = sp.current_user_playlists(limit=limit, offset=offset) or {}
        raw_playlists = page.get("items") or []
        if not raw_playlists:
            break
        for pl in raw_playlists:
            if not pl or not pl.get("id"):
                continue
            tracks_meta = pl.get("tracks") or pl.get("items") or {}
            track_count = int(tracks_meta.get("total") or 0)
            ext_urls = pl.get("external_urls") or {}
            pl_url = str(ext_urls.get("spotify") or f"https://open.spotify.com/playlist/{pl['id']}")
            owner_obj = pl.get("owner") or {}
            items.append({
                "id": str(pl["id"]),
                "kind": "spotify_account_playlist",
                "name": str(pl.get("name") or "Playlist sin nombre"),
                "track_count": track_count,
                "is_public": bool(pl.get("public", False)),
                "is_collaborative": bool(pl.get("collaborative", False)),
                "owner": str(owner_obj.get("display_name") or owner_obj.get("id") or ""),
                "url": pl_url,
            })
        if not page.get("next"):
            break
        offset += limit

    return {
        "user_name": display_name,
        "user_id": str(user.get("id") or ""),
        "playlists": items,
    }


def _extract_track_entry(entry: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    if not entry or not isinstance(entry, dict):
        return None, "entrada vacía"
    track_obj = entry.get("track") or entry.get("item")
    if not track_obj or not isinstance(track_obj, dict):
        return None, "pista nula o no disponible"
    if track_obj.get("is_local"):
        name = str(track_obj.get("name") or "archivo local")
        return None, f"archivo local omitido ({name})"
    obj_type = str(track_obj.get("type") or "track").lower()
    if obj_type != "track":
        name = str(track_obj.get("name") or obj_type)
        return None, f"elemento no musical ({obj_type}: {name})"

    tid = track_obj.get("id")
    ext = (track_obj.get("external_urls") or {}).get("spotify")
    url = f"https://open.spotify.com/track/{tid}" if tid else (str(ext) if ext else None)
    if not url:
        return None, "sin URL de Spotify"

    name = str(track_obj.get("name") or "").strip() or "Sin título"
    artists_list = [
        str(a.get("name") or "").strip()
        for a in (track_obj.get("artists") or [])
        if isinstance(a, dict) and a.get("name")
    ]
    artist = ", ".join(artists_list) if artists_list else "Unknown Artist"
    dur_ms = int(track_obj.get("duration_ms") or 0)
    return {
        "id": str(tid or ""),
        "url": url,
        "artist": artist,
        "title": name,
        "query": f"{artist} - {name}".strip(" -"),
        "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
    }, None


def resolve_account_source_entries(
    sp: spotipy.Spotify,
    source_item: dict[str, Any],
    log_callback: Any | None = None,
) -> list[dict[str, Any]]:
    kind = str(source_item.get("kind") or "")
    value = str(source_item.get("value") or "")
    entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def _consume_batch(batch: list[dict[str, Any]]) -> None:
        for entry in batch:
            info, skip_reason = _extract_track_entry(entry)
            if info is None:
                if skip_reason and log_callback:
                    log_callback(f"  ⚠ Omitido en Spotify: {skip_reason}")
                continue
            dedup_key = info["id"] or info["url"]
            if dedup_key in seen_ids:
                continue
            seen_ids.add(dedup_key)
            entries.append(info)

    if kind == "spotify_liked" or value == LIKED_SONGS_ID:
        offset = 0
        limit = 50
        while True:
            page = sp.current_user_saved_tracks(limit=limit, offset=offset) or {}
            batch = page.get("items") or []
            if not batch:
                break
            _consume_batch(batch)
            if not page.get("next"):
                break
            offset += limit
        return entries

    playlist_id = value.rstrip("/").split("/")[-1].split("?")[0]
    offset = 0
    limit = 100
    while True:
        try:
            page = sp.playlist_items(playlist_id, limit=limit, offset=offset, additional_types=("track",)) or {}
        except Exception as exc:
            if "403" in str(exc):
                from app.apps.rekordbox.downloader import resolve_public_spotify_entries
                return resolve_public_spotify_entries(
                    f"https://open.spotify.com/playlist/{playlist_id}",
                    log_callback=log_callback,
                )
            raise
        batch = page.get("items") or []
        if not batch:
            break
        _consume_batch(batch)
        if not page.get("next"):
            break
        offset += limit
    return entries
