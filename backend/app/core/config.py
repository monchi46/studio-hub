from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Studio Hub API"
    port: int = 7860
    temp_dir: str = "/tmp/studio-hub"

    # Auth
    jwt_secret: str = "dev-insecure-secret-change-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_hours: int = 168
    admin_username: str = "monchi"
    admin_password: str = "simon4611"

    # CORS
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Neon PostgreSQL
    database_url: str = ""

    # Backblaze B2 (S3 Compatible)
    b2_endpoint_url: str = ""
    b2_key_id: str = ""
    b2_application_key: str = ""
    b2_bucket_name: str = "studio-hub-previews"
    b2_public_base_url: str = ""

    # Google Drive OAuth 2.0 (refresh_token, NOT Service Account)
    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    google_drive_root_folder: str = "monchihub"

    # Telegram MTProto (my.telegram.org) para búsqueda y unión a grupos en Radar
    telegram_api_id: int = 0
    telegram_api_hash: str = ""
    telegram_session_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_db_configured(self) -> bool:
        return bool(self.database_url)

    @property
    def is_b2_configured(self) -> bool:
        return bool(self.b2_endpoint_url and self.b2_key_id and self.b2_application_key and self.b2_bucket_name)

    @property
    def is_drive_configured(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret and self.google_refresh_token)

    @property
    def is_telegram_configured(self) -> bool:
        return bool(self.telegram_api_id and self.telegram_api_hash)


@lru_cache
def get_settings() -> Settings:
    return Settings()
