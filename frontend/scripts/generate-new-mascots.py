#!/usr/bin/env python3
"""Genera las 8 nuevas animaciones pixel art (64x64) del gatito de MonchiHub.

Cada animación reutiliza la silueta canónica y paleta del gatito (`idle_sentado.gif`)
y compone expresiones faciales, patitas, accesorios y efectos pixel art dibujados
a mano en rejilla con alfa binaria (sin antialiasing ni halos), exportando GIFs
transparentes con disposal=2 compatibles con `generate-mascot-sprites.py`.

Nuevas variantes:
  1. camara_digicam.gif     -> Digicam (cámara retro + flash)
  2. editor_claqueta.gif    -> Editor de Vídeos / Monchi Editor (claqueta de cine + REC)
  3. abismo_buzo.gif        -> Abismo (gafas de buceo, snorkel y burbujas)
  4. juegos_mando.gif       -> Juegos (mando retro + victoria con estrella)
  5. songless_cantando.gif  -> Songless (micrófono + ? -> ! + notas musicales)
  6. monchisync_nube.gif    -> MonchiSync / Aplicaciones (portátil subiendo beat a la nube + check)
  7. dj_mesa.gif            -> YT to MP3 / DJ (gafas de sol con brillo + plato DJ + barras)
  8. spedup_turbo.gif       -> Spedup SoundCloud / Contrarreloj (modo turbo >> + líneas de velocidad)
"""
from __future__ import annotations

import importlib.util
import os
from typing import Dict, List, Sequence, Tuple

from PIL import Image

RGBA = Tuple[int, int, int, int]

# Paleta canónica del gatito de MonchiHub + acentos armónicos pixel art
PALETTE: Dict[str, RGBA] = {
    ".": (0, 0, 0, 0),
    "#": (44, 33, 35, 255),      # contorno espresso canónico
    "@": (19, 13, 13, 255),      # negro-marrón profundo (ojos/lentes/gafas)
    "W": (253, 253, 253, 255),   # pelaje blanco puro
    "s": (227, 222, 229, 255),   # sombra lavanda-gris del pelaje
    "p": (184, 138, 137, 255),   # rosa empolvado canónico (orejas/mejillas)
    "P": (236, 146, 158, 255),   # rosa brillante (notas/botones/lengua)
    "r": (214, 108, 118, 255),   # rojo/coral suave (REC / botón / boca)
    "R": (255, 112, 112, 255),   # rojo LED activo
    "d": (34, 34, 40, 255),      # metal/plástico muy oscuro
    "m": (92, 94, 104, 255),     # gris metálico medio
    "l": (168, 170, 178, 255),   # gris plateado claro (digicam/micro)
    "S": (206, 214, 228, 255),   # reflejo metálico / cristal claro
    "c": (125, 211, 252, 255),   # azul cristal / burbuja / gafas buceo
    "C": (186, 230, 253, 255),   # azul cristal brillo
    "b": (56, 140, 198, 255),    # azul oscuro sombra gafas buceo
    "g": (143, 214, 164, 255),   # verde MonchiHub --ok (sync check / botón / !)
    "G": (64, 140, 92, 255),     # verde oscuro sombra
    "y": (246, 211, 101, 255),   # dorado suave / flash / estrella
    "Y": (255, 244, 194, 255),   # amarillo flash brillante
    "v": (198, 182, 224, 255),   # lavanda canónica (notas / pantalla)
    "o": (238, 168, 92, 255),    # naranja snorkel / acento cálido
}

# Reemplaza ojos/boca del gato base sin tocar su contorno ni orejas
EYE_CLEAR_BOX = (18, 26, 42, 32)
MOUTH_CLEAR_BOX = (24, 31, 35, 36)


def load_base_frames() -> List[Image.Image]:
    spec = importlib.util.spec_from_file_location(
        "gen_sprites", "frontend/scripts/generate-mascot-sprites.py"
    )
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    frames, _ = mod.composite_frames("frontend/public/mascot/idle_sentado.gif")
    return frames


def shift_image(im: Image.Image, dx: int = 0, dy: int = 0) -> Image.Image:
    if dx == 0 and dy == 0:
        return im.copy()
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.paste(im, (dx, dy))
    return out


def clear_face(im: Image.Image, eyes: bool = True, mouth: bool = False) -> None:
    """Rellena con blanco canónico los píxeles de ojos o boca para dibujar una nueva expresión."""
    px = im.load()
    white = PALETTE["W"]
    if eyes:
        for y in range(EYE_CLEAR_BOX[1], EYE_CLEAR_BOX[3]):
            for x in range(EYE_CLEAR_BOX[0], EYE_CLEAR_BOX[2]):
                c = px[x, y]
                if c in (PALETTE["#"], PALETTE["@"], PALETTE["s"]):
                    px[x, y] = white
    if mouth:
        for y in range(MOUTH_CLEAR_BOX[1], MOUTH_CLEAR_BOX[3]):
            for x in range(MOUTH_CLEAR_BOX[0], MOUTH_CLEAR_BOX[2]):
                c = px[x, y]
                if c != (0, 0, 0, 0):
                    px[x, y] = white


def stamp_grid(
    im: Image.Image,
    grid: Sequence[str],
    x0: int,
    y0: int,
    scale: int = 1,
    overrides: Dict[str, RGBA] | None = None,
) -> None:
    """Pinta una rejilla ASCII pixel art en (x0, y0) con escala entera (1 o 2)."""
    px = im.load()
    w, h = im.size
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            if ch == "." or ch == " ":
                continue
            col = (overrides or {}).get(ch) or PALETTE[ch]
            if col[3] == 0:
                continue
            for sy in range(scale):
                for sx in range(scale):
                    tx = x0 + gx * scale + sx
                    ty = y0 + gy * scale + sy
                    if 0 <= tx < w and 0 <= ty < h:
                        px[tx, ty] = col


def draw_rect(im: Image.Image, x: int, y: int, rw: int, rh: int, col: RGBA) -> None:
    px = im.load()
    w, h = im.size
    for ty in range(max(0, y), min(h, y + rh)):
        for tx in range(max(0, x), min(w, x + rw)):
            px[tx, ty] = col


# --- Expresiones faciales reutilizables (alineadas al píxel con idle_sentado) ---

def set_eyes_happy(im: Image.Image, dy: int = 0) -> None:
    clear_face(im, eyes=True)
    arc = [
        ".##.",
        "#..#",
    ]
    stamp_grid(im, arc, 19, 29 + dy)
    stamp_grid(im, arc, 35, 29 + dy)


def set_eyes_wink_right(im: Image.Image, dy: int = 0) -> None:
    clear_face(im, eyes=True)
    # Izquierdo abierto brillante, derecho guiñando (>)
    open_eye = [
        ".@@.",
        "@W@@",
        "@@@@",
        ".@@.",
    ]
    wink_eye = [
        "#...",
        ".##.",
        "#...",
    ]
    stamp_grid(im, open_eye, 19, 28 + dy)
    stamp_grid(im, wink_eye, 35, 28 + dy)


def set_eyes_squeeze(im: Image.Image, dy: int = 0) -> None:
    clear_face(im, eyes=True)
    left = [
        "#..",
        ".##",
        "#..",
    ]
    right = [
        "..#",
        "##.",
        "..#",
    ]
    stamp_grid(im, left, 20, 28 + dy)
    stamp_grid(im, right, 35, 28 + dy)


def set_eyes_sparkle(im: Image.Image, dy: int = 0) -> None:
    clear_face(im, eyes=True)
    eye = [
        ".@@@.",
        "@W@@@",
        "@@@@@",
        "@@@W@",
        ".@@@.",
    ]
    stamp_grid(im, eye, 19, 27 + dy)
    stamp_grid(im, eye, 35, 27 + dy)


def set_eyes_focused(im: Image.Image, look_dx: int = 0, look_dy: int = 0) -> None:
    clear_face(im, eyes=True)
    # Cejas sutiles + ojitos redondos sólidos mirando hacia el foco
    stamp_grid(im, ["###."], 19, 26)
    stamp_grid(im, [".###"], 35, 26)
    pupil = [
        "@@@@",
        "@W@@",
        "@@@@",
    ]
    stamp_grid(im, pupil, 19 + look_dx, 28 + look_dy)
    stamp_grid(im, pupil, 35 + look_dx, 28 + look_dy)


def set_eyes_thinking(im: Image.Image) -> None:
    """Ojitos curiosos mirando arriba a la derecha (hacia el ? en Songless)."""
    clear_face(im, eyes=True)
    eye = [
        ".@@@.",
        "@@@W@",
        "@@@@@",
        ".@@@.",
    ]
    stamp_grid(im, eye, 19, 27)
    stamp_grid(im, eye, 35, 27)


def set_mouth_open(im: Image.Image, wide: bool = False, dy: int = 0) -> None:
    clear_face(im, eyes=False, mouth=True)
    if wide:
        mouth = [
            "#######",
            "#rrrrr#",
            ".#PPP#.",
            "..###..",
        ]
        stamp_grid(im, mouth, 25, 31 + dy)
    else:
        mouth = [
            ".###.",
            "#rPr#",
            ".###.",
        ]
        stamp_grid(im, mouth, 26, 32 + dy)


def set_mouth_smile(im: Image.Image, dy: int = 0) -> None:
    clear_face(im, eyes=False, mouth=True)
    mouth = [
        "#...#",
        ".###.",
    ]
    stamp_grid(im, mouth, 26, 32 + dy)


# ==============================================================================
# 1. DIGICAM — El gato haciendo fotos con cámara retro y FLASH
# ==============================================================================
CAMERA_GRID = [
    "....#####.............",
    "...#lllll#............",
    ".####################.",
    "#lSSSSSSSSSSSSSSSSSSl#",
    "#lSmmRRllll######llml#",
    "#lSmmRRlll#dd@@dd#lml#",
    "#lSllllll#d@CSS@@d#ml#",
    "#lSllllll#d@S@@@Sd#ml#",
    "#lSllllll#d@@@@@@d#ml#",
    "#lSlllllll#dd@@dd#lml#",
    "#mlllllllll######llmm#",
    "#mmmmmmmmmmmmmmmmmmmm#",
    ".####################.",
]

PAW_HOLD_L = [
    ".####.",
    "#WWWW#",
    "#WppW#",
    ".####.",
]

FLASH_BIG = [
    "......W......",
    "......Y......",
    "..Y...W...Y..",
    "...Y.YWY.Y...",
    "....YYWYY....",
    "...YWWWWW....",
    "WYWWWWWWWWWYW",
    "...YWWWWW....",
    "....YYWYY....",
    "...Y.YWY.Y...",
    "..Y...W...Y..",
    "......Y......",
    "......W......",
]

FLASH_SMALL = [
    "...W...",
    ".Y.Y.Y.",
    "..YWY..",
    "WYWYWYW",
    "..YWY..",
    ".Y.Y.Y.",
    "...W...",
]

SPARKLE_TINY = [
    ".Y.",
    "YGY",
    ".Y.",
]


def make_camara(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 0, 0, 1, 2, 3, 5, 3, 2, 1]
    durs = [260, 180, 220, 100, 130, 160, 240, 180, 150, 180]

    for idx in range(10):
        f = base[tail_seq[idx]].copy()
        cam_y = 35 if idx in (0, 1, 2, 3, 4, 9) else 39
        if idx == 2:
            set_eyes_wink_right(f)
            cam_y = 34
        elif idx == 3:
            f = shift_image(f, 0, 1)
            set_eyes_happy(f, dy=1)
            set_mouth_open(f, wide=False, dy=1)
            cam_y = 35
        elif idx in (4, 5, 6, 7):
            set_eyes_happy(f)
        elif idx == 8:
            f = base[8].copy()

        led_col = PALETTE["R"] if idx in (1, 2, 3) else PALETTE["r"]
        stamp_grid(f, CAMERA_GRID, 18, cam_y, overrides={"R": led_col})
        stamp_grid(f, PAW_HOLD_L, 14, cam_y + 5)
        stamp_grid(f, PAW_HOLD_L, 38, cam_y + 5)

        if idx == 2:
            draw_rect(f, 22, cam_y - 1, 3, 2, PALETTE["W"])
            draw_rect(f, 22, cam_y - 2, 3, 1, PALETTE["#"])
        elif idx == 3:
            stamp_grid(f, FLASH_BIG, 16, cam_y - 4)
            stamp_grid(f, FLASH_SMALL, 41, 14)
            stamp_grid(f, FLASH_SMALL, 8, 22)
        elif idx == 4:
            stamp_grid(f, FLASH_SMALL, 19, cam_y - 1)
            stamp_grid(f, SPARKLE_TINY, 44, 15, overrides={"G": PALETTE["W"]})
            stamp_grid(f, SPARKLE_TINY, 10, 20, overrides={"G": PALETTE["W"]})
        elif idx in (5, 6):
            sy = 14 if idx == 5 else 12
            stamp_grid(f, SPARKLE_TINY, 47, sy, overrides={"G": PALETTE["W"]})
            stamp_grid(f, SPARKLE_TINY, 10, sy + 5, overrides={"G": PALETTE["W"]})

        frames.append(f)
    return frames, durs


# ==============================================================================
# 2. EDITOR DE VÍDEOS — El gato director con claqueta de cine + REC
# ==============================================================================
CLAPPER_BODY = [
    "##################",
    "#ddWWddWWddWWddWW#",
    "#dWWddWWddWWddWWd#",
    "##################",
    "#dddddddddddddddd#",
    "#ddSSSSddSSSSSSdd#",
    "#dddddddddddddddd#",
    "#ddlllllllddllddd#",
    "#dddddddddddddddd#",
    "##################",
]

CLAPPER_ARM_CLOSED = [
    "##################",
    "#WWddWWddWWddWWdd#",
    "#dWWddWWddWWddWWd#",
]

CLAPPER_ARM_MID = [
    "...........#######",
    "......#####WWddWW#",
    "..####ddWWddWWdd##",
    "##WWddWWddWW###...",
    "#ddWWdd#####......",
    "#######...........",
]

CLAPPER_ARM_OPEN = [
    "..............####",
    "...........###WWd#",
    "........###WWddW##",
    ".....###WWddWW##..",
    "..###WWddWW###....",
    "##WWddWW###.......",
    "#ddWW###..........",
    "#####.............",
]

REC_BADGE = [
    ".##..",
    "#RR#.",
    "#RR#.",
    ".##..",
]


def make_claqueta(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 0, 1, 2, 3, 5, 3, 1]
    durs = [220, 170, 150, 95, 130, 200, 220, 220, 180, 160]

    for idx in range(10):
        f = base[tail_seq[idx]].copy()
        cx, cy = 8, 41

        if idx == 2:
            set_eyes_sparkle(f)
        elif idx == 3:
            f = shift_image(f, 0, 1)
            set_eyes_squeeze(f, dy=1)
            cy += 1
        elif idx in (4, 5, 6, 7):
            set_eyes_happy(f)
            set_mouth_smile(f)

        stamp_grid(f, CLAPPER_BODY, cx, cy)
        if idx in (0, 1, 9):
            stamp_grid(f, CLAPPER_ARM_MID, cx, cy - 5)
        elif idx == 2:
            stamp_grid(f, CLAPPER_ARM_OPEN, cx, cy - 7)
        else:
            stamp_grid(f, CLAPPER_ARM_CLOSED, cx, cy - 3)

        stamp_grid(f, PAW_HOLD_L, cx + 15, cy + 4)

        if idx == 3:
            draw_rect(f, cx + 3, cy - 7, 1, 3, PALETTE["W"])
            draw_rect(f, cx + 9, cy - 8, 1, 3, PALETTE["W"])
            draw_rect(f, cx + 15, cy - 7, 1, 3, PALETTE["W"])
        elif idx == 4:
            draw_rect(f, cx + 2, cy - 9, 1, 2, PALETTE["y"])
            draw_rect(f, cx + 16, cy - 9, 1, 2, PALETTE["y"])

        if idx in (4, 5, 7, 8):
            stamp_grid(f, REC_BADGE, 52, 10)
        elif idx == 6:
            stamp_grid(f, REC_BADGE, 52, 10, overrides={"R": PALETTE["r"]})

        frames.append(f)
    return frames, durs


# ==============================================================================
# 3. ABISMO — El gato buceador con gafas de buceo, snorkel y burbujas
# ==============================================================================
GOGGLES_GRID = [
    "..#######################..",
    ".#mmmmmmmmmmmmmmmmmmmmmmm#.",
    "#m#CCCCCCC#mmmmm#CCCCCCC#m#",
    "#m#CCWWc@c#mmmmm#CCWWc@c#m#",
    "#m#Ccc@@@c#mmmmm#Ccc@@@c#m#",
    "#m#ccc@@@c##mmm##ccc@@@c#m#",
    "#m#bbbcccbb#mmm#bbbcccbb#m#",
    ".#m########m###m########m#.",
    "..#########.....#########..",
]

SNORKEL_GRID = [
    "....###.",
    "...#ooo#",
    "...#oo#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "...#mm#.",
    "..#mmm#.",
    ".#mmm#..",
    "#mmm#...",
    "####....",
]

BUBBLE_SM = [
    ".##.",
    "#CW#",
    "#cC#",
    ".##.",
]

BUBBLE_XS = [
    ".c.",
    "cWc",
    ".c.",
]


def make_buzo(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 3, 5, 3, 2, 1]
    bob_seq = [0, -1, -2, -1, 0, 1, 1, 0]
    durs = [140] * 8

    for idx in range(8):
        dy = bob_seq[idx]
        f = shift_image(base[tail_seq[idx]], 0, dy)

        draw_rect(f, 12, 27 + dy, 4, 3, PALETTE["#"])
        draw_rect(f, 13, 28 + dy, 3, 1, PALETTE["m"])
        draw_rect(f, 43, 27 + dy, 4, 3, PALETTE["#"])
        draw_rect(f, 43, 28 + dy, 3, 1, PALETTE["m"])

        stamp_grid(f, SNORKEL_GRID, 45, 16 + dy)

        goggles = list(GOGGLES_GRID)
        if idx in (2, 3):
            goggles[3] = "#m#CWcc@cc#mmmmm#CWcc@cc#m#"
            goggles[4] = "#m#Ccc@@@c#mmmmm#Ccc@@@c#m#"
            goggles[5] = "#m#ccc@@@c##mmm##ccc@@@c#m#"
        elif idx in (5, 6):
            goggles[3] = "#m#CCW@@cc#mmmmm#CCW@@cc#m#"
            goggles[4] = "#m#Cc@@@cc#mmmmm#Cc@@@cc#m#"
            goggles[5] = "#m#cc@@@cb##mmm##cc@@@cb#m#"
        stamp_grid(f, goggles, 16, 25 + dy)

        b1_y = 14 - (idx * 2) % 14
        b1_x = 50 + (1 if idx % 2 == 0 else 0)
        if b1_y >= 1:
            stamp_grid(f, BUBBLE_SM, b1_x, b1_y)

        b2_y = 15 - ((idx * 2 + 7) % 14)
        b2_x = 55 + (0 if idx % 2 == 0 else -1)
        if b2_y >= 2:
            stamp_grid(f, BUBBLE_XS, b2_x, b2_y)

        b3_y = 22 - ((idx * 2 + 3) % 18)
        b3_x = 7 + (1 if (idx // 2) % 2 == 0 else 0)
        if b3_y >= 2:
            stamp_grid(f, BUBBLE_XS, b3_x, b3_y)

        frames.append(f)
    return frames, durs


# ==============================================================================
# 4. JUEGOS — El gato gamer con mando retro y estrellita de victoria
# ==============================================================================
GAMEPAD_GRID = [
    "...################...",
    "..#dddddddddddddddd#..",
    ".#ddmmdmmmmmmmmdmmdd#.",
    "#ddmm@#mmmmmmmmmmg#dd#",
    "#ddm@@@mmmmmmmmdgg#dd#",
    "#ddmm@#mmmmmmP#mmm#dd#",
    "#ddmmmmmmddmmPPmmm#dd#",
    "#ddddddddddddddddddddd",
    ".#dddd#........#dddd#.",
    "..####..........####..",
]

STAR_GOLD = [
    "....y....",
    "...yYy...",
    "yyyYYYyyy",
    ".yyYYYyy.",
    "..yYYYy..",
    ".yyY.Yyy.",
    ".y.....y.",
]


def make_gamer(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 1, 0, 2, 3, 5, 3, 1]
    durs = [140, 120, 120, 120, 140, 130, 180, 220, 180, 140]

    for idx in range(10):
        f = base[tail_seq[idx]].copy()
        pad_y = 41
        pad_x = 18

        if idx in (0, 1, 2, 3, 4):
            dx = -1 if idx % 2 == 0 else 1
            set_eyes_focused(f, look_dx=dx, look_dy=1)
            pad_y = 41 + (1 if idx % 2 == 1 else 0)
        elif idx == 5:
            f = shift_image(f, 0, -1)
            set_eyes_sparkle(f, dy=-1)
            pad_y = 39
        elif idx in (6, 7, 8):
            dy = -1 if idx == 7 else 0
            f = shift_image(f, 0, dy)
            set_eyes_happy(f, dy=dy)
            set_mouth_open(f, wide=(idx == 7), dy=dy)
            pad_y = 38 + dy

        btn_g = PALETTE["W"] if idx in (1, 3, 5) else PALETTE["g"]
        btn_p = PALETTE["W"] if idx in (2, 4, 5) else PALETTE["P"]
        stamp_grid(f, GAMEPAD_GRID, pad_x, pad_y, overrides={"g": btn_g, "P": btn_p})

        lp_y = pad_y + (2 if idx % 2 == 0 else 3)
        rp_y = pad_y + (3 if idx % 2 == 0 else 2)
        stamp_grid(f, PAW_HOLD_L, pad_x - 3, lp_y)
        stamp_grid(f, PAW_HOLD_L, pad_x + 19, rp_y)

        if idx in (1, 3):
            draw_rect(f, pad_x + 17, pad_y - 2, 2, 2, PALETTE["g"])
        elif idx in (2, 4):
            draw_rect(f, pad_x + 14, pad_y - 2, 2, 2, PALETTE["P"])
        elif idx in (6, 7, 8):
            sy = 2 if idx == 7 else 4
            stamp_grid(f, STAR_GOLD, 25, sy)
            if idx == 7:
                draw_rect(f, 12, 8, 2, 2, PALETTE["y"])
                draw_rect(f, 49, 8, 2, 2, PALETTE["y"])

        frames.append(f)
    return frames, durs


# ==============================================================================
# 5. SONGLESS — El gato adivinando y cantando el temazo con micro (? -> ! + ♪)
# ==============================================================================
MIC_GRID = [
    "..####..",
    ".#lSSl#.",
    "#lSllSl#",
    "#mllllm#",
    ".#mmmm#.",
    "..####..",
    "..#dd#..",
    "..#dd#..",
    "..#dm#..",
    "..#dd#..",
    "..#dd#..",
    "...##...",
]

Q_MARK = [
    ".yyyy.",
    "yy..yy",
    "....yy",
    "..yyy.",
    "..yy..",
    "......",
    "..yy..",
]

BANG_MARK = [
    ".gg.",
    "gWWg",
    "gggg",
    ".gg.",
    "....",
    ".gg.",
    ".gg.",
]

NOTE_SINGLE = [
    "...PPP",
    "...P.P",
    "...P..",
    "...P..",
    ".PPP..",
    "PPPP..",
    ".PP...",
]

NOTE_DOUBLE = [
    "..cccccc",
    "..c....c",
    "..cccccc",
    "..c....c",
    "ccc..ccc",
    "ccc..ccc",
    ".c....c.",
]


def make_cantando(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 1, 0, 1, 2, 3, 5, 1]
    durs = [200, 180, 180, 180, 180, 150, 150, 150, 180, 200]

    for idx in range(10):
        dy = -1 if idx in (5, 7) else 0
        f = shift_image(base[tail_seq[idx]], 0, dy)

        if idx in (0, 1, 2, 3):
            set_eyes_thinking(f)
        elif idx == 4:
            set_eyes_sparkle(f)
            set_mouth_open(f, wide=False)
        elif idx in (5, 6, 7, 8):
            set_eyes_happy(f, dy=dy)
            set_mouth_open(f, wide=(idx in (5, 7)), dy=dy)
        else:
            set_eyes_happy(f)

        mx = 11 if idx < 5 else 13
        my = 39 if idx < 5 else 36 + dy
        stamp_grid(f, MIC_GRID, mx, my)
        stamp_grid(f, PAW_HOLD_L, mx + 2, my + 7)

        if idx in (0, 1, 2, 3):
            qy = 8 - (idx % 2)
            stamp_grid(f, Q_MARK, 50, qy)
            if idx in (1, 2, 3):
                stamp_grid(f, NOTE_SINGLE, 4, 15 - idx)
        elif idx == 4:
            stamp_grid(f, BANG_MARK, 51, 7)
            draw_rect(f, 47, 6, 2, 2, PALETTE["g"])
            draw_rect(f, 57, 6, 2, 2, PALETTE["g"])
        elif idx in (5, 6, 7, 8):
            step = idx - 5
            stamp_grid(f, NOTE_SINGLE, 49, 15 - step * 2)
            stamp_grid(f, NOTE_DOUBLE, 3, 16 - (step % 3) * 2)

        frames.append(f)
    return frames, durs


# ==============================================================================
# 6. MONCHISYNC — Portátil + nube subiendo archivo + check verde ✓
# ==============================================================================
LAPTOP_GRID = [
    "..################..",
    ".#dddddddddddddddd#.",
    ".#dmmvvvvvvvvvvmm#d.",
    ".#dmmvvSSSSvvvvmm#d.",
    ".#dmmvvvvvvvvvvmm#d.",
    ".#dddddddddddddddd#.",
    "####################",
    "#llllllllllllllllll#",
    "#mmmmmmmmmmmmmmmmmm#",
    ".##################.",
]

CLOUD_GRID = [
    "....#####....",
    "..##WWWWW##..",
    ".#WWWWWWWWW#.",
    "#WWWWWWWWWWW#",
    "#sWWWWWWWWWs#",
    ".###########.",
]

UPLOAD_ARROW = [
    "..gg..",
    ".gggg.",
    "ggWWgg",
    "..gg..",
    "..gg..",
]

CHECK_GREEN = [
    "......gg",
    ".....gg.",
    "gg..gg..",
    ".gggg...",
    "..gg....",
]


def make_nube_sync(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 3, 1, 0, 2, 3, 5, 1]
    durs = [150, 140, 140, 140, 160, 160, 200, 240, 200, 180]

    for idx in range(10):
        f = base[tail_seq[idx]].copy()

        if idx in (0, 1, 2, 3):
            set_eyes_focused(f, look_dx=0, look_dy=1)
        elif idx in (4, 5):
            set_eyes_sparkle(f)
        elif idx in (6, 7, 8):
            set_eyes_happy(f)
            set_mouth_smile(f)

        lx, ly = 19, 43
        screen_col = PALETTE["g"] if idx in (6, 7, 8) else PALETTE["v"]
        stamp_grid(f, LAPTOP_GRID, lx, ly, overrides={"v": screen_col})

        lp_y = ly + (3 if idx % 2 == 0 and idx < 5 else 4)
        rp_y = ly + (4 if idx % 2 == 0 and idx < 5 else 3)
        stamp_grid(f, PAW_HOLD_L, lx - 3, lp_y)
        stamp_grid(f, PAW_HOLD_L, lx + 17, rp_y)

        # Nube arriba a la derecha con buen aire respecto a la oreja
        cy = 2 if idx in (4, 5, 6) else 3
        stamp_grid(f, CLOUD_GRID, 48, cy)

        if idx == 1:
            draw_rect(f, 45, 34, 4, 4, PALETTE["#"])
            draw_rect(f, 46, 35, 2, 2, PALETTE["g"])
        elif idx == 2:
            draw_rect(f, 48, 25, 4, 4, PALETTE["#"])
            draw_rect(f, 49, 26, 2, 2, PALETTE["g"])
        elif idx == 3:
            draw_rect(f, 51, 16, 4, 4, PALETTE["#"])
            draw_rect(f, 52, 17, 2, 2, PALETTE["g"])
        elif idx in (4, 5):
            ay = 11 if idx == 4 else 9
            stamp_grid(f, UPLOAD_ARROW, 51, ay)
        elif idx in (6, 7, 8):
            stamp_grid(f, CHECK_GREEN, 51, cy + 7)
            if idx in (6, 7):
                draw_rect(f, 45, 2, 2, 2, PALETTE["g"])
                draw_rect(f, 61, 2, 2, 2, PALETTE["g"])

        frames.append(f)
    return frames, durs


# ==============================================================================
# 7. YT TO MP3 / DJ — Gato DJ con gafas de sol con brillo + plato giratorio + EQ
# ==============================================================================
SHADES_GRID = [
    "#########################",
    "#@@@@@@@@@@###@@@@@@@@@@#",
    "#@@@@@@@@@@#.#@@@@@@@@@@#",
    ".#@@@@@@@@#...#@@@@@@@@#.",
    "..########.....########..",
]

DECK_GRID = [
    "##########################",
    "#dddddddddddddddddddddddd#",
    "#dd####dddddddddd####dddd#",
    "#d#@@@@#ddmmmmdd#@@@@#ddd#",
    "#d#@PP@#ddmmmmdd#@cc@#ddd#",
    "#d#@@@@#dddddddd#@@@@#ddd#",
    "#dd####dddddddddd####dddd#",
    "#dddddddddddddddddddddddd#",
    "##########################",
]


def make_dj_mesa(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [0, 1, 2, 3, 5, 3, 2, 1]
    durs = [125] * 8

    eq_heights = [
        (2, 4, 3, 1),
        (4, 2, 4, 3),
        (3, 5, 2, 4),
        (1, 3, 5, 2),
        (4, 4, 2, 3),
        (2, 5, 4, 1),
        (5, 3, 3, 4),
        (3, 2, 4, 2),
    ]

    for idx in range(8):
        bob = 1 if idx % 2 == 1 else 0
        f = shift_image(base[tail_seq[idx]], 0, bob)

        shades = [list(r) for r in SHADES_GRID]
        glint_x = idx * 4 - 4
        for row_i in (1, 2):
            for offset in (0, 1):
                gx = glint_x + offset - (row_i - 1)
                if 1 <= gx < len(shades[row_i]) - 1 and shades[row_i][gx] == "@":
                    shades[row_i][gx] = "W"
        stamp_grid(f, ["".join(r) for r in shades], 16, 27 + bob)

        dx, dy = 16, 44
        stamp_grid(f, DECK_GRID, dx, dy)

        s_off = [(1, 0), (2, 1), (1, 2), (0, 1)][idx % 4]
        draw_rect(f, dx + 3 + s_off[0], dy + 3 + s_off[1], 1, 1, PALETTE["S"])
        draw_rect(f, dx + 17 + s_off[0], dy + 3 + s_off[1], 1, 1, PALETTE["S"])

        for bi, bh in enumerate(eq_heights[idx]):
            bx = dx + 10 + bi * 2
            col = PALETTE["W"] if bh >= 4 else PALETTE["g"]
            draw_rect(f, bx, dy + 6 - bh, 1, bh, col)

        scratch_dx = -1 if idx % 2 == 0 else 1
        stamp_grid(f, PAW_HOLD_L, dx + 1 + scratch_dx, dy + 1)
        stamp_grid(f, PAW_HOLD_L, dx + 19, dy + 2 - bob)

        ny = 10 - (idx % 4)
        if idx % 4 < 3:
            stamp_grid(f, NOTE_SINGLE, 52, ny, overrides={"P": PALETTE["c"]})

        frames.append(f)
    return frames, durs


# ==============================================================================
# 8. SPEDUP TURBO — Gato a toda velocidad >> (para Spedup SoundCloud & Contrarreloj)
# ==============================================================================
FAST_FORWARD = [
    "WW....WW....",
    ".WW....WW...",
    "..WW....WW..",
    "...WW....WW.",
    "..WW....WW..",
    ".WW....WW...",
    "WW....WW....",
]


def make_turbo(base: List[Image.Image]) -> Tuple[List[Image.Image], List[int]]:
    frames: List[Image.Image] = []
    tail_seq = [1, 2, 3, 5, 3, 2]
    durs = [68] * 6

    for idx in range(6):
        vx = 2 + (1 if idx % 2 == 0 else 0)
        vy = -1 if idx % 2 == 1 else 0
        f = shift_image(base[tail_seq[idx]], vx, vy)

        set_eyes_sparkle(f, dy=vy)
        set_mouth_open(f, wide=(idx % 2 == 0), dy=vy)

        lines = [
            (2, 18, 10),
            (1, 27, 13),
            (3, 39, 11),
            (2, 49, 12),
        ]
        for li, (lx0, ly, length) in enumerate(lines):
            shift = ((idx * 5 + li * 3) % 9)
            tx = max(0, lx0 - shift + 5)
            col = PALETTE["W"] if (li + idx) % 2 == 0 else PALETTE["l"]
            draw_rect(f, tx, ly, length, 2, col)

        ff_x = 2 + (idx % 3)
        ff_col = PALETTE["y"] if idx % 2 == 0 else PALETTE["W"]
        stamp_grid(f, FAST_FORWARD, ff_x, 4, overrides={"W": ff_col})

        if idx % 2 == 0:
            draw_rect(f, 54, 15, 2, 2, PALETTE["y"])
            draw_rect(f, 57, 29, 2, 2, PALETTE["W"])
        else:
            draw_rect(f, 56, 20, 2, 2, PALETTE["W"])
            draw_rect(f, 53, 35, 2, 2, PALETTE["y"])

        frames.append(f)
    return frames, durs


def save_transparent_gif(
    frames: List[Image.Image], durations: List[int], out_path: str
) -> None:
    """Guarda un GIF animado con transparencia binaria y disposal=2 (sin ghosting)."""
    # Construir paleta global fija a partir de todos los colores presentes en los frames
    # Índice 0 reservado para transparencia (magenta puro que nunca usamos en arte)
    used_rgb: List[Tuple[int, int, int]] = []
    seen = set()
    for fr in frames:
        for r, g, b, a in fr.getdata():
            if a >= 128:
                rgb = (r, g, b)
                if rgb not in seen:
                    seen.add(rgb)
                    used_rgb.append(rgb)

    assert len(used_rgb) <= 255, f"Demasiados colores ({len(used_rgb)}) para GIF"
    trans_rgb = (0, 255, 0)  # igual que los GIF originales de MonchiHub
    pal_flat: List[int] = list(trans_rgb)
    for rgb in used_rgb:
        pal_flat.extend(rgb)
    pal_flat.extend([0] * (768 - len(pal_flat)))

    rgb_to_idx = {rgb: i + 1 for i, rgb in enumerate(used_rgb)}
    pal_frames: List[Image.Image] = []

    for fr in frames:
        p_img = Image.new("P", fr.size, 0)
        p_img.putpalette(pal_flat)
        src = fr.load()
        dst = p_img.load()
        w, h = fr.size
        for y in range(h):
            for x in range(w):
                r, g, b, a = src[x, y]
                dst[x, y] = 0 if a < 128 else rgb_to_idx[(r, g, b)]
        pal_frames.append(p_img)

    pal_frames[0].save(
        out_path,
        save_all=True,
        append_images=pal_frames[1:],
        duration=durations,
        loop=0,
        transparency=0,
        disposal=2,
        optimize=False,
    )


def main() -> None:
    base = load_base_frames()
    out_dir = "frontend/public/mascot"
    os.makedirs(out_dir, exist_ok=True)

    generators = [
        ("camara_digicam.gif", make_camara),
        ("editor_claqueta.gif", make_claqueta),
        ("abismo_buzo.gif", make_buzo),
        ("juegos_mando.gif", make_gamer),
        ("songless_cantando.gif", make_cantando),
        ("monchisync_nube.gif", make_nube_sync),
        ("dj_mesa.gif", make_dj_mesa),
        ("spedup_turbo.gif", make_turbo),
    ]

    for filename, fn in generators:
        frames, durs = fn(base)
        out_path = os.path.join(out_dir, filename)
        save_transparent_gif(frames, durs, out_path)
        size = os.path.getsize(out_path)
        print(f"OK {filename:26s} {len(frames):2d} frames  {sum(durs):4d} ms  {size:6d} bytes")


if __name__ == "__main__":
    main()
