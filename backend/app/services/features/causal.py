"""Moteur d'agrégation causale.

Pour chaque requête (compte, pas s), on calcule des agrégats sur une fenêtre
[s - w, s - 1], c'est-à-dire **uniquement sur les pas strictement antérieurs**.
Les transactions du même pas (même heure) et des pas futurs ne sont jamais
utilisées : c'est la garantie d'absence de fuite d'information exigée par la
section 11.4 du cahier des charges.

Implémentation : les événements sont agrégés par (clé, pas), triés, puis cumulés
par clé. Une requête est résolue par recherche dichotomique sur une clé composite
``clé * span + pas`` : O(n log n) au total, entièrement vectorisé (numpy), ce qui
permet de traiter les 6,3 millions de lignes de PaySim.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


class CausalCounter:
    def __init__(self, keys: np.ndarray, steps: np.ndarray,
                 values: dict[str, np.ndarray] | None = None) -> None:
        keys = np.asarray(keys, dtype=np.int64)
        steps = np.asarray(steps, dtype=np.int64)
        data = {"k": keys, "s": steps, "n": np.ones(len(keys), dtype=np.float64)}
        for name, arr in (values or {}).items():
            data[name] = np.asarray(arr, dtype=np.float64)
        frame = pd.DataFrame(data)
        grouped = frame.groupby(["k", "s"], sort=True).sum()
        self.k = grouped.index.get_level_values(0).to_numpy(dtype=np.int64)
        self.s = grouped.index.get_level_values(1).to_numpy(dtype=np.int64)
        cum = grouped.groupby(level=0).cumsum()
        self.cum = {c: cum[c].to_numpy() for c in cum.columns}
        self.span = np.int64(max(int(steps.max(initial=0)), 0) + 2)
        self.composite = self.k * self.span + self.s

    def _last_index(self, qk: np.ndarray, qs: np.ndarray) -> np.ndarray:
        """Indice de la dernière ligne (clé == qk, pas <= qs), ou -1."""
        qk = np.asarray(qk, dtype=np.int64)
        qs = np.minimum(np.asarray(qs, dtype=np.int64), self.span - 1)
        comp = qk * self.span + qs
        idx = np.searchsorted(self.composite, comp, side="right") - 1
        safe = np.maximum(idx, 0)
        valid = (idx >= 0) & (qk >= 0)
        if len(self.k):
            valid &= self.k[safe] == qk
        else:
            valid &= False
        return np.where(valid, safe, -1)

    def cumulative(self, col: str, qk: np.ndarray, qs: np.ndarray) -> np.ndarray:
        """Somme de ``col`` sur tous les pas <= qs."""
        idx = self._last_index(qk, qs)
        if not len(self.k):
            return np.zeros(len(idx))
        return np.where(idx >= 0, self.cum[col][np.maximum(idx, 0)], 0.0)

    def before(self, col: str, qk: np.ndarray, qs: np.ndarray) -> np.ndarray:
        """Somme de ``col`` sur tous les pas strictement antérieurs à qs."""
        return self.cumulative(col, qk, np.asarray(qs) - 1)

    def window(self, col: str, qk: np.ndarray, qs: np.ndarray, w: int) -> np.ndarray:
        """Somme de ``col`` sur la fenêtre [qs - w, qs - 1]."""
        qs = np.asarray(qs, dtype=np.int64)
        return self.cumulative(col, qk, qs - 1) - self.cumulative(col, qk, qs - 1 - w)

    def last_step_before(self, qk: np.ndarray, qs: np.ndarray) -> np.ndarray:
        """Dernier pas strictement antérieur à qs où la clé est active (NaN sinon)."""
        idx = self._last_index(qk, np.asarray(qs) - 1)
        out = np.full(len(idx), np.nan)
        ok = idx >= 0
        out[ok] = self.s[idx[ok]]
        return out
