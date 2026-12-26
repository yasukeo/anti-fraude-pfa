"""Configuration centralisée (variables d'environnement / fichier backend/.env)."""

from __future__ import annotations

import secrets
from datetime import datetime
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore",
        populate_by_name=True,
    )

    app_name: str = "Anti-Fraude"
    env: str = Field("dev", alias="FRAUD_ENV")

    storage_dir: Path = BACKEND_DIR / "storage"
    database_url: str = ""

    # Sécurité
    secret_key: str = ""
    access_token_expire_minutes: int = 480
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    # Application client (API séparée, seule exposée à Internet lors d'un hébergement).
    client_cors_origins: list[str] = ["http://localhost:5174", "http://127.0.0.1:5174"]
    client_cors_origin_regex: str | None = r"https://.*\.vercel\.app"

    # Données : date correspondant au pas 0 (1 pas = 1 heure).
    dataset_start: datetime = datetime(2026, 1, 1)

    # Assistant conversationnel (API Claude)
    anthropic_api_key: str = Field("", alias="ANTHROPIC_API_KEY")
    assistant_model: str = "claude-opus-5-5"
    assistant_effort: str = "medium"
    assistant_max_tool_rounds: int = 8
    assistant_server_fallbacks: bool = True

    # Notifications (canal simulé par défaut ; SMTP optionnel, ex. smtp4dev/MailHog)
    smtp_host: str = ""
    smtp_port: int = 25
    smtp_from: str = "alertes-securite@banque-demo.example"

    @property
    def db_url(self) -> str:
        if self.database_url:
            return self.database_url
        name = "fraud_test.db" if self.env == "test" else "fraud.db"
        return f"sqlite:///{(self.storage_dir / name).as_posix()}"

    @property
    def models_dir(self) -> Path:
        return self.storage_dir / "models"

    @property
    def uploads_dir(self) -> Path:
        return self.storage_dir / "uploads"

    @property
    def outbox_dir(self) -> Path:
        return self.storage_dir / "outbox"

    @property
    def assistant_enabled(self) -> bool:
        return bool(self.anthropic_api_key.strip())

    def jwt_secret(self) -> str:
        """Clé de signature des jetons : variable SECRET_KEY, sinon clé locale persistée."""
        if self.secret_key:
            return self.secret_key
        path = self.storage_dir / ".secret_key"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(secrets.token_urlsafe(48), encoding="utf-8")
        return path.read_text(encoding="utf-8").strip()


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    for d in (s.storage_dir, s.models_dir, s.uploads_dir, s.outbox_dir):
        d.mkdir(parents=True, exist_ok=True)
    return s
