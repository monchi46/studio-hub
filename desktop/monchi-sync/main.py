"""MonchiSync — Vigilante ultraligero en bandeja de Windows para FL Studio → Mis Beats."""
from __future__ import annotations

import json
import multiprocessing
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any
import uuid

from PIL import Image, ImageDraw
import pystray

from src.api_client import MonchiHubClient
from src.config import config_path, get_token, load_config, save_config, set_windows_autostart
from src.ui import _cat_gif_path, run_export_popup_window, run_settings_window
from src.watcher import DetectedExport, ExportWatcher


def _make_tray_icon() -> Image.Image:
    cat_p = _cat_gif_path()
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([2, 2, size - 3, size - 3], radius=14, fill=(22, 22, 24, 255), outline=(255, 255, 255, 60))
    if cat_p:
        try:
            cat = Image.open(cat_p)
            cat.seek(0)
            cat = cat.convert("RGBA")
            bbox = cat.getbbox()
            if bbox:
                cat = cat.crop(bbox)
            cat.thumbnail((46, 46), Image.Resampling.NEAREST)
            img.alpha_composite(cat, ((size - cat.width) // 2, (size - cat.height) // 2))
            return img
        except Exception:
            pass
    draw.ellipse([18, 18, 46, 46], fill=(255, 255, 255, 255))
    return img


def _spawn_self(*args: str) -> subprocess.Popen[Any]:
    if getattr(sys, "frozen", False):
        cmd = [sys.executable, *args]
    else:
        cmd = [sys.executable, str(Path(__file__).resolve()), *args]
    creationflags = 0x08000000 if sys.platform == "win32" else 0  # CREATE_NO_WINDOW
    return subprocess.Popen(cmd, creationflags=creationflags)


class MonchiSyncTray:
    def __init__(self, start_in_tray: bool = False) -> None:
        self.start_in_tray = start_in_tray
        self.cfg = load_config()
        self.client = MonchiHubClient(self.cfg.get("api_url"))
        self.watcher: ExportWatcher | None = None
        self.tray: pystray.Icon | None = None
        self._settings_proc: subprocess.Popen[Any] | None = None
        self._stop_evt = threading.Event()
        self._cfg_mtime = self._get_cfg_mtime()

    def _get_cfg_mtime(self) -> float:
        try:
            return config_path().stat().st_mtime
        except OSError:
            return 0.0

    def _start_watcher(self) -> None:
        if self.watcher is not None:
            self.watcher.stop()
            self.watcher = None
        folder = str(self.cfg.get("watch_folder") or "").strip()
        if not folder or not Path(folder).is_dir():
            return
        w = ExportWatcher(
            folder,
            on_render_started=lambda _p: self.client.wake_server_async(),
            on_export_ready=self._on_export_ready,
        )
        w.set_paused(bool(self.cfg.get("paused", False)))
        w.start()
        self.watcher = w

    def _on_export_ready(self, exp: DetectedExport) -> None:
        payload = {
            "stem": exp.stem,
            "folder": str(exp.folder),
            "files": [str(p) for p in exp.files],
        }
        tmp = Path(tempfile.gettempdir()) / f"monchisync_exp_{uuid.uuid4().hex[:10]}.json"
        tmp.write_text(json.dumps(payload), encoding="utf-8")
        _spawn_self("--popup", str(tmp))

    def _watch_config_loop(self) -> None:
        """Recarga el vigilante si el usuario guarda cambios desde la ventana de configuración."""
        while not self._stop_evt.is_set():
            time.sleep(1.2)
            mt = self._get_cfg_mtime()
            if mt != self._cfg_mtime:
                self._cfg_mtime = mt
                new_cfg = load_config()
                old_folder = str(self.cfg.get("watch_folder") or "")
                new_folder = str(new_cfg.get("watch_folder") or "")
                self.cfg = new_cfg
                if new_folder != old_folder or self.watcher is None:
                    self._start_watcher()
                elif self.watcher:
                    self.watcher.set_paused(bool(self.cfg.get("paused", False)))

    def _open_settings(self) -> None:
        if self._settings_proc is not None and self._settings_proc.poll() is None:
            return
        self._settings_proc = _spawn_self("--settings")

    def _toggle_pause(self) -> None:
        self.cfg["paused"] = not bool(self.cfg.get("paused", False))
        save_config(self.cfg)
        self._cfg_mtime = self._get_cfg_mtime()
        if self.watcher:
            self.watcher.set_paused(self.cfg["paused"])

    def _toggle_autostart(self) -> None:
        nxt = not bool(self.cfg.get("auto_start", True))
        self.cfg["auto_start"] = nxt
        save_config(self.cfg)
        self._cfg_mtime = self._get_cfg_mtime()
        set_windows_autostart(nxt)

    def _quit(self) -> None:
        self._stop_evt.set()
        if self.watcher:
            self.watcher.stop()
        if self.tray:
            try:
                self.tray.stop()
            except Exception:
                pass

    def run(self) -> None:
        self._start_watcher()
        threading.Thread(target=self._watch_config_loop, daemon=True).start()

        if not self.start_in_tray or not get_token() or not Path(str(self.cfg.get("watch_folder") or "")).is_dir():
            self._open_settings()

        menu = pystray.Menu(
            pystray.MenuItem("Abrir configuración", lambda _i, _m: self._open_settings(), default=True),
            pystray.MenuItem("Buscar actualizaciones", lambda _i, _m: self._open_settings()),
            pystray.MenuItem(
                "Pausar vigilancia",
                lambda _i, _m: self._toggle_pause(),
                checked=lambda _m: bool(self.cfg.get("paused", False)),
            ),
            pystray.MenuItem(
                "Iniciar con Windows",
                lambda _i, _m: self._toggle_autostart(),
                checked=lambda _m: bool(self.cfg.get("auto_start", True)),
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Salir", lambda _i, _m: self._quit()),
        )
        self.tray = pystray.Icon("MonchiSync", _make_tray_icon(), "MonchiSync · FL Studio → MonchiHub", menu)
        self.tray.run()


def _run_popup_from_arg(json_path: str) -> None:
    p = Path(json_path)
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    finally:
        try:
            p.unlink(missing_ok=True)
        except OSError:
            pass
    files = [Path(f) for f in data.get("files") or [] if Path(f).is_file()]
    if not files:
        return
    exp = DetectedExport(
        stem=str(data.get("stem") or files[0].stem),
        folder=Path(str(data.get("folder") or files[0].parent)),
        files=files,
    )
    run_export_popup_window(exp)


_SINGLE_INSTANCE_MUTEX: Any = None


def _acquire_single_instance() -> bool:
    """Evita iconos y vigilantes duplicados si el usuario abre MonchiSync dos veces."""
    global _SINGLE_INSTANCE_MUTEX
    if sys.platform != "win32":
        return True
    try:
        import ctypes

        k32 = ctypes.windll.kernel32
        k32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
        k32.CreateMutexW.restype = ctypes.c_void_p
        handle = k32.CreateMutexW(None, False, "Local\\MonchiSync_SingleInstance_Mutex")
        ERROR_ALREADY_EXISTS = 183
        if k32.GetLastError() == ERROR_ALREADY_EXISTS:
            return False
        _SINGLE_INSTANCE_MUTEX = handle
    except Exception:
        pass
    return True


def main() -> None:
    if "--settings" in sys.argv:
        run_settings_window()
        return
    if "--popup" in sys.argv:
        idx = sys.argv.index("--popup")
        if idx + 1 < len(sys.argv):
            _run_popup_from_arg(sys.argv[idx + 1])
        return

    start_in_tray = "--tray" in sys.argv
    if not _acquire_single_instance():
        # Ya está corriendo en la bandeja: simplemente abrir la ventana de configuración
        if not start_in_tray:
            _spawn_self("--settings")
        return

    app = MonchiSyncTray(start_in_tray=start_in_tray)
    app.run()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
