"""Génération et suivi des alertes (sections 8.4 et 8.5).

Regroupement : les transactions à risque élevé qui partagent un même motif suspect
(sévérité suffisante) sont réunies dans une seule alerte, afin qu'un analyste traite
un *comportement* plutôt que des dizaines d'opérations isolées.

Cycle de vie : nouvelle → en cours d'analyse → confirmée / rejetée → clôturée.
La confirmation est toujours une décision explicite d'un analyste (jamais du système).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    Alert,
    AlertAccount,
    AlertEvent,
    AlertPattern,
    AlertTransaction,
    Transaction,
    User,
)
from app.services.detection_types import PATTERN_LABELS, fmt_amount

STATUS_LABELS = {
    "new": "Nouvelle",
    "in_progress": "En cours d'analyse",
    "confirmed": "Confirmée après vérification",
    "rejected": "Rejetée",
    "closed": "Clôturée",
}

TRANSITIONS: dict[str, set[str]] = {
    "new": {"in_progress", "rejected"},
    "in_progress": {"confirmed", "rejected", "new"},
    "confirmed": {"closed", "in_progress"},
    "rejected": {"closed", "in_progress"},
    "closed": {"in_progress"},
}
COMMENT_REQUIRED = {"confirmed", "rejected"}


class WorkflowError(ValueError):
    pass


def change_status(db: Session, alert: Alert, new_status: str, user: User,
                  comment: str | None) -> AlertEvent:
    if new_status not in STATUS_LABELS:
        raise WorkflowError(f"Statut inconnu : {new_status}")
    if new_status not in TRANSITIONS[alert.status]:
        raise WorkflowError(
            f"Transition interdite : {STATUS_LABELS[alert.status]} → {STATUS_LABELS[new_status]}.")
    if new_status in COMMENT_REQUIRED and not (comment and comment.strip()):
        raise WorkflowError("Une justification est obligatoire pour confirmer ou rejeter une alerte.")
    ev = AlertEvent(alert_id=alert.id, user_id=user.id, username=user.username,
                    event_type="status_change", from_status=alert.status, to_status=new_status,
                    comment=(comment or "").strip() or None)
    alert.status = new_status
    if new_status == "in_progress" and alert.assigned_to_id is None:
        alert.assigned_to_id = user.id
    alert.updated_at = datetime.now()
    db.add(ev)
    db.commit()
    return ev


def add_comment(db: Session, alert: Alert, user: User, comment: str) -> AlertEvent:
    if not comment.strip():
        raise WorkflowError("Commentaire vide.")
    ev = AlertEvent(alert_id=alert.id, user_id=user.id, username=user.username,
                    event_type="comment", comment=comment.strip())
    alert.updated_at = datetime.now()
    db.add(ev)
    db.commit()
    return ev


# ------------------------------------------------------------------ génération
class _UnionFind:
    def __init__(self) -> None:
        self.parent: dict[int, int] = {}
        self.size: dict[int, int] = {}

    def find(self, x: int) -> int:
        self.parent.setdefault(x, x)
        self.size.setdefault(x, 1)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: int, b: int, max_size: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra == rb or self.size[ra] + self.size[rb] > max_size:
            return
        if self.size[ra] < self.size[rb]:
            ra, rb = rb, ra
        self.parent[rb] = ra
        self.size[ra] += self.size[rb]


def group_transactions(candidates: list[int], tx_patterns: dict[int, list[int]],
                       pattern_info: dict[int, dict], link_min_severity: float,
                       max_group_size: int) -> list[list[int]]:
    """Regroupe les transactions candidates partageant un motif suffisamment sévère."""
    uf = _UnionFind()
    cand = set(candidates)
    for t in candidates:
        uf.find(t)
    members: dict[int, list[int]] = defaultdict(list)
    for t in candidates:
        for pid in tx_patterns.get(t, []):
            if pattern_info[pid]["severity"] >= link_min_severity:
                members[pid].append(t)
    for pid, txs in members.items():
        for other in txs[1:]:
            if other in cand:
                uf.union(txs[0], other, max_group_size)
    groups: dict[int, list[int]] = defaultdict(list)
    for t in candidates:
        groups[uf.find(t)].append(t)
    return list(groups.values())


def next_alert_ref(db: Session) -> int:
    return (db.scalar(select(func.max(Alert.id))) or 0) + 1


def create_alert(db: Session, *, run_id: int | None, primary: list[dict],
                 patterns: list[dict], related_tx_ids: list[int], seq: int) -> Alert:
    """Crée une alerte à partir de transactions primaires (dict : id, tx_ref, step, amount,
    type, origin, dest, risk_score, reasons) et des motifs associés."""
    top = max(primary, key=lambda r: r["risk_score"])
    accounts: list[str] = []
    for r in primary:
        for a in (r["origin"], r["dest"]):
            if a not in accounts:
                accounts.append(a)
    for p in sorted(patterns, key=lambda x: -x["severity"]):
        for a in p["accounts"]:
            if a not in accounts and len(accounts) < 100:
                accounts.append(a)
    total = float(sum(r["amount"] for r in primary))
    ptypes = sorted({p["pattern_type"] for p in patterns})
    if patterns:
        main = max(patterns, key=lambda x: x["severity"])
        title = f"{PATTERN_LABELS[main['pattern_type']]} — compte {main['main_account']}"
    else:
        title = f"Transaction suspecte {top['tx_ref']} ({top['type']}, {fmt_amount(top['amount'])})"
    reasons: list[str] = []
    for r in top.get("reasons") or []:
        if r["text"] not in reasons:
            reasons.append(r["text"])
    for p in sorted(patterns, key=lambda x: -x["severity"]):
        txt = f"{PATTERN_LABELS[p['pattern_type']]} : {p['description']}"
        if txt not in reasons:
            reasons.append(txt)
    summary = (
        f"{len(primary)} transaction(s) à risque élevé (score maximal "
        f"{top['risk_score']:.0f}/100) impliquant {len(accounts)} compte(s), montant total "
        f"{fmt_amount(total)}."
        + (f" Motifs : {', '.join(PATTERN_LABELS[t] for t in ptypes)}." if ptypes else "")
    )
    alert = Alert(
        alert_ref=f"ALT-{seq:06d}", analysis_run_id=run_id, title=title[:255], summary=summary,
        risk_score=float(top["risk_score"]), risk_level="high" if top["risk_score"] >= 70 else "medium",
        reasons=reasons[:12], pattern_types=ptypes, status="new",
        detected_step=int(max(r["step"] for r in primary)), total_amount=total,
    )
    db.add(alert)
    db.flush()
    primary_ids = {r["id"] for r in primary}
    for tid in primary_ids:
        db.add(AlertTransaction(alert_id=alert.id, transaction_id=tid, role="primary"))
    for tid in related_tx_ids:
        if tid not in primary_ids:
            db.add(AlertTransaction(alert_id=alert.id, transaction_id=tid, role="related"))
    for a in accounts:
        db.add(AlertAccount(alert_id=alert.id, account_id=a))
    for p in patterns:
        if p.get("id"):
            db.add(AlertPattern(alert_id=alert.id, pattern_id=p["id"]))
    db.add(AlertEvent(alert_id=alert.id, username="système", event_type="created",
                      to_status="new", comment="Alerte générée automatiquement par l'analyse."))
    return alert


def primary_tx_already_alerted(db: Session) -> set[int]:
    return set(db.scalars(select(AlertTransaction.transaction_id)
                          .where(AlertTransaction.role == "primary")))


def alert_primary_transactions(db: Session, alert_id: int) -> list[Transaction]:
    return list(db.scalars(
        select(Transaction).join(AlertTransaction, AlertTransaction.transaction_id == Transaction.id)
        .where(AlertTransaction.alert_id == alert_id, AlertTransaction.role == "primary")))
