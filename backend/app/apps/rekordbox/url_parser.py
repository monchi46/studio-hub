"""
Validador y extractor de metadatos iniciales para URLs de Spotify y SoundCloud.

Soporta:
- Spotify: open.spotify.com (playlist, track, album, artist), spotify.link y URIs spotify:...
- SoundCloud: soundcloud.com/artista/cancion, soundcloud.com/artista/sets/playlist,
  m.soundcloud.com y enlaces cortos on.soundcloud.com/...
"""
from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import quote, urlparse
import urllib.request


_SPOTIFY_URI_RE = re.compile(r"^spotify:(playlist|track|album|artist):([A-Za-z0-9]+)$", re.IGNORECASE)


def _default_spotify_title(kind: str, sid: str) -> str:
    short = sid[:6]
    if kind == "track":
        return f"Canción ({short})"
    if kind == "album":
        return f"Álbum ({short})"
    if kind == "artist":
        return f"Artista ({short})"
    return f"Playlist ({short})"


def parse_spotify_url(raw_url: str, resolve_redirects: bool = True) -> dict[str, str] | None:
    """
    Analiza un enlace o URI de Spotify y devuelve su tipo ('playlist', 'track', 'album', 'artist'),
    su ID, URL canónica y título inicial. Devuelve None si no es un enlace de Spotify.
    """
    text = (raw_url or "").strip()
    if not text:
        return None

    m_uri = _SPOTIFY_URI_RE.match(text)
    if m_uri:
        kind = m_uri.group(1).lower()
        sid = m_uri.group(2)
        canonical = f"https://open.spotify.com/{kind}/{sid}"
        return {
            "platform": "spotify",
            "kind": kind,
            "id": sid,
            "url": canonical,
            "fallback_title": _default_spotify_title(kind, sid),
        }

    if not text.startswith(("http://", "https://")):
        if text.startswith(("open.spotify.com/", "spotify.link/", "spotify.app.link/")):
            text = "https://" + text
        else:
            return None

    parsed = urlparse(text)
    host = parsed.netloc.lower()
    if not any(h in host for h in ("spotify.com", "spotify.link", "spotify.app.link")):
        return None

    if resolve_redirects and ("spotify.link" in host or "spotify.app.link" in host):
        text = _resolve_short_redirect(text)
        parsed = urlparse(text)
        host = parsed.netloc.lower()

    parts = [p for p in parsed.path.split("/") if p]
    # Soporta /intl-es/playlist/<id> y /user/<username>/playlist/<id>
    cleaned_parts: list[str] = []
    idx = 0
    while idx < len(parts):
        seg = parts[idx]
        low = seg.lower()
        if low.startswith("intl-") or low == "embed":
            idx += 1
            continue
        if low == "user" and idx + 2 < len(parts):
            idx += 2
            continue
        cleaned_parts.append(seg)
        idx += 1

    if len(cleaned_parts) >= 2 and cleaned_parts[0].lower() in ("playlist", "track", "album", "artist"):
        kind = cleaned_parts[0].lower()
        sid = cleaned_parts[1].split("?")[0]
        canonical = f"https://open.spotify.com/{kind}/{sid}"
        return {
            "platform": "spotify",
            "kind": kind,
            "id": sid,
            "url": canonical,
            "fallback_title": _default_spotify_title(kind, sid),
        }

    sid = parts[-1].split("?")[0][:10] if parts else "link"
    return {
        "platform": "spotify",
        "kind": "playlist",
        "id": sid,
        "url": text,
        "fallback_title": f"Enlace Spotify ({sid})",
    }


def _resolve_short_redirect(url: str, timeout: float = 5.0) -> str:
    """Resuelve redirecciones de enlaces cortos (ej. on.soundcloud.com)."""
    try:
        req = urllib.request.Request(
            url,
            method="HEAD",
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PioneerUSBSync/2.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return str(resp.geturl() or url)
    except Exception:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PioneerUSBSync/2.0"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return str(resp.geturl() or url)
        except Exception:
            return url


def parse_soundcloud_url(raw_url: str, resolve_redirects: bool = True) -> dict[str, str] | None:
    """
    Analiza un enlace de SoundCloud (soundcloud.com, m.soundcloud.com, on.soundcloud.com)
    y determina si es un track individual o una playlist (/sets/).
    """
    text = (raw_url or "").strip()
    if not text:
        return None
    if not text.startswith(("http://", "https://")):
        if text.startswith(("soundcloud.com/", "m.soundcloud.com/", "on.soundcloud.com/", "www.soundcloud.com/")):
            text = "https://" + text
        else:
            return None

    parsed = urlparse(text)
    host = parsed.netloc.lower()
    if not any(h in host for h in ("soundcloud.com", "on.soundcloud.com")):
        return None

    resolved_url = text
    if resolve_redirects and "on.soundcloud.com" in host:
        resolved_url = _resolve_short_redirect(text)
        parsed = urlparse(resolved_url)
        host = parsed.netloc.lower()

    parts = [p for p in parsed.path.split("/") if p]
    norm_host = "soundcloud.com" if "soundcloud.com" in host else host
    clean_url = f"https://{norm_host}/" + "/".join(parts) if parts else resolved_url
    is_set = len(parts) >= 3 and parts[1].lower() in ("sets", "albums")
    is_profile_collection = len(parts) == 2 and parts[1].lower() in ("likes", "tracks", "reposts", "sets", "albums", "popular-tracks")

    if is_set:
        slug = parts[2].replace("-", " ").strip().title() or "Playlist SoundCloud"
        return {
            "platform": "soundcloud",
            "kind": "playlist",
            "id": "/".join(parts[:3]),
            "url": clean_url,
            "fallback_title": slug,
        }

    if is_profile_collection:
        artist_slug = parts[0].replace("-", " ").strip().title() or "SoundCloud"
        col_slug = parts[1].lower()
        label = "Likes" if col_slug == "likes" else col_slug.title()
        return {
            "platform": "soundcloud",
            "kind": "playlist",
            "id": "/".join(parts[:2]),
            "url": clean_url,
            "fallback_title": f"{artist_slug} ({label})",
        }

    if len(parts) >= 2:
        artist_slug = parts[0].replace("-", " ").strip()
        track_slug = parts[1].replace("-", " ").strip()
        fallback = f"{artist_slug} - {track_slug}".strip(" -") or "Track SoundCloud"
        return {
            "platform": "soundcloud",
            "kind": "track",
            "id": "/".join(parts[:2]),
            "url": clean_url,
            "fallback_title": fallback,
        }

    return {
        "platform": "soundcloud",
        "kind": "track",
        "id": parts[0] if parts else "sc",
        "url": clean_url,
        "fallback_title": "SoundCloud",
    }


def parse_youtube_url(raw_url: str) -> dict[str, str] | None:
    """Analiza un enlace de YouTube o YouTube Music (video, shorts o playlist)."""
    text = (raw_url or "").strip()
    if not text:
        return None
    if not text.startswith(("http://", "https://")):
        if text.startswith(("youtube.com/", "www.youtube.com/", "m.youtube.com/", "music.youtube.com/", "youtu.be/")):
            text = "https://" + text
        else:
            return None

    parsed = urlparse(text)
    host = parsed.netloc.lower()
    if not any(h in host for h in ("youtube.com", "youtu.be")):
        return None

    from urllib.parse import parse_qs
    qs = parse_qs(parsed.query)
    parts = [p for p in parsed.path.split("/") if p]

    vid = ""
    if "youtu.be" in host and parts:
        vid = parts[0]
    elif parts and parts[0] in ("shorts", "embed", "live") and len(parts) >= 2:
        vid = parts[1]
    elif qs.get("v"):
        vid = qs["v"][0]

    list_id = (qs.get("list") or [""])[0]
    if list_id and not vid:
        return {
            "platform": "youtube",
            "kind": "playlist",
            "id": list_id,
            "url": f"https://www.youtube.com/playlist?list={list_id}",
            "fallback_title": f"Playlist YouTube ({list_id[:8]})",
        }
    if vid:
        return {
            "platform": "youtube",
            "kind": "track",
            "id": vid,
            "url": f"https://www.youtube.com/watch?v={vid}",
            "fallback_title": f"YouTube ({vid})",
        }
    return None


def parse_media_url(raw_url: str, resolve_redirects: bool = True) -> dict[str, str] | None:
    """Detecta automáticamente si un enlace pertenece a Spotify, SoundCloud o YouTube."""
    sp = parse_spotify_url(raw_url, resolve_redirects=resolve_redirects)
    if sp is not None:
        return sp
    sc = parse_soundcloud_url(raw_url, resolve_redirects=resolve_redirects)
    if sc is not None:
        return sc
    return parse_youtube_url(raw_url)


def fetch_youtube_metadata(url: str) -> dict[str, Any]:
    """Obtiene título (y número de pistas si es playlist) de una URL de YouTube vía oEmbed/yt-dlp."""
    info_out: dict[str, Any] = {"title": None, "track_count": None, "kind": None}
    try:
        endpoint = f"https://www.youtube.com/oembed?format=json&url={quote(url, safe='')}"
        req = urllib.request.Request(
            endpoint,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) YTtoMP3/2.0"},
        )
        with urllib.request.urlopen(req, timeout=5.0) as resp:
            if resp.status == 200:
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
                t = str(payload.get("title") or "").strip()
                author = str(payload.get("author_name") or "").strip()
                if t:
                    info_out["title"] = f"{author} - {t}" if author and author.lower() not in t.lower() else t
                    info_out["kind"] = "track"
                    info_out["track_count"] = 1
                    return info_out
    except Exception:
        pass
    try:
        import yt_dlp
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True, "socket_timeout": 10}) as ydl:
            data = ydl.extract_info(url, download=False)
        if isinstance(data, dict):
            if data.get("_type") == "playlist" or "entries" in data:
                entries = [e for e in (data.get("entries") or []) if e]
                info_out["kind"] = "playlist"
                info_out["title"] = str(data.get("title") or "").strip() or None
                info_out["track_count"] = len(entries)
            else:
                info_out["kind"] = "track"
                info_out["title"] = str(data.get("title") or "").strip() or None
                info_out["track_count"] = 1
    except Exception:
        pass
    return info_out


def fetch_soundcloud_metadata(url: str) -> dict[str, Any]:
    """
    Obtiene título real (y número de canciones si es playlist) de una URL de SoundCloud
    usando yt-dlp (extract_flat) con respaldo oEmbed.
    """
    info_out: dict[str, Any] = {"title": None, "track_count": None, "kind": None}
    try:
        import yt_dlp

        ydl_opts = {
            "quiet": True,
            "no_warnings": True,
            "extract_flat": True,
            "skip_download": True,
            "socket_timeout": 10,
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            data = ydl.extract_info(url, download=False)
        if isinstance(data, dict):
            if data.get("_type") == "playlist" or "entries" in data:
                entries = [e for e in (data.get("entries") or []) if e]
                info_out["kind"] = "playlist"
                info_out["title"] = str(data.get("title") or "").strip() or None
                info_out["track_count"] = len(entries)
            else:
                info_out["kind"] = "track"
                title = str(data.get("title") or "").strip()
                uploader = str(data.get("uploader") or "").strip()
                if title and uploader and uploader.lower() not in title.lower():
                    info_out["title"] = f"{uploader} - {title}"
                else:
                    info_out["title"] = title or None
            if info_out["title"]:
                return info_out
    except Exception:
        pass

    try:
        endpoint = f"https://soundcloud.com/oembed?format=json&url={quote(url, safe='')}"
        req = urllib.request.Request(
            endpoint,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PioneerUSBSync/2.0"},
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if resp.status == 200:
                payload = json.loads(resp.read().decode("utf-8", errors="replace"))
                t = str(payload.get("title") or "").strip()
                if t:
                    info_out["title"] = t
    except Exception:
        pass
    return info_out
