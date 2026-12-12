"""Application configuration loaded from environment variables (prefix ``DEI_``)."""
from __future__ import annotations

from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DEI_",
        env_file=(PROJECT_ROOT / ".env"),
        extra="ignore",
    )

    data_dir: Path = Field(default=PROJECT_ROOT / "data")
    database_url: str | None = None

    # Ingestion
    history_start: date = date(2020, 1, 1)
    auto_sync: bool = True
    sync_interval_minutes: int = Field(default=60, ge=10, le=24 * 60)
    http_timeout_seconds: float = Field(default=90.0, ge=5, le=600)
    http_retries: int = Field(default=3, ge=0, le=10)

    # Synthetic demonstration mode (isolated database; never mixed with real data)
    demo_mode: bool = False

    # API
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    rate_limit_per_minute: int = Field(default=300, ge=10)
    frontend_dist: Path | None = PROJECT_ROOT / "frontend" / "dist"
    log_level: str = "INFO"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                import json

                return json.loads(v)
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        name = "dei_demo.sqlite" if self.demo_mode else "dei.sqlite"
        folder = self.data_dir / ("demo" if self.demo_mode else "processed")
        folder.mkdir(parents=True, exist_ok=True)
        return f"sqlite:///{(folder / name).as_posix()}"

    @property
    def reference_dir(self) -> Path:
        # Reference metadata snapshots ship with the repository (not the data volume).
        return PROJECT_ROOT / "data" / "reference"


@lru_cache
def get_settings() -> Settings:
    return Settings()
