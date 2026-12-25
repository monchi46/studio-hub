"""Genera el icono del gatito y compila MonchiSync.exe (--onedir) para Windows."""
from __future__ import annotations

from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
CAT_SRC = ROOT.parent / "yt-to-mp3" / "web" / "mascot" / "idle_sentado.gif"
ICON_PATH = ASSETS / "gato.ico"


def prepare_assets() -> None:
    from PIL import Image, ImageDraw

    ASSETS.mkdir(parents=True, exist_ok=True)
    if CAT_SRC.is_file():
        shutil.copy2(CAT_SRC, ASSETS / "idle_sentado.gif")

    cat = Image.open(ASSETS / "idle_sentado.gif")
    cat.seek(0)
    cat = cat.convert("RGBA")
    bbox = cat.getbbox()
    if bbox:
        cat = cat.crop(bbox)

    def make_icon(size: int) -> Image.Image:
        img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        pad = max(1, round(size * 0.045))
        draw.rounded_rectangle(
            [pad, pad, size - pad - 1, size - pad - 1],
            radius=max(2, round(size * 0.22)),
            fill=(22, 22, 24, 255),
            outline=(255, 255, 255, 36),
            width=max(1, round(size / 128)),
        )
        target = int(size * 0.72)
        ratio = target / max(cat.width, cat.height)
        w, h = max(1, round(cat.width * ratio)), max(1, round(cat.height * ratio))
        resized = cat.resize((w, h), Image.Resampling.NEAREST)
        img.alpha_composite(resized, ((size - w) // 2, (size - h) // 2))
        return img

    sizes = [256, 128, 64, 48, 32, 16]
    icons = [make_icon(s) for s in sizes]
    icons[0].save(ICON_PATH, format="ICO", sizes=[(s, s) for s in sizes], append_images=icons[1:])


def main() -> None:
    prepare_assets()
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
        "MonchiSync",
        "--icon",
        str(ICON_PATH),
        "--add-data",
        f"{ASSETS}{sep}assets",
        "--add-data",
        f"{ROOT / 'web'}{sep}web",
        "--add-data",
        f"{ROOT / 'version.json'}{sep}.",
        "--collect-all",
        "certifi",
        "--collect-all",
        "webview",
        "--hidden-import",
        "pystray._win32",
        "--hidden-import",
        "keyring.backends.Windows",
        "--hidden-import",
        "mutagen",
        str(ROOT / "main.py"),
    ]
    subprocess.run(cmd, cwd=str(ROOT), check=True)
    print("Build OK:", ROOT / "dist" / "MonchiSync" / "MonchiSync.exe")


if __name__ == "__main__":
    main()
