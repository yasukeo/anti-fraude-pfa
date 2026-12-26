"""Authentification (JWT), hachage des mots de passe et contrôle d'accès par rôle."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import User

ROLES = ("admin", "analyst", "client")

# Matrice des autorisations (section 5.1 du cahier des charges).
# L'administrateur gère la plateforme ; l'analyste exploite les résultats et traite les
# alertes. Le client bancaire n'accède qu'à son espace (application client) : ses propres
# opérations, ses alertes, sa réponse aux alertes et ses notifications d'urgence.
PERMISSIONS: dict[str, set[str]] = {
    "client": {"client:self"},
    "admin": {
        "users:manage", "settings:manage", "data:import", "audit:read", "models:manage",
        "analysis:run", "dashboard:read", "transactions:read", "alerts:read", "graph:read",
        "temporal:read", "notifications:read", "detection:run",
    },
    "analyst": {
        "dashboard:read", "transactions:read", "alerts:read", "alerts:update", "graph:read",
        "temporal:read", "assistant:use", "notifications:read", "detection:run",
    },
}

ALGORITHM = "HS256"
_bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(user: User) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "role": user.role,
        "iat": now,
        "exp": now + timedelta(minutes=s.access_token_expire_minutes),
    }
    return jwt.encode(payload, s.jwt_secret(), algorithm=ALGORITHM)


def has_permission(user: User, perm: str) -> bool:
    return perm in PERMISSIONS.get(user.role, set())


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentification requise",
                                 headers={"WWW-Authenticate": "Bearer"})
    if creds is None:
        raise unauthorized
    try:
        payload = jwt.decode(creds.credentials, get_settings().jwt_secret(), algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        raise unauthorized
    user = db.get(User, int(payload.get("sub", 0)))
    if user is None or not user.is_active:
        raise unauthorized
    return user


def require(perm: str):
    """Dépendance FastAPI : refuse l'accès (403) si le rôle n'a pas la permission."""

    def checker(request: Request, user: User = Depends(get_current_user),
                db: Session = Depends(get_db)) -> User:
        if not has_permission(user, perm):
            from app.services.audit import log_action

            log_action(db, user, "access_denied", details={"permission": perm,
                                                           "path": request.url.path},
                       success=False, ip=request.client.host if request.client else None)
            raise HTTPException(status.HTTP_403_FORBIDDEN,
                                f"Accès refusé : permission « {perm} » requise.")
        return user

    return checker
