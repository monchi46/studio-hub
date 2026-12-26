"""Genera icon.ico e icon.png para Monchi Editor a partir del gatito oficial de MonchiHub."""
from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
CAT_SRC = ROOT.parent / "yt-to-mp3" / "web" / "mascot" / "idle_sentado.gif"
ICONS_DIR = ROOT / "src-tauri" / "icons"
BIN_DIR = ROOT / "src-tauri" / "bin"


def make_icon(cat: Image.Image, size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = max(1, round(size * 0.045))
    draw.rounded_rectangle(
        [pad, pad, size - pad - 1, size - pad - 1],
        radius=max(2, round(size * 0.22)),
        fill=(22, 22, 24, 255),
        outline=(255, 255, 255, 42),
        width=max(1, round(size / 128)),
    )
    target = int(size * 0.72)
    ratio = target / max(cat.width, cat.height)
    w, h = max(1, round(cat.width * ratio)), max(1, round(cat.height * ratio))
    resized = cat.resize((w, h), Image.Resampling.NEAREST)
    img.alpha_composite(resized, ((size - w) // 2, (size - h) // 2))
    return img


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    BIN_DIR.mkdir(parents=True, exist_ok=True)
    (BIN_DIR / ".keep").write_text("placeholder\n", encoding="utf-8")

    cat = Image.open(CAT_SRC)
    cat.seek(0)
    cat = cat.convert("RGBA")
    bbox = cat.getbbox()
    if bbox:
        cat = cat.crop(bbox)

    png_256 = make_icon(cat, 256)
    png_256.save(ICONS_DIR / "icon.png", format="PNG")

    sizes = [256, 128, 64, 48, 32, 16]
    icons = [make_icon(cat, s) for s in sizes]
    icons[0].save(
        ICONS_DIR / "icon.ico",
        format="ICO",
        sizes=[(s, s) for s in sizes],
        append_images=icons[1:],
    )
    print("Icons generated:", ICONS_DIR / "icon.ico")


if __name__ == "__main__":
    main()
