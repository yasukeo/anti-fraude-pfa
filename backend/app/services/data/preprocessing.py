"""Préparation des données : passage du format CSV (PaySim) au format interne."""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.services.data.schema import CSV_TO_INTERNAL

INTERNAL_NUMERIC = ("amount", "oldbalance_org", "newbalance_orig", "oldbalance_dest",
                    "newbalance_dest")


def to_internal(df: pd.DataFrame) -> pd.DataFrame:
    """Renomme les colonnes PaySim en colonnes internes et normalise les types.

    Les lignes sont triées chronologiquement (pas, puis ordre d'origine), ce qui
    est indispensable au calcul des variables causales.
    """
    out = df.rename(columns={k: v for k, v in CSV_TO_INTERNAL.items() if k in df.columns}).copy()
    out["step"] = pd.to_numeric(out["step"], errors="coerce").astype("int64")
    out["type"] = out["type"].astype(str).str.strip().str.upper()
    out["origin"] = out["origin"].astype(str).str.strip()
    out["dest"] = out["dest"].astype(str).str.strip()
    for c in INTERNAL_NUMERIC:
        if c in out.columns:
            out[c] = pd.to_numeric(out[c], errors="coerce").astype("float64")
    for c in ("is_fraud", "is_flagged_fraud"):
        if c in out.columns:
            out[c] = pd.to_numeric(out[c], errors="coerce")
    out["_order"] = np.arange(len(out))
    out = out.sort_values(["step", "_order"], kind="stable").drop(columns="_order")
    return out.reset_index(drop=True)


def load_csv(path, nrows: int | None = None) -> pd.DataFrame:
    """Charge un CSV PaySim (ou synthétique) et le convertit au format interne."""
    return to_internal(pd.read_csv(path, nrows=nrows))
