"""Administration : journal d'audit, paramètres, notifications envoyées."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AuditLog, Notification, User
from app.security import require
from app.services import app_settings, queries
from app.services.audit import log_action

router = APIRouter(tags=["Administration"])


@router.get("/admin/audit")
def audit(action: str | None = None, username: str | None = None, success: bool | None = None,
          page: int = 1, page_size: int = Query(50, le=200), db: Session = Depends(get_db),
          _: User = Depends(require("audit:read"))):
    q = select(AuditLog)
    if action:
        q = q.where(AuditLog.action == action)
    if username:
        q = q.where(AuditLog.username == username)
    if success is not None:
        q = q.where(AuditLog.success == success)
    total = db.scalar(select(func.count()).select_from(q.with_only_columns(AuditLog.id).subquery()))
    rows = db.scalars(q.order_by(AuditLog.id.desc()).offset((max(page, 1) - 1) * page_size).limit(page_size))
    return {"total": int(total or 0), "page": page, "page_size": page_size, "items": [
        {"id": r.id, "created_at": r.created_at.isoformat(timespec="seconds"), "username": r.username,
         "action": r.action, "entity_type": r.entity_type, "entity_id": r.entity_id,
         "success": r.success, "details": r.details, "ip": r.ip} for r in rows]}


@router.get("/admin/settings")
def get_settings_(db: Session = Depends(get_db), _: User = Depends(require("settings:manage"))):
    return app_settings.get_all(db)


@router.put("/admin/settings/{section}")
def put_settings(section: str, values: dict, request: Request, db: Session = Depends(get_db),
                 user: User = Depends(require("settings:manage"))):
    try:
        updated = app_settings.update_section(db, section, values, user.username)
    except KeyError:
        raise HTTPException(404, "Section de paramètres inconnue.")
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    log_action(db, user, "settings_updated", "settings", section, values,
               ip=request.client.host if request.client else None)
    return updated


@router.get("/notifications")
def notifications(page: int = 1, page_size: int = Query(50, le=200), channel: str | None = None,
                  db: Session = Depends(get_db), _: User = Depends(require("notifications:read"))):
    from app.models import Alert

    conds = [Notification.channel == channel] if channel else []
    total = db.scalar(select(func.count(Notification.id)).where(*conds))
    rows = list(db.scalars(select(Notification).where(*conds).order_by(Notification.id.desc())
                           .offset((max(page, 1) - 1) * page_size).limit(page_size)))
    ids = {n.alert_id for n in rows if n.alert_id is not None}
    refs = dict(db.execute(select(Alert.id, Alert.alert_ref).where(Alert.id.in_(ids))).all()) if ids else {}
    return {"total": int(total or 0), "page": page, "page_size": page_size,
            "items": [queries.notification_dict(n) | {"alert_ref": refs.get(n.alert_id)} for n in rows]}
