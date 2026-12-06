from __future__ import annotations

from pathlib import Path

import boto3
from botocore.client import Config

from app.core.config import get_settings


class BackblazeB2Client:
    """Cliente S3 compatible para Backblaze B2 (previews Opus/MP3 y portadas)."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._client = None

    @property
    def enabled(self) -> bool:
        return self.settings.is_b2_configured

    def _get_client(self):
        if self._client is None:
            self._client = boto3.client(
                "s3",
                endpoint_url=self.settings.b2_endpoint_url,
                aws_access_key_id=self.settings.b2_key_id,
                aws_secret_access_key=self.settings.b2_application_key,
                config=Config(signature_version="s3v4"),
            )
        return self._client

    @property
    def use_presigned_urls(self) -> bool:
        return not bool(self.settings.b2_public_base_url.strip())

    def get_presigned_url(self, object_key: str, expires_in: int = 3600) -> str:
        """Genera una URL firmada temporal (S3 presigned GET) para buckets privados sin coste."""
        if not self.enabled or not object_key:
            return ""
        client = self._get_client()
        return client.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": self.settings.b2_bucket_name,
                "Key": object_key.lstrip("/"),
            },
            ExpiresIn=expires_in,
        )

    def upload_preview(self, local_path: Path, object_key: str, content_type: str = "audio/ogg") -> str:
        """
        Sube una preview ligera a Backblaze B2 bajo prefijos organizados
        (/splice-previews/, /beats-stream/, /covers/) y devuelve su URL pública
        o una URL firmada temporal si el bucket es privado (B2_PUBLIC_BASE_URL vacío).
        """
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

    def delete_object(self, object_key: str) -> None:
        if not self.enabled or not object_key:
            return
        client = self._get_client()
        client.delete_object(Bucket=self.settings.b2_bucket_name, Key=object_key.lstrip("/"))


b2_storage = BackblazeB2Client()
