"""Authentification et gestion des utilisateurs (section 5.1)."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.security import (
    PERMISSIONS,
    ROLES,
    create_access_token,
    get_current_user,
    hash_password,
    require,
    verify_password,
)
from app.services.audit import log_action

router = APIRouter(tags=["Authentification & utilisateurs"])


class LoginIn(BaseModel):
    username: str
    password: str


class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_.-]+$")
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr | None = None
    role: str
    password: str = Field(min_length=8, max_length=128)


class UserUpdate(BaseModel):
    full_name: str | None = Field(None, min_length=2, max_length=120)
    email: EmailStr | None = None
    role: str | None = None
    is_active: bool | None = None
    password: str | None = Field(None, min_length=8, max_length=128)


def user_dict(u: User) -> dict:
    return {
        "id": u.id, "username": u.username, "full_name": u.full_name, "email": u.email,
        "role": u.role, "is_active": u.is_active,
        "created_at": u.created_at.isoformat(timespec="seconds") if u.created_at else None,
        "last_login_at": u.last_login_at.isoformat(timespec="seconds") if u.last_login_at else None,
        "permissions": sorted(PERMISSIONS.get(u.role, set())),
    }


@router.post("/auth/login")
def login(body: LoginIn, request: Request, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.username == body.username))
    ip = request.client.host if request.client else None
    if user is None or not user.is_active or not verify_password(body.password, user.hashed_password):
        log_action(db, user, "login_failed", details={"username": body.username}, success=False, ip=ip)
        raise HTTPException(401, "Identifiant ou mot de passe incorrect.")
    user.last_login_at = datetime.now()
    log_action(db, user, "login", ip=ip)
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": user_dict(user)}


@router.get("/auth/me")
def me(user: User = Depends(get_current_user)):
    return user_dict(user)


@router.get("/users")
def list_users(db: Session = Depends(get_db), _: User = Depends(require("users:manage"))):
    return [user_dict(u) for u in db.scalars(select(User).order_by(User.id))]


@router.post("/users", status_code=201)
def create_user(body: UserCreate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require("users:manage"))):
    if body.role not in ROLES:
        raise HTTPException(422, f"Rôle inconnu (valeurs : {', '.join(ROLES)})")
    if db.scalar(select(User).where(User.username == body.username)):
        raise HTTPException(409, "Ce nom d'utilisateur existe déjà.")
    u = User(username=body.username, full_name=body.full_name, email=body.email, role=body.role,
             hashed_password=hash_password(body.password))
    db.add(u)
    db.commit()
    log_action(db, admin, "user_created", "user", u.id, {"username": u.username, "role": u.role},
               ip=request.client.host if request.client else None)
    return user_dict(u)


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: UserUpdate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require("users:manage"))):
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "Utilisateur introuvable.")
    changes = body.model_dump(exclude_unset=True)
    if "role" in changes and changes["role"] not in ROLES:
        raise HTTPException(422, f"Rôle inconnu (valeurs : {', '.join(ROLES)})")
    if u.id == admin.id and (changes.get("is_active") is False or changes.get("role", "admin") != "admin"):
        raise HTTPException(400, "Un administrateur ne peut pas se désactiver ni se rétrograder lui-même.")
    for k, v in changes.items():
        if k == "password":
            u.hashed_password = hash_password(v)
        else:
            setattr(u, k, v)
    db.commit()
    logged = {k: v for k, v in changes.items() if k != "password"}
    if "password" in changes:
        logged["password"] = "modifié"
    log_action(db, admin, "user_updated", "user", u.id, logged,
               ip=request.client.host if request.client else None)
    return user_dict(u)
