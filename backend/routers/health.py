"""Health check router."""

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from backend.config import get_settings
from backend.dependencies import get_db

router = APIRouter(tags=["Health"])
settings = get_settings()


@router.get("/health")
async def health_check(db: AsyncSession = Depends(get_db)) -> dict:
    """System health — database connectivity and LLM status."""
    pg_status = "ok"
    try:
        await db.execute(text("SELECT 1"))
    except Exception as e:
        pg_status = f"error: {str(e)[:80]}"

    if settings.USE_CLOUDFLARE_AI and settings.CLOUDFLARE_API_TOKEN:
        llm_engine = "cloudflare_workers_ai"
        llm_status = "ok"
    elif settings.MOCK_LLM:
        llm_engine = "sovereign_mock"
        llm_status = "ok"
    elif settings.LLM_MODEL_PATH.exists():
        llm_engine = "llama_cpp_local"
        llm_status = "ok"
    else:
        llm_engine = "offline_fallback"
        llm_status = "offline_fallback_active"

    return {
        "status": "ok" if pg_status == "ok" else "degraded",
        "postgres": pg_status,
        "llm": llm_status,
        "llm_engine": llm_engine,
        "version": settings.VERSION,
        "app": settings.APP_NAME,
        "mock_llm": settings.MOCK_LLM,
        "cloudflare_ai": settings.USE_CLOUDFLARE_AI,
    }
