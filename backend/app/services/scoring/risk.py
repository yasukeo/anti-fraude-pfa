"""Score de risque final et niveaux de risque (section 8).

Signification du score
----------------------
Le score final (0-100) est un **indice de priorité d'investigation**, et non une
probabilité de fraude calibrée. Il combine quatre indicateurs normalisés dans [0, 1] :

* ``m`` — composante IA : probabilité du modèle supervisé rapportée à son seuil de
  décision τ (choisi sur la validation) : m = 0,7·p/τ si p ≤ τ, sinon
  0,7 + 0,3·(p − τ)/(1 − τ). Ainsi, une transaction exactement au seuil du modèle
  atteint le seuil « risque élevé » (70) ;
* ``g`` — sévérité maximale des motifs de graphe impliquant la transaction ;
* ``t`` — sévérité maximale des motifs temporels impliquant la transaction ;
* ``a`` — anomalie : (rang − 0,95)/0,05 pour les 5 % d'opérations les plus atypiques
  selon l'Isolation Forest, 0 sinon.

Combinaison « OU bruité » pondérée :

    risque = 100 × [1 − (1 − w_ml·m)(1 − w_g·g)(1 − w_t·t)(1 − w_a·a)]

Propriétés : un seul indicateur fort suffit à élever le risque ; plusieurs indicateurs
concordants le renforcent ; un indicateur nul n'abaisse jamais le score. Les poids sont
paramétrables par l'administrateur.

Niveaux : faible (< 40), modéré (40-70), élevé (≥ 70) — seuils paramétrables.
"""

from __future__ import annotations

import numpy as np

from app.services.detection_types import fmt_num


def ml_component(p: np.ndarray, threshold: float) -> np.ndarray:
    thr = float(np.clip(threshold, 1e-6, 1 - 1e-6))
    p = np.clip(np.asarray(p, dtype=float), 0, 1)
    return np.where(p <= thr, 0.7 * p / thr, 0.7 + 0.3 * (p - thr) / (1 - thr))


def anomaly_component(percentile: np.ndarray, floor: float) -> np.ndarray:
    pct = np.asarray(percentile, dtype=float)
    return np.clip((pct - floor) / max(1 - floor, 1e-9), 0, 1)


def combine(m: np.ndarray, g: np.ndarray, t: np.ndarray, a: np.ndarray, cfg: dict) -> np.ndarray:
    keep = ((1 - cfg["w_ml"] * m) * (1 - cfg["w_graph"] * g)
            * (1 - cfg["w_temporal"] * t) * (1 - cfg["w_anomaly"] * a))
    return np.round(100 * (1 - keep), 2)


def risk_level(score: np.ndarray | float, cfg: dict):
    s = np.asarray(score, dtype=float)
    lvl = np.where(s >= cfg["high_threshold"], "high",
                   np.where(s >= cfg["medium_threshold"], "medium", "low"))
    return lvl if lvl.ndim else str(lvl)


LEVEL_LABELS = {"low": "faible", "medium": "modéré", "high": "élevé"}


def build_reasons(*, p: float | None, threshold: float | None, m: float,
                  contributions: list[dict], patterns: list[dict], a_pct: float,
                  a: float) -> list[dict]:
    """Motifs de signalement lisibles, triés par importance."""
    reasons: list[dict] = []
    if p is not None and m >= 0.4:
        reasons.append({
            "kind": "model",
            "weight": round(m, 3),
            "text": f"Score du modèle IA élevé : {fmt_num(p, 2)} (seuil de décision {fmt_num(threshold, 2)}).",
        })
        for c in [c for c in contributions if c["contribution"] > 0][:3]:
            val_txt = f" : {c['display']}" if c.get("display") else ""
            reasons.append({
                "kind": "feature",
                "weight": round(min(1.0, c["contribution"] / 4), 3),
                "text": f"Facteur contributif : {c['label']}{val_txt}.",
            })
    for pat in sorted(patterns, key=lambda x: -x["severity"]):
        reasons.append({
            "kind": pat["category"],
            "weight": round(pat["severity"], 3),
            "pattern_id": pat.get("id"),
            "pattern_type": pat["pattern_type"],
            "text": f"{pat['label']} : {pat['description']}",
        })
    if a > 0:
        reasons.append({
            "kind": "anomaly",
            "weight": round(a, 3),
            "text": f"Profil atypique : opération parmi les {max(1, round((1 - a_pct) * 100))} % "
                    f"les plus inhabituelles (détection d'anomalies).",
        })
    return reasons
