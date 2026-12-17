from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from typing import Any, Callable
from urllib.parse import quote
import urllib.request

from mutagen import File as MutagenFile

from src.core.metadata_cleaner import clean_artist_title, clean_file_tags, strip_spotdl_marker
from src.core.url_parser import parse_spotify_url

SUPPORTED_EXTENSIONS = {".mp3", ".wav", ".aiff", ".aif", ".flac", ".m4a"}
YTDLP_CLIENTS = ["visionos", "ios_producer", "tv_downgraded", "tv_samsung", "web_safari", "android_vr"]
MIN_VALID_AUDIO_BYTES = 100 * 1024
MAX_DOWNLOAD_WORKERS = 4
_MARKER_RE = re.compile(r"\s*\[(?:sp|sc|yt)-[^\]]+\]$", re.IGNORECASE)
_SSL_ENV_READY = False


@dataclass
class DownloadQuality:
    duration_tolerance_sec: float = 15.0
    clean_metadata: bool = True
    allow_soundcloud_fallback: bool = True
    quality_mode: str = "direct"  # "direct" | "prefer_320"


class _DownloadCancelled(Exception):
    pass


def strip_track_markers(stem: str) -> str:
    return _MARKER_RE.sub("", strip_spotdl_marker(stem)).strip()


def sanitize_filename_stem(stem: str, max_len: int = 96) -> str:
    forbidden = set(r'\/:*?"<>|')
    norm = (stem or "").replace("\xa0", " ").replace("\u200b", "")
    cleaned = "".join((" " if c in "\t\r\n" else c) for c in norm if c not in forbidden and ord(c) >= 32)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip().rstrip(".")
    return (cleaned[:max_len].rstrip(" .") or "Track")


def _build_track_stem(artist: str, title: str, max_len: int = 96) -> str:
    a, t = clean_artist_title(artist, title)
    if not a or a.lower() in ("unknown artist", "youtube", "spotify"):
        return sanitize_filename_stem(t or title or "Track", max_len=max_len)
    if t.lower().startswith(a.lower() + " - "):
        return sanitize_filename_stem(t, max_len=max_len)
    return sanitize_filename_stem(f"{a} - {t}", max_len=max_len)


def _ensure_env() -> None:
    global _SSL_ENV_READY
    if _SSL_ENV_READY:
        return
    try:
        import certifi
        ca = certifi.where()
        if Path(ca).is_file():
            os.environ.setdefault("CURL_CA_BUNDLE", ca)
            os.environ.setdefault("SSL_CERT_FILE", ca)
            os.environ.setdefault("REQUESTS_CA_BUNDLE", ca)
    except Exception:
        pass
    py_bin = str(Path(sys.executable).parent)
    cur_path = os.environ.get("PATH", "")
    if py_bin and py_bin not in cur_path.split(os.pathsep):
        os.environ["PATH"] = f"{py_bin}{os.pathsep}{cur_path}" if cur_path else py_bin
    _SSL_ENV_READY = True


def _safe_log(cb: Callable[[str], None] | None, msg: str) -> None:
    if not cb:
        return
    try:
        cb(msg)
    except UnicodeEncodeError:
        try:
            cb(msg.encode("ascii", errors="replace").decode("ascii"))
        except Exception:
            pass
    except Exception:
        pass


def _classify_error(text: str) -> str:
    low = (text or "").lower()
    if "cancel" in low:
        return "Cancelado por el usuario."
    if any(t in low for t in ("sign in to confirm", "not a bot", "403 forbidden", "http error 403")):
        return "YouTube bloqueó esta pista temporalmente. Reintenta en unos minutos."
    if "drm" in low:
        return "Protegida con DRM en SoundCloud."
    if "429" in low or "too many requests" in low:
        return "Demasiadas peticiones seguidas (429). Espera unos minutos."
    if "timeout" in low or "timed out" in low:
        return "Tiempo de espera agotado."
    if any(t in low for t in ("video unavailable", "this video is not available", "private video")):
        return "El vídeo o pista no está disponible o es privado."
    if "30s" in low or "30 s" in low:
        return "Solo adelanto de 30 s en SoundCloud (Go+)."
    return (text or "No se pudo descargar.").strip()[:180]


def _is_retryable_client_error(text: str) -> bool:
    low = (text or "").lower()
    return any(
        t in low
        for t in (
            "not a bot", "sign in to confirm", "403", "requested format is not available",
            "no player url available", "page needs to be reloaded", "new_player_ytcfg",
        )
    )


def _audio_files_in(folder: Path) -> list[Path]:
    if not folder.exists():
        return []
    return sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS)


def probe_audio_duration(file_path: Path) -> float | None:
    try:
        meta = MutagenFile(file_path)
        if meta and getattr(meta, "info", None):
            return float(getattr(meta.info, "length", 0.0) or 0.0) or None
    except Exception:
        pass
    return None


def _apply_tags_and_cover(file_path: Path, artist: str, title: str, cover_url: str | None = None) -> None:
    if not file_path.exists():
        return
    cover_bytes: bytes | None = None
    if cover_url:
        try:
            req = urllib.request.Request(cover_url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                if resp.status == 200:
                    cover_bytes = resp.read()
        except Exception:
            pass
    ext = file_path.suffix.lower()
    try:
        if ext == ".mp3":
            from mutagen.id3 import APIC, ID3, ID3NoHeaderError, TIT2, TPE1
            try:
                tags = ID3(str(file_path))
            except ID3NoHeaderError:
                tags = ID3()
            tags.delall("TIT2")
            tags.delall("TPE1")
            tags.add(TIT2(encoding=3, text=[title]))
            tags.add(TPE1(encoding=3, text=[artist]))
            if cover_bytes and not tags.getall("APIC"):
                tags.add(APIC(encoding=3, mime="image/jpeg", type=3, desc="Cover", data=cover_bytes))
            tags.save(str(file_path))
        elif ext == ".m4a":
            from mutagen.mp4 import MP4, MP4Cover
            mp4 = MP4(str(file_path))
            if mp4.tags is None:
                mp4.add_tags()
            assert mp4.tags is not None
            mp4.tags["\xa9nam"] = [title]
            mp4.tags["\xa9ART"] = [artist]
            if cover_bytes and not mp4.tags.get("covr"):
                mp4.tags["covr"] = [MP4Cover(cover_bytes, imageformat=MP4Cover.FORMAT_JPEG)]
            mp4.save()
        elif ext == ".flac":
            from mutagen.flac import FLAC, Picture
            fl = FLAC(str(file_path))
            fl["title"] = [title]
            fl["artist"] = [artist]
            if cover_bytes and not fl.pictures:
                pic = Picture()
                pic.type = 3
                pic.mime = "image/jpeg"
                pic.data = cover_bytes
                fl.add_picture(pic)
            fl.save()
    except Exception:
        pass


def _make_postprocessors(fmt: str, mp3_bitrate: str) -> list[dict[str, Any]]:
    pps: list[dict[str, Any]] = []
    if fmt == "m4a":
        pps.append({"key": "FFmpegExtractAudio", "preferredcodec": "m4a"})
    elif fmt in ("mp3", "flac", "wav"):
        br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
        pps.append({
            "key": "FFmpegExtractAudio",
            "preferredcodec": fmt,
            **({"preferredquality": br_num} if fmt == "mp3" else {}),
        })
    if fmt in ("mp3", "m4a", "flac"):
        pps.append({"key": "EmbedThumbnail"})
    return pps


def _base_ydl_opts(out_tmpl: str, fmt: str, mp3_bitrate: str, cancel_event: threading.Event | None) -> dict[str, Any]:
    opts: dict[str, Any] = {
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": out_tmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "writethumbnail": fmt in ("mp3", "m4a", "flac"),
        "socket_timeout": 15,
        "retries": 1,
        "keepvideo": False,
        "postprocessors": _make_postprocessors(fmt, mp3_bitrate),
    }
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
    if cancel_event is not None:
        def _hook(_d: dict[str, Any]) -> None:
            if cancel_event.is_set():
                raise _DownloadCancelled("Cancelado por el usuario.")
        opts["progress_hooks"] = [_hook]
    return opts


def _ytdlp_download_with_clients(
    url: str,
    base_opts: dict[str, Any],
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
) -> tuple[bool, str]:
    import yt_dlp

    last_err = ""
    for client in YTDLP_CLIENTS:
        if cancel_event and cancel_event.is_set():
            return False, "Cancelado por el usuario."
        opts = dict(base_opts)
        opts["extractor_args"] = {"youtube": {"player_client": [client]}}
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([url])
            return True, ""
        except _DownloadCancelled:
            return False, "Cancelado por el usuario."
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            if not _is_retryable_client_error(last_err):
                break
            log_callback(f"  Cliente {client} bloqueado; probando siguiente...")
    return False, last_err


# =============================================================================
# SPOTIFY METADATA (oEmbed + spotapi + embed __NEXT_DATA__)
# =============================================================================
_SPOTIFY_CLOCK_OFFSET: float | None = None
_SPOTAPI_TOTP_PATCHED = False


def _sync_spotapi_clock(force: bool = False) -> None:
    """Sincroniza el TOTP de spotapi con el reloj del servidor de Spotify (evita HTTP 400 por desfase horario)."""
    global _SPOTIFY_CLOCK_OFFSET, _SPOTAPI_TOTP_PATCHED
    import time as _time

    if force or _SPOTIFY_CLOCK_OFFSET is None:
        try:
            req = urllib.request.Request(
                "https://open.spotify.com/api/server-time",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=4.0) as resp:
                srv = float(json.loads(resp.read().decode("utf-8", errors="replace")).get("serverTime") or 0)
            if srv > 1_000_000_000:
                _SPOTIFY_CLOCK_OFFSET = srv - _time.time()
        except Exception:
            if _SPOTIFY_CLOCK_OFFSET is None:
                _SPOTIFY_CLOCK_OFFSET = 0.0

    if not _SPOTAPI_TOTP_PATCHED:
        try:
            import spotapi._protocol.totp as _totp_mod
            _orig_gen = _totp_mod.generate_totp

            def _synced_gen(secret_bytes: bytes, *, timestamp: float | None = None, step: int = 30, digits: int = 6) -> str:
                ts = (_time.time() + (_SPOTIFY_CLOCK_OFFSET or 0.0)) if timestamp is None else timestamp
                return _orig_gen(secret_bytes, timestamp=ts, step=step, digits=digits)

            _totp_mod.generate_totp = _synced_gen
            _SPOTAPI_TOTP_PATCHED = True
        except Exception:
            pass


def fetch_spotify_metadata(url: str, timeout: float = 5.0) -> dict[str, Any]:
    _ensure_env()
    parsed = parse_spotify_url(url, resolve_redirects=True)
    title: str | None = None
    try:
        ep = f"https://open.spotify.com/oembed?url={quote(parsed['url'] if parsed else url, safe='')}"
        req = urllib.request.Request(ep, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            if resp.status == 200:
                title = str(json.loads(resp.read().decode("utf-8", errors="replace")).get("title") or "").strip() or None
    except Exception:
        pass
    if not parsed:
        return {"title": title, "track_count": None}
    kind, sid = parsed["kind"], parsed["id"]
    if kind == "track":
        return {"title": title, "track_count": 1}
    if kind == "playlist":
        try:
            import spotapi
            _sync_spotapi_clock()
            with spotapi.SyncCatalogue() as cat:
                pl = cat.get_playlist(sid)
            title = title or str(getattr(pl, "name", "") or "").strip() or None
            tot = getattr(pl, "total_count", None)
            if isinstance(tot, int) and tot > 0:
                return {"title": title, "track_count": tot}
        except Exception:
            pass
    try:
        req = urllib.request.Request(f"https://open.spotify.com/embed/{kind}/{sid}", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            html = resp.read().decode("utf-8", errors="replace")
        m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html)
        if m:
            entity = json.loads(m.group(1))["props"]["pageProps"]["state"]["data"]["entity"]
            title = title or str(entity.get("name") or entity.get("title") or "").strip() or None
            tlist = [it for it in (entity.get("trackList") or []) if isinstance(it, dict) and it.get("isPlayable") is not False]
            return {"title": title, "track_count": len(tlist) or None}
    except Exception:
        pass
    return {"title": title, "track_count": None}


def resolve_public_spotify_entries(url: str, log_callback: Callable[[str], None] | None = None) -> list[dict[str, Any]]:
    _ensure_env()
    parsed = parse_spotify_url(url, resolve_redirects=True)
    if not parsed or parsed["kind"] not in ("playlist", "album", "track"):
        return []
    kind, sid = parsed["kind"], parsed["id"]

    if kind == "playlist":
        for attempt in range(2):
            try:
                import spotapi
                _sync_spotapi_clock(force=(attempt > 0))
                entries: list[dict[str, Any]] = []
                seen: set[str] = set()
                with spotapi.SyncCatalogue() as cat:
                    for batch in cat.get_playlist_tracks(sid, limit=100):
                        for tr in batch:
                            tid = str(getattr(tr, "id", "") or "").strip()
                            if not tid:
                                uri = str(getattr(tr, "uri", "") or "")
                                tid = uri.split(":")[-1] if uri.startswith("spotify:track:") else ""
                            if not tid or tid in seen:
                                continue
                            seen.add(tid)
                            title = str(getattr(tr, "name", "") or "").strip() or "Sin título"
                            arts_obj = getattr(tr, "artists", None)
                            art_items = getattr(arts_obj, "items", None) or []
                            artists = [
                                str(getattr(getattr(a, "profile", None), "name", "") or "").strip()
                                for a in art_items
                            ]
                            artist = ", ".join(a for a in artists if a) or "Unknown Artist"
                            dur_obj = getattr(tr, "duration", None) or getattr(tr, "track_duration", None)
                            dur_ms = int(getattr(dur_obj, "total_milliseconds", 0) or 0)
                            alb = getattr(tr, "album_of_track", None)
                            cov_sources = getattr(getattr(alb, "cover_art", None), "sources", None) or []
                            cover_url = next((str(getattr(s, "url", "")) for s in cov_sources if getattr(s, "url", None)), None)
                            entries.append({
                                "id": tid, "url": f"https://open.spotify.com/track/{tid}",
                                "artist": artist, "title": title,
                                "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
                                "cover_url": cover_url,
                            })
                if entries:
                    if log_callback and len(entries) > 100:
                        log_callback(f"  Playlist completa leída: {len(entries)} canciones (sin límite de 100).")
                    return entries
                break
            except Exception as exc:  # noqa: BLE001
                if attempt == 0 and "400" in str(exc):
                    continue
                if log_callback:
                    log_callback(f"  Aviso: paginación completa falló ({exc}); usando lectura básica (máx. 100).")
                break

    try:
        req = urllib.request.Request(f"https://open.spotify.com/embed/{kind}/{sid}", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=12.0) as resp:
            html = resp.read().decode("utf-8", errors="replace")
        m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html)
        if not m:
            return []
        entity = json.loads(m.group(1))["props"]["pageProps"]["state"]["data"]["entity"]
    except Exception:
        return []

    cov_sources = ((entity.get("coverArt") or {}).get("sources")) or []
    entity_cover = next((str(s["url"]) for s in cov_sources if isinstance(s, dict) and s.get("url")), None)

    if kind == "track":
        title = str(entity.get("title") or entity.get("name") or "").strip()
        artists = [str(a.get("name") or "").strip() for a in (entity.get("artists") or []) if isinstance(a, dict)]
        artist = ", ".join(a for a in artists if a) or str(entity.get("subtitle") or "").strip() or "Unknown Artist"
        dur_ms = int(entity.get("duration") or 0)
        return [{
            "id": sid, "url": f"https://open.spotify.com/track/{sid}",
            "artist": artist, "title": title,
            "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
            "cover_url": entity_cover,
        }] if title else []

    entries = []
    seen = set()
    for item in (entity.get("trackList") or []):
        if not isinstance(item, dict) or item.get("isPlayable") is False:
            continue
        uri = str(item.get("uri") or "")
        tid = uri.split(":")[-1] if uri.startswith("spotify:track:") else ""
        if not tid or tid in seen:
            continue
        seen.add(tid)
        dur_ms = int(item.get("duration") or 0)
        entries.append({
            "id": tid, "url": f"https://open.spotify.com/track/{tid}",
            "artist": str(item.get("subtitle") or "").strip() or "Unknown Artist",
            "title": str(item.get("title") or "").strip() or "Sin título",
            "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
            "cover_url": entity_cover,
        })
    return entries


# =============================================================================
# BÚSQUEDA Y DESCARGA POR PISTA (con directorio temporal aislado por pista)
# =============================================================================
def _find_existing_in_dest_folder(dest_folder: Path | None, artist: str, title: str, fmt: str) -> Path | None:
    """Comprueba si la misma canción (Artista - Título completo) ya existe en destino."""
    if dest_folder is None or not dest_folder.is_dir():
        return None
    full_clean = _build_track_stem(artist, title, max_len=96).lower()
    full_raw = sanitize_filename_stem(f"{artist} - {title}", max_len=96).lower()
    cand_stems = {full_clean, full_raw}
    try:
        for p in dest_folder.iterdir():
            if not p.is_file() or p.stat().st_size < MIN_VALID_AUDIO_BYTES:
                continue
            ext = p.suffix.lower()
            if ext not in SUPPORTED_EXTENSIONS or (fmt == "mp3" and ext == ".m4a"):
                continue
            if strip_track_markers(p.stem).lower() in cand_stems:
                return p
    except OSError:
        return None
    return None


def _norm_match_text(text: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", (text or "").lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[\(\[\{][^\)\]\}]*[\)\]\}]", " ", s)
    s = re.sub(r"[^a-z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _match_score(target_artist: str, target_title: str, cand_artist: str, cand_title: str) -> float | None:
    """Devuelve puntuación [0..1] si el candidato coincide con la canción; None si es otra canción."""
    from difflib import SequenceMatcher

    t_title = _norm_match_text(target_title)
    t_artist = _norm_match_text(target_artist)
    c_title = _norm_match_text(cand_title)
    c_full = _norm_match_text(f"{cand_artist} {cand_title}")
    if not t_title or not c_full:
        return None

    # 1) Coincidencia de título (obligatoria para no descargar otra canción del mismo artista)
    t_tokens = [w for w in t_title.split() if len(w) >= 2] or t_title.split()
    c_words = set(c_full.split())
    if len(t_tokens) == 1:
        tok = t_tokens[0]
        title_hit = (tok in c_words) or (len(tok) >= 4 and tok in c_full.replace(" ", ""))
        title_ratio = 1.0 if title_hit else SequenceMatcher(None, t_title, c_title).ratio()
        if not title_hit and title_ratio < 0.80:
            return None
    else:
        matched = sum(1 for w in t_tokens if w in c_words or (len(w) >= 4 and w in c_full))
        token_cov = matched / len(t_tokens)
        seq_ratio = SequenceMatcher(None, t_title, c_title).ratio()
        title_ratio = max(token_cov, seq_ratio)
        if token_cov < 0.60 and seq_ratio < 0.72:
            return None

    # 2) Coincidencia de artista (obligatoria salvo coincidencia exacta de título multi-palabra)
    a_tokens = [w for w in t_artist.split() if len(w) >= 3]
    artist_ratio = 1.0
    if a_tokens:
        a_matched = sum(1 for w in a_tokens if w in c_words or w in c_full.replace(" ", ""))
        artist_ratio = a_matched / len(a_tokens)
        exact_multi_title = len(t_tokens) >= 2 and (t_title in c_full or title_ratio >= 0.90)
        if a_matched == 0 and not exact_multi_title:
            return None

    return title_ratio * 0.7 + artist_ratio * 0.3


def _search_ytmusic_candidates(artist: str, title: str, expected_sec: float | None, tolerance_sec: float) -> list[tuple[str, str]]:
    try:
        from ytmusicapi import YTMusic
        ytm = YTMusic()
    except Exception:
        return []
    query = f"{artist} - {title}".strip(" -")
    first_artist = re.split(r"[,&/]|\bfeat\.?\b|\bft\.?\b", artist or "", maxsplit=1, flags=re.IGNORECASE)[0].strip()
    alt_query = f"{first_artist} - {title.replace('#', '').strip()}".strip(" -")
    queries = [query] + ([alt_query] if alt_query and alt_query.lower() != query.lower() else [])
    target_low = f"{artist} {title}".lower()
    unwanted = ("karaoke", "8d audio", "nightcore", "instrumental", "acapella", "sped up", "slowed")
    results: list[tuple[float, str, str]] = []
    seen_vids: set[str] = set()
    song_tol = max(12.0, float(tolerance_sec or 15.0))
    for flt, tol, label in (("songs", song_tol, "youtube-music"), ("videos", max(25.0, song_tol * 2.0), "youtube-video")):
        hits = []
        for q in queries:
            try:
                hits = ytm.search(q, filter=flt, limit=6) or []
            except Exception:
                hits = []
            if hits:
                break
        if not hits:
            continue
        for idx, h in enumerate(hits):
            if not isinstance(h, dict):
                continue
            vid = str(h.get("videoId") or "").strip()
            if not vid or vid in seen_vids:
                continue
            h_artist = " ".join(str(a.get("name") or "") for a in (h.get("artists") or []) if isinstance(a, dict))
            h_title = str(h.get("title") or "")
            cand_low = f"{h_artist} {h_title}".lower()
            if any(m in cand_low and m not in target_low for m in unwanted):
                continue
            score = _match_score(artist, title, h_artist, h_title)
            if score is None:
                continue
            dur_s = h.get("duration_seconds")
            penalty = idx * 1.5 + (0.0 if flt == "songs" else 8.0) - score * 10.0
            if expected_sec and dur_s:
                diff = abs(float(dur_s) - float(expected_sec))
                if diff > tol:
                    continue
                penalty += diff * 0.6
            elif dur_s and not (35.0 <= float(dur_s) <= 900.0):
                continue
            seen_vids.add(vid)
            prefix = "https://music.youtube.com/watch?v=" if flt == "songs" else "https://www.youtube.com/watch?v="
            results.append((penalty, f"{prefix}{vid}", label))
        if flt == "songs" and results:
            break
    results.sort(key=lambda x: x[0])
    return [(u, lbl) for _, u, lbl in results[:3]]


def _pick_valid_audio(work_dir: Path, expected_sec: float | None, tol: float) -> tuple[Path | None, str]:
    files = _audio_files_in(work_dir)
    if not files:
        return None, "archivo no generado"
    cand = max(files, key=lambda p: p.stat().st_size)
    if cand.stat().st_size < MIN_VALID_AUDIO_BYTES:
        cand.unlink(missing_ok=True)
        return None, "archivo incompleto (<100 KB)"
    dur = probe_audio_duration(cand)
    if dur is not None and 28.5 <= dur <= 31.5 and (expected_sec is None or expected_sec > 45.0):
        cand.unlink(missing_ok=True)
        return None, "adelanto de 30 s (SoundCloud Go+)"
    if expected_sec and dur and abs(dur - expected_sec) > tol:
        cand.unlink(missing_ok=True)
        return None, f"duración incorrecta ({dur:.0f}s vs {expected_sec:.0f}s)"
    return cand, ""


def _try_deezload_320(
    artist: str,
    title: str,
    spotify_url: str | None,
    work_dir: Path,
    stem: str,
    fmt: str,
    expected_sec: float | None,
    tol: float,
    cover_url: str | None,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None,
) -> tuple[Path | None, str]:
    from src.audio.quality_checker import check_audio_quality
    from src.audio.telegram_320 import download_track_via_deezload

    cand, tg_err = download_track_via_deezload(
        artist=artist,
        title=title,
        spotify_url=spotify_url,
        work_dir=work_dir,
        stem=stem,
        fmt=fmt,
        log_callback=log_callback,
        cancel_event=cancel_event,
    )
    if not cand:
        return None, tg_err
    valid, v_err = _pick_valid_audio(work_dir, expected_sec, max(30.0, tol))
    if not valid:
        return None, v_err
    qrep = check_audio_quality(valid)
    verdict = qrep["verdict"]
    br_val = int(qrep.get("bitrate_kbps") or 0)
    cut = qrep.get("cutoff_khz")
    is_lossless = valid.suffix.lower() in (".flac", ".wav", ".aiff", ".aif")
    # Nunca descartamos un master oficial >=240 kbps / lossless de Deezer para bajarlo de YouTube (~160k):
    # solo rechazamos si @deezload2bot entregó realmente un archivo <240 kbps (ej. 128k).
    if not is_lossless and br_val > 0 and br_val < 240:
        valid.unlink(missing_ok=True)
        return None, f"@deezload2bot devolvió {br_val} kbps (revisa /settings en el bot para elegir MP3 320 o FLAC)"
    _apply_tags_and_cover(valid, artist, title, cover_url)
    if verdict == "real_320":
        tag_note = "320 real"
    elif verdict == "doubtful":
        tag_note = f"Deezer {br_val or 320}k (master suave)"
    else:
        tag_note = f"Deezer {br_val or 320}k (master oscuro/lo-fi)"
    log_callback(f"  ✓ {tag_note} (@deezload2bot · {cut} kHz) -> {stem}")
    return valid, ""


def _download_single_spotify_entry(
    entry: dict[str, Any],
    work_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    quality: DownloadQuality,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None,
    defer_on_tg_timeout: bool = False,
) -> tuple[Path | None, str | None, str]:
    import yt_dlp

    artist = str(entry.get("artist") or "Unknown Artist").strip()
    title = str(entry.get("title") or "Track").strip()
    expected = float(entry.get("duration_sec") or 0) or None
    stem = _build_track_stem(artist, title, max_len=96)
    tol = max(25.0, float(quality.duration_tolerance_sec or 15.0) * 2.0)

    # Nivel 0 (solo Modo 320 preferible): @deezload2bot vía Telegram + chequeador espectral
    if quality.quality_mode == "prefer_320":
        if cancel_event and cancel_event.is_set():
            return None, "Cancelado por el usuario.", ""
        cand320, err320 = _try_deezload_320(
            artist, title, entry.get("url"), work_dir, stem, fmt,
            expected, tol, entry.get("cover_url"), log_callback, cancel_event,
        )
        if cand320:
            return cand320, None, "deezload-320"
        if err320 and "cancel" in err320.lower():
            return None, "Cancelado por el usuario.", ""
        err_low = (err320 or "").lower()
        is_temp_tg_err = any(k in err_low for k in ("tiempo de espera", "floodwait", "error telegram", "incompleto"))
        if defer_on_tg_timeout and is_temp_tg_err:
            log_callback(f"  ⏳ {err320} para '{stem}'; se reintentará en 320 automáticamente al final...")
            return None, err320, "tg-retry"
        log_callback(f"  ⚠ 320 real no disponible para '{stem}' ({err320}); descargando en modo directo...")

    # Modo directo (etiquetado honesto: 192k para MP3 sobre Opus ~160k de YouTube, sin inflar a falso 320)
    direct_br = "192k" if fmt == "mp3" else mp3_bitrate
    out_tmpl = str(work_dir / f"{stem}.%(ext)s")
    ydl_opts = _base_ydl_opts(out_tmpl, fmt, direct_br, cancel_event)
    last_err = "no se encontró coincidencia exacta en YouTube Music"

    # Nivel 1 y 2: YouTube Music (songs -> videos) con validación de título/artista
    for cand_url, provider_lbl in _search_ytmusic_candidates(artist, title, expected, quality.duration_tolerance_sec):
        if cancel_event and cancel_event.is_set():
            return None, "Cancelado por el usuario.", ""
        ok, err = _ytdlp_download_with_clients(cand_url, ydl_opts, log_callback, cancel_event)
        if not ok:
            last_err = _classify_error(err)
            continue
        cand, v_err = _pick_valid_audio(work_dir, expected, tol)
        if cand:
            _apply_tags_and_cover(cand, artist, title, entry.get("cover_url"))
            log_callback(f"  ✓ {provider_lbl} -> {stem}")
            return cand, None, provider_lbl
        last_err = v_err

    # Nivel 3: SoundCloud (scsearch10, opcional y exigiendo coincidencia de título/artista)
    if quality.allow_soundcloud_fallback and not (cancel_event and cancel_event.is_set()):
        sc_urls: list[str] = []
        try:
            with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True, "extract_flat": True, "socket_timeout": 15}) as ydl_p:
                s_info = ydl_p.extract_info(f"scsearch10:{artist} - {title}", download=False)
            ranked: list[tuple[float, str]] = []
            for idx, h in enumerate((s_info or {}).get("entries") or []):
                if not isinstance(h, dict):
                    continue
                h_url = str(h.get("webpage_url") or h.get("url") or "").strip()
                h_dur = h.get("duration")
                if not h_url or (h_dur is not None and 28.5 <= float(h_dur) <= 31.5 and (expected is None or expected > 45.0)):
                    continue
                score = _match_score(artist, title, str(h.get("uploader") or ""), str(h.get("title") or ""))
                if score is None:
                    continue
                if expected and h_dur and abs(float(h_dur) - expected) > 60.0:
                    continue
                pen = (abs(float(h_dur) - expected) if (expected and h_dur) else idx * 3.0) - score * 20.0
                ranked.append((pen, h_url))
            sc_urls = [u for _, u in sorted(ranked)]
        except Exception:
            sc_urls = []
        for sc_url in sc_urls:
            if cancel_event and cancel_event.is_set():
                return None, "Cancelado por el usuario.", ""
            sc_opts = _base_ydl_opts(out_tmpl, fmt, mp3_bitrate, cancel_event)
            sc_opts["format"] = "bestaudio/best"
            try:
                with yt_dlp.YoutubeDL(sc_opts) as ydl:
                    ydl.download([sc_url])
            except _DownloadCancelled:
                return None, "Cancelado por el usuario.", ""
            except Exception as exc:  # noqa: BLE001
                last_err = _classify_error(str(exc))
                continue
            cand, v_err = _pick_valid_audio(work_dir, expected, max(45.0, tol))
            if cand:
                _apply_tags_and_cover(cand, artist, title, entry.get("cover_url"))
                log_callback(f"  ✓ SoundCloud -> {stem}")
                return cand, None, "soundcloud"
            last_err = v_err

    # Nivel 4: búsqueda directa YouTube (ytsearch5), solo si pasa _match_score
    if not (cancel_event and cancel_event.is_set()):
        chosen: str | None = None
        try:
            with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True, "extract_flat": True, "socket_timeout": 15}) as ydl_p:
                s_info = ydl_p.extract_info(f"ytsearch5:{artist} - {title} audio", download=False)
            for e in (s_info or {}).get("entries") or []:
                if not isinstance(e, dict):
                    continue
                e_url = e.get("url") or (f"https://www.youtube.com/watch?v={e['id']}" if e.get("id") else None)
                e_dur = e.get("duration")
                if not e_url:
                    continue
                if _match_score(artist, title, str(e.get("uploader") or e.get("channel") or ""), str(e.get("title") or "")) is None:
                    continue
                if not expected or not e_dur or abs(float(e_dur) - expected) <= 45.0:
                    chosen = str(e_url)
                    break
        except Exception:
            pass
        if chosen:
            ok, err = _ytdlp_download_with_clients(chosen, ydl_opts, log_callback, cancel_event)
            if ok:
                cand, v_err = _pick_valid_audio(work_dir, expected, max(45.0, tol))
                if cand:
                    _apply_tags_and_cover(cand, artist, title, entry.get("cover_url"))
                    log_callback(f"  ✓ YouTube búsqueda -> {stem}")
                    return cand, None, "youtube-search"
                last_err = v_err
            elif err:
                last_err = _classify_error(err)

    return None, last_err, ""


def _download_spotify_entries(
    entries: list[dict[str, Any]],
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None,
    cancel_event: threading.Event | None,
    quality: DownloadQuality,
    failed_tracks_out: list[dict[str, Any]] | None,
    fallback_tracks_out: list[dict[str, Any]] | None,
    dest_folder: Path | None,
    quality_stats_out: dict[str, int] | None = None,
) -> list[Path]:
    deduped, seen = [], set()
    for e in entries:
        k = str(e.get("id") or e.get("url") or "")
        if k and k not in seen:
            seen.add(k)
            deduped.append(e)
    total = len(deduped)
    if total == 0:
        return []

    source_labels = {
        "youtube-music": "YouTube Music (modo directo)",
        "soundcloud": "SoundCloud (no disponible en YouTube Music)",
        "youtube-video": "YouTube Vídeo (sin versión oficial en YouTube Music)",
        "youtube-search": "YouTube búsqueda directa",
    }
    accepted: list[Path] = []
    done = 0
    lock = threading.Lock()
    workers = 2 if quality.quality_mode == "prefer_320" else MAX_DOWNLOAD_WORKERS

    def _record_result(entry: dict[str, Any], path: Path | None, err: str | None, src: str, work_dir: Path | None = None) -> None:
        nonlocal done
        with lock:
            done += 1
            if progress_cb:
                progress_cb(done, total, f"({done}/{total}) {entry.get('artist', '')} - {entry.get('title', '')}")
        try:
            if path is not None:
                if src != "cache" and quality.clean_metadata:
                    clean_file_tags(path, log_callback)
                if dest_folder is not None and src != "cache":
                    dest_folder.mkdir(parents=True, exist_ok=True)
                    clean_stem = sanitize_filename_stem(strip_track_markers(path.stem), max_len=96)
                    dest_file = dest_folder / f"{clean_stem}{path.suffix.lower()}"
                    if not dest_file.exists():
                        shutil.copy2(path, dest_file)
                    path = dest_file
                accepted.append(path)
                if quality_stats_out is not None and src != "cache":
                    if src == "deezload-320":
                        quality_stats_out["real_320"] = quality_stats_out.get("real_320", 0) + 1
                    else:
                        quality_stats_out["direct"] = quality_stats_out.get("direct", 0) + 1
                is_non_320_fallback = quality.quality_mode == "prefer_320" and src not in ("deezload-320", "cache")
                is_alt_source = quality.quality_mode != "prefer_320" and src not in ("youtube-music", "cache", "deezload-320")
                if fallback_tracks_out is not None and src and (is_non_320_fallback or is_alt_source):
                    reason = (
                        f"No es 320 real — descargada en modo directo ({source_labels.get(src, src)})"
                        if is_non_320_fallback
                        else f"Descargada desde {source_labels.get(src, src)}"
                    )
                    fallback_tracks_out.append({
                        "playlist": target_name,
                        "artist": str(entry.get("artist") or "Unknown Artist"),
                        "title": str(entry.get("title") or ""),
                        "url": str(entry.get("url") or ""),
                        "cover_url": str(entry.get("cover_url") or ""),
                        "target_folder": str(dest_folder or ""),
                        "file_path": str(path),
                        "source": src,
                        "reason": reason,
                    })
            else:
                reason = err or "No se pudo descargar"
                if "cancel" not in reason.lower():
                    log_callback(f"  ✗ Falló '{entry.get('artist', '')} - {entry.get('title', '')}': {reason}")
                    if failed_tracks_out is not None:
                        failed_tracks_out.append({
                            "playlist": target_name,
                            "artist": str(entry.get("artist") or "Unknown Artist"),
                            "title": str(entry.get("title") or ""),
                            "url": str(entry.get("url") or ""),
                            "cover_url": str(entry.get("cover_url") or ""),
                            "target_folder": str(dest_folder or ""),
                            "reason": reason,
                        })
        finally:
            # Limpia el directorio temporal de esta pista al instante para no llenar %TEMP% en playlists grandes
            if work_dir is not None and dest_folder is not None:
                shutil.rmtree(work_dir, ignore_errors=True)

    def _worker(idx_entry: tuple[int, dict[str, Any]], defer_tg: bool) -> tuple[int, dict[str, Any], Path | None, str | None, str, Path | None]:
        idx, entry = idx_entry
        if cancel_event and cancel_event.is_set():
            return idx, entry, None, "Cancelado por el usuario.", "", None
        artist = str(entry.get("artist") or "Unknown Artist")
        title = str(entry.get("title") or "")
        existing = _find_existing_in_dest_folder(dest_folder, artist, title, fmt)
        if existing is not None:
            log_callback(f"  ✓ Ya existe en carpeta (omitida): {existing.name}")
            return idx, entry, existing, None, "cache", None
        work_dir = staging_dir / f"sp_{idx}_{'r' if not defer_tg else 'a'}_{sanitize_filename_stem(str(entry.get('id') or idx), 16)}"
        work_dir.mkdir(parents=True, exist_ok=True)
        try:
            path, err, src = _download_single_spotify_entry(
                entry, work_dir, fmt, mp3_bitrate, quality, log_callback, cancel_event,
                defer_on_tg_timeout=defer_tg,
            )
            return idx, entry, path, err, src, work_dir
        except Exception as exc:  # noqa: BLE001
            return idx, entry, None, f"Error inesperado: {str(exc)[:140]}", "", work_dir

    deferred_tg: list[tuple[int, dict[str, Any]]] = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_worker, item, quality.quality_mode == "prefer_320") for item in enumerate(deduped)]
        for fut in as_completed(futures):
            idx, entry, path, err, src, wdir = fut.result()
            if src == "tg-retry":
                if wdir is not None:
                    shutil.rmtree(wdir, ignore_errors=True)
                deferred_tg.append((idx, entry))
                continue
            _record_result(entry, path, err, src, wdir)

    # Segunda pasada automática secuencial para pistas que dieron timeout con @deezload2bot
    if deferred_tg and not (cancel_event and cancel_event.is_set()):
        log_callback(f"↻ Reintentando automáticamente {len(deferred_tg)} pista(s) que dieron tiempo de espera en @deezload2bot...")
        for idx, entry in deferred_tg:
            if cancel_event and cancel_event.is_set():
                break
            _, entry_r, path_r, err_r, src_r, wdir_r = _worker((idx, entry), False)
            _record_result(entry_r, path_r, err_r, src_r, wdir_r)

    return accepted


def download_soundcloud_source(
    url: str,
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None,
    cancel_event: threading.Event | None,
    quality: DownloadQuality,
    failed_tracks_out: list[dict[str, Any]] | None,
    dest_folder: Path | None,
) -> list[Path]:
    import yt_dlp

    _ensure_env()
    raw_entries: list[dict[str, Any]] = []
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "extract_flat": "in_playlist", "ignoreerrors": True, "skip_download": True, "socket_timeout": 20}) as ydl:
            info = ydl.extract_info(url, download=False)
        items = (info.get("entries") or []) if isinstance(info, dict) and (info.get("_type") == "playlist" or "entries" in info) else ([info] if isinstance(info, dict) else [])
        for e in items:
            if not isinstance(e, dict):
                continue
            e_url = str(e.get("webpage_url") or e.get("url") or "").strip()
            if e_url:
                raw_entries.append({
                    "id": str(e.get("id") or hashlib.sha1(e_url.encode()).hexdigest()[:10]),
                    "url": e_url,
                    "artist": str(e.get("uploader") or "SoundCloud"),
                    "title": str(e.get("title") or "Track SoundCloud"),
                    "duration_sec": e.get("duration"),
                })
    except Exception as exc:  # noqa: BLE001
        if failed_tracks_out is not None:
            failed_tracks_out.append({"playlist": target_name, "artist": "SoundCloud", "title": url, "url": url, "reason": _classify_error(str(exc))})
        return []

    accepted: list[Path] = []
    total = len(raw_entries)
    for idx, entry in enumerate(raw_entries, start=1):
        if cancel_event and cancel_event.is_set():
            break
        artist, title = clean_artist_title(entry["artist"], entry["title"])
        existing = _find_existing_in_dest_folder(dest_folder, artist, title, fmt)
        if existing is not None:
            log_callback(f"  ✓ Ya existe en carpeta (omitida): {existing.name}")
            accepted.append(existing)
        else:
            work_dir = staging_dir / f"sc_{idx}_{sanitize_filename_stem(entry['id'], 16)}"
            work_dir.mkdir(parents=True, exist_ok=True)
            stem = _build_track_stem(artist, title, max_len=96)
            opts = _base_ydl_opts(str(work_dir / f"{stem}.%(ext)s"), fmt, mp3_bitrate, cancel_event)
            opts["format"] = "bestaudio/best"
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    ydl.download([entry["url"]])
                cand, v_err = _pick_valid_audio(work_dir, entry.get("duration_sec"), 60.0)
                if cand:
                    if quality.clean_metadata:
                        clean_file_tags(cand, log_callback)
                    accepted.append(cand)
                    log_callback(f"  ✓ SoundCloud -> {stem}")
                else:
                    raise RuntimeError(v_err)
            except _DownloadCancelled:
                break
            except Exception as exc:  # noqa: BLE001
                reason = _classify_error(str(exc))
                log_callback(f"  ✗ Falló SoundCloud '{title}': {reason}")
                if failed_tracks_out is not None:
                    failed_tracks_out.append({"playlist": target_name, "artist": artist, "title": title, "url": entry["url"], "reason": reason})
        if progress_cb:
            progress_cb(idx, total, f"({idx}/{total}) {artist} - {title}")
    return accepted


def download_youtube_source(
    url: str,
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None,
    cancel_event: threading.Event | None,
    quality: DownloadQuality,
    failed_tracks_out: list[dict[str, Any]] | None,
    dest_folder: Path | None,
) -> list[Path]:
    import yt_dlp

    _ensure_env()
    entries: list[dict[str, Any]] = []
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "extract_flat": "in_playlist", "skip_download": True, "socket_timeout": 15}) as ydl:
            info = ydl.extract_info(url, download=False)
        items = (info.get("entries") or []) if isinstance(info, dict) and (info.get("_type") == "playlist" or "entries" in info) else ([info] if isinstance(info, dict) else [])
        for e in items:
            if not isinstance(e, dict):
                continue
            vid = str(e.get("id") or "").strip()
            e_url = f"https://www.youtube.com/watch?v={vid}" if vid else str(e.get("webpage_url") or e.get("url") or "").strip()
            if e_url:
                entries.append({
                    "id": vid or hashlib.sha1(e_url.encode()).hexdigest()[:10],
                    "url": e_url,
                    "artist": str(e.get("uploader") or e.get("channel") or "YouTube"),
                    "title": str(e.get("title") or target_name or "YouTube"),
                    "duration_sec": e.get("duration"),
                })
    except Exception:
        entries.append({"id": hashlib.sha1(url.encode()).hexdigest()[:10], "url": url, "artist": "YouTube", "title": target_name or "YouTube", "duration_sec": None})

    accepted: list[Path] = []
    total = max(1, len(entries))
    for idx, entry in enumerate(entries, start=1):
        if cancel_event and cancel_event.is_set():
            break
        artist, title = str(entry["artist"]), str(entry["title"])
        existing = _find_existing_in_dest_folder(dest_folder, artist, title, fmt)
        if existing is not None:
            log_callback(f"  ✓ Ya existe en carpeta (omitida): {existing.name}")
            accepted.append(existing)
        else:
            work_dir = staging_dir / f"yt_{idx}_{sanitize_filename_stem(entry['id'], 16)}"
            work_dir.mkdir(parents=True, exist_ok=True)
            stem = _build_track_stem(artist, title, max_len=96)
            cand: Path | None = None
            v_err = ""
            if quality.quality_mode == "prefer_320":
                c_art, c_tit = clean_artist_title(artist, title)
                cand, err320 = _try_deezload_320(c_art, c_tit, None, work_dir, stem, fmt, entry.get("duration_sec"), 30.0, None, log_callback, cancel_event)
                if not cand and err320 and "cancel" not in err320.lower():
                    log_callback(f"  ⚠ 320 real no disponible para '{stem}' ({err320}); descargando directo de YouTube...")
            if cand is None:
                direct_br = "192k" if fmt == "mp3" else mp3_bitrate
                opts = _base_ydl_opts(str(work_dir / f"{stem}.%(ext)s"), fmt, direct_br, cancel_event)
                ok, err = _ytdlp_download_with_clients(entry["url"], opts, log_callback, cancel_event)
                cand, v_err = _pick_valid_audio(work_dir, entry.get("duration_sec"), 60.0) if ok else (None, err)
            if cand:
                if quality.clean_metadata:
                    clean_file_tags(cand, log_callback)
                accepted.append(cand)
                log_callback(f"  ✓ YouTube -> {stem}")
            else:
                reason = _classify_error(v_err)
                log_callback(f"  ✗ Falló YouTube '{title}': {reason}")
                if failed_tracks_out is not None:
                    failed_tracks_out.append({"playlist": target_name, "artist": artist, "title": title, "url": entry["url"], "reason": reason})
        if progress_cb:
            progress_cb(idx, total, f"({idx}/{total}) {title}")
    return accepted


def prepare_grouped_sources(
    grouped_sources: list[dict[str, Any]],
    staging_dir: Path,
    audio_format: str = "mp3",
    mp3_bitrate: str = "320k",
    log_callback: Callable[[str], None] = print,
    progress_callback: Callable[[float, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    failed_tracks_out: list[dict[str, Any]] | None = None,
    fallback_tracks_out: list[dict[str, Any]] | None = None,
    dest_root: Path | None = None,
    org_mode: str = "playlist",
    quality_stats_out: dict[str, int] | None = None,
) -> dict[str, list[Path]]:
    staging_dir.mkdir(parents=True, exist_ok=True)
    fmt = audio_format.lower().strip()
    if fmt not in ("mp3", "flac", "m4a", "wav"):
        fmt = "mp3"
    quality = quality or DownloadQuality()
    raw_cb = log_callback
    log_callback = lambda m: _safe_log(raw_cb, m)

    raw_groups: dict[str, list[Path]] = {}
    total_items = max(1, len(grouped_sources))

    def _report(frac: float, grp: str, detail: str) -> None:
        if progress_callback:
            progress_callback(max(0.0, min(1.0, frac)), grp, detail)

    for idx, item in enumerate(grouped_sources):
        if cancel_event and cancel_event.is_set():
            break
        kind = str(item.get("kind") or "")
        value = str(item.get("value") or "").strip()
        title = str(item.get("title") or value)
        target_name = str(item.get("target_name") or "Mi_Lista").strip() or "Mi_Lista"
        raw_groups.setdefault(target_name, [])

        # Apuntar exactamente a la carpeta destino donde _copy_to_destination guardará el audio.
        item_dest: Path | None = None
        if dest_root is not None:
            item_dest = dest_root if org_mode == "single" else (dest_root / sanitize_filename_stem(target_name, max_len=72))

        base_frac = idx / total_items

        def _sub_prog(done: int, tot: int, lbl: str, tn: str = target_name, bf: float = base_frac) -> None:
            _report(bf + (done / max(1, tot)) / total_items, tn, lbl)

        if kind.startswith("spotify"):
            _report(base_frac, target_name, f"Extrayendo pistas de Spotify: {title}")
            log_callback(f"[{idx + 1}/{total_items}] Spotify ({title}) -> '{target_name}'")
            entries = resolve_public_spotify_entries(value, log_callback=log_callback)
            if entries:
                tracks = _download_spotify_entries(
                    entries, target_name, staging_dir, fmt, mp3_bitrate, log_callback,
                    _sub_prog, cancel_event, quality, failed_tracks_out, fallback_tracks_out,
                    item_dest, quality_stats_out,
                )
                raw_groups[target_name].extend(tracks)
            elif failed_tracks_out is not None:
                failed_tracks_out.append({
                    "playlist": target_name, "artist": "Spotify", "title": title, "url": value,
                    "reason": "No se pudieron leer pistas (comprueba que la playlist sea pública).",
                })
        elif kind.startswith("soundcloud"):
            _report(base_frac, target_name, f"Descargando de SoundCloud: {title}")
            log_callback(f"[{idx + 1}/{total_items}] SoundCloud ({title}) -> '{target_name}'")
            raw_groups[target_name].extend(
                download_soundcloud_source(
                    value, target_name, staging_dir, fmt, mp3_bitrate, log_callback,
                    _sub_prog, cancel_event, quality, failed_tracks_out, item_dest,
                )
            )
        elif kind.startswith("youtube"):
            _report(base_frac, target_name, f"Descargando de YouTube: {title}")
            log_callback(f"[{idx + 1}/{total_items}] YouTube ({title}) -> '{target_name}'")
            raw_groups[target_name].extend(
                download_youtube_source(
                    value, target_name, staging_dir, fmt, mp3_bitrate, log_callback,
                    _sub_prog, cancel_event, quality, failed_tracks_out, item_dest,
                )
            )
        _report((idx + 1) / total_items, target_name, f"Completado: {title}")

    # Deduplicar por nombre limpio dentro de cada grupo destino
    final_groups: dict[str, list[Path]] = {}
    for grp, paths in raw_groups.items():
        seen_stems: set[str] = set()
        uniq: list[Path] = []
        for p in paths:
            k = strip_track_markers(p.stem).lower()
            if k not in seen_stems:
                seen_stems.add(k)
                uniq.append(p)
        if uniq:
            final_groups[grp] = uniq
    return final_groups


def search_soundcloud_candidates(artist: str, title: str, limit: int = 5) -> list[dict[str, Any]]:
    """Devuelve candidatos de SoundCloud para que el usuario elija manualmente."""
    import yt_dlp

    _ensure_env()
    query = f"{artist} - {title}".strip(" -")
    if not query:
        return []
    out: list[dict[str, Any]] = []
    try:
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True, "extract_flat": True, "socket_timeout": 15}) as ydl:
            info = ydl.extract_info(f"scsearch{max(1, min(10, limit))}:{query}", download=False)
        for h in (info or {}).get("entries") or []:
            if not isinstance(h, dict):
                continue
            u = str(h.get("webpage_url") or h.get("url") or "").strip()
            dur = h.get("duration")
            if not u or (dur is not None and 28.5 <= float(dur) <= 31.5):
                continue
            out.append({
                "url": u,
                "title": str(h.get("title") or "Sin título").strip(),
                "uploader": str(h.get("uploader") or "SoundCloud").strip(),
                "duration_sec": int(round(float(dur))) if dur else None,
            })
    except Exception:
        return []
    return out


def download_manual_override(
    url: str,
    artist: str,
    title: str,
    dest_folder: Path,
    fmt: str = "mp3",
    mp3_bitrate: str = "320k",
    cover_url: str | None = None,
    clean_metadata: bool = True,
) -> Path:
    """Descarga un enlace elegido manualmente (SoundCloud/YouTube) y lo guarda con los metadatos de la pista."""
    import yt_dlp

    _ensure_env()
    fmt = (fmt or "mp3").lower().strip()
    if fmt not in ("mp3", "flac", "m4a", "wav"):
        fmt = "mp3"
    work_dir = Path(tempfile.mkdtemp(prefix="yt_manual_"))
    try:
        stem = _build_track_stem(artist, title, max_len=96)
        out_tmpl = str(work_dir / f"{stem}.%(ext)s")
        opts = _base_ydl_opts(out_tmpl, fmt, mp3_bitrate, None)
        low_url = url.lower()
        if "soundcloud.com" in low_url or "snd.sc" in low_url:
            opts["format"] = "bestaudio/best"
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([url])
        else:
            ok, err = _ytdlp_download_with_clients(url, opts, lambda _m: None, None)
            if not ok:
                raise RuntimeError(_classify_error(err))

        cand, v_err = _pick_valid_audio(work_dir, None, 999.0)
        if not cand:
            raise RuntimeError(v_err or "No se pudo descargar el audio.")
        _apply_tags_and_cover(cand, artist, title, cover_url or None)
        if clean_metadata:
            clean_file_tags(cand, lambda _m: None)

        dest_folder.mkdir(parents=True, exist_ok=True)
        dest_file = dest_folder / f"{stem}{cand.suffix.lower()}"
        shutil.copy2(cand, dest_file)
        return dest_file
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def generate_audio_preview(url: str, max_sec: int = 20) -> bytes:
    """Genera un clip MP3 de pre-escucha (20 s, 128 kbps) en memoria para reproducir dentro de la app."""
    import yt_dlp

    _ensure_env()
    with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True, "format": "bestaudio/best", "socket_timeout": 12}) as ydl:
        info = ydl.extract_info(url, download=False)
    stream_url = str((info or {}).get("url") or "").strip()
    if not stream_url:
        raise RuntimeError("No se encontró flujo de audio para pre-escucha.")
    ffmpeg_bin = shutil.which("ffmpeg") or "ffmpeg"
    cmd = [
        ffmpeg_bin, "-hide_banner", "-loglevel", "error",
        "-i", stream_url, "-t", str(max(5, min(30, max_sec))),
        "-vn", "-f", "mp3", "-b:a", "128k", "pipe:1",
    ]
    kwargs: dict[str, Any] = {"timeout": 25}
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    data = subprocess.check_output(cmd, **kwargs)
    if len(data) < 4096:
        raise RuntimeError("Pre-escucha vacía o bloqueada.")
    return data


def retry_failed_tracks(
    tracks: list[dict[str, Any]],
    default_dest: Path,
    fmt: str = "mp3",
    mp3_bitrate: str = "320k",
    log_callback: Callable[[str], None] = print,
    progress_callback: Callable[[float, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    only_320: bool = False,
) -> tuple[int, int, list[dict[str, Any]], list[dict[str, Any]]]:
    """Reintenta pistas fallidas o intenta mejorar pistas no-320 mediante @deezload2bot."""
    _ensure_env()
    fmt = (fmt or "mp3").lower().strip()
    if fmt not in ("mp3", "flac", "m4a", "wav"):
        fmt = "mp3"
    quality = quality or DownloadQuality()
    raw_cb = log_callback
    log_callback = lambda m: _safe_log(raw_cb, m)

    recovered = 0
    total_bytes = 0
    still_failed: list[dict[str, Any]] = []
    fallbacks: list[dict[str, Any]] = []
    source_labels = {
        "youtube-music": "YouTube Music (modo directo)",
        "soundcloud": "SoundCloud (no disponible en YouTube Music)",
        "youtube-video": "YouTube Vídeo (sin versión oficial en YouTube Music)",
        "youtube-search": "YouTube búsqueda directa",
    }
    total = max(1, len(tracks))
    staging_dir = Path(tempfile.mkdtemp(prefix="yt_retry_"))
    try:
        for idx, tr in enumerate(tracks, start=1):
            if cancel_event and cancel_event.is_set():
                break
            artist = str(tr.get("artist") or "Unknown Artist").strip()
            title = str(tr.get("title") or "Track").strip()
            playlist = str(tr.get("playlist") or "Reintento").strip()
            cover_url = str(tr.get("cover_url") or "").strip() or None
            dest_folder = Path(str(tr.get("target_folder") or default_dest)).expanduser()
            if progress_callback:
                progress_callback((idx - 1) / total, playlist, f"Reintentando ({idx}/{total}): {artist} - {title}")

            work_dir = staging_dir / f"rt_{idx}"
            work_dir.mkdir(parents=True, exist_ok=True)
            entry = {
                "id": f"rt_{idx}",
                "artist": artist,
                "title": title,
                "url": str(tr.get("url") or ""),
                "cover_url": cover_url,
                "duration_sec": tr.get("duration_sec"),
            }
            if only_320:
                stem = _build_track_stem(artist, title, max_len=96)
                expected = float(entry.get("duration_sec") or 0) or None
                tol = max(25.0, float(quality.duration_tolerance_sec or 15.0) * 2.0)
                cand, err = _try_deezload_320(
                    artist, title, entry["url"] or None, work_dir, stem, fmt,
                    expected, tol, cover_url, log_callback, cancel_event,
                )
                src = "deezload-320" if cand else ""
            else:
                cand, err, src = _download_single_spotify_entry(
                    entry, work_dir, fmt, mp3_bitrate, quality, log_callback, cancel_event
                )
            if cand and cand.exists():
                if quality.clean_metadata:
                    clean_file_tags(cand, log_callback)
                dest_folder.mkdir(parents=True, exist_ok=True)
                stem = _build_track_stem(artist, title, max_len=96)
                dest_file = dest_folder / f"{stem}{cand.suffix.lower()}"
                shutil.copy2(cand, dest_file)
                recovered += 1
                total_bytes += dest_file.stat().st_size
                if src and src not in ("youtube-music", "cache", "deezload-320"):
                    fallbacks.append({
                        "playlist": playlist, "artist": artist, "title": title,
                        "url": entry["url"], "cover_url": cover_url or "",
                        "target_folder": str(dest_folder), "file_path": str(dest_file), "source": src,
                        "reason": f"Descargada desde {source_labels.get(src, src)}",
                    })
            else:
                reason = err or "No disponible en 320 real"
                if only_320:
                    log_callback(f"  ⚠ Sigue sin 320 real '{artist} - {title}': {reason}")
                    fallbacks.append({
                        "playlist": playlist, "artist": artist, "title": title,
                        "url": entry["url"], "cover_url": cover_url or "",
                        "target_folder": str(dest_folder), "file_path": str(tr.get("file_path") or ""),
                        "source": str(tr.get("source") or "direct"),
                        "reason": str(tr.get("reason") or f"No es 320 real ({reason})"),
                    })
                else:
                    log_callback(f"  ✗ Sigue fallando '{artist} - {title}': {reason}")
                    still_failed.append({
                        "playlist": playlist, "artist": artist, "title": title,
                        "url": entry["url"], "cover_url": cover_url or "",
                        "target_folder": str(dest_folder), "reason": reason,
                    })
            if progress_callback:
                progress_callback(idx / total, playlist, f"({idx}/{total}) {artist} - {title}")
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
    return recovered, total_bytes, still_failed, fallbacks

