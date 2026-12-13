"""
Genera el icono y compila YT to MP3 en modo --onedir (dist/YTtoMP3/YTtoMP3.exe)
listo para empaquetar con Inno Setup (installer/YTtoMP3.iss).
"""
from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
ICON_PATH = ROOT / "assets" / "app_icon.ico"
BIN_DIR = ROOT / "bin"


def generate_icon(dest: Path = ICON_PATH) -> Path:
    from PIL import Image, ImageDraw

    dest.parent.mkdir(parents=True, exist_ok=True)
    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = 12
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=56,
        fill=(11, 13, 18, 255),
        outline=(56, 189, 248, 235),
        width=8,
    )
    heights = [0.28, 0.56, 0.82, 0.48, 0.72, 0.40]
    bar_w = 18
    gap = 12
    total_w = len(heights) * bar_w + (len(heights) - 1) * gap
    x0 = (size - total_w) // 2
    for i, h in enumerate(heights):
        bh = int(h * 130)
        x = x0 + i * (bar_w + gap)
        y = (size - bh) // 2
        color = (52, 211, 153, 255) if i < 2 else (56, 189, 248, 255)
        draw.rounded_rectangle([x, y, x + bar_w, y + bh], radius=8, fill=color)
    img.save(dest, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    return dest


def main() -> None:
    generate_icon()
    sep = ";" if sys.platform == "win32" else ":"
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--windowed",
        "--onedir",
        "--name",
        "YTtoMP3",
        "--icon",
        str(ICON_PATH),
        "--add-data",
        f"{ROOT / 'web'}{sep}web",
        "--collect-all",
        "yt_dlp_ejs",
        "--collect-all",
        "ytmusicapi",
        "--collect-all",
        "certifi",
        "--hidden-import",
        "spotapi",
        "--hidden-import",
        "mutagen",
        "--hidden-import",
        "webview",
        str(ROOT / "main.py"),
    ]
    subprocess.run(cmd, cwd=str(ROOT), check=True)

    # Copiar binarios empaquetados (ffmpeg.exe, ffprobe.exe, deno.exe) junto al .exe
    dist_bin = ROOT / "dist" / "YTtoMP3" / "bin"
    if BIN_DIR.exists():
        dist_bin.mkdir(parents=True, exist_ok=True)
        for item in BIN_DIR.iterdir():
            if item.is_file():
                shutil.copy2(item, dist_bin / item.name)
    print("Build OK:", ROOT / "dist" / "YTtoMP3" / "YTtoMP3.exe")


if __name__ == "__main__":
    main()
