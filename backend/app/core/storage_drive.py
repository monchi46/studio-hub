from __future__ import annotations

import asyncio
import re
import threading
from pathlib import Path
from typing import AsyncIterator

import httpx
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

from app.core.config import get_settings

SCOPES = ["https://www.googleapis.com/auth/drive.file"]

DRIVE_AUTH_ERROR_MESSAGE = (
    "La conexión con Google Drive ha caducado o ha sido revocada "
    "(invalid_grant). Hay que volver a autorizar Google Drive y "
    "actualizar el refresh token en Render."
)


class DriveAuthError(RuntimeError):
    """Refresh token de Google caducado/revocado: requiere reautorización humana."""


def _sanitize_folder_name(name: str, fallback: str = "default") -> str:
    cleaned = re.sub(r"[\\/'\"<>:|?*]+", "_", (name or "").strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned or fallback


class GoogleDriveOAuthClient:
    """
    Cliente Google Drive API v3 usando OAuth 2.0 con refresh_token cacheado en memoria.
    Organización: /monchihub/{usuario}/{Splice_WAVs, Presets, Beats_Masters}
    Soporta streaming por bloques (chunks) y cabeceras HTTP Range sin bloquear el event loop.
    """

    def __init__(self) -> None:
        self.settings = get_settings()
        self._folder_cache: dict[str, str] = {}
        self._creds: Credentials | None = None
        self._lock = threading.Lock()

    @property
    def enabled(self) -> bool:
        return self.settings.is_drive_configured

    def _get_credentials(self) -> Credentials:
        if not self.enabled:
            raise RuntimeError("Google Drive OAuth 2.0 no está configurado.")
        with self._lock:
            if self._creds is None:
                self._creds = Credentials(
                    token=None,
                    refresh_token=self.settings.google_refresh_token,
                    token_uri="https://oauth2.googleapis.com/token",
                    client_id=self.settings.google_client_id,
                    client_secret=self.settings.google_client_secret,
                    scopes=SCOPES,
                )
            if not self._creds.valid or self._creds.expired or not self._creds.token:
                try:
                    self._creds.refresh(Request())
                except RefreshError as exc:
                    # invalid_grant: token caducado/revocado o app en modo
                    # testing (7 días). No se puede renovar sin el usuario.
                    self._creds = None
                    raise DriveAuthError(DRIVE_AUTH_ERROR_MESSAGE) from exc
            return self._creds

    def check_auth(self) -> str:
        """Estado real sin exponer secretos: ok | auth_expired | not_configured | error."""
        if not self.enabled:
            return "not_configured"
        try:
            self._get_credentials()
            return "ok"
        except DriveAuthError:
            return "auth_expired"
        except Exception:
            return "error"

    def _get_service(self):
        return build("drive", "v3", credentials=self._get_credentials(), cache_discovery=False)

    def _find_or_create_folder(self, service, name: str, parent_id: str | None = None) -> str:
        safe_name = _sanitize_folder_name(name)
        cache_key = f"{parent_id or 'root'}:{safe_name}"
        if cache_key in self._folder_cache:
            return self._folder_cache[cache_key]

        escaped_name = safe_name.replace("'", "\\'")
        q = f"name = '{escaped_name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
        if parent_id:
            q += f" and '{parent_id}' in parents"

        res = service.files().list(q=q, fields="files(id, name)", pageSize=1).execute()
        files = res.get("files", [])
        if files:
            folder_id = files[0]["id"]
        else:
            metadata: dict = {
                "name": safe_name,
                "mimeType": "application/vnd.google-apps.folder",
            }
            if parent_id:
                metadata["parents"] = [parent_id]
            created = service.files().create(body=metadata, fields="id").execute()
            folder_id = created["id"]

        self._folder_cache[cache_key] = folder_id
        return folder_id

    def _ensure_app_folder_with_service(
        self, service, subfolder: str, user_folder: str | None = None
    ) -> str:
        configured_root = (self.settings.google_drive_root_folder or "").strip()
        root_name = "monchihub" if not configured_root or configured_root == "StudioHub" else configured_root
        parent_id = self._find_or_create_folder(service, root_name)
        if user_folder:
            parent_id = self._find_or_create_folder(service, user_folder, parent_id=parent_id)
        return self._find_or_create_folder(service, subfolder, parent_id=parent_id)

    def ensure_app_folder(self, subfolder: str, user_folder: str | None = None) -> str:
        service = self._get_service()
        return self._ensure_app_folder_with_service(service, subfolder, user_folder=user_folder)

    def upload_file(
        self,
        local_path: Path,
        filename: str,
        subfolder: str,
        mime_type: str = "application/octet-stream",
        user_folder: str | None = None,
    ) -> str:
        service = self._get_service()
        folder_id = self._ensure_app_folder_with_service(
            service, subfolder, user_folder=user_folder
        )
        metadata = {"name": filename, "parents": [folder_id]}
        media = MediaFileUpload(
            str(local_path),
            mimetype=mime_type,
            resumable=True,
            chunksize=8 * 1024 * 1024,
        )
        created = service.files().create(body=metadata, media_body=media, fields="id").execute()
        return created["id"]

    async def upload_file_async(
        self,
        local_path: Path,
        filename: str,
        subfolder: str,
        mime_type: str = "application/octet-stream",
        user_folder: str | None = None,
    ) -> str:
        return await asyncio.to_thread(
            self.upload_file, local_path, filename, subfolder, mime_type, user_folder
        )

    async def stream_file_range(
        self, file_id: str, range_header: str | None = None
    ) -> tuple[int, dict[str, str], AsyncIterator[bytes]]:
        """
        Hace streaming por bloques directamente desde Google Drive API v3
        propagando la cabecera HTTP Range (206 Partial Content) sin cargar el archivo en RAM.
        """
        creds = await asyncio.to_thread(self._get_credentials)
        url = f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        headers = {"Authorization": f"Bearer {creds.token}"}
        if range_header:
            headers["Range"] = range_header

        client = httpx.AsyncClient(timeout=60.0)
        req = client.build_request("GET", url, headers=headers)
        resp = await client.send(req, stream=True)

        if resp.status_code not in (200, 206):
            body = await resp.aread()
            await resp.aclose()
            await client.aclose()
            raise RuntimeError(f"Error al leer Drive ({resp.status_code}): {body.decode(errors='ignore')}")

        out_headers: dict[str, str] = {
            "Accept-Ranges": "bytes",
            "Content-Type": resp.headers.get("Content-Type", "application/octet-stream"),
        }
        for h in ("Content-Length", "Content-Range"):
            if h in resp.headers:
                out_headers[h] = resp.headers[h]

        async def _chunk_generator() -> AsyncIterator[bytes]:
            try:
                async for chunk in resp.aiter_bytes(chunk_size=64 * 1024):
                    yield chunk
            finally:
                await resp.aclose()
                await client.aclose()

        return resp.status_code, out_headers, _chunk_generator()

    async def download_to_path(self, file_id: str, dest: Path) -> None:
        _, _, stream = await self.stream_file_range(file_id)
        with dest.open("wb") as f:
            async for chunk in stream:
                f.write(chunk)


drive_storage = GoogleDriveOAuthClient()
