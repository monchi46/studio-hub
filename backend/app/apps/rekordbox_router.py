from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
import mimetypes
from pathlib import Path
import re
import shutil
import threading
import uuid
import zipfile
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response
from pydantic import BaseModel, Field

from app.apps.rekordbox.analyzer import analyze_track, analyze_tracks_parallel
from app.apps.rekordbox.downloader import (
    DownloadQuality,
    fetch_spotify_metadata,
    prepare_grouped_sources,
)
from app.apps.rekordbox.hot_cues import (
    HotCuePoint,
    compute_editor_waveform,
    detect_auto_hot_cues,
)
from app.apps.rekordbox.pioneer_exporter import (
    export_playlists_to_local_folder,
    export_playlists_to_pioneer_usb,
)
from app.apps.rekordbox.spotify_account import (
    clear_spotify_session,
    exchange_code_or_url,
    fetch_user_profile_and_playlists,
    get_authorize_url,
    get_cached_spotify_client,
    has_cached_session,
    resolve_account_source_entries,
    resolve_credentials,
)
from app.apps.rekordbox.url_parser import fetch_soundcloud_metadata, fetch_youtube_metadata, parse_media_url
from app.core.auth import get_current_user, get_current_user_for_stream
from app.core.db import get_db_pool
from app.core.storage_b2 import b2_storage
from app.core.storage_drive import drive_storage

router = APIRouter(prefix="/api/rekordbox", tags=["rekordbox"])

JOBS_ROOT = Path("/tmp/studio_hub_rekordbox_jobs")
SUPPORTED_EXTENSIONS = {".mp3", ".wav", ".flac", ".aiff", ".aif", ".m4a"}


def _safe_segment(value: str, fallback: str = "item") -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._ -]+", "_", (value or "").strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned[:96] or fallback


def _user_dir(user_id: str) -> Path:
    d = JOBS_ROOT / _safe_segment(user_id, "user")
    d.mkdir(parents=True, exist_ok=True)
    return d


def _job_dir(user_id: str, job_id: str) -> Path:
    return _user_dir(user_id) / _safe_segment(job_id, "job")


def _manifest_path(job_dir: Path) -> Path:
    return job_dir / "manifest.json"


def _load_manifest(user_id: str, job_id: str) -> tuple[Path, dict[str, Any]]:
    jdir = _job_dir(user_id, job_id)
    mpath = _manifest_path(jdir)
    if not mpath.exists():
        raise HTTPException(status_code=404, detail="Sesión de Rekordbox no encontrada")
    data = json.loads(mpath.read_text(encoding="utf-8"))
    return jdir, data


def _save_manifest(jdir: Path, data: dict[str, Any]) -> None:
    jdir.mkdir(parents=True, exist_ok=True)
    _manifest_path(jdir).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def _user_config_path(user_id: str) -> Path:
    return _user_dir(user_id) / "config.json"


def _spotify_cache_path(user_id: str) -> Path:
    return _user_dir(user_id) / ".spotify_cache"


def _default_user_config() -> dict[str, Any]:
    return {
        "audio_format": "mp3",
        "mp3_bitrate": "320",
        "bpm_min": 88.0,
        "bpm_max": 175.0,
        "auto_backup": True,
        "export_3band_waveforms": True,
        "clean_metadata": True,
        "duration_tolerance_sec": 15.0,
        "min_bitrate_kbps": 192,
        "spectral_cutoff_min_hz": 14500,
        "only_verified_results": True,
        "hotcue_quantize": True,
        "spotify_client_id": "",
        "spotify_client_secret": "",
        "cookie_text": "",
    }


def _load_user_config(user_id: str) -> dict[str, Any]:
    cfg = _default_user_config()
    p = _user_config_path(user_id)
    if p.exists():
        try:
            saved = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                cfg.update(saved)
        except Exception:
            pass
    return cfg


def _save_user_config(user_id: str, cfg: dict[str, Any]) -> None:
    _user_config_path(user_id).write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def _spotify_redirect_uri(request: Request) -> str:
    base = str(request.base_url).rstrip("/")
    if base.startswith("http://") and ("hf.space" in base or "vercel.app" in base):
        base = "https://" + base[len("http://"):]
    return f"{base}/api/rekordbox/spotify/callback"


def _serialize_track(tr: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": tr["id"],
        "title": tr.get("title") or "Untitled",
        "artist": tr.get("artist") or "Unknown Artist",
        "album": tr.get("album") or "Single",
        "genre": tr.get("genre") or "Electronic",
        "playlist_name": tr.get("playlist_name") or "Mi USB",
        "filename": tr.get("filename") or "",
        "bpm": float(tr.get("bpm") or 120.0),
        "key": tr.get("key") or "8A",
        "first_beat_ms": int(tr.get("first_beat_ms") or 0),
        "duration_ms": int(tr.get("duration_ms") or 0),
        "duration_sec": int(tr.get("duration_sec") or 0),
        "size_bytes": int(tr.get("size_bytes") or 0),
        "bitrate": int(tr.get("bitrate") or 320),
        "exported_cdj": bool(tr.get("exported_cdj", False)),
        "hot_cues": tr.get("hot_cues") or [],
    }


def _analyze_and_build_track(
    *,
    track_id: str,
    file_path: Path,
    playlist_name: str,
    bpm_min: float = 88.0,
    bpm_max: float = 175.0,
    auto_cues: bool = True,
    quantize: bool = True,
    fallback_title: str | None = None,
    fallback_artist: str | None = None,
    pre_analyzed: dict[str, Any] | None = None,
) -> dict[str, Any]:
    info = pre_analyzed or analyze_track(
        file_path,
        bpm_min=bpm_min,
        bpm_max=bpm_max,
        include_waveforms=False,
    )
    cues_list: list[dict[str, Any]] = []
    if auto_cues:
        try:
            res = detect_auto_hot_cues(
                file_path,
                bpm_min=bpm_min,
                bpm_max=bpm_max,
                quantize_to_beat=quantize,
            )
            cues_list = [
                {"slot": int(c.slot), "time_ms": int(c.time_ms), "label": str(c.label or "")}
                for c in res.get("cues", [])
            ]
        except Exception:
            cues_list = []

    title = info.get("title") or fallback_title or file_path.stem
    artist = info.get("artist") or fallback_artist or "Unknown Artist"
    return {
        "id": track_id,
        "path": str(file_path),
        "filename": file_path.name,
        "playlist_name": playlist_name,
        "title": title,
        "artist": artist,
        "album": info.get("album") or "Single",
        "genre": info.get("genre") or "Electronic",
        "bpm": float(info.get("bpm") or 120.0),
        "key": str(info.get("key") or "8A"),
        "first_beat_ms": int(info.get("first_beat_ms") or 0),
        "duration_ms": int(info.get("duration_ms") or 1000),
        "duration_sec": max(1, int(info.get("duration_sec") or 1)),
        "sample_rate": int(info.get("sample_rate") or 44100),
        "bitrate": int(info.get("bitrate") or 320),
        "bit_depth": int(info.get("bit_depth") or 16),
        "release_year": int(info.get("release_year") or 0),
        "track_no": int(info.get("track_no") or 0),
        "size_bytes": int(file_path.stat().st_size),
        "exported_cdj": False,
        "hot_cues": cues_list,
    }


# -----------------------------------------------------------------------------
# Estado en memoria para transferencias en segundo plano (por job_id)
# -----------------------------------------------------------------------------
class JobTransferRuntime:
    def __init__(self) -> None:
        self.busy: bool = False
        self.cancel_event = threading.Event()
        self.logs: list[dict[str, str]] = []
        self.tracks_live: list[dict[str, Any]] = []
        self.progress: dict[str, Any] = {
            "fraction": 0.0,
            "phase": "idle",
            "playlist": "",
            "song": "",
            "status": "idle",
            "summary": None,
            "error": None,
            "failed_tracks": [],
        }

    def emit_log(self, msg: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self.logs.append({"t": ts, "msg": str(msg)})
        if len(self.logs) > 400:
            self.logs = self.logs[-400:]

        m = str(msg)
        ok_m = re.search(r"->\s*(.+?)\s*-\s*(.+)$", m) or re.search(r"Guardada:\s*(.+?)\s*-\s*(.+)\.[a-z0-9]+$", m, re.I)
        skip_m = re.search(r"Ya existe en carpeta.*?:\s*(.+?)\.[a-z0-9]+$", m, re.I)
        err_m = re.search(r"✗\s*Falló(?: SoundCloud)?\s*'(.+?)\s*-\s*(.+?)':\s*(.+)$", m)
        if ok_m and "✓" in m:
            self.tracks_live.append({
                "n": len(self.tracks_live) + 1,
                "artist": ok_m.group(1).strip(),
                "title": ok_m.group(2).strip(),
                "folder": self.progress.get("playlist") or "Playlist",
                "status": "done",
                "progress": 1,
                "duration": 210,
            })
        elif skip_m:
            self.tracks_live.append({
                "n": len(self.tracks_live) + 1,
                "artist": "En caché",
                "title": skip_m.group(1).strip(),
                "folder": self.progress.get("playlist") or "Playlist",
                "status": "skipped",
                "reason": "Reutilizada desde caché",
                "progress": 1,
                "duration": 210,
            })
        elif err_m:
            self.tracks_live.append({
                "n": len(self.tracks_live) + 1,
                "artist": err_m.group(1).strip(),
                "title": err_m.group(2).strip(),
                "folder": self.progress.get("playlist") or "Playlist",
                "status": "error",
                "reason": err_m.group(3).strip(),
                "progress": 1,
                "duration": 0,
            })

    def emit_progress(self, fraction: float, phase: str, playlist: str, song: str) -> None:
        self.progress["fraction"] = max(0.0, min(1.0, float(fraction)))
        self.progress["phase"] = phase
        self.progress["playlist"] = playlist
        self.progress["song"] = song


_RUNTIMES: dict[str, JobTransferRuntime] = {}
_RUNTIMES_LOCK = threading.Lock()


def _get_runtime(job_id: str) -> JobTransferRuntime:
    with _RUNTIMES_LOCK:
        rt = _RUNTIMES.get(job_id)
        if rt is None:
            rt = JobTransferRuntime()
            _RUNTIMES[job_id] = rt
        return rt


# -----------------------------------------------------------------------------
# Modelos Pydantic
# -----------------------------------------------------------------------------
class ConfigUpdatePayload(BaseModel):
    audio_format: str | None = None
    mp3_bitrate: str | None = None
    bpm_min: float | None = None
    bpm_max: float | None = None
    auto_backup: bool | None = None
    export_3band_waveforms: bool | None = None
    clean_metadata: bool | None = None
    duration_tolerance_sec: float | None = None
    min_bitrate_kbps: int | None = None
    spectral_cutoff_min_hz: int | None = None
    only_verified_results: bool | None = None
    hotcue_quantize: bool | None = None
    spotify_client_id: str | None = None
    spotify_client_secret: str | None = None
    cookie_text: str | None = None


class ParseUrlsPayload(BaseModel):
    urls: list[str] = Field(default_factory=list)


class SpotifyCodePayload(BaseModel):
    code_or_url: str


class CreateJobPayload(BaseModel):
    job_id: str | None = None


class ImportBeatsPayload(BaseModel):
    project_id: str
    track_ids: list[str] | None = None
    auto_cues: bool = True
    quantize: bool = True


class TransferSourceSpec(BaseModel):
    kind: str
    value: str
    title: str
    target_name: str


class TransferStartPayload(BaseModel):
    sources: list[TransferSourceSpec]
    destination_mode: str = "usb"  # "usb" | "local"
    keep_pioneer: bool = True
    auto_cues: bool = True


class AutoHotCuePayload(BaseModel):
    track_ids: list[str] | None = None
    overwrite: bool = False
    quantize: bool = True
    bpm_min: float = 88.0
    bpm_max: float = 175.0


class HotCuePointPayload(BaseModel):
    slot: int = Field(..., ge=1, le=8)
    time_ms: int = Field(..., ge=0)
    label: str = ""


class SaveHotCuesPayload(BaseModel):
    track_id: str
    bpm: float | None = None
    first_beat_ms: int | None = None
    cues: list[HotCuePointPayload] = Field(default_factory=list)


class ExportPioneerPayload(BaseModel):
    export_3band: bool = True


# -----------------------------------------------------------------------------
# Config y Spotify OAuth
# -----------------------------------------------------------------------------
@router.get("/config")
async def get_config(request: Request, user: dict = Depends(get_current_user)):
    uid = user["sub"]
    cfg = _load_user_config(uid)
    return {
        "audio_format": cfg["audio_format"],
        "mp3_bitrate": cfg["mp3_bitrate"],
        "bpm_min": cfg["bpm_min"],
        "bpm_max": cfg["bpm_max"],
        "auto_backup": cfg["auto_backup"],
        "export_3band_waveforms": cfg["export_3band_waveforms"],
        "clean_metadata": cfg["clean_metadata"],
        "duration_tolerance_sec": cfg["duration_tolerance_sec"],
        "min_bitrate_kbps": cfg["min_bitrate_kbps"],
        "only_verified_results": cfg["only_verified_results"],
        "hotcue_quantize": cfg["hotcue_quantize"],
        "spotify_client_id": cfg["spotify_client_id"],
        "spotify_client_secret_set": bool(cfg.get("spotify_client_secret")),
        "spotify_redirect_uri": _spotify_redirect_uri(request),
        "cookie_set": bool(cfg.get("cookie_text")),
        "server_cookie_available": bool(_resolve_server_cookies_text()),
    }


def _resolve_server_cookies_text() -> str:
    """Devuelve el cookies.txt general del servidor (YOUTUBE_COOKIES_B64 o YOUTUBE_COOKIES_TEXT)."""
    import base64
    import os

    b64_val = (os.getenv("YOUTUBE_COOKIES_B64") or "").strip()
    if b64_val:
        try:
            decoded = base64.b64decode(b64_val).decode("utf-8", errors="replace").strip()
            if decoded:
                return decoded
        except Exception:
            pass
    raw_val = (os.getenv("YOUTUBE_COOKIES_TEXT") or "").strip()
    return raw_val


@router.post("/config")
async def update_config(
    payload: ConfigUpdatePayload,
    request: Request,
    user: dict = Depends(get_current_user),
):
    uid = user["sub"]
    cfg = _load_user_config(uid)
    for k, v in payload.model_dump(exclude_none=True).items():
        if k == "spotify_client_secret" and not str(v).strip():
            continue
        cfg[k] = v
    _save_user_config(uid, cfg)
    return await get_config(request, user)


@router.get("/spotify/status")
async def spotify_status(request: Request, user: dict = Depends(get_current_user)):
    uid = user["sub"]
    cfg = _load_user_config(uid)
    cid, csec = resolve_credentials(cfg.get("spotify_client_id", ""), cfg.get("spotify_client_secret", ""))
    cache_p = _spotify_cache_path(uid)
    connected = has_cached_session(cache_p)
    profile: dict[str, Any] = {}
    if connected and cid and csec:
        try:
            sp = await asyncio.to_thread(
                get_cached_spotify_client, cid, csec, cache_p, _spotify_redirect_uri(request)
            )
            profile = await asyncio.to_thread(fetch_user_profile_and_playlists, sp)
        except Exception:
            connected = False
    return {
        "connected": connected,
        "has_credentials": bool(cid and csec),
        "redirect_uri": _spotify_redirect_uri(request),
        **profile,
    }


@router.post("/spotify/auth-url")
async def spotify_auth_url(request: Request, user: dict = Depends(get_current_user)):
    uid = user["sub"]
    cfg = _load_user_config(uid)
    cid, csec = resolve_credentials(cfg.get("spotify_client_id", ""), cfg.get("spotify_client_secret", ""))
    if not cid or not csec:
        raise HTTPException(
            status_code=400,
            detail="Introduce tu Spotify Client ID y Client Secret antes de conectar.",
        )
    auth_url = await asyncio.to_thread(
        get_authorize_url,
        cid,
        csec,
        _spotify_cache_path(uid),
        _spotify_redirect_uri(request),
        uid,
    )
    return {"auth_url": auth_url, "redirect_uri": _spotify_redirect_uri(request)}


@router.get("/spotify/callback", response_class=HTMLResponse)
async def spotify_oauth_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
):
    if error or not code or not state:
        return HTMLResponse(
            "<html><body style='background:#07080b;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'>"
            f"<div><h2>Error conectando Spotify</h2><p>{error or 'Falta código OAuth'}</p></div></body></html>",
            status_code=400,
        )
    uid = state
    cfg = _load_user_config(uid)
    cid, csec = resolve_credentials(cfg.get("spotify_client_id", ""), cfg.get("spotify_client_secret", ""))
    try:
        await asyncio.to_thread(
            exchange_code_or_url,
            cid,
            csec,
            _spotify_cache_path(uid),
            _spotify_redirect_uri(request),
            code,
        )
    except Exception as exc:
        return HTMLResponse(
            "<html><body style='background:#07080b;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'>"
            f"<div><h2>Error al validar token</h2><p>{exc}</p></div></body></html>",
            status_code=500,
        )
    return HTMLResponse(
        "<html><body style='background:#07080b;color:#e8e9ee;font-family:sans-serif;display:grid;place-items:center;height:100vh;text-align:center'>"
        "<div><h2 style='color:#34d399'>✓ Spotify conectado correctamente</h2>"
        "<p>Ya puedes cerrar esta ventana y volver a Pioneer USB Sync.</p>"
        "<script>try{window.opener&&window.opener.postMessage({type:'spotify_connected'},'*');setTimeout(()=>window.close(),900);}catch(e){}</script>"
        "</div></body></html>"
    )


@router.post("/spotify/exchange")
async def spotify_manual_exchange(
    payload: SpotifyCodePayload,
    request: Request,
    user: dict = Depends(get_current_user),
):
    uid = user["sub"]
    cfg = _load_user_config(uid)
    cid, csec = resolve_credentials(cfg.get("spotify_client_id", ""), cfg.get("spotify_client_secret", ""))
    if not cid or not csec:
        raise HTTPException(status_code=400, detail="Faltan credenciales de Spotify.")
    try:
        sp = await asyncio.to_thread(
            exchange_code_or_url,
            cid,
            csec,
            _spotify_cache_path(uid),
            _spotify_redirect_uri(request),
            payload.code_or_url,
        )
        profile = await asyncio.to_thread(fetch_user_profile_and_playlists, sp)
        return {"connected": True, **profile}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/spotify/logout")
async def spotify_logout(user: dict = Depends(get_current_user)):
    clear_spotify_session(_spotify_cache_path(user["sub"]))
    return {"ok": True}


# -----------------------------------------------------------------------------
# Resolución instantánea de URLs (Spotify / SoundCloud -> Cola de orígenes)
# -----------------------------------------------------------------------------
@router.post("/sources/parse")
async def parse_sources_urls(
    payload: ParseUrlsPayload,
    _user: dict = Depends(get_current_user),
):
    parsed_items: list[dict[str, Any]] = []
    invalid: list[str] = []
    spotify_kind_map = {
        "playlist": "spotify_playlist",
        "track": "spotify_track",
        "album": "spotify_album",
        "artist": "spotify_artist",
    }
    soundcloud_kind_map = {
        "playlist": "soundcloud_playlist",
        "track": "soundcloud_track",
    }

    expanded_urls: list[str] = []
    for raw_u in payload.urls:
        for token in [t.strip() for t in str(raw_u or "").replace(",", "\n").split() if t.strip()]:
            expanded_urls.append(token)

    for raw_u in expanded_urls:
        parsed = await asyncio.to_thread(parse_media_url, raw_u, True)
        if parsed is None:
            if raw_u.strip():
                invalid.append(raw_u.strip())
            continue
        platform = parsed.get("platform", "spotify")
        kind_raw = parsed["kind"]
        if platform == "soundcloud":
            kind = soundcloud_kind_map.get(kind_raw, "soundcloud_track")
        elif platform == "youtube":
            kind = "youtube_playlist" if kind_raw == "playlist" else "youtube_track"
        else:
            kind = spotify_kind_map.get(kind_raw, "spotify_playlist")
        parsed_items.append({
            "platform": platform,
            "kind": kind,
            "value": parsed["url"],
            "title": parsed["fallback_title"],
            "track_count": None,
        })

    if parsed_items:
        def _resolve_one(item: dict[str, Any]) -> dict[str, Any]:
            try:
                if item["platform"] == "soundcloud":
                    meta = fetch_soundcloud_metadata(item["value"])
                    if meta.get("title"):
                        item["title"] = meta["title"]
                    if meta.get("kind") == "playlist":
                        item["kind"] = "soundcloud_playlist"
                    elif meta.get("kind") == "track":
                        item["kind"] = "soundcloud_track"
                    if meta.get("track_count") is not None:
                        item["track_count"] = meta["track_count"]
                elif item["platform"] == "youtube":
                    meta = fetch_youtube_metadata(item["value"])
                    if meta.get("title"):
                        item["title"] = meta["title"]
                    if meta.get("kind") == "playlist":
                        item["kind"] = "youtube_playlist"
                    elif meta.get("kind") == "track":
                        item["kind"] = "youtube_track"
                    if meta.get("track_count") is not None:
                        item["track_count"] = meta["track_count"]
                else:
                    meta = fetch_spotify_metadata(item["value"])
                    if meta.get("title"):
                        item["title"] = meta["title"]
                    if meta.get("track_count") is not None:
                        item["track_count"] = meta["track_count"]
            except Exception:
                pass
            return item

        loop = asyncio.get_running_loop()
        with ThreadPoolExecutor(max_workers=min(6, len(parsed_items))) as pool:
            tasks = [loop.run_in_executor(pool, _resolve_one, it) for it in parsed_items]
            parsed_items = list(await asyncio.gather(*tasks))

    return {"items": parsed_items, "invalid": invalid}


# -----------------------------------------------------------------------------
# Gestión de sesiones / jobs
# -----------------------------------------------------------------------------
@router.post("/jobs")
async def create_or_get_job(
    payload: CreateJobPayload | None = None,
    user: dict = Depends(get_current_user),
):
    user_id = user["sub"]
    requested_id = payload.job_id if payload else None
    if requested_id:
        jdir = _job_dir(user_id, requested_id)
        mpath = _manifest_path(jdir)
        if mpath.exists():
            data = json.loads(mpath.read_text(encoding="utf-8"))
            return {
                "job_id": data["job_id"],
                "tracks": [_serialize_track(t) for t in data.get("tracks", [])],
                "uploaded_batches": data.get("uploaded_batches", []),
                "export_ready": bool(data.get("export_ready")),
                "export_summary": data.get("export_summary"),
                "staging_files": data.get("staging_files", []),
            }

    job_id = str(uuid.uuid4())
    jdir = _job_dir(user_id, job_id)
    (jdir / "sources").mkdir(parents=True, exist_ok=True)
    data = {
        "job_id": job_id,
        "user_id": user_id,
        "tracks": [],
        "uploaded_batches": [],
        "export_ready": False,
        "export_summary": None,
        "staging_files": [],
    }
    _save_manifest(jdir, data)
    return {
        "job_id": job_id,
        "tracks": [],
        "uploaded_batches": [],
        "export_ready": False,
        "export_summary": None,
        "staging_files": [],
    }


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, user: dict = Depends(get_current_user)):
    _, data = _load_manifest(user["sub"], job_id)
    return {
        "job_id": data["job_id"],
        "tracks": [_serialize_track(t) for t in data.get("tracks", [])],
        "uploaded_batches": data.get("uploaded_batches", []),
        "export_ready": bool(data.get("export_ready")),
        "export_summary": data.get("export_summary"),
        "staging_files": data.get("staging_files", []),
    }


@router.post("/jobs/{job_id}/upload-folder")
async def upload_local_folder_batch(
    job_id: str,
    files: list[UploadFile] = File(...),
    folder_name: str = Form("Carpeta local"),
    user: dict = Depends(get_current_user),
):
    """Sube archivos locales a una carpeta de staging para usarlos como origen en la Cola (Paso 1)."""
    jdir, data = _load_manifest(user["sub"], job_id)
    batch_id = str(uuid.uuid4())[:8]
    clean_name = _safe_segment(folder_name, "Carpeta local")
    batch_dir = jdir / "uploads" / f"{batch_id}_{clean_name}"
    batch_dir.mkdir(parents=True, exist_ok=True)

    saved_count = 0
    total_bytes = 0
    for up in files:
        orig = Path(up.filename or "track.mp3")
        ext = orig.suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            continue
        raw = await up.read()
        if not raw:
            continue
        dest = batch_dir / f"{_safe_segment(orig.stem, 'track')}{ext}"
        if dest.exists():
            dest = batch_dir / f"{saved_count}_{_safe_segment(orig.stem, 'track')}{ext}"
        dest.write_bytes(raw)
        saved_count += 1
        total_bytes += len(raw)

    if saved_count == 0:
        raise HTTPException(status_code=400, detail="No se encontraron archivos de audio compatibles.")

    batch_entry = {
        "id": f"upload:{batch_id}",
        "name": clean_name,
        "path": str(batch_dir),
        "track_count": saved_count,
        "size_bytes": total_bytes,
    }
    batches = data.setdefault("uploaded_batches", [])
    batches.insert(0, batch_entry)
    _save_manifest(jdir, data)
    return {"batch": batch_entry, "uploaded_batches": batches}


@router.post("/jobs/{job_id}/upload")
async def upload_tracks_to_job(
    job_id: str,
    files: list[UploadFile] = File(...),
    playlist_name: str = Form("Mi USB"),
    auto_cues: bool = Form(True),
    quantize: bool = Form(True),
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    cfg = _load_user_config(user["sub"])
    pl_name = _safe_segment(playlist_name, "Mi USB")
    pl_dir = jdir / "sources" / pl_name
    pl_dir.mkdir(parents=True, exist_ok=True)

    added: list[dict[str, Any]] = []
    skipped: list[str] = []

    for up in files:
        orig = Path(up.filename or "track.mp3")
        ext = orig.suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            skipped.append(orig.name)
            continue

        track_id = str(uuid.uuid4())[:8]
        safe_fname = f"{_safe_segment(orig.stem, 'track')}{ext}"
        dest = pl_dir / f"{track_id}_{safe_fname}"
        content = await up.read()
        if not content:
            skipped.append(orig.name)
            continue
        dest.write_bytes(content)

        tr = await asyncio.to_thread(
            _analyze_and_build_track,
            track_id=track_id,
            file_path=dest,
            playlist_name=pl_name,
            bpm_min=float(cfg.get("bpm_min") or 88.0),
            bpm_max=float(cfg.get("bpm_max") or 175.0),
            auto_cues=auto_cues,
            quantize=quantize,
            fallback_title=orig.stem,
            fallback_artist=user.get("username") or "Producer",
        )
        data["tracks"].append(tr)
        added.append(_serialize_track(tr))

    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {
        "added": added,
        "skipped": skipped,
        "tracks": [_serialize_track(t) for t in data["tracks"]],
    }


async def _stage_beats_project_files(
    user_id: str,
    project_id: str,
    dest_dir: Path,
    log_cb: Any = None,
) -> list[Path]:
    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchrow(
            "SELECT id::text, title FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            project_id,
            user_id,
        )
        if not proj:
            return []
        t_rows = await conn.fetch(
            """
            SELECT t.id::text, t.title, tv.original_filename, tv.drive_file_id, tv.b2_stream_key, tv.status
            FROM beats.tracks t
            JOIN beats.track_versions tv ON tv.id = t.active_version_id
            WHERE t.project_id = $1::uuid
            ORDER BY t.position ASC, t.created_at ASC
            """,
            project_id,
        )

    dest_dir.mkdir(parents=True, exist_ok=True)
    out: list[Path] = []
    for row in t_rows:
        if row["status"] and row["status"] != "ready":
            continue
        orig_name = row["original_filename"] or f"{row['title']}.mp3"
        ext = Path(orig_name).suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            ext = ".mp3"
        dest = dest_dir / f"{_safe_segment(row['title'], 'beat')}{ext}"
        if dest.exists() and dest.stat().st_size > 0:
            out.append(dest)
            continue

        downloaded = False
        if row["drive_file_id"] and drive_storage.enabled:
            try:
                await drive_storage.download_to_path(row["drive_file_id"], dest)
                downloaded = dest.exists() and dest.stat().st_size > 0
            except Exception:
                downloaded = False

        if not downloaded and row["b2_stream_key"] and b2_storage.enabled:
            import httpx

            dest = dest.with_suffix(".mp3")
            url = b2_storage.get_presigned_url(row["b2_stream_key"], expires_in=900)
            async with httpx.AsyncClient(timeout=60.0) as client:
                r = await client.get(url)
                if r.status_code == 200 and r.content:
                    dest.write_bytes(r.content)
                    downloaded = True

        if downloaded:
            if log_cb:
                log_cb(f"✓ Importado de Beats -> Producer - {row['title']}")
            out.append(dest)
    return out


# -----------------------------------------------------------------------------
# Transferencia completa en segundo plano (Paso 2 -> Paso 3 con progreso y logs)
# -----------------------------------------------------------------------------
@router.get("/jobs/{job_id}/transfer/status")
async def get_transfer_status(job_id: str, user: dict = Depends(get_current_user)):
    _, data = _load_manifest(user["sub"], job_id)
    rt = _get_runtime(job_id)
    return {
        "busy": rt.busy,
        "progress": rt.progress,
        "logs": rt.logs[-150:],
        "tracks_live": rt.tracks_live[-40:],
        "tracks": [_serialize_track(t) for t in data.get("tracks", [])],
        "export_summary": data.get("export_summary"),
        "staging_files": data.get("staging_files", []),
    }


@router.post("/jobs/{job_id}/transfer/cancel")
async def cancel_transfer(job_id: str, user: dict = Depends(get_current_user)):
    _load_manifest(user["sub"], job_id)
    rt = _get_runtime(job_id)
    if rt.busy:
        rt.cancel_event.set()
        rt.emit_log("Cancelando transferencia por petición del usuario...")
    return {"ok": True}


@router.post("/jobs/{job_id}/transfer/start")
async def start_transfer(
    job_id: str,
    payload: TransferStartPayload,
    request: Request,
    user: dict = Depends(get_current_user),
):
    uid = user["sub"]
    jdir, data = _load_manifest(uid, job_id)
    rt = _get_runtime(job_id)
    if rt.busy:
        raise HTTPException(status_code=409, detail="Ya hay una transferencia en curso.")
    if not payload.sources:
        raise HTTPException(status_code=400, detail="Añade al menos un origen a la cola.")

    cfg = _load_user_config(uid)
    redirect_uri = _spotify_redirect_uri(request)
    username = user.get("username") or "Producer"

    # Pre-resolver proyectos de Beats en async antes de lanzar el thread worker
    beats_staged: dict[str, list[Path]] = {}
    non_beats_sources: list[dict[str, Any]] = []
    for src in payload.sources:
        s_dict = src.model_dump()
        if s_dict["kind"] == "beats_project":
            proj_id = s_dict["value"].replace("beats:", "")
            b_dir = jdir / "beats_staging" / _safe_segment(proj_id, "proj")
            paths = await _stage_beats_project_files(uid, proj_id, b_dir)
            if paths:
                beats_staged.setdefault(s_dict["target_name"], []).extend(paths)
        elif s_dict["kind"] == "local_folder" and s_dict["value"].startswith("upload:"):
            batch = next(
                (b for b in data.get("uploaded_batches", []) if b["id"] == s_dict["value"]),
                None,
            )
            if batch and Path(batch["path"]).exists():
                s_dict["value"] = batch["path"]
                non_beats_sources.append(s_dict)
        else:
            non_beats_sources.append(s_dict)

    rt.busy = True
    rt.cancel_event.clear()
    rt.logs.clear()
    rt.tracks_live.clear()
    rt.progress = {
        "fraction": 0.02,
        "phase": "resolve",
        "playlist": payload.sources[0].target_name,
        "song": "Preparando cola de orígenes...",
        "status": "running",
        "summary": None,
        "error": None,
        "failed_tracks": [],
        "fallback_tracks": [],
    }

    threading.Thread(
        target=_run_job_transfer_worker,
        kwargs={
            "uid": uid,
            "username": username,
            "job_id": job_id,
            "jdir": jdir,
            "rt": rt,
            "cfg": cfg,
            "redirect_uri": redirect_uri,
            "non_beats_sources": non_beats_sources,
            "beats_staged": beats_staged,
            "dest_mode": payload.destination_mode,
            "keep_pioneer": payload.keep_pioneer,
            "auto_cues": payload.auto_cues,
        },
        daemon=True,
    ).start()

    return {"started": True}


def _run_job_transfer_worker(
    *,
    uid: str,
    username: str,
    job_id: str,
    jdir: Path,
    rt: JobTransferRuntime,
    cfg: dict[str, Any],
    redirect_uri: str,
    non_beats_sources: list[dict[str, Any]],
    beats_staged: dict[str, list[Path]],
    dest_mode: str,
    keep_pioneer: bool,
    auto_cues: bool,
) -> None:
    failed_tracks: list[dict[str, Any]] = []
    fallback_tracks: list[dict[str, Any]] = []
    try:
        _, data = _load_manifest(uid, job_id)
        sources_dir = jdir / "sources"
        sources_dir.mkdir(parents=True, exist_ok=True)

        cookie_file_str = ""
        user_cookie_txt = str(cfg.get("cookie_text") or "").strip()
        effective_cookie_txt = user_cookie_txt or _resolve_server_cookies_text()
        if effective_cookie_txt:
            cp = jdir / "cookies.txt"
            cp.write_text(effective_cookie_txt, encoding="utf-8")
            cookie_file_str = str(cp)
            if not user_cookie_txt:
                rt.emit_log("  Usando cookies.txt general del servidor (sin cookies propias del usuario).")

        quality_cfg = DownloadQuality(
            duration_tolerance_sec=float(cfg.get("duration_tolerance_sec") or 15.0),
            min_bitrate_kbps=int(cfg.get("min_bitrate_kbps") or 192),
            clean_metadata=bool(cfg.get("clean_metadata", True)),
            cookie_file=cookie_file_str,
            spectral_cutoff_min_hz=int(cfg.get("spectral_cutoff_min_hz") or 14500),
            only_verified_results=bool(cfg.get("only_verified_results", True)),
        )

        has_account_sources = any(
            s["kind"] in ("spotify_account_playlist", "spotify_liked") for s in non_beats_sources
        )
        sp_client = None
        if has_account_sources:
            try:
                sp_client = get_cached_spotify_client(
                    cfg.get("spotify_client_id", ""),
                    cfg.get("spotify_client_secret", ""),
                    _spotify_cache_path(uid),
                    redirect_uri,
                )
            except Exception as exc:
                rt.emit_log(f"ADVERTENCIA: Sesión Spotify no disponible ({exc}). Usando modo público.")

        def _account_resolver(item: dict[str, Any]) -> list[dict[str, Any]]:
            if sp_client is None:
                raise RuntimeError("Sesión de Spotify no iniciada.")
            return resolve_account_source_entries(sp_client, item, log_callback=rt.emit_log)

        grouped_files: dict[str, list[Path]] = {}
        for k, v in beats_staged.items():
            grouped_files.setdefault(k, []).extend(v)
            for p in v:
                rt.emit_log(f"✓ Beats listo -> {username} - {p.stem}")

        simple_zip_mode = not keep_pioneer and not auto_cues
        if non_beats_sources:
            def _on_dl_prog(frac: float, grp_name: str, detail: str) -> None:
                span = 0.84 if simple_zip_mode else 0.44
                rt.emit_progress(0.04 + frac * span, "download", grp_name, detail)

            mp3_br = f"{int(cfg.get('mp3_bitrate') or 320)}k"
            dl_map = prepare_grouped_sources(
                grouped_sources=non_beats_sources,
                staging_dir=sources_dir,
                audio_format=str(cfg.get("audio_format") or "mp3"),
                mp3_bitrate=mp3_br,
                log_callback=rt.emit_log,
                progress_callback=_on_dl_prog,
                cancel_event=rt.cancel_event,
                quality=quality_cfg,
                spotify_entries_resolver=_account_resolver if sp_client else None,
                failed_tracks_out=failed_tracks,
                fallback_tracks_out=fallback_tracks,
            )
            for k, paths in dl_map.items():
                grouped_files.setdefault(k, []).extend(paths)

        if rt.cancel_event.is_set():
            raise RuntimeError("Transferencia cancelada por el usuario.")

        total_files = sum(len(v) for v in grouped_files.values())
        if total_files == 0:
            reason = str(failed_tracks[0].get("reason") or "sin resultados") if failed_tracks else "sin pistas válidas"
            raise RuntimeError(f"No se pudo obtener ninguna pista ({reason}).")

        # Fase 2: Análisis DSP paralelo + Hot Cues (solo en modo Pioneer)
        bpm_min = float(cfg.get("bpm_min") or 88.0)
        bpm_max = float(cfg.get("bpm_max") or 175.0)
        quantize = bool(cfg.get("hotcue_quantize", True))
        clean_meta = bool(cfg.get("clean_metadata", True))

        unique_paths = list(dict.fromkeys(p for paths in grouped_files.values() for p in paths if p.exists()))
        analyzed_by_path: dict[Path, dict[str, Any]] = {}
        if not simple_zip_mode:
            rt.emit_progress(0.50, "analyze", "Análisis DSP", f"Analizando {len(unique_paths)} pista(s)...")

            def _on_an_prog(done_n: int, tot_n: int, _p_done: Path, info_done: dict[str, Any]) -> None:
                frac = 0.50 + (done_n / max(1, tot_n)) * 0.26
                rt.emit_progress(
                    frac,
                    "analyze",
                    "Beatgrid Zero-Drift",
                    f"({done_n}/{tot_n}) {info_done.get('artist', '')} - {info_done.get('title', '')}",
                )

            analyzed_by_path = analyze_tracks_parallel(
                paths=unique_paths,
                bpm_min=bpm_min,
                bpm_max=bpm_max,
                include_waveforms=True,
                clean_metadata=clean_meta,
                progress_callback=_on_an_prog,
                cancel_event=rt.cancel_event,
            )

        # Actualizar tracks en el manifest de la sesión
        existing_by_path = {t["path"]: t for t in data.get("tracks", [])}
        new_manifest_tracks: list[dict[str, Any]] = []
        playlists_for_pioneer: dict[str, list[dict[str, Any]]] = {}

        for pl_name, paths in grouped_files.items():
            for fpath in paths:
                if not fpath.exists():
                    continue
                if simple_zip_mode:
                    tr_entry = {
                        "id": str(uuid.uuid4())[:8],
                        "path": str(fpath),
                        "playlist_name": pl_name,
                        "title": fpath.stem,
                        "artist": "",
                        "exported_cdj": False,
                    }
                    new_manifest_tracks.append(tr_entry)
                    playlists_for_pioneer.setdefault(pl_name, []).append({"path": fpath})
                    continue

                an_info = analyzed_by_path.get(fpath)
                prev = existing_by_path.get(str(fpath))
                if prev:
                    prev["playlist_name"] = pl_name
                    tr_entry = prev
                else:
                    tr_entry = _analyze_and_build_track(
                        track_id=str(uuid.uuid4())[:8],
                        file_path=fpath,
                        playlist_name=pl_name,
                        bpm_min=bpm_min,
                        bpm_max=bpm_max,
                        auto_cues=auto_cues,
                        quantize=quantize,
                        fallback_title=fpath.stem,
                        fallback_artist=username,
                        pre_analyzed=an_info,
                    )
                tr_entry["exported_cdj"] = bool(dest_mode == "usb" or keep_pioneer)
                new_manifest_tracks.append(tr_entry)

                pioneer_tr = dict(tr_entry)
                pioneer_tr["path"] = fpath
                pioneer_tr["album"] = tr_entry.get("album") or "Single"
                pioneer_tr["genre"] = tr_entry.get("genre") or "Electronic"
                if an_info:
                    if an_info.get("waveforms"):
                        pioneer_tr["waveforms"] = an_info["waveforms"]
                    if an_info.get("cover_bytes"):
                        pioneer_tr["cover_bytes"] = an_info["cover_bytes"]
                pioneer_tr["hot_cues"] = [
                    HotCuePoint(int(c["slot"]), int(c["time_ms"]), str(c.get("label", "")))
                    for c in (tr_entry.get("hot_cues") or [])
                ]
                playlists_for_pioneer.setdefault(pl_name, []).append(pioneer_tr)

        # Fase 3: Construcción de estructura Pioneer o carpetas limpias + ZIP
        staging_base = jdir / "staging"
        export_root = staging_base / "dry_run_usb"
        if export_root.exists():
            shutil.rmtree(export_root, ignore_errors=True)
        export_root.mkdir(parents=True, exist_ok=True)

        if simple_zip_mode:
            rt.emit_progress(0.90, "export", "Empaquetando .ZIP", f"Preparando {len(new_manifest_tracks)} pista(s)...")
        else:
            rt.emit_progress(0.78, "export", "Base de datos Pioneer", "Generando export.pdb + ANLZ...")

        if dest_mode == "usb" or keep_pioneer:
            export_playlists_to_pioneer_usb(
                playlists_tracks=playlists_for_pioneer,
                usb_letter="",
                do_backup=False,
                export_3band=bool(cfg.get("export_3band_waveforms", True)),
                log_callback=rt.emit_log,
                cancel_event=rt.cancel_event,
                dry_run=True,
                staging_base_dir=staging_base,
            )
        else:
            export_playlists_to_local_folder(
                grouped_files=grouped_files,
                dest_dir=export_root,
                clean_metadata=clean_meta,
                log_callback=rt.emit_log,
                cancel_event=rt.cancel_event,
            )

        staging_files: list[dict[str, Any]] = []
        for p in sorted(export_root.rglob("*")):
            if p.is_file():
                rel = p.relative_to(export_root).as_posix()
                staging_files.append({"path": rel, "size_bytes": p.stat().st_size})

        zip_path = jdir / "Pioneer_USB_Export.zip"
        if zip_path.exists():
            zip_path.unlink(missing_ok=True)
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for item in staging_files:
                zf.write(export_root / item["path"], arcname=item["path"])

        folder_counts = [
            {"name": pl_n, "count": len(tr_list)}
            for pl_n, tr_list in playlists_for_pioneer.items()
        ]
        export_summary = {
            "exported_tracks": len(new_manifest_tracks),
            "playlists": list(playlists_for_pioneer.keys()),
            "folders": folder_counts,
            "zip_size_bytes": int(zip_path.stat().st_size),
            "file_count": len(staging_files),
            "failed_tracks": failed_tracks,
            "fallback_tracks": fallback_tracks,
        }

        new_paths_set = {t["path"] for t in new_manifest_tracks}
        retained_prev = [
            t for t in data.get("tracks", [])
            if t.get("path") not in new_paths_set and Path(str(t.get("path", ""))).exists()
        ]
        data["tracks"] = retained_prev + new_manifest_tracks
        data["export_ready"] = True
        data["export_summary"] = export_summary
        data["staging_files"] = staging_files
        _save_manifest(jdir, data)

        rt.progress["status"] = "completed"
        rt.progress["summary"] = export_summary
        rt.progress["failed_tracks"] = failed_tracks
        rt.progress["fallback_tracks"] = fallback_tracks
        rt.emit_progress(1.0, "export", "Completado", "¡Todo listo para pinchar!")
        rt.emit_log("✓ Librería Pioneer verificada y empaquetada correctamente.")
    except Exception as exc:
        rt.emit_log(f"ERROR: {exc}")
        rt.progress["status"] = "error"
        rt.progress["error"] = str(exc)
        rt.progress["failed_tracks"] = failed_tracks
        rt.progress["fallback_tracks"] = fallback_tracks
    finally:
        rt.busy = False


# -----------------------------------------------------------------------------
# Endpoints de pistas, Hot Cues, Waveform 3-bandas, Audio, Cover y Descarga
# -----------------------------------------------------------------------------
@router.post("/jobs/{job_id}/import-beats")
async def import_beats_to_job(
    job_id: str,
    payload: ImportBeatsPayload,
    user: dict = Depends(get_current_user),
):
    uid = user["sub"]
    jdir, data = _load_manifest(uid, job_id)
    cfg = _load_user_config(uid)
    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchrow(
            "SELECT id::text, title FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            payload.project_id,
            uid,
        )
        if not proj:
            raise HTTPException(status_code=404, detail="Proyecto de Beats no encontrado")

    pl_name = _safe_segment(proj["title"], "Beats")
    pl_dir = jdir / "sources" / pl_name
    paths = await _stage_beats_project_files(uid, payload.project_id, pl_dir)

    added: list[dict[str, Any]] = []
    existing_paths = {t["path"] for t in data.get("tracks", [])}
    for fpath in paths:
        if str(fpath) in existing_paths:
            continue
        tr = await asyncio.to_thread(
            _analyze_and_build_track,
            track_id=str(uuid.uuid4())[:8],
            file_path=fpath,
            playlist_name=pl_name,
            bpm_min=float(cfg.get("bpm_min") or 88.0),
            bpm_max=float(cfg.get("bpm_max") or 175.0),
            auto_cues=payload.auto_cues,
            quantize=payload.quantize,
            fallback_title=fpath.stem,
            fallback_artist=user.get("username") or "Producer",
        )
        data["tracks"].append(tr)
        added.append(_serialize_track(tr))

    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {"added": added, "tracks": [_serialize_track(t) for t in data["tracks"]]}


@router.delete("/jobs/{job_id}/tracks/{track_id}")
async def delete_track_from_job(
    job_id: str,
    track_id: str,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    kept = []
    removed = False
    for tr in data.get("tracks", []):
        if tr["id"] == track_id:
            removed = True
            p = Path(tr["path"])
            if p.exists():
                p.unlink(missing_ok=True)
        else:
            kept.append(tr)
    if not removed:
        raise HTTPException(status_code=404, detail="Pista no encontrada")
    data["tracks"] = kept
    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {"tracks": [_serialize_track(t) for t in kept]}


@router.post("/jobs/{job_id}/hotcues/auto")
async def compute_auto_hotcues_for_job(
    job_id: str,
    payload: AutoHotCuePayload,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    wanted = set(payload.track_ids) if payload.track_ids else None
    updated = 0
    protected = 0

    for tr in data.get("tracks", []):
        if wanted is not None and tr["id"] not in wanted:
            continue
        if not payload.overwrite and tr.get("hot_cues"):
            protected += 1
            continue
        fpath = Path(tr["path"])
        if not fpath.exists():
            continue
        res = await asyncio.to_thread(
            detect_auto_hot_cues,
            fpath,
            bpm_min=payload.bpm_min,
            bpm_max=payload.bpm_max,
            quantize_to_beat=payload.quantize,
        )
        tr["hot_cues"] = [
            {"slot": int(c.slot), "time_ms": int(c.time_ms), "label": str(c.label or "")}
            for c in res.get("cues", [])
        ]
        updated += 1

    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {
        "updated": updated,
        "protected": protected,
        "tracks": [_serialize_track(t) for t in data["tracks"]],
    }


def _find_track(data: dict[str, Any], track_id: str) -> dict[str, Any]:
    for tr in data.get("tracks", []):
        if tr["id"] == track_id:
            return tr
    raise HTTPException(status_code=404, detail="Pista no encontrada")


@router.get("/jobs/{job_id}/tracks/{track_id}/waveform")
async def get_track_waveform(
    job_id: str,
    track_id: str,
    user: dict = Depends(get_current_user),
):
    uid = user["sub"]
    _, data = _load_manifest(uid, job_id)
    cfg = _load_user_config(uid)
    tr = _find_track(data, track_id)
    fpath = Path(tr["path"])
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Audio no encontrado en disco")

    wf = await asyncio.to_thread(
        compute_editor_waveform,
        fpath,
        3600,
        float(cfg.get("bpm_min") or 88.0),
        float(cfg.get("bpm_max") or 175.0),
    )
    low_list = wf["low"].tolist() if hasattr(wf["low"], "tolist") else list(wf["low"])
    mid_list = wf["mid"].tolist() if hasattr(wf["mid"], "tolist") else list(wf["mid"])
    high_list = wf["high"].tolist() if hasattr(wf["high"], "tolist") else list(wf["high"])
    total_list = wf["total"].tolist() if hasattr(wf["total"], "tolist") else list(wf["total"])

    return {
        "track": _serialize_track(tr),
        "duration_ms": int(wf["duration_ms"]),
        "bpm": float(tr.get("bpm") or wf["bpm"]),
        "first_beat_ms": int(tr.get("first_beat_ms") or wf["first_beat_ms"]),
        "low": low_list,
        "mid": mid_list,
        "high": high_list,
        "peaks": total_list,
        "cues": tr.get("hot_cues") or [],
    }


@router.get("/jobs/{job_id}/tracks/{track_id}/audio")
async def stream_track_audio(
    job_id: str,
    track_id: str,
    user: dict = Depends(get_current_user_for_stream),
):
    _, data = _load_manifest(user["sub"], job_id)
    tr = _find_track(data, track_id)
    fpath = Path(tr["path"])
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Audio no encontrado")
    media_type, _ = mimetypes.guess_type(fpath.name)
    return FileResponse(fpath, media_type=media_type or "audio/mpeg", filename=fpath.name)


@router.get("/jobs/{job_id}/tracks/{track_id}/cover")
async def get_track_cover(
    job_id: str,
    track_id: str,
    user: dict = Depends(get_current_user_for_stream),
):
    _, data = _load_manifest(user["sub"], job_id)
    tr = _find_track(data, track_id)
    fpath = Path(tr["path"])
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Portada no disponible")

    def _extract_cover() -> tuple[bytes, str] | None:
        try:
            from mutagen import File as MutagenFile

            mf = MutagenFile(str(fpath))
            if mf is None or not mf.tags:
                return None
            for k, v in mf.tags.items():
                if str(k).startswith("APIC") and hasattr(v, "data"):
                    return bytes(v.data), getattr(v, "mime", "image/jpeg") or "image/jpeg"
            if hasattr(mf, "pictures") and mf.pictures:
                pic = mf.pictures[0]
                return bytes(pic.data), getattr(pic, "mime", "image/jpeg") or "image/jpeg"
            if "covr" in mf.tags and mf.tags["covr"]:
                raw = bytes(mf.tags["covr"][0])
                return raw, "image/jpeg"
        except Exception:
            return None
        return None

    res = await asyncio.to_thread(_extract_cover)
    if not res:
        raise HTTPException(status_code=404, detail="Sin portada embebida")
    img_bytes, mime = res
    return Response(content=img_bytes, media_type=mime)


@router.post("/jobs/{job_id}/hotcues/save")
async def save_manual_hotcues(
    job_id: str,
    payload: SaveHotCuesPayload,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    tr = _find_track(data, payload.track_id)
    tr["hot_cues"] = [
        {"slot": int(c.slot), "time_ms": int(c.time_ms), "label": c.label.strip()}
        for c in payload.cues
    ]
    if payload.bpm is not None and payload.bpm > 0:
        tr["bpm"] = float(payload.bpm)
    if payload.first_beat_ms is not None and payload.first_beat_ms >= 0:
        tr["first_beat_ms"] = int(payload.first_beat_ms)
    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {"ok": True, "track": _serialize_track(tr)}


@router.post("/jobs/{job_id}/export")
async def export_job_to_pioneer(
    job_id: str,
    payload: ExportPioneerPayload | None = None,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    tracks = data.get("tracks", [])
    if not tracks:
        raise HTTPException(status_code=400, detail="Añade al menos una pista antes de exportar")

    export_3band = payload.export_3band if payload else True
    staging_base = jdir / "staging"
    dry_usb_dir = staging_base / "dry_run_usb"
    if dry_usb_dir.exists():
        shutil.rmtree(dry_usb_dir, ignore_errors=True)
    staging_base.mkdir(parents=True, exist_ok=True)

    playlists_map: dict[str, list[dict[str, Any]]] = {}
    for tr in tracks:
        fpath = Path(tr["path"])
        if not fpath.exists():
            continue
        pl = tr.get("playlist_name") or "Mi USB"
        tr_payload = dict(tr)
        info = await asyncio.to_thread(analyze_track, fpath, 88.0, 175.0, True)
        tr_payload["path"] = fpath
        tr_payload["album"] = tr.get("album") or info.get("album") or "Single"
        tr_payload["genre"] = tr.get("genre") or info.get("genre") or "Electronic"
        tr_payload["waveforms"] = info.get("waveforms")
        if info.get("cover_bytes"):
            tr_payload["cover_bytes"] = info["cover_bytes"]
        tr_payload["hot_cues"] = [
            HotCuePoint(int(c["slot"]), int(c["time_ms"]), str(c.get("label", "")))
            for c in (tr.get("hot_cues") or [])
        ]
        tr["exported_cdj"] = True
        playlists_map.setdefault(pl, []).append(tr_payload)

    if not playlists_map:
        raise HTTPException(status_code=400, detail="No se encontraron archivos de audio válidos")

    summary = await asyncio.to_thread(
        export_playlists_to_pioneer_usb,
        playlists_tracks=playlists_map,
        usb_letter="",
        do_backup=False,
        export_3band=export_3band,
        log_callback=lambda _msg: None,
        dry_run=True,
        staging_base_dir=staging_base,
    )

    staging_files: list[dict[str, Any]] = []
    for p in sorted(dry_usb_dir.rglob("*")):
        if p.is_file():
            rel = p.relative_to(dry_usb_dir).as_posix()
            staging_files.append({"path": rel, "size_bytes": p.stat().st_size})

    zip_path = jdir / "Pioneer_USB_Export.zip"
    if zip_path.exists():
        zip_path.unlink(missing_ok=True)

    def _build_zip() -> None:
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for item in staging_files:
                zf.write(dry_usb_dir / item["path"], arcname=item["path"])

    await asyncio.to_thread(_build_zip)

    folder_counts = [
        {"name": pl_n, "count": len(tr_list)}
        for pl_n, tr_list in playlists_map.items()
    ]
    data["export_ready"] = True
    data["export_summary"] = {
        "exported_tracks": int(summary.get("exported_count") or summary.get("exported_tracks") or len(tracks)),
        "playlists": list(playlists_map.keys()),
        "folders": folder_counts,
        "zip_size_bytes": int(zip_path.stat().st_size),
        "file_count": len(staging_files),
        "failed_tracks": [],
    }
    data["staging_files"] = staging_files
    _save_manifest(jdir, data)

    return {
        "ok": True,
        "export_summary": data["export_summary"],
        "staging_files": staging_files,
        "tracks": [_serialize_track(t) for t in tracks],
    }


@router.get("/jobs/{job_id}/download-zip")
async def download_pioneer_zip(
    job_id: str,
    user: dict = Depends(get_current_user_for_stream),
):
    jdir, _ = _load_manifest(user["sub"], job_id)
    zip_path = jdir / "Pioneer_USB_Export.zip"
    if not zip_path.exists():
        raise HTTPException(status_code=404, detail="Primero genera la exportación Pioneer")
    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename="Pioneer_USB_Export.zip",
    )


@router.get("/jobs/{job_id}/staging-file")
async def download_staging_file(
    job_id: str,
    path: str = Query(..., min_length=1),
    user: dict = Depends(get_current_user),
):
    jdir, _ = _load_manifest(user["sub"], job_id)
    dry_usb_dir = (jdir / "staging" / "dry_run_usb").resolve()
    target = (dry_usb_dir / path).resolve()
    if not str(target).startswith(str(dry_usb_dir)) or not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Archivo de staging no encontrado")
    return FileResponse(target, media_type="application/octet-stream", filename=target.name)
