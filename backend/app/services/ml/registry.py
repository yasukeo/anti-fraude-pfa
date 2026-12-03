"""Registre des modèles : versions entraînées, version active, chargement et inférence."""

from __future__ import annotations

import json
import threading
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

from app.config import get_settings
from app.services.detection_types import fmt_num
from app.services.features.builder import FEATURE_LABELS

BINARY_FEATURES = {"empties_account", "dest_is_merchant", "dest_balance_zero", "pair_is_new"}


def display_value(name: str, v: float | None) -> str | None:
    """Valeur lisible d'une variable (format français) pour les explications."""
    if v is None:
        return "inconnue"
    if name in BINARY_FEATURES or name.startswith("type_"):
        return "oui" if v >= 0.5 else "non"
    if name.endswith("_log") or name.startswith("oldbalance"):
        # Valeur reconstruite depuis log1p (précision float32) : arrondie à l'unité.
        return fmt_num(v, 0)
    if name == "hour" or "hours_since" in name or name.endswith("_age_h"):
        return f"{int(round(v))} h"
    if name in ("amount_to_balance", "orig_amount_vs_mean", "orig_burst_ratio", "pass_through_ratio"):
        return fmt_num(v, 2)
    return fmt_num(v, 0)


class FraudModel:
    """Modèle de détection chargé en mémoire (modèle supervisé + détecteur d'anomalies)."""

    def __init__(self, artifact: dict) -> None:
        self.version: str = artifact["version"]
        self.model_name: str = artifact["model_name"]
        self.estimator = artifact["estimator"]
        self.features: list[str] = artifact["features"]
        self.threshold: float = float(artifact["threshold"])
        self.anomaly_estimator = artifact.get("anomaly_estimator")
        self.anomaly_features: list[str] = artifact.get("anomaly_features", [])
        self.anomaly_quantiles = np.asarray(artifact.get("anomaly_quantiles", []), dtype=float)

    @classmethod
    def load(cls, path: Path) -> "FraudModel":
        return cls(joblib.load(path))

    def predict_proba(self, X: pd.DataFrame) -> np.ndarray:
        if len(X) == 0:
            return np.zeros(0)
        return self.estimator.predict_proba(X[self.features])[:, 1]

    def anomaly_percentile(self, X: pd.DataFrame) -> np.ndarray:
        """Rang (0-1) du score d'anomalie par rapport aux données d'entraînement."""
        if self.anomaly_estimator is None or len(X) == 0 or not len(self.anomaly_quantiles):
            return np.zeros(len(X))
        raw = -self.anomaly_estimator.score_samples(X[self.anomaly_features])
        pos = np.searchsorted(self.anomaly_quantiles, raw, side="right")
        return np.clip(pos / (len(self.anomaly_quantiles) - 1), 0, 1)

    def contributions(self, X: pd.DataFrame, top_k: int = 6) -> list[list[dict]]:
        """Contributions locales (valeurs SHAP calculées nativement par LightGBM).

        Une contribution positive pousse vers « suspect », négative vers « normal ».
        Unité : log-odds du modèle.
        """
        if len(X) == 0 or not hasattr(self.estimator, "booster_"):
            return [[] for _ in range(len(X))]
        contrib = self.estimator.booster_.predict(X[self.features], pred_contrib=True)
        contrib = np.asarray(contrib)[:, :-1]  # dernière colonne = biais
        values = X[self.features].to_numpy()
        out: list[list[dict]] = []
        for row_c, row_v in zip(contrib, values):
            idx = np.argsort(-np.abs(row_c))[:top_k]
            items = []
            for i in idx:
                if row_c[i] == 0:
                    continue
                name = self.features[i]
                v = float(row_v[i]) if np.isfinite(row_v[i]) else None
                if v is not None and name.endswith("_log"):
                    v = float(np.expm1(v))
                items.append({
                    "feature": name,
                    "label": FEATURE_LABELS.get(name, name),
                    "value": None if v is None else round(v, 4),
                    "display": display_value(name, v),
                    "contribution": round(float(row_c[i]), 4),
                })
            out.append(items)
        return out


class ModelRegistry:
    def __init__(self, root: Path | None = None) -> None:
        self.root = Path(root or get_settings().models_dir)
        self.root.mkdir(parents=True, exist_ok=True)
        self._cache: dict[str, FraudModel] = {}
        self._lock = threading.Lock()

    @property
    def _active_file(self) -> Path:
        return self.root / "active.json"

    def versions(self) -> list[dict]:
        items = []
        for d in sorted(self.root.iterdir(), reverse=True):
            rep = d / "report.json"
            if d.is_dir() and rep.exists() and (d / "model.joblib").exists():
                report = json.loads(rep.read_text(encoding="utf-8"))
                items.append(report)
        return items

    def report(self, version: str) -> dict | None:
        rep = self.root / version / "report.json"
        return json.loads(rep.read_text(encoding="utf-8")) if rep.exists() else None

    def active_version(self) -> str | None:
        if self._active_file.exists():
            v = json.loads(self._active_file.read_text(encoding="utf-8")).get("version")
            if v and (self.root / v / "model.joblib").exists():
                return v
        versions = self.versions()
        return versions[0]["version"] if versions else None

    def set_active(self, version: str) -> None:
        if not (self.root / version / "model.joblib").exists():
            raise ValueError(f"Version de modèle inconnue : {version}")
        self._active_file.write_text(json.dumps({"version": version}), encoding="utf-8")

    def load(self, version: str | None = None) -> FraudModel | None:
        version = version or self.active_version()
        if not version:
            return None
        with self._lock:
            if version not in self._cache:
                self._cache[version] = FraudModel.load(self.root / version / "model.joblib")
            return self._cache[version]


_registry: ModelRegistry | None = None


def get_registry() -> ModelRegistry:
    global _registry
    if _registry is None:
        _registry = ModelRegistry()
    return _registry
