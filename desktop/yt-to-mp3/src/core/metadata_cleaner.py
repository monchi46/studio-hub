"""
Limpieza automática de títulos, artistas y etiquetas ID3/MP4/FLAC.

Elimina el "texto basura" habitual de YouTube ((Official Video), [HQ], (Lyrics)...),
separa correctamente Artista / Título y conserva intactas las versiones útiles para DJ
como (Extended Mix), (Original Mix), (Radio Edit), (VIP), (feat. X) o (Remix).
Las carátulas embebidas (APIC / covr / FLAC picture) nunca se tocan.
"""
from __future__ import annotations

from pathlib import Path
import re
from typing import Callable

from mutagen import File as MutagenFile


# Marcadores internos que añadimos a los nombres de archivo en staging:
#   "Artista - Título [sp-<track_id>-<duracion_seg>].mp3" o "... [sc-<id>].mp3"
SPOTDL_MARKER_RE = re.compile(r"\s*\[sp-([A-Za-z0-9]{0,36})-(\d+(?:\.\d+)?)\]\s*$")
SC_MARKER_RE = re.compile(r"\s*\[sc-[^\]]+\]\s*$")

# Palabras clave que, dentro de paréntesis/corchetes, indican texto basura.
_JUNK_KEYWORDS = [
    r"official\s*(music\s*)?video",
    r"official\s*(hd\s*)?audio",
    r"official\s*lyrics?(\s*video)?",
    r"official\s*visuali[sz]er",
    r"official\s*clip",
    r"official\s*performance\s*video",
    r"official",
    r"lyrics?(\s*video)?",
    r"lyric\s*visuali[sz]er",
    r"visuali[sz]er",
    r"music\s*video",
    r"video\s*clip",
    r"videoclip(\s*oficial)?",
    r"video\s*oficial",
    r"audio\s*oficial",
    r"(con\s*)?letra",
    r"audio",
    r"video",
    r"hq",
    r"hd",
    r"4k",
    r"8k",
    r"\d{3,4}p",
    r"m/?v",
    r"free\s*(download|dl)",
    r"out\s*now",
    r"premiere",
    r"explicit",
    r"color\s*coded(\s*lyrics)?",
    r"full\s*(song|track)",
    r"high\s*quality",
]
_JUNK_GROUP_RE = re.compile(
    r"\s*[\(\[\{]\s*(?:" + "|".join(_JUNK_KEYWORDS) + r")\s*[\)\]\}]",
    re.IGNORECASE,
)

# Sufijos sueltos (sin paréntesis) al final del título: "- Official Video", "| Lyrics"...
_TRAILING_JUNK_RE = re.compile(
    r"\s*(?:[-–—|:/]\s*)?(?:official\s*(?:music\s*|hd\s*|lyric\s*)?(?:video|audio|visuali[sz]er|clip)"
    r"|lyric\s*video|lyrics|music\s*video|video\s*oficial|audio\s*oficial|videoclip(?:\s*oficial)?"
    r"|\bhq\b|\bhd\b|\b4k\b)\s*$",
    re.IGNORECASE,
)

# Coletillas típicas de canales de YouTube en el campo artista
_ARTIST_CHANNEL_RE = re.compile(r"\s*(?:-\s*Topic|VEVO|Official(?:\s*Channel)?)\s*$", re.IGNORECASE)

_MULTI_SPACE_RE = re.compile(r"\s{2,}")
_EMPTY_BRACKETS_RE = re.compile(r"[\(\[\{]\s*[\)\]\}]")
_EDGE_SEPARATORS = " -–—|:/·•,_"

UNKNOWN_ARTIST = "Unknown Artist"


def strip_spotdl_marker(text: str) -> str:
    """Quita el marcador interno [sp-<id>-<dur>] o [sc-<id>] de un nombre de archivo o título."""
    cleaned = SPOTDL_MARKER_RE.sub("", text or "")
    cleaned = SC_MARKER_RE.sub("", cleaned)
    return cleaned.strip()


def parse_spotdl_marker(stem: str) -> tuple[str, int] | None:
    """Devuelve (spotify_track_id, duracion_oficial_seg) si el nombre lleva marcador."""
    m = SPOTDL_MARKER_RE.search(stem or "")
    if not m:
        return None
    tid = m.group(1).strip()
    if not tid:
        return None
    return tid, int(round(float(m.group(2))))


def _tidy(text: str) -> str:
    text = _EMPTY_BRACKETS_RE.sub("", text)
    text = _MULTI_SPACE_RE.sub(" ", text)
    return text.strip(_EDGE_SEPARATORS + "\t")


def clean_title(raw_title: str) -> str:
    """Elimina sufijos basura de YouTube preservando versiones DJ (Extended Mix, Remix, feat...)."""
    original = (raw_title or "").strip()
    if not original:
        return original
    text = strip_spotdl_marker(original).replace("\u200b", "").replace("_", " ")
    text = re.sub(r"\s+", " ", text)
    prev = None
    # Repetir hasta estabilizar: "(Official Video) [HQ]" -> elimina ambos
    while prev != text:
        prev = text
        text = _JUNK_GROUP_RE.sub("", text)
        text = _TRAILING_JUNK_RE.sub("", text)
        text = _tidy(text)
    return text or original


def clean_artist(raw_artist: str) -> str:
    text = strip_spotdl_marker((raw_artist or "").strip())
    text = _ARTIST_CHANNEL_RE.sub("", text)
    text = _tidy(text)
    return text or (raw_artist or "").strip() or UNKNOWN_ARTIST


def clean_artist_title(artist: str, title: str) -> tuple[str, str]:
    """
    Limpia y separa Artista / Título.
      - "Unknown Artist" + "Bicep - Glue (Official Video)"  -> ("Bicep", "Glue")
      - "Bicep" + "Bicep - Glue [HQ]"                       -> ("Bicep", "Glue")
    """
    artist_c = clean_artist(artist) if artist else UNKNOWN_ARTIST
    title_c = clean_title(title)

    if " - " in title_c:
        left, right = (p.strip() for p in title_c.split(" - ", 1))
        if left and right:
            unknown = artist_c.strip().lower() in ("", UNKNOWN_ARTIST.lower(), "unknown", "various artists")
            same_artist = left.lower() == artist_c.lower() or left.lower() in artist_c.lower()
            if unknown or same_artist:
                if unknown:
                    artist_c = clean_artist(left)
                title_c = clean_title(right)
    return artist_c or UNKNOWN_ARTIST, title_c or (title or "Untitled")


def clean_file_tags(file_path: Path, log_callback: Callable[[str], None] | None = None) -> bool:
    """
    Reescribe las etiquetas Título / Artista del archivo ya limpias (MP3, M4A, FLAC...).
    No toca la carátula ni el resto de frames. Devuelve True si hubo cambios.
    """
    try:
        meta = MutagenFile(file_path, easy=True)
    except Exception:
        return False
    if meta is None or meta.tags is None:
        return False
    try:
        cur_title = str((meta.get("title") or [""])[0])
        cur_artist = str((meta.get("artist") or [""])[0])
    except Exception:
        return False
    if not cur_title:
        return False
    new_artist, new_title = clean_artist_title(cur_artist or UNKNOWN_ARTIST, cur_title)
    changed = False
    if new_title and new_title != cur_title:
        meta["title"] = [new_title]
        changed = True
    if new_artist and new_artist != UNKNOWN_ARTIST and new_artist != cur_artist:
        meta["artist"] = [new_artist]
        changed = True
    if changed:
        try:
            meta.save()
            if log_callback:
                log_callback(f"  Metadatos limpiados: '{cur_artist} - {cur_title}' -> '{new_artist} - {new_title}'")
        except Exception:
            return False
    return changed
