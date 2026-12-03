"""Extraction de sous-graphes pour la visualisation (section 6.5).

Pour rester exploitable sur de gros volumes (section 13.4) :
* exploration à partir de comptes « centres » (compte, transaction ou alerte) ;
* profondeur limitée (1 ou 2 sauts), filtres de période, de montant et de type ;
* les comptes « pivots » très connectés (agents, marchands) ne sont pas développés ;
* nombre d'arcs plafonné (priorité aux transactions les plus risquées puis aux montants) ;
* arcs agrégés par couple de comptes (nombre, montant total, risque maximal).
"""

from __future__ import annotations

from collections import defaultdict

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import Account, Alert, AlertAccount, AlertTransaction, RiskAssessment, Transaction

HUB_DEGREE = 40


def _fetch(db: Session, accounts: set[str], filters: list, limit: int) -> list:
    if not accounts:
        return []
    acc = list(accounts)
    q = (select(Transaction.id, Transaction.tx_ref, Transaction.step, Transaction.type,
                Transaction.amount, Transaction.origin_id, Transaction.dest_id,
                RiskAssessment.risk_score, RiskAssessment.risk_level)
         .outerjoin(RiskAssessment, RiskAssessment.transaction_id == Transaction.id)
         .where(or_(Transaction.origin_id.in_(acc), Transaction.dest_id.in_(acc)), *filters)
         .order_by(RiskAssessment.risk_score.desc().nulls_last(), Transaction.amount.desc())
         .limit(limit))
    return db.execute(q).all()


def build_subgraph(db: Session, *, account: str | None = None, tx_ref: str | None = None,
                   alert_ref: str | None = None, depth: int = 1, step_from: int | None = None,
                   step_to: int | None = None, min_amount: float | None = None,
                   types: list[str] | None = None, max_edges: int = 400) -> dict:
    depth = max(1, min(depth, 2))
    centers: set[str] = set()
    highlight_tx: set[int] = set()
    if account:
        centers.add(account)
    if tx_ref:
        tx = db.scalar(select(Transaction).where(Transaction.tx_ref == tx_ref))
        if tx is not None:
            centers |= {tx.origin_id, tx.dest_id}
            highlight_tx.add(tx.id)
            if step_from is None and step_to is None:
                step_from, step_to = tx.step - 72, tx.step + 72
    if alert_ref:
        from app.services.queries import normalize_alert_ref

        alert = db.scalar(select(Alert).where(Alert.alert_ref == normalize_alert_ref(alert_ref)))
        if alert is not None:
            accs = list(db.scalars(select(AlertAccount.account_id).where(AlertAccount.alert_id == alert.id)))
            centers |= set(accs[:40])
            highlight_tx |= set(db.scalars(select(AlertTransaction.transaction_id)
                                           .where(AlertTransaction.alert_id == alert.id)))
            if step_from is None and step_to is None:
                step_from, step_to = alert.detected_step - 96, alert.detected_step + 48
    if not centers:
        return {"nodes": [], "edges": [], "centers": [], "truncated": False, "stats": {}}

    filters = []
    if step_from is not None:
        filters.append(Transaction.step >= step_from)
    if step_to is not None:
        filters.append(Transaction.step <= step_to)
    if min_amount:
        filters.append(Transaction.amount >= min_amount)
    if types:
        filters.append(Transaction.type.in_([t.upper() for t in types]))

    rows: dict[int, tuple] = {}
    frontier, visited = set(centers), set(centers)
    truncated = False
    for level in range(depth):
        budget = max_edges - len(rows)
        if budget <= 0:
            truncated = True
            break
        fetched = _fetch(db, frontier, filters, budget + 1)
        if len(fetched) > budget:
            truncated = True
            fetched = fetched[:budget]
        degree: dict[str, int] = defaultdict(int)
        for r in fetched:
            rows[r.id] = r
            degree[r.origin_id] += 1
            degree[r.dest_id] += 1
        nxt = set()
        for r in fetched:
            for n in (r.origin_id, r.dest_id):
                if n not in visited and degree[n] < HUB_DEGREE and not n.startswith("M"):
                    nxt.add(n)
        visited |= nxt
        frontier = set(list(nxt)[:60])
        if not frontier:
            break

    # Transactions mises en évidence (alerte) toujours incluses.
    missing = highlight_tx - set(rows)
    if missing:
        extra = db.execute(
            select(Transaction.id, Transaction.tx_ref, Transaction.step, Transaction.type,
                   Transaction.amount, Transaction.origin_id, Transaction.dest_id,
                   RiskAssessment.risk_score, RiskAssessment.risk_level)
            .outerjoin(RiskAssessment, RiskAssessment.transaction_id == Transaction.id)
            .where(Transaction.id.in_(list(missing)[:500]))).all()
        for r in extra:
            rows[r.id] = r

    # Agrégation des arcs par couple (émetteur, bénéficiaire).
    pairs: dict[tuple[str, str], dict] = {}
    node_stats: dict[str, dict] = defaultdict(lambda: {"in": 0, "out": 0, "in_amount": 0.0,
                                                       "out_amount": 0.0, "max_risk": 0.0,
                                                       "cash_role": False})
    for r in rows.values():
        e = pairs.setdefault((r.origin_id, r.dest_id), {
            "count": 0, "amount": 0.0, "max_risk": 0.0, "types": set(), "tx_refs": [],
            "first_step": r.step, "last_step": r.step, "highlight": False})
        e["count"] += 1
        e["amount"] += r.amount
        e["max_risk"] = max(e["max_risk"], r.risk_score or 0.0)
        e["types"].add(r.type)
        e["first_step"] = min(e["first_step"], r.step)
        e["last_step"] = max(e["last_step"], r.step)
        if len(e["tx_refs"]) < 10:
            e["tx_refs"].append(r.tx_ref)
        e["highlight"] |= r.id in highlight_tx
        so, sd = node_stats[r.origin_id], node_stats[r.dest_id]
        so["out"] += 1
        so["out_amount"] += r.amount
        sd["in"] += 1
        sd["in_amount"] += r.amount
        for s in (so, sd):
            s["max_risk"] = max(s["max_risk"], r.risk_score or 0.0)
        if r.type in ("CASH_IN", "CASH_OUT", "DEBIT"):
            sd["cash_role"] = True

    ids = list(node_stats)
    kinds = {a.id: a.kind for a in db.scalars(select(Account).where(Account.id.in_(ids)))}
    alerted = set(db.scalars(select(AlertAccount.account_id).where(AlertAccount.account_id.in_(ids))))
    nodes = []
    for n, s in node_stats.items():
        kind = kinds.get(n, "customer")
        if kind == "customer" and s["cash_role"] and s["out"] == 0:
            kind = "agent"
        nodes.append({"id": n, "kind": kind, "is_center": n in centers, "in_alert": n in alerted,
                      "tx_in": s["in"], "tx_out": s["out"],
                      "amount_in": round(s["in_amount"], 2), "amount_out": round(s["out_amount"], 2),
                      "max_risk": round(s["max_risk"], 2)})
    edges = [{"id": f"{o}->{d}", "source": o, "target": d, "count": e["count"],
              "amount": round(e["amount"], 2), "max_risk": round(e["max_risk"], 2),
              "types": sorted(e["types"]), "tx_refs": e["tx_refs"],
              "first_step": e["first_step"], "last_step": e["last_step"],
              "highlight": e["highlight"]}
             for (o, d), e in pairs.items()]
    return {"nodes": nodes, "edges": edges, "centers": sorted(centers), "truncated": truncated,
            "stats": {"transactions": len(rows), "nodes": len(nodes), "edges": len(edges),
                      "step_from": step_from, "step_to": step_to, "depth": depth}}
