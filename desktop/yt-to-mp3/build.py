"""
Genera icono + imágenes estéticas del instalador y compila YT to MP3 (--onedir)
en dist/YTtoMP3/YTtoMP3.exe listo para Inno Setup (installer/YTtoMP3.iss).
"""
from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
ASSETS_DIR = ROOT / "assets"
ICON_PATH = ASSETS_DIR / "app_icon.ico"
WIZARD_BANNER = ASSETS_DIR / "wizard_banner.bmp"
WIZARD_SMALL = ASSETS_DIR / "wizard_small.bmp"
BIN_DIR = ROOT / "bin"


def generate_branding_assets() -> None:
    from PIL import Image, ImageDraw

    ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    # 1) Icono .ico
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
    bar_w, gap = 18, 12
    total_w = len(heights) * bar_w + (len(heights) - 1) * gap
    x0 = (size - total_w) // 2
    for i, h in enumerate(heights):
        bh = int(h * 130)
        x = x0 + i * (bar_w + gap)
        y = (size - bh) // 2
        color = (52, 211, 153, 255) if i < 2 else (56, 189, 248, 255)
        draw.rounded_rectangle([x, y, x + bar_w, y + bh], radius=8, fill=color)
    img.save(ICON_PATH, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])

    # 2) Banner lateral del Wizard Inno Setup (164x314, BMP 24-bit)
    bw, bh = 164, 314
    banner = Image.new("RGB", (bw, bh), (9, 10, 13))
    bd = ImageDraw.Draw(banner)
    for y in range(bh):
        t = y / max(1, bh - 1)
        r = int(9 + 10 * t)
        g = int(12 + 22 * t)
        b = int(18 + 38 * t)
        bd.line([(0, y), (bw, y)], fill=(r, g, b))
    # Barras de onda decorativas centradas
    b_heights = [0.26, 0.52, 0.78, 0.44, 0.68, 0.36]
    b_w, b_gap = 12, 8
    bx0 = (bw - (len(b_heights) * b_w + (len(b_heights) - 1) * b_gap)) // 2
    for i, h in enumerate(b_heights):
        bar_h = int(h * 96)
        x = bx0 + i * (b_w + b_gap)
        y = 148 - bar_h // 2
        col = (52, 211, 153) if i < 2 else (56, 189, 248)
        bd.rounded_rectangle([x, y, x + b_w, y + bar_h], radius=5, fill=col)
    bd.line([(bw - 1, 0), (bw - 1, bh)], fill=(38, 52, 72))
    banner.save(WIZARD_BANNER, format="BMP")

    # 3) Icono superior del Wizard Inno Setup (55x55, BMP 24-bit)
    small = Image.new("RGB", (55, 55), (11, 13, 18))
    small_icon = img.resize((47, 47), Image.Resampling.LANCZOS)
    small.paste(small_icon, (4, 4), small_icon)
    small.save(WIZARD_SMALL, format="BMP")


def main() -> None:
    generate_branding_assets()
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
        "--add-data",
        f"{ROOT / 'version.json'}{sep}.",
        "--collect-all",
        "yt_dlp_ejs",
        "--collect-all",
        "ytmusicapi",
        "--collect-all",
        "certifi",
        "--collect-all",
        "spotapi",
        "--collect-all",
        "telethon",
        "--collect-all",
        "cryptg",
        "--hidden-import",
        "mutagen",
        "--hidden-import",
        "webview",
        str(ROOT / "main.py"),
    ]
    subprocess.run(cmd, cwd=str(ROOT), check=True)

    dist_bin = ROOT / "dist" / "YTtoMP3" / "bin"
    if BIN_DIR.exists():
        dist_bin.mkdir(parents=True, exist_ok=True)
        for item in BIN_DIR.iterdir():
            if item.is_file():
                shutil.copy2(item, dist_bin / item.name)
    print("Build OK:", ROOT / "dist" / "YTtoMP3" / "YTtoMP3.exe")


if __name__ == "__main__":
    main()
