"""Point d'entrée de l'API FastAPI.

Lancement :  uvicorn app.main:app --reload      (depuis le dossier backend)
Documentation interactive : http://localhost:8000/docs
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import admin, assistant, auth, explore, operations
from app.config import get_settings
from app.database import init_db

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s : %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(
        lifespan=lifespan,
        title=f"{s.app_name} — API",
        description=(
            "Plateforme intelligente de détection des fraudes bancaires, d'analyse temporelle "
            "des graphes transactionnels et d'assistance conversationnelle (PFA EMSI)."
        ),
        version="1.0.0",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    for module in (auth, operations, explore, admin, assistant):
        app.include_router(module.router, prefix="/api")

    @app.get("/api/health", tags=["Santé"])
    def health() -> dict:
        return {"status": "ok", "app": s.app_name}

    return app


app = create_app()
