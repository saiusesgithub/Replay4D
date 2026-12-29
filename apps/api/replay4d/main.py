from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from replay4d import __version__
from replay4d.config import get_settings
from replay4d.routes import cameras, gemini, health, projects, reconstruction


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Replay4D API",
        version=__version__,
        description=(
            "Semantic and spatial 3D reconstruction API for Replay4D. "
            "Phase 1A exposes canonical contracts, health, synthetic fixture retrieval, "
            "and stable typed route interfaces for parallel development."
        ),
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(projects.router)
    app.include_router(cameras.router)
    app.include_router(reconstruction.router)
    app.include_router(gemini.router)

    return app


app = create_app()
