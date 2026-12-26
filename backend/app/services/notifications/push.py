"""Notifications Web Push vers l'application client (alertes d'urgence sur le téléphone).

Le protocole Web Push (RFC 8030) est gratuit : le serveur chiffre le message et le confie au
service de notification du navigateur du client (Google, Mozilla, Apple, Microsoft), qui le
remet à l'appareil même lorsque l'application est fermée. Le serveur s'identifie par une paire
de clés VAPID, générée au premier usage et conservée hors du dépôt (``storage/``).
"""

from __future__ import annotations

import base64
import json
import logging
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import PushSubscription

log = logging.getLogger("fraud.push")
VAPID_CONTACT = "mailto:securite@banque-demo.example"


def _key_path() -> Path:
    return get_settings().storage_dir / "vapid_private.pem"


def _vapid():
    from py_vapid import Vapid

    path = _key_path()
    if path.exists():
        return Vapid.from_file(str(path))
    v = Vapid()
    v.generate_keys()
    path.parent.mkdir(parents=True, exist_ok=True)
    v.save_key(str(path))
    return v


def public_key() -> str:
    """Clé publique VAPID (base64url) que le navigateur utilise pour s'abonner."""
    from cryptography.hazmat.primitives import serialization

    raw = _vapid().public_key.public_bytes(serialization.Encoding.X962,
                                           serialization.PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def send_to_user(db: Session, user_id: int, payload: dict) -> tuple[int, int]:
    """Envoie une notification à tous les appareils du client. Renvoie (réussis, total).

    Les abonnements expirés (réponse 404 ou 410 du service de notification) sont supprimés.
    """
    from pywebpush import WebPushException, webpush

    subs = list(db.scalars(select(PushSubscription).where(PushSubscription.user_id == user_id)))
    if not subs:
        return 0, 0
    _vapid()  # garantit l'existence de la clé
    ok = 0
    for s in subs:
        try:
            webpush(
                subscription_info={"endpoint": s.endpoint, "keys": {"p256dh": s.p256dh, "auth": s.auth}},
                data=json.dumps(payload, ensure_ascii=False),
                vapid_private_key=str(_key_path()),
                vapid_claims={"sub": VAPID_CONTACT},
                ttl=3600,
                headers={"Urgency": "high"},
                timeout=10,
            )
            ok += 1
        except WebPushException as exc:
            status = getattr(exc.response, "status_code", None)
            if status in (404, 410):
                db.delete(s)
            log.warning("Push refusé (%s) : %s", status, exc)
        except Exception as exc:  # réseau indisponible, etc.
            log.warning("Push impossible : %s", exc)
    return ok, len(subs)
