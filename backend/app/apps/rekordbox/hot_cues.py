"""
Gestor de Hot Cues para Pioneer DJ / Rekordbox.

Incluye:
- Detección automática de Hot Cues con librosa (CUE A = primer beat real / inicio percusión;
  CUE B / C = primer drop y cambios principales de energía).
- Lectura y escritura nativa en archivos binarios Rekordbox ANLZ0000.DAT (PCOB) y
  ANLZ0000.EXT (PCO2) mediante rbox, más actualización de rekordbox.xml (POSITION_MARK).
- Control estricto de sobrescritura (desactivado por defecto para proteger cues previos).
- Escaneo de pistas desde un USB Pioneer conectado (export.pdb) o desde una carpeta local.
- Generación de envolvente de forma de onda para el editor visual manual.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
import json
from pathlib import Path
from typing import Any
import xml.etree.ElementTree as ET

import librosa
import numpy as np
import rbox
from rbox import _rbox
from rbox.anlz import Anlz, BeatGrid, CueList, ExtendedCue, ExtendedCueList
from rbox.devlib import DeviceLibrary
from scipy.signal import butter, sosfiltfilt

from app.apps.rekordbox.analyzer import (
    detect_codec_padding_ms,
    estimate_beatgrid,
    estimate_beatgrid_rekordbox,
)

DATA_DIR = Path("/tmp/studio_hub_rekordbox_data")
SUPPORTED_EXTENSIONS = {".mp3", ".wav", ".flac", ".aiff", ".aif", ".m4a"}


AnlzCue = _rbox.AnlzCue

LOCAL_HOTCUES_FILE = DATA_DIR / "local_hotcues.json"

# Paleta Pioneer DJ por slot (1=A .. 8=H)
HOTCUE_SLOT_COLORS: dict[int, tuple[str, str, int, tuple[int, int, int]]] = {
    1: ("A", "#10B981", 0x16, (40, 226, 20)),    # Verde (Cue A)
    2: ("B", "#F59E0B", 0x2D, (255, 140, 0)),    # Naranja (Cue B)
    3: ("C", "#EF4444", 0x01, (230, 30, 50)),    # Rojo (Cue C)
    4: ("D", "#38BDF8", 0x39, (48, 120, 255)),   # Azul (Cue D)
    5: ("E", "#34D399", 0x1A, (52, 211, 153)),   # Esmeralda (Cue E)
    6: ("F", "#EC4899", 0x3E, (236, 72, 153)),   # Rosa/Magenta (Cue F)
    7: ("G", "#22D3EE", 0x25, (34, 211, 238)),   # Cian (Cue G)
    8: ("H", "#A78BFA", 0x32, (167, 139, 250)),  # Violeta (Cue H)
}


@dataclass
class HotCuePoint:
    slot: int       # 1=A, 2=B, 3=C, 4=D (1..8 soportado)
    time_ms: int
    label: str = ""

    @property
    def letter(self) -> str:
        if self.slot in HOTCUE_SLOT_COLORS:
            return HOTCUE_SLOT_COLORS[self.slot][0]
        return chr(ord("A") + max(0, self.slot - 1))

    @property
    def hex_color(self) -> str:
        return HOTCUE_SLOT_COLORS.get(self.slot, ("?", "#38BDF8", 0x39, (48, 120, 255)))[1]

    @property
    def rgb(self) -> tuple[int, int, int]:
        return HOTCUE_SLOT_COLORS.get(self.slot, ("?", "#38BDF8", 0x39, (48, 120, 255)))[3]

    @property
    def color_index(self) -> int:
        return HOTCUE_SLOT_COLORS.get(self.slot, ("?", "#38BDF8", 0x39, (48, 120, 255)))[2]


def format_ms(ms: int) -> str:
    ms = max(0, int(ms))
    total_sec = ms // 1000
    rem_ms = (ms % 1000) // 10
    mins = total_sec // 60
    secs = total_sec % 60
    return f"{mins:02d}:{secs:02d}.{rem_ms:02d}"


# =============================================================================
# DETECCIÓN AUTOMÁTICA DE HOT CUES (LIBROSA + TRANSIENT SNAP ±50ms + MP3 OFFSET)
# =============================================================================
def _lowpass_sub150(y: np.ndarray, sr: int) -> np.ndarray:
    """Filtra por debajo de 150 Hz para aislar el impacto del bombo (kick)."""
    try:
        sos = butter(4, 150.0, btype="low", fs=sr, output="sos")
        return sosfiltfilt(sos, y).astype(np.float32)
    except Exception:
        return y


def _detect_mp3_padding_ms(file_path: Path, y: np.ndarray, sr: int) -> int:
    """
    Detecta el padding de silencio inicial (~20-50 ms) típico de codificadores MP3
    (LAME / FFmpeg) para compensar el desfase al exportar a Rekordbox.
    """
    if file_path.suffix.lower() != ".mp3":
        return 0
    # 1. Intentar leer encoder delay exacto si mutagen lo expone (info.encoder_delay)
    try:
        from mutagen.mp3 import MP3
        mp3_info = getattr(MP3(file_path), "info", None)
        enc_delay = int(getattr(mp3_info, "encoder_delay", 0) or 0)
        enc_sr = int(getattr(mp3_info, "sample_rate", 44100) or 44100)
        if 0 < enc_delay <= 4096:
            return int(round((enc_delay / enc_sr) * 1000.0))
    except Exception:
        pass
    # 2. Medir silencio inicial real (< -58 dB) en los primeros 80 ms
    max_samples = min(len(y), int(0.080 * sr))
    if max_samples <= 0:
        return 0
    peak = float(np.max(np.abs(y))) or 1.0
    thresh = peak * 0.0012  # ~ -58 dB
    active = np.flatnonzero(np.abs(y[:max_samples]) > thresh)
    if len(active) > 0:
        lead_ms = int(round((int(active[0]) / float(sr)) * 1000.0))
        if 10 <= lead_ms <= 60:
            return lead_ms
    return 0


def _snap_to_transient_ms(
    y: np.ndarray,
    y_low: np.ndarray,
    sr: int,
    cand_ms: int,
    window_ms: int = 50,
    duration_ms: int = 0,
) -> int:
    """
    Ajusta un punto candidato al inicio exacto del transiente de bombo (<150 Hz)
    y cruce por cero en una ventana estrecha de ±window_ms alrededor de cand_ms.
    """
    n = len(y_low)
    if n < 64:
        return max(0, cand_ms)
    center = int(round((cand_ms / 1000.0) * sr))
    half = int(round((window_ms / 1000.0) * sr))
    lo = max(0, center - half)
    hi = min(n, center + half)
    if hi - lo < 16:
        return max(0, cand_ms)

    seg_low = np.abs(y_low[lo:hi])
    local_peak = float(np.max(seg_low))
    if local_peak <= 1e-6:
        return max(0, cand_ms)

    # Inicio del ataque del bombo: primer punto en la ventana que supera el 22% del pico local
    onset_rel = np.flatnonzero(seg_low >= 0.22 * local_peak)
    if len(onset_rel) == 0:
        return max(0, cand_ms)
    idx = lo + int(onset_rel[0])

    # Retroceder hasta el cruce por cero inmediatamente anterior en la señal original/grave
    search_back = max(lo, idx - int(0.006 * sr))
    for j in range(idx, search_back, -1):
        if y[j] * y[j - 1] <= 0.0:
            idx = j
            break

    snapped_ms = int(round((idx / float(sr)) * 1000.0))
    if duration_ms > 0:
        snapped_ms = max(0, min(duration_ms - 50, snapped_ms))
    return max(0, snapped_ms)


def detect_auto_hot_cues(
    file_path: Path,
    bpm_min: float = 85.0,
    bpm_max: float = 175.0,
    quantize_to_beat: bool = True,
) -> dict[str, Any]:
    """
    Fase 4 (Arquitectura Rekordbox):
    Calcula Beatgrid con el pipeline de 4 fases (44100 Hz, 30-150 Hz, 200 desplazamientos,
    backtrack al ataque y novedad espectral de 4 compases) y recorre la canción compás a compás
    (1.1) evaluando RMS de graves y agudos para colocar CUE A, B y C estrictamente en líneas rojas.
    """
    sr_target = 44100
    y, sr = librosa.load(str(file_path), sr=sr_target, mono=True)
    if len(y) < sr_target:
        y = np.pad(y, (0, sr_target - len(y)))

    duration_ms = max(1000, int(round(len(y) * 1000.0 / sr)))
    pad_ms = detect_codec_padding_ms(file_path, y, sr)
    bpm, first_beat_ms = estimate_beatgrid_rekordbox(
        y, sr=sr, bpm_min=bpm_min, bpm_max=bpm_max, codec_pad_ms=pad_ms
    )
    beat_period_ms = 60000.0 / max(40.0, bpm)
    bar_period_ms = 4.0 * beat_period_ms

    # Separar señal grave (<150 Hz) y medios/agudos (>150 Hz) para RMS por compás
    y_low = _lowpass_sub150(y, sr)
    y_high = y - y_low

    # Construir lista exacta de inicios de compás (1.1) desde first_beat_ms hasta el final
    bar_times_ms: list[int] = []
    cur_ms = float(first_beat_ms)
    while cur_ms < duration_ms - 100:
        bar_times_ms.append(int(round(cur_ms)))
        cur_ms += bar_period_ms
    if not bar_times_ms:
        bar_times_ms = [max(0, min(duration_ms - 50, first_beat_ms))]

    n_bars = len(bar_times_ms)
    bar_low_rms = np.zeros(n_bars, dtype=np.float32)
    bar_high_rms = np.zeros(n_bars, dtype=np.float32)
    bar_samples = max(1, int(round((bar_period_ms / 1000.0) * sr)))
    for i, b_ms in enumerate(bar_times_ms):
        s0 = max(0, int(round((b_ms / 1000.0) * sr)))
        s1 = min(len(y), s0 + bar_samples)
        if s1 > s0:
            bar_low_rms[i] = float(np.sqrt(np.mean(y_low[s0:s1] ** 2)))
            bar_high_rms[i] = float(np.sqrt(np.mean(y_high[s0:s1] ** 2)))

    low_ref = float(np.percentile(bar_low_rms, 75)) if n_bars > 0 else 1.0
    if low_ref <= 1e-6:
        low_ref = float(np.max(bar_low_rms) or 1.0)
    high_ref = float(np.percentile(bar_high_rms, 75)) if n_bars > 0 else 1.0
    if high_ref <= 1e-6:
        high_ref = float(np.max(bar_high_rms) or 1.0)

    bar_total = 0.65 * (bar_low_rms / (low_ref + 1e-9)) + 0.35 * (bar_high_rms / (high_ref + 1e-9))
    peak_tot = float(np.max(bar_total)) if n_bars > 0 else 1.0
    if peak_tot > 1e-9:
        bar_total = bar_total / peak_tot

    # --- CUE A (Mix-In): Primer inicio de compás (1.1) donde entran los bombos principales ---
    cue_a_idx = 0
    max_intro_bars = max(1, n_bars // 2)
    for i in range(max_intro_bars):
        if bar_low_rms[i] >= 0.35 * low_ref:
            cue_a_idx = i
            break
    cue_a_ms = bar_times_ms[cue_a_idx]
    cues: list[HotCuePoint] = [HotCuePoint(slot=1, time_ms=cue_a_ms, label="1st Beat")]

    # --- CUE B / C (Drops y transiciones de frase en compases 1.1) ---
    if n_bars >= 4 and duration_ms >= 12000:
        min_gap_bars = max(2, int(round(min(6000.0, duration_ms * 0.22) / bar_period_ms)))
        win_bars = min(4, max(1, n_bars // 4))
        jump_scores: list[tuple[int, float]] = []
        for i in range(cue_a_idx + min_gap_bars, max(cue_a_idx + min_gap_bars + 1, n_bars - 1)):
            b0 = max(0, i - win_bars)
            a1 = min(n_bars, i + win_bars)
            before = float(np.mean(bar_total[b0:i])) if i > b0 else 0.0
            after = float(np.mean(bar_total[i:a1])) if a1 > i else 0.0
            delta = (after - before) * (0.5 + after)
            if after >= 0.40 and delta > 0.08:
                jump_scores.append((i, delta))

        if jump_scores:
            best_i, _ = max(jump_scores, key=lambda x: x[1])
            cue_b_ms = bar_times_ms[best_i]
            if cue_b_ms - cue_a_ms >= 3500:
                cues.append(HotCuePoint(slot=2, time_ms=cue_b_ms, label="Drop"))

                if n_bars >= 16 and duration_ms >= 45000:
                    far_jumps = [
                        (idx, sc) for idx, sc in jump_scores
                        if abs(idx - best_i) >= 8
                    ]
                    if far_jumps:
                        sec_i, sec_sc = max(far_jumps, key=lambda x: x[1])
                        if sec_sc >= 0.08:
                            cue_c_ms = bar_times_ms[sec_i]
                            if cue_c_ms > cue_b_ms:
                                cues.append(HotCuePoint(slot=3, time_ms=cue_c_ms, label="Drop 2"))
                            elif cue_c_ms > cue_a_ms + 3500:
                                cues[1] = HotCuePoint(slot=2, time_ms=cue_c_ms, label="Drop 1")
                                cues.append(HotCuePoint(slot=3, time_ms=cue_b_ms, label="Drop 2"))

    return {
        "cues": cues,
        "bpm": round(bpm, 2),
        "first_beat_ms": first_beat_ms,
        "duration_ms": duration_ms,
        "mp3_padding_ms": pad_ms,
    }


# =============================================================================
# LECTURA / ESCRITURA EN ARCHIVOS ANLZ DE REKORDBOX (DAT + EXT) Y XML
# =============================================================================
def read_anlz_hot_cues(anlz_dir: Path) -> list[HotCuePoint]:
    """Lee los Hot Cues guardados en ANLZ0000.EXT (preferido) o ANLZ0000.DAT."""
    if not anlz_dir.exists():
        return []

    ext_path = anlz_dir / "ANLZ0000.EXT"
    if ext_path.exists():
        try:
            ext = Anlz.load(ext_path)
            ext_cues = ext.get_extended_hot_cues()
            if ext_cues and ext_cues.cues:
                result = [
                    HotCuePoint(
                        slot=int(c.hot_cue),
                        time_ms=int(c.time),
                        label=str(c.comment or "").strip(),
                    )
                    for c in ext_cues.cues
                    if int(c.hot_cue) > 0
                ]
                return sorted(result, key=lambda x: x.slot)
        except Exception:
            pass

    dat_path = anlz_dir / "ANLZ0000.DAT"
    if dat_path.exists():
        try:
            dat = Anlz.load(dat_path)
            dat_cues = dat.get_hot_cues()
            if dat_cues and dat_cues.cues:
                result = [
                    HotCuePoint(slot=int(c.hot_cue), time_ms=int(c.time), label="")
                    for c in dat_cues.cues
                    if int(c.hot_cue) > 0
                ]
                return sorted(result, key=lambda x: x.slot)
        except Exception:
            pass

    return []


def build_bidirectional_beat_grid(
    bpm: float,
    first_beat_ms: int,
    duration_ms: int,
) -> BeatGrid:
    """
    Construye un BeatGrid completo hacia atrás (desde t>=0) y hacia adelante hasta duration_ms
    anclado exactamente en first_beat_ms (beat_number=1 donde n % 4 == 0).
    """
    from rbox.anlz import Beat

    safe_bpm = max(30.0, float(bpm))
    tempo100 = int(round(safe_bpm * 100.0))
    period_ms = 60000.0 / safe_bpm
    end_ms = max(int(duration_ms), int(first_beat_ms) + 1000)

    n_start = -int(first_beat_ms // period_ms)
    n_end = int((end_ms - first_beat_ms) // period_ms) + 1
    beats: list[Beat] = []
    for n in range(n_start, n_end + 1):
        t_ms = int(round(first_beat_ms + n * period_ms))
        if t_ms < 0:
            continue
        if t_ms > end_ms:
            break
        beat_num = (n % 4) + 1
        beats.append(Beat(beat_num, tempo100, t_ms))

    if not beats:
        return BeatGrid.new_static_bpm(safe_bpm, max(0, int(first_beat_ms)), end_ms)
    return BeatGrid(beats, 0x80000)


def write_anlz_hot_cues(
    anlz_dir: Path,
    cues: list[HotCuePoint],
    pioneer_rel_path: str | None = None,
    bpm: float = 120.0,
    first_beat_ms: int | None = None,
    duration_ms: int = 180000,
    update_beatgrid: bool = False,
) -> None:
    """
    Escribe los Hot Cues en ANLZ0000.DAT (PCOB) y ANLZ0000.EXT (PCO2) manteniendo
    formas de onda intactas y actualizando el BeatGrid si se solicita.
    """
    anlz_dir.mkdir(parents=True, exist_ok=True)
    clean_cues = sorted(
        {c.slot: c for c in cues if 1 <= c.slot <= 8 and c.time_ms >= 0}.values(),
        key=lambda x: x.slot,
    )
    fb_val = int(first_beat_ms) if first_beat_ms is not None else 0

    dat_path = anlz_dir / "ANLZ0000.DAT"
    if dat_path.exists():
        dat = Anlz.load(dat_path)
        if update_beatgrid and first_beat_ms is not None and bpm > 20.0:
            dat.set_beat_grid(build_bidirectional_beat_grid(float(bpm), fb_val, max(duration_ms, 1000)))
    elif pioneer_rel_path:
        dat = Anlz.new_dat(dat_path)
        dat.set_path(pioneer_rel_path)
        dat.set_beat_grid(build_bidirectional_beat_grid(float(bpm), fb_val, max(duration_ms, 1000)))
    else:
        dat = None

    if dat is not None:
        if clean_cues:
            pcob_cues = [
                AnlzCue(
                    hot_cue=c.slot,
                    status=4,  # enabled
                    order_first=0xFFFF,
                    order_last=0xFFFF,
                    cue_type=1,  # single cue
                    time=int(c.time_ms),
                    loop_time=0xFFFFFFFF,
                    header_size=0x1C,
                    u4=0,
                    u5=0,
                    u6=0,
                    u7=0,
                )
                for c in clean_cues
            ]
            dat.set_hot_cues(CueList(1, pcob_cues, 0))
        else:
            dat.remove_hot_cues()
        dat.dump()

    ext_path = anlz_dir / "ANLZ0000.EXT"
    if ext_path.exists():
        ext = Anlz.load(ext_path)
    elif pioneer_rel_path:
        ext = Anlz.new_ext(ext_path)
        ext.set_path(pioneer_rel_path)
    else:
        ext = None

    if ext is not None:
        if clean_cues:
            pco2_cues = [
                ExtendedCue(
                    hot_cue=c.slot,
                    cue_type=1,
                    time=int(c.time_ms),
                    loop_time=0xFFFFFFFF,
                    color=0,
                    loop_numerator=0,
                    loop_denominator=0,
                    comment=c.label[:32],
                    hot_cue_color_index=c.color_index,
                    hot_cue_color_red=c.rgb[0],
                    hot_cue_color_green=c.rgb[1],
                    hot_cue_color_blue=c.rgb[2],
                    header_size=0x10,
                    u3=0,
                    u4=0,
                    u5=0,
                    comment_trailing_nuls=1,
                    trailing_data=b"",
                )
                for c in clean_cues
            ]
            ext.set_extended_hot_cues(ExtendedCueList(1, pco2_cues))
        else:
            ext.remove_extended_hot_cues()
        ext.dump()


def apply_hot_cues_with_overwrite(
    anlz_dir: Path,
    new_cues: list[HotCuePoint],
    overwrite: bool = False,
    pioneer_rel_path: str | None = None,
    bpm: float = 120.0,
    first_beat_ms: int = 0,
    duration_ms: int = 180000,
    update_beatgrid: bool = False,
) -> bool:
    """
    Aplica nuevos Hot Cues respetando el control de sobrescritura:
      - overwrite=False: solo escribe si la canción no tiene ningún Hot Cue previo.
      - overwrite=True: reemplaza los Hot Cues anteriores por los nuevos.
    Devuelve True si se escribió/actualizó, False si se protegió por tener cues previos.
    """
    if not overwrite:
        existing = read_anlz_hot_cues(anlz_dir)
        if existing:
            return False
    write_anlz_hot_cues(
        anlz_dir=anlz_dir,
        cues=new_cues,
        pioneer_rel_path=pioneer_rel_path,
        bpm=bpm,
        first_beat_ms=first_beat_ms,
        duration_ms=duration_ms,
        update_beatgrid=update_beatgrid,
    )
    return True


def update_xml_position_marks(
    xml_path: Path,
    track_rel_path: str,
    cues: list[HotCuePoint],
) -> bool:
    """Actualiza las etiquetas <POSITION_MARK> de un track concreto en rekordbox.xml si existe."""
    if not xml_path.exists():
        return False
    try:
        tree = ET.parse(xml_path)
        root = tree.getroot()
    except Exception:
        return False

    from urllib.parse import quote
    encoded_tail = "/".join(quote(seg, safe="") for seg in track_rel_path.split("/") if seg)
    updated = False
    for track_el in root.findall(".//COLLECTION/TRACK"):
        loc = track_el.attrib.get("Location", "")
        if loc.endswith("/" + encoded_tail) or loc.endswith(track_rel_path):
            # Eliminar POSITION_MARK existentes de Hot Cue (Num >= 0)
            for pm in list(track_el.findall("POSITION_MARK")):
                try:
                    if int(pm.attrib.get("Num", "-1")) >= 0:
                        track_el.remove(pm)
                except ValueError:
                    pass
            for c in sorted(cues, key=lambda x: x.slot):
                r, g, b = c.rgb
                ET.SubElement(
                    track_el,
                    "POSITION_MARK",
                    Name=c.label or f"Cue {c.letter}",
                    Type="0",
                    Start=f"{c.time_ms / 1000.0:.3f}",
                    Num=str(c.slot - 1),  # rekordbox.xml usa índice 0=A, 1=B, 2=C...
                    Red=str(r),
                    Green=str(g),
                    Blue=str(b),
                )
            updated = True
    if updated:
        ET.indent(tree, space="  ")
        tree.write(xml_path, encoding="utf-8", xml_declaration=True)
    return updated


# =============================================================================
# ALMACÉN LOCAL DE HOT CUES PARA CARPETAS (NO USB)
# =============================================================================
def _load_local_store(store_path: Path = LOCAL_HOTCUES_FILE) -> dict[str, list[dict[str, Any]]]:
    if store_path.exists():
        try:
            return json.loads(store_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def _save_local_store(data: dict[str, list[dict[str, Any]]], store_path: Path = LOCAL_HOTCUES_FILE) -> None:
    store_path.parent.mkdir(parents=True, exist_ok=True)
    store_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def read_local_hot_cues(file_path: Path, store_path: Path = LOCAL_HOTCUES_FILE) -> list[HotCuePoint]:
    data = _load_local_store(store_path)
    raw = data.get(str(file_path.resolve())) or []
    return sorted(
        [HotCuePoint(slot=int(c["slot"]), time_ms=int(c["time_ms"]), label=str(c.get("label", ""))) for c in raw],
        key=lambda x: x.slot,
    )


def save_local_hot_cues(
    file_path: Path,
    cues: list[HotCuePoint],
    overwrite: bool = False,
    store_path: Path = LOCAL_HOTCUES_FILE,
) -> bool:
    data = _load_local_store(store_path)
    key = str(file_path.resolve())
    if not overwrite and data.get(key):
        return False
    data[key] = [asdict(c) for c in sorted(cues, key=lambda x: x.slot)]
    _save_local_store(data, store_path)
    return True


# =============================================================================
# ESCANEO DE PISTAS EN USB PIONEER O CARPETA LOCAL
# =============================================================================
def scan_usb_tracks(usb_root: Path) -> list[dict[str, Any]]:
    """
    Lee PIONEER/rekordbox/export.pdb del USB y devuelve la lista de pistas con su playlist,
    ruta de audio real, carpeta ANLZ y Hot Cues actuales.
    """
    rekordbox_dir = usb_root / "PIONEER" / "rekordbox"
    pdb_path = rekordbox_dir / "export.pdb"
    if not pdb_path.exists():
        return []

    dev = DeviceLibrary(rekordbox_dir)
    artists_by_id = {a.id: a.name for a in dev.get_artists()}
    contents_by_id = {c.id: c for c in dev.get_contents()}
    playlists = [p for p in dev.get_playlists() if dev.is_playlist(p.id)]

    # Mapear content_id -> nombre(s) de playlist
    pl_names_by_cid: dict[int, list[str]] = {}
    for pl in playlists:
        try:
            for c in dev.get_playlist_contents(pl.id):
                pl_names_by_cid.setdefault(c.id, []).append(pl.name)
        except Exception:
            pass

    tracks: list[dict[str, Any]] = []
    for cid, c in contents_by_id.items():
        rel_audio = str(c.path or "")
        audio_path = usb_root / rel_audio.lstrip("/")
        anlz_rel = str(c.analysis_path or "")
        if anlz_rel:
            anlz_dir = usb_root / Path(anlz_rel.lstrip("/")).parent
        else:
            anlz_dir = usb_root / rbox.anlz_dir_usb(rel_audio).lstrip("/")

        cues = read_anlz_hot_cues(anlz_dir)
        artist_name = artists_by_id.get(c.artist_id, "Unknown Artist")
        pl_label = ", ".join(pl_names_by_cid.get(cid, [])) or "Colección USB"
        tracks.append({
            "source_type": "usb",
            "usb_root": usb_root,
            "audio_path": audio_path,
            "anlz_dir": anlz_dir,
            "pioneer_rel_path": rel_audio,
            "title": str(c.title or audio_path.stem),
            "artist": str(artist_name),
            "playlist": pl_label,
            "bpm": round(float(c.bpmx100 or 12000) / 100.0, 2),
            "duration_sec": int(c.length or 0),
            "cues": cues,
        })
    return tracks


def scan_local_folder_tracks(folder: Path) -> list[dict[str, Any]]:
    """Escanea una carpeta local y devuelve sus pistas de audio con sus Hot Cues guardados."""
    if not folder.exists() or not folder.is_dir():
        return []
    files = sorted(
        p for p in folder.rglob("*")
        if p.is_file() and p.suffix.lower() in SUPPORTED_EXTENSIONS and p.stat().st_size > 0
    )
    tracks: list[dict[str, Any]] = []
    for p in files:
        cues = read_local_hot_cues(p)
        stem = p.stem
        if " - " in stem:
            artist, title = (x.strip() for x in stem.split(" - ", 1))
        else:
            artist, title = "Local", stem
        tracks.append({
            "source_type": "local",
            "usb_root": None,
            "audio_path": p,
            "anlz_dir": None,
            "pioneer_rel_path": None,
            "title": title,
            "artist": artist,
            "playlist": p.parent.name,
            "bpm": 0.0,
            "duration_sec": 0,
            "cues": cues,
        })
    return tracks


# =============================================================================
# FORMA DE ONDA PARA EL EDITOR VISUAL MANUAL
# =============================================================================
def compute_editor_waveform(
    file_path: Path,
    n_bins: int = 4000,
    bpm_min: float = 75.0,
    bpm_max: float = 155.0,
) -> dict[str, Any]:
    """
    Calcula envolventes (low, mid, high, total) a alta resolución y el beatgrid (bpm, first_beat_ms)
    para dibujar la forma de onda estilo Rekordbox en el editor manual de Hot Cues.
    """
    sr_target = 22050
    hop = 147
    y, sr = librosa.load(str(file_path), sr=sr_target, mono=True)
    if len(y) < sr_target // 2:
        y = np.pad(y, (0, sr_target - len(y)))
    duration_ms = max(1000, int(round(len(y) * 1000.0 / sr)))
    spec = np.abs(librosa.stft(y, n_fft=512, hop_length=hop, center=True))
    try:
        y_44k, sr_44k = librosa.load(str(file_path), sr=44100, mono=True)
        pad_ms = detect_codec_padding_ms(file_path, y_44k, sr_44k)
        bpm, first_beat_ms = estimate_beatgrid_rekordbox(
            y_44k, sr=sr_44k, bpm_min=bpm_min, bpm_max=bpm_max, codec_pad_ms=pad_ms
        )
    except Exception:
        bpm, first_beat_ms = estimate_beatgrid(spec, sr, hop, bpm_min=bpm_min, bpm_max=bpm_max)

    low = np.mean(spec[1:7, :], axis=0)
    mid = np.mean(spec[7:58, :], axis=0)
    high = np.mean(spec[58:, :], axis=0)
    total = 0.50 * low + 0.35 * mid + 0.15 * high

    def _bin(arr: np.ndarray) -> np.ndarray:
        ref = float(np.percentile(arr, 98)) if len(arr) else 1.0
        norm = np.clip(arr / (ref if ref > 1e-9 else 1.0), 0.0, 1.0)
        idx = np.linspace(0, len(norm), n_bins + 1, dtype=np.int64)
        out = np.empty(n_bins, dtype=np.float32)
        for i in range(n_bins):
            a, b = int(idx[i]), int(idx[i + 1])
            if b <= a:
                b = min(len(norm), a + 1)
            out[i] = float(np.max(norm[a:b]))
        return out

    return {
        "duration_ms": duration_ms,
        "bpm": round(bpm, 2),
        "first_beat_ms": int(first_beat_ms),
        "low": _bin(low),
        "mid": _bin(mid),
        "high": _bin(high),
        "total": _bin(total),
    }
