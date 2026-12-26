"""Crée (ou met à jour) un utilisateur client rattaché à un compte bancaire.

Sans --account, le script choisit le compte client de l'alerte la plus récente, afin que le
client de démonstration ait immédiatement une alerte à examiner dans son application.

    python -m scripts.create_client
    python -m scripts.create_client --account C1039979813 --username client --password Client123!
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.stdout.reconfigure(encoding="utf-8")


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--account", help="Identifiant du compte client (ex. C1039979813).")
    p.add_argument("--username", default="client")
    p.add_argument("--password", default="Client123!")
    args = p.parse_args()

    from sqlalchemy import select

    from app.database import SessionLocal, init_db
    from app.models import Account, Alert, AlertTransaction, Transaction, User
    from app.security import hash_password

    init_db()
    with SessionLocal() as db:
        account_id = args.account or db.scalar(
            select(Transaction.origin_id)
            .join(AlertTransaction, AlertTransaction.transaction_id == Transaction.id)
            .join(Alert, Alert.id == AlertTransaction.alert_id)
            .join(Account, Account.id == Transaction.origin_id)
            .where(AlertTransaction.role == "primary", Account.kind == "customer")
            .order_by(Alert.id.desc()))
        acc = db.get(Account, account_id) if account_id else None
        if acc is None or acc.kind != "customer":
            sys.exit("Compte client introuvable.")
        user = db.scalar(select(User).where(User.username == args.username))
        if user is None:
            user = User(username=args.username, role="client")
            db.add(user)
        elif user.role != "client":
            sys.exit(f"L'utilisateur « {args.username} » existe déjà avec le rôle {user.role}.")
        user.full_name = acc.holder_name or f"Client {acc.id}"
        user.account_id = acc.id
        user.is_active = True
        user.hashed_password = hash_password(args.password)
        db.commit()
        print(f"Client prêt : {args.username} / {args.password} — compte {acc.id} ({user.full_name})")


if __name__ == "__main__":
    main()
