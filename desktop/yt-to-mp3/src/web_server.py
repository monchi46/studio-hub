from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import uuid
import time
from typing import Any
from urllib.parse import parse_qs, urlparse

from src.audio.downloader import (
    DownloadQuality,
    download_manual_override,
    fetch_spotify_metadata,
    generate_audio_preview,
    prepare_grouped_sources,
    retry_failed_tracks,
    sanitize_filename_stem,
    search_soundcloud_candidates,
    strip_track_markers,
)
from src.audio.library_store import (
    analyze_tracks_in_library,
    create_playlist as lib_create_playlist,
    eject_usb_drive,
    export_to_usb,
    get_library_state,
    get_track_detail,
    get_track_waveform_bytes,
    list_usb_drives,
    register_downloaded_files,
    scan_folder_into_library,
    update_track_grid,
)
from src.audio.quality_checker import check_audio_files_batch
from src.audio.telegram_320 import (
    get_telegram_status,
    logout_telegram,
    send_telegram_code,
    verify_telegram_code,
)
from src.core.url_parser import (
    fetch_soundcloud_metadata,
    fetch_youtube_metadata,
    parse_media_url,
)


GITHUB_LATEST_RELEASE_API = "https://api.github.com/repos/monchi46/studio-hub/releases/latest"
_PREVIEW_CACHE: dict[str, bytes] = {}

# Pre-escucha de incidencias: solo archivos que la propia app acaba de descargar.
# El frontend recibe un id opaco, nunca una ruta; nada de rutas arbitrarias.
_ISSUE_AUDIO: dict[str, Path] = {}
_ISSUE_AUDIO_LOCK = threading.Lock()
_AUDIO_EXTS = {".mp3", ".flac", ".wav", ".m4a", ".aiff", ".aif", ".ogg", ".opus"}


def _register_issue_audio_file(file_path: str | Path, allowed_root: Path | None = None) -> str:
    try:
        fp = Path(str(file_path or "")).expanduser().resolve()
    except Exception:
        return ""
    if fp.suffix.lower() not in _AUDIO_EXTS or not fp.is_file():
        return ""
    if allowed_root is not None:
        try:
            fp.relative_to(Path(allowed_root).expanduser().resolve())
        except Exception:
            return ""
    pid = uuid.uuid4().hex
    with _ISSUE_AUDIO_LOCK:
        _ISSUE_AUDIO[pid] = fp
    return pid


def _attach_issue_preview_ids(tracks: list[dict[str, Any]], allowed_root: Path) -> None:
    """Sustituye file_path por un preview_id opaco validado dentro de allowed_root."""
    for tr in tracks:
        raw = tr.pop("file_path", "")
        if tr.get("preview_id"):
            continue
        pid = _register_issue_audio_file(raw, allowed_root) if raw else ""
        if pid:
            tr["preview_id"] = pid
_ANALYZE_LOCK = threading.Lock()
_ANALYZE_CANCEL = threading.Event()
_ANALYZE_STATE: dict[str, Any] = {
    "busy": False,
    "done": 0,
    "total": 0,
    "current": "",
    "result": None,
    "error": None,
}
_EXPORT_LOCK = threading.Lock()
_EXPORT_STATE: dict[str, Any] = {
    "busy": False,
    "fraction": 0.0,
    "stage": "",
    "done": 0,
    "total": 0,
    "current": "",
    "events": [],
    "result": None,
    "error": None,
}


def _resource_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent


def _load_version_meta() -> dict[str, Any]:
    for cand in (_resource_root() / "version.json", Path(__file__).resolve().parent.parent / "version.json"):
        if cand.is_file():
            try:
                return json.loads(cand.read_text(encoding="utf-8"))
            except Exception:
                pass
    return {"version": "1.0.0", "date": "", "changes": []}


def _parse_semver(v: str) -> tuple[int, ...]:
    nums = [int(x) for x in str(v or "0").lstrip("vV").split(".") if x.isdigit()]
    return tuple(nums or [0])


def _ssl_context() -> Any:
    import ssl

    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _check_github_update() -> dict[str, Any]:
    import urllib.request

    local = _load_version_meta()
    cur_ver = str(local.get("version") or "1.0.0")
    out: dict[str, Any] = {
        "current_version": cur_ver,
        "latest_version": cur_ver,
        "has_update": False,
        "notes": [],
        "download_url": "",
        "asset_name": "",
        "error": "",
    }
    try:
        req = urllib.request.Request(
            GITHUB_LATEST_RELEASE_API,
            headers={"User-Agent": f"YTtoMP3/{cur_ver}", "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(req, timeout=8.0, context=_ssl_context()) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        tag = str(data.get("tag_name") or "").lstrip("vV")
        assets = data.get("assets") or []
        exe = next((a for a in assets if str(a.get("name") or "").lower().endswith(".exe")), None)
        if tag and exe and exe.get("browser_download_url"):
            out["latest_version"] = tag
            out["download_url"] = str(exe["browser_download_url"])
            out["asset_name"] = str(exe["name"])
            out["notes"] = [
                ln.lstrip("-•* ").strip()
                for ln in str(data.get("body") or "").splitlines()
                if ln.strip()
            ]
            out["has_update"] = _parse_semver(tag) > _parse_semver(cur_ver)
    except Exception as exc:  # noqa: BLE001
        out["error"] = str(exc)
    return out


def _download_and_run_installer(download_url: str, asset_name: str) -> None:
    import urllib.request

    safe_name = sanitize_filename_stem(Path(asset_name or "YTtoMP3-Setup.exe").stem, max_len=64) + ".exe"
    dest = Path(tempfile.gettempdir()) / safe_name
    req = urllib.request.Request(download_url, headers={"User-Agent": "YTtoMP3-Updater/1.0"})
    with urllib.request.urlopen(req, timeout=180.0, context=_ssl_context()) as resp, dest.open("wb") as f:
        shutil.copyfileobj(resp, f)
    if sys.platform == "win32":
        pid = os.getpid()
        exe_path = Path(sys.executable) if getattr(sys, "frozen", False) else None
        ps_dest = str(dest).replace("'", "''")
        ps_exe = str(exe_path).replace("'", "''") if (exe_path and exe_path.is_file()) else ""
        relaunch_block = (
            "Start-Sleep -Milliseconds 700\n"
            "if (-not (Get-Process -Name 'YTtoMP3' -ErrorAction SilentlyContinue)) {\n"
            f"  Start-Process -FilePath '{ps_exe}'\n"
            "}\n"
            if ps_exe
            else ""
        )
        ps_script = (
            "$ErrorActionPreference = 'SilentlyContinue'\n"
            f"Wait-Process -Id {pid} -Timeout 12\n"
            "Start-Sleep -Milliseconds 600\n"
            f"Start-Process -FilePath '{ps_dest}' -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CLOSEAPPLICATIONS','/FORCECLOSEAPPLICATIONS' -Wait\n"
            f"Remove-Item -LiteralPath '{ps_dest}' -Force\n"
            + relaunch_block
            + "Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force\n"
        )
        launcher = Path(tempfile.gettempdir()) / "yttomp3_auto_update.ps1"
        launcher.write_text(ps_script, encoding="utf-8-sig")
        ps_bin = shutil.which("powershell.exe") or "powershell.exe"
        subprocess.Popen(
            [ps_bin, "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", str(launcher)],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            close_fds=True,
        )
        threading.Timer(0.8, lambda: os._exit(0)).start()


def _config_path() -> Path:
    base = Path(os.environ.get("APPDATA") or Path.home() / ".config") / "YTtoMP3"
    base.mkdir(parents=True, exist_ok=True)
    return base / "config.json"


def _default_output_dir() -> str:
    music = Path.home() / "Music"
    if music.exists():
        return str(music / "YT to MP3")
    return str(Path.home() / "Downloads" / "YT to MP3")


def _load_config() -> dict[str, Any]:
    defaults = {
        "output_dir": _default_output_dir(),
        "audio_format": "mp3",
        "mp3_bitrate": "192",
        "org_mode": "playlist",
        "allow_soundcloud_fallback": True,
        "quality_mode": "direct",
        "onboarding_done": False,
        "bpm_min": 70,
        "bpm_max": 180,
    }
    p = _config_path()
    if p.exists():
        try:
            saved = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                defaults.update({k: v for k, v in saved.items() if v is not None})
        except Exception:
            pass
    return defaults


def _save_config(cfg: dict[str, Any]) -> None:
    try:
        _config_path().write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


class DownloadRuntime:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.busy = False
        self.cancel_event = threading.Event()
        self.logs: list[dict[str, Any]] = []
        self.progress: dict[str, Any] = {
            "fraction": 0.0,
            "phase": "idle",
            "playlist": "",
            "song": "",
            "status": "idle",
            "error": None,
            "summary": None,
            "failed_tracks": [],
            "fallback_tracks": [],
        }
        self._webview_window: Any = None

    def emit_log(self, msg: str) -> None:
        text = str(msg or "").strip()
        if not text:
            return
        with self.lock:
            self.logs.append({"n": len(self.logs) + 1, "msg": text})
            if len(self.logs) > 400:
                self.logs = self.logs[-400:]

    def emit_progress(self, fraction: float, phase: str, playlist: str, song: str) -> None:
        with self.lock:
            self.progress["fraction"] = max(0.0, min(1.0, float(fraction)))
            self.progress["phase"] = phase
            self.progress["playlist"] = playlist
            self.progress["song"] = song


RUNTIME = DownloadRuntime()


def _copy_to_destination(
    grouped_files: dict[str, list[Path]],
    dest_root: Path,
    org_mode: str,
    cancel_event: threading.Event,
) -> tuple[int, list[dict[str, Any]], int]:
    dest_root.mkdir(parents=True, exist_ok=True)
    copied = 0
    total_bytes = 0
    folder_counts: dict[str, int] = {}

    for raw_pl, paths in grouped_files.items():
        if cancel_event.is_set():
            break
        if not paths:
            continue
        pl_clean = sanitize_filename_stem(raw_pl or "Canciones", max_len=72)
        target_folder = dest_root if org_mode == "single" else (dest_root / pl_clean)
        target_folder.mkdir(parents=True, exist_ok=True)
        folder_key = dest_root.name if org_mode == "single" else pl_clean

        for src in paths:
            if cancel_event.is_set():
                break
            if not src.exists():
                continue
            clean_stem = sanitize_filename_stem(strip_track_markers(src.stem), max_len=96)
            dest_file = target_folder / f"{clean_stem}{src.suffix.lower()}"
            if src.resolve() == dest_file.resolve():
                copied += 1
                total_bytes += dest_file.stat().st_size
                folder_counts[folder_key] = folder_counts.get(folder_key, 0) + 1
                continue
            if not dest_file.exists():
                shutil.copy2(src, dest_file)
            copied += 1
            total_bytes += dest_file.stat().st_size
            folder_counts[folder_key] = folder_counts.get(folder_key, 0) + 1

    folders = [{"name": k, "count": v} for k, v in folder_counts.items()]
    return copied, folders, total_bytes


def _run_download_worker(
    sources: list[dict[str, Any]],
    output_dir: str,
    org_mode: str,
    audio_format: str,
    mp3_bitrate: str,
    allow_soundcloud_fallback: bool = True,
    quality_mode: str = "direct",
) -> None:
    failed_tracks: list[dict[str, Any]] = []
    fallback_tracks: list[dict[str, Any]] = []
    quality_stats: dict[str, int] = {"real_320": 0, "direct": 0}
    started_at = time.time()
    staging_dir = Path(tempfile.mkdtemp(prefix="yt_to_mp3_"))
    try:
        dest_root = Path(output_dir).expanduser()
        dest_root.mkdir(parents=True, exist_ok=True)

        def _on_prog(frac: float, grp_name: str, detail: str) -> None:
            RUNTIME.emit_progress(0.04 + frac * 0.86, "download", grp_name, detail)

        quality = DownloadQuality(
            duration_tolerance_sec=15.0,
            clean_metadata=True,
            allow_soundcloud_fallback=allow_soundcloud_fallback,
            quality_mode=quality_mode,
        )
        grouped = prepare_grouped_sources(
            grouped_sources=sources,
            staging_dir=staging_dir,
            audio_format=audio_format,
            mp3_bitrate=f"{mp3_bitrate}k",
            log_callback=RUNTIME.emit_log,
            progress_callback=_on_prog,
            cancel_event=RUNTIME.cancel_event,
            quality=quality,
            failed_tracks_out=failed_tracks,
            fallback_tracks_out=fallback_tracks,
            dest_root=dest_root,
            org_mode=org_mode,
            quality_stats_out=quality_stats,
        )

        if RUNTIME.cancel_event.is_set():
            raise RuntimeError("Descarga cancelada por el usuario.")

        total_found = sum(len(v) for v in grouped.values())
        if total_found == 0:
            reason = str(failed_tracks[0].get("reason") or "sin resultados") if failed_tracks else "sin pistas válidas"
            raise RuntimeError(f"No se pudo descargar ninguna canción ({reason}).")

        RUNTIME.emit_progress(0.92, "copy", "Guardando archivos", f"Copiando {total_found} canción(es) a {dest_root}...")
        copied, folders, total_bytes = _copy_to_destination(
            grouped, dest_root, org_mode, RUNTIME.cancel_event
        )
        if RUNTIME.cancel_event.is_set():
            raise RuntimeError("Descarga cancelada por el usuario.")

        lib_playlist_ids: list[int] = []
        try:
            for grp_name, grp_files in grouped.items():
                if not grp_files:
                    continue
                target_dir = (
                    dest_root / sanitize_filename_stem(grp_name, max_len=64)
                    if org_mode == "playlist"
                    else dest_root
                )
                saved_paths: list[Path] = []
                for f in grp_files:
                    clean_stem = sanitize_filename_stem(strip_track_markers(f.stem), max_len=96)
                    cand = target_dir / f"{clean_stem}{f.suffix.lower()}"
                    if cand.is_file():
                        saved_paths.append(cand)
                    elif f.is_file():
                        saved_paths.append(f)
                reg = register_downloaded_files(grp_name, saved_paths)
                if reg.get("playlist_id"):
                    lib_playlist_ids.append(int(reg["playlist_id"]))
        except Exception:
            pass

        _attach_issue_preview_ids(fallback_tracks, dest_root)
        summary = {
            "exported_tracks": copied,
            "folders": folders,
            "size_bytes": total_bytes,
            "output_dir": str(dest_root),
            "elapsed_sec": max(1, int(round(time.time() - started_at))),
            "failed_tracks": failed_tracks,
            "fallback_tracks": fallback_tracks,
            "quality_mode": quality_mode,
            "real_320_count": quality_stats.get("real_320", 0),
            "direct_count": quality_stats.get("direct", 0),
            "library_playlist_ids": lib_playlist_ids,
        }
        with RUNTIME.lock:
            RUNTIME.progress["status"] = "completed"
            RUNTIME.progress["summary"] = summary
            RUNTIME.progress["failed_tracks"] = failed_tracks
            RUNTIME.progress["fallback_tracks"] = fallback_tracks
        RUNTIME.emit_progress(1.0, "done", "Completado", f"{copied} canción(es) guardadas en {dest_root}")
        RUNTIME.emit_log(f"✓ ¡Listo! {copied} canción(es) guardadas en: {dest_root}")
    except Exception as exc:  # noqa: BLE001
        RUNTIME.emit_log(f"ERROR: {exc}")
        with RUNTIME.lock:
            RUNTIME.progress["status"] = "error"
            RUNTIME.progress["error"] = str(exc)
            RUNTIME.progress["failed_tracks"] = failed_tracks
            RUNTIME.progress["fallback_tracks"] = fallback_tracks
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
        with RUNTIME.lock:
            RUNTIME.busy = False


def _run_retry_worker(
    tracks: list[dict[str, Any]],
    output_dir: str,
    audio_format: str,
    mp3_bitrate: str,
    allow_soundcloud_fallback: bool,
    prev_summary: dict[str, Any],
    prev_fallbacks: list[dict[str, Any]],
    quality_mode: str = "direct",
    only_320: bool = False,
) -> None:
    started_at = time.time()
    still_failed: list[dict[str, Any]] = []
    new_fallbacks: list[dict[str, Any]] = []
    try:
        dest_root = Path(output_dir).expanduser()
        dest_root.mkdir(parents=True, exist_ok=True)
        quality = DownloadQuality(
            duration_tolerance_sec=15.0,
            clean_metadata=True,
            allow_soundcloud_fallback=allow_soundcloud_fallback,
            quality_mode="prefer_320" if only_320 else quality_mode,
        )
        recovered, add_bytes, still_failed, new_fallbacks = retry_failed_tracks(
            tracks=tracks,
            default_dest=dest_root,
            fmt=audio_format,
            mp3_bitrate=f"{mp3_bitrate}k",
            log_callback=RUNTIME.emit_log,
            progress_callback=lambda f, grp, det: RUNTIME.emit_progress(0.05 + f * 0.92, "download", grp, det),
            cancel_event=RUNTIME.cancel_event,
            quality=quality,
            only_320=only_320,
        )
        if RUNTIME.cancel_event.is_set():
            raise RuntimeError("Reintento cancelado por el usuario.")

        if only_320:
            merged_fallbacks = list(new_fallbacks)
            still_failed = list(prev_summary.get("failed_tracks") or [])
            total_ok = int(prev_summary.get("exported_tracks") or 0)
            total_bytes = int(prev_summary.get("size_bytes") or 0)
            real_320_cnt = int(prev_summary.get("real_320_count") or 0) + recovered
            direct_cnt = max(0, int(prev_summary.get("direct_count") or 0) - recovered)
        else:
            merged_fallbacks = list(prev_fallbacks) + list(new_fallbacks)
            total_ok = int(prev_summary.get("exported_tracks") or 0) + recovered
            total_bytes = int(prev_summary.get("size_bytes") or 0) + add_bytes
            real_320_cnt = int(prev_summary.get("real_320_count") or 0)
            direct_cnt = int(prev_summary.get("direct_count") or 0)

        _attach_issue_preview_ids(merged_fallbacks, dest_root)
        summary = {
            "exported_tracks": total_ok,
            "folders": prev_summary.get("folders") or [],
            "size_bytes": total_bytes,
            "output_dir": str(dest_root),
            "elapsed_sec": max(1, int(round(time.time() - started_at))),
            "failed_tracks": still_failed,
            "fallback_tracks": merged_fallbacks,
            "quality_mode": "prefer_320" if only_320 else (prev_summary.get("quality_mode") or quality_mode),
            "real_320_count": real_320_cnt,
            "direct_count": direct_cnt,
        }
        with RUNTIME.lock:
            RUNTIME.progress["status"] = "completed" if total_ok > 0 else "error"
            RUNTIME.progress["error"] = None if total_ok > 0 else "Las pistas siguen sin poder descargarse."
            RUNTIME.progress["summary"] = summary
            RUNTIME.progress["failed_tracks"] = still_failed
            RUNTIME.progress["fallback_tracks"] = merged_fallbacks
        RUNTIME.emit_progress(1.0, "done", "Reintento completado", f"{recovered} recuperada(s), {len(still_failed)} pendiente(s)")
        RUNTIME.emit_log(f"✓ Reintento finalizado: {recovered} recuperada(s), {len(still_failed)} fallida(s).")
    except Exception as exc:  # noqa: BLE001
        RUNTIME.emit_log(f"ERROR: {exc}")
        with RUNTIME.lock:
            RUNTIME.progress["status"] = "error"
            RUNTIME.progress["error"] = str(exc)
            RUNTIME.progress["failed_tracks"] = still_failed or tracks
    finally:
        with RUNTIME.lock:
            RUNTIME.busy = False


def _pick_folder_dialog(initial_dir: str) -> str | None:
    win = RUNTIME._webview_window
    if win is not None:
        try:
            import webview
            res = win.create_file_dialog(webview.FOLDER_DIALOG, directory=initial_dir if Path(initial_dir).exists() else str(Path.home()))
            if res and len(res) > 0:
                return str(res[0])
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        selected = filedialog.askdirectory(initialdir=initial_dir if Path(initial_dir).exists() else str(Path.home()), title="Elige la carpeta donde guardar la música")
        root.destroy()
        return str(selected) if selected else None
    except Exception:
        return None


def _pick_audio_files_dialog(initial_dir: str) -> list[str]:
    win = RUNTIME._webview_window
    start = initial_dir if Path(initial_dir).exists() else str(Path.home())
    if win is not None:
        try:
            import webview
            res = win.create_file_dialog(
                webview.OPEN_DIALOG,
                directory=start,
                allow_multiple=True,
                file_types=("Archivos de audio (*.mp3;*.flac;*.wav;*.m4a;*.ogg;*.opus)", "Todos (*.*)"),
            )
            if res:
                return [str(x) for x in res]
            return []
        except Exception:
            pass
    try:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        selected = filedialog.askopenfilenames(
            initialdir=start,
            title="Selecciona uno o varios archivos de audio para analizar",
            filetypes=[("Audio", "*.mp3 *.flac *.wav *.m4a *.ogg *.opus"), ("Todos", "*.*")],
        )
        root.destroy()
        return [str(x) for x in (selected or ())]
    except Exception:
        return []


def _open_folder_in_explorer(folder_path: str) -> bool:
    p = Path(folder_path).expanduser()
    p.mkdir(parents=True, exist_ok=True)
    try:
        if sys.platform == "win32":
            os.startfile(str(p))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(p)])
        else:
            subprocess.Popen(["xdg-open", str(p)])
        return True
    except Exception:
        return False


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_audio_file(self, fpath: Path) -> None:
        """Sirve un archivo de audio local con soporte Range (seek en el reproductor)."""
        mime = {
            ".mp3": "audio/mpeg", ".flac": "audio/flac", ".wav": "audio/wav",
            ".m4a": "audio/mp4", ".aiff": "audio/aiff", ".aif": "audio/aiff",
            ".ogg": "audio/ogg", ".opus": "audio/opus",
        }.get(fpath.suffix.lower(), "application/octet-stream")
        file_size = fpath.stat().st_size
        rng = self.headers.get("Range")
        start, end = 0, file_size - 1
        status_code = 200
        if rng and rng.startswith("bytes=") and file_size > 0:
            parts = rng.replace("bytes=", "").split("-", 1)
            try:
                if parts[0]:
                    start = int(parts[0])
                    end = int(parts[1]) if len(parts) > 1 and parts[1] else file_size - 1
                elif len(parts) > 1 and parts[1]:  # sufijo: últimos N bytes
                    start = max(0, file_size - int(parts[1]))
                end = min(end, file_size - 1)
                if 0 <= start <= end < file_size:
                    status_code = 206
                else:
                    start, end = 0, file_size - 1
            except ValueError:
                start, end = 0, file_size - 1
        length = max(0, end - start + 1) if file_size > 0 else 0
        self.send_response(status_code)
        self.send_header("Content-Type", mime)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        if status_code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.end_headers()
        with fpath.open("rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8", errors="replace"))

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?")[0]
        if path == "/" or path == "/index.html":
            html_file = _resource_root() / "web" / "index.html"
            body = html_file.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path.startswith("/mascot/"):
            fname = os.path.basename(path)
            if fname.endswith(".gif"):
                gif_file = _resource_root() / "web" / "mascot" / fname
                if gif_file.is_file():
                    body = gif_file.read_bytes()
                    self.send_response(200)
                    self.send_header("Content-Type", "image/gif")
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
            self.send_error(404)
            return

        if path == "/api/config":
            cfg = _load_config()
            cfg["version"] = _load_version_meta().get("version", "1.0.0")
            self._send_json(200, cfg)
            return

        if path == "/api/update/check":
            self._send_json(200, _check_github_update())
            return

        if path == "/api/telegram/status":
            self._send_json(200, get_telegram_status())
            return

        if path == "/api/download/status":
            with RUNTIME.lock:
                self._send_json(200, {
                    "busy": RUNTIME.busy,
                    "progress": dict(RUNTIME.progress),
                    "logs": list(RUNTIME.logs[-180:]),
                })
            return

        if path == "/api/preview/audio":
            qs = parse_qs(urlparse(self.path).query)
            raw_url = str((qs.get("url") or [""])[0]).strip()
            parsed = parse_media_url(raw_url, resolve_redirects=True)
            if not parsed or parsed["platform"] not in ("soundcloud", "youtube"):
                self._send_json(400, {"error": "URL no válida para pre-escucha."})
                return
            key = parsed["url"]
            data = _PREVIEW_CACHE.get(key)
            if data is None:
                try:
                    data = generate_audio_preview(key, max_sec=20)
                except Exception as exc:  # noqa: BLE001
                    self._send_json(500, {"error": str(exc)})
                    return
                if len(_PREVIEW_CACHE) >= 16:
                    _PREVIEW_CACHE.pop(next(iter(_PREVIEW_CACHE)))
                _PREVIEW_CACHE[key] = data
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "private, max-age=300")
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/api/library":
            self._send_json(200, get_library_state())
            return

        if path == "/api/library/track":
            qs = parse_qs(urlparse(self.path).query)
            tid = int((qs.get("id") or ["0"])[0] or 0)
            detail = get_track_detail(tid)
            if not detail:
                self._send_json(404, {"error": "Pista no encontrada."})
                return
            self._send_json(200, detail)
            return

        if path == "/api/library/analyze/status":
            with _ANALYZE_LOCK:
                self._send_json(200, dict(_ANALYZE_STATE))
            return

        if path == "/api/library/drives":
            self._send_json(200, {"drives": list_usb_drives()})
            return

        if path == "/api/library/export/status":
            with _EXPORT_LOCK:
                self._send_json(200, dict(_EXPORT_STATE))
            return

        if path == "/api/library/waveform":
            qs = parse_qs(urlparse(self.path).query)
            tid = int((qs.get("id") or ["0"])[0] or 0)
            kind = str((qs.get("kind") or ["detail"])[0] or "detail")
            data = get_track_waveform_bytes(tid, kind=kind)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if data:
                self.wfile.write(data)
            return

        if path == "/api/library/audio":
            qs = parse_qs(urlparse(self.path).query)
            tid = int((qs.get("id") or ["0"])[0] or 0)
            detail = get_track_detail(tid)
            if not detail or not Path(detail["path"]).is_file():
                self._send_json(404, {"error": "Archivo de audio no encontrado."})
                return
            self._send_audio_file(Path(detail["path"]))
            return

        if path == "/api/issues/audio":
            # Solo ids registrados por la propia descarga; nunca rutas del cliente.
            qs = parse_qs(urlparse(self.path).query)
            pid = str((qs.get("id") or [""])[0] or "")
            with _ISSUE_AUDIO_LOCK:
                fpath = _ISSUE_AUDIO.get(pid)
            if fpath is None or fpath.suffix.lower() not in _AUDIO_EXTS or not fpath.is_file():
                self._send_json(404, {"error": "Archivo de audio no encontrado."})
                return
            self._send_audio_file(fpath)
            return

        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?")[0]
        try:
            body = self._read_json()
        except Exception:
            body = {}

        if path == "/api/config":
            cfg = _load_config()
            for k in ("output_dir", "audio_format", "mp3_bitrate", "org_mode", "quality_mode"):
                if k in body and body[k] is not None:
                    cfg[k] = str(body[k]).strip()
            if "allow_soundcloud_fallback" in body and body["allow_soundcloud_fallback"] is not None:
                cfg["allow_soundcloud_fallback"] = bool(body["allow_soundcloud_fallback"])
            if "onboarding_done" in body and body["onboarding_done"] is not None:
                cfg["onboarding_done"] = bool(body["onboarding_done"])
            for k in ("bpm_min", "bpm_max"):
                if k in body and body[k] is not None:
                    try:
                        cfg[k] = max(40, min(260, int(round(float(body[k])))))
                    except (TypeError, ValueError):
                        pass
            if int(cfg.get("bpm_max", 180)) - int(cfg.get("bpm_min", 70)) < 5:
                cfg["bpm_min"], cfg["bpm_max"] = 70, 180
            _save_config(cfg)
            self._send_json(200, cfg)
            return

        if path == "/api/pick-folder":
            cfg = _load_config()
            chosen = _pick_folder_dialog(str(body.get("initial_dir") or cfg["output_dir"]))
            if chosen:
                cfg["output_dir"] = chosen
                _save_config(cfg)
            self._send_json(200, {"folder": chosen})
            return

        if path == "/api/open-folder":
            folder = str(body.get("folder") or _load_config()["output_dir"])
            ok = _open_folder_in_explorer(folder)
            self._send_json(200, {"ok": ok})
            return

        if path == "/api/parse-url":
            raw_url = str(body.get("url") or "").strip()
            parsed = parse_media_url(raw_url, resolve_redirects=True)
            if not parsed:
                self._send_json(200, {"valid": False})
                return
            platform = parsed["platform"]
            kind_raw = parsed["kind"]
            title = parsed["fallback_title"]
            track_count: int | None = None
            if platform == "soundcloud":
                meta = fetch_soundcloud_metadata(parsed["url"])
                title = meta.get("title") or title
                if meta.get("kind"):
                    kind_raw = str(meta["kind"])
                track_count = meta.get("track_count")
                kind = "soundcloud_playlist" if kind_raw == "playlist" else "soundcloud_track"
            elif platform == "youtube":
                meta = fetch_youtube_metadata(parsed["url"])
                title = meta.get("title") or title
                if meta.get("kind"):
                    kind_raw = str(meta["kind"])
                track_count = meta.get("track_count")
                kind = "youtube_playlist" if kind_raw == "playlist" else "youtube_track"
            else:
                meta = fetch_spotify_metadata(parsed["url"])
                title = meta.get("title") or title
                track_count = meta.get("track_count")
                kind = f"spotify_{kind_raw}"
            self._send_json(200, {
                "valid": True,
                "platform": platform,
                "kind": kind,
                "value": parsed["url"],
                "title": title,
                "track_count": track_count,
            })
            return

        if path == "/api/download/start":
            with RUNTIME.lock:
                if RUNTIME.busy:
                    self._send_json(409, {"error": "Ya hay una descarga en curso."})
                    return
                sources = body.get("sources") or []
                if not sources:
                    self._send_json(400, {"error": "Añade al menos un enlace."})
                    return
                cfg = _load_config()
                output_dir = str(body.get("output_dir") or cfg["output_dir"]).strip() or _default_output_dir()
                org_mode = str(body.get("org_mode") or cfg["org_mode"]).strip() or "playlist"
                audio_format = str(body.get("audio_format") or cfg["audio_format"]).strip() or "mp3"
                mp3_bitrate = str(body.get("mp3_bitrate") or cfg["mp3_bitrate"]).strip() or "192"
                allow_sc = bool(body.get("allow_soundcloud_fallback")) if "allow_soundcloud_fallback" in body else bool(cfg.get("allow_soundcloud_fallback", True))
                q_mode = str(body.get("quality_mode") or cfg.get("quality_mode") or "direct").strip()
                if q_mode not in ("direct", "prefer_320"):
                    q_mode = "direct"
                cfg.update({
                    "output_dir": output_dir,
                    "org_mode": org_mode,
                    "audio_format": audio_format,
                    "mp3_bitrate": mp3_bitrate,
                    "allow_soundcloud_fallback": allow_sc,
                    "quality_mode": q_mode,
                })
                _save_config(cfg)

                RUNTIME.busy = True
                RUNTIME.cancel_event.clear()
                RUNTIME.logs.clear()
                RUNTIME.progress = {
                    "fraction": 0.03,
                    "phase": "download",
                    "playlist": str(sources[0].get("target_name") or ""),
                    "song": "Preparando descarga...",
                    "status": "running",
                    "error": None,
                    "summary": None,
                    "failed_tracks": [],
                    "fallback_tracks": [],
                }

            threading.Thread(
                target=_run_download_worker,
                args=(sources, output_dir, org_mode, audio_format, mp3_bitrate, allow_sc, q_mode),
                daemon=True,
            ).start()
            self._send_json(200, {"started": True})
            return

        if path == "/api/download/cancel":
            RUNTIME.cancel_event.set()
            RUNTIME.emit_log("Cancelación solicitada por el usuario...")
            self._send_json(200, {"ok": True})
            return

        if path == "/api/download/retry-failed":
            with RUNTIME.lock:
                if RUNTIME.busy:
                    self._send_json(409, {"error": "Ya hay una descarga en curso."})
                    return
                tracks = body.get("tracks") or list(RUNTIME.progress.get("failed_tracks") or [])
                if not tracks:
                    self._send_json(400, {"error": "No hay pistas fallidas para reintentar."})
                    return
                cfg = _load_config()
                output_dir = str(body.get("output_dir") or cfg["output_dir"]).strip() or _default_output_dir()
                audio_format = str(body.get("audio_format") or cfg["audio_format"]).strip() or "mp3"
                mp3_bitrate = str(body.get("mp3_bitrate") or cfg["mp3_bitrate"]).strip() or "192"
                allow_sc = bool(body.get("allow_soundcloud_fallback")) if "allow_soundcloud_fallback" in body else bool(cfg.get("allow_soundcloud_fallback", True))
                only_320 = bool(body.get("only_320"))
                q_mode = "prefer_320" if only_320 else str(body.get("quality_mode") or cfg.get("quality_mode") or "direct").strip()
                prev_summary = dict(RUNTIME.progress.get("summary") or {})
                prev_fallbacks = list(RUNTIME.progress.get("fallback_tracks") or [])

                RUNTIME.busy = True
                RUNTIME.cancel_event.clear()
                RUNTIME.progress = {
                    "fraction": 0.05,
                    "phase": "download",
                    "playlist": "Reintento 320" if only_320 else "Reintento",
                    "song": f"Reintentando {len(tracks)} pista(s) en 320..." if only_320 else f"Reintentando {len(tracks)} pista(s)...",
                    "status": "running",
                    "error": None,
                    "summary": prev_summary,
                    "failed_tracks": list(prev_summary.get("failed_tracks") or []) if only_320 else [],
                    "fallback_tracks": prev_fallbacks,
                }

            RUNTIME.emit_log(
                f"↻ Reintentando {len(tracks)} pista(s) no-320 en @deezload2bot..."
                if only_320
                else f"↻ Reintentando {len(tracks)} pista(s) fallida(s)..."
            )
            threading.Thread(
                target=_run_retry_worker,
                args=(tracks, output_dir, audio_format, mp3_bitrate, allow_sc, prev_summary, prev_fallbacks, q_mode, only_320),
                daemon=True,
            ).start()
            self._send_json(200, {"started": True, "count": len(tracks)})
            return

        if path == "/api/telegram/send-code":
            try:
                res = send_telegram_code(
                    int(body.get("api_id") or 0),
                    str(body.get("api_hash") or ""),
                    str(body.get("phone") or ""),
                )
                self._send_json(200, res)
            except Exception as exc:  # noqa: BLE001
                self._send_json(400, {"error": str(exc)})
            return

        if path == "/api/telegram/verify-code":
            try:
                res = verify_telegram_code(
                    str(body.get("code") or ""),
                    str(body.get("password") or ""),
                )
                self._send_json(200 if res.get("ok") else 400, res)
            except Exception as exc:  # noqa: BLE001
                self._send_json(400, {"error": str(exc)})
            return

        if path == "/api/telegram/logout":
            self._send_json(200, logout_telegram())
            return

        if path == "/api/quality/pick-files":
            cfg = _load_config()
            chosen = _pick_audio_files_dialog(str(body.get("initial_dir") or cfg["output_dir"]))
            if not chosen:
                self._send_json(200, {"items": []})
                return
            self._send_json(200, {"items": check_audio_files_batch(chosen)})
            return

        if path == "/api/quality/check-paths":
            raw_paths = [str(p).strip() for p in (body.get("paths") or []) if str(p).strip()]
            self._send_json(200, {"items": check_audio_files_batch(raw_paths)})
            return

        if path == "/api/search/soundcloud":
            artist = str(body.get("artist") or "").strip()
            title = str(body.get("title") or "").strip()
            items = search_soundcloud_candidates(artist, title, limit=5)
            self._send_json(200, {"items": items})
            return

        if path == "/api/download/manual-track":
            raw_url = str(body.get("url") or "").strip()
            parsed = parse_media_url(raw_url, resolve_redirects=True)
            if not parsed or parsed["platform"] not in ("soundcloud", "youtube"):
                self._send_json(400, {"error": "Pega un enlace válido de SoundCloud o YouTube."})
                return
            cfg = _load_config()
            artist = str(body.get("artist") or "Unknown Artist").strip()
            title = str(body.get("title") or "Track").strip()
            cover_url = str(body.get("cover_url") or "").strip() or None
            target_folder = str(body.get("target_folder") or "").strip() or cfg["output_dir"]
            fmt = str(body.get("audio_format") or cfg["audio_format"]).strip() or "mp3"
            br = str(body.get("mp3_bitrate") or cfg["mp3_bitrate"]).strip() or "320"
            try:
                dest = download_manual_override(
                    url=parsed["url"],
                    artist=artist,
                    title=title,
                    dest_folder=Path(target_folder).expanduser(),
                    fmt=fmt,
                    mp3_bitrate=f"{br}k",
                    cover_url=cover_url,
                    clean_metadata=True,
                )
                preview_id = _register_issue_audio_file(dest, Path(target_folder).expanduser())
                self._send_json(200, {"ok": True, "filename": dest.name, "path": str(dest), "size_bytes": dest.stat().st_size, "preview_id": preview_id})
            except Exception as exc:  # noqa: BLE001
                self._send_json(500, {"error": str(exc)})
            return

        if path == "/api/update/install":
            dl_url = str(body.get("download_url") or "").strip()
            asset_name = str(body.get("asset_name") or "YTtoMP3-Setup.exe").strip()
            if not dl_url.startswith("https://github.com/monchi46/studio-hub/releases/"):
                self._send_json(400, {"error": "URL de actualización no válida."})
                return
            try:
                _download_and_run_installer(dl_url, asset_name)
                self._send_json(200, {"ok": True})
            except Exception as exc:  # noqa: BLE001
                self._send_json(500, {"error": f"No se pudo descargar la actualización: {exc}"})
            return

        if path == "/api/library/scan-folder":
            cfg = _load_config()
            folder = str(body.get("folder") or "").strip()
            if not folder and body.get("pick"):
                folder = _pick_folder_dialog(cfg["output_dir"]) or ""
            if not folder:
                folder = cfg["output_dir"]
            res = scan_folder_into_library(folder)
            self._send_json(200, {"folder": folder, **res})
            return

        if path == "/api/library/playlists":
            name = str(body.get("name") or "").strip()
            if not name:
                self._send_json(400, {"error": "Escribe un nombre para la playlist."})
                return
            tids = [int(x) for x in (body.get("track_ids") or []) if str(x).isdigit()]
            self._send_json(200, lib_create_playlist(name, tids))
            return

        if path == "/api/library/track/grid":
            tid = int(body.get("id") or 0)
            if tid <= 0:
                self._send_json(400, {"error": "ID de pista no válido."})
                return
            updated = update_track_grid(
                tid,
                bpm=float(body["bpm"]) if body.get("bpm") is not None else None,
                first_downbeat_secs=float(body["first_downbeat_secs"]) if body.get("first_downbeat_secs") is not None else None,
                verified=bool(body["verified"]) if "verified" in body else None,
            )
            if not updated:
                self._send_json(404, {"error": "Pista no encontrada."})
                return
            self._send_json(200, updated)
            return

        if path == "/api/library/analyze/cancel":
            _ANALYZE_CANCEL.set()
            self._send_json(200, {"cancelling": True})
            return

        if path == "/api/library/analyze":
            track_ids = [int(x) for x in (body.get("track_ids") or []) if str(x).isdigit()]
            mode = str(body.get("mode") or "electronic").strip().lower()
            cfg = _load_config()
            def _bpm(v, fallback):
                try:
                    return max(40.0, min(260.0, float(v)))
                except (TypeError, ValueError):
                    return fallback
            bpm_min = _bpm(body.get("bpm_min"), _bpm(cfg.get("bpm_min"), 70.0))
            bpm_max = _bpm(body.get("bpm_max"), _bpm(cfg.get("bpm_max"), 180.0))
            if bpm_max - bpm_min < 5:
                bpm_min, bpm_max = 70.0, 180.0
            cfg["bpm_min"], cfg["bpm_max"] = int(round(bpm_min)), int(round(bpm_max))
            _save_config(cfg)
            if not track_ids:
                self._send_json(400, {"error": "Selecciona al menos una canción para analizar."})
                return
            with _ANALYZE_LOCK:
                if _ANALYZE_STATE["busy"]:
                    self._send_json(409, {"error": "Ya hay un análisis en curso."})
                    return
                _ANALYZE_CANCEL.clear()
                _ANALYZE_STATE.update({
                    "busy": True,
                    "done": 0,
                    "total": len(track_ids),
                    "current": "Iniciando análisis rbxport…",
                    "result": None,
                    "error": None,
                })

            def _run_an() -> None:
                try:
                    def _prog(d: int, t: int, msg: str) -> None:
                        with _ANALYZE_LOCK:
                            _ANALYZE_STATE["done"] = d
                            _ANALYZE_STATE["total"] = t
                            _ANALYZE_STATE["current"] = msg

                    res = analyze_tracks_in_library(
                        track_ids,
                        mode=mode,
                        progress_cb=_prog,
                        bpm_min=bpm_min,
                        bpm_max=bpm_max,
                        cancel_event=_ANALYZE_CANCEL,
                    )
                    with _ANALYZE_LOCK:
                        _ANALYZE_STATE["result"] = res
                        _ANALYZE_STATE["done"] = res["total"]
                except Exception as exc:  # noqa: BLE001
                    with _ANALYZE_LOCK:
                        _ANALYZE_STATE["error"] = str(exc)
                finally:
                    with _ANALYZE_LOCK:
                        _ANALYZE_STATE["busy"] = False

            threading.Thread(target=_run_an, daemon=True).start()
            self._send_json(200, {"started": True, "count": len(track_ids), "mode": mode})
            return

        if path == "/api/library/pick-usb":
            chosen = _pick_folder_dialog(str(body.get("initial_dir") or ""))
            self._send_json(200, {"folder": chosen})
            return

        if path == "/api/library/export":
            dest = str(body.get("destination") or "").strip()
            pl_ids = [int(x) for x in (body.get("playlist_ids") or []) if str(x).isdigit()]
            keep_unlisted = bool(body.get("keep_unlisted", True))
            compatibility = str(body.get("compatibility") or "").strip().lower() or None
            if not dest:
                self._send_json(400, {"error": "Elige primero un pendrive o carpeta de destino."})
                return
            with _EXPORT_LOCK:
                if _EXPORT_STATE["busy"]:
                    self._send_json(409, {"error": "Ya hay una exportación al USB en curso."})
                    return
                _EXPORT_STATE.update({
                    "busy": True,
                    "fraction": 0.01,
                    "stage": "backup",
                    "done": 0,
                    "total": 1,
                    "current": "Preparando exportación al USB…",
                    "events": [],
                    "result": None,
                    "error": None,
                })

            def _run_exp() -> None:
                try:
                    def _prog(frac: float, stage: str, d: int, t: int, msg: str) -> None:
                        with _EXPORT_LOCK:
                            _EXPORT_STATE["fraction"] = round(float(frac), 4)
                            _EXPORT_STATE["stage"] = stage
                            _EXPORT_STATE["done"] = d
                            _EXPORT_STATE["total"] = max(1, t)
                            _EXPORT_STATE["current"] = msg
                            ev = _EXPORT_STATE["events"]
                            if not ev or ev[-1].get("msg") != msg:
                                ev.append({"stage": stage, "msg": msg})
                                if len(ev) > 50:
                                    del ev[: len(ev) - 50]

                    res = export_to_usb(
                        dest,
                        pl_ids,
                        keep_unlisted=keep_unlisted,
                        compatibility=compatibility,
                        progress_cb=_prog,
                    )
                    with _EXPORT_LOCK:
                        _EXPORT_STATE["result"] = res
                        _EXPORT_STATE["fraction"] = 1.0
                        _EXPORT_STATE["stage"] = "done"
                        _EXPORT_STATE["done"] = _EXPORT_STATE["total"]
                        _EXPORT_STATE["current"] = "Exportación verificada y completada."
                except Exception as exc:  # noqa: BLE001
                    with _EXPORT_LOCK:
                        _EXPORT_STATE["error"] = str(exc)
                finally:
                    with _EXPORT_LOCK:
                        _EXPORT_STATE["busy"] = False

            threading.Thread(target=_run_exp, daemon=True).start()
            self._send_json(200, {"started": True})
            return

        if path == "/api/library/eject":
            dest = str(body.get("destination") or "").strip()
            if not dest:
                self._send_json(400, {"ok": False, "error": "Indica la unidad USB a expulsar."})
                return
            res = eject_usb_drive(dest)
            self._send_json(200 if res.get("ok") else 409, res)
            return

        self._send_json(404, {"error": "Not found"})


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def start_local_server() -> tuple[ThreadingHTTPServer, str]:
    port = _find_free_port()
    server = ThreadingHTTPServer(("127.0.0.1", port), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{port}"
