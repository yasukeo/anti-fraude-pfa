"""Utilitaires communs aux notebooks d'analyse (style graphique, chemins, évaluation).

Les notebooks réutilisent directement le code de la plateforme (backend/app/services)
afin que les résultats présentés soient exactement ceux produits par l'application.
"""

from __future__ import annotations

import os
import sys
import warnings
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
DATA = ROOT / "data"
FIG = ROOT / "docs" / "figures"
PAYSIM = DATA / "PS_20174392719_1491204439457_log.csv"
SYNTH = DATA / "synthetic" / "transactions.csv"
IBM = DATA / "ibm" / "ibm_hi_small.csv"

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
os.environ.setdefault("ANTHROPIC_API_KEY", "")  # les notebooks n'appellent pas l'API Claude
FIG.mkdir(parents=True, exist_ok=True)

# Avertissements bénins masqués : placement automatique des légendes sur de gros volumes,
# colonnes de soldes absentes du jeu IBM (aucun solde fourni par la source).
warnings.filterwarnings("ignore", message="Creating legend with loc=")
warnings.filterwarnings("ignore", message="Skipping features without any observed values")

# Palette de l'interface (impression de sécurité).
INK, GREEN, RED, OCHRE, MUTED, MINT = "#0f1b2d", "#2f6e62", "#c8102e", "#b8720b", "#5b6b7f", "#7fc4b0"
PALETTE = [GREEN, RED, OCHRE, INK, MINT, MUTED, "#8a5a9e", "#3d7cc9"]

plt.rcParams.update({
    "figure.figsize": (10, 4.2),
    "figure.dpi": 110,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "axes.grid": True,
    "grid.color": "#e4eae6",
    "axes.prop_cycle": plt.cycler(color=PALETTE),
    "axes.titleweight": "bold",
    "axes.titlesize": 11,
    "font.size": 9.5,
})
pd.set_option("display.max_columns", 60)
pd.set_option("display.width", 180)
pd.set_option("display.float_format", lambda x: f"{x:,.4f}")


def savefig(name: str) -> None:
    """Enregistre la figure courante dans docs/figures (réutilisable dans le rapport)."""
    plt.savefig(FIG / f"{name}.png", dpi=150, bbox_inches="tight")


def metrics_table(results: list[dict], part: str = "test") -> pd.DataFrame:
    rows = []
    for r in results:
        m = r[part]
        rows.append({"modèle": r["name"], "famille": r["family"],
                     "précision": m["precision"], "rappel": m["recall"], "F1": m["f1"],
                     "PR-AUC": m["pr_auc"], "ROC-AUC": m["roc_auc"],
                     "taux d'alerte": m["alert_rate"], "VP": m["tp"], "FP": m["fp"], "FN": m["fn"]})
    return pd.DataFrame(rows).set_index("modèle")


def rolling_origin_folds(steps: np.ndarray, quantiles=(0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0)):
    """Validation croisée temporelle (« rolling origin ») sur des frontières de pas.

    Pour chaque pli k : entraînement = passé jusqu'à q_k, validation = bloc suivant,
    test = bloc d'après. Le modèle n'est jamais évalué sur une période antérieure à
    son entraînement (pas de fuite temporelle, contrairement à un k-fold aléatoire).
    """
    n = len(steps)
    cuts = [int(steps[min(n - 1, int(n * q))]) if q < 1 else int(steps.max()) + 1 for q in quantiles]
    folds = []
    for k in range(len(cuts) - 2):
        tr = steps < cuts[k]
        va = (steps >= cuts[k]) & (steps < cuts[k + 1])
        te = (steps >= cuts[k + 1]) & (steps < cuts[k + 2])
        folds.append((tr, va, te, (cuts[k], cuts[k + 1], cuts[k + 2])))
    return folds
