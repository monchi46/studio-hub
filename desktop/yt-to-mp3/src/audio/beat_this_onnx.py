"""
Beat This! (CPJKU, ISMIR 2024) vía ONNX Runtime: beats + downbeats generales.

Modelo `final0`/`small0` de Foscarin, Schlüter y Widmer (Institute of
Computational Perception, JKU Linz), código y pesos MIT:
https://github.com/CPJKU/beat_this — conversión ONNX de la comunidad
(nilsbc/beat-this-onnx en Hugging Face), verificada por SHA-256 en build.py.
Los archivos .onnx NO van en el repo: build.py los descarga al compilar.

Mejoras de post-procesado:
- Cálculo de BPM por índice real de beat (k_i = round((t - t_ref) / T0)),
  inmune a intros largos, breakdowns y beats omitidos.
- Resolución de octava (x2 / /2) usando la cadencia real de downbeats del modelo.
- Redondeo inteligente a BPM entero si la deriva acumulada en toda la pista es < 35 ms.
- Rejilla uniforme cuantizada para CDJ/XDJ (sin jitter de ±20 ms) con micro-ajuste
  de fase (±30 ms) al ataque de graves (bombo).
"""
from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import threading
from typing import Any

_SR = 22050
_FRAME = 0.02  # hop 441 / 22050 = 50 fps
_CHUNK = 1500  # frames por llamada (30 s), como la inferencia oficial
_OVERLAP = 250
_LOCK = threading.Lock()
_SESSIONS: dict[str, Any] | None = None
_SESSIONS_TRIED = False


def _models_dir() -> Path | None:
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "models")
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "models")
    root = Path(__file__).resolve().parents[2]
    candidates.append(root / "models")
    env = os.environ.get("YTTO_BEAT_MODELS")
    if env:
        candidates.insert(0, Path(env))
    for c in candidates:
        if (c / "logmel.onnx").is_file() and any(c.glob("beat_this_*.onnx")):
            return c
    return None


def _sessions() -> dict[str, Any] | None:
    global _SESSIONS, _SESSIONS_TRIED
    with _LOCK:
        if _SESSIONS_TRIED:
            return _SESSIONS
        _SESSIONS_TRIED = True
        try:
            import onnxruntime as ort

            mdir = _models_dir()
            if mdir is None:
                return None
            opts = ort.SessionOptions()
            # Acotar hilos CPU (2-3) para no congelar el PC en playlists grandes
            opts.intra_op_num_threads = max(1, min(3, (os.cpu_count() or 4) // 2 or 2))
            sessions: dict[str, Any] = {
                "logmel": ort.InferenceSession(
                    str(mdir / "logmel.onnx"), opts, providers=["CPUExecutionProvider"]
                )
            }
            for name in ("small0", "final0"):
                path = mdir / f"beat_this_{name}.onnx"
                if path.is_file():
                    sessions[name] = ort.InferenceSession(
                        str(path), opts, providers=["CPUExecutionProvider"]
                    )
            if len(sessions) < 2:
                return None
            _SESSIONS = sessions
        except Exception:
            _SESSIONS = None
        return _SESSIONS


def _decode_mono(path: str, ffmpeg: str | None) -> Any:
    import numpy as np

    if not ffmpeg:
        return None
    kw: dict[str, Any] = {"capture_output": True, "timeout": 120}
    if sys.platform == "win32":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(
        [ffmpeg, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(_SR),
         "-f", "f32le", "-"],
        **kw,
    )
    if proc.returncode != 0 or len(proc.stdout) < _SR * 4 * 5:
        return None
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def _peaks(logits: Any) -> tuple[Any, Any]:
    import numpy as np

    prob = 1.0 / (1.0 + np.exp(-np.clip(logits, -30, 30)))
    idx: list[int] = []
    for i in range(1, len(prob) - 1):
        if prob[i] > 0.5 and prob[i] >= prob[i - 1] and prob[i] >= prob[i + 1]:
            if idx and i - idx[-1] < 5:  # mínimo 100 ms entre beats
                if prob[i] > prob[idx[-1]]:
                    idx[-1] = i
            else:
                idx.append(i)
    frames = np.array(idx, dtype=float)
    return frames * _FRAME, prob[idx] if idx else np.array([])


def _robust_bpm(beats: Any) -> tuple[float, float, float]:
    """Calcula BPM exacto resistente a intros, silencios y breakdowns.

    En vez de asumir índices consecutivos `arange(len(beats))` (que se rompe
    en cuanto falta un solo beat), estima el periodo modal T0 desde los
    intervalos locales `diff(beats)`, asigna a cada beat su índice real
    `k_i = round((t_i - t_ref) / T0)` y ajusta una regresión lineal robusta
    sobre los inliers.

    Devuelve (bpm, residuo_mad_seg, phase_ref_seg).
    """
    import numpy as np

    if len(beats) < 8:
        return 0.0, 1.0, 0.0

    y = np.sort(beats.astype(float))
    dts = np.diff(y)
    valid_dt = dts[(dts >= 0.25) & (dts <= 1.5)]
    if len(valid_dt) < 6:
        return 0.0, 1.0, float(y[0])

    # Moda robusta del periodo (histograma fino de 5 ms) para ignorar saltos de breakdown
    bins = np.arange(0.25, 1.51, 0.005)
    hist, edges = np.histogram(valid_dt, bins=bins)
    # Suavizado ligero de 3 bins para absorber cuantización de 20 ms
    smooth = np.convolve(hist.astype(float), [0.25, 0.5, 0.25], mode="same")
    peak_bin = int(np.argmax(smooth))
    t_mode = float(0.5 * (edges[peak_bin] + edges[peak_bin + 1]))

    near = valid_dt[np.abs(valid_dt - t_mode) <= max(0.045, t_mode * 0.08)]
    # Media recortada (no mediana): la cuantización a frames de 20 ms hace que la
    # mediana se pegue a 0.42s (142.86 BPM) para un 140 BPM real (0.4286s), mientras
    # que la media promedia 0.42 y 0.44 cancelando el error de cuantización.
    t0 = float(np.mean(near)) if len(near) >= 4 else t_mode
    if t0 <= 0:
        return 0.0, 1.0, float(y[0])

    # Referencia estable en el medio de la zona con beats regulares
    t_ref = float(y[len(y) // 2])
    slope = t0
    intercept = t_ref

    for _ in range(5):
        k = np.round((y - intercept) / slope)
        pred = intercept + k * slope
        resid = y - pred
        keep = np.abs(resid) < min(0.055, slope * 0.14)
        if keep.sum() < 8:
            break
        k_in = k[keep]
        y_in = y[keep]
        if np.ptp(k_in) < 4:
            break
        slope, intercept = np.polyfit(k_in, y_in, 1)
        if slope <= 0:
            return 0.0, 1.0, t_ref

    if slope <= 0:
        return 0.0, 1.0, t_ref

    k_final = np.round((y - intercept) / slope)
    resid_all = y - (intercept + k_final * slope)
    inliers = np.abs(resid_all) < min(0.055, slope * 0.14)
    if inliers.sum() < 6:
        return 60.0 / slope, float(np.median(np.abs(resid_all))), float(intercept)

    mad = float(np.median(np.abs(resid_all[inliers])))
    bpm = 60.0 / slope

    # Redondeo inteligente a BPM entero (música de DAW): si está a <0.15 BPM
    # de un entero y la deriva p90 en todos los inliers queda < 35 ms, fijarlo.
    nearest_int = round(bpm)
    if abs(bpm - nearest_int) < 0.15 and nearest_int >= 40:
        int_slope = 60.0 / nearest_int
        int_intercept = float(np.median(y[inliers] - k_final[inliers] * int_slope))
        int_resid = np.abs(y[inliers] - (int_intercept + k_final[inliers] * int_slope))
        if float(np.percentile(int_resid, 90)) < 0.035:
            bpm = float(nearest_int)
            intercept = int_intercept
            mad = float(np.median(int_resid))

    return bpm, mad, float(intercept)


def _resolve_octave_from_downbeats(bpm: float, downs: Any) -> tuple[float, bool]:
    """Comprueba si los downbeats del propio modelo indican doble tiempo (8 beats/compás)
    o medio tiempo (2 beats/compás). Devuelve (factor_octava, confirmado_por_downbeats)."""
    import numpy as np

    if bpm <= 0 or len(downs) < 4:
        return 1.0, False
    period = 60.0 / bpm
    d_dts = np.diff(np.sort(downs.astype(float)))
    bpb = d_dts / period  # beats por compás medidos entre downbeats consecutivos
    plausible = bpb[(bpb >= 1.4) & (bpb <= 10.5)]
    if len(plausible) < 3:
        return 1.0, False
    med_bpb = float(np.median(plausible))
    # 4/4 estándar => ~4 beats por downbeat
    if 3.4 <= med_bpb <= 4.6:
        return 1.0, True
    # Doble tiempo (ej. dembow 92 detectado a 184) => ~8 beats entre downbeats
    if 6.8 <= med_bpb <= 9.2 and bpm >= 135.0:
        return 0.5, True
    # Medio tiempo (ej. trap 140 detectado a 70) => ~2 beats entre downbeats
    if 1.65 <= med_bpb <= 2.35 and bpm <= 95.0:
        return 2.0, True
    return 1.0, False


def _micro_align_to_kick(audio: Any, anchor: float, period: float, duration: float) -> float:
    """Micro-ajusta el downbeat (±30 ms) al ataque de graves (bombo) usando
    energía de baja frecuencia promediada sobre varios compases regulares."""
    import numpy as np

    if audio is None or len(audio) < _SR * 4 or period <= 0:
        return anchor
    try:
        # Submuestreo simple por media móvil (filtro paso-bajo ~200 Hz)
        win_lp = max(1, int(_SR / 360))
        kernel = np.ones(win_lp, dtype=np.float32) / win_lp
        low = np.convolve(audio, kernel, mode="same")
        # Envolvente de energía en pasos de 2 ms
        hop = max(1, int(_SR * 0.002))
        n_frames = len(low) // hop
        if n_frames < 100:
            return anchor
        sq = (low[: n_frames * hop].reshape(n_frames, hop) ** 2).mean(axis=1)
        onset = np.maximum(0.0, np.diff(np.sqrt(sq + 1e-12), prepend=0.0))

        # Promediar la ventana ±30 ms alrededor de hasta 24 compases desde anchor
        bar = 4.0 * period
        radius = 15  # 15 * 2 ms = ±30 ms
        acc = np.zeros(2 * radius + 1, dtype=np.float64)
        count = 0
        t = anchor
        while t < duration - 0.1 and count < 24:
            idx = int(round(t * _SR / hop))
            if radius <= idx < len(onset) - radius - 1:
                acc += onset[idx - radius : idx + radius + 1]
                count += 1
            t += bar
        if count < 3 or float(acc.max()) <= 1e-6:
            return anchor
        # Buscar el pico más fuerte y retroceder al flanco de ataque (50 % del pico)
        peak_i = int(np.argmax(acc))
        thresh = 0.45 * acc[peak_i]
        attack_i = peak_i
        while attack_i > 0 and acc[attack_i - 1] >= thresh:
            attack_i -= 1
        shift_sec = (attack_i - radius) * (hop / _SR)
        if abs(shift_sec) <= 0.032:
            return max(0.0, anchor + shift_sec)
        return anchor
    except Exception:
        return anchor


def analyze_beat_this(path: str, ffmpeg: str | None) -> dict[str, Any] | None:
    """Beats/downbeats del modelo o None si no se puede (fallback al bridge)."""
    try:
        import numpy as np

        sessions = _sessions()
        if not sessions:
            return None
        audio = _decode_mono(path, ffmpeg)
        if audio is None:
            return None
        duration = len(audio) / _SR
        # Log-mel por trozos de 30 s: el grafo entero con temas largos
        # dispara la memoria de la convolución DFT.
        mel_parts = []
        step = _CHUNK * 441
        for start in range(0, len(audio), step):
            chunk = audio[start:start + step]
            if len(chunk) < 4410:
                break
            mel_parts.append(sessions["logmel"].run(None, {"audio": chunk[None, :]})[0])
        if not mel_parts:
            return None
        mel = np.concatenate(mel_parts, axis=0).astype(np.float32)

        # Preferir small0 si está disponible (más rápido y ligero), sino final0
        model_name = "small0" if "small0" in sessions else "final0"
        model = sessions[model_name]
        beat_logits = np.zeros(len(mel))
        down_logits = np.zeros(len(mel))
        weight = np.zeros(len(mel))
        stride = _CHUNK - _OVERLAP
        for start in range(0, max(1, len(mel) - _OVERLAP), stride):
            chunk = mel[start:start + _CHUNK][None]
            b, d = model.run(None, {"mel": chunk})
            n = chunk.shape[1]
            w = np.ones(n)
            ramp = min(125, n // 4)
            if ramp > 0:
                w[:ramp] = np.linspace(0.05, 1.0, ramp)
                w[-ramp:] = np.linspace(1.0, 0.05, ramp)
            if start == 0:
                w[:ramp] = 1.0
            if start + _CHUNK >= len(mel):
                w[-ramp:] = 1.0
            beat_logits[start:start + n] += b[0] * w
            down_logits[start:start + n] += d[0] * w
            weight[start:start + n] += w
            if start + _CHUNK >= len(mel):
                break
        beat_logits /= np.maximum(weight, 1e-6)
        down_logits /= np.maximum(weight, 1e-6)

        beats, beat_prob = _peaks(beat_logits)
        downs, down_prob = _peaks(down_logits)
        bpm, mad, phase_ref = _robust_bpm(beats)
        if bpm <= 0:
            return None

        # Comprobar si los downbeats del propio modelo revelan doble o medio tiempo
        oct_factor, downbeat_confirmed = _resolve_octave_from_downbeats(bpm, downs)
        if oct_factor != 1.0:
            bpm = round(bpm * oct_factor, 2)

        # Confianza: regularidad del grid + probabilidad media de los picos
        # + cobertura (beats detectados frente a los esperados por duración).
        expected = duration * (bpm / oct_factor) / 60.0
        coverage = min(1.0, len(beats) / expected) if expected > 0 else 0.0
        regularity = max(0.0, 1.0 - mad / 0.045)
        confidence = float(np.clip(
            0.48 * regularity + 0.34 * float(np.mean(beat_prob)) + 0.18 * coverage,
            0.0, 1.0,
        ))
        return {
            "bpm": round(float(bpm), 2),
            "beats": beats,
            "downs": downs,
            "down_prob": down_prob,
            "downbeat_confirmed": downbeat_confirmed,
            "phase_ref": phase_ref,
            "confidence": round(confidence, 3),
            "mad": mad,
            "duration": duration,
            "audio": audio,
            "model": model_name,
        }
    except Exception:
        return None


def grid_from_beat_this(bt: dict[str, Any], drop_secs: float) -> dict[str, Any]:
    """Convierte beats/downbeats del modelo en una rejilla cuantizada uniforme
    para CDJ/XDJ (sin jitter de ±20 ms), con downbeat anclado al drop y
    micro-alineado al ataque del bombo."""
    import numpy as np

    beats = bt["beats"]
    bpm = float(bt["bpm"])
    duration = float(bt.get("duration") or (float(beats[-1]) + 2.0 if len(beats) else 0.0))
    period = 60.0 / bpm
    bar = 4.0 * period
    downs = bt["downs"]

    # Fase del compás: clúster dominante de downbeats módulo compás (media circular)
    if len(downs) >= 4:
        phases = np.mod(downs, bar)
        ang = 2.0 * np.pi * phases / bar
        weights = bt.get("down_prob")
        if weights is not None and len(weights) == len(downs):
            w = np.asarray(weights, dtype=float)
            phase = float(np.mod(
                np.arctan2(np.sum(w * np.sin(ang)), np.sum(w * np.cos(ang))) * bar / (2.0 * np.pi),
                bar,
            ))
        else:
            phase = float(np.mod(
                np.arctan2(np.mean(np.sin(ang)), np.mean(np.cos(ang))) * bar / (2.0 * np.pi),
                bar,
            ))
    elif len(beats):
        phase = float(np.mod(float(bt.get("phase_ref") or beats[0]), bar))
    else:
        phase = 0.0

    # Ancla: downbeat de esa fase más cercano al drop (o el primero >= 0)
    if drop_secs and drop_secs > 0:
        k = round((drop_secs - phase) / bar)
        anchor = phase + k * bar
        while anchor < 0:
            anchor += bar
    else:
        anchor = phase

    # Micro-alineación (±30 ms) al ataque del bombo en graves
    anchor = _micro_align_to_kick(bt.get("audio"), anchor, period, duration)

    # Rejilla cuantizada uniforme de principio a fin (estable en Pioneer CDJ/XDJ)
    beat_list: list[list[int]] = []
    if period > 0 and duration > 0:
        k_start = int(-(anchor // period))
        beat_idx = k_start
        t = anchor + beat_idx * period
        while t < duration and len(beat_list) < 5000:
            if t >= 0.0:
                beat_list.append([int(round(t * 1000.0)), (beat_idx % 4) + 1])
            beat_idx += 1
            t = anchor + beat_idx * period

    first_beat = round(beat_list[0][0] / 1000.0, 3) if beat_list else 0.0
    return {
        "bpm": round(bpm, 2),
        "confidence": bt["confidence"],
        "first_beat_secs": first_beat,
        "first_downbeat_secs": round(float(anchor), 3),
        "beats": beat_list,
    }
