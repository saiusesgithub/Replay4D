from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_repo_root() -> Path:
    # apps/api/replay4d/config.py -> parents[3] == Replay4D/
    return Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(_default_repo_root() / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    api_host: str = "127.0.0.1"
    api_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    data_dir: Path = _default_repo_root() / "data"
    weights_dir: Path = _default_repo_root() / "apps" / "api" / "weights"
    yolox_weights_path: Path | None = None
    replay4d_contracts_dir: Path | None = None
    detector_backend_default: str = "yolox_onnx"
    gemini_api_key: str | None = None
    gemini_model: str | None = None

    @field_validator("data_dir", "weights_dir", mode="after")
    @classmethod
    def _resolve_required_paths(cls, value: Path) -> Path:
        if not value.is_absolute():
            return (_default_repo_root() / value).resolve()
        return value.resolve()

    @field_validator("yolox_weights_path", "replay4d_contracts_dir", mode="after")
    @classmethod
    def _resolve_optional_paths(cls, value: Path | None) -> Path | None:
        if value is None:
            return None
        if not value.is_absolute():
            return (_default_repo_root() / value).resolve()
        return value.resolve()

    @property
    def contracts_dir(self) -> Path:
        if self.replay4d_contracts_dir is not None:
            return self.replay4d_contracts_dir
        return _default_repo_root() / "packages" / "contracts"

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def gemini_configured(self) -> bool:
        return bool(self.gemini_api_key and self.gemini_api_key.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
