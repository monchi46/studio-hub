"""Comprobador e instalador de actualizaciones desde GitHub Releases para MonchiSync."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any

import requests

RELEASES_API = "https://api.github.com/repos/monchi46/studio-hub/releases?per_page=100"
TAG_PREFIX = "monchi-sync-v"


def _resource_root() -> Path:
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            return Path(meipass)
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[1]


def get_current_version() -> str:
    for base in (_resource_root(), Path(__file__).resolve().parents[1]):
        p = base / "version.json"
        if p.is_file():
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                ver = str(data.get("version") or "").strip().lstrip("vV")
                if ver:
                    return ver
            except Exception:
                pass
    return "1.1.2"


def _parse_ver(v: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", v or "")
    return tuple(int(n) for n in nums[:4]) if nums else (0,)


def check_for_updates() -> dict[str, Any]:
    current = get_current_version()
    resp = requests.get(
        RELEASES_API,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": f"MonchiSync/{current}",
        },
        timeout=15,
    )
    if not resp.ok:
        raise RuntimeError(f"GitHub devolvió HTTP {resp.status_code}")

    releases = resp.json()
    if not isinstance(releases, list):
        raise RuntimeError("Respuesta inesperada de GitHub Releases")

    match = None
    for rel in releases:
        tag = str(rel.get("tag_name") or "").strip()
        if tag.lower().startswith(TAG_PREFIX) and not rel.get("draft"):
            match = rel
            break

    if not match:
        return {
            "has_update": False,
            "current_version": current,
            "latest_version": current,
            "download_url": "",
            "notes": "",
        }

    latest = str(match.get("tag_name") or "")[len(TAG_PREFIX):].strip().lstrip("vV")
    exe_url = ""
    for asset in match.get("assets") or []:
        name = str(asset.get("name") or "").lower()
        if name.endswith(".exe"):
            exe_url = str(asset.get("browser_download_url") or "")
            break

    has_update = _parse_ver(latest) > _parse_ver(current) and bool(exe_url)
    notes = str(match.get("body") or "").strip()
    return {
        "has_update": has_update,
        "current_version": current,
        "latest_version": latest or current,
        "download_url": exe_url or str(match.get("html_url") or ""),
        "notes": notes,
    }


def download_and_launch_installer(download_url: str) -> str:
    if not download_url.startswith("https://"):
        raise ValueError("URL de actualización no válida")

    fname = download_url.rsplit("/", 1)[-1] or "MonchiSync-Setup.exe"
    if not fname.lower().endswith(".exe"):
        fname = "MonchiSync-Setup.exe"
    dst = Path(tempfile.gettempdir()) / fname

    with requests.get(
        download_url,
        headers={"User-Agent": f"MonchiSync/{get_current_version()}"},
        stream=True,
        timeout=120,
    ) as r:
        r.raise_for_status()
        with open(dst, "wb") as fh:
            for chunk in r.iter_content(chunk_size=128 * 1024):
                if chunk:
                    fh.write(chunk)

    if not dst.is_file() or dst.stat().st_size < 100_000:
        raise RuntimeError("El instalador descargado está incompleto.")

    if sys.platform == "win32":
        # Cierra procesos de MonchiSync y lanza el instalador de Inno Setup en modo actualización rápida
        subprocess.Popen(
            [str(dst), "/CLOSEAPPLICATIONS", "/RESTARTAPPLICATIONS"],
            creationflags=0x00000008,  # DETACHED_PROCESS
        )
        # Cerrar cualquier instancia en bandeja tras lanzar el instalador
        try:
            subprocess.Popen(
                ["cmd", "/c", "timeout /t 1 /nobreak >nul && taskkill /F /IM MonchiSync.exe >nul 2>&1"],
                creationflags=0x08000000,
            )
        except Exception:
            pass
    else:
        os.chmod(dst, 0o755)
    return str(dst)
