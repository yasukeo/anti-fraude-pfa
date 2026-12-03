"""Consultation : transactions, comptes, graphes, analyse temporelle, alertes, tableau de bord."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Alert, User
from app.security import require
from app.services import queries
from app.services.audit import log_action
from app.services.graph.subgraph import build_subgraph
from app.services.notifications.service import notify_alert
from app.services.scoring import alerts as alert_svc

router = APIRouter(tags=["Consultation et investigation"])


# --------------------------------------------------------------------- transactions
@router.get("/transactions")
def transactions(q: str | None = None, account: str | None = None, type: str | None = None,
                 risk_level: str | None = None, min_amount: float | None = None,
                 max_amount: float | None = None, step_from: int | None = None,
                 step_to: int | None = None, is_fraud: int | None = None,
                 sort: str = "step", order: str = "desc", page: int = 1,
                 page_size: int = Query(50, le=200), db: Session = Depends(get_db),
                 _: User = Depends(require("transactions:read"))):
    return queries.search_transactions(
        db, q=q, account=account, type=type, risk_level=risk_level, min_amount=min_amount,
        max_amount=max_amount, step_from=step_from, step_to=step_to, is_fraud=is_fraud,
        sort=sort, order=order, page=page, page_size=page_size)


@router.get("/transactions/{tx_ref}")
def transaction(tx_ref: str, db: Session = Depends(get_db),
                _: User = Depends(require("transactions:read"))):
    d = queries.transaction_detail(db, tx_ref)
    if d is None:
        raise HTTPException(404, "Transaction introuvable.")
    return d


@router.get("/accounts/{account_id}")
def account(account_id: str, step_from: int | None = None, step_to: int | None = None,
            db: Session = Depends(get_db), _: User = Depends(require("transactions:read"))):
    d = queries.account_summary(db, account_id, step_from, step_to)
    if d is None:
        raise HTTPException(404, "Compte introuvable.")
    return d


# --------------------------------------------------------------------------- graphes
@router.get("/graph/subgraph")
def subgraph(account: str | None = None, tx_ref: str | None = None, alert_ref: str | None = None,
             depth: int = Query(1, ge=1, le=2), step_from: int | None = None,
             step_to: int | None = None, min_amount: float | None = None,
             types: str | None = None, max_edges: int = Query(400, ge=10, le=1500),
             db: Session = Depends(get_db), _: User = Depends(require("graph:read"))):
    if not (account or tx_ref or alert_ref):
        raise HTTPException(422, "Indiquez un compte, une transaction ou une alerte.")
    return build_subgraph(db, account=account, tx_ref=tx_ref, alert_ref=alert_ref, depth=depth,
                          step_from=step_from, step_to=step_to, min_amount=min_amount,
                          types=types.split(",") if types else None, max_edges=max_edges)


@router.get("/patterns")
def patterns(pattern_type: str | None = None, category: str | None = None,
             min_severity: float | None = None, account: str | None = None,
             step_from: int | None = None, step_to: int | None = None, page: int = 1,
             page_size: int = Query(50, le=200), db: Session = Depends(get_db),
             _: User = Depends(require("graph:read"))):
    return queries.list_patterns(db, pattern_type=pattern_type, category=category,
                                 min_severity=min_severity, account=account, step_from=step_from,
                                 step_to=step_to, page=page, page_size=page_size)


@router.get("/patterns/{pattern_id}")
def pattern(pattern_id: int, db: Session = Depends(get_db), _: User = Depends(require("graph:read"))):
    d = queries.pattern_detail(db, pattern_id)
    if d is None:
        raise HTTPException(404, "Motif introuvable.")
    return d


# ---------------------------------------------------------------- analyse temporelle
@router.get("/temporal/series")
def temporal_series(step_from: int | None = None, step_to: int | None = None,
                    bucket: int = Query(1, ge=1, le=168), account: str | None = None,
                    db: Session = Depends(get_db), _: User = Depends(require("temporal:read"))):
    return queries.temporal_series(db, step_from, step_to, bucket=bucket, account=account)


@router.get("/temporal/unusual-activity")
def unusual(hours: int = Query(24, ge=1, le=720), end_step: int | None = None,
            min_count: int = Query(3, ge=1), limit: int = Query(20, le=100),
            tx_type: str | None = "TRANSFER", db: Session = Depends(get_db),
            _: User = Depends(require("temporal:read"))):
    return queries.unusual_activity(db, hours=hours, end_step=end_step, min_count=min_count,
                                    limit=limit, tx_type=tx_type or None)


# --------------------------------------------------------------------------- alertes
@router.get("/alerts")
def alerts(status: str | None = None, risk_level: str | None = None,
           pattern_type: str | None = None, q: str | None = None, account: str | None = None,
           step_from: int | None = None, step_to: int | None = None, sort: str = "risk",
           page: int = 1, page_size: int = Query(50, le=200), db: Session = Depends(get_db),
           _: User = Depends(require("alerts:read"))):
    return queries.list_alerts(db, status=status, risk_level=risk_level, pattern_type=pattern_type,
                               q=q, account=account, step_from=step_from, step_to=step_to,
                               sort=sort, page=page, page_size=page_size)


@router.get("/alerts/summary")
def alerts_summary(risk_level: str | None = None, status: str | None = None,
                   step_from: int | None = None, step_to: int | None = None,
                   db: Session = Depends(get_db), _: User = Depends(require("alerts:read"))):
    return queries.alerts_summary(db, risk_level=risk_level, status=status,
                                  step_from=step_from, step_to=step_to)


@router.get("/alerts/{alert_ref}")
def alert(alert_ref: str, db: Session = Depends(get_db), _: User = Depends(require("alerts:read"))):
    d = queries.alert_detail(db, alert_ref)
    if d is None:
        raise HTTPException(404, "Alerte introuvable.")
    return d


def _get_alert(db: Session, ref: str) -> Alert:
    a = db.scalar(select(Alert).where(Alert.alert_ref == queries.normalize_alert_ref(ref)))
    if a is None:
        raise HTTPException(404, "Alerte introuvable.")
    return a


class StatusIn(BaseModel):
    status: str
    comment: str | None = Field(None, max_length=4000)


class CommentIn(BaseModel):
    comment: str = Field(min_length=1, max_length=4000)


@router.post("/alerts/{alert_ref}/status")
def set_status(alert_ref: str, body: StatusIn, request: Request, db: Session = Depends(get_db),
               user: User = Depends(require("alerts:update"))):
    a = _get_alert(db, alert_ref)
    old = a.status
    try:
        alert_svc.change_status(db, a, body.status, user, body.comment)
    except alert_svc.WorkflowError as exc:
        raise HTTPException(422, str(exc))
    log_action(db, user, "alert_status_changed", "alert", a.alert_ref,
               {"from": old, "to": body.status}, ip=request.client.host if request.client else None)
    return queries.alert_detail(db, a.alert_ref)


@router.post("/alerts/{alert_ref}/comments")
def comment(alert_ref: str, body: CommentIn, request: Request, db: Session = Depends(get_db),
            user: User = Depends(require("alerts:update"))):
    a = _get_alert(db, alert_ref)
    try:
        alert_svc.add_comment(db, a, user, body.comment)
    except alert_svc.WorkflowError as exc:
        raise HTTPException(422, str(exc))
    log_action(db, user, "alert_commented", "alert", a.alert_ref,
               ip=request.client.host if request.client else None)
    return queries.alert_detail(db, a.alert_ref)


@router.post("/alerts/{alert_ref}/notify")
def notify(alert_ref: str, request: Request, db: Session = Depends(get_db),
           user: User = Depends(require("alerts:update"))):
    a = _get_alert(db, alert_ref)
    sent = notify_alert(db, a, alert_svc.alert_primary_transactions(db, a.id), force=True,
                        username=user.username)
    db.commit()
    log_action(db, user, "alert_notification_sent", "alert", a.alert_ref, {"count": len(sent)},
               ip=request.client.host if request.client else None)
    return queries.alert_detail(db, a.alert_ref)


# ------------------------------------------------------------------ tableau de bord
@router.get("/dashboard")
def dashboard(step_from: int | None = None, step_to: int | None = None,
              db: Session = Depends(get_db), _: User = Depends(require("dashboard:read"))):
    return queries.dashboard(db, step_from, step_to)


@router.get("/overview")
def overview(db: Session = Depends(get_db), _: User = Depends(require("dashboard:read"))):
    return queries.dataset_overview(db)
