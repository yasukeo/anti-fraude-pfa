"""API de l'application client, distincte de l'API de la plateforme interne.

Elle n'expose que la connexion des clients et leur espace : si l'application client est mise en
ligne, l'administration et les outils d'investigation restent inaccessibles depuis Internet.

Lancement :  uvicorn app.client_main:app --port 8001      (depuis le dossier backend)
"""

from __future__ import annotations

from datetime import datetime

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api import client
from app.api.auth import LoginIn
from app.config import get_settings
from app.database import get_db, init_db
from app.models import User
from app.security import create_access_token, require, verify_password
from app.services.audit import log_action


def create_client_app() -> FastAPI:
    s = get_settings()
    # API destinée à être exposée sur Internet : pas de documentation interactive publique
    app = FastAPI(title=f"{s.app_name} — API de l'application client", version="1.0.0",
                  on_startup=[init_db], docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.client_cors_origins,
        allow_origin_regex=s.client_cors_origin_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.post("/api/auth/login", tags=["Espace client"])
    def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
        user = db.scalar(select(User).where(User.username == body.username))
        ip = request.client.host if request.client else None
        valid = (user is not None and user.is_active and user.role == "client"
                 and verify_password(body.password, user.hashed_password))
        if not valid:
            log_action(db, user, "login_failed", details={"username": body.username, "app": "client"},
                       success=False, ip=ip)
            raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
        user.last_login_at = datetime.now()
        log_action(db, user, "login", details={"app": "client"}, ip=ip)
        return {"access_token": create_access_token(user), "token_type": "bearer",
                "user": {"username": user.username, "full_name": user.full_name}}

    @app.get("/api/auth/me", tags=["Espace client"])
    def me(user: User = Depends(require("client:self"))):
        return {"username": user.username, "full_name": user.full_name, "account_id": user.account_id}

    @app.get("/api/health", tags=["Santé"])
    def health() -> dict:
        return {"status": "ok", "app": f"{s.app_name} — client"}

    app.include_router(client.router, prefix="/api")
    return app


app = create_client_app()
