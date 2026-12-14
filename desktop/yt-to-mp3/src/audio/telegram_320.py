"""
Cliente Telegram MTProto (Telethon) local para descargar pistas en 320 kbps / FLAC reales
a través de @deezload2bot usando la cuenta personal del usuario (sesión 100% local en su PC).

Reglas de seguridad y estabilidad:
  - Sesión guardada únicamente en %APPDATA%/YTtoMP3/telegram.session (nunca sale del PC).
  - Pausa cortés entre peticiones (~3.5 s) para evitar FloodWait de Telegram.
  - Respeta cancel_event en todo momento y ante cualquier fallo/timeout devuelve error limpio
    para que el descargador haga fallback automático al modo directo sin bloquear la cola.
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time
from typing import Any, Callable

DEEZLOAD_BOT = "deezload2bot"
MIN_INTERVAL_SEC = 1.5

_TG_LOCK = threading.Lock()
_PENDING_AUTH: dict[str, Any] = {}

# Hilo asyncio persistente para mantener la conexión MTProto abierta entre canciones
# (evita reconectar en cada pista y permite descargar varios audios en paralelo).
_BG_LOOP: asyncio.AbstractEventLoop | None = None
_BG_THREAD: threading.Thread | None = None
_BG_CLIENT: Any = None
_BG_BOT_ENTITY: Any = None
_BG_SEND_LOCK: asyncio.Lock | None = None
_BG_LAST_SEND_TS = 0.0
_BG_SEND_COUNT = 0
_BG_INIT_LOCK = threading.Lock()


def _ensure_bg_loop() -> asyncio.AbstractEventLoop:
    global _BG_LOOP, _BG_THREAD, _BG_SEND_LOCK
    with _BG_INIT_LOCK:
        if _BG_LOOP is not None and _BG_LOOP.is_running():
            return _BG_LOOP
        loop = asyncio.new_event_loop()
        ready = threading.Event()

        def _runner() -> None:
            global _BG_SEND_LOCK
            asyncio.set_event_loop(loop)
            _BG_SEND_LOCK = asyncio.Lock()
            ready.set()
            loop.run_forever()

        t = threading.Thread(target=_runner, name="tg-320-loop", daemon=True)
        t.start()
        ready.wait(timeout=5.0)
        _BG_LOOP = loop
        _BG_THREAD = t
        return loop


def _close_bg_client_sync() -> None:
    """Desconecta el cliente persistente para liberar telegram.session antes de login/logout."""
    global _BG_CLIENT, _BG_BOT_ENTITY
    if _BG_LOOP is None or not _BG_LOOP.is_running() or _BG_CLIENT is None:
        _BG_CLIENT = None
        _BG_BOT_ENTITY = None
        return

    async def _disc() -> None:
        global _BG_CLIENT, _BG_BOT_ENTITY
        c = _BG_CLIENT
        _BG_CLIENT = None
        _BG_BOT_ENTITY = None
        if c is not None:
            try:
                await c.disconnect()
            except Exception:
                pass

    try:
        asyncio.run_coroutine_threadsafe(_disc(), _BG_LOOP).result(timeout=8.0)
    except Exception:
        _BG_CLIENT = None
        _BG_BOT_ENTITY = None


def _get_default_app_creds() -> tuple[int, str]:
    try:
        from src.audio._tg_app_creds import DEFAULT_API_HASH, DEFAULT_API_ID  # type: ignore[import-not-found]
        if int(DEFAULT_API_ID) > 0 and str(DEFAULT_API_HASH).strip():
            return int(DEFAULT_API_ID), str(DEFAULT_API_HASH).strip()
    except Exception:
        pass
    env_id = int(os.environ.get("YTMP3_TG_API_ID") or 0)
    env_hash = str(os.environ.get("YTMP3_TG_API_HASH") or "").strip()
    if env_id > 0 and env_hash:
        return env_id, env_hash
    return 0, ""


def _tg_dir() -> Path:
    base = Path(os.environ.get("APPDATA") or Path.home() / ".config") / "YTtoMP3"
    base.mkdir(parents=True, exist_ok=True)
    return base


def _tg_session_prefix() -> str:
    return str(_tg_dir() / "telegram")


def _tg_meta_path() -> Path:
    return _tg_dir() / "telegram_meta.json"


def _load_tg_meta() -> dict[str, Any]:
    p = _tg_meta_path()
    if p.is_file():
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(d, dict):
                return d
        except Exception:
            pass
    return {}


def _save_tg_meta(meta: dict[str, Any]) -> None:
    try:
        _tg_meta_path().write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _mask_phone(phone: str) -> str:
    s = "".join(c for c in (phone or "") if c.isdigit() or c == "+")
    if len(s) <= 5:
        return s
    return s[:3] + "••••" + s[-3:]


def _run_coro(coro: Any) -> Any:
    loop = asyncio.new_event_loop()
    try:
        asyncio.set_event_loop(loop)
        return loop.run_until_complete(coro)
    finally:
        try:
            loop.close()
        except Exception:
            pass


def get_telegram_status() -> dict[str, Any]:
    meta = _load_tg_meta()
    def_id, def_hash = _get_default_app_creds()
    api_id = int(meta.get("api_id") or 0) or def_id
    api_hash = str(meta.get("api_hash") or "").strip() or def_hash
    phone = str(meta.get("phone") or "").strip()
    session_exists = Path(_tg_session_prefix() + ".session").is_file()
    authorized = bool(meta.get("authorized")) and session_exists and api_id > 0 and bool(api_hash)
    return {
        "configured": api_id > 0 and bool(api_hash),
        "authorized": authorized,
        "has_default_app": def_id > 0 and bool(def_hash),
        "phone_masked": _mask_phone(phone) if phone else "",
        "api_id_set": api_id > 0,
        "bot": f"@{DEEZLOAD_BOT}",
    }


def send_telegram_code(api_id: int, api_hash: str, phone: str) -> dict[str, Any]:
    from telethon import TelegramClient  # type: ignore[import-not-found]

    _close_bg_client_sync()
    def_id, def_hash = _get_default_app_creds()
    api_id = int(api_id or 0) or def_id
    api_hash = str(api_hash or "").strip() or def_hash
    phone = str(phone or "").strip()
    if api_id <= 0 or not api_hash or not phone:
        raise ValueError("Introduce tu número de teléfono con prefijo (ej. +34...) y, si no están integrados, API ID y API Hash.")

    async def _send() -> dict[str, Any]:
        client = TelegramClient(_tg_session_prefix(), api_id, api_hash)
        await client.connect()
        try:
            if await client.is_user_authorized():
                _save_tg_meta({"api_id": api_id, "api_hash": api_hash, "phone": phone, "authorized": True})
                return {"ok": True, "already_authorized": True, "needs_code": False}
            sent = await client.send_code_request(phone)
            _PENDING_AUTH.clear()
            _PENDING_AUTH.update({
                "api_id": api_id,
                "api_hash": api_hash,
                "phone": phone,
                "phone_code_hash": sent.phone_code_hash,
            })
            _save_tg_meta({"api_id": api_id, "api_hash": api_hash, "phone": phone, "authorized": False})
            return {"ok": True, "already_authorized": False, "needs_code": True}
        finally:
            await client.disconnect()

    with _TG_LOCK:
        return _run_coro(_send())


def verify_telegram_code(code: str, password: str = "") -> dict[str, Any]:
    from telethon import TelegramClient  # type: ignore[import-not-found]
    from telethon.errors import SessionPasswordNeededError  # type: ignore[import-not-found]

    _close_bg_client_sync()
    code = str(code or "").strip().replace(" ", "")
    password = str(password or "").strip()
    meta = _PENDING_AUTH or _load_tg_meta()
    api_id = int(meta.get("api_id") or 0)
    api_hash = str(meta.get("api_hash") or "").strip()
    phone = str(meta.get("phone") or "").strip()
    pch = str(_PENDING_AUTH.get("phone_code_hash") or "").strip()
    if api_id <= 0 or not api_hash or not phone:
        raise ValueError("Primero solicita el código con tu teléfono.")

    async def _verify() -> dict[str, Any]:
        client = TelegramClient(_tg_session_prefix(), api_id, api_hash)
        await client.connect()
        try:
            if not await client.is_user_authorized():
                try:
                    if code:
                        await client.sign_in(phone=phone, code=code, phone_code_hash=pch or None)
                    elif password:
                        await client.sign_in(password=password)
                    else:
                        raise ValueError("Introduce el código que te llegó a Telegram.")
                except SessionPasswordNeededError:
                    if not password:
                        return {"ok": False, "needs_password": True, "error": "Tu cuenta tiene verificación en dos pasos (2FA). Introduce tu contraseña de Telegram."}
                    await client.sign_in(password=password)
            _save_tg_meta({"api_id": api_id, "api_hash": api_hash, "phone": phone, "authorized": True})
            _PENDING_AUTH.clear()
            return {"ok": True, "authorized": True}
        finally:
            await client.disconnect()

    with _TG_LOCK:
        return _run_coro(_verify())


def logout_telegram() -> dict[str, Any]:
    _close_bg_client_sync()
    with _TG_LOCK:
        _PENDING_AUTH.clear()
        for suffix in (".session", ".session-journal"):
            Path(_tg_session_prefix() + suffix).unlink(missing_ok=True)
        _tg_meta_path().unlink(missing_ok=True)
    return {"ok": True}


def _convert_audio_file(src: Path, dst: Path, fmt: str, bitrate: str = "320k") -> Path:
    if src.suffix.lower().lstrip(".") == fmt:
        if src.resolve() != dst.resolve():
            shutil.copy2(src, dst)
        return dst
    ffmpeg_bin = shutil.which("ffmpeg") or "ffmpeg"
    cmd = [ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-vn"]
    if fmt == "mp3":
        cmd += ["-c:a", "libmp3lame", "-b:a", bitrate]
    elif fmt == "m4a":
        cmd += ["-c:a", "aac", "-b:a", "320k"]
    elif fmt == "flac":
        cmd += ["-c:a", "flac"]
    elif fmt == "wav":
        cmd += ["-c:a", "pcm_s16le"]
    cmd.append(str(dst))
    kwargs: dict[str, Any] = {"timeout": 60}
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    subprocess.check_call(cmd, **kwargs)
    return dst


def _is_audio_msg(m: Any) -> bool:
    if getattr(m, "out", False):
        return False
    if getattr(m, "audio", None):
        return True
    doc = getattr(m, "document", None)
    f = getattr(m, "file", None)
    if doc and f and str(getattr(f, "ext", "") or "").lower() in (".mp3", ".flac", ".m4a", ".wav"):
        return True
    return False


async def _ensure_persistent_client(api_id: int, api_hash: str) -> tuple[Any, Any]:
    """DEBE llamarse siempre dentro de _BG_SEND_LOCK para evitar colisiones SQLite en telegram.session."""
    global _BG_CLIENT, _BG_BOT_ENTITY
    from telethon import TelegramClient  # type: ignore[import-not-found]

    if _BG_CLIENT is None:
        _BG_CLIENT = TelegramClient(_tg_session_prefix(), api_id, api_hash)
    if not _BG_CLIENT.is_connected():
        await _BG_CLIENT.connect()
    if not await _BG_CLIENT.is_user_authorized():
        raise RuntimeError("Sesión de Telegram expirada; reconecta en Ajustes.")
    if _BG_BOT_ENTITY is None:
        _BG_BOT_ENTITY = await _BG_CLIENT.get_entity(DEEZLOAD_BOT)
    return _BG_CLIENT, _BG_BOT_ENTITY


def download_track_via_deezload(
    *,
    artist: str,
    title: str,
    spotify_url: str | None,
    work_dir: Path,
    stem: str,
    fmt: str = "mp3",
    log_callback: Callable[[str], None] | None = None,
    cancel_event: threading.Event | None = None,
    timeout_sec: float = 35.0,
) -> tuple[Path | None, str]:
    """
    Pide una pista a @deezload2bot usando la sesión persistente local de Telegram.
    Solo serializa el envío/espera del mensaje del bot; la descarga del binario (download_media)
    y la conversión corren en paralelo mientras la siguiente pista ya se está pidiendo.
    """
    st = get_telegram_status()
    if not st["authorized"]:
        return None, "Telegram no está conectado."

    meta = _load_tg_meta()
    def_id, def_hash = _get_default_app_creds()
    api_id = int(meta.get("api_id") or 0) or def_id
    api_hash = str(meta.get("api_hash") or "").strip() or def_hash

    async def _fetch() -> tuple[Path | None, str]:
        global _BG_LAST_SEND_TS
        from telethon import events  # type: ignore[import-not-found]
        from telethon.errors import FloodWaitError  # type: ignore[import-not-found]

        assert _BG_SEND_LOCK is not None
        query = (
            spotify_url.strip()
            if (spotify_url and "open.spotify.com/track/" in spotify_url)
            else f"/trq {artist} - {title}".strip(" -")
        )

        audio_msg: Any = None
        client: Any = None
        last_err = "@deezload2bot no encontró esta pista en Deezer."

        # Fase A (serializada): conexión + diálogo con @deezload2bot hasta recibir el mensaje de audio
        async with _BG_SEND_LOCK:
            if cancel_event and cancel_event.is_set():
                return None, "Cancelado por el usuario."

            try:
                client, bot = await _ensure_persistent_client(api_id, api_hash)
            except (ConnectionError, OSError):
                _close_bg_client_sync_in_loop = None
                global _BG_CLIENT, _BG_BOT_ENTITY
                _BG_CLIENT = None
                _BG_BOT_ENTITY = None
                client, bot = await _ensure_persistent_client(api_id, api_hash)

            # Pausa cortés desde el último mensaje enviado (+ respiro extra de 4 s cada 25 envíos en lotes largos)
            global _BG_SEND_COUNT
            extra_cool = 4.0 if (_BG_SEND_COUNT > 0 and _BG_SEND_COUNT % 25 == 0) else 0.0
            gap = (MIN_INTERVAL_SEC + extra_cool) - (time.time() - _BG_LAST_SEND_TS)
            if gap > 0:
                end_g = time.time() + gap
                while time.time() < end_g:
                    if cancel_event and cancel_event.is_set():
                        return None, "Cancelado por el usuario."
                    await asyncio.sleep(min(0.4, end_g - time.time()))

            inbox: asyncio.Queue[Any] = asyncio.Queue()

            def _on_msg(ev: Any) -> None:
                try:
                    inbox.put_nowait(ev.message)
                except Exception:
                    pass

            client.add_event_handler(_on_msg, events.NewMessage(chats=bot))
            try:
                try:
                    sent = await client.send_message(bot, query)
                    _BG_LAST_SEND_TS = time.time()
                    _BG_SEND_COUNT += 1
                except FloodWaitError as fw:
                    wait_s = int(getattr(fw, "seconds", 0) or 0)
                    if wait_s <= 180 and not (cancel_event and cancel_event.is_set()):
                        if log_callback:
                            log_callback(f"  ⏳ Telegram pidió pausa de {wait_s} s (FloodWait)...")
                        for _ in range(wait_s):
                            if cancel_event and cancel_event.is_set():
                                return None, "Cancelado por el usuario."
                            await asyncio.sleep(1.0)
                        sent = await client.send_message(bot, query)
                        _BG_LAST_SEND_TS = time.time()
                        _BG_SEND_COUNT += 1
                    else:
                        return None, f"Telegram FloodWait ({wait_s} s)."
                except (ConnectionError, OSError):
                    # Microcorte de red: reconectar una vez limpiamente
                    try:
                        await client.disconnect()
                    except Exception:
                        pass
                    _BG_CLIENT = None
                    _BG_BOT_ENTITY = None
                    client, bot = await _ensure_persistent_client(api_id, api_hash)
                    client.add_event_handler(_on_msg, events.NewMessage(chats=bot))
                    sent = await client.send_message(bot, query)
                    _BG_LAST_SEND_TS = time.time()
                    _BG_SEND_COUNT += 1

                min_id = sent.id
                deadline = time.time() + timeout_sec
                clicked_button = False
                try_failed = False

                while time.time() < deadline:
                    if cancel_event and cancel_event.is_set():
                        return None, "Cancelado por el usuario."

                    batch: list[Any] = []
                    try:
                        first = await asyncio.wait_for(inbox.get(), timeout=0.7)
                        batch.append(first)
                        while not inbox.empty():
                            batch.append(inbox.get_nowait())
                    except asyncio.TimeoutError:
                        recent = await client.get_messages(bot, min_id=min_id, limit=5)
                        batch = list(reversed(recent))

                    for m in batch:
                        if getattr(m, "out", False) or getattr(m, "id", 0) <= min_id:
                            continue
                        if _is_audio_msg(m):
                            audio_msg = m
                            break

                        if not clicked_button and getattr(m, "buttons", None):
                            from src.audio.downloader import _match_score

                            best_btn = None
                            best_sc = -1.0
                            fallback_btns = []
                            for row in m.buttons:
                                for btn in row:
                                    txt = str(getattr(btn, "text", "") or "").strip()
                                    low = txt.lower()
                                    if not txt or any(x in low for x in ("cancel", "close", "next", "prev", "back", "settings", "quality", "album", "artist", "playlist")):
                                        continue
                                    fallback_btns.append(btn)
                                    sc = _match_score(artist, title, "", txt)
                                    if sc is not None and sc > best_sc:
                                        best_sc = sc
                                        best_btn = btn
                            if best_btn is None and len(fallback_btns) == 1:
                                best_btn = fallback_btns[0]
                            if best_btn is not None:
                                clicked_button = True
                                deadline = max(deadline, time.time() + 20.0)
                                try:
                                    await best_btn.click()
                                except Exception:
                                    pass

                        txt_low = str(getattr(m, "raw_text", "") or "").lower()
                        if any(w in txt_low for w in ("not found", "no result", "nothing found", "no encontrad", "track unavailable", "error")):
                            last_err = "@deezload2bot no encontró esta pista en Deezer."
                            try_failed = True
                            break

                    if audio_msg is not None or try_failed:
                        break
                if audio_msg is None and not try_failed:
                    last_err = "Tiempo de espera agotado con @deezload2bot."
            finally:
                try:
                    client.remove_event_handler(_on_msg)
                except Exception:
                    pass

        if audio_msg is None or client is None:
            return None, last_err

        # Fase B (en paralelo, fuera de _BG_SEND_LOCK): descarga del binario con cryptg + timeout + conversión
        ext = (audio_msg.file.ext if audio_msg.file and audio_msg.file.ext else ".mp3").lower()
        raw_dl = work_dir / f"tg_raw{ext}"
        try:
            await asyncio.wait_for(client.download_media(audio_msg, file=str(raw_dl)), timeout=90.0)
        except asyncio.TimeoutError:
            raw_dl.unlink(missing_ok=True)
            return None, "Tiempo de espera agotado descargando audio de Telegram."
        if not raw_dl.is_file() or raw_dl.stat().st_size < 100 * 1024:
            raw_dl.unlink(missing_ok=True)
            return None, "Archivo de @deezload2bot incompleto."
        final_path = work_dir / f"{stem}.{fmt}"
        await asyncio.to_thread(_convert_audio_file, raw_dl, final_path, fmt, "320k")
        if raw_dl.exists() and raw_dl.resolve() != final_path.resolve():
            raw_dl.unlink(missing_ok=True)
        return final_path, ""

    loop = _ensure_bg_loop()
    fut = asyncio.run_coroutine_threadsafe(_fetch(), loop)
    try:
        return fut.result(timeout=timeout_sec + 210.0)
    except Exception as exc:  # noqa: BLE001
        return None, f"Error Telegram: {str(exc)[:140]}"
