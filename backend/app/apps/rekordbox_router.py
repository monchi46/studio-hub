from __future__ import annotations

import asyncio
import json
import mimetypes
from pathlib import Path
import re
import shutil
import uuid
import zipfile
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from app.apps.rekordbox.analyzer import analyze_track
from app.apps.rekordbox.downloader import (
    DownloadQuality,
    fetch_spotify_metadata,
    fetch_spotify_oembed_title,
    prepare_grouped_sources,
)
from app.apps.rekordbox.hot_cues import (
    HotCuePoint,
    compute_editor_waveform,
    detect_auto_hot_cues,
)
from app.apps.rekordbox.pioneer_exporter import export_playlists_to_pioneer_usb
from app.apps.rekordbox.url_parser import fetch_soundcloud_metadata, parse_media_url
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


def _job_dir(user_id: str, job_id: str) -> Path:
    safe_uid = _safe_segment(user_id, "user")
    safe_jid = _safe_segment(job_id, "job")
    return JOBS_ROOT / safe_uid / safe_jid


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


def _serialize_track(tr: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": tr["id"],
        "title": tr.get("title") or "Untitled",
        "artist": tr.get("artist") or "Unknown Artist",
        "album": tr.get("album") or "",
        "playlist_name": tr.get("playlist_name") or "Mi USB",
        "filename": tr.get("filename") or "",
        "bpm": float(tr.get("bpm") or 120.0),
        "key": tr.get("key") or "",
        "first_beat_ms": int(tr.get("first_beat_ms") or 0),
        "duration_ms": int(tr.get("duration_ms") or 0),
        "duration_sec": int(tr.get("duration_sec") or 0),
        "size_bytes": int(tr.get("size_bytes") or 0),
        "hot_cues": tr.get("hot_cues") or [],
    }


def _analyze_and_build_track(
    *,
    track_id: str,
    file_path: Path,
    playlist_name: str,
    bpm_min: float = 70.0,
    bpm_max: float = 180.0,
    auto_cues: bool = True,
    quantize: bool = True,
    fallback_title: str | None = None,
    fallback_artist: str | None = None,
) -> dict[str, Any]:
    info = analyze_track(
        file_path,
        bpm_min=bpm_min,
        bpm_max=bpm_max,
        include_waveforms=True,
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
        "album": info.get("album") or "",
        "bpm": float(info.get("bpm") or 120.0),
        "key": str(info.get("key") or ""),
        "first_beat_ms": int(info.get("first_beat_ms") or 0),
        "duration_ms": int(info.get("duration_ms") or 0),
        "duration_sec": int(info.get("duration_sec") or 0),
        "sample_rate": int(info.get("sample_rate") or 44100),
        "bitrate": int(info.get("bitrate") or 320),
        "bit_depth": int(info.get("bit_depth") or 16),
        "size_bytes": int(file_path.stat().st_size),
        "hot_cues": cues_list,
    }


class CreateJobPayload(BaseModel):
    job_id: str | None = None


class ImportBeatsPayload(BaseModel):
    project_id: str
    track_ids: list[str] | None = None
    auto_cues: bool = True
    quantize: bool = True


class AutoHotCuePayload(BaseModel):
    track_ids: list[str] | None = None
    overwrite: bool = False
    quantize: bool = True
    bpm_min: float = 70.0
    bpm_max: float = 180.0


class HotCuePointPayload(BaseModel):
    slot: int = Field(..., ge=1, le=4)
    time_ms: int = Field(..., ge=0)
    label: str = ""


class SaveHotCuesPayload(BaseModel):
    track_id: str
    bpm: float | None = None
    first_beat_ms: int | None = None
    cues: list[HotCuePointPayload] = Field(default_factory=list)


class ExportPioneerPayload(BaseModel):
    export_3band: bool = True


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
        "export_ready": False,
        "export_summary": None,
        "staging_files": [],
    }
    _save_manifest(jdir, data)
    return {
        "job_id": job_id,
        "tracks": [],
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
        "export_ready": bool(data.get("export_ready")),
        "export_summary": data.get("export_summary"),
        "staging_files": data.get("staging_files", []),
    }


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


@router.post("/jobs/{job_id}/import-beats")
async def import_beats_to_job(
    job_id: str,
    payload: ImportBeatsPayload,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    pool = get_db_pool()
    async with pool.acquire() as conn:
        proj = await conn.fetchrow(
            "SELECT id::text, title FROM beats.projects WHERE id = $1::uuid AND owner_id = $2::uuid",
            payload.project_id,
            user["sub"],
        )
        if not proj:
            raise HTTPException(status_code=404, detail="Proyecto de Beats no encontrado")

        t_rows = await conn.fetch(
            """
            SELECT t.id::text, t.title, tv.original_filename, tv.drive_file_id, tv.b2_stream_key, tv.status
            FROM beats.tracks t
            JOIN beats.track_versions tv ON tv.id = t.active_version_id
            WHERE t.project_id = $1::uuid
            ORDER BY t.position ASC, t.created_at ASC
            """,
            payload.project_id,
        )

    wanted = set(payload.track_ids) if payload.track_ids else None
    pl_name = _safe_segment(proj["title"], "Beats")
    pl_dir = jdir / "sources" / pl_name
    pl_dir.mkdir(parents=True, exist_ok=True)

    added: list[dict[str, Any]] = []
    for row in t_rows:
        if wanted is not None and row["id"] not in wanted:
            continue
        if row["status"] and row["status"] != "ready":
            continue

        track_id = str(uuid.uuid4())[:8]
        orig_name = row["original_filename"] or f"{row['title']}.mp3"
        ext = Path(orig_name).suffix.lower()
        if ext not in SUPPORTED_EXTENSIONS:
            ext = ".mp3"
        dest = pl_dir / f"{track_id}_{_safe_segment(row['title'], 'beat')}{ext}"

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

        if not downloaded:
            continue

        tr = await asyncio.to_thread(
            _analyze_and_build_track,
            track_id=track_id,
            file_path=dest,
            playlist_name=pl_name,
            auto_cues=payload.auto_cues,
            quantize=payload.quantize,
            fallback_title=row["title"],
            fallback_artist=user.get("username") or "Producer",
        )
        data["tracks"].append(tr)
        added.append(_serialize_track(tr))

    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {
        "added": added,
        "tracks": [_serialize_track(t) for t in data["tracks"]],
    }


class AddUrlPayload(BaseModel):
    url: str = Field(..., min_length=6, max_length=1000)
    playlist_name: str | None = None
    audio_format: str = "mp3"
    mp3_bitrate: str = "320k"
    auto_cues: bool = True
    quantize: bool = True
    cookie_text: str | None = None


@router.post("/jobs/{job_id}/add-url")
async def add_url_to_job(
    job_id: str,
    payload: AddUrlPayload,
    user: dict = Depends(get_current_user),
):
    jdir, data = _load_manifest(user["sub"], job_id)
    parsed = parse_media_url(payload.url)
    if not parsed.valid:
        raise HTTPException(
            status_code=400,
            detail=parsed.error or "Enlace no reconocido (usa Spotify o SoundCloud)",
        )

    target_name = (payload.playlist_name or "").strip()
    if not target_name:
        if parsed.provider == "spotify":
            try:
                meta = await asyncio.to_thread(fetch_spotify_metadata, parsed.canonical_url)
                target_name = str(meta.get("title") or "") if meta else ""
            except Exception:
                target_name = ""
            if not target_name:
                try:
                    target_name = await asyncio.to_thread(fetch_spotify_oembed_title, parsed.canonical_url) or ""
                except Exception:
                    target_name = ""
        elif parsed.provider == "soundcloud":
            try:
                meta = await asyncio.to_thread(fetch_soundcloud_metadata, parsed.canonical_url)
                target_name = str(meta.get("title") or "") if meta else ""
            except Exception:
                target_name = ""
    target_name = _safe_segment(target_name or ("Spotify" if parsed.provider == "spotify" else "SoundCloud"), "Playlist")

    cookie_path: Path | None = None
    if payload.cookie_text and payload.cookie_text.strip():
        cookie_path = jdir / "cookies.txt"
        cookie_path.write_text(payload.cookie_text.strip(), encoding="utf-8")

    quality = DownloadQuality(
        yt_cookie_file=str(cookie_path) if cookie_path else "",
    )
    grouped = [
        {
            "kind": parsed.kind,
            "value": parsed.canonical_url,
            "title": target_name,
            "target_name": target_name,
        }
    ]
    failed_tracks: list[dict[str, Any]] = []
    sources_dir = jdir / "sources"
    sources_dir.mkdir(parents=True, exist_ok=True)

    result_map = await asyncio.to_thread(
        prepare_grouped_sources,
        grouped_sources=grouped,
        staging_dir=sources_dir,
        audio_format=payload.audio_format,
        mp3_bitrate=payload.mp3_bitrate,
        log_callback=lambda _m: None,
        quality=quality,
        failed_tracks_out=failed_tracks,
    )

    downloaded_paths = result_map.get(target_name, [])
    existing_paths = {t.get("path") for t in data.get("tracks", [])}
    added: list[dict[str, Any]] = []
    for fpath in downloaded_paths:
        if str(fpath) in existing_paths or not fpath.exists():
            continue
        track_id = str(uuid.uuid4())[:8]
        tr = await asyncio.to_thread(
            _analyze_and_build_track,
            track_id=track_id,
            file_path=fpath,
            playlist_name=target_name,
            auto_cues=payload.auto_cues,
            quantize=payload.quantize,
            fallback_title=fpath.stem,
            fallback_artist=user.get("username") or "Producer",
        )
        data["tracks"].append(tr)
        added.append(_serialize_track(tr))

    if not added and failed_tracks:
        reason = failed_tracks[0].get("reason") or "No se pudo descargar el enlace"
        raise HTTPException(status_code=422, detail=f"Descarga fallida: {reason}")

    data["export_ready"] = False
    _save_manifest(jdir, data)
    return {
        "added": added,
        "failed": failed_tracks,
        "playlist_name": target_name,
        "tracks": [_serialize_track(t) for t in data["tracks"]],
    }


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
    _, data = _load_manifest(user["sub"], job_id)
    tr = _find_track(data, track_id)
    fpath = Path(tr["path"])
    if not fpath.exists():
        raise HTTPException(status_code=404, detail="Audio no encontrado en disco")

    wf = await asyncio.to_thread(compute_editor_waveform, fpath, 3000, 70.0, 180.0)
    return {
        "track": _serialize_track(tr),
        "duration_ms": int(wf["duration_ms"]),
        "bpm": float(tr.get("bpm") or wf["bpm"]),
        "first_beat_ms": int(tr.get("first_beat_ms") or wf["first_beat_ms"]),
        "peaks": wf["peaks"],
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
            # MP3 / ID3 APIC
            for k, v in mf.tags.items():
                if str(k).startswith("APIC") and hasattr(v, "data"):
                    return bytes(v.data), getattr(v, "mime", "image/jpeg") or "image/jpeg"
            # FLAC / OGG pictures
            if hasattr(mf, "pictures") and mf.pictures:
                pic = mf.pictures[0]
                return bytes(pic.data), getattr(pic, "mime", "image/jpeg") or "image/jpeg"
            # MP4 / M4A covr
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
        # Re-analizar con waveforms para que export_playlists_to_pioneer_usb tenga PWAV/PWV7
        info = await asyncio.to_thread(analyze_track, fpath, 70.0, 180.0, True)
        tr_payload["waveforms"] = info.get("waveforms")
        tr_payload["hot_cues"] = [
            HotCuePoint(int(c["slot"]), int(c["time_ms"]), str(c.get("label", "")))
            for c in (tr.get("hot_cues") or [])
        ]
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

    # Listar archivos relativos generados en dry_run_usb (PIONEER/, Contents/, rekordbox.xml)
    staging_files: list[dict[str, Any]] = []
    for p in sorted(dry_usb_dir.rglob("*")):
        if p.is_file():
            rel = p.relative_to(dry_usb_dir).as_posix()
            staging_files.append({"path": rel, "size_bytes": p.stat().st_size})

    # Empaquetar ZIP en disco para descarga universal
    zip_path = jdir / "Pioneer_USB_Export.zip"
    if zip_path.exists():
        zip_path.unlink(missing_ok=True)

    def _build_zip() -> None:
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for item in staging_files:
                zf.write(dry_usb_dir / item["path"], arcname=item["path"])

    await asyncio.to_thread(_build_zip)

    data["export_ready"] = True
    data["export_summary"] = {
        "exported_tracks": int(summary.get("exported_tracks") or len(tracks)),
        "playlists": list(playlists_map.keys()),
        "zip_size_bytes": int(zip_path.stat().st_size),
        "file_count": len(staging_files),
    }
    data["staging_files"] = staging_files
    _save_manifest(jdir, data)

    return {
        "ok": True,
        "export_summary": data["export_summary"],
        "staging_files": staging_files,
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
