"""Paramètres applicatifs modifiables par l'administrateur (seuils, pondérations...)."""

from __future__ import annotations

import copy
from dataclasses import asdict, fields

from sqlalchemy.orm import Session

from app.models import AppSetting
from app.services.graph.patterns import GraphParams
from app.services.temporal.anomalies import TemporalParams

DEFAULTS: dict[str, dict] = {
    # Combinaison des indicateurs (cf. services/scoring/risk.py).
    "scoring": {
        "w_ml": 1.0,
        "w_graph": 0.85,
        "w_temporal": 0.6,
        "w_anomaly": 0.3,
        "anomaly_floor": 0.95,
        "medium_threshold": 40.0,
        "high_threshold": 70.0,
    },
    "alerts": {
        "min_level": "high",            # niveau minimal déclenchant une alerte
        "link_min_severity": 0.6,       # sévérité minimale pour regrouper des transactions
        "max_group_size": 60,
    },
    "notifications": {
        "enabled": True,
        "min_risk_score": 80.0,
        "channels": ["email", "sms"],
        "max_recipients_per_alert": 3,
        "bank_name": "Banque Démo",
        "contact_phone": "+212 5 00 00 00 00",
    },
    "graph": asdict(GraphParams()),
    "temporal": asdict(TemporalParams()),
}


def get_section(db: Session, key: str) -> dict:
    value = copy.deepcopy(DEFAULTS.get(key, {}))
    row = db.get(AppSetting, key)
    if row and isinstance(row.value, dict):
        value.update({k: v for k, v in row.value.items() if k in value or not DEFAULTS.get(key)})
    return value


def get_all(db: Session) -> dict[str, dict]:
    return {k: get_section(db, k) for k in DEFAULTS}


def update_section(db: Session, key: str, values: dict, username: str | None) -> dict:
    if key not in DEFAULTS:
        raise KeyError(key)
    current = get_section(db, key)
    unknown = set(values) - set(DEFAULTS[key])
    if unknown:
        raise ValueError(f"Paramètres inconnus : {', '.join(sorted(unknown))}")
    for k, v in values.items():
        ref = DEFAULTS[key][k]
        if isinstance(ref, bool) and not isinstance(v, bool):
            raise ValueError(f"{k} doit être un booléen")
        if isinstance(ref, (int, float)) and not isinstance(ref, bool):
            if not isinstance(v, (int, float)) or isinstance(v, bool):
                raise ValueError(f"{k} doit être numérique")
        current[k] = v
    sc = current if key == "scoring" else None
    if sc and not (0 <= sc["medium_threshold"] < sc["high_threshold"] <= 100):
        raise ValueError("Seuils incohérents : 0 <= modéré < élevé <= 100")
    if key == "alerts" and current["min_level"] not in ("medium", "high"):
        raise ValueError("min_level doit valoir 'medium' ou 'high'")
    row = db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=current, updated_by=username))
    else:
        row.value = current
        row.updated_by = username
    db.commit()
    return current


def graph_params(db: Session) -> GraphParams:
    raw = get_section(db, "graph")
    names = {f.name for f in fields(GraphParams)}
    raw = {k: (tuple(v) if k == "relational_types" else v) for k, v in raw.items() if k in names}
    return GraphParams(**raw)


def temporal_params(db: Session) -> TemporalParams:
    raw = get_section(db, "temporal")
    names = {f.name for f in fields(TemporalParams)}
    return TemporalParams(**{k: v for k, v in raw.items() if k in names})
