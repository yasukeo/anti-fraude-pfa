"""Recherche aléatoire des hyperparamètres de LightGBM (variables transactionnelles, PaySim).

Même protocole que l'entraînement : apprentissage sur les pas 1 à 280, sélection sur les pas
281 à 354 (PR-AUC), test (pas 355 à 743) évalué une seule fois, pour la configuration de
référence et la meilleure, avec plusieurs graines. Le modèle actif n'est pas modifié.

    python -m scripts.tune_lightgbm --csv ../data/PS_20174392719_1491204439457_log.csv
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8")

from app.services.data.schema import TX_TYPES  # noqa: E402
from app.services.features.builder import TRANSACTIONAL, _log  # noqa: E402
from app.services.ml.candidates import LGBM_PARAMS  # noqa: E402
from app.services.ml.training import best_f1_threshold, chronological_split, metrics_at  # noqa: E402

SPACE = {
    "learning_rate": [0.02, 0.03, 0.05, 0.08, 0.1],
    "num_leaves": [15, 31, 63, 127],
    "min_child_samples": [20, 40, 100, 200],
    "subsample": [0.6, 0.8, 1.0],
    "colsample_bytree": [0.6, 0.8, 1.0],
    "reg_lambda": [0.0, 1.0, 5.0, 10.0],
}


def load(csv: Path) -> tuple[pd.DataFrame, np.ndarray, np.ndarray]:
    """Variables transactionnelles seules : aucune ne dépend de l'historique, d'où la lecture par blocs."""
    cols = ["step", "type", "amount", "oldbalanceOrg", "nameDest", "oldbalanceDest", "isFraud"]
    X, y, s = [], [], []
    for c in pd.read_csv(csv, usecols=cols, chunksize=500_000):
        amount, ob_o, ob_d = (c[k].to_numpy(float) for k in ("amount", "oldbalanceOrg", "oldbalanceDest"))
        typ, merchant = c["type"].astype(str).to_numpy(), c["nameDest"].str.startswith("M").to_numpy(bool)
        f = {"amount_log": _log(amount)}
        f |= {f"type_{t}": (typ == t).astype(np.int8) for t in TX_TYPES}
        f |= {
            "oldbalance_org_log": _log(ob_o),
            "oldbalance_dest_log": _log(ob_d),
            "amount_to_balance": np.clip(amount / (ob_o + 1.0), 0, 100),
            "empties_account": ((ob_o > 0) & (amount >= 0.99 * ob_o) & (typ != "CASH_IN")).astype(np.int8),
            "dest_is_merchant": merchant.astype(np.int8),
            "dest_balance_zero": ((ob_d == 0) & ~merchant).astype(np.int8),
            "hour": (c["step"].to_numpy() % 24).astype(np.int8),
        }
        X.append(pd.DataFrame(f)[TRANSACTIONAL])
        y.append(c["isFraud"].to_numpy(np.int8))
        s.append(c["step"].to_numpy(np.int32))
    return pd.concat(X, ignore_index=True), np.concatenate(y), np.concatenate(s)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--csv", type=Path, required=True)
    ap.add_argument("--trials", type=int, default=20)
    ap.add_argument("--threads", type=int, default=6)
    ap.add_argument("--out", type=Path, default=BACKEND_DIR.parent / "docs" / "optimisation_lightgbm.json")
    args = ap.parse_args()

    X, y, step = load(args.csv)
    sp = chronological_split(step)
    print({k: (v, int(y[getattr(sp, k)].sum())) for k, v in sp.steps.items()}, flush=True)
    # feature_pre_filter=False : min_child_samples varie d'un essai à l'autre sur le même Dataset.
    dtrain = lgb.Dataset(X[sp.train], y[sp.train], params={"feature_pre_filter": False, "num_threads": args.threads, "verbose": -1}).construct()
    Xv, yv, Xt, yt = X[sp.val], y[sp.val], X[sp.test], y[sp.test]
    dval = lgb.Dataset(Xv, yv, reference=dtrain).construct()
    del X

    base = {k: LGBM_PARAMS[k] for k in SPACE}

    def run(cfg: dict, seed: int = 42):
        booster = lgb.train(
            {**cfg, "objective": "binary", "metric": ["binary_logloss", "average_precision"],
             "subsample_freq": 1, "seed": seed, "verbose": -1, "feature_pre_filter": False,
             "num_threads": args.threads},
            dtrain, num_boost_round=LGBM_PARAMS["n_estimators"], valid_sets=[dval],
            callbacks=[lgb.early_stopping(60, verbose=False)])
        pv = booster.predict(Xv)
        return booster, pv, float(average_precision_score(yv, pv))

    rng, seen, configs = np.random.default_rng(42), {tuple(base.values())}, [base]
    while len(configs) < args.trials + 1:
        c = {k: v[int(rng.integers(len(v)))] for k, v in SPACE.items()}
        if tuple(c.values()) not in seen:
            seen.add(tuple(c.values()))
            configs.append(c)

    trials = []
    for i, c in enumerate(configs):
        t = time.time()
        b, _, ap_val = run(c)
        trials.append({"params": c, "val_pr_auc": round(ap_val, 4), "trees": b.best_iteration,
                       "seconds": round(time.time() - t, 1), "reference": i == 0})
        print(i, trials[-1], flush=True)

    best = max(trials[1:], key=lambda r: r["val_pr_auc"])
    final = {}
    for name, c in (("reference", base), ("best", best["params"])):
        rows = []
        for seed in (42, 1, 2, 3, 4):
            b, pv, ap_val = run(c, seed)
            thr = best_f1_threshold(yv, pv)
            rows.append({"seed": seed, "val_pr_auc": round(ap_val, 4), "threshold": round(thr, 4),
                         "test": metrics_at(yt, b.predict(Xt), thr)})
            print(name, rows[-1], flush=True)
        final[name] = rows
    args.out.write_text(json.dumps({"space": SPACE, "trials": trials, "best": best, "final": final},
                                   indent=1, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
