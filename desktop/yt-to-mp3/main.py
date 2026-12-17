from __future__ import annotations

import multiprocessing
import os
from pathlib import Path
import sys
import threading
import webbrowser


def _set_windows_app_id_and_icon() -> str | None:
    """AppUserModelID propio (barra de tareas no agrupa con el icono viejo)
    y ruta al gato.ico empaquetado para el icono de la ventana."""
    if sys.platform == "win32":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
                "MonchiHub.YTtoMP3"
            )
        except Exception:
            pass
    candidates = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "assets" / "gato.ico")
    candidates.append(Path(__file__).resolve().parent / "assets" / "gato.ico")
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def _setup_bundled_bins() -> None:
    """Añade binarios empaquetados (ffmpeg.exe, ffprobe.exe, deno.exe) al PATH."""
    roots: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        roots.append(exe_dir)
        roots.append(exe_dir / "bin")
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            roots.append(Path(meipass))
            roots.append(Path(meipass) / "bin")
    else:
        app_root = Path(__file__).resolve().parent
        roots.append(app_root / "bin")

    cur_path = os.environ.get("PATH", "")
    parts = [p for p in cur_path.split(os.pathsep) if p]
    for r in roots:
        if r.exists() and str(r) not in parts:
            parts.insert(0, str(r))
    os.environ["PATH"] = os.pathsep.join(parts)


def _shutdown_server_safely(server: object) -> None:
    """Detiene el servidor HTTP local sin bloquear el cierre de la app."""
    def _stop() -> None:
        try:
            server.shutdown()  # type: ignore[attr-defined]
            server.server_close()  # type: ignore[attr-defined]
        except Exception:
            pass

    t = threading.Thread(target=_stop, daemon=True)
    t.start()
    t.join(timeout=1.5)


class WindowApi:
    """Botones semáforo (macOS) de la franja superior: JS -> pywebview."""

    def __init__(self) -> None:
        self._window = None
        self._maximized = False

    def close_window(self) -> None:
        if self._window is not None:
            self._window.destroy()

    def minimize_window(self) -> None:
        if self._window is not None:
            self._window.minimize()

    def toggle_maximize_window(self) -> bool:
        if self._window is None:
            return False
        if self._maximized:
            self._window.restore()
            self._maximized = False
        else:
            self._window.maximize()
            self._maximized = True
        return self._maximized


def main() -> None:
    _setup_bundled_bins()
    from src.web_server import RUNTIME, start_local_server

    server, url = start_local_server()
    webview_mod = None
    try:
        import webview as _webview

        webview_mod = _webview
    except ImportError:
        webview_mod = None

    if webview_mod is None:
        try:
            webbrowser.open(url)
            import time

            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            _shutdown_server_safely(server)
            os._exit(0)
        return

    window_created = False
    try:
        window_api = WindowApi()
        _icon = _set_windows_app_id_and_icon()
        win = webview_mod.create_window(
            "YT to MP3 — MonchiHub",
            url=url,
            width=980,
            height=760,
            min_size=(760, 620),
            background_color="#000000",
            frameless=True,  # sin barra de título de Windows
            easy_drag=False,  # se arrastra solo desde la franja .pywebview-drag-region
            js_api=window_api,
        )
        window_api._window = win
        RUNTIME._webview_window = win
        window_created = True
        try:
            webview_mod.start(icon=_icon) if _icon else webview_mod.start()
        except TypeError:
            webview_mod.start()
    except Exception:
        # Si la ventana ya llegó a crearse, cualquier excepción al cerrar es de
        # teardown de WebView2/WinForms: nunca debemos reabrir en el navegador.
        if not window_created:
            webbrowser.open(url)
            try:
                import time

                while True:
                    time.sleep(1)
            except KeyboardInterrupt:
                pass
    finally:
        RUNTIME._webview_window = None
        _shutdown_server_safely(server)
        os._exit(0)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()

