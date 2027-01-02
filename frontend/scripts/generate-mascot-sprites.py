#!/usr/bin/env python3
"""Genera sprite sheets PNG + manifest.json desde los GIF de la mascota.

Uso (desde la raíz del repo, requiere Pillow):
    python3 frontend/scripts/generate-mascot-sprites.py
    python3 frontend/scripts/generate-mascot-sprites.py --src <dir-gif> --out <dir-salida>

Cada sheet es una tira horizontal de frames 64x64 (frame i en x=i*64).
Las duraciones por frame quedan en manifest.json y deben copiarse a
frontend/src/apps/visuals/mascotSprites.ts si cambian los GIF.

Composición GIF: los frames son parciales con disposal=2 (restaurar a
transparente). Pillow, al convertir el frame completo, deja residuos del
frame anterior fuera del rectángulo del frame; por eso aquí se compone a
mano: se limpia el rectángulo anterior si disposal=2, se restaura la
copia si disposal=3 y se reemplaza el rectángulo del frame actual.
Verificado píxel a píxel contra `ffmpeg -vsync 0` para los 11 GIF.
"""
import argparse
import json
import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit("Falta Pillow: pip install Pillow")

# id de variante (CatMascot) -> nombre de archivo GIF sin extensión
MASCOT_FILES = [
    ("idle", "idle_sentado"),
    ("cascos", "cascos_musica"),
    ("ovillo", "ovillo_lana"),
    ("vinilo", "oliendo_vinilo"),
    ("vueltas", "dando_vueltas"),
    ("mosca", "persiguiendo_mosca"),
    ("cansado", "tirado_cansado"),
    ("loading", "meme_dando_vueltas"),
    ("lengua", "meme_lengua"),
    ("error", "meme_muyapenado"),
    ("sorprendido", "meme_sorprendido"),
    ("picaro", "meme_picaro"),
    ("la_roca", "meme_la_roca"),
    ("lagrima", "meme_lagrima_dramatica"),
    ("llorando", "meme_llorando_triste"),
    ("feliz_caotico", "meme_feliz_caotico"),
    ("taladro", "meme_taladro"),
    ("camara", "camara_digicam"),
    ("claqueta", "editor_claqueta"),
    ("buzo", "abismo_buzo"),
    ("gamer", "juegos_mando"),
    ("cantando", "songless_cantando"),
    ("nube_sync", "monchisync_nube"),
    ("dj_mesa", "dj_mesa"),
    ("turbo", "spedup_turbo"),
]


def composite_frames(path):
    """Devuelve (frames RGBA completos, duraciones ms) componiendo el GIF."""
    im = Image.open(path)
    width, height = im.size
    canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    prev_bbox = None
    prev_disposal = 0
    snapshot = None
    frames, durations = [], []
    index = 0
    while True:
        try:
            im.seek(index)
        except EOFError:
            break
        if prev_disposal == 2 and prev_bbox:
            canvas.paste((0, 0, 0, 0), prev_bbox)
        elif prev_disposal == 3 and snapshot is not None:
            canvas = snapshot.copy()
        snapshot = canvas.copy()
        bbox = im.tile[0][1] if im.tile else (0, 0, width, height)
        tile = im.convert("RGBA").crop(bbox)
        canvas.paste(tile, bbox[:2])  # reemplazar la región, sin mezclar alfa
        frame = canvas.copy()
        # Limpiar el RGB bajo alfa 0 (el GIF trae verde transparente) para
        # que no aparezcan flecos de color al escalar en canvas.
        px = frame.load()
        for y in range(height):
            for x in range(width):
                if px[x, y][3] == 0:
                    px[x, y] = (0, 0, 0, 0)
        frames.append(frame)
        durations.append(int(im.info.get("duration") or 100))
        prev_bbox = bbox
        prev_disposal = getattr(im, "disposal_method", 0) or 0
        index += 1
    return frames, durations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--src", default="frontend/public/mascot")
    parser.add_argument("--out", default="frontend/public/mascot/sprites")
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    manifest = {}
    for variant, name in MASCOT_FILES:
        frames, durations = composite_frames(os.path.join(args.src, f"{name}.gif"))
        width, height = frames[0].size
        sheet = Image.new("RGBA", (width * len(frames), height), (0, 0, 0, 0))
        for i, frame in enumerate(frames):
            sheet.paste(frame, (i * width, 0))
        sheet_path = os.path.join(args.out, f"{name}.png")
        sheet.save(sheet_path, optimize=True)
        manifest[variant] = {
            "file": name,
            "sheet": f"{name}.png",
            "frameWidth": width,
            "frameHeight": height,
            "frameCount": len(frames),
            "durationsMs": durations,
            "totalMs": sum(durations),
            "sheetBytes": os.path.getsize(sheet_path),
        }
        print(variant, name, len(frames), "frames", sum(durations), "ms",
              manifest[variant]["sheetBytes"], "bytes")
    with open(os.path.join(args.out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print("total", sum(v["sheetBytes"] for v in manifest.values()), "bytes")


if __name__ == "__main__":
    main()
