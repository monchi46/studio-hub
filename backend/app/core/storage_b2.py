from __future__ import annotations

import asyncio
import re
import time
from pathlib import Path

import boto3
from botocore.client import Config

from app.core.config import get_settings

_REGION_RE = re.compile(r"s3\.([a-z0-9\-]+)\.backblazeb2\.com", re.IGNORECASE)


class BackblazeB2Client:
    """Cliente S3 compatible para Backblaze B2 con caché de URLs firmadas y métodos async no bloqueantes."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._client = None
        # Caché en memoria (key -> (expires_monotonic, signed_url)) para aprovechar caché HTTP del navegador
        self._presign_cache: dict[str, tuple[float, str]] = {}

    @property
    def enabled(self) -> bool:
        return self.settings.is_b2_configured

    def _detect_region(self) -> str:
        m = _REGION_RE.search(self.settings.b2_endpoint_url or "")
        return m.group(1) if m else "us-east-1"

    def _get_client(self):
        if self._client is None:
            self._client = boto3.client(
                "s3",
                endpoint_url=self.settings.b2_endpoint_url,
                region_name=self._detect_region(),
                aws_access_key_id=self.settings.b2_key_id,
                aws_secret_access_key=self.settings.b2_application_key,
                config=Config(
                    signature_version="s3v4",
                    max_pool_connections=16,
                    retries={"max_attempts": 2, "mode": "standard"},
                ),
            )
        return self._client

    @property
    def use_presigned_urls(self) -> bool:
        return not bool(self.settings.b2_public_base_url.strip())

    def ensure_bucket_cors(self) -> None:
        """Intenta habilitar CORS para GET/HEAD y cabeceras Range en el bucket de Backblaze B2."""
        if not self.enabled:
            return
        try:
            client = self._get_client()
            client.put_bucket_cors(
                Bucket=self.settings.b2_bucket_name,
                CORSConfiguration={
                    "CORSRules": [
                        {
                            "AllowedOrigins": ["*"],
                            "AllowedMethods": ["GET", "HEAD"],
                            "AllowedHeaders": ["*"],
                            "ExposeHeaders": [
                                "Accept-Ranges",
                                "Content-Range",
                                "Content-Length",
                                "Content-Type",
                                "ETag",
                            ],
                            "MaxAgeSeconds": 86400,
                        }
                    ]
                },
            )
        except Exception:
            # Si la Application Key tiene permisos restringidos sin s3:PutBucketCORS, continuamos sin bloquear
            pass

    def get_presigned_url(self, object_key: str, expires_in: int = 7200) -> str:
        """
        Genera una URL firmada temporal (S3 presigned GET) cacheada en memoria durante ~50 min
        para que la URL sea estable entre recargas y el navegador reutilice su caché de disco.
        """
        if not self.enabled or not object_key:
            return ""
        clean_key = object_key.lstrip("/")
        now = time.monotonic()
        cached = self._presign_cache.get(clean_key)
        if cached and cached[0] > now:
            return cached[1]

        client = self._get_client()
        url = client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.settings.b2_bucket_name,
                "Key": clean_key,
            },
            ExpiresIn=expires_in,
        )
        ttl = max(60, min(expires_in - 600, 3000))
        if len(self._presign_cache) > 4000:
            self._presign_cache.clear()
        self._presign_cache[clean_key] = (now + ttl, url)
        return url

    def get_presigned_download_url(
        self, object_key: str, filename: str, expires_in: int = 900
    ) -> str:
        """Genera una URL firmada con Content-Disposition: attachment para forzar descarga."""
        if not self.enabled or not object_key:
            return ""
        clean_key = object_key.lstrip("/")
        safe_name = filename.replace('"', "").replace("\n", " ").replace("\r", " ").strip() or "beat.mp3"
        client = self._get_client()
        return client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.settings.b2_bucket_name,
                "Key": clean_key,
                "ResponseContentDisposition": f'attachment; filename="{safe_name}"',
                "ResponseContentType": "audio/mpeg",
            },
            ExpiresIn=expires_in,
        )

    def upload_preview(self, local_path: Path, object_key: str, content_type: str = "audio/mpeg") -> str:
        if not self.enabled:
            raise RuntimeError("Backblaze B2 no está configurado en las variables de entorno.")

        clean_key = object_key.lstrip("/")
        client = self._get_client()
        client.upload_file(
            str(local_path),
            self.settings.b2_bucket_name,
            clean_key,
            ExtraArgs={
                "ContentType": content_type,
                "CacheControl": "public, max-age=31536000, immutable",
            },
        )
        base_url = self.settings.b2_public_base_url.rstrip("/")
        if base_url:
            return f"{base_url}/{clean_key}"
        return self.get_presigned_url(clean_key)

    async def upload_preview_async(
        self, local_path: Path, object_key: str, content_type: str = "audio/mpeg"
    ) -> str:
        return await asyncio.to_thread(self.upload_preview, local_path, object_key, content_type)

    def delete_object(self, object_key: str) -> None:
        if not self.enabled or not object_key:
            return
        clean_key = object_key.lstrip("/")
        self._presign_cache.pop(clean_key, None)
        client = self._get_client()
        client.delete_object(Bucket=self.settings.b2_bucket_name, Key=clean_key)

    async def delete_object_async(self, object_key: str) -> None:
        if not self.enabled or not object_key:
            return
        await asyncio.to_thread(self.delete_object, object_key)


b2_storage = BackblazeB2Client()
