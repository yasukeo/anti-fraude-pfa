"""Conversion des entités en dictionnaires pour l'API (et l'assistant)."""

from __future__ import annotations

from datetime import datetime, timedelta

from app.config import get_settings
from app.models import Alert, PatternDetection, RiskAssessment, Transaction
from app.services.detection_types import PATTERN_LABELS
from app.services.scoring.alerts import STATUS_LABELS
from app.services.scoring.risk import LEVEL_LABELS


def step_to_dt(step: int) -> datetime:
    return get_settings().dataset_start + timedelta(hours=int(step))


def dt_to_step(dt: datetime) -> int:
    return int((dt - get_settings().dataset_start).total_seconds() // 3600)


def assessment_dict(a: RiskAssessment | None, full: bool = True) -> dict | None:
    if a is None:
        return None
    d = {
        "risk_score": a.risk_score,
        "risk_level": a.risk_level,
        "risk_level_label": LEVEL_LABELS.get(a.risk_level, a.risk_level),
        "ml_probability": a.ml_probability,
        "ml_component": a.ml_component,
        "graph_score": a.graph_score,
        "temporal_score": a.temporal_score,
        "anomaly_score": a.anomaly_score,
        "model_version": a.model_version,
        "as_of_step": a.as_of_step,
    }
    if full:
        d["reasons"] = a.reasons or []
        d["contributions"] = a.contributions or []
    return d


def tx_dict(tx: Transaction, full: bool = False) -> dict:
    d = {
        "id": tx.id,
        "tx_ref": tx.tx_ref,
        "step": tx.step,
        "occurred_at": tx.occurred_at.isoformat(timespec="minutes"),
        "type": tx.type,
        "amount": tx.amount,
        "origin": tx.origin_id,
        "dest": tx.dest_id,
        "is_fraud": tx.is_fraud,
        "is_flagged_fraud": tx.is_flagged_fraud,
        "assessment": assessment_dict(tx.assessment, full=full),
    }
    if full:
        d.update({
            "oldbalance_org": tx.oldbalance_org,
            "newbalance_orig": tx.newbalance_orig,
            "oldbalance_dest": tx.oldbalance_dest,
            "newbalance_dest": tx.newbalance_dest,
            "import_job_id": tx.import_job_id,
        })
    return d


def pattern_dict(p: PatternDetection) -> dict:
    return {
        "id": p.id,
        "pattern_type": p.pattern_type,
        "label": PATTERN_LABELS.get(p.pattern_type, p.pattern_type),
        "category": p.category,
        "main_account": p.main_account,
        "accounts": p.accounts,
        "tx_count": p.tx_count,
        "step_start": p.step_start,
        "step_end": p.step_end,
        "start_at": step_to_dt(p.step_start).isoformat(timespec="minutes"),
        "end_at": step_to_dt(p.step_end).isoformat(timespec="minutes"),
        "total_amount": p.total_amount,
        "severity": p.severity,
        "description": p.description,
        "details": p.details,
    }


def alert_dict(a: Alert, assigned_to: str | None = None) -> dict:
    return {
        "id": a.id,
        "alert_ref": a.alert_ref,
        "created_at": a.created_at.isoformat(timespec="seconds"),
        "updated_at": a.updated_at.isoformat(timespec="seconds") if a.updated_at else None,
        "title": a.title,
        "summary": a.summary,
        "risk_score": a.risk_score,
        "risk_level": a.risk_level,
        "risk_level_label": LEVEL_LABELS.get(a.risk_level, a.risk_level),
        "reasons": a.reasons,
        "pattern_types": a.pattern_types,
        "pattern_labels": [PATTERN_LABELS.get(t, t) for t in a.pattern_types or []],
        "status": a.status,
        "status_label": STATUS_LABELS.get(a.status, a.status),
        "detected_step": a.detected_step,
        "detected_at": step_to_dt(a.detected_step).isoformat(timespec="minutes"),
        "total_amount": a.total_amount,
        "assigned_to": assigned_to,
    }
