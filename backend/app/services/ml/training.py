"""Entraînement, validation et comparaison des approches de détection.

Protocole (cf. sections 4.2, 10.1 et 11.4 du cahier des charges) :

1. Variables causales calculées sur l'ensemble des transactions triées par pas.
2. Découpage **chronologique** sur des frontières de pas : entraînement (60 % des
   lignes les plus anciennes), validation (20 %), test (20 % les plus récentes).
   Aucun pas n'est partagé entre deux ensembles.
3. Chaque approche est entraînée sur l'ensemble d'entraînement ; la validation sert
   à l'arrêt précoce (LightGBM), au choix du seuil de décision (F1 maximal) et à la
   sélection du modèle retenu (PR-AUC de validation).
4. L'ensemble de test, jamais vu, sert uniquement au rapport final.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score

from app.services.features.builder import FEATURE_LABELS, build_features
from app.services.ml.candidates import Candidate, build_candidates


@dataclass
class Split:
    train: np.ndarray
    val: np.ndarray
    test: np.ndarray
    steps: dict


def chronological_split(steps: np.ndarray, train_frac: float = 0.6,
                        val_frac: float = 0.2) -> Split:
    """Découpe sur des frontières de pas (les lignes doivent être triées par pas)."""
    n = len(steps)
    s_train = int(steps[min(n - 1, int(n * train_frac))])
    s_val = int(steps[min(n - 1, int(n * (train_frac + val_frac)))])
    train = steps < s_train
    val = (steps >= s_train) & (steps < s_val)
    test = steps >= s_val
    return Split(train, val, test, {
        "train": [int(steps[train].min()), int(steps[train].max())],
        "val": [int(steps[val].min()), int(steps[val].max())],
        "test": [int(steps[test].min()), int(steps[test].max())],
    })


def best_f1_threshold(y: np.ndarray, score: np.ndarray) -> float:
    if len(np.unique(score)) <= 2:
        return 0.5
    precision, recall, thr = precision_recall_curve(y, score)
    f1 = 2 * precision * recall / np.maximum(precision + recall, 1e-12)
    i = int(np.nanargmax(f1[:-1]))
    return float(thr[i])


def metrics_at(y: np.ndarray, score: np.ndarray, thr: float) -> dict:
    pred = score >= thr
    tp = int(((pred == 1) & (y == 1)).sum())
    fp = int(((pred == 1) & (y == 0)).sum())
    fn = int(((pred == 0) & (y == 1)).sum())
    tn = int(((pred == 0) & (y == 0)).sum())
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    both = len(np.unique(y)) == 2
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "pr_auc": round(float(average_precision_score(y, score)), 4) if both else None,
        "roc_auc": round(float(roc_auc_score(y, score)), 4) if both else None,
        "alert_rate": round(float(pred.mean()), 5),
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
    }


def _global_importance(c: Candidate) -> list[dict]:
    est = c.estimator
    if est is None or not hasattr(est, "booster_"):
        return []
    gain = est.booster_.feature_importance(importance_type="gain")
    total = float(gain.sum()) or 1.0
    items = sorted(zip(c.features, gain), key=lambda t: -t[1])
    return [
        {"feature": f, "label": FEATURE_LABELS.get(f, f), "importance": round(float(g) / total, 4)}
        for f, g in items if g > 0
    ]


def _error_analysis(tx: pd.DataFrame, y: np.ndarray, pred: np.ndarray,
                    pattern_of: dict[str, str] | None) -> dict:
    out: dict = {"by_type": {}, "by_pattern": {}}
    types = tx["type"].to_numpy()
    for t in np.unique(types):
        m = types == t
        pos = int(y[m].sum())
        out["by_type"][str(t)] = {
            "fraud": pos,
            "detected": int((pred[m] & (y[m] == 1)).sum()),
            "false_positives": int((pred[m] & (y[m] == 0)).sum()),
        }
    if pattern_of and "tx_ref" in tx.columns:
        pat = tx["tx_ref"].map(pattern_of).fillna("").to_numpy()
        for p in sorted(set(pat) - {""}):
            m = pat == p
            out["by_pattern"][p] = {
                "fraud": int(y[m].sum()),
                "detected": int((pred[m] & (y[m] == 1)).sum()),
                "recall": round(float(pred[m][y[m] == 1].mean()) if y[m].sum() else 0.0, 4),
            }
    return out


def train_and_compare(tx: pd.DataFrame, out_dir: Path, version: str | None = None,
                      pattern_of: dict[str, str] | None = None, seed: int = 42,
                      log=print) -> dict:
    """Entraîne et compare toutes les approches, sauvegarde le modèle retenu.

    ``tx`` : transactions au format interne, triées par pas, avec ``is_fraud``.
    ``pattern_of`` (optionnel) : tx_ref -> type de scénario (vérité terrain synthétique),
    utilisé uniquement pour l'analyse des erreurs.
    """
    if "is_fraud" not in tx.columns or tx["is_fraud"].isna().all():
        raise ValueError("Étiquettes de fraude (isFraud) absentes : apprentissage impossible.")
    tx = tx[tx["is_fraud"].notna()].reset_index(drop=True)
    y = tx["is_fraud"].astype(int).to_numpy()
    if y.sum() < 10:
        raise ValueError("Trop peu de transactions frauduleuses pour entraîner un modèle.")

    version = version or datetime.now().strftime("v%Y%m%d-%H%M%S")
    t0 = time.time()
    log(f"[{version}] Calcul des variables pour {len(tx):,} transactions...")
    X = build_features(tx)
    split = chronological_split(tx["step"].to_numpy())
    for part in ("train", "val", "test"):
        m = getattr(split, part)
        log(f"  {part:<5}: pas {split.steps[part]}, {int(m.sum()):,} tx, "
            f"{int(y[m].sum())} fraudes")
    if y[split.train].sum() == 0 or y[split.val].sum() == 0:
        raise ValueError("Le découpage chronologique laisse un ensemble sans fraude.")

    results, fitted = [], {}
    for cand in build_candidates():
        t = time.time()
        cand.fit(X[split.train], y[split.train], X[split.val], y[split.val], seed=seed)
        s_val = cand.score(X[split.val])
        s_test = cand.score(X[split.test])
        thr = best_f1_threshold(y[split.val], s_val)
        res = {
            "name": cand.name,
            "family": cand.family,
            "description": cand.description,
            "feature_groups": cand.groups,
            "n_features": len(cand.features),
            "deployable": cand.deployable,
            "threshold": thr,
            "validation": metrics_at(y[split.val], s_val, thr),
            "test": metrics_at(y[split.test], s_test, thr),
            "fit_seconds": round(time.time() - t, 2),
        }
        if hasattr(cand.estimator, "best_iteration_"):
            res["best_iteration"] = int(cand.estimator.best_iteration_ or 0)
        results.append(res)
        fitted[cand.name] = cand
        log(f"  {cand.name:<12} val PR-AUC={res['validation']['pr_auc']}  "
            f"test P={res['test']['precision']} R={res['test']['recall']} "
            f"F1={res['test']['f1']}")

    # Sélection : meilleure PR-AUC de validation parmi les modèles supervisés déployables.
    eligible = [r for r in results if r["family"] == "supervised" and r["deployable"]]
    best = max(eligible, key=lambda r: (r["validation"]["pr_auc"] or 0, r["validation"]["f1"]))
    chosen = fitted[best["name"]]
    anomaly = fitted["iforest"]
    log(f"  -> modèle retenu : {best['name']}")

    # Distribution des scores d'anomalie (entraînement) pour les convertir en percentiles.
    train_anom = anomaly.score(X[split.train])
    anomaly_quantiles = np.quantile(train_anom, np.linspace(0, 1, 1001)).tolist()

    test_scores = chosen.score(X[split.test])
    test_pred = test_scores >= best["threshold"]
    errors = _error_analysis(tx[split.test].reset_index(drop=True), y[split.test],
                             test_pred, pattern_of)

    out_dir = Path(out_dir) / version
    out_dir.mkdir(parents=True, exist_ok=True)
    artifact = {
        "version": version,
        "model_name": chosen.name,
        "estimator": chosen.estimator,
        "features": chosen.features,
        "threshold": best["threshold"],
        "anomaly_estimator": anomaly.estimator,
        "anomaly_features": anomaly.features,
        "anomaly_quantiles": anomaly_quantiles,
    }
    joblib.dump(artifact, out_dir / "model.joblib")
    report = {
        "version": version,
        "created_at": datetime.now().isoformat(timespec="seconds"),
        "selected_model": best["name"],
        "selection_rule": "PR-AUC de validation maximale parmi les modèles supervisés déployables",
        "threshold": best["threshold"],
        "dataset": {
            "rows": int(len(tx)),
            "fraud": int(y.sum()),
            "fraud_rate": round(float(y.mean()), 5),
            "steps": [int(tx["step"].min()), int(tx["step"].max())],
            "split": split.steps,
        },
        "comparison": results,
        "feature_importance": _global_importance(chosen),
        "error_analysis": errors,
        "duration_seconds": round(time.time() - t0, 1),
    }
    (out_dir / "report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False),
                                         encoding="utf-8")
    (out_dir / "report.md").write_text(render_markdown(report), encoding="utf-8")
    log(f"  Rapport : {out_dir / 'report.md'} ({report['duration_seconds']}s)")
    return report


def render_markdown(report: dict) -> str:
    lines = [
        f"# Rapport d'entraînement — {report['version']}",
        "",
        f"* Données : {report['dataset']['rows']:,} transactions, "
        f"{report['dataset']['fraud']} fraudes ({report['dataset']['fraud_rate']:.3%})",
        f"* Découpage chronologique (pas) : {report['dataset']['split']}",
        f"* Modèle retenu : **{report['selected_model']}** (seuil {report['threshold']:.4f})",
        f"* Règle de sélection : {report['selection_rule']}",
        "",
        "## Comparaison des approches (ensemble de test)",
        "",
        "| Approche | Famille | Précision | Rappel | F1 | PR-AUC | ROC-AUC | Taux d'alerte |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for r in report["comparison"]:
        t = r["test"]
        lines.append(
            f"| {r['name']} | {r['family']} | {t['precision']:.3f} | {t['recall']:.3f} | "
            f"{t['f1']:.3f} | {t['pr_auc'] if t['pr_auc'] is not None else '-'} | "
            f"{t['roc_auc'] if t['roc_auc'] is not None else '-'} | {t['alert_rate']:.4f} |"
        )
    lines += ["", "## Variables les plus importantes (gain)", ""]
    for f in report["feature_importance"][:15]:
        lines.append(f"* {f['label']} (`{f['feature']}`) : {f['importance']:.1%}")
    ea = report["error_analysis"]
    lines += ["", "## Analyse des erreurs (test, modèle retenu)", "",
              "| Type | Fraudes | Détectées | Faux positifs |", "|---|---|---|---|"]
    for t, v in ea["by_type"].items():
        lines.append(f"| {t} | {v['fraud']} | {v['detected']} | {v['false_positives']} |")
    if ea.get("by_pattern"):
        lines += ["", "| Scénario injecté | Fraudes | Détectées | Rappel |", "|---|---|---|---|"]
        for p, v in ea["by_pattern"].items():
            lines.append(f"| {p} | {v['fraud']} | {v['detected']} | {v['recall']:.2f} |")
    return "\n".join(lines) + "\n"
