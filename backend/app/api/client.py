"""Espace client : API de l'application mobile du titulaire de compte.

Le client ne voit que son propre compte : ses opérations, les alertes qui le concernent et les
notifications d'urgence. Il peut indiquer s'il reconnaît une opération signalée ; sa réponse
est inscrite dans l'historique de l'alerte, à l'attention de l'analyste, qui reste seul à
décider du statut de l'alerte.
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    Account,
    Alert,
    AlertEvent,
    AlertTransaction,
    PushSubscription,
    Transaction,
    User,
)
from app.security import require
from app.services.audit import log_action
from app.services.detection_types import fmt_amount
from app.services.notifications import push
from app.services.notifications.service import push_payload

router = APIRouter(prefix="/client", tags=["Espace client"])

TYPE_LABELS = {"TRANSFER": "Virement", "CASH_OUT": "Retrait", "CASH_IN": "Dépôt",
               "PAYMENT": "Paiement", "DEBIT": "Prélèvement"}


def current_client(user: User = Depends(require("client:self"))) -> User:
    if not user.account_id:
        raise HTTPException(403, "Aucun compte bancaire n'est rattaché à cet utilisateur.")
    return user


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _client_alerts_query(account_id: str):
    """Alertes dont une opération principale a été émise depuis le compte du client."""
    return (select(Alert).join(AlertTransaction, AlertTransaction.alert_id == Alert.id)
            .join(Transaction, Transaction.id == AlertTransaction.transaction_id)
            .where(AlertTransaction.role == "primary", Transaction.origin_id == account_id)
            .distinct())


def _response(db: Session, alert_id: int) -> AlertEvent | None:
    return db.scalar(select(AlertEvent).where(AlertEvent.alert_id == alert_id,
                                              AlertEvent.event_type == "client_response")
                     .order_by(AlertEvent.id.desc()))


def _alert_view(db: Session, a: Alert, account_id: str) -> dict:
    tx = db.scalar(select(Transaction).join(AlertTransaction, AlertTransaction.transaction_id == Transaction.id)
                   .where(AlertTransaction.alert_id == a.id, AlertTransaction.role == "primary",
                          Transaction.origin_id == account_id)
                   .order_by(Transaction.amount.desc()))
    resp = _response(db, a.id)
    return {
        "ref": a.alert_ref,
        "created_at": a.created_at.isoformat(timespec="minutes"),
        "operation": None if tx is None else {
            "ref": tx.tx_ref, "type": TYPE_LABELS.get(tx.type, tx.type), "amount": tx.amount,
            "occurred_at": tx.occurred_at.isoformat(timespec="minutes"), "beneficiary": tx.dest_id,
        },
        "message": ("Nos systèmes ont relevé une opération inhabituelle sur votre compte. Il ne s'agit "
                    "pas d'une confirmation de fraude : merci d'indiquer si vous la reconnaissez."),
        "closed": a.status in ("confirmed", "rejected", "closed"),
        "client_response": None if resp is None else {
            "recognized": resp.comment.startswith("Le client reconnaît"),
            "at": resp.created_at.isoformat(timespec="minutes"),
        },
    }


# ------------------------------------------------------------------ profil
@router.get("/me")
def me(db: Session = Depends(get_db), user: User = Depends(current_client)):
    acc = db.get(Account, user.account_id)
    last = db.scalar(select(Transaction).where(or_(Transaction.origin_id == acc.id,
                                                   Transaction.dest_id == acc.id))
                     .order_by(Transaction.step.desc(), Transaction.id.desc()))
    balance = None
    if last is not None:
        balance = last.newbalance_orig if last.origin_id == acc.id else last.newbalance_dest
    pending = sum(1 for a in db.scalars(_client_alerts_query(acc.id))
                  if _response(db, a.id) is None and a.status not in ("confirmed", "rejected", "closed"))
    return {
        "user": {"username": user.username, "full_name": user.full_name},
        "account": {"id": acc.id, "holder_name": acc.holder_name, "balance": balance},
        "alerts_pending": pending,
    }


# ------------------------------------------------------------------ opérations
@router.get("/transactions")
def transactions(limit: int = 30, offset: int = 0, db: Session = Depends(get_db),
                 user: User = Depends(current_client)):
    limit = max(1, min(limit, 100))
    acc = user.account_id
    cond = or_(Transaction.origin_id == acc, Transaction.dest_id == acc)
    total = db.scalar(select(func.count(Transaction.id)).where(cond)) or 0
    rows = list(db.scalars(select(Transaction).where(cond)
                           .order_by(Transaction.step.desc(), Transaction.id.desc())
                           .offset(offset).limit(limit)))
    # « À vérifier » : seulement les opérations émises par le client et à l'origine d'une alerte
    flagged = set(db.scalars(select(AlertTransaction.transaction_id)
                             .where(AlertTransaction.role == "primary",
                                    AlertTransaction.transaction_id.in_([t.id for t in rows if t.origin_id == acc]))))
    return {
        "total": total,
        "items": [{
            "ref": t.tx_ref, "occurred_at": t.occurred_at.isoformat(timespec="minutes"),
            # vu du client, toute opération entrante est un versement reçu
            "type": TYPE_LABELS.get(t.type, t.type) if t.origin_id == acc else "Versement reçu",
            "direction": "debit" if t.origin_id == acc else "credit",
            "amount": t.amount,
            "counterparty": t.dest_id if t.origin_id == acc else t.origin_id,
            "flagged": t.id in flagged,
        } for t in rows],
    }


# ------------------------------------------------------------------ alertes
@router.get("/alerts")
def alerts(db: Session = Depends(get_db), user: User = Depends(current_client)):
    rows = list(db.scalars(_client_alerts_query(user.account_id).order_by(Alert.id.desc()).limit(50)))
    return [_alert_view(db, a, user.account_id) for a in rows]


class ResponseIn(BaseModel):
    recognized: bool
    comment: str | None = Field(None, max_length=500)


@router.post("/alerts/{ref}/reponse")
def respond(ref: str, body: ResponseIn, request: Request, db: Session = Depends(get_db),
            user: User = Depends(current_client)):
    a = db.scalar(_client_alerts_query(user.account_id).where(Alert.alert_ref == ref))
    if a is None:
        raise HTTPException(404, "Alerte introuvable.")
    text = ("Le client reconnaît l'opération." if body.recognized
            else "Le client NE reconnaît PAS l'opération : vérification prioritaire.")
    if body.comment:
        text += f" Commentaire : « {body.comment.strip()} »"
    db.add(AlertEvent(alert_id=a.id, username=user.username, event_type="client_response", comment=text))
    a.updated_at = datetime.now()
    db.commit()
    log_action(db, user, "client_response", "alert", a.alert_ref, {"recognized": body.recognized}, ip=_ip(request))
    return _alert_view(db, a, user.account_id)


# ------------------------------------------------------------------ notifications d'urgence
@router.get("/push/cle-publique")
def push_public_key(_: User = Depends(current_client)):
    return {"public_key": push.public_key()}


class SubscriptionIn(BaseModel):
    endpoint: str = Field(max_length=2000)
    keys: dict[str, str]


@router.post("/push/abonnement", status_code=201)
def subscribe(body: SubscriptionIn, request: Request, db: Session = Depends(get_db),
              user: User = Depends(current_client)):
    if not body.endpoint.startswith("https://") or not {"p256dh", "auth"} <= set(body.keys):
        raise HTTPException(422, "Abonnement invalide.")
    sub = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
    if sub is None:
        sub = PushSubscription(endpoint=body.endpoint)
        db.add(sub)
    sub.user_id = user.id
    sub.p256dh, sub.auth = body.keys["p256dh"], body.keys["auth"]
    sub.user_agent = (request.headers.get("user-agent") or "")[:255]
    db.commit()
    log_action(db, user, "push_subscribed", "user", user.id, ip=_ip(request))
    return {"subscribed": True}


@router.post("/push/test")
def push_test(db: Session = Depends(get_db), user: User = Depends(current_client)):
    """Envoie une alerte d'urgence de démonstration sur les appareils du client."""
    latest = db.scalar(_client_alerts_query(user.account_id).order_by(Alert.id.desc()))
    if latest is not None:
        view = _alert_view(db, latest, user.account_id)
        op = view["operation"]
        body = (f"Opération inhabituelle de {fmt_amount(op['amount'])} ({op['type']}) sur votre compte. "
                "Ouvrez l'application pour indiquer si vous la reconnaissez." if op
                else "Opération inhabituelle détectée sur votre compte.")
        payload = push_payload(latest, None, body)
        payload["amount"] = op["amount"] if op else None
    else:
        payload = {"title": "Test d'alerte de sécurité", "body": "Les alertes d'urgence sont bien activées.",
                   "url": "/", "urgent": True}
    ok, total = push.send_to_user(db, user.id, payload)
    db.commit()
    if total == 0:
        raise HTTPException(409, "Aucun appareil abonné : activez d'abord les alertes d'urgence.")
    return {"delivered": ok, "devices": total}
