from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from app.core.config import get_settings

# Lista blanca estricta de extensiones permitidas (Flujo B)
AUDIO_EXTENSIONS = {".wav", ".flac", ".mp3", ".aiff"}
PRESET_EXTENSIONS = {".fxp", ".vital", ".mid"}
ALLOWED_EXTENSIONS = AUDIO_EXTENSIONS | PRESET_EXTENSIONS

BPM_REGEX = re.compile(r"(?:^|[_\-\s])(\d{2,3})\s*bpm(?:$|[_\-\s.])", re.IGNORECASE)
KEY_REGEX = re.compile(r"(?:^|[_\-\s])([A-G][#b]?m?)(?:$|[_\-\s.])")

PITCH_CLASSES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
# Perfiles tonales de Krumhansl-Kessler (Mayor y Menor)
KK_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], dtype=np.float64)
KK_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17], dtype=np.float64)
DSP_SAMPLE_RATE = 11025
DSP_MAX_SECONDS = 20


@dataclass
class ExtractedAsset:
    path: Path
    filename: str
    ext: str
    is_audio: bool
    category: str
    size_bytes: int
    sha256_hash: str
    duration_ms: int
    bpm: int | None
    musical_key: str | None
    lufs: float | None = None
    synth_name: str | None = None
    tags: list[str] | None = None
    embedding: list[float] | None = None


def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with file_path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_filename_musical_hints(filename: str) -> tuple[int | None, str | None]:
    bpm: int | None = None
    key: str | None = None
    bpm_match = BPM_REGEX.search(filename)
    if bpm_match:
        val = int(bpm_match.group(1))
        if 40 <= val <= 240:
            bpm = val
    if bpm is None:
        # Muchos beats llevan el BPM como tres cifras en el nombre, incluso
        # pegado a una palabra: «amazing 138 mmm», «mango150 mmm».
        # Solo 70-200, sin dígitos a los lados y sin unidad detrás:
        # fuera 808, años (4 cifras) y trampas tipo «128kbps».
        # Si hay varios candidatos plausibles, manda el último del nombre.
        for m in re.finditer(
            r"(?<!\d)(\d{3})(?!\d)(?!\s*(?:kbps|khz|hz|mb)\b)",
            filename,
            re.IGNORECASE,
        ):
            val = int(m.group(1))
            if 70 <= val <= 200:
                bpm = val
    key_match = KEY_REGEX.search(filename)
    if key_match:
        key = key_match.group(1)
    return bpm, key


def _decode_mono_pcm(file_path: Path, sr: int = DSP_SAMPLE_RATE, max_seconds: int = DSP_MAX_SECONDS) -> np.ndarray:
    """Decodifica hasta 20s en mono float32 usando FFmpeg en memoria (~15ms por archivo)."""
    proc = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "quiet",
            "-t",
            str(max_seconds),
            "-i",
            str(file_path),
            "-vn",
            "-ac",
            "1",
            "-ar",
            str(sr),
            "-f",
            "f32le",
            "-",
        ],
        capture_output=True,
        check=True,
        timeout=15,
    )
    return np.frombuffer(proc.stdout, dtype=np.float32)


def _stft_magnitude(samples: np.ndarray, n_fft: int, hop: int) -> np.ndarray:
    if samples.size < n_fft:
        padded = np.zeros(n_fft, dtype=np.float32)
        padded[: samples.size] = samples
        samples = padded
    n_frames = 1 + (samples.size - n_fft) // hop
    shape = (n_frames, n_fft)
    strides = (samples.strides[0] * hop, samples.strides[0])
    frames = np.lib.stride_tricks.as_strided(samples, shape=shape, strides=strides)
    window = np.hanning(n_fft).astype(np.float32)
    return np.abs(np.fft.rfft(frames * window, axis=1))


def _estimate_bpm_dsp(samples: np.ndarray, sr: int = DSP_SAMPLE_RATE) -> int | None:
    # Solo estimar BPM en loops/frases >= 2.0s (los one-shots cortos no tienen tempo)
    if samples.size < sr * 2:
        return None

    n_fft = 1024
    hop = 128
    fps = sr / hop
    mag = _stft_magnitude(samples, n_fft=n_fft, hop=hop)
    if mag.shape[0] < 16:
        return None

    log_spec = np.log1p(10.0 * mag)
    flux = np.maximum(0.0, np.diff(log_spec, axis=0)).mean(axis=1)
    if float(np.std(flux)) < 1e-5:
        return None

    onset = flux - np.mean(flux)
    n_acf = 1 << (2 * onset.size - 1).bit_length()
    spec = np.fft.rfft(onset, n=n_acf)
    acf = np.fft.irfft(spec * np.conj(spec), n=n_acf)[: onset.size]
    if acf[0] <= 0:
        return None
    acf = acf / acf[0]

    best_score = -1.0
    best_bpm: int | None = None
    for bpm in range(68, 195):
        lag = 60.0 * fps / bpm
        idx = int(round(lag))
        if idx <= 1 or idx >= acf.size:
            continue
        # Interpolación local + refuerzo de segundo armónico (2x lag)
        val = float(np.max(acf[max(1, idx - 1) : min(acf.size, idx + 2)]))
        if 2 * idx < acf.size:
            val += 0.35 * float(acf[2 * idx])
        # Prior perceptual suave centrado en ~126 BPM para desambiguar mitades/dobles
        prior = float(np.exp(-0.5 * ((np.log2(bpm / 126.0)) / 0.55) ** 2))
        score = val * (0.65 + 0.35 * prior)
        if score > best_score:
            best_score = score
            best_bpm = bpm

    return best_bpm if best_score >= 0.06 else None


def _estimate_key_dsp(samples: np.ndarray, sr: int = DSP_SAMPLE_RATE) -> str | None:
    # Requiere al menos ~200 ms con contenido armónico
    if samples.size < int(sr * 0.2):
        return None

    n_fft = 4096
    hop = 1024
    mag = _stft_magnitude(samples, n_fft=n_fft, hop=hop)
    avg_spec = np.mean(mag, axis=0)

    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)
    valid = (freqs >= 55.0) & (freqs <= 2000.0)
    band_freqs = freqs[valid]
    band_mag = avg_spec[valid]

    if band_mag.size == 0 or float(np.max(band_mag)) <= 1e-6:
        return None

    # Descartar ruido percusivo puro (hi-hats/snares sin fundamental tonal clara)
    geometric_mean = float(np.exp(np.mean(np.log(band_mag + 1e-9))))
    arithmetic_mean = float(np.mean(band_mag) + 1e-9)
    spectral_flatness = geometric_mean / arithmetic_mean
    if spectral_flatness > 0.55:
        return None

    # Mapear frecuencias a las 12 clases de altura (Chroma)
    midi_notes = 69.0 + 12.0 * np.log2(band_freqs / 440.0)
    pitch_bins = np.mod(np.round(midi_notes).astype(int), 12)
    chroma = np.zeros(12, dtype=np.float64)
    np.add.at(chroma, pitch_bins, band_mag**2)

    if float(np.std(chroma)) < 1e-9:
        return None

    chroma_norm = (chroma - np.mean(chroma)) / np.std(chroma)
    maj_norm = (KK_MAJOR - np.mean(KK_MAJOR)) / np.std(KK_MAJOR)
    min_norm = (KK_MINOR - np.mean(KK_MINOR)) / np.std(KK_MINOR)

    best_corr = -1.0
    best_key: str | None = None
    for root in range(12):
        shifted = np.roll(chroma_norm, -root)
        corr_maj = float(np.dot(shifted, maj_norm) / 12.0)
        corr_min = float(np.dot(shifted, min_norm) / 12.0)
        if corr_maj > best_corr:
            best_corr = corr_maj
            best_key = PITCH_CLASSES[root]
        if corr_min > best_corr:
            best_corr = corr_min
            best_key = f"{PITCH_CLASSES[root]}m"

    return best_key if best_corr >= 0.35 else None


def _estimate_lufs_approx(samples: np.ndarray) -> float | None:
    if samples.size == 0:
        return None
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    if rms <= 1e-8:
        return -70.0
    val = 20.0 * float(np.log10(rms)) - 0.691
    return round(max(-70.0, min(0.0, val)), 1)


def _compute_audio_embedding_128(samples: np.ndarray, sr: int = DSP_SAMPLE_RATE) -> list[float] | None:
    """
    Genera un embedding espectral ligero de 128 dimensiones (64 bandas log-espaciadas:
    media + desviación estándar) normalizado L2 para búsqueda por similitud en pgvector.
    """
    if samples.size < 256:
        return None
    n_fft = 1024
    hop = 256
    mag = _stft_magnitude(samples, n_fft=n_fft, hop=hop)
    if mag.shape[0] == 0:
        return None

    log_mag = np.log1p(mag)
    n_bins = log_mag.shape[1]
    edges = np.unique(np.geomspace(1, n_bins, num=65).astype(int))
    bands_mean = np.zeros(64, dtype=np.float64)
    bands_std = np.zeros(64, dtype=np.float64)
    for idx in range(64):
        start = edges[idx] if idx < edges.size else n_bins - 1
        end = edges[idx + 1] if (idx + 1) < edges.size else n_bins
        if end <= start:
            end = min(n_bins, start + 1)
        band = log_mag[:, start:end]
        if band.size > 0:
            bands_mean[idx] = float(np.mean(band))
            bands_std[idx] = float(np.std(band))

    vec = np.concatenate([bands_mean, bands_std])
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-9:
        return None
    vec = vec / norm
    return [round(float(x), 6) for x in vec]


TAG_KEYWORDS = (
    "kick", "snare", "clap", "hat", "hihat", "openhat", "808", "sub", "bass",
    "perc", "rim", "tom", "crash", "ride", "fx", "riser", "impact", "vocal",
    "vox", "pad", "lead", "arp", "chord", "pluck", "keys", "piano", "guitar",
    "synth", "brass", "flute", "bell", "drum", "loop", "oneshot", "trap",
    "house", "techno", "ukg", "garage", "lofi", "drill", "reese", "acid",
)


def extract_auto_tags(filename: str, category: str) -> list[str]:
    lower = re.sub(r"[^a-z0-9]+", " ", filename.lower())
    tokens = set(lower.split())
    tags: list[str] = []
    for kw in TAG_KEYWORDS:
        if kw in tokens or (len(kw) >= 4 and kw in lower):
            tags.append(kw)
        if len(tags) >= 6:
            break
    if category and category not in tags and len(tags) < 6:
        tags.append(category)
    return tags


def detect_synth_name(ext: str, filename: str) -> str | None:
    ext_l = ext.lower().lstrip(".")
    name_l = filename.lower()
    if ext_l == "vital":
        return "Vital"
    if ext_l == "nmsv":
        return "Massive"
    if ext_l == "mid":
        return "MIDI"
    if ext_l == "fxp":
        if "serum" in name_l:
            return "Serum"
        if "sylenth" in name_l:
            return "Sylenth1"
        return "VST / FXP"
    return None


def analyze_audio_dsp_features(
    file_path: Path,
    need_bpm: bool = True,
    need_key: bool = True,
) -> tuple[int | None, str | None, float | None, list[float] | None]:
    """
    Analiza BPM, tonalidad, LUFS aproximado y embedding espectral 128D por DSP ligero.
    """
    try:
        samples = _decode_mono_pcm(file_path)
        if samples.size == 0:
            return None, None, None, None
        bpm = _estimate_bpm_dsp(samples) if need_bpm else None
        key = _estimate_key_dsp(samples) if need_key else None
        lufs = _estimate_lufs_approx(samples)
        embedding = _compute_audio_embedding_128(samples)
        return bpm, key, lufs, embedding
    except Exception:
        return None, None, None, None


def analyze_audio_dsp_bpm_and_key(
    file_path: Path,
    need_bpm: bool = True,
    need_key: bool = True,
) -> tuple[int | None, str | None]:
    """
    Analiza BPM y tonalidad por DSP ligero (~20 ms/sample en C/NumPy sin JIT pesado).
    Solo se ejecuta para completar metadatos ausentes en el nombre del archivo.
    """
    if not need_bpm and not need_key:
        return None, None
    bpm, key, _, _ = analyze_audio_dsp_features(file_path, need_bpm=need_bpm, need_key=need_key)
    return bpm, key


def probe_audio_duration_ms(file_path: Path) -> int:
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            check=True,
            timeout=15,
        )
        data = json.loads(proc.stdout or "{}")
        duration_s = float(data.get("format", {}).get("duration", 0))
        return max(0, int(duration_s * 1000))
    except Exception:
        return 0


def transcode_to_opus_preview(input_path: Path, output_path: Path, bitrate: str = "80k") -> Path:
    """
    Usa FFmpeg para generar una versión ligera en Opus.
    """
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-threads",
            "2",
            "-i",
            str(input_path),
            "-vn",
            "-c:a",
            "libopus",
            "-b:a",
            bitrate,
            "-compression_level",
            "5",
            "-vbr",
            "on",
            "-application",
            "audio",
            str(output_path),
        ],
        capture_output=True,
        check=True,
        timeout=90,
    )
    return output_path


def transcode_to_mp3_preview(input_path: Path, output_path: Path, vbr_quality: str = "3") -> Path:
    """
    Genera un stream MP3 VBR (~175 kbps con q=3, ~150 kbps con q=4) 100% compatible con
    iOS Safari, macOS, Chrome, Firefox y Android, codificando 5x más rápido que libopus en CPUs compartidas.
    """
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-threads",
            "2",
            "-i",
            str(input_path),
            "-vn",
            "-c:a",
            "libmp3lame",
            "-q:a",
            vbr_quality,
            "-ar",
            "44100",
            str(output_path),
        ],
        capture_output=True,
        check=True,
        timeout=120,
    )
    return output_path


def analyze_beat_single_pass(
    file_path: Path,
    need_bpm: bool = True,
    need_key: bool = True,
    num_peaks: int = 160,
) -> tuple[int, list[float], int | None, str | None]:
    """
    Decodifica el audio en una ÚNICA pasada PCM mono (8000 Hz) para extraer simultáneamente:
    - duration_ms exacta
    - picos de onda normalizados [0.04..1.0]
    - BPM y tonalidad (sobre los primeros 25s del mismo buffer)
    Elimina 2 procesos extra de FFmpeg/FFprobe por subida.
    """
    sr = 8000
    try:
        proc = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "quiet",
                "-threads",
                "2",
                "-t",
                "600",
                "-i",
                str(file_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                str(sr),
                "-f",
                "f32le",
                "-",
            ],
            capture_output=True,
            check=True,
            timeout=45,
        )
        samples = np.frombuffer(proc.stdout, dtype=np.float32)
    except Exception:
        samples = np.array([], dtype=np.float32)

    if samples.size == 0:
        return probe_audio_duration_ms(file_path), [], None, None

    duration_ms = max(1, int(round((samples.size / sr) * 1000)))

    # 1. Picos normalizados vectorizados
    chunk = max(1, samples.size // num_peaks)
    usable = (samples.size // chunk) * chunk
    if usable > 0:
        reshaped = np.abs(samples[:usable]).reshape(-1, chunk)
        raw_peaks = np.max(reshaped, axis=1)
        max_val = float(np.max(raw_peaks)) if raw_peaks.size > 0 else 1.0
        if max_val <= 1e-6:
            max_val = 1.0
        norm = np.clip(raw_peaks / max_val, 0.04, 1.0)[:num_peaks]
        peaks = [round(float(x), 3) for x in norm]
    else:
        peaks = []

    # 2. BPM + Key sobre ventana de 25s del mismo array PCM
    analysis_slice = samples[: sr * 25]
    bpm = _estimate_bpm_dsp(analysis_slice, sr=sr) if (need_bpm and duration_ms >= 2000) else None
    key = _estimate_key_dsp(analysis_slice, sr=sr) if (need_key and duration_ms >= 200) else None

    return duration_ms, peaks, bpm, key


def compute_audio_peaks(file_path: Path, num_peaks: int = 140) -> list[float]:
    """Calcula picos normalizados [0.0..1.0] para renderizar waveform de Beats."""
    _, peaks, _, _ = analyze_beat_single_pass(file_path, need_bpm=False, need_key=False, num_peaks=num_peaks)
    return peaks


def transcode_cover_to_webp(input_path: Path, output_path: Path, size: int = 800) -> Path:
    """Recorta y redimensiona una portada a 800x800 WebP usando FFmpeg."""
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(input_path),
            "-vf",
            f"scale={size}:{size}:force_original_aspect_ratio=increase,crop={size}:{size}",
            "-c:v",
            "libwebp",
            "-quality",
            "82",
            str(output_path),
        ],
        capture_output=True,
        check=True,
        timeout=30,
    )
    return output_path


def create_job_workdir() -> Path:
    settings = get_settings()
    base = Path(settings.temp_dir)
    base.mkdir(parents=True, exist_ok=True)
    job_dir = base / str(uuid.uuid4())
    job_dir.mkdir(parents=True, exist_ok=True)
    return job_dir


def cleanup_job_workdir(job_dir: Path) -> None:
    shutil.rmtree(job_dir, ignore_errors=True)


def extract_whitelisted_assets(archive_or_file: Path, workdir: Path) -> list[ExtractedAsset]:
    """
    Extrae un .zip/.rar o procesa un archivo individual aplicando lista blanca estricta
    y protección contra Zip-Slip (path traversal).
    """
    extract_dir = workdir / "extracted"
    extract_dir.mkdir(parents=True, exist_ok=True)

    ext = archive_or_file.suffix.lower()
    if ext == ".zip":
        with zipfile.ZipFile(archive_or_file, "r") as zf:
            for member in zf.infolist():
                if member.is_dir():
                    continue
                member_name = member.filename
                if "__MACOSX" in member_name or Path(member_name).name.startswith("."):
                    continue
                member_ext = Path(member_name).suffix.lower()
                if member_ext not in ALLOWED_EXTENSIONS:
                    continue
                target_path = (extract_dir / Path(member_name).name).resolve()
                if not str(target_path).startswith(str(extract_dir.resolve())):
                    continue
                if target_path.exists():
                    target_path = extract_dir / f"{uuid.uuid4().hex[:6]}_{Path(member_name).name}"
                with zf.open(member) as src, target_path.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
    elif ext == ".rar":
        subprocess.run(
            ["7z", "x", "-y", f"-o{extract_dir}", str(archive_or_file)],
            capture_output=True,
            check=True,
            timeout=120,
        )
    elif ext in ALLOWED_EXTENSIONS:
        dest = extract_dir / archive_or_file.name
        shutil.copy2(archive_or_file, dest)
    else:
        raise ValueError(f"Formato no permitido: {ext}")

    assets: list[ExtractedAsset] = []
    for file_path in sorted(extract_dir.rglob("*")):
        if not file_path.is_file():
            continue
        if "__MACOSX" in file_path.parts or file_path.name.startswith("."):
            continue
        f_ext = file_path.suffix.lower()
        if f_ext not in ALLOWED_EXTENSIONS:
            continue

        is_audio = f_ext in AUDIO_EXTENSIONS
        duration_ms = probe_audio_duration_ms(file_path) if is_audio else 0
        bpm, musical_key = parse_filename_musical_hints(file_path.name)

        lufs: float | None = None
        embedding: list[float] | None = None
        if is_audio:
            dsp_bpm, dsp_key, lufs, embedding = analyze_audio_dsp_features(
                file_path,
                need_bpm=(bpm is None and duration_ms >= 2000),
                need_key=(musical_key is None and duration_ms >= 200),
            )
            if bpm is None:
                bpm = dsp_bpm
            if musical_key is None:
                musical_key = dsp_key

        if not is_audio:
            category = "midi" if f_ext == ".mid" else "preset"
        else:
            category = "loop" if duration_ms > 4000 else "one-shot"

        synth_name = detect_synth_name(f_ext, file_path.name) if not is_audio else None
        tags = extract_auto_tags(file_path.name, category)

        assets.append(
            ExtractedAsset(
                path=file_path,
                filename=file_path.name,
                ext=f_ext.lstrip("."),
                is_audio=is_audio,
                category=category,
                size_bytes=file_path.stat().st_size,
                sha256_hash=compute_sha256(file_path),
                duration_ms=duration_ms,
                bpm=bpm,
                musical_key=musical_key,
                lufs=lufs,
                synth_name=synth_name,
                tags=tags,
                embedding=embedding,
            )
        )
    return assets
