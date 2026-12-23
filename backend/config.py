"""AEGIS-NTRO v2.0 — Application Settings (Pydantic v2)."""

import secrets
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_INSECURE_SECRET_MARKERS = frozenset({
    "",
    "changeme",
    "secret",
    "password",
    "aegis_secure_pass_2026",
    "aegis_super_secret_jwt_key_ntro_sih2026_change_in_prod",
    "aegis_super_secret_jwt_key_ntro_sih2026_change_in_production",
    "your_cloudflare_workers_ai_api_token_here",
})

_DEV_DEFAULT_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]

# Per-process ephemeral fallback used ONLY outside production when JWT_SECRET is unset
_EPHEMERAL_DEV_JWT_SECRET = secrets.token_urlsafe(48)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Application ────────────────────────────────────────────────────────
    APP_NAME: str = "AEGIS-NTRO"
    VERSION: str = "2.0.0"
    APP_ENV: str = "development"
    API_PREFIX: str = "/api/v1"
    DEBUG: bool = False
    ALLOWED_ORIGINS: list[str] = Field(default_factory=lambda: list(_DEV_DEFAULT_ORIGINS))

    # ── Database (must be provided via environment in production) ──────────
    DATABASE_URL: str = ""
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5434
    POSTGRES_USER: str = "aegis"
    POSTGRES_PASSWORD: str = ""
    POSTGRES_DB: str = "aegis_ntro"

    # ── Security ──────────────────────────────────────────────────────────
    JWT_SECRET: str = ""
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 60
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    AEGIS_ED25519_PRIVATE_KEY_PATH: str = ""
    AEGIS_ENABLE_DEMO_SEED: bool = False

    # ── LLM ───────────────────────────────────────────────────────────────
    LLM_MODEL_PATH: Path = Path("models/mistral-7b-instruct-v0.3.Q4_K_M.gguf")
    LLM_N_CTX: int = 4096
    LLM_N_GPU_LAYERS: int = 0
    LLM_MAX_TOKENS: int = 1024
    LLM_TEMPERATURE: float = 0.1
    LLM_TOP_P: float = 0.9
    MOCK_LLM: bool = False

    # ── Cloudflare Workers AI (Optional Cloud Demo Mode) ──────────────────
    USE_CLOUDFLARE_AI: bool = False
    CLOUDFLARE_ACCOUNT_ID: str = ""
    CLOUDFLARE_API_TOKEN: str = ""
    CLOUDFLARE_AI_MODEL: str = "@cf/mistralai/mistral-small-3.1-24b-instruct"

    # ── Embeddings ────────────────────────────────────────────────────────
    EMBEDDING_MODEL: str = "BAAI/bge-m3"
    RERANKER_MODEL: str = "BAAI/bge-reranker-base"
    EMBEDDING_DIM: int = 1024
    MOCK_EMBEDDINGS: bool = False

    # ── RAG ───────────────────────────────────────────────────────────────
    HYBRID_ALPHA: float = 0.6
    RRF_K: int = 60
    TOP_K_RETRIEVE: int = 10
    TOP_K_RERANK: int = 5

    # ── Framework data ────────────────────────────────────────────────────
    FRAMEWORKS_DIR: Path = Path("data/frameworks")

    # ── Rate limiting ─────────────────────────────────────────────────────
    RATE_LIMIT_QUERY: str = "20/minute"
    RATE_LIMIT_AUDIT: str = "10/minute"
    RATE_LIMIT_UPLOAD: str = "30/minute"

    @field_validator("FRAMEWORKS_DIR", "LLM_MODEL_PATH", mode="before")
    @classmethod
    def to_path(cls, v: Any) -> Path:
        return Path(v)

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def parse_allowed_origins(cls, v: Any) -> list[str]:
        if isinstance(v, str):
            return [item.strip() for item in v.split(",") if item.strip()]
        if isinstance(v, list):
            return [str(item).strip() for item in v if str(item).strip()]
        return list(_DEV_DEFAULT_ORIGINS)

    @model_validator(mode="after")
    def validate_security_invariants(self) -> "Settings":
        env = self.APP_ENV.strip().lower()
        is_prod = env in {"prod", "production"}

        if "*" in self.ALLOWED_ORIGINS:
            raise ValueError("ALLOWED_ORIGINS must not contain wildcard '*' when credentials are enabled")
        if is_prod and not self.ALLOWED_ORIGINS:
            raise ValueError("ALLOWED_ORIGINS must be explicitly configured in production")

        # Validate JWT_SECRET
        jwt_clean = self.JWT_SECRET.strip()
        if is_prod:
            if jwt_clean.lower() in _INSECURE_SECRET_MARKERS or len(jwt_clean) < 32:
                raise ValueError(
                    "JWT_SECRET must be set via environment to a strong (>= 32 char) secret in production"
                )
        else:
            if not jwt_clean or jwt_clean.lower() in _INSECURE_SECRET_MARKERS:
                self.JWT_SECRET = _EPHEMERAL_DEV_JWT_SECRET

        # Assemble or validate DATABASE_URL
        db_url = self.DATABASE_URL.strip()
        pg_pass = self.POSTGRES_PASSWORD.strip()
        if is_prod:
            if not db_url:
                if not pg_pass or pg_pass.lower() in _INSECURE_SECRET_MARKERS:
                    raise ValueError(
                        "DATABASE_URL or a non-default POSTGRES_PASSWORD must be provided via environment in production"
                    )
                db_url = (
                    f"postgresql+asyncpg://{self.POSTGRES_USER}:{pg_pass}"
                    f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
                )
            elif any(marker in db_url for marker in ("aegis_secure_pass_2026", "changeme")):
                raise ValueError("DATABASE_URL contains an insecure default password in production")
            if self.MOCK_LLM:
                raise ValueError("MOCK_LLM must be false in production")
        else:
            if not db_url:
                if pg_pass:
                    db_url = (
                        f"postgresql+asyncpg://{self.POSTGRES_USER}:{pg_pass}"
                        f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
                    )
                else:
                    db_url = (
                        f"postgresql+asyncpg://{self.POSTGRES_USER}"
                        f"@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"
                    )
        self.DATABASE_URL = db_url

        if self.USE_CLOUDFLARE_AI and (
            not self.CLOUDFLARE_ACCOUNT_ID.strip()
            or not self.CLOUDFLARE_API_TOKEN.strip()
            or self.CLOUDFLARE_API_TOKEN.strip().lower() in _INSECURE_SECRET_MARKERS
        ):
            raise ValueError("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required when USE_CLOUDFLARE_AI=true")

        # Keep token expiry attributes synchronized
        if self.JWT_EXPIRE_MINUTES != 60 and self.ACCESS_TOKEN_EXPIRE_MINUTES == 60:
            self.ACCESS_TOKEN_EXPIRE_MINUTES = self.JWT_EXPIRE_MINUTES

        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
