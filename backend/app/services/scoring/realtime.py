"""Évaluation à la demande d'une transaction soumise (scénario 2).

Les variables de la transaction soumise sont calculées à partir de l'historique des
deux comptes concernés (strictement antérieur), exactement comme lors de l'analyse en
lot. Le contexte relationnel et temporel provient :
* des motifs déjà détectés impliquant ces comptes (fenêtre récente) ;
* des motifs que la transaction soumise compléterait (détection locale).
"""

from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Account, PatternAccount, PatternDetection, RiskAssessment, Transaction
from app.services.app_settings import get_section, graph_params, temporal_params
from app.services.data.importer import fictitious_contact
from app.services.detection_types import PATTERN_CATEGORY, PATTERN_LABELS
from app.services.features.builder import build_features
from app.services.graph.patterns import detect_graph_patterns
from app.services.ml.registry import get_registry
from app.services.notifications.service import notify_alert
from app.services.pipeline import load_transactions, rule_fallback
from app.services.scoring import alerts as alert_svc
from app.services.scoring.risk import (
    LEVEL_LABELS,
    anomaly_component,
    build_reasons,
    combine,
    ml_component,
    risk_level,
)
from app.services.serializers import step_to_dt
from app.services.temporal.anomalies import detect_temporal_patterns

CONTEXT_WINDOW = 72


def score_transaction(db: Session, payload: dict, persist: bool = False) -> dict:
    origin, dest = payload["origin"].strip(), payload["dest"].strip()
    max_step = db.scalar(select(func.max(Transaction.step))) or 0
    step = int(payload.get("step") or max_step + 1)
    hist = load_transactions(db, max_step=step, accounts=[origin, dest])
    new = {
        "tx_id": -1, "tx_ref": "SOUMISE", "step": step, "type": payload["type"],
        "amount": float(payload["amount"]), "origin": origin, "dest": dest,
        "oldbalance_org": payload.get("oldbalance_org"), "newbalance_orig": None,
        "oldbalance_dest": payload.get("oldbalance_dest"), "newbalance_dest": None,
        "is_fraud": None,
    }
    frame = pd.concat([hist, pd.DataFrame([new])], ignore_index=True)
    frame = frame.sort_values(["step"], kind="stable").reset_index(drop=True)
    for c in ("oldbalance_org", "oldbalance_dest", "newbalance_orig", "newbalance_dest", "amount"):
        frame[c] = pd.to_numeric(frame[c], errors="coerce")
    X = build_features(frame)
    i = int(frame.index[frame["tx_id"] == -1][0])
    xi = X.iloc[[i]]

    cfg = get_section(db, "scoring")
    model = get_registry().load()
    if model is not None:
        p = float(model.predict_proba(xi)[0])
        m = float(ml_component(np.array([p]), model.threshold)[0])
        a_pct = float(model.anomaly_percentile(xi)[0])
        contributions = model.contributions(xi)[0]
    else:
        p, a_pct, contributions = None, 0.0, []
        m = float(rule_fallback(xi)[0])
    a = float(anomaly_component(np.array([a_pct]), cfg["anomaly_floor"])[0])

    # Contexte : motifs récents impliquant les comptes + motifs complétés localement.
    patterns: list[dict] = []
    ctx = db.scalars(
        select(PatternDetection).join(PatternAccount, PatternAccount.pattern_id == PatternDetection.id)
        .where(PatternAccount.account_id.in_([origin, dest]),
               PatternDetection.step_end >= step - CONTEXT_WINDOW,
               PatternDetection.step_start <= step)
        .distinct())
    for pd_row in ctx:
        patterns.append({
            "id": pd_row.id, "pattern_type": pd_row.pattern_type, "category": pd_row.category,
            "label": PATTERN_LABELS[pd_row.pattern_type], "severity": pd_row.severity,
            "main_account": pd_row.main_account, "accounts": pd_row.accounts,
            "description": "(contexte récent du compte) " + pd_row.description,
        })
    local = frame[frame["step"] >= step - CONTEXT_WINDOW]
    for d in detect_graph_patterns(local, graph_params(db)) + detect_temporal_patterns(local, temporal_params(db)):
        if -1 in d.tx_ids:
            info = d.to_dict()
            info["description"] = "(complété par cette opération) " + d.description
            patterns.append(info)
    g = max([pt["severity"] for pt in patterns if PATTERN_CATEGORY[pt["pattern_type"]] == "graph"], default=0.0)
    t = max([pt["severity"] for pt in patterns if PATTERN_CATEGORY[pt["pattern_type"]] == "temporal"], default=0.0)

    score = float(combine(np.array([m]), np.array([g]), np.array([t]), np.array([a]), cfg)[0])
    level = str(risk_level(score, cfg))
    reasons = build_reasons(p=p, threshold=None if model is None else model.threshold, m=m,
                            contributions=contributions, patterns=patterns, a_pct=a_pct, a=a)
    result = {
        "step": step,
        "occurred_at": step_to_dt(step).isoformat(timespec="minutes"),
        "risk_score": round(score, 2),
        "risk_level": level,
        "risk_level_label": LEVEL_LABELS[level],
        "ml_probability": None if p is None else round(p, 6),
        "ml_component": round(m, 4),
        "graph_score": round(g, 4),
        "temporal_score": round(t, 4),
        "anomaly_score": round(a_pct, 4),
        "model_version": None if model is None else model.version,
        "decision_threshold": None if model is None else model.threshold,
        "reasons": reasons,
        "contributions": contributions,
        "history_used": int(len(hist)),
        "persisted": False,
    }
    if persist:
        result.update(_persist(db, new, result, patterns))
    return result


def _persist(db: Session, new: dict, result: dict, patterns: list[dict]) -> dict:
    for acc_id in (new["origin"], new["dest"]):
        if db.get(Account, acc_id) is None:
            merchant = acc_id.startswith("M")
            name, email, phone = fictitious_contact(acc_id)
            db.add(Account(id=acc_id, kind="merchant" if merchant else "customer",
                           holder_name=None if merchant else name,
                           email=None if merchant else email, phone=None if merchant else phone,
                           first_step=new["step"], last_step=new["step"]))
    ref = "TXS" + datetime.now().strftime("%Y%m%d%H%M%S%f")
    tx = Transaction(tx_ref=ref, step=new["step"], occurred_at=step_to_dt(new["step"]),
                     type=new["type"], amount=new["amount"], origin_id=new["origin"],
                     dest_id=new["dest"], oldbalance_org=new["oldbalance_org"],
                     oldbalance_dest=new["oldbalance_dest"])
    db.add(tx)
    db.flush()
    db.add(RiskAssessment(
        transaction_id=tx.id, model_version=result["model_version"],
        ml_probability=result["ml_probability"], ml_component=result["ml_component"],
        graph_score=result["graph_score"], temporal_score=result["temporal_score"],
        anomaly_score=result["anomaly_score"], risk_score=result["risk_score"],
        risk_level=result["risk_level"], reasons=result["reasons"],
        contributions=result["contributions"], as_of_step=new["step"]))
    out = {"persisted": True, "tx_ref": ref, "alert_ref": None, "notifications": 0}
    alert_cfg = get_section(db, "alerts")
    trigger = result["risk_level"] == "high" or (
        alert_cfg["min_level"] == "medium" and result["risk_level"] == "medium")
    if trigger:
        primary = [{"id": tx.id, "tx_ref": ref, "step": tx.step, "amount": tx.amount,
                    "type": tx.type, "origin": tx.origin_id, "dest": tx.dest_id,
                    "risk_score": result["risk_score"], "reasons": result["reasons"]}]
        pats = [p | {"main_account": p.get("main_account", new["dest"]),
                     "accounts": p.get("accounts", [])} for p in patterns if p.get("id")]
        alert = alert_svc.create_alert(db, run_id=None, primary=primary, patterns=pats,
                                       related_tx_ids=[], seq=alert_svc.next_alert_ref(db))
        db.flush()
        out["alert_ref"] = alert.alert_ref
        out["notifications"] = len(notify_alert(db, alert, [tx]))
    db.commit()
    return out
