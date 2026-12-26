"""Service de notification des clients (section 8.6).

* Canal **simulé** par défaut : chaque message est enregistré en base et écrit dans
  ``storage/outbox`` (fichier .eml pour le courriel, .txt pour le SMS).
* Canal **SMTP** optionnel (SMTP_HOST) vers un serveur de test local (smtp4dev, MailHog).
* Uniquement des coordonnées fictives (domaine réservé ``.example``, numéros de test).
* Le message informe d'un **risque**, sans jamais affirmer qu'une fraude est confirmée.
"""

from __future__ import annotations

import smtplib
from datetime import datetime
from email.message import EmailMessage

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Account, Alert, AlertEvent, Notification, Transaction, User
from app.services.app_settings import get_section
from app.services.detection_types import fmt_amount


def _fmt(x: float) -> str:
    return fmt_amount(x)


def compose(alert: Alert, account: Account, tx: Transaction | None, cfg: dict) -> tuple[str, str, str]:
    """(sujet, corps courriel, corps SMS) — ton prudent, sans affirmation de fraude."""
    bank = cfg.get("bank_name", "Votre banque")
    phone = cfg.get("contact_phone", "")
    when = tx.occurred_at.strftime("%d/%m/%Y à %Hh") if tx else ""
    op = (f"une opération de {_fmt(tx.amount)} ({tx.type}) le {when}" if tx
          else "une ou plusieurs opérations récentes")
    subject = f"{bank} — Vérification d'une opération sur votre compte"
    email = (
        f"Bonjour {account.holder_name or ''},\n\n"
        f"Nos systèmes de sécurité ont relevé {op} sur votre compte {account.id} "
        f"qui présente des caractéristiques inhabituelles.\n\n"
        "Il ne s'agit pas d'une confirmation de fraude : cette opération peut être tout à fait "
        "légitime. Par précaution, nous vous invitons à vérifier vos dernières opérations.\n\n"
        f"Si vous ne reconnaissez pas cette opération, contactez votre conseiller au {phone}.\n"
        "Nous ne vous demanderons jamais vos codes, mots de passe ou numéros de carte "
        "par courriel ou par SMS.\n\n"
        f"Référence : {alert.alert_ref}\n\n{bank} — Service sécurité\n"
        "(Message de démonstration — données fictives)"
    )
    sms = (f"{bank} : opération inhabituelle détectée sur votre compte {account.id[-4:]}"
           f"{' (' + _fmt(tx.amount) + ')' if tx else ''}. Si vous ne la reconnaissez pas, "
           f"appelez le {phone}. Réf. {alert.alert_ref}. Nous ne demandons jamais vos codes.")
    return subject, email, sms


def _deliver(n: Notification) -> None:
    s = get_settings()
    s.outbox_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    if n.channel == "email":
        msg = EmailMessage()
        msg["From"] = s.smtp_from
        msg["To"] = n.recipient
        msg["Subject"] = n.subject or ""
        msg.set_content(n.body)
        (s.outbox_dir / f"{stamp}_alert{n.alert_id}_{n.account_id}.eml").write_bytes(bytes(msg))
        if s.smtp_host:
            with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
                smtp.send_message(msg)
    else:
        (s.outbox_dir / f"{stamp}_alert{n.alert_id}_{n.account_id}_sms.txt").write_text(
            f"À : {n.recipient}\n\n{n.body}\n", encoding="utf-8")


def push_payload(alert: Alert, tx: Transaction | None, body: str) -> dict:
    """Contenu d'une notification d'urgence (affichée par l'application client)."""
    return {
        "title": "Alerte de sécurité : opération à vérifier",
        "body": body,
        "ref": alert.alert_ref,
        "amount": tx.amount if tx else None,
        "url": f"/alertes/{alert.alert_ref}",
        "urgent": True,
    }


def _push_to_client_app(db: Session, alert: Alert, acc: Account, tx: Transaction | None,
                        body: str) -> list[Notification]:
    """Alerte d'urgence sur les appareils du titulaire, s'il utilise l'application client."""
    from app.services.notifications import push

    out = []
    clients = db.scalars(select(User).where(User.role == "client", User.account_id == acc.id,
                                            User.is_active.is_(True)))
    for user in clients:
        ok, total = push.send_to_user(db, user.id, push_payload(alert, tx, body))
        if total == 0:
            continue
        n = Notification(alert_id=alert.id, account_id=acc.id, channel="push",
                         recipient=f"application client ({total} appareil(s))", subject=None,
                         body=body, status="sent" if ok else "failed",
                         error=None if ok else "aucun appareil n'a accepté la notification")
        if ok:
            n.sent_at = datetime.now()
        db.add(n)
        out.append(n)
    return out


def notify_alert(db: Session, alert: Alert, primary_txs: list[Transaction],
                 force: bool = False, username: str | None = None) -> list[Notification]:
    """Notifie les titulaires des comptes émetteurs des transactions signalées."""
    cfg = get_section(db, "notifications")
    if not force and (not cfg["enabled"] or alert.risk_score < cfg["min_risk_score"]):
        return []
    sent: list[Notification] = []
    seen: set[str] = set()
    for tx in sorted(primary_txs, key=lambda t: -t.amount):
        if len(seen) >= cfg["max_recipients_per_alert"]:
            break
        acc = db.get(Account, tx.origin_id)
        if acc is None or acc.kind != "customer" or acc.id in seen:
            continue
        seen.add(acc.id)
        subject, email_body, sms_body = compose(alert, acc, tx, cfg)
        for channel in cfg["channels"]:
            recipient = acc.email if channel == "email" else acc.phone
            if not recipient:
                continue
            n = Notification(alert_id=alert.id, account_id=acc.id, channel=channel,
                             recipient=recipient,
                             subject=subject if channel == "email" else None,
                             body=email_body if channel == "email" else sms_body,
                             status="sent")
            try:
                _deliver(n)
                n.sent_at = datetime.now()
            except Exception as exc:  # pragma: no cover - dépend du serveur SMTP
                n.status, n.error = "failed", str(exc)
            db.add(n)
            sent.append(n)
        sent.extend(_push_to_client_app(db, alert, acc, tx, sms_body))
    if sent:
        ok = sum(1 for n in sent if n.status == "sent")
        db.add(AlertEvent(
            alert_id=alert.id, username=username or "système", event_type="notification",
            comment=f"{ok}/{len(sent)} notification(s) envoyée(s) au client "
                    f"({', '.join(sorted({n.channel for n in sent}))}).",
        ))
    return sent
