from __future__ import annotations

import os
from pathlib import Path
import sys
import webbrowser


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


def main() -> None:
    _setup_bundled_bins()
    from src.web_server import RUNTIME, start_local_server

    server, url = start_local_server()
    try:
        import webview

        win = webview.create_window(
            "YT to MP3 — MonchiHub",
            url=url,
            width=980,
            height=760,
            min_size=(760, 620),
            background_color="#090a0d",
        )
        RUNTIME._webview_window = win
        webview.start()
    except Exception:
        webbrowser.open(url)
        try:
            import time
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
