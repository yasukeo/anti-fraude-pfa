"""Adaptateur du jeu IBM « Transactions for Anti Money Laundering » (AMLworld).

Source : Altman et al., « Realistic Synthetic Financial Transactions for Anti-Money
Laundering Models », NeurIPS 2023 — https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml

Pourquoi ce second jeu ? PaySim n'a presque pas de structure relationnelle (99,85 % des
comptes émetteurs n'apparaissent qu'une fois). Le jeu IBM, lui, contient un vrai réseau de
comptes et **des motifs de blanchiment annotés** (FAN-IN, FAN-OUT, CYCLE, STACK,
GATHER-SCATTER, SCATTER-GATHER, BIPARTITE, RANDOM), qui servent de vérité terrain externe
pour valider les modules d'analyse des graphes et d'analyse temporelle.

Conversion vers le format PaySim de la plateforme :
* compte = « banque-numéro » (quelques numéros existent dans plusieurs banques) ;
* pas = heures écoulées depuis la première opération (granularité horaire) ;
* montant = montant payé converti en dollars US (taux approximatifs de septembre 2022) ;
* type : ACH, virement (Wire), chèque, bitcoin -> TRANSFER ; carte bancaire -> PAYMENT ;
  espèces -> CASH_OUT ;
* « Is Laundering » -> isFraud (étiquette « opération suspecte ») ;
* les auto-transferts (même compte, surtout « Reinvestment ») sont écartés : ils ne
  forment aucune relation entre comptes.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

COLUMNS = ["ts", "from_bank", "from_acc", "to_bank", "to_acc", "amt_recv", "cur_recv",
           "amt_paid", "cur_paid", "fmt", "laundering"]

# Taux de conversion approximatifs vers l'USD (septembre 2022).
USD_RATES = {
    "US Dollar": 1.0, "Euro": 1.0, "UK Pound": 1.15, "Swiss Franc": 1.03, "Yuan": 0.145,
    "Yen": 0.0070, "Rupee": 0.0125, "Shekel": 0.29, "Canadian Dollar": 0.76,
    "Australian Dollar": 0.68, "Mexican Peso": 0.050, "Ruble": 0.0165, "Brazil Real": 0.19,
    "Saudi Riyal": 0.266, "Bitcoin": 20_000.0,
}
FORMAT_TO_TYPE = {
    "ACH": "TRANSFER", "Wire": "TRANSFER", "Cheque": "TRANSFER", "Bitcoin": "TRANSFER",
    "Credit Card": "PAYMENT", "Cash": "CASH_OUT", "Reinvestment": "TRANSFER",
}
# Correspondance motifs IBM -> détecteurs de la plateforme (pour l'évaluation).
PATTERN_TO_DETECTOR = {
    "FAN-IN": "fan_in", "FAN-OUT": "fan_out", "CYCLE": "cycle", "STACK": "chain",
    "GATHER-SCATTER": "gather_scatter", "SCATTER-GATHER": "fan_out",
    "BIPARTITE": None, "RANDOM": None,
}
_KEY = ["ts", "from_bank", "from_acc", "to_bank", "to_acc", "amt_paid", "cur_paid", "fmt"]


def _read(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, dtype=str)
    df.columns = COLUMNS
    return df


def convert(trans_csv: Path, patterns_txt: Path | None = None) -> tuple[pd.DataFrame, list[dict], dict]:
    """Renvoie (transactions au format PaySim, motifs annotés, statistiques de conversion)."""
    raw = _read(trans_csv)
    raw["_ts"] = pd.to_datetime(raw["ts"], format="%Y/%m/%d %H:%M")
    raw = raw.sort_values("_ts", kind="stable").reset_index(drop=True)
    origin = raw["from_bank"] + "-" + raw["from_acc"]
    dest = raw["to_bank"] + "-" + raw["to_acc"]
    keep = (origin != dest).to_numpy()
    stats = {"rows_source": int(len(raw)), "self_transfers_dropped": int((~keep).sum()),
             "laundering_dropped": int(raw.loc[~keep, "laundering"].astype(int).sum())}

    t0 = raw["_ts"].min().floor("h")
    step = ((raw["_ts"] - t0) // pd.Timedelta(hours=1)).astype("int64") + 1
    rate = raw["cur_paid"].map(USD_RATES).fillna(1.0)
    amount = (raw["amt_paid"].astype(float) * rate).round(2)
    out = pd.DataFrame({
        "transaction_id": [f"IBM{i:08d}" for i in range(1, len(raw) + 1)],
        "step": step,
        "type": raw["fmt"].map(FORMAT_TO_TYPE).fillna("TRANSFER"),
        "amount": amount.clip(lower=0.01),
        "nameOrig": origin,
        "nameDest": dest,
        "isFraud": raw["laundering"].astype(int),
    })
    patterns: list[dict] = []
    if patterns_txt is not None and patterns_txt.exists():
        index = pd.Series(out["transaction_id"].to_numpy(),
                          index=pd.MultiIndex.from_frame(raw[_KEY]))
        index = index[~index.index.duplicated(keep="first")]
        current = None
        for line in patterns_txt.read_text(encoding="utf-8").splitlines():
            m = re.match(r"BEGIN LAUNDERING ATTEMPT - ([A-Z\-]+):?\s*(.*)", line)
            if m:
                current = {"pattern_id": len(patterns) + 1, "pattern_type": m.group(1),
                           "description": m.group(2).strip(), "transaction_ids": [], "accounts": []}
                continue
            if line.startswith("END LAUNDERING ATTEMPT"):
                if current and current["transaction_ids"]:
                    patterns.append(current)
                current = None
                continue
            if current is not None and line[:1].isdigit():
                parts = line.split(",")
                key = (parts[0], parts[1], parts[2], parts[3], parts[4], parts[7], parts[8], parts[9])
                tid = index.get(key)
                if tid is not None:
                    current["transaction_ids"].append(str(tid))
                    for acc in (f"{parts[1]}-{parts[2]}", f"{parts[3]}-{parts[4]}"):
                        if acc not in current["accounts"]:
                            current["accounts"].append(acc)
        steps = out.set_index("transaction_id")["step"]
        for p in patterns:
            s = steps.reindex(p["transaction_ids"])
            p["step_start"], p["step_end"] = int(s.min()), int(s.max())
    out = out[keep].reset_index(drop=True)
    kept = set(out["transaction_id"])
    for p in patterns:
        p["transaction_ids"] = [t for t in p["transaction_ids"] if t in kept]
    patterns = [p for p in patterns if p["transaction_ids"]]
    stats.update({"rows": int(len(out)), "laundering": int(out["isFraud"].sum()),
                  "start": str(t0), "steps": [int(out["step"].min()), int(out["step"].max())],
                  "patterns": len(patterns),
                  "pattern_types": pd.Series([p["pattern_type"] for p in patterns]).value_counts().to_dict()})
    return out, patterns, stats


def save(df: pd.DataFrame, patterns: list[dict], stats: dict, out_dir: Path, name: str) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / f"{name}.csv"
    truth_path = out_dir / f"{name}_patterns_truth.json"
    df.to_csv(csv_path, index=False)
    truth_path.write_text(json.dumps({"source": "IBM AML (AMLworld)", "stats": stats,
                                      "patterns": patterns}, indent=1), encoding="utf-8")
    return csv_path, truth_path


def amount_check(df: pd.DataFrame) -> dict:
    """Contrôle rapide de cohérence des montants convertis."""
    a = df["amount"].to_numpy()
    return {"median": float(np.median(a)), "p99": float(np.quantile(a, 0.99))}
