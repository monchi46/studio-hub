from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
import hashlib
import json
import os
from pathlib import Path
import random
import re
import shutil
import subprocess
import sys
import threading
import time
from typing import Any, Callable
from urllib.parse import quote, urlparse
import urllib.request

from mutagen import File as MutagenFile

from app.apps.rekordbox.metadata_cleaner import clean_artist_title, clean_file_tags, parse_spotdl_marker, strip_spotdl_marker
from app.apps.rekordbox.url_parser import parse_media_url, parse_soundcloud_url, parse_spotify_url


SUPPORTED_EXTENSIONS = {".mp3", ".wav", ".aiff", ".aif", ".flac", ".m4a"}


def fetch_spotify_oembed_title(url: str, timeout: float = 3.0) -> str | None:
    """Obtiene el nombre real de una playlist, canción o álbum desde el endpoint público oEmbed de Spotify."""
    try:
        endpoint = f"https://open.spotify.com/oembed?url={quote(url, safe='')}"
        req = urllib.request.Request(
            endpoint,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PioneerUSBSync/2.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status != 200:
                return None
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
            title = str(payload.get("title") or "").strip()
            return title or None
    except Exception:
        return None


def fetch_spotify_metadata(url: str, timeout: float = 5.0) -> dict[str, Any]:
    """Obtiene título y número real de pistas de una URL de Spotify (sin requerir OAuth ni Premium)."""
    _ensure_ssl_ca_env()
    parsed = parse_spotify_url(url, resolve_redirects=True)
    title = fetch_spotify_oembed_title(parsed["url"] if parsed else url, timeout=timeout)
    track_count: int | None = None
    if not parsed:
        return {"title": title, "track_count": None}

    kind = parsed["kind"]
    sid = parsed["id"]
    if kind == "track":
        return {"title": title, "track_count": 1}

    if kind == "playlist":
        try:
            import spotapi
            info = spotapi.PublicPlaylist(sid).get_playlist_info()
            pl_v2 = ((info or {}).get("data") or {}).get("playlistV2") or {}
            if not title and pl_v2.get("name"):
                title = str(pl_v2["name"]).strip()
            tot = ((pl_v2.get("content") or {}).get("totalCount"))
            if isinstance(tot, int) and tot > 0:
                return {"title": title, "track_count": tot}
        except Exception:
            pass

    if kind in ("playlist", "album"):
        try:
            embed_url = f"https://open.spotify.com/embed/{kind}/{sid}"
            req = urllib.request.Request(
                embed_url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status == 200:
                    html = resp.read().decode("utf-8", errors="replace")
                    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html)
                    if m:
                        payload = json.loads(m.group(1))
                        entity = (((payload.get("props") or {}).get("pageProps") or {}).get("state") or {}).get("data", {}).get("entity") or {}
                        if not title:
                            title = str(entity.get("name") or entity.get("title") or "").strip() or None
                        tlist = entity.get("trackList") or []
                        if isinstance(tlist, list) and tlist:
                            playable = [
                                it for it in tlist
                                if isinstance(it, dict) and it.get("isPlayable") is not False
                            ]
                            track_count = len(playable)
        except Exception:
            pass
    return {"title": title, "track_count": track_count}


def _find_spotdl_ffmpeg() -> Path | None:
    """Busca binarios de ffmpeg descargados previamente por spotdl en el directorio del usuario."""
    exe_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"
    candidates = [
        Path.home() / ".spotdl" / exe_name,
        Path.home() / ".config" / "spotdl" / exe_name,
        Path.home() / "AppData" / "Local" / "spotdl" / exe_name,
        Path.home() / "AppData" / "Roaming" / "spotdl" / exe_name,
    ]
    for candidate in candidates:
        if candidate.exists() and candidate.is_file():
            return candidate
    spotdl_dir = Path.home() / ".spotdl"
    if spotdl_dir.exists():
        for found in spotdl_dir.rglob(exe_name):
            if found.is_file():
                return found
    return None


def _spotdl_cmd_prefix() -> list[str]:
    """Devuelve el prefijo de comando para lanzar spotDL tanto en Python normal como en .exe (PyInstaller)."""
    if getattr(sys, "frozen", False):
        return [sys.executable, "--spotdl-worker"]
    return [sys.executable, "-m", "spotdl"]


SPOTDL_VERSION = "4.4.1"
_SPOTDL_INSTALL_ATTEMPTED = False


def _spotdl_available() -> bool:
    """True si el módulo spotdl se puede importar en este proceso."""
    try:
        import importlib.util

        return importlib.util.find_spec("spotdl") is not None
    except Exception:
        return False


def _ensure_spotdl(log_callback: Callable[[str], None] | None = None) -> bool:
    """Garantiza que `python -m spotdl` funcione en el servidor.

    spotDL NO puede ir en requirements.txt: spotdl 4.4.1 fija fastapi<0.104 y
    uvicorn<0.24, incompatibles con fastapi==0.115.6 / uvicorn==0.34.0 del
    backend (pip fallaría al resolver). Por eso se instala sin dependencias
    (`pip install --no-deps spotdl==4.4.1`): sus dependencias de ejecución
    (yt-dlp, ytmusicapi, spotipy, mutagen, ...) ya están en requirements.txt
    y fastapi/uvicorn solo los usa spotDL para su interfaz web, no para
    descargar. En Docker se instala en la imagen (Dockerfile); si el
    despliegue es Python nativo (Render) y falta, se auto-instala aquí una
    sola vez por proceso.
    """
    global _SPOTDL_INSTALL_ATTEMPTED
    if _spotdl_available():
        return True
    if _SPOTDL_INSTALL_ATTEMPTED:
        return False
    _SPOTDL_INSTALL_ATTEMPTED = True
    cb = log_callback or (lambda m: None)
    try:
        _safe_log(cb, "  spotDL no está instalado en el servidor. Instalando spotDL (una vez)...")
        res = subprocess.run(
            [sys.executable, "-m", "pip", "install", "--no-deps", f"spotdl=={SPOTDL_VERSION}"],
            capture_output=True, text=True, timeout=300,
        )
        if _spotdl_available():
            _safe_log(cb, f"  ✓ spotDL {SPOTDL_VERSION} instalado en el servidor.")
            return True
        _safe_log(cb, f"  ERROR: no se pudo instalar spotDL ({(res.stderr or res.stdout or '').strip()[:160]}).")
    except Exception as exc:
        _safe_log(cb, f"  ERROR: no se pudo instalar spotDL ({exc}).")
    return False


def _classify_download_error(text: str) -> str:
    """Traduce un error técnico de descarga a un mensaje claro en español sencillo."""
    low = (text or "").lower()
    if "cancel" in low:
        return "Cancelado por el usuario."
    if "spotdl no está instalado" in low or ("no module named" in low and "spotdl" in low):
        return "Falta un componente de descarga en el servidor. Reintenta en unos minutos."
    if any(t in low for t in ("sign in to confirm", "not a bot", "confirm you're not a bot", "confirm you are not a bot", "http error 403", "403 forbidden", "forbidden")):
        return NO_COOKIES_FINAL_MESSAGE
    if "drm protected" in low or "drm" in low:
        return "La pista tiene protección DRM en SoundCloud y no se puede descargar."
    if "429" in low or "too many requests" in low:
        return "Demasiadas peticiones seguidas. Espera un par de minutos y vuelve a intentarlo."
    if "timeout" in low or "timed out" in low:
        return "La descarga tardó demasiado en responder. Vuelve a intentarlo."
    if any(t in low for t in ("video unavailable", "this video is not available", "private video")):
        return "El vídeo o pista no está disponible o es privado."
    if any(t in low for t in ("no results", "no se encontraron", "not found", "404")):
        return "No se encontró el audio de esta canción. Prueba con otro enlace."
    if "30s" in low or "30 s" in low:
        return "Solo había un adelanto de 30 segundos en SoundCloud (Go+)."
    if "ssl" in low or "certificate" in low:
        return "Error temporal de conexión segura. Reintenta en unos minutos."
    return (text or "No se pudo descargar esta canción tras probar todas las vías.").strip()[:200]


class _DownloadCancelled(Exception):
    """Excepción interna para detener yt-dlp al instante al cancelar."""


def _ytdlp_opts_for_client(base_opts: dict[str, Any], client: str, strip_cookies: bool = False) -> dict[str, Any]:
    """Copia de las opciones de yt-dlp usando un cliente concreto de YouTube.

    En yt-dlp 2026, clientes como visionos, ios_producer, tv_downgraded y
    tv_samsung no exigen PO Token (GVS_PO_TOKEN_POLICY.required=False).
    """
    opts = dict(base_opts)
    if strip_cookies:
        opts.pop("cookiefile", None)
    if opts.get("cookiefile"):
        return opts
    opts["extractor_args"] = {"youtube": {"player_client": [client]}}
    return opts


def _is_bot_block_error(text: str) -> bool:
    """True si el error indica bloqueo 403 / bot / formato no disponible del cliente actual."""
    low = (text or "").lower()
    return any(
        t in low
        for t in (
            "not a bot",
            "confirm you're not a bot",
            "confirm you are not a bot",
            "sign in to confirm",
            "http error 403",
            "403 forbidden",
            "requested format is not available",
            "no player url available",
            "page needs to be reloaded",
            "new_player_ytcfg",
        )
    )


def _ytdlp_download_with_clients(
    url: str,
    base_opts: dict[str, Any],
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
) -> tuple[bool, str]:
    """Descarga con yt-dlp probando cookies (1 vez si hay) y luego clientes sin PO Token.

    Responde al instante a cancel_event mediante progress_hooks y no entra en bucle
    cuando YouTube bloquea un cliente (pasa al siguiente en segundos).
    """
    import yt_dlp

    def _with_cancel(opts_in: dict[str, Any]) -> dict[str, Any]:
        o = dict(opts_in)
        o.setdefault("socket_timeout", 15)
        o.setdefault("retries", 1)
        if cancel_event is not None:
            def _hook(_d: dict[str, Any]) -> None:
                if cancel_event.is_set():
                    raise _DownloadCancelled("Cancelado por el usuario.")
            hooks = list(o.get("progress_hooks") or [])
            hooks.append(_hook)
            o["progress_hooks"] = hooks
        return o

    if cancel_event and cancel_event.is_set():
        return False, "Cancelado por el usuario."

    last_err = ""
    # 1) Si hay cookies configuradas, copiar a un archivo temporal aislado por llamada
    # (yt-dlp reescribe cookiefile al cerrar; con 4 hilos paralelos corrompería el compartido).
    if base_opts.get("cookiefile") and Path(str(base_opts["cookiefile"])).is_file():
        import tempfile
        tmp_cookie: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(mode="wb", suffix=".txt", delete=False) as tf:
                tf.write(Path(str(base_opts["cookiefile"])).read_bytes())
                tmp_cookie = Path(tf.name)
            cookie_opts = dict(base_opts)
            cookie_opts["cookiefile"] = str(tmp_cookie)
            with yt_dlp.YoutubeDL(_with_cancel(cookie_opts)) as ydl:
                ydl.download([url])
            return True, ""
        except _DownloadCancelled:
            return False, "Cancelado por el usuario."
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            if not _is_bot_block_error(last_err) and "netscape" not in last_err.lower():
                return False, last_err
            log_callback("  YouTube rechazó la sesión con cookies; probando clientes sin cookies...")
        finally:
            if tmp_cookie is not None:
                tmp_cookie.unlink(missing_ok=True)

    # 2) Clientes sin cookies y sin requisito de PO Token en yt-dlp 2026.
    for client in YTDLP_NO_COOKIE_CLIENTS:
        if cancel_event and cancel_event.is_set():
            return False, "Cancelado por el usuario."
        try:
            c_opts = _with_cancel(_ytdlp_opts_for_client(base_opts, client, strip_cookies=True))
            with yt_dlp.YoutubeDL(c_opts) as ydl:
                ydl.download([url])
            return True, ""
        except _DownloadCancelled:
            return False, "Cancelado por el usuario."
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            if not _is_bot_block_error(last_err):
                break
            log_callback(f"  YouTube bloqueó el cliente {client}; probando el siguiente...")
    return False, last_err


def ensure_ffmpeg(log_callback: Callable[[str], None] = print) -> bool:
    """Garantiza que ffmpeg esté disponible en PATH para spotdl y librosa."""
    if shutil.which("ffmpeg"):
        return True

    local_ffmpeg = _find_spotdl_ffmpeg()
    if local_ffmpeg:
        os.environ["PATH"] = f"{local_ffmpeg.parent}{os.pathsep}{os.environ.get('PATH', '')}"
        return True

    log_callback("FFmpeg no detectado en el sistema. Descargando automáticamente con spotDL...")
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    result = subprocess.run(
        [*_spotdl_cmd_prefix(), "--download-ffmpeg"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        creationflags=creationflags,
    )
    local_ffmpeg = _find_spotdl_ffmpeg()
    if local_ffmpeg:
        os.environ["PATH"] = f"{local_ffmpeg.parent}{os.pathsep}{os.environ.get('PATH', '')}"
        log_callback(f"FFmpeg listo en: {local_ffmpeg}")
        return True
    if shutil.which("ffmpeg"):
        return True

    log_callback(
        f"Advertencia: No se pudo verificar FFmpeg ({result.stderr.strip() or 'sin salida'})."
    )
    return False


def _quick_audio_fingerprint(file_path: Path) -> str:
    """Calcula una huella rápida (tamaño + primeros/últimos 64 KB) para deduplicar sin falsos positivos."""
    stat = file_path.stat()
    hasher = hashlib.blake2b(digest_size=16)
    hasher.update(str(stat.st_size).encode("ascii"))
    hasher.update(file_path.suffix.lower().encode("utf-8"))
    with file_path.open("rb") as fh:
        head = fh.read(65536)
        hasher.update(head)
        if stat.st_size > 131072:
            fh.seek(-65536, os.SEEK_END)
            hasher.update(fh.read(65536))
    return hasher.hexdigest()


def _deduplicate_paths(paths: list[Path]) -> tuple[list[Path], int]:
    deduplicated: list[Path] = []
    seen: set[str] = set()
    skipped = 0
    for candidate in paths:
        try:
            fp_hash = _quick_audio_fingerprint(candidate)
        except OSError:
            continue
        if fp_hash in seen:
            skipped += 1
            continue
        seen.add(fp_hash)
        deduplicated.append(candidate)
    return deduplicated, skipped


# =============================================================================
# DESCARGA SPOTIFY CON FILTRO DE DURACIÓN (±N s) Y CALIDAD MÍNIMA
# =============================================================================
# El marcador [sp-<track_id>-<duracion>] permite comparar cada archivo descargado con la
# duración oficial del track en Spotify y reintentar con el siguiente proveedor de audio.
SPOTDL_OUTPUT_TEMPLATE = "{artists} - {title} [sp-{track-id}-{duration}].{output-ext}"
PRIMARY_AUDIO_PROVIDERS = ["youtube-music"]
FALLBACK_AUDIO_PROVIDERS = ["youtube-music", "youtube", "soundcloud", "bandcamp"]
# Clientes de yt-dlp 2026 que NO exigen PO Token (GVS_PO_TOKEN_POLICY.required=False)
# ni cookies: visionos, ios_producer, tv_downgraded, tv_samsung, más web_safari (HLS)
# y android_vr como respaldo final.
YTDLP_NO_COOKIE_CLIENTS = ["visionos", "ios_producer", "tv_downgraded", "tv_samsung", "web_safari", "android_vr"]
# Mensaje final claro, en español sencillo y sin tecnicismos, si YouTube bloquea
# la IP del servidor en todas las vías disponibles.
NO_COOKIES_FINAL_MESSAGE = (
    "YouTube bloqueó la descarga desde el servidor para esta canción y las alternativas "
    "(SoundCloud sin DRM) tampoco tenían la pista completa disponible. "
    "Puedes intentarlo de nuevo en unos minutos o probar con otro enlace."
)
LOSSY_FORMATS = {"mp3", "m4a"}
SPOTDL_ALLOWED_BITRATES = [128, 160, 192, 224, 256, 320]
SPOTDL_BATCH_SIZE = 60
ACCOUNT_SOURCE_KINDS = {"spotify_account_playlist", "spotify_liked"}
MIN_VALID_AUDIO_BYTES = 100 * 1024  # 100 KB mínimo para considerar un audio completo
TRACK_DOWNLOAD_TIMEOUT_SEC = 180
MAX_DOWNLOAD_WORKERS = 4


def sanitize_filename_stem(stem: str, max_len: int = 120) -> str:
    """Elimina caracteres prohibidos en Windows, normaliza espacios raros (\\xa0) y recorta a max_len."""
    forbidden = set(r'\/:*?"<>|')
    norm = (stem or "").replace("\xa0", " ").replace("\u200b", "")
    cleaned = "".join((" " if c in "\t\r\n" else c) for c in norm if c not in forbidden and ord(c) >= 32)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip().rstrip(".")
    if not cleaned:
        return "Track"
    return cleaned[:max_len].strip().rstrip(".") or "Track"


def _resolve_spotify_playlist_via_spotapi(
    playlist_id: str,
    log_callback: Callable[[str], None] | None = None,
) -> list[dict[str, Any]]:
    """
    Resuelve TODAS las páginas de una playlist pública de Spotify (>100 pistas incluidas)
    usando spotapi (GraphQL paginado) sin requerir cuenta Premium ni OAuth.
    """
    _ensure_ssl_ca_env()
    try:
        import spotapi
        pub = spotapi.PublicPlaylist(playlist_id)
        pages = list(pub.paginate_playlist())
    except Exception:
        return []

    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for page in pages:
        items = page.get("items") if isinstance(page, dict) else (page if isinstance(page, list) else [])
        for wrapper in (items or []):
            if not isinstance(wrapper, dict):
                continue
            item_v2 = (wrapper.get("itemV2") or {}).get("data") or {}
            typename = str(item_v2.get("__typename") or "")
            if typename and typename not in ("Track", "LocalTrack"):
                continue
            if typename == "LocalTrack":
                _safe_log(log_callback, f"  ⚠ Archivo local de Spotify omitido: {item_v2.get('name', '?')}")
                continue
            playability = item_v2.get("playability") or {}
            if playability.get("playable") is False:
                _safe_log(log_callback, f"  ⚠ Pista no disponible en Spotify omitida: {item_v2.get('name', '?')}")
                continue
            uri = str(item_v2.get("uri") or "")
            tid = uri.split(":")[-1] if uri.startswith("spotify:track:") else ""
            if not tid or tid in seen:
                continue
            seen.add(tid)

            title = str(item_v2.get("name") or "").strip() or "Sin título"
            artist_items = ((item_v2.get("artists") or {}).get("items")) or []
            artists = [
                str(((a.get("profile") or {}).get("name")) or "").strip()
                for a in artist_items
                if isinstance(a, dict) and ((a.get("profile") or {}).get("name"))
            ]
            artist = ", ".join(artists) if artists else "Unknown Artist"
            dur_ms = int(((item_v2.get("trackDuration") or {}).get("totalMilliseconds")) or 0)

            cover_url: str | None = None
            sources = (((item_v2.get("albumOfTrack") or {}).get("coverArt") or {}).get("sources")) or []
            if isinstance(sources, list) and sources:
                best = max(
                    (s for s in sources if isinstance(s, dict) and s.get("url")),
                    key=lambda s: int(s.get("width") or 0) * int(s.get("height") or 0),
                    default=None,
                )
                if best:
                    cover_url = str(best["url"])

            entries.append({
                "id": tid,
                "url": f"https://open.spotify.com/track/{tid}",
                "artist": artist,
                "title": title,
                "query": f"{artist} - {title}",
                "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
                "cover_url": cover_url,
            })
    return entries


def resolve_public_spotify_entries(
    url: str,
    log_callback: Callable[[str], None] | None = None,
) -> list[dict[str, Any]]:
    """
    Extrae la lista completa de pistas de un enlace público de Spotify (playlist, álbum o track).
    Usa paginación completa (spotapi) para playlists de cualquier tamaño (>100 pistas) y
    respaldo directo por embed (__NEXT_DATA__) para álbumes, canciones o fallos de red.
    """
    _ensure_ssl_ca_env()
    parsed = parse_spotify_url(url, resolve_redirects=True)
    if not parsed or parsed["kind"] not in ("playlist", "album", "track"):
        return []

    kind = parsed["kind"]
    sid = parsed["id"]

    if kind == "playlist":
        paginated = _resolve_spotify_playlist_via_spotapi(sid, log_callback=log_callback)
        if paginated:
            return paginated

    embed_url = f"https://open.spotify.com/embed/{kind}/{sid}"
    try:
        req = urllib.request.Request(
            embed_url,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PioneerUSBSync/2.0"},
        )
        with urllib.request.urlopen(req, timeout=12.0) as resp:
            html = resp.read().decode("utf-8", errors="replace")
        m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html)
        if not m:
            return []
        payload = json.loads(m.group(1))
        entity = payload["props"]["pageProps"]["state"]["data"]["entity"]
    except Exception:
        return []

    entity_cover: str | None = None
    cov_sources = ((entity.get("coverArt") or {}).get("sources")) or []
    if isinstance(cov_sources, list) and cov_sources:
        first_cov = next((s.get("url") for s in cov_sources if isinstance(s, dict) and s.get("url")), None)
        if first_cov:
            entity_cover = str(first_cov)

    entries: list[dict[str, Any]] = []
    seen: set[str] = set()

    if kind == "track":
        title = str(entity.get("title") or entity.get("name") or "").strip()
        artists_raw = entity.get("artists") or []
        if artists_raw and isinstance(artists_raw, list):
            artist = ", ".join(str(a.get("name") or "").strip() for a in artists_raw if isinstance(a, dict) and a.get("name"))
        else:
            artist = str(entity.get("subtitle") or "").strip()
        artist = artist or "Unknown Artist"
        dur_ms = int(entity.get("duration") or 0)
        if title:
            entries.append({
                "id": sid,
                "url": f"https://open.spotify.com/track/{sid}",
                "artist": artist,
                "title": title,
                "query": f"{artist} - {title}",
                "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
                "cover_url": entity_cover,
            })
        return entries

    track_list = entity.get("trackList") or []
    for item in track_list:
        if not isinstance(item, dict):
            continue
        if item.get("isPlayable") is False:
            _safe_log(log_callback, f"  ⚠ Pista no disponible en Spotify omitida: {item.get('title', '?')}")
            continue
        uri = str(item.get("uri") or "")
        tid = uri.split(":")[-1] if uri.startswith("spotify:track:") else ""
        if not tid:
            _safe_log(log_callback, f"  ⚠ Elemento sin ID de track omitido: {item.get('title', '?')}")
            continue
        if tid in seen:
            continue
        seen.add(tid)
        title = str(item.get("title") or "").strip() or "Sin título"
        artist = str(item.get("subtitle") or "").strip() or "Unknown Artist"
        dur_ms = int(item.get("duration") or 0)
        entries.append({
            "id": tid,
            "url": f"https://open.spotify.com/track/{tid}",
            "artist": artist,
            "title": title,
            "query": f"{artist} - {title}",
            "duration_sec": round(dur_ms / 1000.0, 1) if dur_ms > 0 else None,
            "cover_url": entity_cover,
        })
    return entries


@dataclass
class DownloadQuality:
    """Parámetros de filtrado de calidad aplicados a cada pista descargada."""
    duration_tolerance_sec: float = 5.0
    min_bitrate_kbps: int = 192
    clean_metadata: bool = True
    cookie_file: str = ""
    spectral_cutoff_min_hz: int = 14500
    only_verified_results: bool = True
    primary_providers: list[str] = field(default_factory=lambda: list(PRIMARY_AUDIO_PROVIDERS))
    fallback_providers: list[str] = field(default_factory=lambda: list(FALLBACK_AUDIO_PROVIDERS))


def effective_spotdl_bitrate(fmt: str, requested: str, min_kbps: int) -> str | None:
    """Bitrate a pedir a spotDL: en M4A usa 'disable' para conservar el AAC nativo sin recodificar."""
    if fmt == "m4a":
        return "disable"
    if fmt not in LOSSY_FORMATS:
        return None
    try:
        req = int(str(requested).lower().rstrip("k"))
    except ValueError:
        req = 320
    target = max(req, int(min_kbps))
    for allowed in SPOTDL_ALLOWED_BITRATES:
        if allowed >= target:
            return f"{allowed}k"
    return "320k"


def probe_audio_details(file_path: Path) -> dict[str, Any]:
    """Devuelve duración, bitrate, sample_rate y formato/códec leyendo la cabecera del archivo."""
    ext = file_path.suffix.lower().lstrip(".").upper()
    codec = "AAC" if ext == "M4A" else (ext or "AUDIO")
    try:
        meta = MutagenFile(file_path)
        if meta is None or getattr(meta, "info", None) is None:
            return {"duration_sec": None, "bitrate_kbps": None, "sample_rate_hz": None, "codec": codec}
        length = float(getattr(meta.info, "length", 0.0) or 0.0) or None
        br = getattr(meta.info, "bitrate", 0) or 0
        sr = getattr(meta.info, "sample_rate", 0) or 0
        return {
            "duration_sec": length,
            "bitrate_kbps": (int(round(br / 1000)) if br else None),
            "sample_rate_hz": (int(sr) if sr else None),
            "codec": codec,
        }
    except Exception:
        return {"duration_sec": None, "bitrate_kbps": None, "sample_rate_hz": None, "codec": codec}


def probe_audio(file_path: Path) -> tuple[float | None, int | None]:
    """Devuelve (duración en segundos, bitrate en kbps) leyendo solo la cabecera del archivo."""
    info = probe_audio_details(file_path)
    return info["duration_sec"], info["bitrate_kbps"]


def detect_spectral_cutoff_hz(file_path: Path) -> float | None:
    """
    Analiza el espectrograma de un fragmento central (hasta 15 s) a frecuencia de muestreo nativa
    para estimar el corte de frecuencias agudas (Hz) y detectar transcodes de baja calidad (<14.5 kHz).
    """
    try:
        import librosa
        import numpy as np

        dur, _ = probe_audio(file_path)
        offset = max(0.0, (float(dur) * 0.5 - 7.5)) if dur and dur > 16.0 else 0.0
        y, sr = librosa.load(str(file_path), sr=None, mono=True, offset=offset, duration=15.0)
        if len(y) < 4096 or sr < 24000:
            return None
        rms = float(np.sqrt(np.mean(y ** 2)))
        if rms < 1e-4:
            return None

        n_fft = 4096
        hop = 2048
        spec = np.abs(librosa.stft(y, n_fft=n_fft, hop_length=hop)) ** 2
        mean_pow = np.mean(spec, axis=1)
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / float(sr))

        ref_mask = (freqs >= 1000.0) & (freqs <= 8000.0)
        if not np.any(ref_mask):
            return None
        ref_energy = float(np.max(mean_pow[ref_mask]))
        if ref_energy <= 1e-12:
            return None

        # Umbral de -52 dB respecto a la energía media-alta (1-8 kHz)
        thresh = ref_energy * (10.0 ** (-52.0 / 10.0))
        nyquist = float(sr) / 2.0
        cutoff_hz = 0.0
        band_hz = 250.0
        f_hi = min(nyquist, 22000.0)
        while f_hi >= 6000.0:
            f_lo = f_hi - band_hz
            mask = (freqs >= f_lo) & (freqs < f_hi)
            if np.any(mask) and float(np.mean(mean_pow[mask])) >= thresh:
                cutoff_hz = f_hi
                break
            f_hi -= band_hz
        return round(cutoff_hz, 0) if cutoff_hz > 0.0 else 6000.0
    except Exception:
        return None


def check_track_quality(
    file_path: Path,
    expected_sec: float | None,
    tolerance_sec: float,
    min_bitrate_kbps: int,
    check_bitrate: bool = True,
    spectral_cutoff_min_hz: int = 0,
) -> tuple[bool, str]:
    """Valida duración frente a la oficial de Spotify (±tolerancia), bitrate mínimo y corte espectral."""
    duration, bitrate = probe_audio(file_path)
    if expected_sec and duration is not None and tolerance_sec > 0:
        diff = abs(duration - float(expected_sec))
        if diff > tolerance_sec:
            return False, (
                f"duración {duration:.0f}s vs oficial {float(expected_sec):.0f}s "
                f"(difiere {diff:.0f}s > ±{tolerance_sec:.0f}s)"
            )
    if check_bitrate and bitrate is not None and min_bitrate_kbps > 0 and bitrate < min_bitrate_kbps:
        return False, f"calidad {bitrate} kbps < mínimo {min_bitrate_kbps} kbps"
    if spectral_cutoff_min_hz > 0:
        cutoff = detect_spectral_cutoff_hz(file_path)
        if cutoff is not None and cutoff < float(spectral_cutoff_min_hz):
            return False, (
                f"espectro cortado a {cutoff / 1000.0:.1f} kHz "
                f"(< {spectral_cutoff_min_hz / 1000.0:.1f} kHz, posible falsa calidad)"
            )
    return True, ""


def _audio_files_in(folder: Path) -> list[Path]:
    return sorted(
        p for p in folder.rglob("*")
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS and p.stat().st_size > 0
    )


def _resolve_ascii_ca_bundle() -> str | None:
    """
    En Windows, libcurl/curl_cffi falla con error 77 si la ruta a cacert.pem contiene
    caracteres no-ASCII (ej. 'C:\\Users\\Simón\\...'). Convierte la ruta al formato corto 8.3
    (o la copia a una ruta ASCII temporal) para garantizar SSL válido en spotDL/yt-dlp.
    """
    if sys.platform != "win32":
        return None
    try:
        import certifi
        orig = Path(certifi.where())
        if not orig.is_file():
            return None
        try:
            str(orig).encode("ascii")
            return str(orig)
        except UnicodeEncodeError:
            pass
        import ctypes
        buf = ctypes.create_unicode_buffer(512)
        if ctypes.windll.kernel32.GetShortPathNameW(str(orig), buf, len(buf)) > 0 and buf.value:
            try:
                buf.value.encode("ascii")
                return buf.value
            except UnicodeEncodeError:
                pass
        # Respaldo si las rutas cortas 8.3 están desactivadas en el volumen
        import tempfile
        ascii_dir = Path(tempfile.gettempdir()) / "pioneer_usb_sync_ssl"
        try:
            str(ascii_dir).encode("ascii")
        except UnicodeEncodeError:
            ascii_dir = Path(os.environ.get("ProgramData", "C:\\ProgramData")) / "PioneerUSBSync"
        ascii_dir.mkdir(parents=True, exist_ok=True)
        dest = ascii_dir / "cacert.pem"
        if not dest.exists() or dest.stat().st_size != orig.stat().st_size:
            shutil.copy2(orig, dest)
        return str(dest)
    except Exception:
        return None


_SSL_ENV_READY = False


def _ensure_ssl_ca_env() -> None:
    """Configura el bundle CA ASCII y UTF-8 seguro en el proceso actual (curl_cffi / spotapi / Windows cp1252)."""
    global _SSL_ENV_READY
    if _SSL_ENV_READY:
        return
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
    ca = _resolve_ascii_ca_bundle()
    if ca:
        os.environ.setdefault("CURL_CA_BUNDLE", ca)
        os.environ.setdefault("SSL_CERT_FILE", ca)
        os.environ.setdefault("REQUESTS_CA_BUNDLE", ca)
    py_bin = str(Path(sys.executable).parent)
    cur_path = os.environ.get("PATH", "")
    if py_bin and py_bin not in cur_path.split(os.pathsep):
        os.environ["PATH"] = f"{py_bin}{os.pathsep}{cur_path}" if cur_path else py_bin
    _SSL_ENV_READY = True


def _safe_log(cb: Callable[[str], None] | None, msg: str) -> None:
    """Invoca log_callback protegiendo contra consolas Windows cp1252 o sys.stdout=None."""
    if cb is None:
        return
    try:
        cb(msg)
    except UnicodeEncodeError:
        ascii_msg = (
            msg.replace("✓", "[OK]")
            .replace("✗", "[ERROR]")
            .replace("⚠", "[AVISO]")
            .encode("ascii", errors="replace")
            .decode("ascii")
        )
        try:
            cb(ascii_msg)
        except Exception:
            pass
    except Exception:
        pass


def _run_spotdl(
    queries: list[str],
    out_dir: Path,
    fmt: str,
    bitrate: str | None,
    log_callback: Callable[[str], None],
    line_callback: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
    audio_providers: list[str] | None = None,
    cookie_file: str = "",
    only_verified_results: bool = True,
    timeout_sec: int = TRACK_DOWNLOAD_TIMEOUT_SEC,
) -> tuple[int, str]:
    if not _ensure_spotdl(log_callback):
        return -1, "spotDL no está instalado en el servidor"
    cmd = [
        *_spotdl_cmd_prefix(), "download", *queries,
        "--output", str(out_dir / SPOTDL_OUTPUT_TEMPLATE),
        "--format", fmt,
    ]
    if bitrate:
        cmd.extend(["--bitrate", bitrate])
    providers = audio_providers or PRIMARY_AUDIO_PROVIDERS
    cmd.extend(["--audio", *providers])
    if only_verified_results and "youtube-music" in providers:
        cmd.append("--only-verified-results")
    if cookie_file and Path(cookie_file).is_file():
        cmd.extend(["--cookie-file", cookie_file])
    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)
    if ffmpeg_bin:
        cmd.extend(["--ffmpeg", ffmpeg_bin])
    # Sin letras: spotDL 4.4.1 instancia el proveedor AZLyrics al arrancar
    # (Downloader.__init__) y AZLyrics se rompe con TooManyRedirects, lo que
    # tumba TODA la descarga con código 1 aunque las letras no hagan falta.
    # ``--lyrics`` sin valores deja la lista de proveedores vacía (nargs="*"),
    # verificado en local: sin él spotDL muere en AzLyrics.__init__; con él
    # llega a procesar la consulta. Debe ir EL ÚLTIMO, porque nargs="*" se
    # comería cualquier argumento que viniera después.
    cmd.append("--lyrics")

    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    ca_bundle = _resolve_ascii_ca_bundle()
    if ca_bundle:
        env["CURL_CA_BUNDLE"] = ca_bundle
        env["SSL_CERT_FILE"] = ca_bundle
        env["REQUESTS_CA_BUNDLE"] = ca_bundle

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        process = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env,
            creationflags=creationflags,
        )
    except OSError as exc:
        msg = _classify_download_error(f"no se pudo lanzar spotDL ({exc})")
        log_callback(f"  ERROR: {msg}.")
        return -1, msg

    timed_out = threading.Event()
    rate_limited = threading.Event()
    stop_watcher = threading.Event()

    def _kill_on_timeout() -> None:
        timed_out.set()
        try:
            process.kill()
        except Exception:
            pass

    def _watch_cancel() -> None:
        while not stop_watcher.wait(0.2):
            if cancel_event and cancel_event.is_set():
                try:
                    process.kill()
                except Exception:
                    pass
                break

    timer = threading.Timer(float(max(30, timeout_sec)), _kill_on_timeout)
    timer.daemon = True
    timer.start()
    watcher = threading.Thread(target=_watch_cancel, daemon=True)
    watcher.start()
    last_err = ""
    try:
        assert process.stdout is not None
        for line in process.stdout:
            if cancel_event and cancel_event.is_set():
                try:
                    process.kill()
                except Exception:
                    pass
                break
            clean_line = line.strip()
            if clean_line:
                log_callback(f"  {clean_line}")
                low = clean_line.lower()
                if any(tok in low for tok in ("azlyrics", "toomanyredirects", "lyrics")):
                    log_callback("  ADVERTENCIA: spotDL falló buscando letras (no hacen falta para el audio); se sigue con la descarga.")
                if any(tok in low for tok in ("rate/request limit", "retry will occur after", "86400")):
                    rate_limited.set()
                    last_err = "Spotify aplicó límite de peticiones (24h) a spotDL; pasando al respaldo sin API de Spotify."
                    log_callback(f"  ADVERTENCIA: {last_err}")
                    try:
                        process.kill()
                    except Exception:
                        pass
                    break
                if any(tok in low for tok in ("error", "429", "not a bot", "timeout", "unavailable", "no results")):
                    last_err = _classify_download_error(clean_line[:200])
                if line_callback and any(
                    tok in low for tok in ("downloaded", "skipping", "found", "processing")
                ):
                    line_callback(clean_line[:72])
        rc = process.wait()
    finally:
        stop_watcher.set()
        timer.cancel()

    if rate_limited.is_set():
        return -3, last_err
    if timed_out.is_set():
        return -2, _classify_download_error(f"timeout tras {timeout_sec}s")
    return rc, last_err


def _find_track_files(target_dir: Path, track_id: str) -> list[Path]:
    return [
        p for p in _audio_files_in(target_dir)
        if (parse_spotdl_marker(p.stem) or ("", 0))[0] == track_id
    ]


def _ensure_mp3_and_cleanup_m4a(
    file_path: Path,
    mp3_bitrate: str,
    log_callback: Callable[[str], None] | None = None,
) -> Path:
    """Si el archivo es .m4a y se requiere MP3, lo convierte a .mp3 y elimina el .m4a."""
    if file_path.suffix.lower() != ".m4a" or not file_path.exists():
        return file_path
    mp3_path = file_path.with_suffix(".mp3")
    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else "ffmpeg")
    br = str(mp3_bitrate or "320k")
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    try:
        res = subprocess.run(
            [ffmpeg_bin, "-y", "-i", str(file_path), "-vn", "-codec:a", "libmp3lame", "-b:a", br, str(mp3_path)],
            capture_output=True,
            text=True,
            timeout=180,
            creationflags=creationflags,
            check=False,
        )
        if res.returncode == 0 and mp3_path.exists() and mp3_path.stat().st_size >= MIN_VALID_AUDIO_BYTES:
            file_path.unlink(missing_ok=True)
            if log_callback:
                log_callback(f"  Convertido M4A -> MP3 ({br}) y eliminado M4A: {mp3_path.name}")
            return mp3_path
    except Exception:
        pass
    return file_path


def _apply_spotify_tags_and_cover(
    file_path: Path,
    artist: str,
    title: str,
    cover_url: str | None = None,
) -> None:
    """Escribe Artista/Título limpios de Spotify e incrusta la portada si el archivo aún no tiene una."""
    if not file_path.exists():
        return
    ext = file_path.suffix.lower()
    cover_bytes: bytes | None = None
    if cover_url:
        try:
            req = urllib.request.Request(cover_url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                if resp.status == 200:
                    cover_bytes = resp.read()
        except Exception:
            cover_bytes = None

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


def _search_ytmusic_candidates(
    artist: str,
    title: str,
    expected_sec: float | None,
    only_verified: bool,
    tolerance_sec: float,
) -> list[tuple[str, str]]:
    """
    Busca candidatos en YouTube Music (primero 'songs' verificadas, luego 'videos')
    sin depender de spotDL ni tokens de sesión de Spotify.
    Devuelve lista de (url, etiqueta_fuente) ordenadas de mejor a peor coincidencia.
    """
    _ensure_ssl_ca_env()
    try:
        from ytmusicapi import YTMusic
    except ImportError:
        return []

    query = f"{artist} - {title}".strip(" -")
    target_low = f"{artist} {title}".lower()
    unwanted_mods = ("karaoke", "8d audio", "nightcore", "instrumental", "acapella", "sped up", "slowed")
    results_out: list[tuple[float, str, str]] = []

    try:
        ytm = YTMusic()
    except Exception:
        return []

    song_tol = max(12.0, float(tolerance_sec or 12.0))
    vid_tol = max(25.0, song_tol * 2.0)
    tiers: list[tuple[str, float, str]] = [
        ("songs", song_tol, "youtube-music"),
        ("videos", vid_tol, "youtube-video"),
    ]

    seen_vids: set[str] = set()
    for flt, tol, label in tiers:
        try:
            hits = ytm.search(query, filter=flt, limit=6) or []
        except Exception:
            continue
        for idx, h in enumerate(hits):
            if not isinstance(h, dict):
                continue
            vid = str(h.get("videoId") or "").strip()
            if not vid or vid in seen_vids:
                continue
            h_title = str(h.get("title") or "")
            h_artists = " ".join(str(a.get("name") or "") for a in (h.get("artists") or []) if isinstance(a, dict))
            cand_low = f"{h_artists} {h_title}".lower()

            if any(mod in cand_low and mod not in target_low for mod in unwanted_mods):
                continue

            dur_s = h.get("duration_seconds")
            if dur_s is None and h.get("duration"):
                parts = [int(x) for x in str(h["duration"]).split(":") if x.isdigit()]
                if len(parts) == 2:
                    dur_s = parts[0] * 60 + parts[1]
                elif len(parts) == 3:
                    dur_s = parts[0] * 3600 + parts[1] * 60 + parts[2]

            penalty = idx * 1.5 + (0.0 if flt == "songs" else 8.0)
            if expected_sec and dur_s:
                diff = abs(float(dur_s) - float(expected_sec))
                if diff > tol:
                    continue
                penalty += diff * 0.6
            elif dur_s and (float(dur_s) < 35.0 or float(dur_s) > 900.0):
                continue

            seen_vids.add(vid)
            url_prefix = "https://music.youtube.com/watch?v=" if flt == "songs" else "https://www.youtube.com/watch?v="
            results_out.append((penalty, f"{url_prefix}{vid}", label))

        if flt == "songs" and results_out:
            break

    results_out.sort(key=lambda x: x[0])
    return [(u, lbl) for _, u, lbl in results_out[:3]]


def _run_ytdlp_fallback(
    entry: dict[str, Any],
    target_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    cookie_file: str,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
) -> tuple[Path | None, str]:
    """Respaldo directo con yt-dlp buscando entre los 5 primeros resultados por duración coherente."""
    _ensure_ssl_ca_env()
    try:
        import yt_dlp
    except ImportError:
        return None, "yt-dlp no disponible"

    tid = str(entry.get("id") or "")
    artist = str(entry.get("artist") or "Unknown Artist")
    title = str(entry.get("title") or "Track")
    expected = float(entry.get("duration_sec") or 0) or None
    dur = int(round(expected or 0))
    # max_len=58 garantiza rutas < 220 caracteres en Windows (evita fallo MAX_PATH=260)
    base_stem = sanitize_filename_stem(f"{artist} - {title}", max_len=58)
    marker = f" [sp-{tid}-{dur}]" if tid else ""
    out_stem = f"{base_stem}{marker}"
    out_tmpl = str(target_dir / f"{out_stem}.%(ext)s")

    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)
    search_query = f"ytsearch5:{artist} - {title} audio"
    chosen_url = f"ytsearch1:{artist} - {title} audio"
    try:
        probe_opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "extract_flat": True,
            "socket_timeout": 15,
        }
        with yt_dlp.YoutubeDL(probe_opts) as ydl_p:
            s_info = ydl_p.extract_info(search_query, download=False)
        s_entries = [e for e in ((s_info or {}).get("entries") or []) if isinstance(e, dict)]
        best_url = None
        best_diff = 9999.0
        for e in s_entries:
            e_dur = e.get("duration")
            e_url = e.get("url") or (f"https://www.youtube.com/watch?v={e['id']}" if e.get("id") else None)
            if not e_url:
                continue
            if expected and e_dur:
                diff = abs(float(e_dur) - expected)
                if diff < best_diff and diff <= 45.0:
                    best_diff = diff
                    best_url = str(e_url)
            elif e_dur and 40.0 <= float(e_dur) <= 900.0:
                best_url = str(e_url)
                break
        if best_url:
            chosen_url = best_url
    except Exception:
        pass

    postprocessors: list[dict[str, Any]] = []
    if fmt == "m4a":
        postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": "m4a"})
    elif fmt in ("mp3", "flac", "wav"):
        br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
        postprocessors.append({
            "key": "FFmpegExtractAudio",
            "preferredcodec": fmt,
            **({"preferredquality": br_num} if fmt == "mp3" else {}),
        })
    if fmt in ("mp3", "m4a", "flac"):
        postprocessors.append({"key": "EmbedThumbnail"})

    ydl_opts: dict[str, Any] = {
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": out_tmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "writethumbnail": fmt in ("mp3", "m4a", "flac"),
        "socket_timeout": 30,
        "retries": 2,
        "keepvideo": False,
        "postprocessors": postprocessors,
    }
    if ffmpeg_bin:
        ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
    if cookie_file and Path(cookie_file).is_file():
        ydl_opts["cookiefile"] = cookie_file

    download_ok, last_err = _ytdlp_download_with_clients(
        chosen_url, ydl_opts, log_callback, cancel_event=cancel_event
    )
    if not download_ok:
        return None, _classify_download_error(last_err or "respaldo YouTube falló")

    candidates = _find_track_files(target_dir, tid) if tid else [
        p for p in _audio_files_in(target_dir) if p.stem.startswith(base_stem[:25])
    ]
    for cand in candidates:
        if cand.stat().st_size >= MIN_VALID_AUDIO_BYTES:
            if fmt == "mp3" and cand.suffix.lower() == ".m4a":
                cand = _ensure_mp3_and_cleanup_m4a(cand, mp3_bitrate, log_callback)
            _apply_spotify_tags_and_cover(cand, artist, title, entry.get("cover_url"))
            log_callback(f"  ✓ Descargada (respaldo YouTube): {artist} - {title}")
            return cand, ""
        cand.unlink(missing_ok=True)
    return None, "archivo de respaldo incompleto (<100 KB) o no encontrado"


def _run_soundcloud_search_fallback(
    entry: dict[str, Any],
    target_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    cookie_file: str,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
) -> tuple[Path | None, str]:
    """Busca la pista en SoundCloud (scsearch) y la descarga con yt-dlp.

    SoundCloud no es YouTube: no aplica el bloqueo 403 / 'no eres un bot' y
    no necesita cookies. Es la vía sin cookies que se prueba antes de volver
    a intentarlo en YouTube.
    """
    _ensure_ssl_ca_env()
    try:
        import yt_dlp
    except ImportError:
        return None, "yt-dlp no disponible"
    tid = str(entry.get("id") or "")
    artist = str(entry.get("artist") or "Unknown Artist")
    title = str(entry.get("title") or "Track")
    base_stem = sanitize_filename_stem(f"{artist} - {title}", max_len=58)
    marker = f" [sp-{tid}-{int(round(float(entry.get('duration_sec') or 0)))}]" if tid else ""
    out_tmpl = str(target_dir / f"{base_stem}{marker}.%(ext)s")
    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)
    postprocessors: list[dict[str, Any]] = []
    if fmt in ("mp3", "flac", "wav"):
        br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
        postprocessors.append({
            "key": "FFmpegExtractAudio",
            "preferredcodec": fmt,
            **({"preferredquality": br_num} if fmt == "mp3" else {}),
        })
    elif fmt == "m4a":
        postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": "m4a"})
    opts: dict[str, Any] = {
        "format": "bestaudio/best",
        "outtmpl": out_tmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 2,
        "keepvideo": False,
        "postprocessors": postprocessors,
    }
    if ffmpeg_bin:
        opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
    expected = float(entry.get("duration_sec") or 0) or None
    sc_urls: list[str] = []
    try:
        probe_opts: dict[str, Any] = {
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
            "extract_flat": True,
            "socket_timeout": 15,
        }
        with yt_dlp.YoutubeDL(probe_opts) as ydl_p:
            s_info = ydl_p.extract_info(f"scsearch10:{artist} - {title}", download=False)
        raw_hits = [e for e in ((s_info or {}).get("entries") or []) if isinstance(e, dict)]
        ranked: list[tuple[float, str]] = []
        for idx, h in enumerate(raw_hits):
            h_url = str(h.get("webpage_url") or h.get("url") or "").strip()
            if not h_url:
                continue
            h_dur = h.get("duration")
            if h_dur is not None and 28.5 <= float(h_dur) <= 31.5 and (expected is None or expected > 45.0):
                continue
            if expected and h_dur:
                diff = abs(float(h_dur) - expected)
                if diff > 60.0:
                    continue
                score = diff + idx * 2.0
            else:
                score = idx * 5.0
            ranked.append((score, h_url))
        ranked.sort(key=lambda x: x[0])
        sc_urls = [u for _, u in ranked]
    except Exception:
        sc_urls = []

    if not sc_urls:
        sc_urls = [f"scsearch1:{artist} - {title}"]

    last_err = "SoundCloud no devolvió audio válido"
    if cancel_event is not None:
        def _sc_cancel_hook(_d: dict[str, Any]) -> None:
            if cancel_event.is_set():
                raise _DownloadCancelled("Cancelado por el usuario.")
        opts["progress_hooks"] = [_sc_cancel_hook]
    opts["socket_timeout"] = 15
    opts["retries"] = 1
    for sc_url in sc_urls:
        if cancel_event and cancel_event.is_set():
            return None, "Cancelado por el usuario."
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([sc_url])
        except _DownloadCancelled:
            return None, "Cancelado por el usuario."
        except Exception as exc:  # noqa: BLE001 - se clasifica y se prueba el siguiente
            err_txt = str(exc)
            last_err = _classify_download_error(f"SoundCloud no encontró la pista: {err_txt}")
            if "drm" in err_txt.lower():
                continue
            continue

        candidates = _find_track_files(target_dir, tid) if tid else [
            p for p in _audio_files_in(target_dir) if p.stem.startswith(base_stem[:25])
        ]
        for cand in candidates:
            if cand.stat().st_size < MIN_VALID_AUDIO_BYTES:
                last_err = "archivo incompleto (<100 KB)"
                cand.unlink(missing_ok=True)
                continue
            actual_dur, _ = probe_audio(cand)
            if actual_dur is not None and 28.5 <= actual_dur <= 31.5 and (expected is None or expected > 45.0):
                last_err = "adelanto de 30s (SoundCloud Go+)"
                cand.unlink(missing_ok=True)
                continue
            if fmt == "mp3" and cand.suffix.lower() == ".m4a":
                cand = _ensure_mp3_and_cleanup_m4a(cand, mp3_bitrate, log_callback)
            _apply_spotify_tags_and_cover(cand, artist, title, entry.get("cover_url"))
            log_callback(f"  ✓ Descargada (SoundCloud, sin cookies): {artist} - {title}")
            return cand, ""
    return None, last_err


def _download_single_entry_with_fallback(
    entry: dict[str, Any],
    target_dir: Path,
    fmt: str,
    bitrate: str | None,
    mp3_bitrate: str,
    quality: DownloadQuality,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
    source_out: dict[str, str] | None = None,
) -> tuple[Path | None, str | None]:
    """
    Descarga una pista de Spotify directamente en proceso (YTMusic + yt-dlp + mutagen)
    evitando subprocesos spotDL y bloqueos de tokens 'Could not get session auth tokens':
      - Reutiliza caché válida en staging (convirtiendo .m4a residual a .mp3 si hace falta)
      - Nivel 1: YouTube Music ('songs' oficiales) con validación de duración
      - Nivel 2: YouTube Music ('videos') con tolerancia ampliada
      - Nivel 3: SoundCloud (scsearch5) sin cookies
      - Nivel 4: Búsqueda directa yt-dlp (ytsearch5)
      - Nombres cortos <=58 chars en staging para evitar límite Windows MAX_PATH (260 chars)
    """
    _ensure_ssl_ca_env()
    tid = str(entry.get("id") or "")
    url = str(entry.get("url") or "")
    artist = str(entry.get("artist") or "Unknown Artist").replace("\xa0", " ").strip()
    title = str(entry.get("title") or url).replace("\xa0", " ").strip()
    expected = entry.get("duration_sec")
    dur_int = int(round(float(expected or 0)))
    cover_url = entry.get("cover_url")

    if tid:
        for existing in _find_track_files(target_dir, tid):
            if existing.stat().st_size >= MIN_VALID_AUDIO_BYTES:
                if fmt == "mp3" and existing.suffix.lower() == ".m4a":
                    existing = _ensure_mp3_and_cleanup_m4a(existing, mp3_bitrate, log_callback)
                ok_ex, _ = check_track_quality(
                    existing, expected, max(25.0, float(quality.duration_tolerance_sec or 15.0)),
                    0, False, spectral_cutoff_min_hz=0,
                )
                if ok_ex:
                    if source_out is not None:
                        source_out["source"] = "cache"
                    return existing, None

    try:
        import yt_dlp
    except ImportError:
        return None, "yt-dlp no está instalado"

    base_stem = sanitize_filename_stem(f"{artist} - {title}", max_len=58)
    marker = f" [sp-{tid}-{dur_int}]" if tid else ""
    out_tmpl = str(target_dir / f"{base_stem}{marker}.%(ext)s")
    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)

    postprocessors: list[dict[str, Any]] = []
    if fmt == "m4a":
        postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": "m4a"})
    elif fmt in ("mp3", "flac", "wav"):
        br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
        postprocessors.append({
            "key": "FFmpegExtractAudio",
            "preferredcodec": fmt,
            **({"preferredquality": br_num} if fmt == "mp3" else {}),
        })
    if fmt in ("mp3", "m4a", "flac"):
        postprocessors.append({"key": "EmbedThumbnail"})

    ydl_opts: dict[str, Any] = {
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": out_tmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "writethumbnail": fmt in ("mp3", "m4a", "flac"),
        "socket_timeout": 30,
        "retries": 2,
        "keepvideo": False,
        "postprocessors": postprocessors,
    }
    if ffmpeg_bin:
        ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
    if quality.cookie_file and Path(quality.cookie_file).is_file():
        ydl_opts["cookiefile"] = quality.cookie_file

    last_reason = "no encontrado en YouTube Music"
    ytm_candidates = _search_ytmusic_candidates(
        artist=artist,
        title=title,
        expected_sec=float(expected) if expected else None,
        only_verified=quality.only_verified_results,
        tolerance_sec=float(quality.duration_tolerance_sec or 15.0),
    )

    for cand_url, provider_lbl in ytm_candidates:
        if cancel_event and cancel_event.is_set():
            return None, "Cancelado por el usuario."
        time.sleep(random.uniform(0.05, 0.18))
        _downloaded, _dl_err = _ytdlp_download_with_clients(
            cand_url, ydl_opts, log_callback, cancel_event=cancel_event
        )
        if not _downloaded:
            last_reason = _classify_download_error(_dl_err) if _dl_err else last_reason
            if cancel_event and cancel_event.is_set():
                return None, "Cancelado por el usuario."
            continue

        cands = _find_track_files(target_dir, tid) if tid else [
            p for p in _audio_files_in(target_dir) if p.stem.startswith(base_stem[:25])
        ]
        for cand in cands:
            if cand.stat().st_size < MIN_VALID_AUDIO_BYTES:
                last_reason = "archivo incompleto (<100 KB)"
                cand.unlink(missing_ok=True)
                continue
            if fmt == "mp3" and cand.suffix.lower() == ".m4a":
                cand = _ensure_mp3_and_cleanup_m4a(cand, mp3_bitrate, log_callback)

            tol_check = max(25.0, float(quality.duration_tolerance_sec or 15.0) * 2.0)
            ok, reason = check_track_quality(
                cand, expected, tol_check, 0, False, spectral_cutoff_min_hz=0,
            )
            if ok:
                _apply_spotify_tags_and_cover(cand, artist, title, cover_url)
                details = probe_audio_details(cand)
                br_s = f"{details['bitrate_kbps']}kbps" if details["bitrate_kbps"] else "?"
                sr_s = f"{details['sample_rate_hz'] / 1000:.1f}kHz" if details["sample_rate_hz"] else "?"
                log_callback(f"  ✓ {provider_lbl} [{details['codec']} {br_s} / {sr_s}] -> {artist} - {title}")
                if source_out is not None:
                    source_out["source"] = provider_lbl
                return cand, None
            last_reason = reason
            cand.unlink(missing_ok=True)

    # Nivel 3: SoundCloud (no depende de YouTube, no pide cookies) antes de
    # volver a YouTube con búsqueda directa.
    if not (cancel_event and cancel_event.is_set()):
        sc_path, sc_err = _run_soundcloud_search_fallback(
            entry, target_dir, fmt, mp3_bitrate, quality.cookie_file, log_callback, cancel_event=cancel_event
        )
        if sc_path is not None:
            if source_out is not None:
                source_out["source"] = "soundcloud"
            return sc_path, None
        if sc_err:
            last_reason = f"{last_reason}; {sc_err}"

    # Nivel 4: Último recurso con búsqueda directa ytsearch5 en yt-dlp
    if not (cancel_event and cancel_event.is_set()):
        fb_path, fb_err = _run_ytdlp_fallback(
            entry, target_dir, fmt, mp3_bitrate, quality.cookie_file, log_callback, cancel_event=cancel_event
        )
        if fb_path is not None:
            if source_out is not None:
                source_out["source"] = "youtube-search"
            return fb_path, None
        if fb_err:
            last_reason = f"{last_reason}; {fb_err}"

    return None, last_reason


def _find_existing_in_dest_folder(
    dest_folder: Path | None,
    artist: str,
    title: str,
    fmt: str,
) -> Path | None:
    """Comprueba si la misma canción ya existe en la carpeta destino (evita re-descargar)."""
    if dest_folder is None or not dest_folder.exists() or not dest_folder.is_dir():
        return None
    from app.apps.rekordbox.metadata_cleaner import clean_artist_title
    a_clean, t_clean = clean_artist_title(artist, title)
    cand_stems = {
        sanitize_filename_stem(f"{artist} - {title}", max_len=96).lower(),
        sanitize_filename_stem(f"{a_clean} - {t_clean}", max_len=96).lower(),
        sanitize_filename_stem(t_clean, max_len=96).lower(),
    }
    try:
        for p in dest_folder.iterdir():
            if not p.is_file() or p.stat().st_size < MIN_VALID_AUDIO_BYTES:
                continue
            ext = p.suffix.lower()
            if ext not in SUPPORTED_EXTENSIONS:
                continue
            if fmt == "mp3" and ext == ".m4a":
                continue
            p_stem = strip_spotdl_marker(p.stem).lower()
            if p_stem in cand_stems:
                return p
    except OSError:
        return None
    return None


def _download_track_entries(
    entries: list[dict[str, Any]],
    cache_key: str,
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    failed_tracks_out: list[dict[str, Any]] | None = None,
    dest_folder: Path | None = None,
    fallback_tracks_out: list[dict[str, Any]] | None = None,
) -> list[Path]:
    raw_cb = log_callback
    log_callback = lambda m: _safe_log(raw_cb, m)
    quality = quality or DownloadQuality()
    spotify_cache_root = staging_dir / "spotify_cache"
    spotify_cache_root.mkdir(parents=True, exist_ok=True)
    key_hash = hashlib.sha1(cache_key.encode("utf-8")).hexdigest()[:12]
    target_dir = spotify_cache_root / f"src_{key_hash}_{fmt}"
    target_dir.mkdir(parents=True, exist_ok=True)

    # Deduplicar por track_id o URL antes de lanzar hilos
    deduped_entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for e in entries:
        k = str(e.get("id") or e.get("url") or "")
        if not k or k in seen_keys:
            continue
        seen_keys.add(k)
        deduped_entries.append(e)

    bitrate = effective_spotdl_bitrate(fmt, mp3_bitrate, quality.min_bitrate_kbps)
    total = len(deduped_entries)
    if total == 0:
        return []

    accepted: list[Path] = []
    done_count = 0
    lock = threading.Lock()

    _SOURCE_LABELS = {
        "soundcloud": "SoundCloud (no estaba disponible en YouTube Music)",
        "youtube-video": "YouTube Vídeo (no había versión oficial en YouTube Music)",
        "youtube-search": "YouTube búsqueda directa (respaldo fuera de YouTube Music)",
    }

    def _worker(entry: dict[str, Any]) -> tuple[dict[str, Any], Path | None, str | None, str]:
        existing_dest = _find_existing_in_dest_folder(
            dest_folder,
            str(entry.get("artist") or "Unknown Artist"),
            str(entry.get("title") or ""),
            fmt,
        )
        if existing_dest is not None:
            log_callback(f"  ✓ Ya existe en carpeta (omitida descarga): {existing_dest.name}")
            return entry, existing_dest, None, "cache"
        src_info: dict[str, str] = {}
        path, err = _download_single_entry_with_fallback(
            entry, target_dir, fmt, bitrate, mp3_bitrate, quality, log_callback, cancel_event,
            source_out=src_info,
        )
        if path is not None and fmt == "mp3" and path.suffix.lower() == ".m4a":
            path = _ensure_mp3_and_cleanup_m4a(path, mp3_bitrate, log_callback)
        return entry, path, err, src_info.get("source", "")

    with ThreadPoolExecutor(max_workers=MAX_DOWNLOAD_WORKERS) as pool:
        futures = [pool.submit(_worker, e) for e in deduped_entries]
        for fut in as_completed(futures):
            entry, path, err, src_used = fut.result()
            with lock:
                done_count += 1
                label = f"({done_count}/{total}) {entry.get('artist', '')} - {entry.get('title', '')}"
                if progress_cb:
                    progress_cb(done_count, total, label)
            if path is not None:
                if quality.clean_metadata:
                    clean_file_tags(path, log_callback)
                accepted.append(path)
                if fallback_tracks_out is not None and src_used and src_used not in ("youtube-music", "cache"):
                    friendly = _SOURCE_LABELS.get(src_used, f"fuente alternativa ({src_used})")
                    fallback_tracks_out.append({
                        "playlist": target_name,
                        "artist": str(entry.get("artist") or "Unknown Artist"),
                        "title": str(entry.get("title") or ""),
                        "url": str(entry.get("url") or ""),
                        "source": src_used,
                        "reason": f"Descargada desde {friendly}",
                    })
            else:
                reason = err or "No se pudo descargar tras los reintentos"
                log_callback(f"  ✗ Falló '{entry.get('artist', '')} - {entry.get('title', '')}': {reason}")
                if failed_tracks_out is not None:
                    failed_tracks_out.append({
                        "playlist": target_name,
                        "artist": str(entry.get("artist") or "Unknown Artist"),
                        "title": str(entry.get("title") or ""),
                        "url": str(entry.get("url") or ""),
                        "reason": reason,
                    })

    return sorted(set(accepted))


def _validate_and_retry(
    target_dir: Path,
    fmt: str,
    bitrate: str | None,
    quality: DownloadQuality,
    log_callback: Callable[[str], None],
    cancel_event: threading.Event | None = None,
) -> list[Path]:
    """
    Comprueba cada pista descargada. Si su duración difiere más de ±tolerancia de la oficial de
    Spotify, el bitrate es inferior al mínimo o el espectro está cortado (<14.5 kHz),
    la descarta y busca la siguiente alternativa en YouTube Music y otros proveedores.
    """
    accepted: list[Path] = []
    check_br = fmt in LOSSY_FORMATS
    effective_min_br = min(quality.min_bitrate_kbps, 120) if fmt == "m4a" else quality.min_bitrate_kbps
    for path in _audio_files_in(target_dir):
        if cancel_event and cancel_event.is_set():
            break
        marker = parse_spotdl_marker(path.stem)
        if marker is None:
            accepted.append(path)
            continue
        track_id, expected = marker
        ok, reason = check_track_quality(
            path,
            expected,
            quality.duration_tolerance_sec,
            effective_min_br,
            check_br,
            spectral_cutoff_min_hz=quality.spectral_cutoff_min_hz,
        )
        if ok:
            details = probe_audio_details(path)
            br_str = f"{details['bitrate_kbps']}kbps" if details["bitrate_kbps"] else "?"
            sr_str = f"{details['sample_rate_hz'] / 1000:.1f}kHz" if details["sample_rate_hz"] else "?"
            log_callback(
                f"  Fuente: YouTube Music [{details['codec']} {br_str} / {sr_str}] -> {strip_spotdl_marker(path.stem)}"
            )
            accepted.append(path)
            continue

        log_callback(f"  ✗ Descartada '{strip_spotdl_marker(path.stem)}': {reason}. Buscando alternativa...")
        path.unlink(missing_ok=True)
        replacement: Path | None = None
        for provider in quality.fallback_providers:
            if cancel_event and cancel_event.is_set():
                break
            _run_spotdl(
                [f"https://open.spotify.com/track/{track_id}"],
                target_dir, fmt, bitrate, log_callback,
                cancel_event=cancel_event,
                audio_providers=[provider],
                cookie_file=quality.cookie_file,
                only_verified_results=False,
            )
            candidates = [
                p for p in _audio_files_in(target_dir)
                if (parse_spotdl_marker(p.stem) or ("", 0))[0] == track_id
            ]
            for cand in candidates:
                ok2, reason2 = check_track_quality(
                    cand,
                    expected,
                    quality.duration_tolerance_sec,
                    effective_min_br,
                    check_br,
                    spectral_cutoff_min_hz=quality.spectral_cutoff_min_hz,
                )
                if ok2 and replacement is None:
                    replacement = cand
                    details2 = probe_audio_details(cand)
                    br2 = f"{details2['bitrate_kbps']}kbps" if details2["bitrate_kbps"] else "?"
                    sr2 = f"{details2['sample_rate_hz'] / 1000:.1f}kHz" if details2["sample_rate_hz"] else "?"
                    log_callback(f"  ✓ Alternativa válida en {provider} [{details2['codec']} {br2} / {sr2}].")
                elif cand != replacement:
                    log_callback(f"    {provider}: {reason2 or 'duplicado'} -> descartada.")
                    cand.unlink(missing_ok=True)
            if replacement is not None:
                break
        if replacement is not None:
            accepted.append(replacement)
        else:
            log_callback(
                f"  ⚠ Sin versión válida para '{strip_spotdl_marker(path.stem)}' "
                f"(±{quality.duration_tolerance_sec:.0f}s / ≥{effective_min_br} kbps). Se omite."
            )
    return sorted(set(accepted))


def _download_spotify_queries(
    queries: list[str],
    cache_key: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    line_callback: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    only_track_ids: set[str] | None = None,
) -> list[Path]:
    quality = quality or DownloadQuality()
    spotify_cache_root = staging_dir / "spotify_cache"
    spotify_cache_root.mkdir(parents=True, exist_ok=True)

    key_hash = hashlib.sha1(cache_key.encode("utf-8")).hexdigest()[:12]
    target_dir = spotify_cache_root / f"src_{key_hash}_{fmt}"
    target_dir.mkdir(parents=True, exist_ok=True)

    bitrate = effective_spotdl_bitrate(fmt, mp3_bitrate, quality.min_bitrate_kbps)
    last_rc = 0
    for start in range(0, len(queries), SPOTDL_BATCH_SIZE):
        if cancel_event and cancel_event.is_set():
            break
        batch = queries[start:start + SPOTDL_BATCH_SIZE]
        if len(queries) > SPOTDL_BATCH_SIZE:
            log_callback(f"  Lote {start // SPOTDL_BATCH_SIZE + 1}: {len(batch)} canción(es)...")
        last_rc, _ = _run_spotdl(
            batch, target_dir, fmt, bitrate, log_callback, line_callback, cancel_event,
            audio_providers=quality.primary_providers,
            cookie_file=quality.cookie_file,
            only_verified_results=quality.only_verified_results,
            timeout_sec=max(TRACK_DOWNLOAD_TIMEOUT_SEC, len(batch) * 45),
        )
        if last_rc == -3:
            break
        # Si --only-verified-results omitió pistas (remixes, extended mixes, edits),
        # segunda pasada sin ese filtro para completar el resto de la playlist.
        if quality.only_verified_results and not (cancel_event and cancel_event.is_set()):
            log_callback("  Completando pistas restantes sin filtro estricto de verificación...")
            last_rc, _ = _run_spotdl(
                batch, target_dir, fmt, bitrate, log_callback, line_callback, cancel_event,
                audio_providers=quality.fallback_providers,
                cookie_file=quality.cookie_file,
                only_verified_results=False,
                timeout_sec=max(TRACK_DOWNLOAD_TIMEOUT_SEC, len(batch) * 45),
            )
            if last_rc == -3:
                break

    # Si spotDL con YouTube Music no obtuvo nada, probar spotDL con SoundCloud
    # (no depende de YouTube ni de cookies) antes de rendirse al respaldo.
    if last_rc != -3 and not _audio_files_in(target_dir) and not (cancel_event and cancel_event.is_set()):
        log_callback("  YouTube Music no dio nada con spotDL; probando SoundCloud con spotDL (sin cookies)...")
        for start in range(0, len(queries), SPOTDL_BATCH_SIZE):
            if cancel_event and cancel_event.is_set():
                break
            _batch = queries[start:start + SPOTDL_BATCH_SIZE]
            rc_sc, _ = _run_spotdl(
                _batch, target_dir, fmt, bitrate, log_callback, line_callback, cancel_event,
                audio_providers=["soundcloud"],
                cookie_file=quality.cookie_file,
                only_verified_results=False,
                timeout_sec=max(TRACK_DOWNLOAD_TIMEOUT_SEC, len(_batch) * 45),
            )
            if rc_sc == -3 or _audio_files_in(target_dir):
                break

    tracks = _validate_and_retry(target_dir, fmt, bitrate, quality, log_callback, cancel_event)

    if only_track_ids is not None:
        # Fuentes de cuenta: incluir solo las pistas que siguen en la playlist actual
        tracks = [
            p for p in tracks
            if (m := parse_spotdl_marker(p.stem)) is None or m[0] in only_track_ids
        ]

    if quality.clean_metadata:
        for p in tracks:
            clean_file_tags(p, log_callback)

    if last_rc != 0 and not tracks:
        log_callback(f"  ADVERTENCIA: spotDL devolvió código {last_rc} y no obtuvo pistas para: {cache_key}")
    return tracks


def _download_single_spotify_url(
    url: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    line_callback: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
) -> list[Path]:
    """Compatibilidad: descarga un único enlace de Spotify (playlist, álbum, canción...)."""
    return _download_spotify_queries(
        [url], url, staging_dir, fmt, mp3_bitrate, log_callback, line_callback, cancel_event, quality
    )


def download_soundcloud_source(
    url: str,
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    failed_tracks_out: list[dict[str, Any]] | None = None,
    dest_folder: Path | None = None,
) -> list[Path]:
    """
    Descarga pistas o playlists (/sets/) de SoundCloud usando yt-dlp nativo:
      - Extrae metadatos y carátula en alta resolución (--embed-thumbnail / --add-metadata)
      - Respeta concurrencia controlada (2 hilos), pausa anti-429 y 3 reintentos
      - Detecta adelantos de 30 s (SoundCloud Go+ / bloqueo regional) y los reporta como fallo
    """
    try:
        import yt_dlp
    except ImportError:
        log_callback("  ERROR: yt-dlp no está disponible para descargar desde SoundCloud.")
        return []

    _ensure_ssl_ca_env()
    raw_sc_cb = log_callback
    log_callback = lambda m: _safe_log(raw_sc_cb, m)
    quality = quality or DownloadQuality()
    sc_cache_root = staging_dir / "soundcloud_cache"
    sc_cache_root.mkdir(parents=True, exist_ok=True)
    key_hash = hashlib.sha1(url.encode("utf-8")).hexdigest()[:12]
    target_dir = sc_cache_root / f"sc_{key_hash}_{fmt}"
    target_dir.mkdir(parents=True, exist_ok=True)

    # Extraer metadatos completos (sin extract_flat) para obtener uploader, title y webpage_url reales
    # en TODAS las pistas de un /sets/ o /likes (evita 'SoundCloud - Track SoundCloud' y URLs api-v2 rotas).
    ydl_list_opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": False,
        "ignoreerrors": True,
        "skip_download": True,
        "socket_timeout": 25,
    }
    if quality.cookie_file and Path(quality.cookie_file).is_file():
        ydl_list_opts["cookiefile"] = quality.cookie_file

    raw_entries: list[dict[str, Any]] = []
    try:
        info = None
        try:
            with yt_dlp.YoutubeDL(ydl_list_opts) as ydl:
                info = ydl.extract_info(url, download=False)
        except Exception:
            info = None
        if not info:
            ydl_flat_fallback = dict(ydl_list_opts, extract_flat="in_playlist")
            with yt_dlp.YoutubeDL(ydl_flat_fallback) as ydl:
                info = ydl.extract_info(url, download=False)

        if isinstance(info, dict):
            if info.get("_type") == "playlist" or "entries" in info:
                for e in (info.get("entries") or []):
                    if not isinstance(e, dict):
                        continue
                    e_url = str(e.get("webpage_url") or e.get("url") or "").strip()
                    if not e_url:
                        continue
                    raw_entries.append({
                        "id": str(e.get("id") or e_url),
                        "url": e_url,
                        "title": str(e.get("title") or "").strip() or "Track SoundCloud",
                        "artist": str(e.get("uploader") or e.get("artist") or info.get("uploader") or "SoundCloud").strip(),
                        "duration_sec": float(e.get("duration") or 0) or None,
                    })
            else:
                e_url = str(info.get("webpage_url") or url).strip()
                raw_entries.append({
                    "id": str(info.get("id") or e_url),
                    "url": e_url,
                    "title": str(info.get("title") or "Track SoundCloud").strip(),
                    "artist": str(info.get("uploader") or info.get("artist") or "SoundCloud").strip(),
                    "duration_sec": float(info.get("duration") or 0) or None,
                })
    except Exception as exc:
        sc_reason = _classify_download_error(str(exc))
        log_callback(f"  ERROR leyendo enlace de SoundCloud: {sc_reason}")
        if failed_tracks_out is not None:
            failed_tracks_out.append({
                "playlist": target_name,
                "kind": "soundcloud_track",
                "artist": "SoundCloud",
                "title": url,
                "url": url,
                "reason": sc_reason,
            })
        return []

    # Deduplicar por id/url
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for e in raw_entries:
        k = e["id"] or e["url"]
        if k in seen:
            continue
        seen.add(k)
        entries.append(e)

    total = len(entries)
    if total == 0:
        log_callback("  ADVERTENCIA: No se encontraron pistas descargables en el enlace de SoundCloud.")
        return []
    log_callback(f"  {total} pista(s) detectadas en SoundCloud. Descargando en {fmt.upper()}...")

    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)

    def _download_one_sc(entry: dict[str, Any]) -> tuple[dict[str, Any], Path | None, str | None]:
        raw_artist = entry["artist"]
        raw_title = entry["title"]
        artist_c, title_c = clean_artist_title(raw_artist, raw_title)
        if raw_title != "Track SoundCloud":
            existing_dest = _find_existing_in_dest_folder(dest_folder, artist_c, title_c, fmt)
            if existing_dest is not None:
                log_callback(f"  ✓ Ya existe en carpeta (omitida descarga): {existing_dest.name}")
                return entry, existing_dest, None

        sc_id = sanitize_filename_stem(str(entry["id"]), max_len=24)
        for cached in _audio_files_in(target_dir):
            if f"[sc-{sc_id}]" in cached.stem and cached.stat().st_size >= MIN_VALID_AUDIO_BYTES:
                if fmt == "mp3" and cached.suffix.lower() == ".m4a":
                    cached = _ensure_mp3_and_cleanup_m4a(cached, mp3_bitrate, log_callback)
                return entry, cached, None

        stem = sanitize_filename_stem(f"{artist_c} - {title_c}", max_len=58)
        out_tmpl = str(target_dir / f"{stem} [sc-{sc_id}].%(ext)s")
        expected_dur = entry.get("duration_sec")

        postprocessors: list[dict[str, Any]] = []
        if fmt == "mp3":
            br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
            postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": br_num})
        elif fmt in ("m4a", "flac", "wav"):
            postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": fmt})
        postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})
        if fmt in ("mp3", "m4a", "flac"):
            postprocessors.append({"key": "EmbedThumbnail"})

        ydl_opts: dict[str, Any] = {
            "format": "bestaudio/best",
            "outtmpl": out_tmpl,
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "writethumbnail": fmt in ("mp3", "m4a", "flac"),
            "socket_timeout": 30,
            "retries": 2,
            "keepvideo": False,
            "postprocessors": postprocessors,
        }
        if ffmpeg_bin:
            ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
        if quality.cookie_file and Path(quality.cookie_file).is_file():
            ydl_opts["cookiefile"] = quality.cookie_file

        last_err = "no se pudo descargar de SoundCloud"
        for attempt in range(3):
            if cancel_event and cancel_event.is_set():
                return entry, None, "cancelado por el usuario"
            time.sleep(random.uniform(0.15, 0.5))
            try:
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    ydl.download([entry["url"]])
            except Exception as exc:
                last_err = _classify_download_error(str(exc))
                if attempt < 2:
                    time.sleep([1.5, 3.5][attempt])
                continue

            cands = sorted(
                p for p in _audio_files_in(target_dir)
                if f"[sc-{sc_id}]" in p.stem
            )
            for cand in cands:
                if cand.stat().st_size < MIN_VALID_AUDIO_BYTES:
                    last_err = "archivo incompleto (<100 KB)"
                    cand.unlink(missing_ok=True)
                    continue
                if fmt == "mp3" and cand.suffix.lower() == ".m4a":
                    cand = _ensure_mp3_and_cleanup_m4a(cand, mp3_bitrate, log_callback)

                actual_dur, _ = probe_audio(cand)
                # Detectar adelanto exacto de 30s (SoundCloud Go+ / restricción geográfica)
                if actual_dur is not None and 28.5 <= actual_dur <= 31.5 and (
                    expected_dur is None or expected_dur > 45.0
                ):
                    cand.unlink(missing_ok=True)
                    msg_go = "Adelanto de 30s (SoundCloud Go+ / restricción regional)"
                    log_callback(f"  ⚠ {msg_go}: '{artist_c} - {title_c}' omitida.")
                    return entry, None, msg_go

                if raw_title == "Track SoundCloud":
                    try:
                        m_easy = MutagenFile(cand, easy=True)
                        if m_easy:
                            t_emb = str((m_easy.get("title") or [""])[0]).strip()
                            a_emb = str((m_easy.get("artist") or [""])[0]).strip()
                            if t_emb:
                                artist_c, title_c = clean_artist_title(a_emb or raw_artist, t_emb)
                                entry["artist"] = artist_c
                                entry["title"] = title_c
                    except Exception:
                        pass

                details = probe_audio_details(cand)
                br_s = f"{details['bitrate_kbps']}kbps" if details["bitrate_kbps"] else "?"
                sr_s = f"{details['sample_rate_hz'] / 1000:.1f}kHz" if details["sample_rate_hz"] else "?"
                log_callback(f"  ✓ SoundCloud [{details['codec']} {br_s} / {sr_s}] -> {artist_c} - {title_c}")
                return entry, cand, None

            if attempt < 2:
                time.sleep([1.5, 3.5][attempt])

        return entry, None, last_err

    accepted: list[Path] = []
    done_count = 0
    lock = threading.Lock()
    with ThreadPoolExecutor(max_workers=MAX_DOWNLOAD_WORKERS) as pool:
        futures = [pool.submit(_download_one_sc, e) for e in entries]
        for fut in as_completed(futures):
            entry, path, err = fut.result()
            with lock:
                done_count += 1
                lbl = f"({done_count}/{total}) {entry['artist']} - {entry['title']}"
                if progress_cb:
                    progress_cb(done_count, total, lbl)
            if path is not None:
                if quality.clean_metadata:
                    clean_file_tags(path, log_callback)
                accepted.append(path)
            else:
                reason = err or "Error al descargar de SoundCloud"
                log_callback(f"  ✗ Falló SoundCloud '{entry['artist']} - {entry['title']}': {reason}")
                if failed_tracks_out is not None:
                    failed_tracks_out.append({
                        "playlist": target_name,
                        "kind": "soundcloud_track",
                        "artist": entry["artist"],
                        "title": entry["title"],
                        "url": entry["url"],
                        "reason": reason,
                    })

    return sorted(set(accepted))


def download_youtube_source(
    url: str,
    target_name: str,
    staging_dir: Path,
    fmt: str,
    mp3_bitrate: str,
    log_callback: Callable[[str], None],
    progress_cb: Callable[[int, int, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    failed_tracks_out: list[dict[str, Any]] | None = None,
    fallback_tracks_out: list[dict[str, Any]] | None = None,
) -> list[Path]:
    """Descarga un enlace directo de YouTube/YouTube Music (vídeo o playlist) con respaldo SoundCloud."""
    _ensure_ssl_ca_env()
    raw_cb = log_callback
    log_callback = lambda m: _safe_log(raw_cb, m)
    quality = quality or DownloadQuality()
    yt_cache_root = staging_dir / "youtube_cache"
    yt_cache_root.mkdir(parents=True, exist_ok=True)
    key_hash = hashlib.sha1(url.encode("utf-8")).hexdigest()[:12]
    target_dir = yt_cache_root / f"yt_{key_hash}_{fmt}"
    target_dir.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = shutil.which("ffmpeg") or (str(_find_spotdl_ffmpeg()) if _find_spotdl_ffmpeg() else None)
    postprocessors: list[dict[str, Any]] = []
    if fmt == "m4a":
        postprocessors.append({"key": "FFmpegExtractAudio", "preferredcodec": "m4a"})
    elif fmt in ("mp3", "flac", "wav"):
        br_num = str(mp3_bitrate or "320k").lower().rstrip("k")
        postprocessors.append({
            "key": "FFmpegExtractAudio",
            "preferredcodec": fmt,
            **({"preferredquality": br_num} if fmt == "mp3" else {}),
        })
    if fmt in ("mp3", "m4a", "flac"):
        postprocessors.append({"key": "EmbedThumbnail"})

    # Resolver entradas si es playlist; si es vídeo individual, descargar directo
    entries: list[dict[str, Any]] = []
    try:
        import yt_dlp
        with yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "extract_flat": "in_playlist", "skip_download": True, "socket_timeout": 15}) as ydl:
            info = ydl.extract_info(url, download=False)
        if isinstance(info, dict) and (info.get("_type") == "playlist" or "entries" in info):
            for e in (info.get("entries") or []):
                if not isinstance(e, dict):
                    continue
                vid = str(e.get("id") or "").strip()
                e_url = f"https://www.youtube.com/watch?v={vid}" if vid else str(e.get("url") or "").strip()
                if e_url:
                    entries.append({
                        "id": vid or hashlib.sha1(e_url.encode()).hexdigest()[:10],
                        "url": e_url,
                        "artist": str(e.get("uploader") or e.get("channel") or "YouTube"),
                        "title": str(e.get("title") or vid or "Track"),
                        "duration_sec": e.get("duration"),
                    })
        elif isinstance(info, dict):
            vid = str(info.get("id") or key_hash)
            entries.append({
                "id": vid,
                "url": str(info.get("webpage_url") or url),
                "artist": str(info.get("uploader") or info.get("channel") or "YouTube"),
                "title": str(info.get("title") or target_name or vid),
                "duration_sec": info.get("duration"),
            })
    except Exception:
        entries.append({"id": key_hash, "url": url, "artist": "YouTube", "title": target_name or "YouTube", "duration_sec": None})

    accepted: list[Path] = []
    total = max(1, len(entries))
    for idx, entry in enumerate(entries, start=1):
        if cancel_event and cancel_event.is_set():
            break
        vid = str(entry["id"])
        artist = str(entry["artist"])
        title = str(entry["title"])
        base_stem = sanitize_filename_stem(f"{artist} - {title}", max_len=58)
        out_tmpl = str(target_dir / f"{base_stem} [yt-{vid}].%(ext)s")
        ydl_opts: dict[str, Any] = {
            "format": "bestaudio[ext=m4a]/bestaudio/best",
            "outtmpl": out_tmpl,
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "writethumbnail": fmt in ("mp3", "m4a", "flac"),
            "socket_timeout": 15,
            "retries": 1,
            "keepvideo": False,
            "postprocessors": postprocessors,
        }
        if ffmpeg_bin:
            ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_bin).parent)
        if quality.cookie_file and Path(quality.cookie_file).is_file():
            ydl_opts["cookiefile"] = quality.cookie_file

        ok_dl, err_dl = _ytdlp_download_with_clients(entry["url"], ydl_opts, log_callback, cancel_event=cancel_event)
        found: Path | None = None
        if ok_dl:
            for cand in _audio_files_in(target_dir):
                if f"[yt-{vid}]" in cand.stem:
                    if cand.stat().st_size >= MIN_VALID_AUDIO_BYTES:
                        if fmt == "mp3" and cand.suffix.lower() == ".m4a":
                            cand = _ensure_mp3_and_cleanup_m4a(cand, mp3_bitrate, log_callback)
                        found = cand
                        break
                    cand.unlink(missing_ok=True)
                    err_dl = "archivo incompleto (<100 KB)"

        # Respaldo SoundCloud sin DRM si YouTube bloqueó
        if found is None and not (cancel_event and cancel_event.is_set()):
            sc_path, sc_err = _run_soundcloud_search_fallback(
                entry, target_dir, fmt, mp3_bitrate, quality.cookie_file, log_callback, cancel_event=cancel_event
            )
            if sc_path is not None:
                found = sc_path
                if fallback_tracks_out is not None:
                    fallback_tracks_out.append({
                        "playlist": target_name,
                        "artist": artist,
                        "title": title,
                        "url": entry["url"],
                        "source": "soundcloud",
                        "reason": "Descargada desde SoundCloud (YouTube bloqueó el enlace directo)",
                    })
            elif sc_err:
                err_dl = f"{_classify_download_error(err_dl)}; {sc_err}" if err_dl else sc_err

        if found is not None:
            if quality.clean_metadata:
                clean_file_tags(found, log_callback)
            accepted.append(found)
            log_callback(f"  ✓ YouTube listo -> {artist} - {title}")
        else:
            reason = _classify_download_error(err_dl) if err_dl else NO_COOKIES_FINAL_MESSAGE
            log_callback(f"  ✗ Falló '{title}': {reason}")
            if failed_tracks_out is not None:
                failed_tracks_out.append({
                    "playlist": target_name,
                    "artist": artist,
                    "title": title,
                    "url": entry["url"],
                    "reason": reason,
                })
        if progress_cb:
            progress_cb(idx, total, f"({idx}/{total}) {title}")
    return sorted(set(accepted))


def prepare_grouped_sources(
    grouped_sources: list[dict[str, Any]],
    staging_dir: Path,
    audio_format: str = "mp3",
    mp3_bitrate: str = "320k",
    log_callback: Callable[[str], None] = print,
    progress_callback: Callable[[float, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
    quality: DownloadQuality | None = None,
    spotify_track_resolver: Callable[[dict[str, Any]], list[str]] | None = None,
    spotify_entries_resolver: Callable[[dict[str, Any]], list[dict[str, Any]]] | None = None,
    failed_tracks_out: list[dict[str, Any]] | None = None,
    dest_root: Path | None = None,
    dest_mode: str = "usb",
    fallback_tracks_out: list[dict[str, Any]] | None = None,
) -> dict[str, list[Path]]:
    """
    Procesa una lista de orígenes con su carpeta/lista destino asignada:
      [{"kind": "spotify_playlist"|"spotify_track"|...|"spotify_account_playlist"|"spotify_liked"
                |"local_folder",
        "value": url_or_path_or_id, "title": str, "target_name": str}, ...]
    Devuelve un diccionario ordenado {target_name: [Path, ...]} combinando automáticamente
    aquellos orígenes que compartan el mismo 'target_name' y eliminando duplicados por lista.

    Las fuentes de cuenta (playlists privadas / "Canciones que te gustan") se resuelven a URLs
    de canciones mediante 'spotify_track_resolver' (spotipy con OAuth del usuario).
    """
    staging_dir.mkdir(parents=True, exist_ok=True)
    fmt = audio_format.lower().strip()
    if fmt not in ("mp3", "flac", "m4a", "wav"):
        fmt = "mp3"
    quality = quality or DownloadQuality()

    has_spotify = any(item.get("kind", "").startswith(("spotify", "soundcloud", "youtube")) for item in grouped_sources)
    if has_spotify:
        ensure_ffmpeg(log_callback)

    raw_groups: dict[str, list[Path]] = {}
    total_items = max(1, len(grouped_sources))

    def _report(frac: float, group_label: str, detail: str) -> None:
        if progress_callback:
            progress_callback(max(0.0, min(1.0, frac)), group_label, detail)

    for idx, item in enumerate(grouped_sources):
        if cancel_event and cancel_event.is_set():
            log_callback("Operación cancelada por el usuario.")
            break

        kind = str(item.get("kind", "local_folder"))
        value = str(item.get("value", "")).strip()
        title = str(item.get("title") or value)
        target_name = str(item.get("target_name") or "Mi_Lista").strip() or "Mi_Lista"
        raw_groups.setdefault(target_name, [])

        item_dest_folder: Path | None = None
        if dest_root is not None:
            safe_sub = sanitize_filename_stem(target_name, max_len=72)
            item_dest_folder = (dest_root / safe_sub) if dest_mode == "local" else (dest_root / "Contents" / safe_sub)

        base_frac = idx / total_items
        line_cb = (lambda msg, tn=target_name, bf=base_frac: _report(bf + 0.5 / total_items, tn, msg))

        if kind in ACCOUNT_SOURCE_KINDS:
            _report(base_frac, target_name, f"Leyendo tu cuenta de Spotify: {title}")
            log_callback(f"[{idx + 1}/{total_items}] Cuenta Spotify ({title}) -> Destino '{target_name}'")
            if spotify_entries_resolver is None and spotify_track_resolver is None:
                log_callback("  ADVERTENCIA: no hay sesión de Spotify activa para leer esta lista. Se omite.")
                continue
            try:
                if spotify_entries_resolver is not None:
                    entries = list(spotify_entries_resolver(item))
                else:
                    assert spotify_track_resolver is not None
                    urls_res = list(spotify_track_resolver(item))
                    entries = [
                        {
                            "id": u.rstrip("/").split("/")[-1].split("?")[0],
                            "url": u,
                            "artist": "Spotify",
                            "title": u.rstrip("/").split("/")[-1].split("?")[0],
                            "duration_sec": None,
                        }
                        for u in urls_res
                    ]
            except Exception as exc:
                log_callback(f"  ERROR leyendo la lista desde tu cuenta: {exc}")
                entries = []
            # Si la API de Spotify devuelve 403 (falta Premium) o falla en una playlist pública,
            # intentar resolverla como playlist pública sin OAuth:
            if not entries and value.startswith("http") and "/playlist/" in value:
                log_callback("  Intentando resolver playlist como enlace público de respaldo...")
                entries = resolve_public_spotify_entries(value, log_callback=log_callback)
            if not entries:
                if failed_tracks_out is not None:
                    failed_tracks_out.append({
                        "playlist": target_name,
                        "artist": "Spotify",
                        "title": title,
                        "url": value,
                        "reason": "No se pudieron leer las pistas de la cuenta (verifica Spotify Premium o que la playlist sea pública).",
                    })
                continue
            log_callback(f"  {len(entries)} canción(es) en la lista. Descargando...")

            def _acc_prog(done: int, tot: int, lbl: str, tn: str = target_name, bf: float = base_frac) -> None:
                _report(bf + (done / max(1, tot)) / total_items, tn, lbl)

            tracks = _download_track_entries(
                entries, f"account:{kind}:{value}", target_name, staging_dir, fmt, mp3_bitrate,
                log_callback, _acc_prog, cancel_event, quality,
                failed_tracks_out=failed_tracks_out, dest_folder=item_dest_folder,
                fallback_tracks_out=fallback_tracks_out,
            )
            log_callback(f"  -> {len(tracks)}/{len(entries)} canción(es) obtenidas para '{target_name}'.")
            raw_groups[target_name].extend(tracks)
        elif kind.startswith("spotify"):
            _report(base_frac, target_name, f"Extrayendo pistas de Spotify: {title}")
            log_callback(f"[{idx + 1}/{total_items}] Spotify ({title}) -> Destino '{target_name}'")
            pub_entries = resolve_public_spotify_entries(value, log_callback=log_callback)
            if pub_entries:
                log_callback(f"  {len(pub_entries)} pista(s) detectadas en '{title}'. Descargando...")

                def _pub_prog(done: int, tot: int, lbl: str, tn: str = target_name, bf: float = base_frac) -> None:
                    _report(bf + (done / max(1, tot)) / total_items, tn, lbl)

                tracks = _download_track_entries(
                    pub_entries, value, target_name, staging_dir, fmt, mp3_bitrate,
                    log_callback, _pub_prog, cancel_event, quality,
                    failed_tracks_out=failed_tracks_out, dest_folder=item_dest_folder,
                    fallback_tracks_out=fallback_tracks_out,
                )
                log_callback(f"  -> {len(tracks)}/{len(pub_entries)} canción(es) obtenidas para '{target_name}'.")
            else:
                msg_priv = "No se pudieron leer pistas del enlace de Spotify (comprueba que la playlist sea pública y no esté vacía)."
                log_callback(f"  ERROR: {msg_priv}")
                tracks = []
                if failed_tracks_out is not None:
                    failed_tracks_out.append({
                        "playlist": target_name,
                        "artist": "Spotify",
                        "title": title,
                        "url": value,
                        "reason": msg_priv,
                    })
            raw_groups[target_name].extend(tracks)
        elif kind.startswith("soundcloud"):
            _report(base_frac, target_name, f"Descargando de SoundCloud: {title}")
            log_callback(f"[{idx + 1}/{total_items}] SoundCloud ({title}) -> Destino '{target_name}'")

            def _sc_prog(done: int, tot: int, lbl: str, tn: str = target_name, bf: float = base_frac) -> None:
                _report(bf + (done / max(1, tot)) / total_items, tn, lbl)

            tracks = download_soundcloud_source(
                url=value,
                target_name=target_name,
                staging_dir=staging_dir,
                fmt=fmt,
                mp3_bitrate=mp3_bitrate,
                log_callback=log_callback,
                progress_cb=_sc_prog,
                cancel_event=cancel_event,
                quality=quality,
                failed_tracks_out=failed_tracks_out,
                dest_folder=item_dest_folder,
            )
            log_callback(f"  -> {len(tracks)} canción(es) obtenidas de SoundCloud para '{target_name}'.")
            raw_groups[target_name].extend(tracks)
        elif kind.startswith("youtube"):
            _report(base_frac, target_name, f"Descargando de YouTube: {title}")
            log_callback(f"[{idx + 1}/{total_items}] YouTube ({title}) -> Destino '{target_name}'")

            def _yt_prog(done: int, tot: int, lbl: str, tn: str = target_name, bf: float = base_frac) -> None:
                _report(bf + (done / max(1, tot)) / total_items, tn, lbl)

            tracks = download_youtube_source(
                url=value,
                target_name=target_name,
                staging_dir=staging_dir,
                fmt=fmt,
                mp3_bitrate=mp3_bitrate,
                log_callback=log_callback,
                progress_cb=_yt_prog,
                cancel_event=cancel_event,
                quality=quality,
                failed_tracks_out=failed_tracks_out,
                fallback_tracks_out=fallback_tracks_out,
            )
            log_callback(f"  -> {len(tracks)} canción(es) obtenidas de YouTube para '{target_name}'.")
            raw_groups[target_name].extend(tracks)
        else:
            folder_path = Path(value)
            _report(base_frac, target_name, f"Escaneando carpeta: {folder_path.name}")
            if not folder_path.exists() or not folder_path.is_dir():
                log_callback(f"ADVERTENCIA: Carpeta no encontrada: {value}")
                continue
            log_callback(f"[{idx + 1}/{total_items}] Carpeta '{folder_path.name}' -> Destino '{target_name}'")
            folder_tracks = _audio_files_in(folder_path)
            log_callback(f"  -> {len(folder_tracks)} canción(es) válidas encontradas.")
            low_q = [
                p.name for p in folder_tracks
                if p.suffix.lower() in (".mp3", ".m4a")
                and (br := probe_audio(p)[1]) is not None and br < quality.min_bitrate_kbps
            ]
            if low_q:
                log_callback(
                    f"  ⚠ {len(low_q)} archivo(s) locales por debajo de {quality.min_bitrate_kbps} kbps "
                    f"(se copian igualmente): {', '.join(low_q[:3])}{'...' if len(low_q) > 3 else ''}"
                )
            raw_groups[target_name].extend(folder_tracks)

        _report((idx + 1) / total_items, target_name, f"Origen preparado: {title}")

    # Deduplicar dentro de cada carpeta/playlist destino y filtrar grupos vacíos
    final_groups: dict[str, list[Path]] = {}
    for target_name, candidates in raw_groups.items():
        deduped, skipped = _deduplicate_paths(candidates)
        if skipped:
            log_callback(f"Lista '{target_name}': {skipped} pista(s) duplicadas omitidas.")
        if deduped:
            final_groups[target_name] = deduped

    if fallback_tracks_out:
        log_callback(
            f"⚠ Aviso: {len(fallback_tracks_out)} pista(s) no se encontraron directamente en YouTube Music y salieron de otra fuente:"
        )
        for fb in fallback_tracks_out:
            log_callback(f"  • {fb.get('artist', '')} - {fb.get('title', '')} → {fb.get('reason', '')}")

    return final_groups


def prepare_sources(
    spotify_urls: list[str],
    local_folders: list[str],
    staging_dir: Path,
    audio_format: str = "mp3",
    mp3_bitrate: str = "320k",
    log_callback: Callable[[str], None] = print,
    progress_callback: Callable[[float, str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> list[Path]:
    """Interfaz compatible que unifica enlaces de Spotify y carpetas locales en una sola cola."""
    items: list[dict[str, Any]] = []
    for u in spotify_urls:
        if u and u.strip():
            items.append({
                "kind": "spotify_playlist",
                "value": u.strip(),
                "title": u.strip(),
                "target_name": "Default",
            })
    for f in local_folders:
        if f and f.strip():
            items.append({
                "kind": "local_folder",
                "value": f.strip(),
                "title": Path(f.strip()).name,
                "target_name": "Default",
            })

    grouped = prepare_grouped_sources(
        grouped_sources=items,
        staging_dir=staging_dir,
        audio_format=audio_format,
        mp3_bitrate=mp3_bitrate,
        log_callback=log_callback,
        progress_callback=(
            (lambda frac, _grp, detail: progress_callback(frac, detail))
            if progress_callback
            else None
        ),
        cancel_event=cancel_event,
    )
    return grouped.get("Default", [])
