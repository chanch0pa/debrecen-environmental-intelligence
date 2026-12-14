"""FastAPI application entry point."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import router
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.ratelimit import RateLimitMiddleware
from app.database.session import create_all, init_engine

log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    init_engine(settings.resolved_database_url)
    create_all()
    log.info("Database ready (%s)", settings.resolved_database_url.split("://")[0])
    app.state.scheduler = None
    if settings.demo_mode:
        from app.ingestion.pipeline import has_observations

        if not has_observations():
            from app.ingestion.demo import build_demo_dataset
            from app.services.analysis import run_analysis

            log.warning("DEMO MODE: generating synthetic demonstration data (not real measurements)")
            build_demo_dataset()
            run_analysis()
    elif settings.auto_sync:
        from app.services.scheduler import Scheduler

        app.state.scheduler = Scheduler(settings)
        app.state.scheduler.start()
    yield
    if app.state.scheduler:
        app.state.scheduler.stop()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Debrecen Industrial Environmental Intelligence API",
        version="1.0.0",
        description="Air-quality monitoring, data-quality assessment and anomaly analysis for Debrecen, Hungary.",
        lifespan=lifespan,
    )
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(RateLimitMiddleware, per_minute=settings.rate_limit_per_minute)
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"], allow_headers=["*"])

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):  # pragma: no cover - safety net
        log.exception("Unhandled error on %s", request.url.path)
        return JSONResponse({"detail": "Internal server error"}, status_code=500)

    app.include_router(router)

    dist = settings.frontend_dist
    if dist and (dist / "index.html").exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            if path.startswith("api/"):
                return JSONResponse({"detail": "Not found"}, status_code=404)
            candidate = (dist / path).resolve()
            if path and candidate.is_file() and dist.resolve() in candidate.parents:
                return FileResponse(candidate)
            return FileResponse(dist / "index.html")

    return app


app = create_app()
