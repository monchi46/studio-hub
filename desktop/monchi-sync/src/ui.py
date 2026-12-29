"""Ventanas frameless estilo YT to MP3 (pywebview) para MonchiSync."""
from __future__ import annotations

import base64
import ctypes
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any

from .api_client import MonchiHubApiError, MonchiHubClient
from .config import (
    get_token,
    load_config,
    save_config,
    set_windows_autostart,
)
from .metadata import extract_beat_meta, normalize_track_name
from .watcher import DetectedExport


def _resource_root() -> Path:
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass)
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[1]


def _cat_gif_path() -> Path | None:
    root = _resource_root()
    candidates = [
        root / "assets" / "idle_sentado.gif",
        Path(__file__).resolve().parents[1] / "assets" / "idle_sentado.gif",
        Path(__file__).resolve().parents[2] / "yt-to-mp3" / "web" / "mascot" / "idle_sentado.gif",
    ]
    for c in candidates:
        if c.is_file():
            return c
    return None


def _cat_data_uri() -> str:
    p = _cat_gif_path()
    if not p:
        return ""
    try:
        b64 = base64.b64encode(p.read_bytes()).decode("ascii")
        return f"data:image/gif;base64,{b64}"
    except Exception:
        return ""


def _read_html(name: str) -> str:
    root = _resource_root()
    for base in (root / "web", Path(__file__).resolve().parents[1] / "web"):
        p = base / name
        if p.is_file():
            return p.read_text(encoding="utf-8")
    raise FileNotFoundError(f"No se encontró la plantilla {name}")


def _screen_work_area() -> tuple[int, int]:
    """Devuelve (ancho, alto) del área de trabajo en Windows (sin barra de tareas)."""
    if sys.platform == "win32":
        try:
            class RECT(ctypes.Structure):
                _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]
            rect = RECT()
            if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
                return int(rect.right - rect.left), int(rect.bottom - rect.top)
        except Exception:
            pass
        try:
            u32 = ctypes.windll.user32
            return int(u32.GetSystemMetrics(0)), int(u32.GetSystemMetrics(1)) - 48
        except Exception:
            pass
    return 1920, 1032


def _apply_win11_rounded_corners(title: str) -> None:
    """Pide esquinas redondeadas nativas de Windows 11 (DWMWA_WINDOW_CORNER_PREFERENCE=33)."""
    if sys.platform != "win32":
        return
    try:
        hwnd = ctypes.windll.user32.FindWindowW(None, title)
        if hwnd:
            pref = ctypes.c_int(2)  # DWMWCP_ROUND
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd, 33, ctypes.byref(pref), ctypes.sizeof(pref)
            )
    except Exception:
        pass


def _spawn_self(*args: str) -> None:
    if getattr(sys, "frozen", False):
        cmd = [sys.executable, *args]
    else:
        entry = Path(__file__).resolve().parents[1] / "main.py"
        cmd = [sys.executable, str(entry), *args]
    creationflags = 0x08000000 if sys.platform == "win32" else 0  # CREATE_NO_WINDOW
    subprocess.Popen(cmd, creationflags=creationflags)


def _parse_producer_handles(raw: str) -> list[str]:
    parts = re.split(r"[\s,;]+", raw.strip())
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        h = p.strip().lstrip("@")
        if h and h.lower() not in seen:
            seen.add(h.lower())
            out.append(h)
    return out


def _copy_clipboard_win(text: str) -> None:
    if sys.platform != "win32":
        return
    try:
        subprocess.run(["clip"], input=text.encode("utf-16le"), check=False, creationflags=0x08000000)
    except Exception:
        pass


def _copy_file_to_clipboard_win(file_path: Path) -> bool:
    """Copia un archivo real al portapapeles de Windows (CF_HDROP) para pegar en Discord, etc."""
    resolved = str(file_path.resolve())
    if sys.platform != "win32":
        return False
    try:
        import struct

        CF_HDROP = 15
        GMEM_MOVEABLE = 0x0002
        # DROPFILES struct (20 bytes): pFiles=20, pt=(0,0), fNC=0, fWide=1
        header = struct.pack("<IiiII", 20, 0, 0, 0, 1)
        body = (resolved + "\0\0").encode("utf-16le")
        blob = header + body

        k32 = ctypes.windll.kernel32
        u32 = ctypes.windll.user32
        k32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
        k32.GlobalAlloc.restype = ctypes.c_void_p
        k32.GlobalLock.argtypes = [ctypes.c_void_p]
        k32.GlobalLock.restype = ctypes.c_void_p
        k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
        u32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
        u32.SetClipboardData.restype = ctypes.c_void_p

        h_mem = k32.GlobalAlloc(GMEM_MOVEABLE, len(blob))
        if not h_mem:
            raise OSError("GlobalAlloc failed")
        ptr = k32.GlobalLock(h_mem)
        if not ptr:
            raise OSError("GlobalLock failed")
        try:
            ctypes.memmove(ptr, blob, len(blob))
        finally:
            k32.GlobalUnlock(h_mem)

        if not u32.OpenClipboard(None):
            raise OSError("OpenClipboard failed")
        try:
            u32.EmptyClipboard()
            if not u32.SetClipboardData(CF_HDROP, h_mem):
                raise OSError("SetClipboardData failed")
            return True
        finally:
            u32.CloseClipboard()
    except Exception:
        # Respaldo con PowerShell si el portapapeles estaba ocupado
        try:
            escaped = resolved.replace("'", "''")
            res = subprocess.run(
                ["powershell", "-NoProfile", "-Command", f"Set-Clipboard -LiteralPath '{escaped}'"],
                check=False,
                creationflags=0x08000000,
                timeout=8,
            )
            return res.returncode == 0
        except Exception:
            return False


class _PopupBridge:
    def __init__(self, detected: DetectedExport, client: MonchiHubClient, width: int) -> None:
        self.detected = detected
        self.client = client
        self.width = width
        self.cfg = load_config()
        self.selected_file: Path = detected.pick_primary(str(self.cfg.get("prefer_format") or "wav"))
        self.meta = extract_beat_meta(self.selected_file)
        self.projects: list[dict[str, Any]] = []
        self.window: Any = None

    def get_init_data(self) -> dict[str, Any]:
        files_info = []
        for f in self.detected.files:
            try:
                mb = f.stat().st_size / (1024 * 1024)
            except OSError:
                mb = 0.0
            files_info.append({
                "path": str(f),
                "name": f.name,
                "ext": f.suffix.upper().lstrip("."),
                "mb": f"{mb:.1f}",
            })
        mb_sel = self.meta.size_bytes / (1024 * 1024)
        return {
            "cat_data_uri": _cat_data_uri(),
            "files": files_info,
            "selected_file": str(self.selected_file),
            "file_name": self.selected_file.name,
            "file_mb": f"{mb_sel:.1f}",
            "title": self.meta.title,
            "bpm": self.meta.bpm,
            "musical_key": self.meta.musical_key,
            "has_token": bool(get_token()),
        }

    def select_file(self, path_str: str) -> bool:
        p = Path(path_str)
        if p.is_file():
            self.selected_file = p
            self.meta = extract_beat_meta(p)
            return True
        return False

    def load_projects(self) -> dict[str, Any]:
        try:
            projs = self.client.list_projects()
            self.projects = projs
            return {
                "projects": [
                    {"id": str(p.get("id") or ""), "title": str(p.get("title") or "Sin título"), "share_slug": str(p.get("share_slug") or "")}
                    for p in projs
                ],
                "default_project_id": str(self.cfg.get("default_project_id") or ""),
            }
        except Exception as exc:
            return {"error": str(exc)}

    def check_version(self, project_id: str, title: str) -> dict[str, Any] | None:
        target_norm = normalize_track_name(title or self.meta.title)
        if not project_id or not target_norm:
            return None
        try:
            detail = self.client.get_project_detail(project_id)
            for tr in detail.get("tracks") or []:
                if normalize_track_name(str(tr.get("title") or "")) == target_norm:
                    n_ver = len(tr.get("versions") or []) + 1
                    return {
                        "id": str(tr.get("id") or ""),
                        "title": str(tr.get("title") or ""),
                        "next_version": n_ver,
                    }
        except Exception:
            pass
        return None

    def upload(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            fpath = Path(str(payload.get("file_path") or self.selected_file))
            title = str(payload.get("title") or "").strip() or self.meta.title
            raw_bpm = str(payload.get("bpm") or "").strip()
            bpm = int(raw_bpm) if raw_bpm.isdigit() else None
            key = str(payload.get("musical_key") or "").strip()
            raw_ig = str(payload.get("producer_ig") or "").strip()
            handles = _parse_producer_handles(raw_ig)
            collab_str = ",".join(handles)

            project_id = str(payload.get("project_id") or "").strip()
            target_proj = next((p for p in self.projects if str(p.get("id")) == project_id), None)
            if target_proj is None:
                created = self.client.create_project("Mis Beats FL")
                target_proj = created.get("project") or created
            pid = str(target_proj["id"])
            slug = str(target_proj.get("share_slug") or "")

            cfg = load_config()
            cfg["default_project_id"] = pid
            save_config(cfg)

            as_version = bool(payload.get("as_version"))
            matched_id = str(payload.get("matched_track_id") or "").strip()
            matched_title = str(payload.get("matched_track_title") or title)

            if as_version and matched_id:
                self.client.upload_new_version(matched_id, fpath)
                if handles:
                    try:
                        self.client.update_track_collaborators(matched_id, handles)
                    except Exception:
                        pass
                msg = f"¡Nueva versión de «{matched_title}» subida!"
            else:
                self.client.upload_new_track(
                    pid,
                    fpath,
                    title=title,
                    bpm=bpm,
                    musical_key=key,
                    collaborators_instagram=collab_str,
                )
                msg = f"¡«{title}» subido a {target_proj.get('title')}!"

            share = f"{self.client.web_url}/s/{slug}" if slug else f"{self.client.web_url}/beats/{pid}"
            return {"ok": True, "message": msg, "share_url": share}
        except MonchiHubApiError as exc:
            return {"ok": False, "error": str(exc)}
        except Exception as exc:
            return {"ok": False, "error": f"Error inesperado: {exc}"}

    def copy_text(self, text: str) -> None:
        _copy_clipboard_win(text)

    def copy_file(self, path_str: str = "") -> bool:
        p = Path(path_str) if path_str else self.selected_file
        if not p.is_file():
            p = self.selected_file
        if not p.is_file():
            return False
        return _copy_file_to_clipboard_win(p)

    def resize_height(self, height: int) -> None:
        if not self.window:
            return
        try:
            sw, sh = _screen_work_area()
            x = max(12, sw - self.width - 20)
            y = max(12, sh - height - 20)
            self.window.resize(self.width, height)
            self.window.move(x, y)
        except Exception:
            pass

    def open_settings(self) -> None:
        _spawn_self("--settings")
        self.close()

    def close(self) -> None:
        if self.window:
            try:
                self.window.destroy()
            except Exception:
                pass


class _SettingsBridge:
    def __init__(self, client: MonchiHubClient) -> None:
        self.client = client
        self.window: Any = None

    def get_init_data(self) -> dict[str, Any]:
        from .updater import get_current_version

        cfg = load_config()
        return {
            "cat_data_uri": _cat_data_uri(),
            "username": str(cfg.get("username") or ""),
            "watch_folder": str(cfg.get("watch_folder") or ""),
            "auto_start": bool(cfg.get("auto_start", True)),
            "has_token": bool(get_token()),
            "version": get_current_version(),
        }

    def check_update(self) -> dict[str, Any]:
        from .updater import check_for_updates

        try:
            res = check_for_updates()
            return {"ok": True, **res}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def install_update(self, download_url: str) -> dict[str, Any]:
        from .updater import download_and_launch_installer

        try:
            download_and_launch_installer(download_url)
            self.close()
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def login(self, username: str, password: str) -> dict[str, Any]:
        try:
            res = self.client.login(username, password)
            uname = str((res.get("user") or {}).get("username") or username)
            return {"ok": True, "username": uname}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def pick_folder(self, current: str) -> str:
        if not self.window:
            return ""
        try:
            import webview

            fd = getattr(webview, "FileDialog", None)
            dialog_type = getattr(fd, "FOLDER", None) if fd is not None else getattr(webview, "FOLDER_DIALOG", 20)
            initial = current if current and Path(current).is_dir() else str(Path.home())
            res = self.window.create_file_dialog(dialog_type, directory=initial)
            if res and len(res) > 0:
                return str(res[0])
        except Exception:
            pass
        return ""

    def pick_manual_file(self) -> None:
        if not self.window:
            return
        try:
            import uuid
            import webview

            fd = getattr(webview, "FileDialog", None)
            dialog_type = getattr(fd, "OPEN", None) if fd is not None else getattr(webview, "OPEN_DIALOG", 10)
            res = self.window.create_file_dialog(
                dialog_type,
                file_types=("Audio (*.wav;*.mp3;*.flac;*.aiff;*.m4a)",),
            )
            if res and len(res) > 0:
                p = Path(str(res[0]))
                if p.is_file():
                    payload = {"stem": p.stem, "folder": str(p.parent), "files": [str(p)]}
                    tmp = Path(tempfile.gettempdir()) / f"monchisync_manual_{uuid.uuid4().hex[:10]}.json"
                    tmp.write_text(json.dumps(payload), encoding="utf-8")
                    _spawn_self("--popup", str(tmp))
        except Exception:
            pass

    def save_settings(self, data: dict[str, Any]) -> None:
        cfg = load_config()
        cfg["watch_folder"] = str(data.get("watch_folder") or "").strip()
        cfg["auto_start"] = bool(data.get("auto_start", True))
        save_config(cfg)
        set_windows_autostart(cfg["auto_start"])
        self.close()

    def close(self) -> None:
        if self.window:
            try:
                self.window.destroy()
            except Exception:
                pass


def run_export_popup_window(detected: DetectedExport) -> None:
    import webview

    cfg = load_config()
    client = MonchiHubClient(cfg.get("api_url"))
    width, height = 452, 396
    sw, sh = _screen_work_area()
    x = max(12, sw - width - 20)
    y = max(12, sh - height - 20)

    bridge = _PopupBridge(detected, client, width=width)
    title = "MonchiSyncPopup"
    win = webview.create_window(
        title,
        html=_read_html("popup.html"),
        width=width,
        height=height,
        x=x,
        y=y,
        resizable=False,
        frameless=True,
        easy_drag=False,
        on_top=True,
        background_color="#0c0c0e",
        js_api=bridge,
    )
    bridge.window = win
    webview.start(func=lambda: _apply_win11_rounded_corners(title))


def run_settings_window() -> None:
    import webview

    cfg = load_config()
    client = MonchiHubClient(cfg.get("api_url"))
    width, height = 500, 490
    sw, sh = _screen_work_area()
    x = max(12, (sw - width) // 2)
    y = max(12, (sh - height) // 2)

    bridge = _SettingsBridge(client)
    title = "MonchiSyncSettings"
    win = webview.create_window(
        title,
        html=_read_html("settings.html"),
        width=width,
        height=height,
        x=x,
        y=y,
        resizable=False,
        frameless=True,
        easy_drag=False,
        background_color="#000000",
        js_api=bridge,
    )
    bridge.window = win
    webview.start(func=lambda: _apply_win11_rounded_corners(title))
