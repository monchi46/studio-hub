"""Extracción de título limpio, BPM y Key desde tags de FL Studio y nombre de archivo."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re

from mutagen import File as MutagenFile

_KEY_RE = re.compile(
    r"(?:^|[\s_\-\[\(])([A-G](?:#|b)?\s?(?:maj|min|m|minor|major)?)(?=$|[\s_\-\]\)\.])",
    re.IGNORECASE,
)
_BPM_RE = re.compile(r"(?:^|[\s_\-\[\(])(\d{2,3})(?:\s?bpm)?(?=$|[\s_\-\]\)\.])", re.IGNORECASE)
_VER_RE = re.compile(r"[\s_\-]+(?:v\d+|final\d*|mix\d*|master\d*|bounce\d*|\(\d+\))$", re.IGNORECASE)


@dataclass
class BeatMeta:
    title: str
    normalized_key: str
    bpm: int | None
    musical_key: str
    duration_sec: float
    size_bytes: int


def normalize_track_name(name: str) -> str:
    """Normaliza un título para detectar si el beat ya existe en el proyecto (v2/v3)."""
    s = name.strip()
    s = _VER_RE.sub("", s)
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    return s


def _parse_key_token(raw: str) -> str:
    t = raw.strip().replace(" ", "")
    if not t:
        return ""
    note = t[0].upper()
    rest = t[1:]
    acc = ""
    if rest.startswith(("#", "b", "B")):
        acc = "#" if rest[0] == "#" else "b"
        rest = rest[1:]
    low = rest.lower()
    if low in ("m", "min", "minor"):
        return f"{note}{acc}m"
    if low in ("", "maj", "major"):
        # Evitar falsos positivos con letras sueltas como "A" en "A mi manera"
        if low == "" and not acc:
            return ""
        return f"{note}{acc}"
    return ""


def extract_beat_meta(file_path: Path) -> BeatMeta:
    stem = file_path.stem.strip()
    size_bytes = file_path.stat().st_size if file_path.is_file() else 0
    bpm: int | None = None
    musical_key = ""
    duration_sec = 0.0
    title = stem

    # 1. Tags embebidos (FL Studio suele escribir TBPM en MP3/WAV)
    try:
        mf = MutagenFile(file_path, easy=True)
        if mf is not None:
            if getattr(mf, "info", None):
                duration_sec = round(float(getattr(mf.info, "length", 0.0) or 0.0), 1)
            tags = getattr(mf, "tags", None) or {}
            raw_bpm = tags.get("bpm") or tags.get("tbpm")
            if raw_bpm:
                try:
                    val = int(round(float(str(raw_bpm[0]).strip())))
                    if 55 <= val <= 230:
                        bpm = val
                except (TypeError, ValueError):
                    pass
            raw_key = tags.get("initialkey") or tags.get("key")
            if raw_key:
                k = _parse_key_token(str(raw_key[0]))
                if k:
                    musical_key = k
    except Exception:
        pass

    # 2. Pistas del nombre de archivo (ej. "mango 150 Am.wav" o "beat_142bpm_Fm")
    if bpm is None:
        for m in _BPM_RE.finditer(stem):
            val = int(m.group(1))
            if 60 <= val <= 220:
                bpm = val
                break

    if not musical_key:
        for m in _KEY_RE.finditer(stem):
            k = _parse_key_token(m.group(1))
            if k:
                musical_key = k
                break

    clean_title = re.sub(r"[_]+", " ", title).strip() or stem
    return BeatMeta(
        title=clean_title[:160],
        normalized_key=normalize_track_name(clean_title),
        bpm=bpm,
        musical_key=musical_key,
        duration_sec=duration_sec,
        size_bytes=size_bytes,
    )
