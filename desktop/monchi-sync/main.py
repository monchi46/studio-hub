"""MonchiSync — Vigilante de bandeja de Windows para subir exports de FL Studio a Mis Beats."""
from __future__ import annotations

from pathlib import Path
import queue
import sys
import threading
import tkinter as tk
from typing import Any

from PIL import Image, ImageDraw
import pystray

from src.api_client import MonchiHubClient
from src.config import get_token, load_config, save_config, set_windows_autostart
from src.ui import ExportPopup, SettingsWindow, _cat_gif_path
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


class MonchiSyncApp:
    def __init__(self, start_in_tray: bool = False) -> None:
        self.start_in_tray = start_in_tray
        self.cfg = load_config()
        self.client = MonchiHubClient(self.cfg.get("api_url"))
        self.events: queue.Queue[tuple[str, Any]] = queue.Queue()
        self.watcher: ExportWatcher | None = None
        self.tray: pystray.Icon | None = None

        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title("MonchiSync")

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
            on_export_ready=lambda exp: self.events.put(("export", exp)),
        )
        w.set_paused(bool(self.cfg.get("paused", False)))
        w.start()
        self.watcher = w

    def _on_config_saved(self, new_cfg: dict[str, Any]) -> None:
        self.cfg = new_cfg
        self._start_watcher()

    def _toggle_pause(self) -> None:
        self.cfg["paused"] = not bool(self.cfg.get("paused", False))
        save_config(self.cfg)
        if self.watcher:
            self.watcher.set_paused(self.cfg["paused"])

    def _toggle_autostart(self) -> None:
        nxt = not bool(self.cfg.get("auto_start", True))
        self.cfg["auto_start"] = nxt
        save_config(self.cfg)
        set_windows_autostart(nxt)

    def _open_settings(self) -> None:
        SettingsWindow(
            self.root,
            self.client,
            on_config_saved=self._on_config_saved,
            on_manual_upload=lambda p: self.events.put(
                ("export", DetectedExport(stem=p.stem, folder=p.parent, files=[p]))
            ),
        )

    def _poll_events(self) -> None:
        try:
            while True:
                kind, payload = self.events.get_nowait()
                if kind == "export":
                    ExportPopup(self.root, self.client, payload, on_open_settings=self._open_settings)
                elif kind == "settings":
                    self._open_settings()
                elif kind == "quit":
                    self._shutdown()
                    return
        except queue.Empty:
            pass
        self.root.after(150, self._poll_events)

    def _shutdown(self) -> None:
        if self.watcher:
            self.watcher.stop()
        if self.tray:
            try:
                self.tray.stop()
            except Exception:
                pass
        self.root.quit()

    def _run_tray(self) -> None:
        menu = pystray.Menu(
            pystray.MenuItem("Abrir configuración", lambda _i, _m: self.events.put(("settings", None)), default=True),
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
            pystray.MenuItem("Salir", lambda _i, _m: self.events.put(("quit", None))),
        )
        self.tray = pystray.Icon("MonchiSync", _make_tray_icon(), "MonchiSync · FL Studio → MonchiHub", menu)
        self.tray.run()

    def run(self) -> None:
        self._start_watcher()
        threading.Thread(target=self._run_tray, daemon=True).start()

        # Si es la primera vez (sin sesión o sin carpeta), abrir configuración directo
        if not self.start_in_tray or not get_token() or not Path(str(self.cfg.get("watch_folder") or "")).is_dir():
            self.root.after(200, self._open_settings)

        self.root.after(150, self._poll_events)
        self.root.mainloop()


def main() -> None:
    start_in_tray = "--tray" in sys.argv
    app = MonchiSyncApp(start_in_tray=start_in_tray)
    app.run()


if __name__ == "__main__":
    main()
