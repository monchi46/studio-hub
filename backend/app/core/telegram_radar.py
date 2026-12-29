from __future__ import annotations

import asyncio
import base64
import hashlib
import html
import random
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote_plus

import httpx

from .config import get_settings

try:
    from cryptography.fernet import Fernet
except Exception:  # pragma: no cover
    Fernet = None  # type: ignore[assignment]

try:
    from telethon import TelegramClient
    from telethon.errors import (
        ChannelPrivateError,
        FloodWaitError,
        InviteHashExpiredError,
        InviteHashInvalidError,
        PeerFloodError,
        PhoneCodeExpiredError,
        PhoneCodeInvalidError,
        SessionPasswordNeededError,
        UserAlreadyParticipantError,
    )
    from telethon.sessions import StringSession
    from telethon.tl.functions.channels import JoinChannelRequest
    from telethon.tl.functions.messages import ImportChatInviteRequest

    TELETHON_AVAILABLE = True
except Exception:  # pragma: no cover
    TELETHON_AVAILABLE = False
    TelegramClient = None  # type: ignore[assignment]
    StringSession = None  # type: ignore[assignment]


VALID_CATEGORIES = {"drumkit", "preset", "pack", "plugin"}
_DOWNLOAD_LINK_RE = re.compile(
    r"https?://(?:drive\.google\.com|mega\.nz|mediafire\.com|www\.mediafire\.com|"
    r"krakenfiles\.com|pixeldrain\.com|gofile\.io|dropbox\.com|www\.dropbox\.com|"
    r"workupload\.com|we\.tl|wetransfer\.com|send\.cm|1fichier\.com|catbox\.moe|"
    r"files\.catbox\.moe|github\.com)/[^\s\"'<>]+",
    re.IGNORECASE,
)
_AUDIO_ARCHIVE_EXT_RE = re.compile(
    r"\.(?:zip|rar|7z|tar|gz|wav|mp3|flp|fst|fxp|fxb|preset|vital|nmsv|dll|vst3|pkg|dmg)$",
    re.IGNORECASE,
)

# Pending interactive logins kept in memory for up to 10 minutes
_PENDING_LOGINS: dict[str, dict[str, Any]] = {}


def _get_fernet() -> Any:
    if Fernet is None:
        raise RuntimeError("cryptography no está instalado en el servidor")
    settings = get_settings()
    secret = (settings.telegram_session_key or settings.jwt_secret or "monchihub-tg").encode("utf-8")
    key = base64.urlsafe_b64encode(hashlib.sha256(secret).digest())
    return Fernet(key)


def encrypt_telegram_session(session_str: str) -> str:
    return _get_fernet().encrypt(session_str.encode("utf-8")).decode("utf-8")


def decrypt_telegram_session(encrypted: str) -> str:
    return _get_fernet().decrypt(encrypted.encode("utf-8")).decode("utf-8")


def mask_phone(phone: str) -> str:
    digits = re.sub(r"\s+", "", phone.strip())
    if len(digits) <= 5:
        return "***"
    return f"{digits[:3]}***{digits[-2:]}"


def normalize_telegram_invite(raw: str) -> tuple[str, str | None, str] | None:
    """
    Normalizes a Telegram link or @username into (invite_url, public_username_or_None, default_title).
    Supports:
      - https://t.me/canal
      - https://t.me/+InviteHash
      - https://t.me/joinchat/InviteHash
      - t.me/canal
      - @canal
    """
    s = raw.strip()
    if not s or s.startswith("#"):
        return None
    if s.startswith("@"):
        uname = re.sub(r"[^A-Za-z0-9_]", "", s[1:])
        if len(uname) < 3:
            return None
        return (f"https://t.me/{uname}", uname, uname)

    m = re.search(
        r"(?:https?://)?(?:www\.)?(?:t\.me|telegram\.me)/(?:s/)?(\+[A-Za-z0-9_-]+|joinchat/[A-Za-z0-9_-]+|[A-Za-z0-9_]{3,})",
        s,
        re.IGNORECASE,
    )
    if not m:
        return None
    slug = m.group(1)
    if slug.startswith("+") or slug.lower().startswith("joinchat/"):
        invite_url = f"https://t.me/{slug}"
        short = slug.split("/")[-1][:8]
        return (invite_url, None, f"Grupo privado {short}")
    if slug.lower() in {"addlist", "share", "proxy", "socks", "iv", "s"}:
        return None
    return (f"https://t.me/{slug}", slug, slug)


def parse_telegram_groups_txt(raw_text: str, default_category: str = "drumkit") -> list[dict[str, Any]]:
    """
    Parses a .txt file (one group per line).
    Optional pipe format: `https://t.me/canal | Nombre visible | drumkit`
    """
    cat_default = default_category if default_category in VALID_CATEGORIES else "drumkit"
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for line in raw_text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = [p.strip() for p in stripped.split("|")]
        parsed = normalize_telegram_invite(parts[0])
        if not parsed:
            continue
        invite_url, username, fallback_title = parsed
        key = invite_url.lower()
        if key in seen:
            continue
        seen.add(key)
        title = parts[1][:100] if len(parts) > 1 and parts[1] else fallback_title
        cat = parts[2].lower() if len(parts) > 2 and parts[2].lower() in VALID_CATEGORIES else cat_default
        out.append(
            {
                "invite_url": invite_url,
                "username": username,
                "title": title,
                "category": cat,
            }
        )
    return out


def classify_telegram_category(text: str, fallback: str = "drumkit") -> str:
    low = text.lower()
    if any(k in low for k in ("vst", "vst3", "plugin", "kontakt", "omnisphere", "fl studio", "ableton", "crack")):
        return "plugin"
    if any(k in low for k in ("preset", "serum", "vital", "bank", "electrax", "zenology", "analog lab", "portal")):
        return "preset"
    if any(k in low for k in ("drumkit", "drum kit", "stash", "808", "one shot", "oneshot", "hihat")):
        return "drumkit"
    if any(k in low for k in ("loopkit", "loop kit", "sample pack", "samples", "midi")):
        return "pack"
    return fallback if fallback in VALID_CATEGORIES else "drumkit"


def _clean_tg_text(raw: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", raw, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{2,}", "\n", text)
    return text.strip()


def _extract_title_and_summary(text: str, file_name: str | None = None) -> tuple[str, str]:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    first = lines[0] if lines else ""
    if file_name and (not first or len(first) < 6):
        title = re.sub(r"\.[a-z0-9]{2,5}$", "", file_name, flags=re.IGNORECASE).replace("_", " ").strip()
    else:
        title = first
    title = re.sub(r"https?://\S+", "", title).strip(" -|•·:")
    if not title and file_name:
        title = file_name
    title = title[:240]
    summary = " · ".join(lines[:3])[:420]
    if file_name and file_name.lower() not in summary.lower():
        summary = f"Archivo: {file_name}" + (f" · {summary}" if summary else "")
    return title, summary[:420]


async def fetch_public_channel_web(
    username: str,
    title: str,
    category: str = "drumkit",
    query: str | None = None,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """
    Zero-auth public Telegram channel scraper via https://t.me/s/<username>.
    Works for public channels immediately without TELEGRAM_API_ID or any user account.
    """
    url = f"https://t.me/s/{username}"
    if query and query.strip():
        url += f"?q={quote_plus(query.strip())}"

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9,es;q=0.8",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True, headers=headers) as client:
            resp = await client.get(url)
            if resp.status_code != 200:
                return []
            body = resp.text
    except Exception:
        return []

    if "tgme_widget_message_wrap" not in body:
        return []

    blocks = body.split("tgme_widget_message_wrap")
    items: list[dict[str, Any]] = []
    source_name = f"TG · {title[:42]}"

    for blk in blocks[1:]:
        post_m = re.search(r'data-post="([^"]+)"', blk)
        if not post_m:
            continue
        post_ref = post_m.group(1)  # e.g. channelname/1234
        msg_url = f"https://t.me/{post_ref}"

        text_m = re.search(
            r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>',
            blk,
            re.DOTALL,
        )
        doc_m = re.search(
            r'<div class="tgme_widget_message_document_title[^"]*"[^>]*>(.*?)</div>',
            blk,
            re.DOTALL,
        )
        file_name = _clean_tg_text(doc_m.group(1)) if doc_m else None
        msg_text = _clean_tg_text(text_m.group(1)) if text_m else ""
        if not msg_text and not file_name:
            continue

        # Must have a file or a link or kit-related text to avoid pure chat noise
        dl_match = _DOWNLOAD_LINK_RE.search(blk) or _DOWNLOAD_LINK_RE.search(msg_text)
        has_media_file = bool(file_name and _AUDIO_ARCHIVE_EXT_RE.search(file_name))
        if not dl_match and not has_media_file and not query:
            if len(msg_text) < 18:
                continue

        item_title, summary = _extract_title_and_summary(msg_text, file_name)
        if not item_title or len(item_title) < 3:
            continue

        dt_m = re.search(r'<time[^>]+datetime="([^"]+)"', blk)
        pub_dt = datetime.now(timezone.utc)
        if dt_m:
            try:
                pub_dt = datetime.fromisoformat(dt_m.group(1).replace("Z", "+00:00"))
            except Exception:
                pass

        thumb_m = re.search(r"background-image:url\('([^']+)'\)", blk)
        thumb_url = thumb_m.group(1) if thumb_m and thumb_m.group(1).startswith("http") else None

        items.append(
            {
                "title": item_title,
                "source": source_name,
                "category": classify_telegram_category(f"{item_title} {summary}", category),
                "url": msg_url,
                "author": f"@{username}",
                "thumbnail_url": thumb_url,
                "summary": summary or item_title,
                "published_at": pub_dt,
            }
        )

    items.reverse()  # newest first
    return items[:limit]


def _cleanup_expired_pending_logins() -> None:
    now = time.monotonic()
    stale = [uid for uid, data in _PENDING_LOGINS.items() if now - data.get("created_at", 0) > 600]
    for uid in stale:
        entry = _PENDING_LOGINS.pop(uid, None)
        if entry and entry.get("client"):
            try:
                asyncio.create_task(entry["client"].disconnect())
            except Exception:
                pass


def _require_telethon() -> tuple[int, str]:
    settings = get_settings()
    if not TELETHON_AVAILABLE:
        raise RuntimeError("Telethon no está instalado en el servidor.")
    if not settings.is_telegram_configured:
        raise RuntimeError(
            "Faltan TELEGRAM_API_ID y TELEGRAM_API_HASH en el servidor (créalos gratis en my.telegram.org)."
        )
    return int(settings.telegram_api_id), settings.telegram_api_hash


async def start_telegram_login(user_id: str, phone: str) -> dict[str, Any]:
    api_id, api_hash = _require_telethon()
    _cleanup_expired_pending_logins()

    clean_phone = re.sub(r"[^\d+]", "", phone.strip())
    if not clean_phone.startswith("+") or len(clean_phone) < 8:
        raise ValueError("Introduce el teléfono con prefijo internacional (ej. +34600112233).")

    prev = _PENDING_LOGINS.pop(user_id, None)
    if prev and prev.get("client"):
        try:
            await prev["client"].disconnect()
        except Exception:
            pass

    client = TelegramClient(StringSession(), api_id, api_hash)
    await client.connect()
    try:
        sent = await client.send_code_request(clean_phone)
    except FloodWaitError as e:
        await client.disconnect()
        raise RuntimeError(f"Telegram pide esperar {e.seconds}s antes de pedir otro código.") from e
    except Exception as e:
        await client.disconnect()
        raise RuntimeError(f"No se pudo enviar el código de Telegram: {e}") from e

    _PENDING_LOGINS[user_id] = {
        "client": client,
        "phone": clean_phone,
        "phone_code_hash": sent.phone_code_hash,
        "created_at": time.monotonic(),
    }
    return {
        "status": "code_sent",
        "phone_hint": mask_phone(clean_phone),
        "phone_code_hash": sent.phone_code_hash,
    }


async def verify_telegram_login(
    user_id: str,
    code: str,
    password: str | None = None,
) -> dict[str, Any]:
    _require_telethon()
    _cleanup_expired_pending_logins()

    pending = _PENDING_LOGINS.get(user_id)
    if not pending:
        raise ValueError("La sesión de verificación ha caducado. Vuelve a pedir el código.")

    client = pending["client"]
    phone = pending["phone"]
    phone_code_hash = pending["phone_code_hash"]
    clean_code = re.sub(r"\s+", "", code.strip())

    try:
        if password:
            await client.sign_in(password=password)
        else:
            await client.sign_in(phone=phone, code=clean_code, phone_code_hash=phone_code_hash)
    except SessionPasswordNeededError:
        return {"status": "needs_2fa", "phone_hint": mask_phone(phone)}
    except PhoneCodeInvalidError as e:
        raise ValueError("Código de Telegram incorrecto.") from e
    except PhoneCodeExpiredError as e:
        _PENDING_LOGINS.pop(user_id, None)
        await client.disconnect()
        raise ValueError("El código ha caducado. Solicita uno nuevo.") from e
    except Exception as e:
        raise RuntimeError(f"Error al verificar Telegram: {e}") from e

    me = await client.get_me()
    session_str = client.session.save()
    _PENDING_LOGINS.pop(user_id, None)
    await client.disconnect()

    full_name = " ".join(filter(None, [getattr(me, "first_name", ""), getattr(me, "last_name", "")])).strip()
    username = getattr(me, "username", None)
    return {
        "status": "connected",
        "session_str": session_str,
        "phone_hint": mask_phone(phone),
        "telegram_username": username,
        "telegram_name": full_name or username or "Usuario Telegram",
    }


async def join_telegram_groups_safe(
    session_str: str,
    groups: list[dict[str, Any]],
    max_batch: int = 6,
) -> dict[str, Any]:
    """
    Joins up to `max_batch` Telegram groups/channels with anti-spam jitter.
    Immediately stops on FloodWaitError / PeerFloodError to keep the account safe.
    """
    api_id, api_hash = _require_telethon()
    client = TelegramClient(StringSession(session_str), api_id, api_hash)
    await client.connect()
    joined: list[str] = []
    already: list[str] = []
    failed: list[dict[str, str]] = []
    flood_wait = 0
    processed = 0

    try:
        if not await client.is_user_authorized():
            raise RuntimeError("Tu sesión de Telegram caducó. Vuelve a conectarla.")

        for g in groups:
            if len(joined) >= max_batch:
                break
            processed += 1
            invite_url = g["invite_url"]
            title = g.get("title") or invite_url
            username = g.get("username")
            try:
                if username:
                    entity = await client.get_entity(username)
                    await client(JoinChannelRequest(entity))
                else:
                    hash_m = re.search(r"(?:\+|joinchat/)([A-Za-z0-9_-]+)", invite_url)
                    if not hash_m:
                        failed.append({"title": title, "reason": "Enlace no válido"})
                        continue
                    await client(ImportChatInviteRequest(hash_m.group(1)))
                joined.append(title)
                if len(joined) < max_batch:
                    await asyncio.sleep(random.uniform(4.0, 7.0))
            except UserAlreadyParticipantError:
                already.append(title)
            except FloodWaitError as e:
                flood_wait = int(e.seconds)
                break
            except PeerFloodError:
                flood_wait = 900
                break
            except (InviteHashExpiredError, InviteHashInvalidError, ChannelPrivateError):
                failed.append({"title": title, "reason": "Invitación caducada o privada"})
            except Exception as e:
                msg = str(e)
                if "already a participant" in msg.lower():
                    already.append(title)
                else:
                    failed.append({"title": title, "reason": msg[:80]})
    finally:
        await client.disconnect()

    remaining = max(0, len(groups) - processed)
    return {
        "joined": joined,
        "already_joined": already,
        "failed": failed,
        "remaining": remaining,
        "flood_wait_seconds": flood_wait,
    }


def _telethon_msg_to_radar_item(
    msg: Any,
    chat_title: str,
    chat_username: str | None,
    chat_id: int | None,
    default_category: str = "drumkit",
    is_personal: bool = False,
) -> dict[str, Any] | None:
    text = (getattr(msg, "message", None) or "").strip()
    file_name: str | None = None
    doc = getattr(msg, "document", None)
    if doc and getattr(doc, "attributes", None):
        for attr in doc.attributes:
            fn = getattr(attr, "file_name", None)
            if fn:
                file_name = str(fn)
                break

    if not text and not file_name:
        return None

    item_title, summary = _extract_title_and_summary(text, file_name)
    if not item_title or len(item_title) < 3:
        return None

    msg_id = getattr(msg, "id", 0)
    if chat_username:
        url = f"https://t.me/{chat_username}/{msg_id}"
    elif chat_id:
        clean_cid = str(chat_id).replace("-100", "")
        url = f"https://t.me/c/{clean_cid}/{msg_id}"
    else:
        return None

    dl_match = _DOWNLOAD_LINK_RE.search(text)
    if dl_match and dl_match.group(0) not in summary:
        summary = f"{summary} · {dl_match.group(0)}"[:420]

    pub_dt = getattr(msg, "date", None) or datetime.now(timezone.utc)
    if pub_dt.tzinfo is None:
        pub_dt = pub_dt.replace(tzinfo=timezone.utc)

    prefix = "TG · Mi grupo" if is_personal else "TG"
    source_name = f"{prefix} · {chat_title[:36]}" if is_personal else f"TG · {chat_title[:42]}"
    return {
        "title": item_title,
        "source": source_name,
        "category": classify_telegram_category(f"{item_title} {summary}", default_category),
        "url": url,
        "author": f"@{chat_username}" if chat_username else chat_title[:60],
        "thumbnail_url": None,
        "summary": summary or item_title,
        "published_at": pub_dt,
    }


async def search_telegram_with_session(
    session_str: str,
    query: str,
    groups: list[dict[str, Any]],
    include_user_dialogs: bool = True,
    limit_per_chat: int = 12,
    max_total: int = 60,
) -> list[dict[str, Any]]:
    """
    Searches Telegram groups/channels via Telethon MTProto.
    - When `include_user_dialogs=True` (personal user session), searches the user's own groups/channels!
    - When `include_user_dialogs=False` (shared admin indexer), searches only the admin-curated `groups`.
    """
    if not TELETHON_AVAILABLE:
        return []
    settings = get_settings()
    if not settings.is_telegram_configured:
        return []

    client = TelegramClient(StringSession(session_str), int(settings.telegram_api_id), settings.telegram_api_hash)
    await client.connect()
    results: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    try:
        if not await client.is_user_authorized():
            return []

        targets: list[tuple[Any, str, str | None, str, bool]] = []
        seen_chat_ids: set[int] = set()

        for g in groups[:20]:
            uname = g.get("username")
            if not uname:
                continue
            try:
                ent = await client.get_entity(uname)
                cid = getattr(ent, "id", 0)
                if cid and cid not in seen_chat_ids:
                    seen_chat_ids.add(cid)
                    targets.append(
                        (ent, g.get("title") or getattr(ent, "title", uname), uname, g.get("category", "drumkit"), False)
                    )
            except Exception:
                continue

        if include_user_dialogs:
            async for dialog in client.iter_dialogs(limit=40):
                if not (dialog.is_group or dialog.is_channel):
                    continue
                ent = dialog.entity
                cid = getattr(ent, "id", 0)
                if not cid or cid in seen_chat_ids:
                    continue
                seen_chat_ids.add(cid)
                targets.append(
                    (ent, dialog.name or "Grupo Telegram", getattr(ent, "username", None), "drumkit", True)
                )

        for ent, ctitle, cuname, ccat, is_personal in targets:
            if len(results) >= max_total:
                break
            try:
                async for msg in client.iter_messages(ent, search=query, limit=limit_per_chat):
                    item = _telethon_msg_to_radar_item(
                        msg, ctitle, cuname, getattr(ent, "id", None), ccat, is_personal=is_personal
                    )
                    if item and item["url"] not in seen_urls:
                        seen_urls.add(item["url"])
                        results.append(item)
            except Exception:
                continue
    finally:
        await client.disconnect()

    return results[:max_total]


async def fetch_telegram_groups_recent(
    groups: list[dict[str, Any]],
    shared_session_str: str | None = None,
    limit_per_group: int = 20,
) -> list[dict[str, Any]]:
    """
    Fetches recent posts from all enabled community Telegram groups for indexing in splice.radar_items.
    - Uses public web preview (`t.me/s/<username>`) for public channels (zero auth).
    - Uses Telethon shared indexer session (if connected by admin) for private groups & richer metadata.
    """
    all_items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    # 1. Public channels via zero-auth web preview (fast, parallel)
    public_groups = [g for g in groups if g.get("username")]
    if public_groups:
        tasks = [
            fetch_public_channel_web(
                g["username"],
                g.get("title") or g["username"],
                g.get("category", "drumkit"),
                query=None,
                limit=limit_per_group,
            )
            for g in public_groups[:25]
        ]
        batches = await asyncio.gather(*tasks, return_exceptions=True)
        for batch in batches:
            if isinstance(batch, list):
                for it in batch:
                    if it["url"] not in seen_urls:
                        seen_urls.add(it["url"])
                        all_items.append(it)

    # 2. Shared Telethon indexer for private groups (or all groups if configured)
    if shared_session_str and TELETHON_AVAILABLE and get_settings().is_telegram_configured:
        settings = get_settings()
        client = TelegramClient(
            StringSession(shared_session_str),
            int(settings.telegram_api_id),
            settings.telegram_api_hash,
        )
        await client.connect()
        try:
            if await client.is_user_authorized():
                # Build lookup of dialogs the shared account is already in
                dialog_by_uname: dict[str, Any] = {}
                dialog_by_title: dict[str, Any] = {}
                async for d in client.iter_dialogs(limit=120):
                    if d.is_group or d.is_channel:
                        uname = (getattr(d.entity, "username", None) or "").lower()
                        if uname:
                            dialog_by_uname[uname] = d.entity
                        if d.name:
                            dialog_by_title[d.name.strip().lower()] = d.entity

                for g in groups[:30]:
                    uname = (g.get("username") or "").lower()
                    ent = dialog_by_uname.get(uname) if uname else dialog_by_title.get((g.get("title") or "").strip().lower())
                    if not ent and uname:
                        try:
                            ent = await client.get_entity(uname)
                        except Exception:
                            ent = None
                    if not ent:
                        continue
                    try:
                        async for msg in client.iter_messages(ent, limit=limit_per_group):
                            item = _telethon_msg_to_radar_item(
                                msg,
                                g.get("title") or getattr(ent, "title", uname or "Telegram"),
                                getattr(ent, "username", None),
                                getattr(ent, "id", None),
                                g.get("category", "drumkit"),
                                is_personal=False,
                            )
                            if item and item["url"] not in seen_urls:
                                seen_urls.add(item["url"])
                                all_items.append(item)
                    except Exception:
                        continue
        finally:
            await client.disconnect()

    return all_items
