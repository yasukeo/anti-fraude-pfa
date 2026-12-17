"""Requêtes de consultation partagées par l'API et par l'assistant conversationnel.

Centraliser ces requêtes garantit que l'assistant s'appuie exactement sur les mêmes
informations (et les mêmes règles de confidentialité) que l'interface.
"""

from __future__ import annotations

import re
import threading
from collections import defaultdict
from typing import Any, Callable

from sqlalchemy import String, and_, case, cast, func, or_, select
from sqlalchemy.orm import Session

from app.models import (
    Account,
    Alert,
    AlertAccount,
    AlertEvent,
    AlertPattern,
    AlertTransaction,
    AnalysisRun,
    Notification,
    PatternAccount,
    PatternDetection,
    PatternTransaction,
    RiskAssessment,
    Transaction,
    User,
)
from app.services.detection_types import PATTERN_LABELS
from app.services.ml.registry import get_registry
from app.services.scoring.alerts import STATUS_LABELS
from app.services.serializers import alert_dict, pattern_dict, step_to_dt, tx_dict

MAX_PAGE = 200


# ---------------------------------------------------------------- cache des agrégats
# Les agrégats sur l'ensemble des opérations (plusieurs millions de lignes avec PaySim complet)
# ne changent qu'après un import, une analyse ou l'enregistrement d'une opération évaluée.
# Ils sont donc mis en cache, avec pour clé une « version des données » lue sur les clés
# primaires (lecture instantanée) : toute modification des données invalide le cache.
_cache: dict[tuple, Any] = {}
_cache_lock = threading.Lock()


def data_version(db: Session) -> tuple:
    return (
        str(db.get_bind().url),
        db.scalar(select(func.max(Transaction.id))),
        db.scalar(select(func.max(RiskAssessment.id))),
        db.scalar(select(func.max(AnalysisRun.id)).where(AnalysisRun.status == "completed")),
    )


def cached(db: Session, key: tuple, compute: Callable[[], Any]) -> Any:
    version = data_version(db)
    full_key = (version, *key)
    with _cache_lock:
        if full_key in _cache:
            return _cache[full_key]
    value = compute()
    with _cache_lock:
        for k in [k for k in _cache if k[0][0] == version[0] and k[0] != version]:
            del _cache[k]          # versions périmées de la même base
        _cache[full_key] = value
    return value


# ---------------------------------------------------------------- confidentialité
def mask_email(email: str | None) -> str | None:
    if not email or "@" not in email:
        return email
    user, dom = email.split("@", 1)
    return f"{user[:2]}***@{dom}"


def mask_phone(phone: str | None) -> str | None:
    if not phone or len(phone) < 8:
        return phone
    return phone[:5] + "*" * (len(phone) - 9) + phone[-4:]


# --------------------------------------------------------------------- transactions
SORTS = {
    "step": Transaction.step,
    "amount": Transaction.amount,
    "risk": RiskAssessment.risk_score,
    "type": Transaction.type,
}


def search_transactions(db: Session, *, q: str | None = None, account: str | None = None,
                        type: str | None = None, risk_level: str | None = None,
                        min_amount: float | None = None, max_amount: float | None = None,
                        step_from: int | None = None, step_to: int | None = None,
                        is_fraud: int | None = None, sort: str = "step", order: str = "desc",
                        page: int = 1, page_size: int = 50) -> dict:
    page_size = max(1, min(page_size, MAX_PAGE))
    page = max(1, page)
    conds = []
    if q:
        q = q.strip()
        conds.append(or_(Transaction.tx_ref == q, Transaction.tx_ref.like(f"{q}%"),
                         Transaction.origin_id == q, Transaction.dest_id == q))
    if account:
        conds.append(or_(Transaction.origin_id == account, Transaction.dest_id == account))
    if type:
        conds.append(Transaction.type == type.upper())
    if risk_level:
        levels = [lv.strip() for lv in risk_level.split(",") if lv.strip()]
        conds.append(RiskAssessment.risk_level.in_(levels))
    if min_amount is not None:
        conds.append(Transaction.amount >= min_amount)
    if max_amount is not None:
        conds.append(Transaction.amount <= max_amount)
    if step_from is not None:
        conds.append(Transaction.step >= step_from)
    if step_to is not None:
        conds.append(Transaction.step <= step_to)
    if is_fraud is not None:
        conds.append(Transaction.is_fraud == is_fraud)
    base = select(Transaction).outerjoin(RiskAssessment, RiskAssessment.transaction_id == Transaction.id)
    if conds:
        base = base.where(and_(*conds))
    total = db.scalar(select(func.count()).select_from(base.with_only_columns(Transaction.id).subquery()))
    col = SORTS.get(sort, Transaction.step)
    ordering = col.desc().nulls_last() if order == "desc" else col.asc().nulls_first()
    rows = db.scalars(base.order_by(ordering, Transaction.id.desc())
                      .offset((page - 1) * page_size).limit(page_size)).unique()
    return {"items": [tx_dict(t) for t in rows], "total": int(total or 0), "page": page,
            "page_size": page_size}


def patterns_for_transactions(db: Session, tx_ids: list[int]) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = defaultdict(list)
    if not tx_ids:
        return out
    rows = db.execute(
        select(PatternTransaction.transaction_id, PatternDetection)
        .join(PatternDetection, PatternDetection.id == PatternTransaction.pattern_id)
        .where(PatternTransaction.transaction_id.in_(tx_ids)))
    for tid, p in rows:
        out[tid].append(pattern_dict(p))
    return out


def transaction_detail(db: Session, ref: str) -> dict | None:
    tx = db.scalar(select(Transaction).where(Transaction.tx_ref == ref))
    if tx is None:
        return None
    d = tx_dict(tx, full=True)
    d["patterns"] = sorted(patterns_for_transactions(db, [tx.id]).get(tx.id, []),
                           key=lambda p: -p["severity"])
    d["alerts"] = [
        {"alert_ref": a.alert_ref, "status": a.status, "status_label": STATUS_LABELS[a.status],
         "risk_level": a.risk_level, "risk_score": a.risk_score, "title": a.title, "role": role}
        for a, role in db.execute(
            select(Alert, AlertTransaction.role).join(AlertTransaction, AlertTransaction.alert_id == Alert.id)
            .where(AlertTransaction.transaction_id == tx.id))
    ]
    accounts = {a.id: a for a in db.scalars(select(Account).where(Account.id.in_([tx.origin_id, tx.dest_id])))}
    d["origin_account"] = account_brief(accounts.get(tx.origin_id))
    d["dest_account"] = account_brief(accounts.get(tx.dest_id))
    return d


# -------------------------------------------------------------------------- comptes
def account_brief(a: Account | None) -> dict | None:
    if a is None:
        return None
    return {"id": a.id, "kind": a.kind, "holder_name": a.holder_name,
            "email": mask_email(a.email), "phone": mask_phone(a.phone),
            "first_step": a.first_step, "last_step": a.last_step}


def account_summary(db: Session, account_id: str, step_from: int | None = None,
                    step_to: int | None = None) -> dict | None:
    acc = db.get(Account, account_id)
    if acc is None:
        return None
    conds = [or_(Transaction.origin_id == account_id, Transaction.dest_id == account_id)]
    if step_from is not None:
        conds.append(Transaction.step >= step_from)
    if step_to is not None:
        conds.append(Transaction.step <= step_to)
    txs = list(db.scalars(select(Transaction).where(*conds).order_by(Transaction.step, Transaction.id)).unique())
    out_tx = [t for t in txs if t.origin_id == account_id]
    in_tx = [t for t in txs if t.dest_id == account_id]

    def counterparties(items, attr):
        agg: dict[str, dict] = {}
        for t in items:
            k = getattr(t, attr)
            e = agg.setdefault(k, {"account": k, "count": 0, "amount": 0.0, "max_risk": 0.0})
            e["count"] += 1
            e["amount"] += t.amount
            if t.assessment:
                e["max_risk"] = max(e["max_risk"], t.assessment.risk_score)
        return sorted(agg.values(), key=lambda e: (-e["amount"]))[:15]

    levels = defaultdict(int)
    for t in txs:
        if t.assessment:
            levels[t.assessment.risk_level] += 1
    daily: dict[int, dict] = {}
    for t in txs:
        day = t.step // 24
        e = daily.setdefault(day, {"day": day, "date": step_to_dt(day * 24).date().isoformat(),
                                   "out_count": 0, "out_amount": 0.0, "in_count": 0,
                                   "in_amount": 0.0, "high_risk": 0})
        if t.origin_id == account_id:
            e["out_count"] += 1
            e["out_amount"] += t.amount
        else:
            e["in_count"] += 1
            e["in_amount"] += t.amount
        if t.assessment and t.assessment.risk_level == "high":
            e["high_risk"] += 1
    pats = db.scalars(
        select(PatternDetection).join(PatternAccount, PatternAccount.pattern_id == PatternDetection.id)
        .where(PatternAccount.account_id == account_id).order_by(PatternDetection.severity.desc()).limit(50))
    alerts = db.scalars(
        select(Alert).join(AlertAccount, AlertAccount.alert_id == Alert.id)
        .where(AlertAccount.account_id == account_id).order_by(Alert.risk_score.desc()).limit(30))
    risky = sorted([t for t in txs if t.assessment and t.assessment.risk_level != "low"],
                   key=lambda t: -t.assessment.risk_score)[:20]
    return {
        "account": account_brief(acc),
        "period": {"step_from": step_from, "step_to": step_to},
        "totals": {
            "transactions": len(txs),
            "out_count": len(out_tx), "out_amount": round(sum(t.amount for t in out_tx), 2),
            "in_count": len(in_tx), "in_amount": round(sum(t.amount for t in in_tx), 2),
            "distinct_beneficiaries": len({t.dest_id for t in out_tx}),
            "distinct_senders": len({t.origin_id for t in in_tx}),
            "first_step": txs[0].step if txs else None, "last_step": txs[-1].step if txs else None,
        },
        "risk_levels": dict(levels),
        "top_beneficiaries": counterparties(out_tx, "dest_id"),
        "top_senders": counterparties(in_tx, "origin_id"),
        "daily": [daily[k] for k in sorted(daily)],
        "patterns": [pattern_dict(p) for p in pats],
        "alerts": [alert_dict(a) for a in alerts],
        "risky_transactions": [tx_dict(t) for t in risky],
    }


# --------------------------------------------------------------------------- motifs
def list_patterns(db: Session, *, pattern_type: str | None = None, category: str | None = None,
                  min_severity: float | None = None, account: str | None = None,
                  step_from: int | None = None, step_to: int | None = None,
                  page: int = 1, page_size: int = 50) -> dict:
    page_size = max(1, min(page_size, MAX_PAGE))
    q = select(PatternDetection)
    if account:
        q = q.join(PatternAccount, PatternAccount.pattern_id == PatternDetection.id).where(
            PatternAccount.account_id == account)
    if pattern_type:
        q = q.where(PatternDetection.pattern_type.in_(pattern_type.split(",")))
    if category:
        q = q.where(PatternDetection.category == category)
    if min_severity is not None:
        q = q.where(PatternDetection.severity >= min_severity)
    if step_from is not None:
        q = q.where(PatternDetection.step_end >= step_from)
    if step_to is not None:
        q = q.where(PatternDetection.step_start <= step_to)
    total = db.scalar(select(func.count()).select_from(q.with_only_columns(PatternDetection.id).subquery()))
    rows = db.scalars(q.order_by(PatternDetection.severity.desc(), PatternDetection.step_end.desc())
                      .offset((max(page, 1) - 1) * page_size).limit(page_size))
    counts = dict(db.execute(select(PatternDetection.pattern_type, func.count())
                             .group_by(PatternDetection.pattern_type)).all())
    return {"items": [pattern_dict(p) for p in rows], "total": int(total or 0), "page": page,
            "page_size": page_size,
            "counts": {k: {"label": PATTERN_LABELS.get(k, k), "count": v} for k, v in counts.items()}}


def pattern_detail(db: Session, pattern_id: int) -> dict | None:
    p = db.get(PatternDetection, pattern_id)
    if p is None:
        return None
    d = pattern_dict(p)
    txs = db.scalars(select(Transaction).join(PatternTransaction, PatternTransaction.transaction_id == Transaction.id)
                     .where(PatternTransaction.pattern_id == p.id).order_by(Transaction.step, Transaction.id)
                     .limit(300)).unique()
    d["transactions"] = [tx_dict(t) for t in txs]
    return d


# --------------------------------------------------------------------------- alertes
def list_alerts(db: Session, *, status: str | None = None, risk_level: str | None = None,
                pattern_type: str | None = None, q: str | None = None, account: str | None = None,
                step_from: int | None = None, step_to: int | None = None, sort: str = "risk",
                page: int = 1, page_size: int = 50) -> dict:
    page_size = max(1, min(page_size, MAX_PAGE))
    query = select(Alert)
    if status:
        query = query.where(Alert.status.in_(status.split(",")))
    if risk_level:
        query = query.where(Alert.risk_level.in_(risk_level.split(",")))
    if pattern_type:
        query = query.where(cast(Alert.pattern_types, String).like(f'%"{pattern_type}"%'))
    if account:
        query = query.join(AlertAccount, AlertAccount.alert_id == Alert.id).where(AlertAccount.account_id == account)
    if q:
        query = query.where(or_(Alert.alert_ref == q.strip().upper(), Alert.title.ilike(f"%{q.strip()}%")))
    if step_from is not None:
        query = query.where(Alert.detected_step >= step_from)
    if step_to is not None:
        query = query.where(Alert.detected_step <= step_to)
    total = db.scalar(select(func.count()).select_from(query.with_only_columns(Alert.id).subquery()))
    order = {"risk": (Alert.risk_score.desc(), Alert.id.desc()),
             "recent": (Alert.detected_step.desc(), Alert.id.desc()),
             "updated": (Alert.updated_at.desc(),)}.get(sort, (Alert.risk_score.desc(),))
    rows = list(db.scalars(query.order_by(*order).offset((max(page, 1) - 1) * page_size).limit(page_size)))
    users = {u.id: u.username for u in db.scalars(select(User))}
    return {"items": [alert_dict(a, users.get(a.assigned_to_id)) for a in rows],
            "total": int(total or 0), "page": page, "page_size": page_size}


def normalize_alert_ref(ref: str) -> str:
    """« alt-12 », « ALT12 », « ALT-000012 » -> « ALT-000012 »."""
    m = re.fullmatch(r"\s*ALT-?(\d{1,9})\s*", ref, flags=re.I)
    return f"ALT-{int(m.group(1)):06d}" if m else ref.strip().upper()


def alert_detail(db: Session, ref: str) -> dict | None:
    a = db.scalar(select(Alert).where(Alert.alert_ref == normalize_alert_ref(ref)))
    if a is None:
        return None
    users = {u.id: u.username for u in db.scalars(select(User))}
    d = alert_dict(a, users.get(a.assigned_to_id))
    rows = db.execute(
        select(Transaction, AlertTransaction.role).join(AlertTransaction, AlertTransaction.transaction_id == Transaction.id)
        .where(AlertTransaction.alert_id == a.id).order_by(Transaction.step, Transaction.id)).unique()
    d["transactions"] = [tx_dict(t) | {"role": role} for t, role in rows]
    acc_ids = list(db.scalars(select(AlertAccount.account_id).where(AlertAccount.alert_id == a.id)))
    d["accounts"] = [account_brief(x) for x in db.scalars(select(Account).where(Account.id.in_(acc_ids)))]
    d["patterns"] = [pattern_dict(p) for p in db.scalars(
        select(PatternDetection).join(AlertPattern, AlertPattern.pattern_id == PatternDetection.id)
        .where(AlertPattern.alert_id == a.id).order_by(PatternDetection.severity.desc()))]
    d["events"] = [
        {"id": e.id, "created_at": e.created_at.isoformat(timespec="seconds"), "username": e.username,
         "event_type": e.event_type, "from_status": e.from_status, "to_status": e.to_status,
         "comment": e.comment}
        for e in db.scalars(select(AlertEvent).where(AlertEvent.alert_id == a.id).order_by(AlertEvent.id))
    ]
    d["notifications"] = [notification_dict(n) for n in db.scalars(
        select(Notification).where(Notification.alert_id == a.id).order_by(Notification.id))]
    return d


def notification_dict(n: Notification) -> dict:
    return {"id": n.id, "alert_id": n.alert_id, "account_id": n.account_id, "channel": n.channel,
            "recipient": mask_email(n.recipient) if n.channel == "email" else mask_phone(n.recipient),
            "subject": n.subject, "body": n.body, "status": n.status, "error": n.error,
            "created_at": n.created_at.isoformat(timespec="seconds"),
            "sent_at": n.sent_at.isoformat(timespec="seconds") if n.sent_at else None}


def alerts_summary(db: Session, *, risk_level: str | None = None, status: str | None = None,
                   step_from: int | None = None, step_to: int | None = None, top: int = 10) -> dict:
    conds = []
    if risk_level:
        conds.append(Alert.risk_level.in_(risk_level.split(",")))
    if status:
        conds.append(Alert.status.in_(status.split(",")))
    if step_from is not None:
        conds.append(Alert.detected_step >= step_from)
    if step_to is not None:
        conds.append(Alert.detected_step <= step_to)
    alerts = list(db.scalars(select(Alert).where(*conds)))
    by_status, by_level, by_pattern = defaultdict(int), defaultdict(int), defaultdict(int)
    for a in alerts:
        by_status[a.status] += 1
        by_level[a.risk_level] += 1
        for t in a.pattern_types or []:
            by_pattern[PATTERN_LABELS.get(t, t)] += 1
        if not a.pattern_types:
            by_pattern["Transaction isolée"] += 1
    top_alerts = sorted(alerts, key=lambda a: -a.risk_score)[:top]
    return {
        "filters": {"risk_level": risk_level, "status": status, "step_from": step_from,
                    "step_to": step_to,
                    "period": [step_to_dt(step_from).isoformat(timespec="minutes") if step_from is not None else None,
                               step_to_dt(step_to).isoformat(timespec="minutes") if step_to is not None else None]},
        "count": len(alerts),
        "total_amount": round(sum(a.total_amount for a in alerts), 2),
        "by_status": {STATUS_LABELS.get(k, k): v for k, v in by_status.items()},
        "status_counts": dict(by_status),
        "by_level": dict(by_level),
        "by_pattern": dict(sorted(by_pattern.items(), key=lambda kv: -kv[1])),
        "top_alerts": [{"alert_ref": a.alert_ref, "title": a.title, "risk_score": a.risk_score,
                        "status": STATUS_LABELS.get(a.status, a.status),
                        "detected_at": step_to_dt(a.detected_step).isoformat(timespec="minutes"),
                        "total_amount": a.total_amount} for a in top_alerts],
    }


# ----------------------------------------------------------------- vue d'ensemble
def dataset_overview(db: Session) -> dict:
    def counts() -> tuple:
        n_, smin_, smax_ = db.execute(select(func.count(Transaction.id), func.min(Transaction.step),
                                             func.max(Transaction.step))).one()
        return n_, smin_, smax_, int(db.scalar(select(func.count(Account.id))) or 0)

    n, smin, smax, n_accounts = cached(db, ("overview",), counts)
    last_run = db.scalar(select(AnalysisRun).where(AnalysisRun.status == "completed")
                         .order_by(AnalysisRun.id.desc()))
    reg = get_registry()
    active = reg.active_version()
    report = reg.report(active) if active else None
    return {
        "transactions": int(n or 0),
        "accounts": n_accounts,
        "first_step": smin, "last_step": smax,
        "first_datetime": step_to_dt(smin).isoformat(timespec="minutes") if smin is not None else None,
        "last_datetime": step_to_dt(smax).isoformat(timespec="minutes") if smax is not None else None,
        "time_unit": "1 pas (step) = 1 heure ; « maintenant » = dernier pas disponible",
        "last_analysis": None if last_run is None else {
            "id": last_run.id, "finished_at": last_run.finished_at.isoformat(timespec="seconds")
            if last_run.finished_at else None, "as_of_step": last_run.as_of_step,
            "stats": last_run.stats},
        "model": None if report is None else {
            "version": active, "selected_model": report["selected_model"],
            "threshold": report["threshold"],
            "test_metrics": next((c["test"] for c in report["comparison"]
                                  if c["name"] == report["selected_model"]), None)},
        "alerts": int(db.scalar(select(func.count(Alert.id))) or 0),
    }


# ------------------------------------------------------------------ analyse temporelle
def temporal_series(db: Session, step_from: int | None, step_to: int | None,
                    bucket: int = 1, account: str | None = None) -> list[dict]:
    """Série temporelle agrégée par tranches de `bucket` heures."""
    b = Transaction.step // bucket if bucket > 1 else Transaction.step
    high = case((RiskAssessment.risk_level == "high", 1), else_=0)
    med = case((RiskAssessment.risk_level == "medium", 1), else_=0)
    q = (select(b.label("b"), func.count(Transaction.id), func.sum(Transaction.amount),
                func.sum(high), func.sum(med), func.sum(case((Transaction.type == "TRANSFER", 1), else_=0)))
         .outerjoin(RiskAssessment, RiskAssessment.transaction_id == Transaction.id))
    if step_from is not None:
        q = q.where(Transaction.step >= step_from)
    if step_to is not None:
        q = q.where(Transaction.step <= step_to)
    if account:
        q = q.where(or_(Transaction.origin_id == account, Transaction.dest_id == account))
    rows = db.execute(q.group_by("b").order_by("b")).all()
    alerts_q = select((Alert.detected_step // bucket if bucket > 1 else Alert.detected_step).label("b"),
                      func.count(Alert.id)).group_by("b")
    alert_counts = dict(db.execute(alerts_q).all())
    return [{
        "bucket": int(r[0]), "step": int(r[0]) * bucket,
        "datetime": step_to_dt(int(r[0]) * bucket).isoformat(timespec="minutes"),
        "transactions": int(r[1]), "amount": round(float(r[2] or 0), 2),
        "high_risk": int(r[3] or 0), "medium_risk": int(r[4] or 0), "transfers": int(r[5] or 0),
        "alerts": int(alert_counts.get(r[0], 0)),
    } for r in rows]


def unusual_activity(db: Session, hours: int = 24, end_step: int | None = None,
                     min_count: int = 3, limit: int = 20, tx_type: str | None = "TRANSFER") -> dict:
    """Comptes dont le nombre d'opérations émises sur les `hours` dernières heures est
    inhabituel par rapport à leur moyenne sur les 7 jours précédents (F10.3)."""
    if end_step is None:
        end_step = db.scalar(select(func.max(Transaction.step))) or 0
    start = end_step - hours + 1
    base_start = start - 168
    recent = case((Transaction.step >= start, 1), else_=0)
    recent_amt = case((Transaction.step >= start, Transaction.amount), else_=0.0)
    q = (select(Transaction.origin_id, func.sum(recent), func.count(Transaction.id) - func.sum(recent),
                func.sum(recent_amt), func.count(func.distinct(Transaction.dest_id)))
         .where(Transaction.step >= base_start, Transaction.step <= end_step))
    if tx_type:
        q = q.where(Transaction.type == tx_type)
    rows = db.execute(q.group_by(Transaction.origin_id).having(func.sum(recent) >= min_count)).all()
    items = []
    for acc, n_recent, n_base, amt, n_dest in rows:
        expected = (n_base / 168.0) * hours
        ratio = n_recent / max(expected, 0.5)
        items.append({"account": acc, "recent_count": int(n_recent),
                      "expected_count": round(expected, 2), "ratio": round(ratio, 2),
                      "recent_amount": round(float(amt or 0), 2), "distinct_beneficiaries_7d": int(n_dest)})
    items.sort(key=lambda x: (-x["ratio"], -x["recent_count"]))
    pats = db.scalars(select(PatternDetection).where(
        PatternDetection.category == "temporal", PatternDetection.step_end >= start,
        PatternDetection.step_start <= end_step).order_by(PatternDetection.severity.desc()).limit(limit))
    return {
        "window": {"hours": hours, "start_step": start, "end_step": end_step,
                   "start": step_to_dt(start).isoformat(timespec="minutes"),
                   "end": step_to_dt(end_step).isoformat(timespec="minutes"),
                   "baseline": "moyenne des 7 jours (168 h) précédant la fenêtre",
                   "ratio_rule": "rapport = opérations observées / max(opérations attendues, 0,5) ; "
                                 "un attendu de 0 signifie aucune opération de ce type la semaine précédente",
                   "transaction_type": tx_type or "tous"},
        "accounts": items[:limit],
        "detected_temporal_patterns": [pattern_dict(p) for p in pats],
    }


# ------------------------------------------------------------------- tableau de bord
def _dashboard_transactions(db: Session, step_from: int | None, step_to: int | None) -> dict:
    """Agrégats coûteux du tableau de bord (parcours de toutes les opérations)."""
    conds = []
    if step_from is not None:
        conds.append(Transaction.step >= step_from)
    if step_to is not None:
        conds.append(Transaction.step <= step_to)
    n_tx, total_amount = db.execute(
        select(func.count(Transaction.id), func.sum(Transaction.amount)).where(*conds)).one()
    lvl_rows = db.execute(
        select(RiskAssessment.risk_level, func.count(), func.sum(Transaction.amount))
        .join(Transaction, Transaction.id == RiskAssessment.transaction_id).where(*conds)
        .group_by(RiskAssessment.risk_level)).all()
    levels = {r[0]: {"count": int(r[1]), "amount": round(float(r[2] or 0), 2)} for r in lvl_rows}
    high = case((RiskAssessment.risk_level == "high", 1), else_=0)
    by_type = [
        {"type": t, "count": int(c), "amount": round(float(s or 0), 2), "high_risk": int(h or 0)}
        for t, c, s, h in db.execute(
            select(Transaction.type, func.count(Transaction.id), func.sum(Transaction.amount), func.sum(high))
            .outerjoin(RiskAssessment, RiskAssessment.transaction_id == Transaction.id)
            .where(*conds).group_by(Transaction.type)).all()
    ]
    span = db.execute(select(func.min(Transaction.step), func.max(Transaction.step))).one()
    s_from = step_from if step_from is not None else span[0]
    s_to = step_to if step_to is not None else span[1]
    bucket = 24 if s_from is not None and s_to is not None and s_to - s_from > 72 else 1
    return {"n_tx": n_tx, "total_amount": total_amount, "levels": levels, "by_type": by_type,
            "s_from": s_from, "s_to": s_to, "bucket": bucket,
            "series": temporal_series(db, s_from, s_to, bucket=bucket)}


def dashboard(db: Session, step_from: int | None = None, step_to: int | None = None) -> dict:
    h = cached(db, ("dashboard", step_from, step_to),
               lambda: _dashboard_transactions(db, step_from, step_to))
    n_tx, total_amount, levels, by_type = h["n_tx"], h["total_amount"], h["levels"], h["by_type"]
    s_from, s_to, bucket = h["s_from"], h["s_to"], h["bucket"]
    analyzed = sum(v["count"] for v in levels.values())
    a_conds = []
    if step_from is not None:
        a_conds.append(Alert.detected_step >= step_from)
    if step_to is not None:
        a_conds.append(Alert.detected_step <= step_to)
    alert_status = dict(db.execute(select(Alert.status, func.count()).where(*a_conds).group_by(Alert.status)).all())
    alert_level = dict(db.execute(select(Alert.risk_level, func.count()).where(*a_conds).group_by(Alert.risk_level)).all())
    daily_alerts = [
        {"day": int(d), "date": step_to_dt(int(d) * 24).date().isoformat(), "alerts": int(c)}
        for d, c in db.execute(select((Alert.detected_step // 24).label("d"), func.count())
                               .where(*a_conds).group_by("d").order_by("d")).all()
    ]
    p_conds = []
    if step_from is not None:
        p_conds.append(PatternDetection.step_end >= step_from)
    if step_to is not None:
        p_conds.append(PatternDetection.step_start <= step_to)
    patterns = [
        {"pattern_type": t, "label": PATTERN_LABELS.get(t, t), "count": int(c),
         "high_severity": int(h or 0)}
        for t, c, h in db.execute(
            select(PatternDetection.pattern_type, func.count(),
                   func.sum(case((PatternDetection.severity >= 0.7, 1), else_=0)))
            .where(*p_conds).group_by(PatternDetection.pattern_type)).all()
    ]
    notif = dict(db.execute(select(Notification.status, func.count()).group_by(Notification.status)).all())
    return {
        "period": {"step_from": s_from, "step_to": s_to,
                   "from": step_to_dt(s_from).isoformat(timespec="minutes") if s_from is not None else None,
                   "to": step_to_dt(s_to).isoformat(timespec="minutes") if s_to is not None else None,
                   "bucket_hours": bucket},
        "kpis": {
            "transactions": int(n_tx or 0),
            "total_amount": round(float(total_amount or 0), 2),
            "analyzed": analyzed,
            "suspicious": levels.get("high", {}).get("count", 0),
            "moderate": levels.get("medium", {}).get("count", 0),
            "suspicious_amount": levels.get("high", {}).get("amount", 0.0),
            "alerts_total": int(sum(alert_status.values())),
            "alerts_pending": int(alert_status.get("new", 0) + alert_status.get("in_progress", 0)),
            "notifications_sent": int(notif.get("sent", 0)),
        },
        "risk_levels": levels,
        "alerts_by_status": {k: {"label": STATUS_LABELS.get(k, k), "count": int(v)} for k, v in alert_status.items()},
        "alerts_by_level": {k: int(v) for k, v in alert_level.items()},
        "alerts_daily": daily_alerts,
        "by_type": sorted(by_type, key=lambda x: -x["count"]),
        "patterns": sorted(patterns, key=lambda x: -x["count"]),
        "series": h["series"],
        "overview": dataset_overview(db),
    }
