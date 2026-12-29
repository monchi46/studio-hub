"""Cliente HTTP de MonchiHub para MonchiSync (con pre-despertar de Render y reintentos)."""
from __future__ import annotations

from pathlib import Path
import threading
import time
from typing import Any

import requests

from .config import get_token, load_config, save_config, set_token


class MonchiHubApiError(RuntimeError):
    pass


class MonchiHubClient:
    def __init__(self, api_url: str | None = None) -> None:
        cfg = load_config()
        self.api_url = (api_url or cfg.get("api_url") or "https://studio-hub-ha0n.onrender.com").rstrip("/")
        self.web_url = (cfg.get("web_url") or "https://monchihub.vercel.app").rstrip("/")
        self._last_wake = 0.0

    def _headers(self) -> dict[str, str]:
        token = get_token()
        return {"Authorization": f"Bearer {token}"} if token else {}

    def wake_server_async(self) -> None:
        """Envía un /api/health en segundo plano nada más empezar un render en FL Studio
        para despertar Render Free antes de que termine la exportación."""
        now = time.monotonic()
        if now - self._last_wake < 45.0:
            return
        self._last_wake = now

        def _ping() -> None:
            try:
                requests.get(f"{self.api_url}/api/health", timeout=25)
            except Exception:
                pass

        threading.Thread(target=_ping, daemon=True).start()

    def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        data: dict[str, Any] | None = None,
        files: dict[str, Any] | None = None,
        timeout: int = 60,
        retries: int = 3,
    ) -> dict[str, Any]:
        url = f"{self.api_url}{path}"
        last_err = ""
        for attempt in range(1, retries + 1):
            if files:
                for val in files.values():
                    fh = val[1] if isinstance(val, tuple) and len(val) >= 2 else val
                    if hasattr(fh, "seek"):
                        try:
                            fh.seek(0)
                        except Exception:
                            pass
            try:
                resp = requests.request(
                    method,
                    url,
                    headers=self._headers(),
                    json=json_body,
                    data=data,
                    files=files,
                    timeout=timeout,
                )
                if resp.status_code in (502, 503, 504) and attempt < retries:
                    time.sleep(3 * attempt)
                    continue
                if resp.status_code == 401:
                    raise MonchiHubApiError("Sesión caducada o credenciales inválidas. Inicia sesión de nuevo.")
                if not resp.ok:
                    detail = ""
                    try:
                        detail = str(resp.json().get("detail") or "")
                    except Exception:
                        detail = resp.text[:160]
                    raise MonchiHubApiError(detail or f"Error HTTP {resp.status_code}")
                return resp.json() if resp.content else {}
            except MonchiHubApiError:
                raise
            except requests.RequestException as exc:
                last_err = str(exc)
                if attempt < retries:
                    time.sleep(2 * attempt)
                    continue
        raise MonchiHubApiError(f"No se pudo conectar con MonchiHub ({last_err})")

    def login(self, username: str, password: str) -> dict[str, Any]:
        res = self._request(
            "POST",
            "/api/auth/login",
            json_body={"username": username.strip(), "password": password},
            timeout=45,
        )
        token = str(res.get("access_token") or "")
        if not token:
            raise MonchiHubApiError("El servidor no devolvió un token válido.")
        set_token(token)
        cfg = load_config()
        cfg["username"] = str((res.get("user") or {}).get("username") or username.strip())
        save_config(cfg)
        return res

    def logout(self) -> None:
        set_token("")
        cfg = load_config()
        cfg["username"] = ""
        save_config(cfg)

    def get_me(self) -> dict[str, Any]:
        return self._request("GET", "/api/auth/me", timeout=35)

    def list_projects(self) -> list[dict[str, Any]]:
        res = self._request("GET", "/api/beats/projects", timeout=45)
        return list(res.get("items") or [])

    def get_project_detail(self, project_id: str) -> dict[str, Any]:
        return self._request("GET", f"/api/beats/projects/{project_id}", timeout=45)

    def create_project(self, title: str) -> dict[str, Any]:
        return self._request(
            "POST",
            "/api/beats/projects",
            json_body={"title": title.strip() or "Mis Beats FL"},
            timeout=45,
        )

    def upload_new_track(
        self,
        project_id: str,
        file_path: Path,
        *,
        title: str,
        bpm: int | None = None,
        musical_key: str = "",
        collaborators_instagram: str = "",
        notes: str = "",
        style_tags: str = "",
    ) -> dict[str, Any]:
        form: dict[str, Any] = {
            "title": title.strip() or file_path.stem,
            "notes": notes.strip(),
            "style_tags": style_tags.strip(),
            "musical_key": musical_key.strip(),
            "collaborators_instagram": collaborators_instagram.strip(),
        }
        if bpm is not None and 40 <= bpm <= 260:
            form["bpm"] = str(int(bpm))
        with open(file_path, "rb") as fh:
            return self._request(
                "POST",
                f"/api/beats/projects/{project_id}/tracks",
                data=form,
                files={"file": (file_path.name, fh, "application/octet-stream")},
                timeout=180,
                retries=2,
            )

    def upload_new_version(
        self,
        track_id: str,
        file_path: Path,
        *,
        notes: str = "",
    ) -> dict[str, Any]:
        with open(file_path, "rb") as fh:
            return self._request(
                "POST",
                f"/api/beats/tracks/{track_id}/versions",
                data={"notes": notes.strip()},
                files={"file": (file_path.name, fh, "application/octet-stream")},
                timeout=180,
                retries=2,
            )

    def update_track_collaborators(
        self,
        track_id: str,
        collaborators: list[str],
    ) -> dict[str, Any]:
        return self._request(
            "PATCH",
            f"/api/beats/tracks/{track_id}",
            json_body={"collaborators_instagram": collaborators},
            timeout=45,
        )
