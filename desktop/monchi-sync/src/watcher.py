"""Vigilante de carpeta para exportaciones de FL Studio (watchdog + detección de fin de render + agrupación WAV/MP3)."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import sys
import threading
import time
from typing import Callable

from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

AUDIO_EXTS = {".wav", ".mp3", ".flac", ".aiff", ".aif", ".m4a"}
IGNORE_SUBSTRINGS = ("backup", "autosave", "sliced audio", "recorded")


@dataclass
class DetectedExport:
    stem: str
    folder: Path
    files: list[Path] = field(default_factory=list)

    def pick_primary(self, prefer_format: str = "wav") -> Path:
        pref = f".{prefer_format.lower().lstrip('.')}"
        for f in self.files:
            if f.suffix.lower() == pref:
                return f
        order = [".wav", ".flac", ".mp3", ".aiff", ".m4a"]
        for ext in order:
            for f in self.files:
                if f.suffix.lower() == ext:
                    return f
        return self.files[0]


def _is_candidate_audio(path: Path) -> bool:
    if path.suffix.lower() not in AUDIO_EXTS:
        return False
    low = str(path).lower()
    if any(tok in low for tok in IGNORE_SUBSTRINGS):
        return False
    return True


def _is_file_unlocked_and_nonempty(path: Path) -> tuple[bool, int]:
    try:
        st = path.stat()
        if st.st_size < 16_384:  # <16 KB suele ser cabecera vacía mientras FL empieza
            return False, st.st_size
        with open(path, "rb+") as fh:
            fh.seek(0)
        return True, st.st_size
    except PermissionError:
        # En Windows, PermissionError con rb+ significa que FL Studio sigue escribiendo el archivo
        try:
            st = path.stat()
            if sys.platform == "win32":
                return False, st.st_size
            if st.st_size < 16_384:
                return False, st.st_size
            with open(path, "rb") as fh:
                fh.read(16)
            return True, st.st_size
        except OSError:
            return False, 0
    except OSError:
        return False, 0


class ExportWatcher:
    """Observa recursivamente la carpeta de exportaciones de FL Studio."""

    def __init__(
        self,
        folder: str | Path,
        *,
        on_render_started: Callable[[Path], None] | None = None,
        on_export_ready: Callable[[DetectedExport], None],
        stable_seconds: float = 1.6,
        group_window_seconds: float = 2.5,
    ) -> None:
        self.folder = Path(folder).expanduser()
        self.on_render_started = on_render_started
        self.on_export_ready = on_export_ready
        self.stable_seconds = stable_seconds
        self.group_window_seconds = group_window_seconds

        self._observer: Observer | None = None
        self._lock = threading.Lock()
        self._paused = False
        self._stop_event = threading.Event()
        # path -> (last_size, last_change_monotonic)
        self._pending: dict[Path, tuple[int, float]] = {}
        # (folder, stem_lower) -> (DetectedExport, ready_monotonic)
        self._groups: dict[tuple[Path, str], tuple[DetectedExport, float]] = {}
        # (path_str, size, mtime_int) ya notificados
        self._seen: set[tuple[str, int, int]] = set()
        self._worker: threading.Thread | None = None

    def set_paused(self, paused: bool) -> None:
        self._paused = bool(paused)

    def start(self) -> None:
        if not self.folder.is_dir():
            return
        self.stop()
        self._stop_event.clear()

        watcher = self

        class _Handler(FileSystemEventHandler):
            def on_created(self, event: FileSystemEvent) -> None:
                if not event.is_directory:
                    watcher._register_event(Path(str(event.src_path)))

            def on_modified(self, event: FileSystemEvent) -> None:
                if not event.is_directory:
                    watcher._register_event(Path(str(event.src_path)))

            def on_moved(self, event: FileSystemEvent) -> None:
                if not event.is_directory and getattr(event, "dest_path", None):
                    watcher._register_event(Path(str(event.dest_path)))

        obs = Observer()
        obs.schedule(_Handler(), str(self.folder), recursive=True)
        obs.daemon = True
        obs.start()
        self._observer = obs

        t = threading.Thread(target=self._poll_loop, daemon=True)
        t.start()
        self._worker = t

    def stop(self) -> None:
        self._stop_event.set()
        if self._observer is not None:
            try:
                self._observer.stop()
                self._observer.join(timeout=2.0)
            except Exception:
                pass
            self._observer = None

    def _register_event(self, path: Path) -> None:
        if self._paused or not _is_candidate_audio(path):
            return
        now = time.monotonic()
        is_new = False
        with self._lock:
            if path not in self._pending:
                is_new = True
                size = path.stat().st_size if path.is_file() else 0
                self._pending[path] = (size, now)
            else:
                size = path.stat().st_size if path.is_file() else 0
                prev_size, _ = self._pending[path]
                if size != prev_size:
                    self._pending[path] = (size, now)
        if is_new and self.on_render_started:
            try:
                self.on_render_started(path)
            except Exception:
                pass

    def _poll_loop(self) -> None:
        while not self._stop_event.is_set():
            time.sleep(0.4)
            if self._paused:
                continue
            now = time.monotonic()
            ready_files: list[Path] = []
            with self._lock:
                for p in list(self._pending.keys()):
                    if not p.is_file():
                        self._pending.pop(p, None)
                        continue
                    unlocked, size = _is_file_unlocked_and_nonempty(p)
                    prev_size, last_chg = self._pending[p]
                    if size != prev_size:
                        self._pending[p] = (size, now)
                        continue
                    if unlocked and (now - last_chg) >= self.stable_seconds:
                        self._pending.pop(p, None)
                        mtime = int(p.stat().st_mtime)
                        sig = (str(p.resolve()), size, mtime)
                        if sig not in self._seen:
                            self._seen.add(sig)
                            ready_files.append(p)

                for f in ready_files:
                    key = (f.parent.resolve(), f.stem.lower())
                    if key in self._groups:
                        exp, _ = self._groups[key]
                        if f not in exp.files:
                            exp.files.append(f)
                        self._groups[key] = (exp, now)
                    else:
                        self._groups[key] = (
                            DetectedExport(stem=f.stem, folder=f.parent, files=[f]),
                            now,
                        )

                emit: list[DetectedExport] = []
                for key in list(self._groups.keys()):
                    exp, ready_at = self._groups[key]
                    if (now - ready_at) >= self.group_window_seconds:
                        self._groups.pop(key, None)
                        emit.append(exp)

            for exp in emit:
                try:
                    self.on_export_ready(exp)
                except Exception:
                    pass
