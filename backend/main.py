"""AEGIS-NTRO v2.0 — FastAPI Application Factory.

Sovereign, air-gapped, citation-native network compliance auditor.
Target: NTRO SIH26155 | Zero-Hallucination | PostgreSQL-Native Hybrid RAG | Immutable Blockchain Ledger
"""

import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded

from backend.config import get_settings
from backend.dependencies import limiter
from backend.models.database import init_db
from backend.routers import (
    audit_router,
    auth_router,
    blockchain_router,
    devices_router,
    exports_router,
    frameworks_router,
    health_router,
    ops_agent_router,
)

settings = get_settings()
logging.basicConfig(
    level=logging.DEBUG if settings.DEBUG else logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown lifecycle."""
    logger.info(
        "AEGIS-NTRO starting",
        extra={"version": settings.VERSION, "env": settings.APP_ENV, "mock_llm": settings.MOCK_LLM},
    )

    try:
        await init_db()
        logger.info("Database initialised with pgvector and blockchain tables")
    except Exception as e:
        logger.warning("Database init deferred (may already exist): %s", e)

    try:
        from backend.models.database import AsyncSessionLocal
        from backend.services.rag_service import rag_service

        fw_dir = settings.FRAMEWORKS_DIR
        async with AsyncSessionLocal() as db:
            for fname, fw_name in [
                ("nist_sp_800_53_rev5.json", "NIST_800_53_R5"),
                ("cis_controls_v8.json",      "CIS_v8"),
                ("iso27001_2022.json",         "ISO27001_2022"),
                ("pci_dss_4_0.json",           "PCI_DSS_4.0"),
                ("nist_sp_800_53_rev5.yaml",   "NIST_800_53_R5"),
                ("cis_controls_v8.yaml",       "CIS_v8"),
            ]:
                fpath = fw_dir / fname
                if fpath.exists():
                    cnt = await rag_service.ingest_framework_file(db, fpath, fw_name)
                    if cnt:
                        logger.info("Seeded %s (%d controls)", fw_name, cnt)
    except Exception as e:
        logger.warning("Framework seeding skipped: %s", e)

    yield

    logger.info("AEGIS-NTRO shutting down")


def create_app() -> FastAPI:
    app_settings = get_settings()
    app = FastAPI(
        title=f"{app_settings.APP_NAME} — Sovereign Network Compliance Auditor",
        description=(
            "Air-gapped, citation-native multi-vendor network compliance platform. "
            "Target: NTRO SIH26155 | Zero-Hallucination | PostgreSQL-Native Hybrid RAG | Immutable Blockchain Ledger"
        ),
        version=app_settings.VERSION,
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
    )

    # Rate limiter
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

    # Explicit CORS allow-list (never wildcard '*' with allow_credentials=True)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.ALLOWED_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    # Register routers (audit_router owns /api/v1/compliance/*)
    app.include_router(health_router,     prefix=app_settings.API_PREFIX)
    app.include_router(auth_router,       prefix=app_settings.API_PREFIX)
    app.include_router(devices_router,    prefix=app_settings.API_PREFIX)
    app.include_router(audit_router,      prefix=app_settings.API_PREFIX)
    app.include_router(blockchain_router, prefix=app_settings.API_PREFIX)
    app.include_router(frameworks_router, prefix=app_settings.API_PREFIX)
    app.include_router(exports_router,    prefix=app_settings.API_PREFIX)
    app.include_router(ops_agent_router,  prefix=app_settings.API_PREFIX)

    @app.get("/", include_in_schema=False)
    async def root():
        return {
            "app":     app_settings.APP_NAME,
            "version": app_settings.VERSION,
            "target":  "NTRO SIH26155",
            "docs":    "/docs",
            "health":  f"{app_settings.API_PREFIX}/health",
        }

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        correlation_id = uuid.uuid4().hex[:12]
        logger.exception("Unhandled exception [correlation_id=%s]: %s", correlation_id, exc)
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error", "correlation_id": correlation_id},
        )

    return app


app = create_app()
