"""
Chequeador espectral y de cabeceras para verificar si un archivo de audio es 320 kbps / Lossless real
o un falso 320 re-codificado desde 128/160 kbps.

Combina 3 señales sin dependencias externas pesadas (solo ffmpeg + mutagen + stdlib):
  1. Corte espectral medido por FFT en 3 ventanas de la canción (inicio, medio, final).
  2. Forma del corte (muro seco típico de transcode vs. caída gradual natural).
  3. Bitrate real medido y etiqueta lowpass en cabecera LAME/Xing (si existe).
"""
from __future__ import annotations

import cmath
import math
from pathlib import Path
import shutil
import struct
import subprocess
import sys
from typing import Any

from mutagen import File as MutagenFile

AUDIO_CHECK_EXTENSIONS = {".mp3", ".flac", ".wav", ".aiff", ".aif", ".m4a", ".ogg", ".opus"}
LOSSLESS_EXTENSIONS = {".flac", ".wav", ".aiff", ".aif"}


def _read_lame_lowpass_khz(file_path: Path) -> float | None:
    """Lee la frecuencia lowpass declarada en la cabecera LAME/Xing de un MP3 (si existe)."""
    if file_path.suffix.lower() != ".mp3":
        return None
    try:
        head = file_path.read_bytes()[:65536]
        for marker in (b"Xing", b"Info"):
            m_idx = head.find(marker)
            if m_idx == -1:
                continue
            l_idx = head.find(b"LAME", m_idx + 4, m_idx + 160)
            if l_idx != -1 and l_idx + 11 < len(head):
                lp_byte = head[l_idx + 10]
                if 120 <= lp_byte <= 220:  # 12.0 kHz .. 22.0 kHz (valor * 100 Hz)
                    return round(lp_byte / 10.0, 1)
    except Exception:
        pass
    return None


def _probe_basic_info(file_path: Path) -> dict[str, Any]:
    out: dict[str, Any] = {
        "codec": file_path.suffix.lower().lstrip("."),
        "bitrate_kbps": None,
        "sample_rate": None,
        "duration_sec": None,
    }
    try:
        meta = MutagenFile(file_path)
        if meta and getattr(meta, "info", None):
            info = meta.info
            dur = float(getattr(info, "length", 0.0) or 0.0)
            br = int(getattr(info, "bitrate", 0) or 0)
            sr = int(getattr(info, "sample_rate", 0) or 0)
            out["duration_sec"] = round(dur, 1) if dur > 0 else None
            out["bitrate_kbps"] = int(round(br / 1000.0)) if br > 0 else None
            out["sample_rate"] = sr if sr > 0 else None
    except Exception:
        pass
    if out["bitrate_kbps"] is None and out["duration_sec"] and out["duration_sec"] > 0:
        try:
            out["bitrate_kbps"] = int(round((file_path.stat().st_size * 8) / (out["duration_sec"] * 1000.0)))
        except OSError:
            pass
    return out


def _fft_radix2(x: list[complex]) -> list[complex]:
    n = len(x)
    if n <= 1:
        return x
    even = _fft_radix2(x[0::2])
    odd = _fft_radix2(x[1::2])
    half = n // 2
    factor = -2j * math.pi / n
    out = [0j] * n
    for k in range(half):
        t = cmath.exp(factor * k) * odd[k]
        out[k] = even[k] + t
        out[k + half] = even[k] - t
    return out


def _decode_pcm_window(file_path: Path, start_sec: float, dur_sec: float = 4.0) -> list[float]:
    ffmpeg_bin = shutil.which("ffmpeg") or "ffmpeg"
    cmd = [
        ffmpeg_bin, "-hide_banner", "-loglevel", "error",
        "-ss", f"{max(0.0, start_sec):.1f}",
        "-i", str(file_path),
        "-t", f"{dur_sec:.1f}",
        "-ac", "1", "-ar", "44100", "-f", "f32le", "pipe:1",
    ]
    kwargs: dict[str, Any] = {"timeout": 15}
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        raw = subprocess.check_output(cmd, **kwargs)
    except Exception:
        return []
    count = len(raw) // 4
    if count < 2048:
        return []
    return list(struct.unpack(f"<{count}f", raw[: count * 4]))


def _compute_spectrum_db(samples: list[float], sr: int = 44100, n_fft: int = 2048) -> list[tuple[float, float]]:
    n_frames = len(samples) // n_fft
    if n_frames <= 0:
        return []
    try:
        import numpy as np  # type: ignore[import-not-found]
        arr = np.asarray(samples[: n_frames * n_fft], dtype=np.float32).reshape(n_frames, n_fft)
        win = np.hanning(n_fft).astype(np.float32)
        mag = np.abs(np.fft.rfft(arr * win, axis=1))[:, : n_fft // 2]
        mean_mag = np.mean(mag, axis=0)
        ref = float(np.max(mean_mag) + 1e-12)
        return [(k * sr / n_fft, 20.0 * math.log10(float(v) / ref + 1e-12)) for k, v in enumerate(mean_mag)]
    except Exception:
        win = [0.5 - 0.5 * math.cos(2.0 * math.pi * i / (n_fft - 1)) for i in range(n_fft)]
        acc = [0.0] * (n_fft // 2)
        step = max(1, n_frames // 14)
        used = 0
        for f_idx in range(0, n_frames, step):
            base = f_idx * n_fft
            seg = [complex(samples[base + i] * win[i], 0.0) for i in range(n_fft)]
            sp = _fft_radix2(seg)
            for k in range(n_fft // 2):
                acc[k] += abs(sp[k])
            used += 1
        ref = (max(acc) / max(1, used)) + 1e-12
        return [(k * sr / n_fft, 20.0 * math.log10((acc[k] / used) / ref + 1e-12)) for k in range(n_fft // 2)]


def _analyze_spectrum(file_path: Path, duration_sec: float | None) -> tuple[float | None, bool, dict[int, float]]:
    """Analiza 3 ventanas (20%, 50%, 75%) y devuelve (cutoff_khz, is_brick_wall, bands_db)."""
    dur = duration_sec or 90.0
    if dur < 18.0:
        starts = [0.0]
    else:
        starts = [dur * 0.20, dur * 0.50, dur * 0.72]

    all_samples: list[float] = []
    for st in starts:
        all_samples.extend(_decode_pcm_window(file_path, st, dur_sec=3.5))
    if len(all_samples) < 2048:
        return None, False, {}

    bins = _compute_spectrum_db(all_samples, sr=44100, n_fft=2048)
    if not bins:
        return None, False, {}

    bands: dict[int, float] = {}
    for khz in range(12, 22):
        vals = [db for f, db in bins if khz * 1000 <= f < (khz + 1) * 1000]
        bands[khz] = round(sum(vals) / len(vals), 1) if vals else -120.0

    # Corte espectral: frecuencia más alta (>=10 kHz) con energía relevante por encima del suelo de ruido (-68 dB)
    cutoff_khz = 10.0
    for f, db in bins:
        if f >= 10000 and db > -68.0:
            cutoff_khz = f / 1000.0
    cutoff_khz = round(cutoff_khz, 2)

    # Detectar muro seco (caída brusca >28 dB en 1 kHz justo tras el corte entre 15 y 19 kHz)
    c_int = int(cutoff_khz)
    is_brick_wall = False
    if 14 <= c_int <= 19:
        before = bands.get(max(12, c_int - 1), -120.0)
        after = bands.get(min(21, c_int + 1), -120.0)
        if (before - after) >= 28.0 and after <= -90.0:
            is_brick_wall = True

    return cutoff_khz, is_brick_wall, bands


def check_audio_quality(file_path: Path | str) -> dict[str, Any]:
    """
    Analiza un archivo de audio local y devuelve:
      verdict: 'real_320' | 'fake' | 'doubtful'
      label: etiqueta corta en español
      cutoff_khz: frecuencia de corte medida (ej. 20.1)
      bitrate_kbps: bitrate real medido
      is_brick_wall: True si tiene corte seco artificial
      lame_lowpass_khz: lowpass de cabecera LAME si existe
      reason: explicación breve y clara
    """
    p = Path(file_path)
    if not p.is_file():
        return {
            "filename": p.name, "path": str(p), "verdict": "fake",
            "label": "Archivo no encontrado", "cutoff_khz": None,
            "bitrate_kbps": None, "is_brick_wall": False,
            "lame_lowpass_khz": None, "reason": "El archivo no existe.",
        }

    info = _probe_basic_info(p)
    ext = p.suffix.lower()
    is_lossless = ext in LOSSLESS_EXTENSIONS
    br = info["bitrate_kbps"]
    lame_lp = _read_lame_lowpass_khz(p)
    cutoff, brick, _bands = _analyze_spectrum(p, info["duration_sec"])

    verdict = "doubtful"
    label = "Dudoso"
    reason = ""

    if cutoff is None:
        verdict = "doubtful"
        label = "Dudoso"
        reason = "No se pudo medir el espectro de audio."
    elif is_lossless:
        if cutoff >= 19.3:
            verdict = "real_320"
            label = "Lossless / 320 real"
            reason = f"Audio sin pérdida con espectro hasta {cutoff:.1f} kHz."
        elif cutoff < 17.5:
            verdict = "fake"
            label = "Falso lossless"
            reason = f"Corte bajo en {cutoff:.1f} kHz (probable origen 128–160 kbps)."
        else:
            verdict = "doubtful"
            label = "Dudoso"
            reason = f"Espectro hasta {cutoff:.1f} kHz (master suave o origen ~192 kbps)."
    else:
        if br is not None and br < 240:
            verdict = "fake"
            label = f"No es 320 ({br}k)"
            reason = f"Bitrate real {br} kbps, corte en {cutoff:.1f} kHz."
        elif lame_lp is not None and lame_lp <= 17.5 and cutoff < 19.3:
            verdict = "fake"
            label = "Falso 320"
            reason = f"Cabecera LAME con filtro lowpass en {lame_lp:.1f} kHz (corte {cutoff:.1f} kHz)."
        elif cutoff < 17.6 or (brick and cutoff < 18.8):
            verdict = "fake"
            label = "Falso 320"
            wall_txt = " (muro seco)" if brick else ""
            reason = f"Corte espectral en {cutoff:.1f} kHz{wall_txt}: típico de 128–160 kbps re-codificado."
        elif cutoff >= 19.3:
            verdict = "real_320"
            label = "320 real"
            reason = f"Espectro completo hasta {cutoff:.1f} kHz ({br or 320} kbps)."
        else:
            verdict = "doubtful"
            label = "Dudoso"
            reason = f"Corte en {cutoff:.1f} kHz: puede ser master oscuro o fuente ~192–256 kbps."

    return {
        "filename": p.name,
        "path": str(p),
        "codec": info["codec"].upper(),
        "bitrate_kbps": br,
        "duration_sec": info["duration_sec"],
        "cutoff_khz": cutoff,
        "is_brick_wall": brick,
        "lame_lowpass_khz": lame_lp,
        "verdict": verdict,
        "label": label,
        "reason": reason,
    }


def check_audio_files_batch(paths: list[Path | str]) -> list[dict[str, Any]]:
    return [check_audio_quality(p) for p in paths]
