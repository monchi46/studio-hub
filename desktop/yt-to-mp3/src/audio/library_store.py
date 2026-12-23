"""
Almacén local SQLite de la librería de canciones descargadas/importadas para YT to MP3
y puente hacia `rbxport-bridge(.exe)` (crates `rbl-*` de chrisle/rbxport, GPL-2.0-or-later).

Guarda playlists, pistas, resultados de análisis (BPM, beatgrid, downbeat, key, waveform,
estado de confianza/dudoso) y ediciones manuales del grid en %APPDATA%/YTtoMP3/library.db.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Callable

from mutagen import File as MutagenFile

AUDIO_EXTS = {".mp3", ".flac", ".wav", ".aiff", ".aif", ".m4a"}
_DB_LOCK = threading.Lock()


def _data_dir() -> Path:
    base = Path(os.environ.get("APPDATA") or Path.home() / ".config") / "YTtoMP3"
    base.mkdir(parents=True, exist_ok=True)
    return base


def _db_path() -> Path:
    return _data_dir() / "library.db"


def find_bridge_binary() -> Path | None:
    """Localiza `rbxport-bridge(.exe)` junto al binario congelado o en el repo local."""
    exe_name = "rbxport-bridge.exe" if sys.platform == "win32" else "rbxport-bridge"
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "bin" / exe_name)
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(Path(meipass) / "bin" / exe_name)
    root = Path(__file__).resolve().parents[2]
    candidates.append(root / "bin" / exe_name)
    candidates.append(root / "rbxport-bridge" / "target" / "release" / exe_name)
    for c in candidates:
        if c.is_file():
            return c
    return None


def _find_ffmpeg() -> str | None:
    exe_name = "ffmpeg.exe" if sys.platform == "win32" else "ffmpeg"
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        for base in (exe_dir, Path(getattr(sys, "_MEIPASS", exe_dir))):
            cand = base / "bin" / exe_name
            if cand.is_file():
                return str(cand)
    root = Path(__file__).resolve().parents[2]
    cand = root / "bin" / exe_name
    if cand.is_file():
        return str(cand)
    return shutil.which("ffmpeg")


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(_db_path()), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS playlists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            created_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tracks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL UNIQUE,
            filename TEXT NOT NULL,
            title TEXT NOT NULL,
            artist TEXT NOT NULL,
            duration_sec REAL DEFAULT 0,
            bpm REAL DEFAULT 0,
            confidence REAL DEFAULT 0,
            key_name TEXT DEFAULT '',
            key_camelot TEXT DEFAULT '',
            analysis_mode TEXT DEFAULT '',
            first_beat_secs REAL DEFAULT 0,
            first_downbeat_secs REAL DEFAULT 0,
            drop_secs REAL DEFAULT 0,
            beats_json TEXT DEFAULT '[]',
            waveform_json TEXT DEFAULT '[]',
            waveform_low_json TEXT DEFAULT '[]',
            waveform_mid_json TEXT DEFAULT '[]',
            waveform_high_json TEXT DEFAULT '[]',
            doubtful INTEGER DEFAULT 0,
            doubtful_reasons TEXT DEFAULT '[]',
            last_error TEXT DEFAULT '',
            verified INTEGER DEFAULT 0,
            exported INTEGER DEFAULT 0,
            analyzed_at REAL DEFAULT 0,
            updated_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS playlist_tracks (
            playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
            track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
            position INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (playlist_id, track_id)
        );
        """
    )
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(tracks)").fetchall()}
    for col, ddl in (
        ("waveform_mid_json", "TEXT DEFAULT '[]'"),
        ("waveform_high_json", "TEXT DEFAULT '[]'"),
        ("last_error", "TEXT DEFAULT ''"),
        ("drop_secs", "REAL DEFAULT 0"),
    ):
        if col not in cols:
            conn.execute(f"ALTER TABLE tracks ADD COLUMN {col} {ddl}")
    return conn


def _extract_basic_meta(path: Path) -> tuple[str, str, float]:
    stem = path.stem
    artist = ""
    title = stem
    if " - " in stem:
        parts = stem.split(" - ", 1)
        artist, title = parts[0].strip(), parts[1].strip()
    dur = 0.0
    try:
        m = MutagenFile(path, easy=True)
        if m is not None:
            if getattr(m, "info", None):
                dur = round(float(getattr(m.info, "length", 0.0) or 0.0), 1)
            tags = getattr(m, "tags", None) or {}
            t_art = tags.get("artist")
            t_tit = tags.get("title")
            if t_art and str(t_art[0]).strip():
                artist = str(t_art[0]).strip()
            if t_tit and str(t_tit[0]).strip():
                title = str(t_tit[0]).strip()
    except Exception:
        pass
    return artist or "Desconocido", title or stem, dur


def _upsert_playlist(conn: sqlite3.Connection, name: str) -> int:
    clean = (name or "Descargas").strip() or "Descargas"
    row = conn.execute("SELECT id FROM playlists WHERE name = ?", (clean,)).fetchone()
    if row:
        return int(row["id"])
    cur = conn.execute("INSERT INTO playlists(name, created_at) VALUES (?, ?)", (clean, time.time()))
    return int(cur.lastrowid or 0)


def _upsert_track(conn: sqlite3.Connection, file_path: Path) -> int:
    resolved = str(file_path.resolve())
    row = conn.execute("SELECT id FROM tracks WHERE path = ?", (resolved,)).fetchone()
    if row:
        return int(row["id"])
    artist, title, dur = _extract_basic_meta(file_path)
    cur = conn.execute(
        """
        INSERT INTO tracks(path, filename, title, artist, duration_sec, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (resolved, file_path.name, title, artist, dur, time.time()),
    )
    return int(cur.lastrowid or 0)


def register_downloaded_files(playlist_name: str, file_paths: list[Path | str]) -> dict[str, Any]:
    """Registra canciones descargadas o importadas dentro de una playlist en library.db."""
    valid_paths = [Path(p) for p in file_paths if Path(p).is_file() and Path(p).suffix.lower() in AUDIO_EXTS]
    if not valid_paths:
        return {"playlist_id": None, "added": 0}
    with _DB_LOCK, _connect() as conn:
        pl_id = _upsert_playlist(conn, playlist_name)
        pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), 0) AS mx FROM playlist_tracks WHERE playlist_id = ?",
            (pl_id,),
        ).fetchone()
        pos = int(pos_row["mx"] or 0)
        added = 0
        for p in valid_paths:
            tid = _upsert_track(conn, p)
            pos += 1
            conn.execute(
                "INSERT OR IGNORE INTO playlist_tracks(playlist_id, track_id, position) VALUES (?, ?, ?)",
                (pl_id, tid, pos),
            )
            added += 1
        conn.commit()
    return {"playlist_id": pl_id, "playlist_name": playlist_name, "added": added}


def scan_folder_into_library(folder_path: str | Path) -> dict[str, Any]:
    """Escanea una carpeta (y subcarpetas de primer nivel como playlists) en library.db."""
    root = Path(folder_path).expanduser()
    if not root.is_dir():
        return {"added": 0, "playlists": 0}
    direct_files = sorted(p for p in root.iterdir() if p.is_file() and p.suffix.lower() in AUDIO_EXTS)
    total_added = 0
    pl_count = 0
    if direct_files:
        res = register_downloaded_files(root.name or "Importadas", direct_files)
        total_added += res["added"]
        pl_count += 1
    for sub in sorted(p for p in root.iterdir() if p.is_dir()):
        sub_files = sorted(p for p in sub.rglob("*") if p.is_file() and p.suffix.lower() in AUDIO_EXTS)
        if sub_files:
            res = register_downloaded_files(sub.name, sub_files)
            total_added += res["added"]
            pl_count += 1
    return {"added": total_added, "playlists": pl_count}


def create_playlist(name: str, track_ids: list[int] | None = None) -> dict[str, Any]:
    with _DB_LOCK, _connect() as conn:
        pl_id = _upsert_playlist(conn, name)
        if track_ids:
            pos = 0
            for tid in track_ids:
                pos += 1
                conn.execute(
                    "INSERT OR IGNORE INTO playlist_tracks(playlist_id, track_id, position) VALUES (?, ?, ?)",
                    (pl_id, int(tid), pos),
                )
        conn.commit()
    return {"id": pl_id, "name": name}


def get_library_state() -> dict[str, Any]:
    with _DB_LOCK, _connect() as conn:
        pls = [
            {
                "id": int(r["id"]),
                "name": str(r["name"]),
                "track_count": int(r["cnt"]),
            }
            for r in conn.execute(
                """
                SELECT p.id, p.name, COUNT(pt.track_id) AS cnt
                FROM playlists p
                LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
                GROUP BY p.id
                ORDER BY p.created_at DESC
                """
            ).fetchall()
        ]
        pl_map: dict[int, list[int]] = {}
        for r in conn.execute("SELECT playlist_id, track_id FROM playlist_tracks").fetchall():
            pl_map.setdefault(int(r["track_id"]), []).append(int(r["playlist_id"]))

        tracks = []
        for r in conn.execute(
            """
            SELECT id, path, filename, title, artist, duration_sec, bpm, confidence,
                   key_name, key_camelot, analysis_mode, first_beat_secs, first_downbeat_secs, drop_secs,
                   doubtful, doubtful_reasons, last_error, verified, exported, analyzed_at
            FROM tracks
            ORDER BY updated_at DESC, id DESC
            """
        ).fetchall():
            tid = int(r["id"])
            try:
                reasons = json.loads(r["doubtful_reasons"] or "[]")
            except Exception:
                reasons = []
            an_at = float(r["analyzed_at"] or 0.0)
            tracks.append({
                "id": tid,
                "path": str(r["path"]),
                "exists": Path(str(r["path"])).is_file(),
                "filename": str(r["filename"]),
                "title": str(r["title"]),
                "artist": str(r["artist"]),
                "duration_sec": float(r["duration_sec"] or 0.0),
                "bpm": float(r["bpm"] or 0.0),
                "confidence": float(r["confidence"] or 0.0),
                "key_name": str(r["key_name"] or ""),
                "key_camelot": str(r["key_camelot"] or ""),
                "analysis_mode": str(r["analysis_mode"] or ""),
                "first_beat_secs": float(r["first_beat_secs"] or 0.0),
                "first_downbeat_secs": float(r["first_downbeat_secs"] or 0.0),
                "drop_secs": float(r["drop_secs"] or 0.0),
                "doubtful": bool(r["doubtful"]) and not bool(r["verified"]),
                "doubtful_reasons": reasons,
                "last_error": str(r["last_error"] or ""),
                "verified": bool(r["verified"]),
                "exported": bool(r["exported"]),
                "analyzed": an_at > 0.0,
                "analyzed_at": an_at,
                "playlist_ids": pl_map.get(tid, []),
            })
    return {
        "bridge_available": find_bridge_binary() is not None,
        "playlists": pls,
        "tracks": tracks,
    }


def get_track_detail(track_id: int) -> dict[str, Any] | None:
    with _DB_LOCK, _connect() as conn:
        r = conn.execute("SELECT * FROM tracks WHERE id = ?", (int(track_id),)).fetchone()
        if not r:
            return None
        an_at = float(r["analyzed_at"] or 0.0)
        return {
            "id": int(r["id"]),
            "path": str(r["path"]),
            "filename": str(r["filename"]),
            "title": str(r["title"]),
            "artist": str(r["artist"]),
            "duration_sec": float(r["duration_sec"] or 0.0),
            "bpm": float(r["bpm"] or 0.0),
            "confidence": float(r["confidence"] or 0.0),
            "key_name": str(r["key_name"] or ""),
            "key_camelot": str(r["key_camelot"] or ""),
            "analysis_mode": str(r["analysis_mode"] or ""),
            "first_beat_secs": float(r["first_beat_secs"] or 0.0),
            "first_downbeat_secs": float(r["first_downbeat_secs"] or 0.0),
            "drop_secs": float(r["drop_secs"] or 0.0),
            "beats": json.loads(r["beats_json"] or "[]"),
            "waveform": json.loads(r["waveform_json"] or "[]"),
            "waveform_low": json.loads(r["waveform_low_json"] or "[]"),
            "waveform_mid": json.loads(r["waveform_mid_json"] or "[]"),
            "waveform_high": json.loads(r["waveform_high_json"] or "[]"),
            "doubtful": bool(r["doubtful"]) and not bool(r["verified"]),
            "doubtful_reasons": json.loads(r["doubtful_reasons"] or "[]"),
            "last_error": str(r["last_error"] or ""),
            "verified": bool(r["verified"]),
            "exported": bool(r["exported"]),
            "analyzed": an_at > 0.0,
            "analyzed_at": an_at,
        }


def _subprocess_kwargs(timeout: int = 90) -> dict[str, Any]:
    kw: dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "timeout": timeout,
    }
    if sys.platform == "win32":
        kw["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return kw


def _waveforms_dir() -> Path:
    d = _data_dir() / "waveforms"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_track_waveform_bytes(track_id: int, kind: str = "detail") -> bytes:
    """Devuelve los bytes crudos PWV7 (150 cols/s) o PWV6 (1200 cols) para renderizado exacto de RBXport."""
    ext = "pwv6" if kind == "overview" else "pwv7"
    p = _waveforms_dir() / f"{int(track_id)}.{ext}"
    if p.is_file():
        try:
            return p.read_bytes()
        except OSError:
            pass
    # Fallback para pistas analizadas antes de v1.9.0: sintetizar 3 bytes/col (0..127) desde SQLite
    det = get_track_detail(track_id)
    if not det:
        return b""
    wf = det.get("waveform") or []
    lo = det.get("waveform_low") or []
    mi = det.get("waveform_mid") or []
    hi = det.get("waveform_high") or []
    n = len(wf)
    if n == 0:
        return b""
    out = bytearray(n * 3)
    for i in range(n):
        pk = int(wf[i]) if i < len(wf) else 0
        out[i * 3] = min(127, (int(lo[i]) if i < len(lo) else int(pk * 0.65)) >> 1)
        out[i * 3 + 1] = min(127, (int(mi[i]) if i < len(mi) else int(pk * 0.45)) >> 1)
        out[i * 3 + 2] = min(127, (int(hi[i]) if i < len(hi) else int(pk * 0.30)) >> 1)
    return bytes(out)


def _run_bridge_analyze_one(
    bridge: Path,
    fpath: str,
    mode: str,
    track_id: int | None = None,
    bpm_min: float = 70.0,
    bpm_max: float = 180.0,
) -> tuple[dict[str, Any] | None, str]:
    """Ejecuta rbxport-bridge sobre un archivo; si falla el decoder, reintenta decodificando a WAV con FFmpeg."""
    extra_args: list[str] = []
    if track_id is not None and track_id > 0:
        wdir = _waveforms_dir()
        extra_args = ["--pwv6", str(wdir / f"{track_id}.pwv6"), "--pwv7", str(wdir / f"{track_id}.pwv7")]

    def _invoke(target: str) -> tuple[dict[str, Any] | None, str]:
        proc = subprocess.run(
            [str(bridge), "analyze", "--mode", mode, "--min-bpm", str(bpm_min), "--max-bpm", str(bpm_max), *extra_args, target],
            **_subprocess_kwargs(90),
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or f"código {proc.returncode}").strip()
            return None, err[:240]
        try:
            payload = json.loads(proc.stdout)
        except Exception as exc:  # noqa: BLE001
            return None, f"Respuesta inválida del motor: {exc}"
        items = payload.get("items") or []
        if not items:
            return None, "El motor no devolvió resultados."
        it = items[0]
        if not it.get("ok"):
            return None, str(it.get("error") or "No se pudo decodificar el audio.")
        return it, ""

    it, err = _invoke(fpath)
    if it is not None:
        return it, ""

    # Fallback automático con FFmpeg -> WAV PCM limpio (arregla MP3 con tags corruptos, M4A, Opus, etc.)
    ffmpeg = _find_ffmpeg()
    if not ffmpeg:
        return None, err
    tmp_wav: Path | None = None
    try:
        fd, tmp_name = tempfile.mkstemp(prefix="rbx_dec_", suffix=".wav")
        os.close(fd)
        tmp_wav = Path(tmp_name)
        ff = subprocess.run(
            [
                ffmpeg, "-y", "-v", "error", "-i", fpath,
                "-vn", "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le",
                str(tmp_wav),
            ],
            **_subprocess_kwargs(60),
        )
        if ff.returncode == 0 and tmp_wav.is_file() and tmp_wav.stat().st_size > 4096:
            it2, err2 = _invoke(str(tmp_wav))
            if it2 is not None:
                return it2, ""
            return None, err2 or err
        return None, err
    except Exception as exc:  # noqa: BLE001
        return None, f"{err} (fallback FFmpeg: {exc})"
    finally:
        if tmp_wav and tmp_wav.exists():
            try:
                tmp_wav.unlink()
            except OSError:
                pass


def _apply_beat_this(it: dict[str, Any], fpath: str, bpm_min: float, bpm_max: float) -> dict[str, Any]:
    """Beat This! (modelo general de beats/downbeats) manda en BPM/grid si
    su confianza es decente; el bridge sigue dando key, waveform y drop.
    Sin modelo o con confianza baja, se queda el resultado del bridge."""
    try:
        from .beat_this_onnx import analyze_beat_this, grid_from_beat_this

        bt = analyze_beat_this(fpath, _find_ffmpeg())
        if not bt or bt["confidence"] < 0.52:
            return it
        bpm = float(bt["bpm"])
        # Octava: solo ceder ante el bridge en x2//2 cuando Beat This! NO tiene
        # confirmación de compás por downbeats y su confianza no es alta (<0.72).
        bridge_bpm0 = float(it.get("bpm") or 0.0)
        bt_downbeat_ok = bool(bt.get("downbeat_confirmed"))
        if (
            not bt_downbeat_ok
            and bt["confidence"] < 0.72
            and bridge_bpm0 > 0
            and float(it.get("confidence") or 0.0) >= 0.58
        ):
            ratio = bpm / bridge_bpm0
            if 1.9 < ratio < 2.1:
                bpm = round(bpm / 2.0, 2)
                bt = dict(bt, bpm=bpm)
            elif 0.47 < ratio < 0.53:
                bpm = round(bpm * 2.0, 2)
                bt = dict(bt, bpm=bpm)
        # Rango manual del usuario: si el modelo cae fuera, probar su
        # mitad/doble dentro del rango; grid_from_beat_this regenera la rejilla uniforme.
        if bpm < bpm_min or bpm > bpm_max:
            folded = bpm * 2.0 if bpm * 2.0 <= bpm_max else bpm / 2.0 if bpm / 2.0 >= bpm_min else 0.0
            if not folded or folded < bpm_min or folded > bpm_max:
                return it
            bpm = round(folded, 2)
            bt = dict(bt, bpm=bpm)
        grid = grid_from_beat_this(bt, float(it.get("drop_secs") or 0.0))
        bridge_bpm = float(it.get("bpm") or 0.0)
        reasons = [
            r for r in (it.get("doubtful_reasons") or [])
            if not str(r).startswith(("Alias de tempo", "Posible double tempo",
                                      "Confianza de tempo baja", "BPM en el extremo"))
        ]
        if bridge_bpm > 0 and abs(bpm / bridge_bpm - 1.0) > 0.02 and bt["confidence"] < 0.75:
            reasons.append(
                f"Los dos análisis discrepan ({bpm:.2f} frente a {bridge_bpm:.2f} BPM): revisar"
            )
        it = dict(it)
        it.update(grid)
        it["doubtful_reasons"] = reasons
        it["doubtful"] = any(
            not str(r).startswith(("El seguimiento", "Plantilla rítmica")) for r in reasons
        )
        return it
    except Exception:
        return it


def analyze_tracks_in_library(
    track_ids: list[int],
    mode: str = "electronic",
    progress_cb: Callable[[int, int, str], None] | None = None,
    bpm_min: float = 70.0,
    bpm_max: float = 180.0,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    bridge = find_bridge_binary()
    if bridge is None:
        raise RuntimeError("No se encontró el motor rbxport-bridge. Actualiza a la última versión para Windows.")
    mode = "normal" if str(mode).lower().strip() == "normal" else "electronic"

    with _DB_LOCK, _connect() as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                f"SELECT id, path, filename FROM tracks WHERE id IN ({','.join('?' for _ in track_ids)})",
                [int(x) for x in track_ids],
            ).fetchall()
        ] if track_ids else []

    total = len(rows)
    ok_count = 0
    doubt_count = 0
    errors = 0
    cancelled = False

    for idx, row in enumerate(rows, start=1):
        if cancel_event is not None and cancel_event.is_set():
            cancelled = True
            if progress_cb:
                progress_cb(idx - 1, total, "Análisis cancelado por el usuario.")
            break
        tid = int(row["id"])
        fpath = str(row["path"])
        fname = str(row["filename"])
        if progress_cb:
            progress_cb(idx - 1, total, f"Analizando ({idx}/{total}): {fname}")
        if not Path(fpath).is_file():
            errors += 1
            with _DB_LOCK, _connect() as conn:
                conn.execute(
                    "UPDATE tracks SET last_error = ?, updated_at = ? WHERE id = ?",
                    ("Archivo no encontrado en disco.", time.time(), tid),
                )
                conn.commit()
            continue
        try:
            it, err_msg = _run_bridge_analyze_one(bridge, fpath, mode, tid, bpm_min, bpm_max)
            if it is None:
                errors += 1
                with _DB_LOCK, _connect() as conn:
                    conn.execute(
                        "UPDATE tracks SET last_error = ?, updated_at = ? WHERE id = ?",
                        (err_msg or "No se pudo analizar la pista.", time.time(), tid),
                    )
                    conn.commit()
                continue
            it = _apply_beat_this(it, fpath, bpm_min, bpm_max)
            ok_count += 1
            if it.get("doubtful"):
                doubt_count += 1
            with _DB_LOCK, _connect() as conn:
                conn.execute(
                    """
                    UPDATE tracks
                    SET duration_sec = CASE WHEN ? > 0 THEN ? ELSE duration_sec END,
                        bpm = ?, confidence = ?, key_name = ?, key_camelot = ?,
                        analysis_mode = ?, first_beat_secs = ?, first_downbeat_secs = ?, drop_secs = ?,
                        beats_json = ?, waveform_json = ?, waveform_low_json = ?,
                        waveform_mid_json = ?, waveform_high_json = ?,
                        doubtful = ?, doubtful_reasons = ?, last_error = '', verified = 0,
                        analyzed_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        float(it.get("duration_secs") or 0.0),
                        float(it.get("duration_secs") or 0.0),
                        float(it.get("bpm") or 0.0),
                        float(it.get("confidence") or 0.0),
                        str(it.get("key_name") or ""),
                        str(it.get("key_camelot") or ""),
                        mode,
                        float(it.get("first_beat_secs") or 0.0),
                        float(it.get("first_downbeat_secs") or 0.0),
                        float(it.get("drop_secs") or 0.0),
                        json.dumps(it.get("beats") or []),
                        json.dumps(it.get("waveform") or []),
                        json.dumps(it.get("waveform_low") or []),
                        json.dumps(it.get("waveform_mid") or []),
                        json.dumps(it.get("waveform_high") or []),
                        1 if it.get("doubtful") else 0,
                        json.dumps(it.get("doubtful_reasons") or [], ensure_ascii=False),
                        time.time(),
                        time.time(),
                        tid,
                    ),
                )
                conn.commit()
        except Exception as exc:  # noqa: BLE001
            errors += 1
            with _DB_LOCK, _connect() as conn:
                conn.execute(
                    "UPDATE tracks SET last_error = ?, updated_at = ? WHERE id = ?",
                    (str(exc)[:240], time.time(), tid),
                )
                conn.commit()
        if progress_cb:
            progress_cb(idx, total, f"({idx}/{total}) {fname}")

    return {
        "total": total,
        "ok": ok_count,
        "analyzed": ok_count,
        "doubtful": doubt_count,
        "errors": errors,
        "cancelled": cancelled,
        "mode": mode,
    }


def update_track_grid(
    track_id: int,
    *,
    bpm: float | None = None,
    first_downbeat_secs: float | None = None,
    verified: bool | None = None,
) -> dict[str, Any] | None:
    """Actualiza BPM / fase del downbeat y regenera la rejilla uniforme de beats, marcando verificado."""
    detail = get_track_detail(track_id)
    if not detail:
        return None
    new_bpm = round(float(bpm), 2) if (bpm is not None and bpm > 20.0) else float(detail["bpm"] or 120.0)
    new_db = max(0.0, round(float(first_downbeat_secs), 4)) if first_downbeat_secs is not None else float(detail["first_downbeat_secs"] or 0.0)
    dur = float(detail["duration_sec"] or 0.0)
    beats: list[list[int]] = []
    if new_bpm > 20.0 and dur > 0.0:
        period = 60.0 / new_bpm
        k_start = int(-(new_db // period))
        t = new_db + k_start * period
        beat_idx = k_start
        while t < dur and len(beats) < 5000:
            if t >= 0.0:
                beat_num = (beat_idx % 4) + 1
                beats.append([int(round(t * 1000.0)), beat_num])
            beat_idx += 1
            t = new_db + beat_idx * period
    is_ver = bool(verified) if verified is not None else False
    with _DB_LOCK, _connect() as conn:
        conn.execute(
            """
            UPDATE tracks
            SET bpm = ?, first_beat_secs = ?, first_downbeat_secs = ?,
                beats_json = ?, doubtful = ?, verified = ?,
                analyzed_at = CASE WHEN analyzed_at <= 0 THEN ? ELSE analyzed_at END,
                updated_at = ?
            WHERE id = ?
            """,
            (
                new_bpm,
                new_db,
                new_db,
                json.dumps(beats),
                0 if is_ver else (1 if detail["doubtful"] else 0),
                1 if is_ver else (1 if detail["verified"] else 0),
                time.time(),
                time.time(),
                int(track_id),
            ),
        )
        conn.commit()
    return get_track_detail(track_id)


def list_usb_drives() -> list[dict[str, Any]]:
    """Detecta unidades USB extraíbles en Windows (con sistema de archivos y espacio libre)."""
    if sys.platform != "win32":
        return []
    ps = (
        "Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=2\" | "
        "Select-Object DeviceID,VolumeName,FileSystem,FreeSpace,Size | ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps],
            **_subprocess_kwargs(10),
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return []
        raw = json.loads(proc.stdout)
        items = raw if isinstance(raw, list) else [raw]
        drives = []
        for d in items:
            dev = str(d.get("DeviceID") or "").strip()
            if not dev:
                continue
            root = dev + "\\"
            fs = str(d.get("FileSystem") or "").upper()
            free_b = int(d.get("FreeSpace") or 0)
            size_b = int(d.get("Size") or 0)
            drives.append({
                "path": root,
                "label": str(d.get("VolumeName") or "USB").strip() or "USB",
                "filesystem": fs,
                "free_gb": round(free_b / (1024 ** 3), 2),
                "size_gb": round(size_b / (1024 ** 3), 2),
                "cdj_compatible_fs": fs in ("FAT32", "EXFAT", "FAT"),
                "has_pioneer": (Path(root) / "PIONEER").is_dir(),
            })
        return drives
    except Exception:
        return []


def backup_pioneer_folder(destination: Path) -> str | None:
    """Guarda copia de seguridad de PIONEER/rekordbox antes de modificar un USB existente."""
    rb_dir = destination / "PIONEER" / "rekordbox"
    if not rb_dir.is_dir():
        return None
    stamp = time.strftime("%Y%m%d-%H%M%S")
    bkp_root = _data_dir() / "usb_backups" / f"backup-{stamp}" / "PIONEER"
    try:
        bkp_root.mkdir(parents=True, exist_ok=True)
        shutil.copytree(rb_dir, bkp_root / "rekordbox", dirs_exist_ok=True)
        devset = destination / "PIONEER" / "DEVSETTING.DAT"
        if devset.is_file():
            shutil.copy2(devset, bkp_root / "DEVSETTING.DAT")
        return str(bkp_root.parent)
    except Exception:
        return None


def export_to_usb(
    destination: str,
    playlist_ids: list[int],
    *,
    keep_unlisted: bool = True,
    compatibility: str | None = None,
    progress_cb: Callable[[float, str, int, int, str], None] | None = None,
) -> dict[str, Any]:
    """Exporta las playlists seleccionadas a un USB/carpeta compatible con CDJ/Rekordbox vía rbl-export."""
    bridge = find_bridge_binary()
    if bridge is None:
        raise RuntimeError("No se encontró el motor rbxport-bridge.")
    dest = Path(destination).expanduser()
    if not dest.is_dir():
        raise RuntimeError(f"La carpeta o USB de destino no existe: {destination}")

    wdir = _waveforms_dir()
    with _DB_LOCK, _connect() as conn:
        if playlist_ids:
            q_marks = ",".join("?" for _ in playlist_ids)
            pls = conn.execute(
                f"SELECT id, name FROM playlists WHERE id IN ({q_marks}) ORDER BY id",
                [int(x) for x in playlist_ids],
            ).fetchall()
        else:
            pls = conn.execute("SELECT id, name FROM playlists ORDER BY id").fetchall()
        if not pls:
            raise RuntimeError("Selecciona al menos una playlist con canciones.")

        track_index: dict[int, int] = {}
        spec_tracks: list[dict[str, Any]] = []
        spec_playlists: list[dict[str, Any]] = []

        for pl in pls:
            pl_id = int(pl["id"])
            rows = conn.execute(
                """
                SELECT t.*
                FROM playlist_tracks pt
                JOIN tracks t ON t.id = pt.track_id
                WHERE pt.playlist_id = ?
                ORDER BY pt.position ASC, pt.track_id ASC
                """,
                (pl_id,),
            ).fetchall()
            indices: list[int] = []
            for r in rows:
                p = Path(str(r["path"]))
                if not p.is_file():
                    continue
                tid = int(r["id"])
                if tid not in track_index:
                    track_index[tid] = len(spec_tracks)
                    p7 = wdir / f"{tid}.pwv7"
                    spec_tracks.append({
                        "id": tid,
                        "source_path": str(p),
                        "title": str(r["title"] or p.stem),
                        "artist": str(r["artist"] or "Unknown Artist"),
                        "album": str(pl["name"] or ""),
                        "key": str(r["key_name"] or ""),
                        "bpm": float(r["bpm"] or 0.0),
                        "duration_sec": float(r["duration_sec"] or 0.0),
                        "beats": json.loads(r["beats_json"] or "[]"),
                        "waveform": json.loads(r["waveform_json"] or "[]"),
                        "waveform_low": json.loads(r["waveform_low_json"] or "[]"),
                        "waveform_mid": json.loads(r["waveform_mid_json"] or "[]"),
                        "waveform_high": json.loads(r["waveform_high_json"] or "[]"),
                        "pwv7_path": str(p7) if p7.is_file() else None,
                    })
                indices.append(track_index[tid])
            if indices:
                spec_playlists.append({
                    "id": pl_id,
                    "name": str(pl["name"]),
                    "track_indices": indices,
                })

    if not spec_tracks:
        raise RuntimeError("No hay archivos de audio válidos en las playlists seleccionadas.")

    total_t = len(spec_tracks)
    if progress_cb:
        progress_cb(0.01, "backup", 0, total_t, "Comprobando copia de seguridad de PIONEER/…")
    backup_path = backup_pioneer_folder(dest)

    spec_obj = {
        "destination": str(dest),
        "keep_unlisted": bool(keep_unlisted),
        "compatibility": compatibility if compatibility in ("mp3", "wav", "aiff") else None,
        "tracks": spec_tracks,
        "playlists": spec_playlists,
    }

    fd, spec_file = tempfile.mkstemp(prefix="rbx_export_", suffix=".json")
    os.close(fd)
    spec_path = Path(spec_file)
    try:
        spec_path.write_text(json.dumps(spec_obj, ensure_ascii=False), encoding="utf-8")
        if progress_cb:
            progress_cb(0.02, "anlz", 0, total_t, "Iniciando motor de exportación USB…")

        kw = _subprocess_kwargs(900)
        kw.pop("capture_output", None)
        kw.pop("timeout", None)
        proc = subprocess.Popen(
            [str(bridge), "export-usb", "--spec", str(spec_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=1,
            **kw,
        )

        stage_labels = {
            "anlz": "Preparando waveforms y beatgrids",
            "recovering": "Comprobando USB",
            "planning": "Planificando copia",
            "checking": "Comprobando pistas ya en el USB",
            "verifying-all": "Comprobando integridad previa",
            "copying": "Copiando audio al USB",
            "converting": "Convirtiendo audio para CDJ",
            "database": "Escribiendo export.pdb y OneLibrary",
            "verifying": "Verificando integridad del USB",
            "publishing": "Publicando cambios en el USB",
            "finalizing": "Finalizando exportación",
        }

        stderr_lines: list[str] = []
        assert proc.stderr is not None
        for line in proc.stderr:
            s = line.strip()
            if s.startswith("PROGRESS|"):
                parts = s.split("|", 5)
                if len(parts) == 6 and progress_cb:
                    stage, pct_s, done_s, tot_s, title = parts[1], parts[2], parts[3], parts[4], parts[5]
                    label = stage_labels.get(stage, stage)
                    try:
                        frac = max(0.01, min(0.99, int(pct_s) / 1000.0))
                        done_i = int(done_s)
                        tot_i = max(1, int(tot_s))
                        msg = f"{label}: {title}" if title else label
                        progress_cb(frac, stage, done_i, tot_i, msg)
                    except ValueError:
                        pass
            elif s:
                stderr_lines.append(s)

        stdout_text = proc.stdout.read() if proc.stdout else ""
        ret = proc.wait(timeout=900)
        try:
            rep = json.loads(stdout_text.strip().splitlines()[-1]) if stdout_text.strip() else {}
        except Exception:
            rep = {}

        if ret != 0 or not rep.get("ok"):
            err = rep.get("error") or (" ".join(stderr_lines[-3:])) or f"Error al exportar (código {ret})."
            raise RuntimeError(err)

        exported_ids = list(track_index.keys())
        with _DB_LOCK, _connect() as conn:
            conn.executemany(
                "UPDATE tracks SET exported = 1, updated_at = ? WHERE id = ?",
                [(time.time(), tid) for tid in exported_ids],
            )
            conn.commit()

        rep["backup_path"] = backup_path
        rep["destination"] = str(dest)
        return rep
    finally:
        if spec_path.exists():
            try:
                spec_path.unlink()
            except OSError:
                pass


def _win32_dismount_and_eject(drive_letter: str) -> bool:
    """Fallback directo a Win32 kernel32: vacía caché, bloquea, desmonta y expulsa el volumen."""
    import ctypes

    k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    GENERIC_READ = 0x80000000
    GENERIC_WRITE = 0x40000000
    FILE_SHARE_READ = 0x00000001
    FILE_SHARE_WRITE = 0x00000002
    OPEN_EXISTING = 3
    INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value
    FSCTL_LOCK_VOLUME = 0x00090018
    FSCTL_DISMOUNT_VOLUME = 0x00090020
    IOCTL_STORAGE_MEDIA_REMOVAL = 0x002D4804
    IOCTL_STORAGE_EJECT_MEDIA = 0x002D4808

    vol_path = f"\\\\.\\{drive_letter}:"
    handle = k32.CreateFileW(
        vol_path,
        GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        None,
        OPEN_EXISTING,
        0,
        None,
    )
    if handle == INVALID_HANDLE_VALUE or not handle:
        return False
    try:
        bytes_ret = ctypes.c_ulong(0)
        k32.FlushFileBuffers(handle)
        k32.DeviceIoControl(handle, FSCTL_LOCK_VOLUME, None, 0, None, 0, ctypes.byref(bytes_ret), None)
        k32.DeviceIoControl(handle, FSCTL_DISMOUNT_VOLUME, None, 0, None, 0, ctypes.byref(bytes_ret), None)
        prevent = ctypes.c_byte(0)
        k32.DeviceIoControl(
            handle,
            IOCTL_STORAGE_MEDIA_REMOVAL,
            ctypes.byref(prevent),
            ctypes.sizeof(prevent),
            None,
            0,
            ctypes.byref(bytes_ret),
            None,
        )
        ok = bool(
            k32.DeviceIoControl(handle, IOCTL_STORAGE_EJECT_MEDIA, None, 0, None, 0, ctypes.byref(bytes_ret), None)
        )
        return ok
    finally:
        k32.CloseHandle(handle)


def eject_usb_drive(destination: str) -> dict[str, Any]:
    """Expulsa de forma segura un pendrive USB en Windows y verifica que se haya desmontado antes de avisar."""
    raw = str(destination or "").strip()
    if sys.platform != "win32":
        return {"ok": False, "error": "La expulsión segura de USB solo está disponible en Windows."}

    if len(raw) < 2 or raw[1] != ":" or not raw[0].isalpha():
        return {"ok": False, "error": "El destino no es una unidad USB de Windows (ej. E:\\)."}

    letter = raw[0].upper()
    root = f"{letter}:\\"

    # Comprobar que realmente es una unidad extraíble (DriveType=2) para nunca intentar expulsar C:\
    drives = {d["path"].upper(): d for d in list_usb_drives()}
    if root.upper() not in drives:
        if not Path(root).exists():
            return {
                "ok": True,
                "ejected": True,
                "drive": root,
                "message": f"El pendrive {root} ya estaba expulsado. Puedes sacarlo con seguridad.",
            }
        return {
            "ok": False,
            "error": f"La unidad {root} no figura como pendrive extraíble (no se expulsa por seguridad).",
        }

    # 1) Vaciar caché de escritura + disparar la expulsión oficial de Windows Shell (Quitar hardware con seguridad)
    ps_cmd = (
        f"$vol = '{letter}:'; "
        f"try {{ Write-VolumeCache -DriveLetter '{letter}' -ErrorAction SilentlyContinue }} catch {{}}; "
        f"$sh = New-Object -ComObject Shell.Application; "
        f"$item = $sh.Namespace(17).ParseName('{root}'); "
        f"if ($item) {{ $item.InvokeVerb('Eject') }}"
    )
    try:
        subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], **_subprocess_kwargs(15))
    except Exception:
        pass

    # 2) Esperar hasta 5 s a que Windows desmonte limpiamente
    def _is_still_mounted() -> bool:
        try:
            return Path(root).exists()
        except OSError:
            return False

    for _ in range(20):
        if not _is_still_mounted():
            return {
                "ok": True,
                "ejected": True,
                "drive": root,
                "message": f"Pendrive {root} expulsado de forma segura. Ya puedes sacarlo.",
            }
        time.sleep(0.25)

    # 3) Fallback Win32 directo (Flush + Lock + Dismount + Eject) y esperar hasta 5 s más
    try:
        _win32_dismount_and_eject(letter)
    except Exception:
        pass

    for _ in range(20):
        if not _is_still_mounted():
            return {
                "ok": True,
                "ejected": True,
                "drive": root,
                "message": f"Pendrive {root} expulsado de forma segura. Ya puedes sacarlo.",
            }
        time.sleep(0.25)

    return {
        "ok": False,
        "ejected": False,
        "drive": root,
        "error": (
            f"Windows todavía mantiene abierto algún archivo en {root}. "
            "Cierra cualquier ventana del Explorador o Rekordbox que esté viendo el pen y pulsa de nuevo."
        ),
    }
