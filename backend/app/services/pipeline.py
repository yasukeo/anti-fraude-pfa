"""Chaîne d'analyse complète (scénarios 1, 2, 5 et 9 du cahier des charges).

    transactions ≤ as_of_step
      → variables causales (T, Tm, R)
      → modèle IA (probabilité + contributions) et détecteur d'anomalies
      → motifs de graphe et motifs temporels
      → score de risque combiné et niveau
      → alertes (regroupées par comportement) → notifications clients

``as_of_step`` représente « l'instant présent » de l'analyse : seules les transactions
connues à cet instant sont utilisées, ce qui permet aussi de rejouer l'historique pas
à pas (simulation du temps réel).
"""

from __future__ import annotations

import time
import traceback
from collections import defaultdict
from datetime import datetime

import numpy as np
import pandas as pd
from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.models import (
    AlertPattern,
    AnalysisRun,
    PatternAccount,
    PatternDetection,
    PatternTransaction,
    RiskAssessment,
    Transaction,
)
from app.services.app_settings import get_section, graph_params, temporal_params
from app.services.detection_types import Detection
from app.services.features.builder import build_features
from app.services.graph.patterns import detect_graph_patterns
from app.services.ml.registry import FraudModel, get_registry
from app.services.notifications.service import notify_alert
from app.services.scoring import alerts as alert_svc
from app.services.scoring.risk import (
    anomaly_component,
    build_reasons,
    combine,
    ml_component,
    risk_level,
)
from app.services.temporal.anomalies import detect_temporal_patterns

TX_COLUMNS = [
    Transaction.id.label("tx_id"), Transaction.tx_ref, Transaction.step, Transaction.type,
    Transaction.amount, Transaction.origin_id.label("origin"), Transaction.dest_id.label("dest"),
    Transaction.oldbalance_org, Transaction.newbalance_orig, Transaction.oldbalance_dest,
    Transaction.newbalance_dest, Transaction.is_fraud,
]


def load_transactions(db: Session, max_step: int | None = None, min_step: int | None = None,
                      accounts: list[str] | None = None) -> pd.DataFrame:
    q = select(*TX_COLUMNS)
    if max_step is not None:
        q = q.where(Transaction.step <= max_step)
    if min_step is not None:
        q = q.where(Transaction.step >= min_step)
    if accounts:
        q = q.where(Transaction.origin_id.in_(accounts) | Transaction.dest_id.in_(accounts))
    q = q.order_by(Transaction.step, Transaction.id)
    df = pd.read_sql(q, db.connection())
    return df


def rule_fallback(X: pd.DataFrame) -> np.ndarray:
    """Composante de repli si aucun modèle n'est entraîné : règles métier simples."""
    hit = (((X["type_TRANSFER"] == 1) | (X["type_CASH_OUT"] == 1)) & (X["empties_account"] == 1)) | (
        (X["type_TRANSFER"] == 1) & (np.expm1(X["amount_log"]) > 200_000))
    return np.where(hit, 0.75, 0.0)


def _persist_patterns(db: Session, run_id: int, dets: list[Detection]) -> dict[str, int]:
    """Enregistre les motifs (dédoublonnés par signature). Renvoie signature -> id."""
    existing = {p.signature: p for p in db.scalars(select(PatternDetection))}
    sig_to_id: dict[str, int] = {}
    fresh: list[PatternDetection] = []
    for d in dets:
        sig = d.signature()
        if sig in sig_to_id:
            continue
        row = existing.get(sig)
        if row is None:
            row = PatternDetection(signature=sig)
            fresh.append(row)
            db.add(row)
        row.analysis_run_id = run_id
        row.pattern_type = d.pattern_type
        row.category = d.category
        row.main_account = d.main_account
        row.accounts = d.accounts
        row.tx_count = len(d.tx_ids)
        row.step_start, row.step_end = d.step_start, d.step_end
        row.total_amount = round(d.total_amount, 2)
        row.severity = round(d.severity, 4)
        row.description = d.description
        row.details = d.details
        sig_to_id[sig] = row  # type: ignore[assignment]
    db.flush()
    sig_to_id = {s: r.id for s, r in sig_to_id.items()}  # type: ignore[union-attr]
    ids = list(sig_to_id.values())
    # Associations motif <-> transactions / comptes (réécrites pour les motifs du run).
    for i in range(0, len(ids), 5000):
        chunk = ids[i:i + 5000]
        db.execute(delete(PatternTransaction).where(PatternTransaction.pattern_id.in_(chunk)))
        db.execute(delete(PatternAccount).where(PatternAccount.pattern_id.in_(chunk)))
    pt_rows, pa_rows, seen = [], [], set()
    for d in dets:
        pid = sig_to_id[d.signature()]
        if pid in seen:
            continue
        seen.add(pid)
        pt_rows += [{"pattern_id": pid, "transaction_id": t} for t in sorted(set(d.tx_ids))]
        pa_rows += [{"pattern_id": pid, "account_id": a} for a in dict.fromkeys(d.accounts)]
    for rows, model in ((pt_rows, PatternTransaction), (pa_rows, PatternAccount)):
        for i in range(0, len(rows), 20_000):
            db.execute(insert(model), rows[i:i + 20_000])
    # Nettoyage : motifs non redétectés et non rattachés à une alerte.
    alerted = set(db.scalars(select(AlertPattern.pattern_id)))
    current = set(ids)
    stale_ids = [pid for pid in db.scalars(select(PatternDetection.id))
                 if pid not in current and pid not in alerted]
    for i in range(0, len(stale_ids), 5000):
        chunk = stale_ids[i:i + 5000]
        db.execute(delete(PatternTransaction).where(PatternTransaction.pattern_id.in_(chunk)))
        db.execute(delete(PatternAccount).where(PatternAccount.pattern_id.in_(chunk)))
        db.execute(delete(PatternDetection).where(PatternDetection.id.in_(chunk)))
    return sig_to_id


def run_analysis(db: Session, run: AnalysisRun, as_of_step: int | None = None,
                 notify: bool = True, log=lambda *_: None) -> AnalysisRun:
    t0 = time.time()
    try:
        tx = load_transactions(db, max_step=as_of_step)
        if tx.empty:
            raise ValueError("Aucune transaction à analyser : importez d'abord des données.")
        as_of = int(tx["step"].max())
        run.as_of_step = as_of
        cfg = get_section(db, "scoring")
        alert_cfg = get_section(db, "alerts")
        log(f"{len(tx):,} transactions (pas <= {as_of})")

        # 1. Variables + modèle
        X = build_features(tx)
        model: FraudModel | None = get_registry().load()
        if model is not None:
            p = model.predict_proba(X)
            m = ml_component(p, model.threshold)
            a_pct = model.anomaly_percentile(X)
            run.model_version = model.version
        else:
            p, m, a_pct = None, rule_fallback(X), np.zeros(len(tx))
            run.model_version = None
        a = anomaly_component(a_pct, cfg["anomaly_floor"])

        # 2. Motifs de graphe et temporels
        dets = detect_graph_patterns(tx, graph_params(db)) + detect_temporal_patterns(tx, temporal_params(db))
        sig_to_id = _persist_patterns(db, run.id, dets)
        pos = pd.Series(np.arange(len(tx)), index=tx["tx_id"].to_numpy())
        g = np.zeros(len(tx))
        t = np.zeros(len(tx))
        tx_patterns: dict[int, list[int]] = defaultdict(list)
        pattern_info: dict[int, dict] = {}
        for d in dets:
            pid = sig_to_id[d.signature()]
            info = d.to_dict()
            info["id"] = pid
            pattern_info[pid] = info
            idx = pos.reindex(d.tx_ids).dropna().astype(int).to_numpy()
            arr = g if d.category == "graph" else t
            arr[idx] = np.maximum(arr[idx], d.severity)
            for tid in d.tx_ids:
                if pid not in tx_patterns[tid]:
                    tx_patterns[tid].append(pid)
        log(f"{len(dets)} motifs détectés")

        # 3. Score combiné
        score = combine(m, g, t, a, cfg)
        level = risk_level(score, cfg)
        notable = np.flatnonzero(level != "low")
        contribs: dict[int, list] = {}
        if model is not None and len(notable):
            for i, c in zip(notable, model.contributions(X.iloc[notable])):
                contribs[int(i)] = c

        del X  # les variables ne servent plus : libère la mémoire avant l'écriture des scores

        # Les évaluations sont écrites par lots : sur le jeu PaySim complet (6,3 M d'opérations),
        # construire toutes les lignes avant de les insérer demanderait plusieurs Go de mémoire.
        db.execute(delete(RiskAssessment).where(
            RiskAssessment.transaction_id.in_(select(Transaction.id).where(Transaction.step <= as_of))))
        tx_ids = tx["tx_id"].to_numpy()
        rows, reasons_by_tx = [], {}
        for i in range(len(tx)):
            reasons = None
            if level[i] != "low":
                tid = int(tx_ids[i])
                pats = [pattern_info[pid] for pid in tx_patterns.get(tid, [])]
                reasons = build_reasons(
                    p=None if p is None else float(p[i]),
                    threshold=None if model is None else model.threshold,
                    m=float(m[i]), contributions=contribs.get(i, []), patterns=pats,
                    a_pct=float(a_pct[i]), a=float(a[i]))
                if model is None and m[i] > 0:
                    reasons.insert(0, {"kind": "rule", "weight": 0.75,
                                       "text": "Règle métier : opération vidant le compte ou virement > 200 000."})
                reasons_by_tx[tid] = reasons
            rows.append({
                "transaction_id": int(tx_ids[i]),
                "analysis_run_id": run.id,
                "model_version": run.model_version,
                "ml_probability": None if p is None else round(float(p[i]), 6),
                "ml_component": round(float(m[i]), 4),
                "graph_score": round(float(g[i]), 4),
                "temporal_score": round(float(t[i]), 4),
                "anomaly_score": round(float(a_pct[i]), 4),
                "risk_score": float(score[i]),
                "risk_level": str(level[i]),
                "reasons": reasons,
                "contributions": contribs.get(i),
                "as_of_step": as_of,
                "created_at": datetime.now(),
            })
            if len(rows) >= 20_000:
                db.execute(insert(RiskAssessment), rows)
                rows = []
        if rows:
            db.execute(insert(RiskAssessment), rows)
        db.commit()

        # 4. Alertes
        min_level = alert_cfg["min_level"]
        alert_mask = level == "high" if min_level == "high" else level != "low"
        already = alert_svc.primary_tx_already_alerted(db)
        cand = [int(x) for x in tx_ids[alert_mask] if int(x) not in already]
        groups = alert_svc.group_transactions(cand, tx_patterns, pattern_info,
                                              alert_cfg["link_min_severity"],
                                              alert_cfg["max_group_size"])
        by_id = tx.set_index("tx_id")
        score_by_id = dict(zip(tx_ids.tolist(), score.tolist()))
        seq = alert_svc.next_alert_ref(db)
        new_alerts = []
        for grp in sorted(groups, key=lambda gr: min(by_id.loc[gr, "step"])):
            primary = []
            for tid in grp:
                r = by_id.loc[tid]
                primary.append({"id": int(tid), "tx_ref": r["tx_ref"], "step": int(r["step"]),
                                "amount": float(r["amount"]), "type": r["type"],
                                "origin": r["origin"], "dest": r["dest"],
                                "risk_score": score_by_id[tid], "reasons": reasons_by_tx.get(tid)})
            pids = {pid for tid in grp for pid in tx_patterns.get(tid, [])
                    if pattern_info[pid]["severity"] >= alert_cfg["link_min_severity"]}
            pats = [pattern_info[pid] for pid in pids]
            related = sorted({x for pid in pids for x in pattern_info[pid]["tx_ids"]})[:300]
            alert = alert_svc.create_alert(db, run_id=run.id, primary=primary, patterns=pats,
                                           related_tx_ids=related, seq=seq)
            seq += 1
            new_alerts.append(alert)
        db.flush()
        n_notif = 0
        if notify:
            for alert in new_alerts:
                n_notif += len(notify_alert(db, alert, alert_svc.alert_primary_transactions(db, alert.id)))
        db.commit()

        run.stats = {
            "transactions": int(len(tx)),
            "as_of_step": as_of,
            "levels": {k: int((level == k).sum()) for k in ("low", "medium", "high")},
            "patterns": {k: sum(1 for d in dets if d.pattern_type == k)
                         for k in sorted({d.pattern_type for d in dets})},
            "new_alerts": len(new_alerts),
            "notifications": n_notif,
            "model_version": run.model_version,
            "duration_seconds": round(time.time() - t0, 2),
        }
        if "is_fraud" in tx.columns and tx["is_fraud"].notna().any():
            y = tx["is_fraud"].fillna(0).astype(int).to_numpy()
            pred = level == "high"
            tp = int((pred & (y == 1)).sum())
            run.stats["label_check"] = {
                "fraud": int(y.sum()), "high_risk": int(pred.sum()), "true_positives": tp,
                "precision": round(tp / max(int(pred.sum()), 1), 4),
                "recall": round(tp / max(int(y.sum()), 1), 4),
            }
        run.status = "completed"
    except Exception as exc:
        db.rollback()
        run.status = "failed"
        run.error = f"{exc}\n{traceback.format_exc(limit=3)}"
    run.finished_at = datetime.now()
    db.add(run)
    db.commit()
    return run
