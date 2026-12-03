"""Détection des comportements temporels suspects (section 7.4).

* ``activity_spike``    : augmentation inhabituelle du nombre d'opérations émises sur
                          24 h par rapport à la moyenne quotidienne des 7 jours précédents ;
* ``rapid_succession``  : série de virements émis à intervalles très courts ;
* ``behavior_change``   : rupture par rapport à l'historique du compte (montants
                          nettement supérieurs, nouveaux bénéficiaires).

Les comparaisons se font toujours entre une fenêtre récente et l'historique
**antérieur** du compte (respect de la chronologie).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from app.services.detection_types import Detection, clip01, fmt_amount, fmt_num
from app.services.features.causal import CausalCounter

OUT_TYPES = ("TRANSFER", "CASH_OUT", "PAYMENT", "DEBIT")


@dataclass
class TemporalParams:
    spike_window: int = 24
    spike_baseline: int = 168
    spike_min_count: int = 5
    spike_ratio: float = 4.0
    rapid_max_gap: int = 1
    rapid_min_count: int = 4
    change_recent: int = 48
    change_min_history: int = 5
    change_amount_ratio: float = 5.0
    change_new_benef_share: float = 0.75
    episode_gap: int = 24


def _episodes(steps: np.ndarray, gap: int) -> list[tuple[int, int]]:
    """Regroupe des pas triés en épisodes (écart <= gap). Renvoie des bornes d'indices."""
    if len(steps) == 0:
        return []
    cuts = np.flatnonzero(np.diff(steps) > gap) + 1
    bounds = np.concatenate([[0], cuts, [len(steps)]])
    return [(int(bounds[i]), int(bounds[i + 1])) for i in range(len(bounds) - 1)]


def _prepare(tx: pd.DataFrame) -> tuple[pd.DataFrame, CausalCounter, np.ndarray]:
    out = tx.loc[tx["type"].isin(OUT_TYPES), ["tx_id", "step", "type", "amount", "origin", "dest"]]
    out = out.sort_values(["step", "tx_id"]).reset_index(drop=True)
    codes, _ = pd.factorize(out["origin"])
    ctr = CausalCounter(codes, out["step"].to_numpy(), {"amount": out["amount"].to_numpy()})
    return out, ctr, codes.astype(np.int64)


def detect_activity_spikes(out: pd.DataFrame, ctr: CausalCounter, codes: np.ndarray,
                           p: TemporalParams) -> list[Detection]:
    s = out["step"].to_numpy(np.int64)
    recent = ctr.cumulative("n", codes, s) - ctr.cumulative("n", codes, s - p.spike_window)
    base_hi = s - p.spike_window
    baseline = (ctr.cumulative("n", codes, base_hi)
                - ctr.cumulative("n", codes, base_hi - p.spike_baseline)) / (p.spike_baseline / 24)
    expected = np.maximum(baseline, 0.5)
    flag = (recent >= p.spike_min_count) & (recent >= p.spike_ratio * expected)
    if not flag.any():
        return []
    cand = out.assign(_recent=recent, _base=baseline, _flag=flag)
    dets: list[Detection] = []
    for acct, g in cand[cand["origin"].isin(set(cand.loc[flag, "origin"]))].groupby("origin", sort=False):
        fl = g[g["_flag"]]
        for a, b in _episodes(fl["step"].to_numpy(), p.episode_gap):
            ep = fl.iloc[a:b]
            s0 = int(ep["step"].min()) - p.spike_window + 1
            s1 = int(ep["step"].max())
            w = g[(g["step"] >= s0) & (g["step"] <= s1)]
            peak = float(ep["_recent"].max())
            base = float(ep["_base"].iloc[0])
            ratio = peak / max(base, 0.5)
            sev = 0.45 + 0.30 * min(1.0, (ratio / p.spike_ratio - 1) / 3)
            dets.append(Detection(
                "activity_spike", acct, [acct] + sorted(set(w["dest"]))[:50],
                w["tx_id"].astype(int).tolist(), int(w["step"].min()), s1,
                float(w["amount"].sum()), clip01(sev),
                f"Le compte {acct} a émis jusqu'à {int(peak)} opérations en 24 h contre "
                f"{fmt_num(base)} par jour en moyenne sur les 7 jours précédents (×{fmt_num(ratio)}).",
                {"peak_24h": int(peak), "baseline_per_day": round(base, 2),
                 "ratio": round(ratio, 2)},
            ))
    return dets


def detect_rapid_succession(out: pd.DataFrame, p: TemporalParams) -> list[Detection]:
    t = out[out["type"] == "TRANSFER"]
    counts = t.groupby("origin").size()
    cands = set(counts[counts >= p.rapid_min_count].index)
    dets: list[Detection] = []
    for acct, g in t[t["origin"].isin(cands)].groupby("origin", sort=False):
        for a, b in _episodes(g["step"].to_numpy(), p.rapid_max_gap):
            if b - a < p.rapid_min_count:
                continue
            w = g.iloc[a:b]
            s0, s1 = int(w["step"].min()), int(w["step"].max())
            k = len(w)
            sev = 0.50 + 0.25 * min(1.0, (k - p.rapid_min_count) / p.rapid_min_count)
            total = float(w["amount"].sum())
            dets.append(Detection(
                "rapid_succession", acct, [acct] + sorted(set(w["dest"])),
                w["tx_id"].astype(int).tolist(), s0, s1, total, clip01(sev),
                f"{k} virements émis par {acct} à moins de {p.rapid_max_gap + 1} h d'intervalle "
                f"({s1 - s0 + 1} h au total, {fmt_amount(total)}).",
                {"count": k, "span_h": s1 - s0 + 1},
            ))
    return dets


def detect_behavior_change(out: pd.DataFrame, ctr: CausalCounter, codes: np.ndarray,
                           p: TemporalParams, tx_all: pd.DataFrame) -> list[Detection]:
    s = out["step"].to_numpy(np.int64)
    hist_hi = s - p.change_recent  # historique : pas <= s - recent
    hist_n = ctr.cumulative("n", codes, hist_hi)
    hist_sum = ctr.cumulative("amount", codes, hist_hi)
    ok = hist_n >= p.change_min_history
    if not ok.any():
        return []
    hist_mean = np.where(ok, hist_sum / np.maximum(hist_n, 1), np.nan)
    amt = out["amount"].to_numpy()
    big = ok & (amt >= p.change_amount_ratio * hist_mean)
    # Nouveaux bénéficiaires : paire jamais vue avant le pas de l'opération.
    pairs = tx_all[["origin", "dest", "step"]]
    first_pair = pairs.groupby(["origin", "dest"])["step"].min()
    fp = first_pair.reindex(pd.MultiIndex.from_arrays([out["origin"], out["dest"]])).to_numpy()
    new_benef = fp >= s
    cand = out.assign(_big=big, _new=new_benef, _ok=ok, _hmean=hist_mean)
    flagged_accounts = set(cand.loc[big, "origin"])
    dets: list[Detection] = []
    for acct, g in cand[cand["origin"].isin(flagged_accounts)].groupby("origin", sort=False):
        fl = g[g["_big"]]
        for a, b in _episodes(fl["step"].to_numpy(), p.change_recent):
            ep = fl.iloc[a:b]
            s0, s1 = int(ep["step"].min()), int(ep["step"].max())
            w = g[(g["step"] >= s0) & (g["step"] <= s1) & g["_ok"]]
            hmean = float(ep["_hmean"].iloc[0])
            ratio = float(ep["amount"].mean()) / max(hmean, 1e-9)
            new_share = float(w["_new"].mean()) if len(w) else 0.0
            if len(ep) < 2 and new_share < p.change_new_benef_share:
                continue
            sev = 0.45 + 0.25 * min(1.0, (ratio / p.change_amount_ratio - 1) / 3) \
                + 0.15 * (new_share >= p.change_new_benef_share)
            total = float(w["amount"].sum())
            dets.append(Detection(
                "behavior_change", acct, [acct] + sorted(set(w["dest"]))[:50],
                w["tx_id"].astype(int).tolist(), s0, s1, total, clip01(sev),
                f"Le compte {acct} réalise des opérations {fmt_num(ratio)} fois supérieures à son "
                f"montant moyen habituel ({fmt_amount(hmean)}), dont "
                f"{fmt_num(new_share * 100, 0)} % vers de nouveaux bénéficiaires.",
                {"amount_ratio": round(ratio, 2), "historical_mean": round(hmean, 2),
                 "new_beneficiary_share": round(new_share, 3)},
            ))
    return dets


def detect_temporal_patterns(tx: pd.DataFrame, p: TemporalParams | None = None) -> list[Detection]:
    p = p or TemporalParams()
    if tx.empty:
        return []
    out, ctr, codes = _prepare(tx)
    if out.empty:
        return []
    dets: list[Detection] = []
    dets += detect_activity_spikes(out, ctr, codes, p)
    dets += detect_rapid_succession(out, p)
    dets += detect_behavior_change(out, ctr, codes, p, tx)
    return dets
