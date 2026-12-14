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
import sqlite3
import subprocess
import sys
import threading
import time
from typing import Any, Callable

from mutagen import File as MutagenFile

AUDIO_EXTS = {".mp3", ".flac", ".wav", ".aiff", ".aif", ".m4a"}
_DB_LOCK = threading.Lock()


def _db_path() -> Path:
    base = Path(os.environ.get("APPDATA") or Path.home() / ".config") / "YTtoMP3"
    base.mkdir(parents=True, exist_ok=True)
    return base / "library.db"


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
            beats_json TEXT DEFAULT '[]',
            waveform_json TEXT DEFAULT '[]',
            waveform_low_json TEXT DEFAULT '[]',
            doubtful INTEGER DEFAULT 0,
            doubtful_reasons TEXT DEFAULT '[]',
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
                   key_name, key_camelot, analysis_mode, first_beat_secs, first_downbeat_secs,
                   doubtful, doubtful_reasons, verified, exported, analyzed_at
            FROM tracks
            ORDER BY updated_at DESC, id DESC
            """
        ).fetchall():
            tid = int(r["id"])
            try:
                reasons = json.loads(r["doubtful_reasons"] or "[]")
            except Exception:
                reasons = []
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
                "doubtful": bool(r["doubtful"]) and not bool(r["verified"]),
                "doubtful_reasons": reasons,
                "verified": bool(r["verified"]),
                "exported": bool(r["exported"]),
                "analyzed": float(r["analyzed_at"] or 0.0) > 0.0,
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
            "beats": json.loads(r["beats_json"] or "[]"),
            "waveform": json.loads(r["waveform_json"] or "[]"),
            "waveform_low": json.loads(r["waveform_low_json"] or "[]"),
            "doubtful": bool(r["doubtful"]) and not bool(r["verified"]),
            "doubtful_reasons": json.loads(r["doubtful_reasons"] or "[]"),
            "verified": bool(r["verified"]),
            "exported": bool(r["exported"]),
            "analyzed": float(r["analyzed_at"] or 0.0) > 0.0,
        }


def analyze_tracks_in_library(
    track_ids: list[int],
    mode: str = "electronic",
    progress_cb: Callable[[int, int, str], None] | None = None,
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

    for idx, row in enumerate(rows, start=1):
        tid = int(row["id"])
        fpath = str(row["path"])
        fname = str(row["filename"])
        if progress_cb:
            progress_cb(idx - 1, total, f"Analizando ({idx}/{total}): {fname}")
        if not Path(fpath).is_file():
            errors += 1
            continue
        cmd = [str(bridge), "analyze", "--mode", mode, fpath]
        kwargs: dict[str, Any] = {"capture_output": True, "text": True, "timeout": 90}
        if sys.platform == "win32":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            proc = subprocess.run(cmd, **kwargs)
            if proc.returncode != 0:
                errors += 1
                continue
            payload = json.loads(proc.stdout)
            items = payload.get("items") or []
            if not items or not items[0].get("ok"):
                errors += 1
                continue
            it = items[0]
            ok_count += 1
            if it.get("doubtful"):
                doubt_count += 1
            with _DB_LOCK, _connect() as conn:
                conn.execute(
                    """
                    UPDATE tracks
                    SET duration_sec = CASE WHEN ? > 0 THEN ? ELSE duration_sec END,
                        bpm = ?, confidence = ?, key_name = ?, key_camelot = ?,
                        analysis_mode = ?, first_beat_secs = ?, first_downbeat_secs = ?,
                        beats_json = ?, waveform_json = ?, waveform_low_json = ?,
                        doubtful = ?, doubtful_reasons = ?, verified = 0,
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
                        json.dumps(it.get("beats") or []),
                        json.dumps(it.get("waveform") or []),
                        json.dumps(it.get("waveform_low") or []),
                        1 if it.get("doubtful") else 0,
                        json.dumps(it.get("doubtful_reasons") or [], ensure_ascii=False),
                        time.time(),
                        time.time(),
                        tid,
                    ),
                )
                conn.commit()
        except Exception:
            errors += 1
        if progress_cb:
            progress_cb(idx, total, f"({idx}/{total}) {fname}")

    return {"total": total, "ok": ok_count, "doubtful": doubt_count, "errors": errors, "mode": mode}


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
        # Retroceder hasta antes de t=0 para numerar correctamente 1..4 con downbeat exacto en new_db
        k_start = int(-(new_db // period))
        t = new_db + k_start * period
        beat_idx = k_start
        while t < dur and len(beats) < 5000:
            if t >= 0.0:
                beat_num = (beat_idx % 4) + 1
                beats.append([int(round(t * 1000.0)), beat_num])
            beat_idx += 1
            t = new_db + beat_idx * period
    is_ver = bool(verified) if verified is not None else True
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
                1 if is_ver else 0,
                time.time(),
                time.time(),
                int(track_id),
            ),
        )
        conn.commit()
    return get_track_detail(track_id)
