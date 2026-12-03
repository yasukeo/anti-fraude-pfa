"""Traçabilité des opérations importantes (section 13.1)."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import AuditLog, User


def log_action(db: Session, user: User | None, action: str, entity_type: str | None = None,
               entity_id: str | int | None = None, details: dict | None = None,
               success: bool = True, ip: str | None = None, commit: bool = True) -> None:
    db.add(AuditLog(
        user_id=user.id if user else None,
        username=user.username if user else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details=details,
        success=success,
        ip=ip,
    ))
    if commit:
        db.commit()
