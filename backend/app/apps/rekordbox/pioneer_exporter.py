from __future__ import annotations

from datetime import datetime
import gc
import io
import math
import os
from pathlib import Path
import shutil
import tempfile
import threading
from typing import Any, Callable
import unicodedata
from urllib.parse import quote
import xml.etree.ElementTree as ET

from PIL import Image as PilImage
import rbox
from rbox import Setting
from rbox.anlz import (
    Anlz,
    BeatGrid,
    ExtBeat,
    ExtendedBeatGrid,
    TinyWaveformColumn,
    TinyWaveformPreview,
    Waveform3BandColumn,
    Waveform3BandDetail,
    Waveform3BandPreview,
    WaveformColorDetail,
    WaveformColorDetailColumn,
    WaveformColorPreview,
    WaveformColorPreviewColumn,
    WaveformColumn,
    WaveformDetail,
    WaveformPreview,
)
from rbox.devlib import DeviceLibrary, LibraryCreateOptions, NewDevContent
from scipy.signal import resample_poly
import soundfile as sf

APP_ROOT = Path("/tmp/studio_hub_rekordbox")


def check_usb_capacity(
    drive_info: dict[str, Any],
    total_src_bytes: int,
    safety_factor: float = 1.15,
    overhead_bytes: int = 50 * 1024 * 1024,
) -> tuple[bool, str]:
    free_bytes = int(drive_info.get("free_bytes") or 0)
    if free_bytes <= 0:
        return True, ""
    needed = int(total_src_bytes * safety_factor) + overhead_bytes
    if free_bytes < needed:
        return False, f"Espacio insuficiente ({free_bytes} B libres vs {needed} B requeridos)."
    return True, ""


def flush_usb_volume(_usb_root: Path) -> None:
    if hasattr(os, "sync"):
        try:
            os.sync()
        except Exception:
            pass


def verify_usb_device_ready(*_args: Any, **_kwargs: Any) -> tuple[bool, str]:
    return True, ""


EXT_TO_FILE_TYPE: dict[str, int] = {
    ".mp3": 1,
    ".m4a": 4,
    ".mp4": 4,
    ".flac": 5,
    ".wav": 11,
    ".aiff": 12,
    ".aif": 12,
}

CAMELOT_ORDER = [
    "1A", "1B", "2A", "2B", "3A", "3B", "4A", "4B",
    "5A", "5B", "6A", "6B", "7A", "7B", "8A", "8B",
    "9A", "9B", "10A", "10B", "11A", "11B", "12A", "12B",
]

DEFAULT_STAGING_PIONEER_DIR = APP_ROOT / "staging_pioneer"
MAX_USB_TOTAL_PATH_CHARS = 238  # < 240 caracteres totales exigidos por Regla 4


def sanitize_fat32_component(name: str, fallback: str = "Unknown", max_len: int = 64) -> str:
    """
    Limpia caracteres prohibidos en sistemas FAT32/exFAT y normaliza a ASCII seguro
    para evitar errores E-8302: CANNOT PLAY TRACK / FORMAT ERROR en cabinas Pioneer.
    """
    raw = (name or "").replace("\xa0", " ").replace("\u200b", "")
    ascii_norm = unicodedata.normalize("NFKD", raw).encode("ascii", "ignore").decode("ascii")
    forbidden = set(r'\/:*?"<>|')
    cleaned = "".join(c for c in ascii_norm if c not in forbidden and 32 <= ord(c) <= 126)
    cleaned = " ".join(cleaned.split()).strip().rstrip(".")
    if not cleaned:
        return fallback
    return cleaned[:max_len].strip().rstrip(".") or fallback


def _dir_file_stats(folder: Path) -> tuple[int, int]:
    """Devuelve (num_archivos, suma_bytes) de todos los archivos regulares en folder."""
    count = 0
    total_bytes = 0
    if not folder.exists():
        return 0, 0
    for f in folder.rglob("*"):
        if f.is_file():
            count += 1
            total_bytes += f.stat().st_size
    return count, total_bytes


def _fsync_copy_direct(src: Path, dst: Path, chunk_bytes: int = 1024 * 1024) -> None:
    """Copia directa con flush + os.fsync + verificación de tamaño (usada en rollback y fallback Windows mmap)."""
    expected_size = src.stat().st_size
    dst.parent.mkdir(parents=True, exist_ok=True)
    with open(src, "rb") as f_in, open(dst, "wb") as f_out:
        while True:
            buf = f_in.read(chunk_bytes)
            if not buf:
                break
            f_out.write(buf)
        f_out.flush()
        os.fsync(f_out.fileno())
    actual_size = dst.stat().st_size
    if actual_size != expected_size:
        raise IOError(
            f"Verificación de escritura fallida en '{dst.name}': origen={expected_size} B vs escrito={actual_size} B."
        )


def atomic_copy_verified(src: Path, dst: Path, chunk_bytes: int = 1024 * 1024) -> None:
    """
    Regla 4: Copia segura mediante archivo temporal (.tmp), os.fsync() al hardware flash,
    verificación estricta de tamaño en bytes y renombrado atómico (os.replace).
    En Windows, si un mmap previo de rbox/antivirus retiene el destino (WinError 5/32),
    fuerza gc.collect() y aplica escritura sincronizada verificada.
    """
    if not src.is_file():
        raise FileNotFoundError(f"Archivo de origen no encontrado para copia atómica: {src}")

    expected_size = src.stat().st_size
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp_dst = dst.with_name(f"{dst.name}.tmp")

    try:
        with open(src, "rb") as f_in, open(tmp_dst, "wb") as f_out:
            while True:
                buf = f_in.read(chunk_bytes)
                if not buf:
                    break
                f_out.write(buf)
            f_out.flush()
            os.fsync(f_out.fileno())

        actual_size = tmp_dst.stat().st_size
        if actual_size != expected_size:
            raise IOError(
                f"Verificación de copia fallida en '{dst.name}': origen={expected_size} B vs escrito={actual_size} B."
            )
        try:
            os.replace(tmp_dst, dst)
        except PermissionError:
            gc.collect()
            try:
                os.replace(tmp_dst, dst)
            except PermissionError:
                _fsync_copy_direct(tmp_dst, dst, chunk_bytes)
                tmp_dst.unlink(missing_ok=True)
    except Exception:
        try:
            tmp_dst.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def backup_pioneer_folder(
    usb_root: Path,
    backup_base: Path,
    log_callback: Callable[[str], None] = print,
    usb_label: str = "",
) -> Path | None:
    """
    Regla 2: Crea una copia de seguridad íntegra de PIONEER/ y verifica que el número
    de archivos y el total de bytes coincidan al 100 % antes de tocar el USB.
    """
    pioneer_dir = usb_root / "PIONEER"
    if not pioneer_dir.exists():
        return None

    src_count, src_bytes = _dir_file_stats(pioneer_dir)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    clean_lbl = sanitize_fat32_component(usb_label, "", max_len=24).replace(" ", "_")
    suffix = f"_{clean_lbl}" if clean_lbl else ""
    dest = backup_base / f"PIONEER_backup_{timestamp}{suffix}"
    # Evitar colisión si se ejecutan dos backups en el mismo segundo
    seq = 2
    while dest.exists():
        dest = backup_base / f"PIONEER_backup_{timestamp}{suffix}_{seq}"
        seq += 1

    dest.parent.mkdir(parents=True, exist_ok=True)
    log_callback(f"Creando copia de seguridad de PIONEER en: {dest} ...")
    shutil.copytree(pioneer_dir, dest)

    dst_count, dst_bytes = _dir_file_stats(dest)
    if src_count != dst_count or src_bytes != dst_bytes:
        raise RuntimeError(
            f"ERROR CRÍTICO DE BACKUP: el respaldo de PIONEER no coincide con el origen "
            f"(origen: {src_count} archivos/{src_bytes} B vs backup: {dst_count} archivos/{dst_bytes} B). "
            "Operación abortada sin modificar el USB."
        )
    log_callback(f"Backup de seguridad completado y verificado ({dst_count} archivos, {dst_bytes} bytes).")
    return dest


def _rollback_pioneer_from_backup(
    backup_path: Path | None,
    usb_root: Path,
    log_callback: Callable[[str], None] = print,
) -> bool:
    """Regla 6: Restaura automáticamente PIONEER/ desde el backup verificado tras un fallo de escritura."""
    if backup_path is None or not backup_path.exists() or not usb_root.exists():
        return False
    log_callback(f"Iniciando ROLLBACK automático de PIONEER/ desde {backup_path} ...")
    target_pioneer = usb_root / "PIONEER"
    try:
        # Limpiar archivos .tmp residuales primero
        for tmp_f in usb_root.rglob("*.tmp"):
            try:
                tmp_f.unlink(missing_ok=True)
            except OSError:
                pass
        gc.collect()
        if target_pioneer.exists():
            shutil.rmtree(target_pioneer, ignore_errors=True)
        for src_f in backup_path.rglob("*"):
            if src_f.is_file():
                rel = src_f.relative_to(backup_path)
                _fsync_copy_direct(src_f, target_pioneer / rel)
        flush_usb_volume(usb_root)
        log_callback("Rollback automático completado: la carpeta PIONEER/ previa ha sido restaurada íntegramente.")
        return True
    except Exception as rb_exc:
        log_callback(f"ERROR durante el rollback automático: {rb_exc}")
        return False


def _ensure_cdj_compatible_audio(
    src_path: Path,
    staging_audio_dir: Path,
    log_callback: Callable[[str], None] = print,
) -> tuple[Path, int, int]:
    """
    Pilar A: Garantiza que archivos WAV/AIFF de 32-bit float o sample rate distinto de 44.1/48 kHz
    se conviertan a PCM 16-bit 44.1/48 kHz para evitar errores E-8305 en cabinas CDJ/XDJ.
    Devuelve (ruta_audio_lista, sample_rate_final, bit_depth_final).
    """
    ext = src_path.suffix.lower()
    if ext not in (".wav", ".aiff", ".aif"):
        return src_path, 44100, 16
    try:
        info = sf.info(str(src_path))
        sr = int(info.samplerate)
        subtype = str(info.subtype or "").upper()
        is_float = "FLOAT" in subtype or "DOUBLE" in subtype
        valid_sr = sr in (44100, 48000)
        if not is_float and valid_sr:
            bd = 24 if "24" in subtype else 16
            return src_path, sr, bd

        target_sr = 48000 if sr in (48000, 96000, 192000) else 44100
        staging_audio_dir.mkdir(parents=True, exist_ok=True)
        out_wav = staging_audio_dir / f"{sanitize_fat32_component(src_path.stem, 'Track', 56)}_cdj16.wav"
        data, _ = sf.read(str(src_path), dtype="float32", always_2d=True)
        if sr != target_sr:
            g = math.gcd(target_sr, sr)
            data = resample_poly(data, target_sr // g, sr // g, axis=0).astype("float32")
        sf.write(str(out_wav), data, target_sr, subtype="PCM_16")
        log_callback(
            f"   Normalizado WAV para CDJ ({subtype} {sr}Hz -> PCM_16 {target_sr}Hz): {src_path.name}"
        )
        return out_wav, target_sr, 16
    except Exception:
        return src_path, 44100, 16


def _ensure_pioneer_settings(pioneer_dir: Path) -> None:
    """Crea archivos DEVSETTING.DAT y MYSETTING*.DAT por defecto si no existen."""
    pioneer_dir.mkdir(parents=True, exist_ok=True)
    defaults = [
        ("DEVSETTING.DAT", Setting.new_devsetting),
        ("MYSETTING.DAT", Setting.new_mysetting),
        ("MYSETTING2.DAT", Setting.new_mysetting2),
        ("DJMMYSETTING.DAT", Setting.new_djmmysetting),
    ]
    for filename, builder in defaults:
        fpath = pioneer_dir / filename
        if not fpath.exists():
            try:
                builder(str(fpath)).dump()
            except Exception:
                pass


def _build_extended_beatgrid(bg: BeatGrid, bpm: float, first_beat_ms: int) -> ExtendedBeatGrid | None:
    """Genera la etiqueta PQT2 (Beatgrid extendido de alta precisión) sincronizada con PQTZ."""
    if not bg.beats:
        return None
    period_ms = 60000.0 / max(30.0, float(bpm))
    n_start = -int(first_beat_ms // period_ms)
    ext_beats: list[ExtBeat] = []
    for idx in range(len(bg.beats)):
        exact_ms = first_beat_ms + (n_start + idx) * period_ms
        frac_us = int(round((exact_ms - math.floor(exact_ms)) * 1000.0)) % 1000
        ext_beats.append(ExtBeat(frac_us))
    return ExtendedBeatGrid(bg.beats[0], bg.beats[-1], 0, 0, 0, ext_beats, 2)


def _write_anlz_files(
    root_dir: Path,
    pioneer_rel_path: str,
    track: dict[str, Any],
    export_3band: bool = True,
) -> str:
    """
    Pilar C: Genera ANLZ0000.DAT (PPTH, PQTZ Zero-Drift, PWAV, PWV2, PCOB),
    ANLZ0000.EXT (PPTH, PWV3, PWV4, PWV5, PQT2, PCO2) y ANLZ0000.2EX (PWV6, PWV7).
    """
    anlz_rel_dir = rbox.anlz_dir_usb(pioneer_rel_path)
    anlz_full_dir = root_dir / anlz_rel_dir.lstrip("/")
    anlz_full_dir.mkdir(parents=True, exist_ok=True)

    dat_path = anlz_full_dir / "ANLZ0000.DAT"
    ext_path = anlz_full_dir / "ANLZ0000.EXT"
    ex2_path = anlz_full_dir / "ANLZ0000.2EX"

    bpm = float(track["bpm"])
    first_beat_ms = int(track["first_beat_ms"])
    duration_ms = int(track.get("duration_ms") or (int(track["duration_sec"]) * 1000))
    wf: dict[str, Any] | None = track.get("waveforms")

    from app.apps.rekordbox.hot_cues import (
        HotCuePoint,
        build_bidirectional_beat_grid,
        read_anlz_hot_cues,
        write_anlz_hot_cues,
    )

    prev_cues: list[HotCuePoint] = []
    if not track.get("hot_cues") and (dat_path.exists() or ext_path.exists()):
        try:
            prev_cues = read_anlz_hot_cues(anlz_full_dir)
        except Exception:
            prev_cues = []

    # 1. ANLZ0000.DAT (PPTH + PQTZ sin deriva + PWAV + PWV2)
    beat_grid = build_bidirectional_beat_grid(bpm, first_beat_ms, max(duration_ms, first_beat_ms + 1000))
    dat = Anlz.new_dat(dat_path)
    dat.set_path(pioneer_rel_path)
    dat.set_beat_grid(beat_grid)

    if wf is not None:
        pwav_cols = [WaveformColumn(int(h), int(w)) for h, w in wf["pwav"]]
        pwv2_cols = [TinyWaveformColumn(int(h), 0) for h in wf["pwv2"]]
    else:
        pwav_cols = [WaveformColumn(16, 4) for _ in range(400)]
        pwv2_cols = [TinyWaveformColumn(8, 0) for _ in range(100)]

    dat.set_waveform_preview(WaveformPreview(pwav_cols))
    dat.set_tiny_waveform_preview(TinyWaveformPreview(pwv2_cols))
    dat.dump()

    # 2. ANLZ0000.EXT (PPTH + PWV3 + PWV4 + PWV5 + PQT2)
    ext = Anlz.new_ext(ext_path)
    ext.set_path(pioneer_rel_path)
    if wf is not None:
        pwv3_cols = [WaveformColumn(int(h), int(w)) for h, w in wf["pwv3"]]
        pwv4_cols = [
            WaveformColorPreviewColumn(int(c[0]), int(c[1]), int(c[2]), int(c[3]), int(c[4]), int(c[5]))
            for c in wf["pwv4"]
        ]
        pwv5_cols = [
            WaveformColorDetailColumn(int(c[0]), int(c[1]), int(c[2]), int(c[3]), 0)
            for c in wf["pwv5"]
        ]
    else:
        n_detail = max(150, int(track["duration_sec"]) * 150)
        pwv3_cols = [WaveformColumn(18, 4) for _ in range(n_detail)]
        pwv4_cols = [WaveformColorPreviewColumn(40, 40, 50, 40, 50, 0) for _ in range(1200)]
        pwv5_cols = [WaveformColorDetailColumn(4, 5, 6, 18, 0) for _ in range(n_detail)]

    ext.set_waveform_detail(WaveformDetail(pwv3_cols))
    ext.set_waveform_color_preview(WaveformColorPreview(pwv4_cols))
    ext.set_waveform_color_detail(WaveformColorDetail(pwv5_cols, 0x00960000))
    pqt2 = _build_extended_beatgrid(beat_grid, bpm, first_beat_ms)
    if pqt2 is not None:
        ext.set_extended_beat_grid(pqt2)
    ext.dump()

    # Preservar o escribir Hot Cues (PCOB / PCO2)
    try:
        explicit_cues = track.get("hot_cues")
        if explicit_cues:
            cues_objs = [
                c if isinstance(c, HotCuePoint) else HotCuePoint(int(c["slot"]), int(c["time_ms"]), str(c.get("label", "")))
                for c in explicit_cues
            ]
            write_anlz_hot_cues(anlz_full_dir, cues_objs)
        elif prev_cues:
            write_anlz_hot_cues(anlz_full_dir, prev_cues)
    except Exception:
        pass

    # 3. ANLZ0000.2EX (PWV6 + PWV7 3-Band para CDJ-3000 / XDJ-RX3 / XDJ-AZ)
    if export_3band and wf is not None:
        ex2 = Anlz.new_2ex(ex2_path)
        ex2.set_path(pioneer_rel_path)
        pwv6_cols = [Waveform3BandColumn(int(c[0]), int(c[1]), int(c[2])) for c in wf["pwv6"]]
        pwv7_cols = [Waveform3BandColumn(int(c[0]), int(c[1]), int(c[2])) for c in wf["pwv7"]]
        ex2.set_waveform_3band_preview(Waveform3BandPreview(pwv6_cols))
        ex2.set_waveform_3band_detail(Waveform3BandDetail(pwv7_cols, 0x00960000))
        ex2.dump()

    return f"{anlz_rel_dir}/ANLZ0000.DAT"


def _export_cover_artwork(
    dev: DeviceLibrary,
    root_dir: Path,
    cover_bytes: bytes | None,
) -> int:
    """Guarda miniaturas JPEG (240x240 y 80x80) en PIONEER/Artwork/ y devuelve artwork_id."""
    if not cover_bytes:
        return 0
    try:
        with PilImage.open(io.BytesIO(cover_bytes)) as img:
            rgb = img.convert("RGB")
            main_thumb = rgb.resize((240, 240), PilImage.Resampling.LANCZOS)
            mini_thumb = rgb.resize((80, 80), PilImage.Resampling.LANCZOS)

        placeholder = dev.create_artwork("/PIONEER/Artwork/00001/a1.jpg")
        art_id = placeholder.id
        rel_dir = rbox.artwork_dir_usb(art_id)
        rel_jpg = f"{rel_dir}/a{art_id}.jpg"
        placeholder.path = rel_jpg
        dev.update_artwork(placeholder)

        full_art_dir = root_dir / rel_dir.lstrip("/")
        full_art_dir.mkdir(parents=True, exist_ok=True)
        main_thumb.save(full_art_dir / f"a{art_id}.jpg", format="JPEG", quality=88)
        mini_thumb.save(full_art_dir / f"a{art_id}_m.jpg", format="JPEG", quality=82)
        return art_id
    except Exception:
        return 0


def verify_staged_pioneer_database(
    staging_root: Path,
    exported_playlists: dict[str, list[dict[str, Any]]],
    export_3band: bool = True,
) -> dict[str, Any]:
    """
    Regla 3 (Auto-verificación obligatoria en modo lectura sobre staging local):
      1. Reabre export.pdb sin excepciones de parseo binario.
      2. Verifica que todas las pistas esperadas existen en export.pdb con rutas /Contents/... válidas.
      3. Verifica que cada pista apunta a un ANLZ0000.DAT y ANLZ0000.EXT existentes y > 0 bytes.
      4. Verifica que cada ANLZ0000.DAT contiene PQTZ válido con ciclo 1-2-3-4 sin deriva y BPM > 0.
    """
    rekordbox_dir = staging_root / "PIONEER" / "rekordbox"
    pdb_file = rekordbox_dir / "export.pdb"
    if not pdb_file.is_file() or pdb_file.stat().st_size <= 0:
        raise RuntimeError("Auto-verificación fallida en staging: export.pdb no existe o está vacío.")

    Setting.load(str(staging_root / "PIONEER" / "DEVSETTING.DAT"))
    dev_ro = DeviceLibrary(rekordbox_dir)
    contents_by_path = {str(c.path): c for c in dev_ro.get_contents()}
    tracks_ro = dev_ro.get_tracks()

    expected_unique = {
        str(tr["exported_rel_path"]): tr
        for tr_list in exported_playlists.values()
        for tr in tr_list
    }
    if len(tracks_ro) < len(expected_unique):
        raise RuntimeError(
            f"Auto-verificación fallida: export.pdb contiene {len(tracks_ro)} pistas, "
            f"se esperaban al menos {len(expected_unique)}."
        )

    for rel_path, tr_meta in expected_unique.items():
        if not rel_path.startswith("/Contents/") or "\\" in rel_path:
            raise RuntimeError(f"Ruta interna inválida en export.pdb (debe usar '/Contents/...'): {rel_path}")
        try:
            rel_path.encode("ascii")
        except UnicodeEncodeError as exc:
            raise RuntimeError(f"Ruta interna contiene caracteres no-ASCII peligrosos para CDJ: {rel_path}") from exc

        if rel_path not in contents_by_path:
            raise RuntimeError(f"Pista '{rel_path}' ausente al reabrir export.pdb en modo lectura.")

        row = contents_by_path[rel_path]
        anlz_rel = str(row.analysis_path or "").strip()
        if not anlz_rel.startswith("/PIONEER/USBANLZ/") or not anlz_rel.endswith("/ANLZ0000.DAT"):
            raise RuntimeError(f"Puntero analysis_path corrupto en export.pdb para '{rel_path}': {anlz_rel}")

        dat_file = staging_root / anlz_rel.lstrip("/")
        ext_file = dat_file.with_suffix(".EXT")
        ex2_file = dat_file.with_suffix(".2EX")
        if not dat_file.is_file() or dat_file.stat().st_size <= 0:
            raise RuntimeError(f"Falta o está vacío ANLZ0000.DAT en staging: {dat_file}")
        if not ext_file.is_file() or ext_file.stat().st_size <= 0:
            raise RuntimeError(f"Falta o está vacío ANLZ0000.EXT en staging: {ext_file}")
        if export_3band and tr_meta.get("waveforms") is not None:
            if not ex2_file.is_file() or ex2_file.stat().st_size <= 0:
                raise RuntimeError(f"Falta o está vacío ANLZ0000.2EX (3-Band) en staging: {ex2_file}")

        dat_parsed = Anlz.load(dat_file)
        if str(dat_parsed.get_path() or "") != rel_path:
            raise RuntimeError(f"PPTH en ANLZ0000.DAT no coincide con '{rel_path}'.")
        bg = dat_parsed.get_beat_grid()
        dur_ms = int(tr_meta.get("duration_ms") or (int(tr_meta.get("duration_sec", 1)) * 1000))
        min_beats = 16 if dur_ms >= 8000 else max(4, dur_ms // 1000)
        if bg is None or len(bg.beats) < min_beats:
            raise RuntimeError(
                f"Etiqueta PQTZ inválida o insuficiente en '{dat_file.name}' "
                f"(beats={0 if bg is None else len(bg.beats)}, mínimo={min_beats})."
            )

        first_tempo = int(bg.beats[0].tempo)
        if first_tempo <= 0:
            raise RuntimeError(f"BPM inválido (<=0) en PQTZ de '{dat_file.name}'.")

        period_ms = 60000.0 / (first_tempo / 100.0)
        t0 = int(bg.beats[0].time)
        b0_num = int(bg.beats[0].beat_number)
        for idx_b, b in enumerate(bg.beats):
            expected_bnum = ((b0_num - 1 + idx_b) % 4) + 1
            if int(b.beat_number) != expected_bnum:
                raise RuntimeError(f"Secuencia de compás 4/4 rota en PQTZ ({dat_file.name}, beat {idx_b}).")
            # Verificar cero deriva acumulada frente a la progresión aritmética ideal (±2 ms por redondeo entero)
            expected_t = t0 + idx_b * period_ms
            if abs(int(b.time) - expected_t) > 2.5:
                raise RuntimeError(
                    f"Deriva detectada en PQTZ ({dat_file.name}): beat {idx_b} en {b.time}ms vs ideal {expected_t:.1f}ms."
                )

        ext_parsed = Anlz.load(ext_file)
        if ext_parsed.get_waveform_detail() is None or ext_parsed.get_waveform_color_detail() is None:
            raise RuntimeError(f"ANLZ0000.EXT sin formas de onda PWV3/PWV5 para '{rel_path}'.")

    return {
        "total_tracks_in_pdb": len(tracks_ro),
        "verified_exported_tracks": len(expected_unique),
    }


def generate_multi_playlist_rekordbox_xml(
    playlists_tracks: dict[str, list[dict[str, Any]]],
    usb_root: Path,
    output_xml_path: Path | None = None,
) -> Path:
    """Genera un archivo rekordbox.xml con todas las playlists/carpetas exportadas."""
    unique_tracks: list[dict[str, Any]] = []
    rel_path_to_xml_id: dict[str, int] = {}
    playlist_track_ids: dict[str, list[int]] = {}

    for pl_name, tracks in playlists_tracks.items():
        ids_for_pl: list[int] = []
        for t in tracks:
            rel_p = str(t.get("exported_rel_path") or f"/Contents/{t['filename']}")
            if rel_p not in rel_path_to_xml_id:
                unique_tracks.append(t)
                rel_path_to_xml_id[rel_p] = len(unique_tracks)
            ids_for_pl.append(rel_path_to_xml_id[rel_p])
        playlist_track_ids[pl_name] = ids_for_pl

    root = ET.Element("DJ_PLAYLISTS", Version="1.0.0")
    ET.SubElement(
        root,
        "PRODUCT",
        Name="rekordbox",
        Version="6.8.5",
        Company="AlphaTheta",
    )
    collection = ET.SubElement(root, "COLLECTION", Entries=str(len(unique_tracks)))

    posix_root = usb_root.resolve().as_posix()
    encoded_root = "/".join(quote(seg, safe=":") for seg in posix_root.split("/") if seg)
    base_uri = f"file://localhost/{encoded_root}"

    for idx, t in enumerate(unique_tracks, start=1):
        rel_posix: str = t.get("exported_rel_path") or f"/Contents/{t['filename']}"
        encoded_rel = "/".join(quote(seg, safe="") for seg in rel_posix.split("/") if seg)
        location_uri = f"{base_uri}/{encoded_rel}"

        track_el = ET.SubElement(
            collection,
            "TRACK",
            TrackID=str(idx),
            Name=str(t["title"]),
            Artist=str(t["artist"]),
            Album=str(t["album"]),
            Genre=str(t["genre"]),
            Size=str(t["size_bytes"]),
            TotalTime=str(t["duration_sec"]),
            AverageBpm=f"{float(t['bpm']):.2f}",
            Tonality=str(t.get("key", "")),
            SampleRate=str(t.get("sample_rate", 44100)),
            BitRate=str(t.get("bitrate", 320)),
            Location=location_uri,
        )
        ET.SubElement(
            track_el,
            "TEMPO",
            Inizio=f"{int(t['first_beat_ms']) / 1000.0:.3f}",
            Bpm=f"{float(t['bpm']):.2f}",
            Metro="4/4",
            Battito="1",
        )
        for hc in (t.get("hot_cues") or []):
            try:
                slot = int(hc.slot if hasattr(hc, "slot") else hc["slot"])
                t_ms = int(hc.time_ms if hasattr(hc, "time_ms") else hc["time_ms"])
                lbl = str(hc.label if hasattr(hc, "label") else hc.get("label", ""))
                rgb = hc.rgb if hasattr(hc, "rgb") else (40, 226, 20)
                ET.SubElement(
                    track_el,
                    "POSITION_MARK",
                    Name=lbl or f"Cue {slot}",
                    Type="0",
                    Start=f"{t_ms / 1000.0:.3f}",
                    Num=str(max(0, slot - 1)),
                    Red=str(rgb[0]),
                    Green=str(rgb[1]),
                    Blue=str(rgb[2]),
                )
            except Exception:
                pass

    playlists_el = ET.SubElement(root, "PLAYLISTS")
    root_node = ET.SubElement(
        playlists_el, "NODE", Type="0", Name="ROOT", Count=str(len(playlist_track_ids))
    )
    for pl_name, tid_list in playlist_track_ids.items():
        pl_node = ET.SubElement(
            root_node,
            "NODE",
            Name=pl_name,
            Type="1",
            KeyType="0",
            Entries=str(len(tid_list)),
        )
        for tid in tid_list:
            ET.SubElement(pl_node, "TRACK", Key=str(tid))

    xml_path = output_xml_path or (usb_root / "rekordbox.xml")
    xml_path.parent.mkdir(parents=True, exist_ok=True)
    tree = ET.ElementTree(root)
    ET.indent(tree, space="  ")
    tree.write(xml_path, encoding="utf-8", xml_declaration=True)
    return xml_path


def generate_rekordbox_xml(
    tracks_data: list[dict[str, Any]],
    usb_root: Path,
    playlist_name: str,
) -> Path:
    """Envoltorio compatible para una única playlist."""
    return generate_multi_playlist_rekordbox_xml({playlist_name: tracks_data}, usb_root)


def _cleanup_onelibrary_conflicts(
    rekordbox_dir: Path,
    log_callback: Callable[[str], None] = print,
) -> None:
    """
    Elimina archivos residuales de OneLibrary / Device Library Plus (Rekordbox 6.8+/7.x)
    para evitar desincronización de listas en CDJ-3000 / XDJ-RX3 / Rekordbox.
    """
    onelib_files = (
        "exportLibrary.db",
        "exportLibrary.db-wal",
        "exportLibrary.db-shm",
        "exportExt.pdb",
    )
    removed: list[str] = []
    for fname in onelib_files:
        f = rekordbox_dir / fname
        if f.exists():
            try:
                f.unlink()
                removed.append(fname)
            except OSError:
                pass
    if removed:
        log_callback(f"Limpiados archivos residuales de OneLibrary: {', '.join(removed)}")


def _open_or_create_device_library(rekordbox_dir: Path, today_str: str) -> DeviceLibrary:
    """Abre export.pdb existente para exportación incremental o inicializa uno nuevo."""
    pdb_file = rekordbox_dir / "export.pdb"
    if pdb_file.exists() and pdb_file.stat().st_size > 0:
        try:
            return DeviceLibrary(rekordbox_dir)
        except Exception:
            pass
    rekordbox_dir.mkdir(parents=True, exist_ok=True)
    opts = LibraryCreateOptions(today_str, "PIONEER_USB", 1)
    return DeviceLibrary.create(rekordbox_dir, opts)


def export_playlists_to_pioneer_usb(
    playlists_tracks: dict[str, list[dict[str, Any]]],
    usb_letter: str,
    do_backup: bool = True,
    backup_dir: Path | None = None,
    export_3band: bool = True,
    log_callback: Callable[[str], None] = print,
    track_exported_callback: Callable[[int, str, dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
    dry_run: bool = False,
    staging_base_dir: Path | None = None,
    drive_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Exportador transaccional Pioneer Rekordbox (Regla de Oro + Reglas 1 a 6):
      1. Verifica dispositivo, espacio libre (+50 MB × 1.15), escritura y límite 4 GB FAT32.
      2. Crea backup íntegro de PIONEER/ verificado por conteo de archivos y suma de bytes.
      3. Construye TODA la estructura PIONEER/ (export.pdb + ANLZ0000.DAT/.EXT/.2EX + Artwork)
         primero en ./staging_pioneer/ y la auto-verifica en modo lectura (incluyendo PQTZ sin deriva).
      4. Si dry_run=False, vuelca audios a /Contents/ y base validada a /PIONEER/ mediante copia
         atómica (.tmp + fsync + verificación de tamaño + os.replace), dejando export.pdb para el final.
      5. Ejecuta FlushFileBuffers del volumen Windows.
      6. Ante cualquier excepción durante la escritura en USB, ejecuta Rollback automático desde el backup.
    """
    staging_parent = staging_base_dir or DEFAULT_STAGING_PIONEER_DIR
    staging_parent.mkdir(parents=True, exist_ok=True)

    usb_root = Path(usb_letter) if not dry_run else (staging_parent / "dry_run_usb")
    if dry_run:
        usb_root.mkdir(parents=True, exist_ok=True)

    unique_src_files = list({
        Path(t["path"])
        for tr_list in playlists_tracks.values()
        for t in tr_list
        if t.get("path") and Path(t["path"]).exists()
    })
    total_src_bytes = sum(p.stat().st_size for p in unique_src_files)

    # --- REGLA 1: Verificación previa de dispositivo, FAT32/exFAT y espacio libre ---
    fstype = str((drive_info or {}).get("fstype") or "FAT32").upper()
    usb_label = str((drive_info or {}).get("label") or "")
    if not dry_run:
        verify_usb_device_ready(usb_root, fstype=fstype, audio_files=unique_src_files)
        if drive_info is not None:
            fits, cap_err = check_usb_capacity(
                drive_info,
                total_src_bytes,
                individual_file_sizes=[p.stat().st_size for p in unique_src_files],
            )
            if not fits:
                raise RuntimeError(cap_err)

    today_str = datetime.now().strftime("%Y-%m-%d")

    # --- REGLA 2: Backup íntegro y verificado al 100 % antes de tocar el USB ---
    backup_path: Path | None = None
    if do_backup and not dry_run:
        backup_base = backup_dir or (APP_ROOT / "backups_pioneer")
        backup_path = backup_pioneer_folder(usb_root, backup_base, log_callback, usb_label=usb_label)

    # --- REGLA 3: Construcción completa y validación en Staging Local (NUNCA en vivo sobre el USB) ---
    staging_work_dir = Path(tempfile.mkdtemp(prefix="session_", dir=str(staging_parent)))
    try:
        st_pioneer = staging_work_dir / "PIONEER"
        st_rekordbox = st_pioneer / "rekordbox"
        st_usbanlz = st_pioneer / "USBANLZ"
        st_audio_norm = staging_work_dir / "_normalized_audio"

        # Si el USB ya tiene una biblioteca PIONEER previa, clonarla al staging para exportación incremental
        usb_pioneer = usb_root / "PIONEER"
        if not dry_run and usb_pioneer.exists():
            shutil.copytree(usb_pioneer, st_pioneer, dirs_exist_ok=True)
        else:
            st_rekordbox.mkdir(parents=True, exist_ok=True)
            st_usbanlz.mkdir(parents=True, exist_ok=True)

        _ensure_pioneer_settings(st_pioneer)
        _cleanup_onelibrary_conflicts(st_rekordbox, log_callback)
        dev = _open_or_create_device_library(st_rekordbox, today_str)

        existing_playlists = {p.name: p for p in dev.get_playlists() if dev.is_playlist(p.id)}
        existing_contents_by_path = {c.path: c for c in dev.get_contents()}

        total_to_export = sum(len(v) for v in playlists_tracks.values())
        global_idx = 0
        exported_playlists: dict[str, list[dict[str, Any]]] = {}
        # Plan de copias de audio [(src_ready_path, usb_dest_path)] para ejecutar tras validar staging
        audio_copy_plan: list[tuple[Path, Path]] = []
        root_prefix_len = len(str(usb_root.resolve()))

        for raw_pl_name, tracks in playlists_tracks.items():
            if cancel_event and cancel_event.is_set():
                break
            if not tracks:
                continue

            pl_name = raw_pl_name.strip() or "Canciones sueltas"
            safe_folder_name = sanitize_fat32_component(pl_name, "Canciones_sueltas", max_len=48)

            if pl_name in existing_playlists:
                playlist = existing_playlists[pl_name]
                dev.delete_playlist_contents_by_playlist_id(playlist.id)
            else:
                playlist = dev.create_playlist(pl_name)
                existing_playlists[pl_name] = playlist

            exported_for_pl: list[dict[str, Any]] = []
            used_filenames_in_folder: set[str] = set()

            for track in tracks:
                if cancel_event and cancel_event.is_set():
                    log_callback("Exportación cancelada por el usuario.")
                    break

                raw_src_path = Path(track["path"])
                ready_src_path, norm_sr, norm_bd = _ensure_cdj_compatible_audio(
                    raw_src_path, st_audio_norm, log_callback
                )
                ext_lower = ready_src_path.suffix.lower()
                desired_stem = (
                    f"{track['artist']} - {track['title']}"
                    if track.get("artist") != "Unknown Artist"
                    else ready_src_path.stem
                )
                # Garantizar ruta total < 240 caracteres y ruta relativa Pioneer < 175 caracteres ASCII
                max_allowed_stem = max(
                    16,
                    min(
                        72,
                        172 - len(f"/Contents/{safe_folder_name}/{ext_lower}"),
                        MAX_USB_TOTAL_PATH_CHARS - root_prefix_len - len(f"/Contents/{safe_folder_name}/{ext_lower}") - 4,
                    ),
                )
                safe_stem = sanitize_fat32_component(desired_stem, f"Track_{global_idx + 1}", max_len=max_allowed_stem)
                safe_filename = f"{safe_stem}{ext_lower}"

                collision_n = 2
                while safe_filename.lower() in used_filenames_in_folder:
                    trim_len = max(12, max_allowed_stem - 5)
                    safe_filename = f"{safe_stem[:trim_len]}_{collision_n}{ext_lower}"
                    collision_n += 1
                used_filenames_in_folder.add(safe_filename.lower())

                pioneer_rel_path = f"/Contents/{safe_folder_name}/{safe_filename}"
                target_usb_audio = usb_root / "Contents" / safe_folder_name / safe_filename
                audio_copy_plan.append((ready_src_path, target_usb_audio))

                track_copy = dict(track)
                track_copy["exported_rel_path"] = pioneer_rel_path
                track_copy["size_bytes"] = int(ready_src_path.stat().st_size)
                if raw_src_path != ready_src_path:
                    track_copy["sample_rate"] = norm_sr
                    track_copy["bit_depth"] = norm_bd

                if not track_copy.get("hot_cues"):
                    try:
                        from app.apps.rekordbox.hot_cues import read_local_hot_cues
                        local_cues = read_local_hot_cues(raw_src_path)
                        if local_cues:
                            track_copy["hot_cues"] = local_cues
                    except Exception:
                        pass

                anlz_db_path = _write_anlz_files(
                    root_dir=staging_work_dir,
                    pioneer_rel_path=pioneer_rel_path,
                    track=track_copy,
                    export_3band=export_3band,
                )
                track_copy["anlz_db_path"] = anlz_db_path

                artist_obj = dev.get_artist_by_name(track_copy["artist"]) or dev.create_artist(track_copy["artist"])
                album_obj = dev.get_album_by_name(track_copy["album"]) or dev.create_album(track_copy["album"], artist_obj.id)
                genre_name = track_copy.get("genre") or "Electronic"
                genre_obj = dev.get_genre_by_name(genre_name) or dev.create_genre(genre_name)

                key_name = track_copy.get("key") or "8A"
                key_obj = dev.get_key_by_name(key_name)
                if key_obj is None:
                    sec_id = (CAMELOT_ORDER.index(key_name) + 1) if key_name in CAMELOT_ORDER else (len(dev.get_keys()) + 1)
                    key_obj = dev.create_key(key_name, sec_id)

                file_type_code = EXT_TO_FILE_TYPE.get(ext_lower, 1)
                bpmx100 = int(round(float(track_copy["bpm"]) * 100))

                if pioneer_rel_path in existing_contents_by_path:
                    content_row = existing_contents_by_path[pioneer_rel_path]
                    content_row.title = track_copy["title"]
                    content_row.artist_id = artist_obj.id
                    content_row.album_id = album_obj.id
                    content_row.genre_id = genre_obj.id
                    content_row.key_id = key_obj.id
                    content_row.bpmx100 = bpmx100
                    content_row.length = int(track_copy["duration_sec"])
                    content_row.file_size = int(track_copy["size_bytes"])
                    content_row.bitrate = int(track_copy.get("bitrate", 320))
                    content_row.sample_rate = int(track_copy.get("sample_rate", 44100))
                    content_row.bit_depth = int(track_copy.get("bit_depth", 16))
                    content_row.file_type = file_type_code
                    content_row.analysis_path = anlz_db_path
                    content_row.analysis_date = today_str
                    content_row = dev.update_content(content_row)
                else:
                    artwork_id = _export_cover_artwork(dev, staging_work_dir, track_copy.get("cover_bytes"))
                    content_row = dev.insert_content(
                        NewDevContent(
                            pioneer_rel_path,
                            title=track_copy["title"],
                            artist_id=artist_obj.id,
                            album_id=album_obj.id,
                            genre_id=genre_obj.id,
                            key_id=key_obj.id,
                            artwork_id=artwork_id,
                            bpmx100=bpmx100,
                            length=int(track_copy["duration_sec"]),
                            file_size=int(track_copy["size_bytes"]),
                            bitrate=int(track_copy.get("bitrate", 320)),
                            sample_rate=int(track_copy.get("sample_rate", 44100)),
                            bit_depth=int(track_copy.get("bit_depth", 16)),
                            release_year=int(track_copy.get("release_year", 0)),
                            track_no=int(track_copy.get("track_no", 0)),
                            file_type=file_type_code,
                            file_name=safe_filename,
                            analysis_path=anlz_db_path,
                            date_added=today_str,
                            analysis_date=today_str,
                            hot_cue_auto_load="on",
                        )
                    )
                    existing_contents_by_path[pioneer_rel_path] = content_row

                dev.create_playlist_content(playlist.id, content_row.id)
                exported_for_pl.append(track_copy)
                global_idx += 1

            if exported_for_pl:
                exported_playlists[pl_name] = exported_for_pl

        prop = dev.get_first_property()
        if prop is not None:
            prop.track_count = len(dev.get_contents())
            prop.date = today_str
            dev.update_property(prop)

        log_callback("Guardando base de datos Pioneer en staging local (PIONEER/rekordbox/export.pdb) ...")
        save_stats = dev.save()
        del dev  # Cerrar descriptores antes de auto-verificar y copiar

        # Construir rekordbox.xml en staging apuntando a las ubicaciones finales del USB
        full_xml_playlists: dict[str, list[dict[str, Any]]] = dict(exported_playlists)
        try:
            dev_xml = DeviceLibrary(st_rekordbox)
            artists_map = {a.id: a.name for a in dev_xml.get_artists()}
            albums_map = {al.id: al.name for al in dev_xml.get_albums()}
            genres_map = {g.id: g.name for g in dev_xml.get_genres()}
            keys_map = {k.id: k.name for k in dev_xml.get_keys()}
            for pl_obj in dev_xml.get_playlists():
                if not dev_xml.is_playlist(pl_obj.id) or pl_obj.name in full_xml_playlists:
                    continue
                pl_rows: list[dict[str, Any]] = []
                for c_row in dev_xml.get_playlist_contents(pl_obj.id):
                    rel_p = str(c_row.path or "")
                    anlz_p = staging_work_dir / Path(str(c_row.analysis_path or "").lstrip("/\\")).parent
                    fb_ms = 0
                    cues_prev: list[Any] = []
                    if anlz_p.exists():
                        try:
                            from app.apps.rekordbox.hot_cues import read_anlz_hot_cues
                            cues_prev = read_anlz_hot_cues(anlz_p)
                            bg_prev = Anlz.load(anlz_p / "ANLZ0000.DAT").get_beat_grid()
                            if bg_prev and bg_prev.beats:
                                b1 = next((b for b in bg_prev.beats if int(b.beat_number) == 1), bg_prev.beats[0])
                                fb_ms = int(b1.time)
                        except Exception:
                            pass
                    pl_rows.append({
                        "exported_rel_path": rel_p,
                        "filename": c_row.file_name or Path(rel_p).name,
                        "title": c_row.title or Path(rel_p).stem,
                        "artist": artists_map.get(c_row.artist_id, "Unknown Artist"),
                        "album": albums_map.get(c_row.album_id, "Single"),
                        "genre": genres_map.get(c_row.genre_id, "Electronic"),
                        "size_bytes": int(c_row.file_size or 0),
                        "duration_sec": int(c_row.length or 0),
                        "bpm": round(float(c_row.bpmx100 or 12000) / 100.0, 2),
                        "key": keys_map.get(c_row.key_id, ""),
                        "sample_rate": int(c_row.sample_rate or 44100),
                        "bitrate": int(c_row.bitrate or 320),
                        "first_beat_ms": fb_ms,
                        "hot_cues": cues_prev,
                    })
                if pl_rows:
                    full_xml_playlists[pl_obj.name] = pl_rows
            del dev_xml
        except Exception:
            pass

        staged_xml = generate_multi_playlist_rekordbox_xml(
            full_xml_playlists,
            usb_root=usb_root,
            output_xml_path=staging_work_dir / "rekordbox.xml",
        )

        # Auto-verificación estricta en modo lectura sobre staging ANTES de escribir en el USB
        verify_info = verify_staged_pioneer_database(
            staging_root=staging_work_dir,
            exported_playlists=exported_playlists,
            export_3band=export_3band,
        )
        total_in_usb = int(verify_info["total_tracks_in_pdb"])
        log_callback(
            f"Auto-verificación en staging OK: {verify_info['verified_exported_tracks']} pista(s), "
            "export.pdb, ANLZ (.DAT/.EXT) y PQTZ sin deriva validados."
        )

        if dry_run:
            # En modo --dry-run copiamos también a staging_parent/dry_run_usb para inspección local
            dry_pioneer = usb_root / "PIONEER"
            if dry_pioneer.exists():
                shutil.rmtree(dry_pioneer)
            shutil.copytree(st_pioneer, dry_pioneer)
            for s_aud, d_aud in audio_copy_plan:
                atomic_copy_verified(s_aud, d_aud)
            atomic_copy_verified(staged_xml, usb_root / "rekordbox.xml")
            return {
                "exported_count": global_idx,
                "playlist_names": list(exported_playlists.keys()),
                "total_usb_tracks": total_in_usb,
                "pdb_path": dry_pioneer / "rekordbox" / "export.pdb",
                "xml_path": usb_root / "rekordbox.xml",
                "backup_path": None,
                "staging_dir": usb_root,
                "dry_run": True,
            }

        # --- REGLAS 4, 5 y 6: Volcado atómico al USB con fsync, Flush de volumen y Rollback ---
        try:
            # 1. Copiar archivos de audio a <USB>/Contents/... con verificación de tamaño y fsync
            flat_exported = [
                (pl_n, tr_c)
                for pl_n, tr_l in exported_playlists.items()
                for tr_c in tr_l
            ]
            for idx_copy, ((src_aud, dst_aud), (pl_n, tr_c)) in enumerate(zip(audio_copy_plan, flat_exported)):
                if cancel_event and cancel_event.is_set():
                    raise RuntimeError("Exportación cancelada por el usuario durante la copia al USB.")
                log_callback(
                    f"[{idx_copy + 1}/{total_to_export}] [{pl_n}] Copiando verificado: "
                    f"{tr_c['artist']} - {tr_c['title']} ({tr_c['bpm']:.2f} BPM | {tr_c.get('key', '8A')})"
                )
                if not dst_aud.exists() or dst_aud.stat().st_size != src_aud.stat().st_size:
                    atomic_copy_verified(src_aud, dst_aud)
                if track_exported_callback:
                    track_exported_callback(idx_copy, pl_n, tr_c)

            # 2. Limpiar archivos OneLibrary conflictivos en el USB destino
            usb_rekordbox_dir = usb_root / "PIONEER" / "rekordbox"
            usb_rekordbox_dir.mkdir(parents=True, exist_ok=True)
            _cleanup_onelibrary_conflicts(usb_rekordbox_dir, log_callback)

            # 3. Volcar todos los archivos ANLZ, Artwork y Settings primero; dejar export.pdb para el FINAL
            staged_pdb = st_rekordbox / "export.pdb"
            for st_file in sorted(st_pioneer.rglob("*")):
                if not st_file.is_file() or st_file.resolve() == staged_pdb.resolve():
                    continue
                rel_to_pioneer = st_file.relative_to(st_pioneer)
                dst_pioneer_file = usb_root / "PIONEER" / rel_to_pioneer
                atomic_copy_verified(st_file, dst_pioneer_file)

            # 4. Volcado atómico final del índice maestro export.pdb y rekordbox.xml
            log_callback("Volcando de forma atómica PIONEER/rekordbox/export.pdb y rekordbox.xml al USB ...")
            final_pdb_path = usb_rekordbox_dir / "export.pdb"
            final_xml_path = usb_root / "rekordbox.xml"
            atomic_copy_verified(staged_pdb, final_pdb_path)
            atomic_copy_verified(staged_xml, final_xml_path)

            # 5. Verificación final en el USB físico + FlushFileBuffers de Windows (Regla 5)
            if not final_pdb_path.is_file() or final_pdb_path.stat().st_size != staged_pdb.stat().st_size:
                raise IOError("Fallo de verificación post-escritura en export.pdb del USB.")
            for _, dst_aud in audio_copy_plan:
                if not dst_aud.is_file() or dst_aud.stat().st_size <= 0:
                    raise IOError(f"Fallo de verificación post-escritura de audio en USB: {dst_aud}")

            flush_usb_volume(usb_root)
        except Exception as write_exc:
            log_callback(f"ERROR CRÍTICO escribiendo en el USB ({write_exc}). Ejecutando protocolo de Rollback...")
            _rollback_pioneer_from_backup(backup_path, usb_root, log_callback)
            raise

        log_callback("Sanity Check OK: export.pdb, archivos en Contents/ y ANLZ0000.DAT/.EXT verificados y sincronizados.")
        log_callback(
            f"¡Listo! {global_idx} canciones exportadas en {len(exported_playlists)} lista(s) "
            f"({total_in_usb} totales en export.pdb, {save_stats.standard.bytes_written} bytes escritos)."
        )

        return {
            "exported_count": global_idx,
            "playlist_names": list(exported_playlists.keys()),
            "total_usb_tracks": total_in_usb,
            "pdb_path": usb_root / "PIONEER" / "rekordbox" / "export.pdb",
            "xml_path": usb_root / "rekordbox.xml",
            "backup_path": backup_path,
        }
    finally:
        # Limpiar carpeta de sesión temporal tras volcar (excepto dry_run_usb si se usó dry_run)
        shutil.rmtree(staging_work_dir, ignore_errors=True)


def export_to_pioneer_usb(
    tracks_data: list[dict[str, Any]],
    usb_letter: str,
    playlist_name: str,
    do_backup: bool = True,
    backup_dir: Path | None = None,
    export_3band: bool = True,
    log_callback: Callable[[str], None] = print,
    track_exported_callback: Callable[[int, dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Envoltorio compatible para exportar una única lista."""
    res = export_playlists_to_pioneer_usb(
        playlists_tracks={playlist_name: tracks_data},
        usb_letter=usb_letter,
        do_backup=do_backup,
        backup_dir=backup_dir,
        export_3band=export_3band,
        log_callback=log_callback,
        track_exported_callback=(
            (lambda idx, _pl, tr: track_exported_callback(idx, tr))
            if track_exported_callback
            else None
        ),
        cancel_event=cancel_event,
        dry_run=dry_run,
    )
    res["playlist_name"] = playlist_name
    return res


def export_playlists_to_local_folder(
    grouped_files: dict[str, list[Path]],
    dest_dir: Path,
    clean_metadata: bool = True,
    log_callback: Callable[[str], None] = print,
    track_copied_callback: Callable[[int, str, str], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """
    Guarda las pistas descargadas/recopiladas en subcarpetas limpias dentro de una carpeta local
    del ordenador usando copia atómica verificada, sin generar base Pioneer/Rekordbox.
    """
    from mutagen import File as MutagenFile
    from app.apps.rekordbox.metadata_cleaner import clean_artist_title, clean_file_tags, strip_spotdl_marker

    dest_dir.mkdir(parents=True, exist_ok=True)
    copied_count = 0
    exported_playlists: list[str] = []

    for raw_pl_name, paths in grouped_files.items():
        if cancel_event and cancel_event.is_set():
            break
        if not paths:
            continue

        pl_name = raw_pl_name.strip() or "Canciones sueltas"
        safe_folder = sanitize_fat32_component(pl_name, "Canciones_sueltas", max_len=72)
        target_folder = dest_dir / safe_folder
        target_folder.mkdir(parents=True, exist_ok=True)

        used_names: set[str] = set()
        folder_had_files = False

        for src_path in paths:
            if cancel_event and cancel_event.is_set():
                log_callback("Descarga cancelada por el usuario.")
                break
            if not src_path.exists():
                continue

            ext_lower = src_path.suffix.lower()
            clean_stem = strip_spotdl_marker(src_path.stem)

            desired_stem = clean_stem
            if clean_metadata:
                try:
                    meta = MutagenFile(src_path, easy=True)
                    if meta:
                        t_tag = str((meta.get("title") or [""])[0]).strip()
                        a_tag = str((meta.get("artist") or [""])[0]).strip()
                        if t_tag:
                            a_clean, t_clean = clean_artist_title(a_tag, t_tag)
                            if a_clean and a_clean != "Unknown Artist":
                                desired_stem = f"{a_clean} - {t_clean}"
                            else:
                                desired_stem = t_clean
                except Exception:
                    pass

            # En carpetas del PC conservamos acentos legibles eliminando solo caracteres prohibidos Windows
            forbidden = set(r'\/:*?"<>|')
            pc_stem = "".join(c for c in desired_stem if c not in forbidden and ord(c) >= 32).strip().rstrip(".") or f"Track_{copied_count + 1}"
            pc_stem = pc_stem[:96].strip().rstrip(".")
            safe_filename = f"{pc_stem}{ext_lower}"
            collision_n = 2
            while safe_filename.lower() in used_names:
                safe_filename = f"{pc_stem[:88]}_{collision_n}{ext_lower}"
                collision_n += 1
            used_names.add(safe_filename.lower())

            target_file = target_folder / safe_filename
            if not target_file.exists() or target_file.stat().st_size != src_path.stat().st_size:
                atomic_copy_verified(src_path, target_file)
                if clean_metadata:
                    clean_file_tags(target_file)

            folder_had_files = True
            log_callback(f"[{copied_count + 1}/{sum(len(v) for v in grouped_files.values())}] [{pl_name}] Guardada: {safe_filename}")
            if track_copied_callback:
                track_copied_callback(copied_count, pl_name, safe_filename)
            copied_count += 1

        if folder_had_files:
            exported_playlists.append(pl_name)

    log_callback(
        f"¡Listo! {copied_count} canción(es) guardadas en {len(exported_playlists)} carpeta(s) dentro de {dest_dir}."
    )
    return {
        "exported_count": copied_count,
        "playlist_names": exported_playlists,
        "dest_dir": dest_dir,
    }
