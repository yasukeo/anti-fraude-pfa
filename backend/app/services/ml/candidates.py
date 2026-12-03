"""Approches de détection comparées (F5 — comparaison des approches).

Chaque candidat expose ``fit(X_train, y_train, X_val, y_val)`` et ``score(X)`` qui
renvoie un score de suspicion (plus élevé = plus suspect).

* Règles (références) :
    - ``rule_paysim``   : règle historique PaySim (TRANSFER > 200 000) ;
    - ``rule_expert``   : règles métier simples (vidage du compte, gros virement).
* Apprentissage supervisé :
    - ``logreg_T``      : régression logistique, variables transactionnelles ;
    - ``lgbm_T``        : gradient boosting (LightGBM), variables transactionnelles ;
    - ``lgbm_T_Tm``     : + variables temporelles ;
    - ``lgbm_T_Tm_R``   : + variables relationnelles (modèle complet).
* Non supervisé (détection d'anomalies) :
    - ``iforest``       : Isolation Forest sur toutes les variables causales.
* Étude de fuite (jamais déployé) :
    - ``lgbm_leaky``    : modèle complet + soldes après opération.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass, field

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from app.services.features.builder import feature_columns

LGBM_PARAMS = dict(
    n_estimators=800,
    learning_rate=0.05,
    num_leaves=31,
    min_child_samples=40,
    subsample=0.8,
    subsample_freq=1,
    colsample_bytree=0.8,
    reg_lambda=1.0,
    verbose=-1,
    n_jobs=-1,
)


@dataclass
class Candidate:
    name: str
    family: str  # rule | supervised | unsupervised | leakage_study
    description: str
    groups: list[str] = field(default_factory=list)
    deployable: bool = True
    estimator: object = None

    @property
    def features(self) -> list[str]:
        return feature_columns(self.groups)

    # ----------------------------------------------------------------- interface
    def fit(self, X: pd.DataFrame, y: np.ndarray, X_val: pd.DataFrame, y_val: np.ndarray,
            seed: int = 42) -> "Candidate":
        cols = self.features
        if self.family == "rule":
            return self
        if self.name.startswith("logreg"):
            self.estimator = make_pipeline(
                SimpleImputer(strategy="constant", fill_value=-1.0),
                StandardScaler(),
                LogisticRegression(class_weight="balanced", max_iter=3000, C=1.0),
            )
            self.estimator.fit(X[cols], y)
        elif self.name.startswith("lgbm"):
            self.estimator = lgb.LGBMClassifier(random_state=seed, **LGBM_PARAMS)
            # LightGBM >= 4.7 : eval_X/eval_y remplacent eval_set (déprécié).
            if "eval_X" in inspect.signature(self.estimator.fit).parameters:
                eval_kw = {"eval_X": X_val[cols], "eval_y": y_val}
            else:  # pragma: no cover - anciennes versions
                eval_kw = {"eval_set": [(X_val[cols], y_val)]}
            self.estimator.fit(
                X[cols], y,
                eval_metric="average_precision",
                callbacks=[lgb.early_stopping(60, verbose=False)],
                **eval_kw,
            )
        elif self.name.startswith("iforest"):
            sample = X[cols]
            if len(sample) > 200_000:
                sample = sample.sample(200_000, random_state=seed)
            self.estimator = make_pipeline(
                SimpleImputer(strategy="constant", fill_value=-1.0),
                StandardScaler(),
                IsolationForest(n_estimators=200, random_state=seed, n_jobs=-1),
            )
            self.estimator.fit(sample)
        else:  # pragma: no cover - garde-fou
            raise ValueError(self.name)
        return self

    def score(self, X: pd.DataFrame) -> np.ndarray:
        if self.name == "rule_paysim":
            return ((X["type_TRANSFER"] == 1) & (np.expm1(X["amount_log"]) > 200_000)).to_numpy(float)
        if self.name == "rule_expert":
            transfer_or_cash = (X["type_TRANSFER"] == 1) | (X["type_CASH_OUT"] == 1)
            big = (X["type_TRANSFER"] == 1) & (np.expm1(X["amount_log"]) > 200_000)
            return ((transfer_or_cash & (X["empties_account"] == 1)) | big).to_numpy(float)
        cols = self.features
        if self.name.startswith("iforest"):
            return -self.estimator.score_samples(X[cols])
        return self.estimator.predict_proba(X[cols])[:, 1]


def build_candidates() -> list[Candidate]:
    return [
        Candidate("rule_paysim", "rule",
                  "Règle PaySim d'origine : virement supérieur à 200 000.", ["transactional"]),
        Candidate("rule_expert", "rule",
                  "Règles métier : virement/retrait vidant le compte, ou virement > 200 000.",
                  ["transactional"]),
        Candidate("logreg_T", "supervised",
                  "Régression logistique (variables transactionnelles).", ["transactional"]),
        Candidate("lgbm_T", "supervised",
                  "LightGBM (variables transactionnelles).", ["transactional"]),
        Candidate("lgbm_T_Tm", "supervised",
                  "LightGBM (transactionnelles + temporelles).", ["transactional", "temporal"]),
        Candidate("lgbm_T_Tm_R", "supervised",
                  "LightGBM (transactionnelles + temporelles + relationnelles).",
                  ["transactional", "temporal", "relational"]),
        Candidate("iforest", "unsupervised",
                  "Isolation Forest (détection d'anomalies, sans étiquettes).",
                  ["transactional", "temporal", "relational"]),
        Candidate("lgbm_leaky", "leakage_study",
                  "Étude de fuite : modèle complet + soldes après opération (non déployable).",
                  ["transactional", "temporal", "relational", "post_transaction"],
                  deployable=False),
    ]
