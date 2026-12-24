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


def get_token() -> str:
    try:
        import keyring

        val = keyring.get_password(SERVICE_NAME, TOKEN_ACCOUNT)
        if val:
            return str(val).strip()
    except Exception:
        pass
    return ""


def set_token(token: str) -> None:
    try:
        import keyring

        if token:
            keyring.set_password(SERVICE_NAME, TOKEN_ACCOUNT, token)
        else:
            try:
                keyring.delete_password(SERVICE_NAME, TOKEN_ACCOUNT)
            except Exception:
                pass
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
