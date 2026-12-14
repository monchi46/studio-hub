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
MIN_INTERVAL_SEC = 3.5

_TG_LOCK = threading.Lock()
_LAST_REQ_TS = 0.0
_PENDING_AUTH: dict[str, Any] = {}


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

    code = str(code or "").strip().replace(" ", "")
    password = str(password or "").strip()
    meta = _PENDING_AUTH or _load_tg_meta()
    api_id = int(meta.get("api_id") or 0)
    api_hash = str(meta.get("api_hash") or "").strip()
    phone = str(meta.get("phone") or "").strip()
    pch = str(_PENDING_AUTH.get("phone_code_hash") or "").strip()
    if api_id <= 0 or not api_hash or not phone:
        raise ValueError("Primero solicita el código con tu API ID, API Hash y teléfono.")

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
    timeout_sec: float = 42.0,
) -> tuple[Path | None, str]:
    """
    Pide una pista a @deezload2bot usando la sesión local de Telegram.
    Devuelve (ruta_archivo_descargado, error_msg).
    """
    global _LAST_REQ_TS

    st = get_telegram_status()
    if not st["authorized"]:
        return None, "Telegram no está conectado."

    meta = _load_tg_meta()
    api_id = int(meta["api_id"])
    api_hash = str(meta["api_hash"])

    async def _fetch() -> tuple[Path | None, str]:
        from telethon import TelegramClient  # type: ignore[import-not-found]
        from telethon.errors import FloodWaitError  # type: ignore[import-not-found]

        client = TelegramClient(_tg_session_prefix(), api_id, api_hash)
        await client.connect()
        try:
            if not await client.is_user_authorized():
                return None, "Sesión de Telegram expirada; reconecta en Ajustes."

            bot = await client.get_entity(DEEZLOAD_BOT)

            # Construimos hasta 2 intentos: 1) enlace directo Spotify (si existe), 2) texto limpio (primer artista + título)
            import re
            first_artist = re.split(r"[,&/]|\bfeat\.?\b|\bft\.?\b", artist or "", maxsplit=1, flags=re.IGNORECASE)[0].strip()
            clean_title = re.sub(r"\s*[\(\[]\s*(?:feat\.?|ft\.?|with)\b[^\)\]]*[\)\]]", "", title or "", flags=re.IGNORECASE).strip()
            clean_title = clean_title.replace("#", "").strip()
            text_query = f"{first_artist} {clean_title}".strip() if first_artist else clean_title

            queries: list[str] = []
            if spotify_url and "open.spotify.com/track/" in spotify_url:
                queries.append(spotify_url.strip())
            if text_query and text_query not in queries:
                queries.append(text_query)
            if not queries:
                queries.append(f"{artist} - {title}".strip(" -"))

            last_err = "@deezload2bot no encontró esta pista en Deezer."

            for q_idx, query in enumerate(queries):
                if cancel_event and cancel_event.is_set():
                    return None, "Cancelado por el usuario."
                if q_idx > 0:
                    if log_callback:
                        log_callback(f"  ↻ Reintentando en @deezload2bot por texto: {query}")
                    await asyncio.sleep(2.0)

                last_msgs = await client.get_messages(bot, limit=1)
                min_id = last_msgs[0].id if last_msgs else 0

                try:
                    sent = await client.send_message(bot, query)
                    min_id = max(min_id, sent.id)
                except FloodWaitError as fw:
                    wait_s = int(getattr(fw, "seconds", 0) or 0)
                    if wait_s <= 45 and not (cancel_event and cancel_event.is_set()):
                        if log_callback:
                            log_callback(f"  Telegram pidió pausa de {wait_s} s (FloodWait)...")
                        for _ in range(wait_s):
                            if cancel_event and cancel_event.is_set():
                                return None, "Cancelado por el usuario."
                            await asyncio.sleep(1.0)
                        sent = await client.send_message(bot, query)
                        min_id = max(min_id, sent.id)
                    else:
                        return None, f"Telegram FloodWait ({wait_s} s)."

                per_try_timeout = 22.0 if (q_idx == 0 and len(queries) > 1) else timeout_sec
                deadline = time.time() + per_try_timeout
                clicked_button = False
                try_failed = False

                while time.time() < deadline:
                    if cancel_event and cancel_event.is_set():
                        return None, "Cancelado por el usuario."
                    await asyncio.sleep(1.4)
                    msgs = await client.get_messages(bot, min_id=min_id, limit=8)
                    for m in reversed(msgs):
                        if m.out:
                            continue
                        # 1) Si el bot devolvió archivo de audio/documento (.mp3 / .flac)
                        if m.audio or (m.document and (m.file and (m.file.ext or "").lower() in (".mp3", ".flac", ".m4a", ".wav"))):
                            ext = (m.file.ext if m.file and m.file.ext else ".mp3").lower()
                            raw_dl = work_dir / f"tg_raw{ext}"
                            await client.download_media(m, file=str(raw_dl))
                            if not raw_dl.is_file() or raw_dl.stat().st_size < 100 * 1024:
                                raw_dl.unlink(missing_ok=True)
                                last_err = "Archivo de @deezload2bot incompleto."
                                try_failed = True
                                break
                            final_path = work_dir / f"{stem}.{fmt}"
                            _convert_audio_file(raw_dl, final_path, fmt, bitrate="320k")
                            if raw_dl.exists() and raw_dl.resolve() != final_path.resolve():
                                raw_dl.unlink(missing_ok=True)
                            return final_path, ""

                        # 2) Si el bot devolvió botones inline de selección, elegir el mejor candidato
                        if not clicked_button and m.buttons:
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
                                deadline = max(deadline, time.time() + 25.0)
                                try:
                                    await best_btn.click()
                                except Exception:
                                    pass

                        # 3) Si el bot respondió texto de "no encontrado"
                        txt_low = str(m.raw_text or "").lower()
                        if any(w in txt_low for w in ("not found", "no result", "nothing found", "no encontrad", "track unavailable", "error")):
                            last_err = "@deezload2bot no encontró esta pista en Deezer."
                            try_failed = True
                            break
                    if try_failed:
                        break
                if not try_failed:
                    last_err = "Tiempo de espera agotado con @deezload2bot."

            return None, last_err
        finally:
            await client.disconnect()

    with _TG_LOCK:
        # Pausa cortés entre peticiones para no activar límites de Telegram
        wait_gap = MIN_INTERVAL_SEC - (time.time() - _LAST_REQ_TS)
        if wait_gap > 0:
            end_w = time.time() + wait_gap
            while time.time() < end_w:
                if cancel_event and cancel_event.is_set():
                    return None, "Cancelado por el usuario."
                time.sleep(0.25)
        try:
            res = _run_coro(_fetch())
        except Exception as exc:  # noqa: BLE001
            res = (None, f"Error Telegram: {str(exc)[:140]}")
        _LAST_REQ_TS = time.time()
        return res
