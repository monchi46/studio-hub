from __future__ import annotations

from pathlib import Path
from typing import AsyncIterator

import httpx
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

from app.core.config import get_settings

SCOPES = ["https://www.googleapis.com/auth/drive.file"]


class GoogleDriveOAuthClient:
    """
    Cliente Google Drive API v3 usando OAuth 2.0 con refresh_token.
    Organización: /StudioHub/{Splice_WAVs, Presets, Beats_Masters}
    Soporta streaming por bloques (chunks) y cabeceras HTTP Range.
    """

    def __init__(self) -> None:
        self.settings = get_settings()
        self._folder_cache: dict[str, str] = {}

    @property
    def enabled(self) -> bool:
        return self.settings.is_drive_configured

    def _get_credentials(self) -> Credentials:
        if not self.enabled:
            raise RuntimeError("Google Drive OAuth 2.0 no está configurado.")
        creds = Credentials(
            token=None,
            refresh_token=self.settings.google_refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=self.settings.google_client_id,
            client_secret=self.settings.google_client_secret,
            scopes=SCOPES,
        )
        creds.refresh(Request())
        return creds

    def _get_service(self):
        return build("drive", "v3", credentials=self._get_credentials(), cache_discovery=False)

    def _find_or_create_folder(self, service, name: str, parent_id: str | None = None) -> str:
        cache_key = f"{parent_id or 'root'}:{name}"
        if cache_key in self._folder_cache:
            return self._folder_cache[cache_key]

        q = f"name = '{name}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false"
        if parent_id:
            q += f" and '{parent_id}' in parents"

        res = service.files().list(q=q, fields="files(id, name)", pageSize=1).execute()
        files = res.get("files", [])
        if files:
            folder_id = files[0]["id"]
        else:
            metadata: dict = {
                "name": name,
                "mimeType": "application/vnd.google-apps.folder",
            }
            if parent_id:
                metadata["parents"] = [parent_id]
            created = service.files().create(body=metadata, fields="id").execute()
            folder_id = created["id"]

        self._folder_cache[cache_key] = folder_id
        return folder_id

    def ensure_app_folder(self, subfolder: str) -> str:
        service = self._get_service()
        root_id = self._find_or_create_folder(service, self.settings.google_drive_root_folder)
        return self._find_or_create_folder(service, subfolder, parent_id=root_id)

    def upload_file(self, local_path: Path, filename: str, subfolder: str, mime_type: str = "application/octet-stream") -> str:
        service = self._get_service()
        folder_id = self.ensure_app_folder(subfolder)
        metadata = {"name": filename, "parents": [folder_id]}
        media = MediaFileUpload(str(local_path), mimetype=mime_type, resumable=True, chunksize=5 * 1024 * 1024)
        created = service.files().create(body=metadata, media_body=media, fields="id").execute()
        return created["id"]

    async def stream_file_range(
        self, file_id: str, range_header: str | None = None
    ) -> tuple[int, dict[str, str], AsyncIterator[bytes]]:
        """
        Hace streaming por bloques directamente desde Google Drive API v3
        propagando la cabecera HTTP Range (206 Partial Content) sin cargar el archivo en RAM.
        """
        creds = self._get_credentials()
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
