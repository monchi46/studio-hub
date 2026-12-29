"""Configuración local y almacén seguro de sesión para MonchiSync."""
from __future__ import annotations

import json
import os
from pathlib import Path
import sys
from typing import Any

SERVICE_NAME = "MonchiSync"
TOKEN_ACCOUNT = "monchihub_jwt"
DEFAULT_API_URL = "https://studio-hub-ha0n.onrender.com"
DEFAULT_WEB_URL = "https://monchihub.vercel.app"


def data_dir() -> Path:
    base = Path(os.environ.get("APPDATA") or (Path.home() / ".config")) / "MonchiSync"
    base.mkdir(parents=True, exist_ok=True)
    return base


def config_path() -> Path:
    return data_dir() / "config.json"


def guess_fl_export_folder() -> str:
    home = Path.home()
    candidates = [
        home / "Documents" / "Image-Line" / "FL Studio" / "Projects",
        home / "Documentos" / "Image-Line" / "FL Studio" / "Projects",
        home / "Music",
        home / "Música",
        home / "Desktop",
    ]
    for c in candidates:
        if c.is_dir():
            return str(c)
    return str(home)


def load_config() -> dict[str, Any]:
    defaults: dict[str, Any] = {
        "api_url": DEFAULT_API_URL,
        "web_url": DEFAULT_WEB_URL,
        "watch_folder": guess_fl_export_folder(),
        "default_project_id": "",
        "username": "",
        "auto_start": True,
        "paused": False,
        "prefer_format": "wav",
    }
    p = config_path()
    if p.is_file():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                defaults.update(raw)
        except Exception:
            pass
    return defaults


def save_config(cfg: dict[str, Any]) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(p)


def _token_fallback_path() -> Path:
    return data_dir() / "session.dat"


def _dpapi_protect(raw: bytes) -> bytes | None:
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

        in_blob = DATA_BLOB(len(raw), ctypes.create_string_buffer(raw, len(raw)))
        out_blob = DATA_BLOB()
        if not ctypes.windll.crypt32.CryptProtectData(
            ctypes.byref(in_blob), "MonchiSync", None, None, None, 0, ctypes.byref(out_blob)
        ):
            return None
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(out_blob.pbData)
    except Exception:
        return None


def _dpapi_unprotect(enc: bytes) -> bytes | None:
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

        in_blob = DATA_BLOB(len(enc), ctypes.create_string_buffer(enc, len(enc)))
        out_blob = DATA_BLOB()
        if not ctypes.windll.crypt32.CryptUnprotectData(
            ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)
        ):
            return None
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(out_blob.pbData)
    except Exception:
        return None


def get_token() -> str:
    try:
        import keyring

        val = keyring.get_password(SERVICE_NAME, TOKEN_ACCOUNT)
        if val:
            return str(val).strip()
    except Exception:
        pass
    p = _token_fallback_path()
    if p.is_file():
        try:
            raw = p.read_bytes()
            dec = _dpapi_unprotect(raw)
            if dec:
                return dec.decode("utf-8").strip()
            if sys.platform != "win32":
                return raw.decode("utf-8").strip()
        except Exception:
            pass
    return ""


def set_token(token: str) -> None:
    saved_keyring = False
    try:
        import keyring

        if token:
            keyring.set_password(SERVICE_NAME, TOKEN_ACCOUNT, token)
            saved_keyring = True
        else:
            try:
                keyring.delete_password(SERVICE_NAME, TOKEN_ACCOUNT)
            except Exception:
                pass
    except Exception:
        pass

    p = _token_fallback_path()
    if not token:
        try:
            p.unlink(missing_ok=True)
        except OSError:
            pass
        return

    # Guardar siempre copia cifrada con Windows DPAPI como respaldo seguro si keyring falla
    try:
        raw = token.strip().encode("utf-8")
        enc = _dpapi_protect(raw)
        if enc is not None:
            p.write_bytes(enc)
        elif not saved_keyring and sys.platform != "win32":
            p.write_bytes(raw)
    except Exception:
        pass


def set_windows_autostart(enabled: bool) -> bool:
    """Activa o desactiva el arranque automático con Windows (HKCU Run)."""
    if sys.platform != "win32":
        return False
    try:
        import winreg

        key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                if getattr(sys, "frozen", False):
                    cmd = f'"{Path(sys.executable).resolve()}" --tray'
                else:
                    script = Path(__file__).resolve().parents[1] / "main.py"
                    cmd = f'"{sys.executable}" "{script}" --tray'
                winreg.SetValueEx(key, SERVICE_NAME, 0, winreg.REG_SZ, cmd)
            else:
                try:
                    winreg.DeleteValue(key, SERVICE_NAME)
                except FileNotFoundError:
                    pass
        return True
    except Exception:
        return False
