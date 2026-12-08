from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
import math
import os
from pathlib import Path
import re
import sys
import threading
from typing import Any, Callable

import librosa
from mutagen import File as MutagenFile
import numpy as np
from scipy.signal import resample_poly
import soundfile as sf

from app.apps.rekordbox.metadata_cleaner import clean_artist_title, strip_spotdl_marker


# Perfiles armónicos de Krumhansl-Schmuckler (C, C#, D, D#, E, F, F#, G, G#, A, A#, B)
_KS_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
_KS_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

# Rueda Camelot para las 12 clases tonales (índice 0 = C ... 11 = B)
_CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
_CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]

_KEY_TO_CAMELOT: dict[str, str] = {
    "c": "8B", "cmaj": "8B", "cmajor": "8B", "am": "8A", "amin": "8A", "aminor": "8A",
    "g": "9B", "gmaj": "9B", "em": "9A", "emin": "9A",
    "d": "10B", "dmaj": "10B", "bm": "10A", "bmin": "10A",
    "a": "11B", "amaj": "11B", "f#m": "11A", "gbm": "11A",
    "e": "12B", "emaj": "12B", "c#m": "12A", "dbm": "12A",
    "b": "1B", "bmaj": "1B", "cb": "1B", "g#m": "1A", "abm": "1A",
    "f#": "2B", "gb": "2B", "d#m": "2A", "ebm": "2A",
    "db": "3B", "c#": "3B", "bbm": "3A", "a#m": "3A",
    "ab": "4B", "g#": "4B", "fm": "4A", "fmin": "4A",
    "eb": "5B", "d#": "5B", "cm": "5A", "cmin": "5A",
    "bb": "6B", "a#": "6B", "gm": "6A", "gmin": "6A",
    "f": "7B", "fmaj": "7B", "dm": "7A", "dmin": "7A",
}

_CAMELOT_REGEX = re.compile(r"^(1[0-2]|[1-9])[AB]$", re.IGNORECASE)


def normalize_camelot_key(raw_key: str) -> str:
    """Normaliza etiquetas musicales ('Am', 'F#m', '8A', 'C major') a formato Camelot ('8A')."""
    if not raw_key:
        return ""
    cleaned = raw_key.strip()
    if _CAMELOT_REGEX.match(cleaned):
        return cleaned.upper()
    compact = cleaned.lower().replace(" ", "").replace("-", "")
    return _KEY_TO_CAMELOT.get(compact, "")


def _detect_camelot_from_audio(y: np.ndarray, sr: int) -> str:
    """Estima la clave armónica Camelot (1A-12B) con resolución de semitono filtrando el subgrave del bombo."""
    try:
        spec_key = np.abs(librosa.stft(y, n_fft=4096, hop_length=2048)) ** 2
        # Ignorar frecuencias subgraves percusivas (<100 Hz) para evitar sesgo del kick
        cutoff_bin = int(100.0 / (sr / 4096.0))
        spec_key[:cutoff_bin, :] = 0.0
        chroma = librosa.feature.chroma_stft(S=spec_key, sr=sr, n_fft=4096)
        profile = np.mean(chroma, axis=1)
        if float(np.sum(profile)) <= 1e-9:
            return "8A"
        profile_norm = (profile - np.mean(profile)) / (np.std(profile) + 1e-9)
        maj_norm = (_KS_MAJOR - np.mean(_KS_MAJOR)) / np.std(_KS_MAJOR)
        min_norm = (_KS_MINOR - np.mean(_KS_MINOR)) / np.std(_KS_MINOR)

        best_score = -1e9
        best_camelot = "8A"
        for shift in range(12):
            maj_corr = float(np.dot(profile_norm, np.roll(maj_norm, shift)))
            if maj_corr > best_score:
                best_score = maj_corr
                best_camelot = _CAMELOT_MAJOR[shift]
            min_corr = float(np.dot(profile_norm, np.roll(min_norm, shift)))
            if min_corr > best_score:
                best_score = min_corr
                best_camelot = _CAMELOT_MINOR[shift]
        return best_camelot
    except Exception:
        return "8A"


def _resample_columns(arr: np.ndarray, target_len: int) -> np.ndarray:
    """Re-muestrea por bloques máximos/medios una serie 1D a target_len columnas exactas."""
    n = len(arr)
    if n == 0:
        return np.zeros(target_len, dtype=np.float32)
    if n == target_len:
        return arr.astype(np.float32)
    idx = np.linspace(0, n, target_len + 1, dtype=np.int64)
    out = np.empty(target_len, dtype=np.float32)
    for i in range(target_len):
        a, b = int(idx[i]), int(idx[i + 1])
        if b <= a:
            b = min(n, a + 1)
        out[i] = float(np.max(arr[a:b]))
    return out


def compute_pioneer_waveforms(spec: np.ndarray) -> dict[str, np.ndarray]:
    """
    Genera todas las envolventes de forma de onda requeridas por Pioneer CDJ/XDJ
    a resolución exacta de 150 medio-frames/segundo (PWAV, PWV2, PWV3, PWV4, PWV5, PWV6, PWV7).
    """
    n_frames = max(1, spec.shape[1])
    # Bandas de frecuencia para sr=22050, n_fft=512 (resolución ~43.07 Hz/bin)
    low = np.mean(spec[1:7, :], axis=0)      # ~43 - 260 Hz (Bombo / Subgrave)
    mid = np.mean(spec[7:58, :], axis=0)     # ~260 - 2500 Hz (Voces / Sintetizadores)
    high = np.mean(spec[58:, :], axis=0)     # ~2500 - 11025 Hz (Hi-hats / Brillo)
    total = 0.50 * low + 0.35 * mid + 0.15 * high

    def _norm(v: np.ndarray) -> np.ndarray:
        ref = float(np.percentile(v, 98)) if len(v) > 0 else 1.0
        if ref <= 1e-9:
            ref = 1.0
        return np.clip(v / ref, 0.0, 1.0)

    low_n = _norm(low)
    mid_n = _norm(mid)
    high_n = _norm(high)
    tot_n = _norm(total)
    whiteness_f = np.clip(0.6 * high_n + 0.4 * mid_n, 0.0, 1.0)

    # 1. PWV3: Detalle monocromo azul/blanco (150 columnas/s): height 0..31, whiteness 0..7
    pwv3_h = np.rint(tot_n * 31).astype(np.uint8)
    pwv3_w = np.rint(whiteness_f * 7).astype(np.uint8)
    pwv3 = np.stack([pwv3_h, pwv3_w], axis=1)

    # 2. PWAV: Vista previa completa monocromo (400 columnas exactas)
    pwav_h = np.rint(_resample_columns(tot_n, 400) * 31).astype(np.uint8)
    pwav_w = np.rint(_resample_columns(whiteness_f, 400) * 7).astype(np.uint8)
    pwav = np.stack([pwav_h, pwav_w], axis=1)

    # 3. PWV2: Vista previa miniatura CDJ (100 columnas exactas, height 0..15)
    pwv2 = np.rint(_resample_columns(tot_n, 100) * 15).astype(np.uint8)

    # 4. PWV5: Detalle RGB NXS2/CDJ-3000 (red 0..7, green 0..7, blue 0..7, height 0..31)
    pwv5 = np.stack([
        np.rint(low_n * 7).astype(np.uint8),
        np.rint(mid_n * 7).astype(np.uint8),
        np.rint(high_n * 7).astype(np.uint8),
        pwv3_h,
    ], axis=1)

    # 5. PWV4: Vista previa RGB (1200 columnas exactas, rango seguro 0..127 para i8/u8)
    low_1200 = _resample_columns(low_n, 1200)
    mid_1200 = _resample_columns(mid_n, 1200)
    high_1200 = _resample_columns(high_n, 1200)
    tot_1200 = _resample_columns(tot_n, 1200)
    pwv4 = np.stack([
        np.rint(low_1200 * 120).astype(np.uint8),
        np.rint(low_1200 * 110).astype(np.uint8),
        np.rint(mid_1200 * 115).astype(np.uint8),
        np.rint(high_1200 * 115).astype(np.uint8),
        np.rint(tot_1200 * 120).astype(np.uint8),
        np.zeros(1200, dtype=np.uint8),
    ], axis=1)

    # 6. PWV6 & PWV7: Forma de onda 3-Bandas (CDJ-3000 / XDJ-RX3 / XDJ-AZ) -> (mid, high, low) 0..255
    pwv6 = np.stack([
        np.rint(mid_1200 * 220).astype(np.uint8),
        np.rint(high_1200 * 210).astype(np.uint8),
        np.rint(low_1200 * 240).astype(np.uint8),
    ], axis=1)

    pwv7 = np.stack([
        np.rint(mid_n * 220).astype(np.uint8),
        np.rint(high_n * 210).astype(np.uint8),
        np.rint(low_n * 240).astype(np.uint8),
    ], axis=1)

    return {
        "pwav": pwav,
        "pwv2": pwv2,
        "pwv3": pwv3,
        "pwv4": pwv4,
        "pwv5": pwv5,
        "pwv6": pwv6,
        "pwv7": pwv7,
    }


def detect_codec_padding_ms(file_path: Path, y: np.ndarray, sr: int) -> int:
    """
    Detecta el padding de silencio inicial (~20-50 ms) añadido por codificadores MP3/AAC
    para anclar el Beatgrid sobre la señal real de audio.
    """
    ext = file_path.suffix.lower()
    if ext == ".mp3":
        try:
            from mutagen.mp3 import MP3
            mp3_info = getattr(MP3(file_path), "info", None)
            enc_delay = int(getattr(mp3_info, "encoder_delay", 0) or 0)
            enc_sr = int(getattr(mp3_info, "sample_rate", 44100) or 44100)
            if 0 < enc_delay <= 4096:
                return int(round((enc_delay / enc_sr) * 1000.0))
        except Exception:
            pass
    if ext not in (".mp3", ".m4a", ".mp4"):
        return 0
    max_samples = min(len(y), int(0.080 * sr))
    if max_samples <= 0:
        return 0
    peak = float(np.max(np.abs(y))) or 1.0
    active = np.flatnonzero(np.abs(y[:max_samples]) > peak * 0.0012)
    if len(active) > 0:
        lead_ms = int(round((int(active[0]) / float(sr)) * 1000.0))
        if 10 <= lead_ms <= 60:
            return lead_ms
    return 0


def _backtrack_attack_start_sec(
    y: np.ndarray,
    sr: int,
    cand_sec: float,
    max_back_ms: float = 25.0,
) -> float:
    """
    Retrocede desde el pico de ataque hacia el inicio real de la subida de la onda
    (cruce por cero previo al 15% del pico local) para disparo instantáneo en CDJ.
    """
    n = len(y)
    if n < 128:
        return max(0.0, cand_sec)
    center = int(round(cand_sec * sr))
    half_win = int(round(0.030 * sr))
    lo = max(0, center - half_win)
    hi = min(n, center + half_win)
    if hi - lo < 16:
        return max(0.0, cand_sec)

    seg = np.abs(y[lo:hi])
    peak = float(np.max(seg))
    if peak <= 1e-6:
        return max(0.0, cand_sec)

    # Buscar el inicio del ataque (>15% del pico local) y retroceder al cruce por cero
    rise = np.flatnonzero(seg >= 0.15 * peak)
    if len(rise) == 0:
        return max(0.0, cand_sec)
    idx = lo + int(rise[0])
    limit = max(0, idx - int(round((max_back_ms / 1000.0) * sr)))
    for j in range(idx, limit, -1):
        if y[j] * y[j - 1] <= 0.0:
            idx = j
            break
    return max(0.0, float(idx) / float(sr))


def estimate_beatgrid_rekordbox(
    y_44k: np.ndarray,
    sr: int = 44100,
    bpm_min: float = 75.0,
    bpm_max: float = 160.0,
    codec_pad_ms: int = 0,
) -> tuple[float, int]:
    """
    Pipeline de 4 pasos estilo Rekordbox para Beatgrid sin deriva (Zero-Drift Grid):
      1. Envolvente de ataque enfocada en subgraves/bombo (20-150 Hz) + BPM global con ajuste de octava (75-160 BPM)
         y cuantización a .00 / .50 si está dentro de ±0.04 BPM (o entero dentro de ±0.08 BPM).
      2. Intervalo exacto beat_interval_ms = 60000.0 / BPM.
      3. Fase y Downbeat en [0, 4 * beat_interval_ms] tras el silencio inicial, puntuando impacto de bombo
         y novedad de frase cada 16 y 32 beats (4 y 8 compases) + backtrack al cruce por cero.
      4. Retorno de (bpm, first_downbeat_ms) para generar progresión aritmética exacta PQTZ sin deriva.
    """
    n_fft = 2048
    hop = 256
    if len(y_44k) < sr:
        y_44k = np.pad(y_44k, (0, sr - len(y_44k)))

    # Acotar a los primeros 180 s para evitar bloqueo de CPU/RAM en Extended Mixes de 7-10 min
    max_analysis_samples = int(180.0 * sr)
    y_seg = y_44k[:max_analysis_samples] if len(y_44k) > max_analysis_samples else y_44k

    spec = np.abs(librosa.stft(y_seg, n_fft=n_fft, hop_length=hop, center=True))
    spec_db = librosa.amplitude_to_db(spec, ref=np.max)
    # A sr=44100, n_fft=2048 -> 21.53 Hz/bin -> bins 1..7 cubren ~21.5 Hz - 150.7 Hz (bombo/subgrave)
    bin_lo = max(1, int(round(20.0 / (float(sr) / n_fft))))
    bin_hi = max(bin_lo + 1, int(round(150.0 / (float(sr) / n_fft))) + 1)
    low_db = spec_db[bin_lo:bin_hi, :] if spec_db.shape[0] > bin_hi else spec_db
    onset_low = librosa.onset.onset_strength(S=low_db, sr=sr, hop_length=hop)
    onset_full = librosa.onset.onset_strength(S=spec_db, sr=sr, hop_length=hop)
    onset_env = 0.82 * onset_low + 0.18 * onset_full

    tempo, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, hop_length=hop)
    raw_bpm = float(np.atleast_1d(tempo)[0])
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)

    if len(beat_times) >= 5:
        diffs = np.diff(beat_times)
        med_diff = float(np.median(diffs))
        if med_diff > 1e-3:
            inliers = diffs[np.abs(diffs - med_diff) <= 0.08 * med_diff]
            period_sec = float(np.mean(inliers)) if len(inliers) >= 3 else med_diff
            beat_indices = np.rint((beat_times - beat_times[0]) / period_sec)
            if np.ptp(beat_indices) >= 4:
                slope, _ = np.polyfit(beat_indices, beat_times, 1)
                if slope > 1e-3:
                    period_sec = float(slope)
            raw_bpm = 60.0 / period_sec

    bpm = raw_bpm if raw_bpm > 0 else 120.0
    eff_min = max(60.0, float(bpm_min))
    eff_max = max(eff_min + 20.0, float(bpm_max))
    while 0 < bpm < eff_min:
        bpm *= 2.0
    while bpm > eff_max:
        bpm /= 2.0

    # Cuantización exacta a .00 o .50 (±0.04 BPM) y a entero exacto (±0.08 BPM)
    nearest_int = float(round(bpm))
    nearest_half = float(round(bpm * 2.0) / 2.0)
    if abs(bpm - nearest_int) <= 0.08:
        bpm = nearest_int
    elif abs(bpm - nearest_half) <= 0.04:
        bpm = nearest_half
    else:
        bpm = round(bpm, 2)

    beat_period = 60.0 / bpm
    fps = float(sr) / float(hop)
    n_frames = max(1, len(onset_low))
    dur_sec = float(n_frames) / fps

    low_env = np.mean(spec[bin_lo:bin_hi, :], axis=0) if spec.shape[0] > bin_hi else np.mean(spec, axis=0)
    tot_env = np.mean(spec, axis=0)
    onset_norm = onset_low / (float(np.max(onset_low)) + 1e-9)
    low_norm = low_env / (float(np.max(low_env)) + 1e-9)
    tot_norm = tot_env / (float(np.max(tot_env)) + 1e-9)

    pad_sec = max(0.0, float(codec_pad_ms) / 1000.0)
    # Detectar inicio real de energía tras silencio inicial (trim silence)
    active_frames = np.flatnonzero(tot_norm > 0.03)
    trim_sec = max(pad_sec, float(active_frames[0]) / fps) if len(active_frames) > 0 else pad_sec
    search_start_sec = min(trim_sec, max(pad_sec, dur_sec * 0.25))

    # Fase 2: Búsqueda de sub-fase de pulso en [0, beat_period)
    best_offset = pad_sec % beat_period
    best_score = -1.0
    for off in np.linspace(0.0, beat_period, 200, endpoint=False):
        first_k = math.ceil(max(0.0, search_start_sec - float(off)) / beat_period)
        t_k = float(off) + np.arange(first_k, int(dur_sec / beat_period) + 1) * beat_period
        t_k = t_k[(t_k >= pad_sec) & (t_k < dur_sec)]
        if len(t_k) == 0:
            continue
        f_k = np.clip(np.rint(t_k * fps).astype(np.int64), 0, n_frames - 1)
        score = float(np.sum(onset_norm[f_k])) + 0.35 * float(np.sum(low_norm[f_k]))
        if score > best_score:
            best_score = score
            best_offset = float(off)

    # Backtrack al inicio real del ataque (zero-crossing) usando el golpe de bombo más claro
    cand_k = np.arange(best_offset, dur_sec, beat_period)
    cand_k = cand_k[cand_k >= search_start_sec]
    if len(cand_k) == 0:
        cand_k = np.arange(best_offset, dur_sec, beat_period)
    if len(cand_k) > 0:
        f_cand = np.clip(np.rint(cand_k * fps).astype(np.int64), 0, n_frames - 1)
        strongest_idx = int(np.argmax(low_norm[f_cand]))
        ref_t = float(cand_k[strongest_idx])
        bt_t = _backtrack_attack_start_sec(y_seg, sr, ref_t, max_back_ms=25.0)
        shift_sec = bt_t - ref_t
        if -0.025 <= shift_sec <= 0.010:
            best_offset = (best_offset + shift_sec) % beat_period

    # Fase 3: Selección de Downbeat (beat = 1, marca roja) en [0, 4 * beat_interval_ms]
    # evaluando energía de bombo + cambios de frase cada 16 y 32 beats (4 y 8 compases)
    bar_period = 4.0 * beat_period
    win_16b = max(1, int(round(16.0 * beat_period * fps)))
    win_32b = max(1, int(round(32.0 * beat_period * fps)))
    best_phase = 0
    best_novelty = -1.0

    # Alinear el primer candidato al primer golpe activo tras el silencio inicial
    base_first_beat = best_offset
    while base_first_beat < search_start_sec - 0.015:
        base_first_beat += beat_period

    for phase in range(4):
        t_bars = np.arange(base_first_beat + phase * beat_period, dur_sec, bar_period)
        if len(t_bars) == 0:
            continue
        f_bars = np.clip(np.rint(t_bars * fps).astype(np.int64), 0, n_frames - 1)
        kick_e = float(np.mean(low_norm[f_bars]))
        nov_sum = 0.0
        for idx_bar, fb in enumerate(f_bars):
            fb_i = int(fb)
            b16 = max(0, fb_i - win_16b)
            a16 = min(n_frames, fb_i + win_16b)
            before_low = float(np.mean(low_norm[b16:fb_i])) if fb_i > b16 else 0.0
            after_low = float(np.mean(low_norm[fb_i:a16])) if a16 > fb_i else 0.0
            before_tot = float(np.mean(tot_norm[b16:fb_i])) if fb_i > b16 else 0.0
            after_tot = float(np.mean(tot_norm[fb_i:a16])) if a16 > fb_i else 0.0
            phrase_w = 1.35 if (idx_bar % 4 == 0) else 1.0  # Peso extra cada 16/32 beats
            if idx_bar % 8 == 0 and fb_i > 0:
                b32 = max(0, fb_i - win_32b)
                a32 = min(n_frames, fb_i + win_32b)
                nov32 = abs(float(np.mean(tot_norm[fb_i:a32])) - float(np.mean(tot_norm[b32:fb_i]))) if a32 > fb_i > b32 else 0.0
                nov_sum += 0.45 * nov32
            nov_sum += phrase_w * (abs(after_low - before_low) + 0.5 * abs(after_tot - before_tot))
        nov_avg = nov_sum / float(len(f_bars))
        score = nov_avg + 0.42 * kick_e
        if score > best_novelty:
            best_novelty = score
            best_phase = phase

    downbeat_sec = base_first_beat + best_phase * beat_period
    # Retroceder en múltiplos exactos de 4 beats (1 compás) si hay audio rítmico previo cerca del inicio
    while downbeat_sec - bar_period >= pad_sec - 1e-4:
        downbeat_sec -= bar_period
    first_beat_ms = max(0, int(round(downbeat_sec * 1000.0)))
    return bpm, first_beat_ms


def estimate_beatgrid(
    spec: np.ndarray,
    sr: int,
    hop: int,
    bpm_min: float = 85.0,
    bpm_max: float = 175.0,
) -> tuple[float, int]:
    """
    Calcula el BPM real estabilizado (85-175 BPM, redondeo ±0.15 BPM a entero) y encuentra
    la fase exacta (Grid Phase Search de 100 desplazamientos en [0, T_beat)) maximizando
    la coincidencia con los bombos (<150 Hz) a lo largo de toda la canción.
    """
    spec_db = librosa.amplitude_to_db(spec, ref=np.max)
    # Banda grave (< ~150 Hz) para aislar bombos (kicks)
    low_band_db = spec_db[1:4, :] if spec_db.shape[0] > 4 else spec_db
    onset_low = librosa.onset.onset_strength(S=low_band_db, sr=sr, hop_length=hop)
    onset_full = librosa.onset.onset_strength(S=spec_db, sr=sr, hop_length=hop)
    onset_env = 0.75 * onset_low + 0.25 * onset_full

    tempo, beat_frames = librosa.beat.beat_track(
        onset_envelope=onset_env, sr=sr, hop_length=hop
    )
    raw_bpm = float(np.atleast_1d(tempo)[0])
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=hop)

    # Refinamiento por regresión sobre intervalos de pulso
    if len(beat_times) >= 5:
        diffs = np.diff(beat_times)
        med_diff = float(np.median(diffs))
        if med_diff > 1e-3:
            inliers = diffs[np.abs(diffs - med_diff) <= 0.08 * med_diff]
            period_sec = float(np.mean(inliers)) if len(inliers) >= 3 else med_diff
            beat_indices = np.rint((beat_times - beat_times[0]) / period_sec)
            if np.ptp(beat_indices) >= 4:
                slope, _ = np.polyfit(beat_indices, beat_times, 1)
                if slope > 1e-3:
                    period_sec = float(slope)
            raw_bpm = 60.0 / period_sec

    bpm = raw_bpm if raw_bpm > 0 else 120.0
    eff_min = max(85.0, float(bpm_min))
    eff_max = max(175.0, float(bpm_max))
    while 0 < bpm < eff_min:
        bpm *= 2.0
    while bpm > eff_max:
        bpm /= 2.0

    # Estabilización del BPM: redondeo a entero si está a ±0.15 BPM
    if abs(bpm - round(bpm)) <= 0.15:
        bpm = float(round(bpm))

    beat_period = 60.0 / bpm
    fps = float(sr) / float(hop)
    n_frames = max(1, len(onset_low))
    dur_sec = float(n_frames) / fps

    low_kick_env = np.mean(spec[1:4, :], axis=0) if spec.shape[0] > 4 else np.mean(spec, axis=0)
    low_kick_norm = low_kick_env / (float(np.max(low_kick_env)) + 1e-9)
    onset_low_norm = onset_low / (float(np.max(onset_low)) + 1e-9)

    # Búsqueda de fase exacta (Grid Phase Search: 100 desplazamientos en [0, T_beat))
    best_offset = 0.0
    best_score = -1.0
    for offset in np.linspace(0.0, beat_period, 100, endpoint=False):
        t_k = np.arange(float(offset), dur_sec, beat_period)
        if len(t_k) == 0:
            continue
        f_k = np.clip(np.rint(t_k * fps).astype(np.int64), 0, n_frames - 1)
        score = float(np.sum(onset_low_norm[f_k])) + 0.35 * float(np.sum(low_kick_norm[f_k]))
        if score > best_score:
            best_score = score
            best_offset = float(offset)

    # Detección del Compás 1 (Downbeat / Línea Roja) agrupando de 4 en 4
    best_phase = 0
    best_bar_score = -1.0
    for phase in range(4):
        t_bar = np.arange(best_offset + phase * beat_period, dur_sec, 4.0 * beat_period)
        if len(t_bar) == 0:
            continue
        f_bar = np.clip(np.rint(t_bar * fps).astype(np.int64), 0, n_frames - 1)
        f_prev = np.clip(f_bar - max(1, int(round(beat_period * fps))), 0, n_frames - 1)
        kick_energy = float(np.mean(low_kick_norm[f_bar]))
        onset_jump = float(np.mean(np.maximum(0.0, low_kick_norm[f_bar] - low_kick_norm[f_prev])))
        bar_score = kick_energy + 0.5 * onset_jump
        if bar_score > best_bar_score:
            best_bar_score = bar_score
            best_phase = phase

    downbeat_sec = best_offset + best_phase * beat_period
    first_beat_ms = max(0, int(round(downbeat_sec * 1000.0)))
    return bpm, first_beat_ms


def _safe_first_tag(meta: Any, key: str, default: str = "") -> str:
    val = meta.get(key)
    if isinstance(val, (list, tuple)):
        for item in val:
            if item and str(item).strip():
                return str(item).strip()
        return default
    if val and str(val).strip():
        return str(val).strip()
    return default


def _extract_cover_bytes(file_path: Path) -> bytes | None:
    """Extrae la carátula embebida (ID3 APIC, MP4 covr o FLAC picture) si existe."""
    try:
        raw = MutagenFile(file_path)
        if raw is None:
            return None
        # FLAC pictures
        if hasattr(raw, "pictures") and raw.pictures:
            return bytes(raw.pictures[0].data)
        tags = getattr(raw, "tags", None)
        if not tags:
            return None
        # MP4 / M4A covr
        if "covr" in tags and tags["covr"]:
            return bytes(tags["covr"][0])
        # ID3 APIC (MP3 / AIFF / WAV)
        for k, v in tags.items():
            if str(k).startswith("APIC") and hasattr(v, "data"):
                return bytes(v.data)
    except Exception:
        pass
    return None


def _parse_artist_title_from_stem(stem: str) -> tuple[str, str]:
    """Si el archivo se llama 'Artista - Canción', separa artista y título como respaldo."""
    stem = strip_spotdl_marker(stem)
    if " - " in stem:
        parts = stem.split(" - ", 1)
        if parts[0].strip() and parts[1].strip():
            return parts[0].strip(), parts[1].strip()
    return "Unknown Artist", stem.strip() or "Untitled"


def _fast_load_audio_pair(file_path: Path) -> tuple[np.ndarray, np.ndarray]:
    """
    Decodifica el archivo UNA SOLA VEZ con soundfile (C libsndfile ultrarrápido; respaldo librosa)
    y devuelve (y_22050, y_44100) en mono float32 evitando la doble decodificación bloqueante.
    """
    y_raw: np.ndarray | None = None
    sr_in: int = 44100
    try:
        data, sr_sf = sf.read(str(file_path), dtype="float32", always_2d=False)
        if data is not None and len(data) > 0:
            if data.ndim > 1:
                y_raw = np.mean(data, axis=1, dtype=np.float32)
            else:
                y_raw = np.asarray(data, dtype=np.float32)
            sr_in = int(sr_sf)
    except Exception:
        y_raw = None

    if y_raw is None:
        try:
            y_lib, sr_lib = librosa.load(str(file_path), sr=44100, mono=True)
            y_raw = np.asarray(y_lib, dtype=np.float32)
            sr_in = int(sr_lib)
        except Exception:
            zeros_22 = np.zeros(22050 * 5, dtype=np.float32)
            zeros_44 = np.zeros(44100 * 5, dtype=np.float32)
            return zeros_22, zeros_44

    if sr_in == 44100:
        y_44k = y_raw
    elif sr_in == 22050:
        y_22k = y_raw
        if len(y_22k) < 11025:
            y_22k = np.pad(y_22k, (0, 22050 - len(y_22k)))
        y_44k = resample_poly(y_22k, 2, 1).astype(np.float32)
        return y_22k, y_44k
    else:
        g = math.gcd(44100, sr_in)
        y_44k = resample_poly(y_raw, 44100 // g, sr_in // g).astype(np.float32)

    if len(y_44k) < 22050:
        y_44k = np.pad(y_44k, (0, 44100 - len(y_44k)))
    y_22k = resample_poly(y_44k, 1, 2).astype(np.float32)
    return y_22k, y_44k


def analyze_track(
    file_path: Path,
    bpm_min: float = 75.0,
    bpm_max: float = 160.0,
    include_waveforms: bool = True,
    cached_meta: dict[str, Any] | None = None,
    clean_metadata: bool = True,
) -> dict[str, Any]:
    """
    Extrae metadatos, carátula, duración, clave armónica Camelot, BPM cuantizado (Zero-Drift),
    primer golpe de compás (downbeat) y envolventes de forma de onda Pioneer en una sola lectura.
    """
    fallback_artist, fallback_title = _parse_artist_title_from_stem(file_path.stem)
    title = fallback_title
    artist = fallback_artist
    album = "Single"
    genre = "Electronic"
    key_text = ""
    bitrate_kbps = 320
    sample_rate_hz = 44100
    bit_depth = 16
    release_year = 0
    track_no = 0

    # 1. Lectura robusta de etiquetas y parámetros técnicos con Mutagen
    try:
        easy_meta = MutagenFile(file_path, easy=True)
        if easy_meta:
            title = _safe_first_tag(easy_meta, "title", title)
            artist = _safe_first_tag(easy_meta, "artist", artist)
            album = _safe_first_tag(easy_meta, "album", album)
            genre = _safe_first_tag(easy_meta, "genre", genre)
            raw_key = _safe_first_tag(easy_meta, "initialkey", "")
            key_text = normalize_camelot_key(raw_key)

            date_str = _safe_first_tag(easy_meta, "date", "")
            if len(date_str) >= 4 and date_str[:4].isdigit():
                release_year = int(date_str[:4])
            tr_str = _safe_first_tag(easy_meta, "tracknumber", "").split("/")[0]
            if tr_str.isdigit():
                track_no = int(tr_str)

        raw_audio = MutagenFile(file_path)
        if raw_audio is not None and getattr(raw_audio, "info", None) is not None:
            info_obj = raw_audio.info
            if getattr(info_obj, "bitrate", 0):
                bitrate_kbps = max(32, int(round(info_obj.bitrate / 1000)))
            if getattr(info_obj, "sample_rate", 0):
                sample_rate_hz = int(info_obj.sample_rate)
            if getattr(info_obj, "bits_per_sample", 0):
                bit_depth = int(info_obj.bits_per_sample)
    except Exception:
        pass

    if clean_metadata:
        artist, title = clean_artist_title(artist, title)

    cover_bytes = _extract_cover_bytes(file_path)
    size_bytes = file_path.stat().st_size

    if cached_meta and not include_waveforms:
        merged = dict(cached_meta)
        merged["path"] = file_path
        merged["cover_bytes"] = cover_bytes
        return merged

    # 2. Carga única ultrarrápida (evita doble librosa.load)
    sr_target = 22050
    hop = 147  # 22050 / 147 == 150.0 medio-frames Pioneer exactos por segundo
    y, y_44k = _fast_load_audio_pair(file_path)
    sr = sr_target

    duration_sec = float(len(y)) / float(sr)
    spec = np.abs(librosa.stft(y, n_fft=512, hop_length=hop, center=True))

    if cached_meta:
        bpm = float(cached_meta["bpm"])
        first_beat_ms = int(cached_meta["first_beat_ms"])
        key_text = str(cached_meta.get("key") or key_text or _detect_camelot_from_audio(y[: sr * 180], sr))
    else:
        try:
            pad_ms = detect_codec_padding_ms(file_path, y_44k, 44100)
            bpm, first_beat_ms = estimate_beatgrid_rekordbox(
                y_44k, sr=44100, bpm_min=bpm_min, bpm_max=bpm_max, codec_pad_ms=pad_ms
            )
        except Exception:
            bpm, first_beat_ms = estimate_beatgrid(spec, sr, hop, bpm_min, bpm_max)

        if not key_text:
            key_text = _detect_camelot_from_audio(y[: sr * 180], sr)

    waveforms = compute_pioneer_waveforms(spec) if include_waveforms else None

    return {
        "path": file_path,
        "filename": file_path.name,
        "title": title,
        "artist": artist,
        "album": album,
        "genre": genre,
        "key": key_text or "8A",
        "bpm": round(bpm, 2),
        "duration_sec": max(1, int(round(duration_sec))),
        "duration_ms": max(1000, int(round(duration_sec * 1000.0))),
        "first_beat_ms": first_beat_ms,
        "size_bytes": size_bytes,
        "bitrate": bitrate_kbps,
        "sample_rate": sample_rate_hz,
        "bit_depth": bit_depth,
        "release_year": release_year,
        "track_no": track_no,
        "cover_bytes": cover_bytes,
        "waveforms": waveforms,
    }


def _analyze_track_worker(task: tuple[str, float, float, bool, dict[str, Any] | None, bool]) -> dict[str, Any]:
    """Worker de nivel superior serializable (pickle) para ProcessPoolExecutor en Windows."""
    path_str, bpm_min, bpm_max, include_wf, cached_meta, clean_meta = task
    return analyze_track(
        Path(path_str),
        bpm_min=bpm_min,
        bpm_max=bpm_max,
        include_waveforms=include_wf,
        cached_meta=cached_meta,
        clean_metadata=clean_meta,
    )


def analyze_tracks_parallel(
    paths: list[Path],
    bpm_min: float = 75.0,
    bpm_max: float = 160.0,
    include_waveforms: bool = True,
    clean_metadata: bool = True,
    cached_lookup: Callable[[Path], dict[str, Any] | None] | None = None,
    progress_callback: Callable[[int, int, Path, dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
    timeout_per_track_sec: float = 90.0,
) -> dict[Path, dict[str, Any]]:
    """
    Analiza múltiples pistas en paralelo usando ProcessPoolExecutor (todos los núcleos de CPU)
    con timeout de seguridad por canción y respaldo automático a hilos si el entorno lo restringe.
    """
    unique_paths = list(dict.fromkeys(p for p in paths if p.exists()))
    total = len(unique_paths)
    if total == 0:
        return {}

    results: dict[Path, dict[str, Any]] = {}
    if total == 1:
        p0 = unique_paths[0]
        cached0 = cached_lookup(p0) if cached_lookup else None
        info0 = analyze_track(
            p0, bpm_min=bpm_min, bpm_max=bpm_max,
            include_waveforms=include_waveforms, cached_meta=cached0, clean_metadata=clean_metadata,
        )
        results[p0] = info0
        if progress_callback:
            progress_callback(1, 1, p0, info0)
        return results

    cpu_cores = os.cpu_count() or 2
    max_workers = max(1, min(cpu_cores, 6, total))
    tasks = [
        (str(p), float(bpm_min), float(bpm_max), bool(include_waveforms), (cached_lookup(p) if cached_lookup else None), bool(clean_metadata))
        for p in unique_paths
    ]

    use_processes = not getattr(sys, "frozen", False)
    executor_cls = ProcessPoolExecutor if use_processes else ThreadPoolExecutor
    done_count = 0

    try:
        with executor_cls(max_workers=max_workers) as pool:
            fut_to_path = {pool.submit(_analyze_track_worker, t): Path(t[0]) for t in tasks}
            for fut in as_completed(fut_to_path):
                p = fut_to_path[fut]
                if cancel_event and cancel_event.is_set():
                    pool.shutdown(wait=False, cancel_futures=True)
                    break
                try:
                    info = fut.result(timeout=timeout_per_track_sec)
                except (FuturesTimeoutError, Exception):
                    # Respaldo individual seguro sin formas de onda pesadas si falló un worker
                    info = analyze_track(
                        p, bpm_min=bpm_min, bpm_max=bpm_max,
                        include_waveforms=include_waveforms, cached_meta=None, clean_metadata=clean_metadata,
                    )
                results[p] = info
                done_count += 1
                if progress_callback:
                    progress_callback(done_count, total, p, info)
    except Exception:
        # Si ProcessPoolExecutor no pudo arrancar en un entorno restringido, usar ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=max_workers) as tpool:
            fut_to_path = {
                tpool.submit(_analyze_track_worker, t): Path(t[0])
                for t in tasks if Path(t[0]) not in results
            }
            for fut in as_completed(fut_to_path):
                p = fut_to_path[fut]
                if cancel_event and cancel_event.is_set():
                    break
                info = fut.result(timeout=timeout_per_track_sec)
                results[p] = info
                done_count += 1
                if progress_callback:
                    progress_callback(done_count, total, p, info)

    return results
