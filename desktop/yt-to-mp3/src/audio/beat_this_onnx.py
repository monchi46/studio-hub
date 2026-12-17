"""
Beat This! (CPJKU, ISMIR 2024) vía ONNX Runtime: beats + downbeats generales.

Modelo `final0`/`small0` de Foscarin, Schlüter y Widmer (Institute of
Computational Perception, JKU Linz), código y pesos MIT:
https://github.com/CPJKU/beat_this — conversión ONNX de la comunidad
(nilsbc/beat-this-onnx en Hugging Face), verificada por SHA-256 en build.py.
Los archivos .onnx NO van en el repo: build.py los descarga al compilar.

Esto es un complemento del motor rbxport-bridge, no un sustituto: si el
modelo no está, onnxruntime falla o la confianza es baja, el análisis sigue
con el resultado del bridge (key, waveform, drop y BPM DSP).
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
            opts.intra_op_num_threads = max(1, min(8, (os.cpu_count() or 4)))
            sessions: dict[str, Any] = {
                "logmel": ort.InferenceSession(
                    str(mdir / "logmel.onnx"), opts, providers=["CPUExecutionProvider"]
                )
            }
            for name in ("final0", "small0"):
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


def _robust_bpm(beats: Any) -> tuple[float, float]:
    """BPM por regresión beat->tiempo (la mediana de intervalos cuantiza a
    frames de 20 ms y erra ~1 BPM). Devuelve (bpm, residuo_mad_seg)."""
    import numpy as np

    if len(beats) < 16:
        return 0.0, 1.0
    x = np.arange(len(beats), dtype=float)
    y = beats.astype(float).copy()
    slope = 0.0
    for _ in range(4):
        slope, intercept = np.polyfit(x, y, 1)
        resid = y - (slope * x + intercept)
        keep = np.abs(resid) < 0.07
        if keep.sum() < 16 or keep.all():
            break
        x, y = x[keep], y[keep]
    if slope <= 0:
        return 0.0, 1.0
    resid = y - np.polyval(np.polyfit(x, y, 1), x)
    mad = float(np.median(np.abs(resid)))
    return 60.0 / slope, mad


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

        model = sessions.get("final0") or sessions.get("small0")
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
        bpm, mad = _robust_bpm(beats)
        if bpm <= 0:
            return None
        # Confianza: regularidad del grid + probabilidad media de los picos
        # + cobertura (beats detectados frente a los esperados por duración).
        expected = duration * bpm / 60.0
        coverage = min(1.0, len(beats) / expected) if expected > 0 else 0.0
        regularity = max(0.0, 1.0 - mad / 0.05)
        confidence = float(np.clip(
            0.45 * regularity + 0.35 * float(np.mean(beat_prob)) + 0.20 * coverage,
            0.0, 1.0,
        ))
        return {
            "bpm": round(float(bpm), 2),
            "beats": beats,
            "downs": downs,
            "down_prob": down_prob,
            "confidence": round(confidence, 3),
            "mad": mad,
            "duration": duration,
            "model": "final0" if "final0" in sessions else "small0",
        }
    except Exception:
        return None


def grid_from_beat_this(bt: dict[str, Any], drop_secs: float) -> dict[str, Any]:
    """Convierte beats/downbeats del modelo al formato del bridge:
    beats [[ms, nº_en_compás]], primer beat y downbeat anclado al drop."""
    import numpy as np

    beats = bt["beats"]
    bpm = bt["bpm"]
    period = 60.0 / bpm
    bar = 4 * period
    downs = bt["downs"]
    # Fase del compás: clúster dominante de downbeats módulo compás.
    if len(downs) >= 4:
        phases = np.mod(downs, bar)
        # media circular
        ang = 2 * np.pi * phases / bar
        phase = float(np.mod(np.arctan2(np.mean(np.sin(ang)), np.mean(np.cos(ang)))
                             * bar / (2 * np.pi), bar))
    elif len(beats):
        phase = float(np.mod(beats[0], bar))
    else:
        phase = 0.0
    # Ancla: downbeat de esa fase más cercano al drop del bridge (o el
    # primero >= 0 si no hay drop), para que la marca roja caiga en el drop.
    if drop_secs and drop_secs > 0:
        k = round((drop_secs - phase) / bar)
        anchor = phase + k * bar
        if anchor < 0:
            anchor += bar
    else:
        anchor = phase
    beat_list = []
    for t in beats:
        pos = int(round((t - anchor) / period)) % 4
        beat_list.append([int(round(float(t) * 1000)), pos + 1])
    return {
        "bpm": bpm,
        "confidence": bt["confidence"],
        "first_beat_secs": round(float(beats[0]), 3) if len(beats) else 0.0,
        "first_downbeat_secs": round(float(anchor), 3),
        "beats": beat_list,
    }
