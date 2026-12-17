"""
Genera icono + imágenes estéticas del instalador y compila YT to MP3 (--onedir)
en dist/YTtoMP3/YTtoMP3.exe listo para Inno Setup (installer/YTtoMP3.iss).
"""
from __future__ import annotations

from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
import urllib.request

ROOT = Path(__file__).resolve().parent
ASSETS_DIR = ROOT / "assets"
ICON_PATH = ASSETS_DIR / "gato.ico"  # nombre nuevo: rompe la caché de iconos de Windows
WIZARD_BANNER = ASSETS_DIR / "wizard_banner.bmp"
WIZARD_SMALL = ASSETS_DIR / "wizard_small.bmp"
BIN_DIR = ROOT / "bin"
MODELS_DIR = ROOT / "models"

# Beat This! (CPJKU, MIT) final0 en ONNX: no va en el repo (83 MB), se
# descarga al compilar desde la conversión comunitaria y se verifica por
# SHA-256 (hashes de la tarjeta del modelo). Si la descarga falla, la app
# se compila igual y analiza con rbxport como antes.
_BEAT_MODELS = {
    "beat_this_final0.onnx": "a7e2c68b27f9db6a73416017f784ea8551a01373f4955a98db018827760c4a14",
    "logmel.onnx": "f5afa499f5a42b05ea89a214561170cd4b76f92d67d3227f7c9833e8d79bbb43",
}
_BEAT_BASE = "https://huggingface.co/nilsbc/beat-this-onnx/resolve/main/"


def download_beat_models() -> bool:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    ok = True
    for name, sha in _BEAT_MODELS.items():
        dest = MODELS_DIR / name
        if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == sha:
            continue
        for attempt in range(1, 4):
            try:
                print(f"Descargando modelo {name} (intento {attempt}/3)")
                req = urllib.request.Request(_BEAT_BASE + name, headers={"User-Agent": "YTtoMP3-build"})
                with urllib.request.urlopen(req, timeout=120) as resp, open(dest, "wb") as fh:
                    shutil.copyfileobj(resp, fh)
                if hashlib.sha256(dest.read_bytes()).hexdigest() == sha:
                    break
                print(f"Hash no coincide en {name}, reintentando")
                dest.unlink(missing_ok=True)
            except Exception as exc:
                print(f"Fallo descargando {name}: {exc}")
                dest.unlink(missing_ok=True)
        else:
            ok = False
    if not ok:
        print("AVISO: sin modelo Beat This!, la app analizará solo con rbxport")
    return ok



def generate_branding_assets() -> None:
    from PIL import Image, ImageDraw

    ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    # 1) Icono .ico: el gatito exacto de MonchiHub (idle_sentado, sin redibujar),
    #    primer fotograma del GIF del repo, escalado pixel-perfect (NEAREST)
    #    sobre fondo oscuro redondeado.
    cat_src = ROOT / "web" / "mascot" / "idle_sentado.gif"
    cat = Image.open(cat_src)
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
        # Gato al ~72% del icono, múltiplo entero si cabe para no deformar píxeles
        target = int(size * 0.72)
        scale = max(1, target // max(cat.width, cat.height))
        w, h = cat.width * scale, cat.height * scale
        if w > target or h > target:  # iconos pequeños: ajuste directo
            ratio = target / max(cat.width, cat.height)
            w, h = max(1, round(cat.width * ratio)), max(1, round(cat.height * ratio))
            resized = cat.resize((w, h), Image.Resampling.NEAREST)
        else:
            resized = cat.resize((w, h), Image.Resampling.NEAREST)
        img.alpha_composite(resized, ((size - w) // 2, (size - h) // 2))
        return img

    icon_sizes = [256, 128, 64, 48, 32, 16]
    icons = [make_icon(sz) for sz in icon_sizes]
    img = icons[0]
    img.save(
        ICON_PATH,
        format="ICO",
        sizes=[(sz, sz) for sz in icon_sizes],
        append_images=icons[1:],
    )
    img.save(ASSETS_DIR / "gato.png", format="PNG")

    # 2) Banner lateral del Wizard Inno Setup (164x314, BMP 24-bit): gatito
    bw, bh = 164, 314
    banner = Image.new("RGB", (bw, bh), (10, 10, 11))
    bd = ImageDraw.Draw(banner)
    for y in range(bh):
        t = y / max(1, bh - 1)
        v = int(10 + 12 * t)
        bd.line([(0, y), (bw, y)], fill=(v, v, v + 2))
    banner_cat = cat.resize((cat.width * 3, cat.height * 3), Image.Resampling.NEAREST)
    banner.paste(banner_cat, ((bw - banner_cat.width) // 2, 96), banner_cat)
    bd.line([(bw - 1, 0), (bw - 1, bh)], fill=(44, 44, 48))
    banner.save(WIZARD_BANNER, format="BMP")

    # 3) Icono superior del Wizard Inno Setup (55x55, BMP 24-bit)
    small = Image.new("RGB", (55, 55), (22, 22, 24))
    small_icon = img.resize((47, 47), Image.Resampling.LANCZOS)
    small.paste(small_icon, (4, 4), small_icon)
    small.save(WIZARD_SMALL, format="BMP")


def main() -> None:
    generate_branding_assets()
    has_beat_models = download_beat_models()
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
        "--add-data",
        f"{ICON_PATH}{sep}assets",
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
        "--collect-all",
        "onnxruntime",
        "--collect-all",
        "numpy",
        "--hidden-import",
        "webview",
        str(ROOT / "main.py"),
    ]
    if has_beat_models:
        cmd[cmd.index(str(ROOT / "main.py")):cmd.index(str(ROOT / "main.py"))] = [
            "--add-data", f"{MODELS_DIR}{sep}models",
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
