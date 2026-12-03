"""Tests du moteur de variables : exactitude et absence de fuite d'information."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from app.services.features.builder import FEATURE_GROUPS, build_features
from app.services.features.causal import CausalCounter

CAUSAL_COLS = FEATURE_GROUPS["temporal"] + FEATURE_GROUPS["relational"]


def _tx(rows):
    return pd.DataFrame(rows, columns=["step", "type", "amount", "origin", "dest",
                                       "oldbalance_org", "oldbalance_dest"])


def test_causal_counter_window_excludes_current_and_future_steps():
    keys = np.array([0, 0, 0, 0, 1])
    steps = np.array([1, 2, 2, 5, 2])
    ctr = CausalCounter(keys, steps, {"v": np.array([10, 20, 30, 40, 99])})
    qk, qs = np.array([0, 0, 0, 1, 2]), np.array([2, 3, 6, 3, 3])
    assert ctr.before("v", qk, qs).tolist() == [10, 60, 100, 99, 0]
    assert ctr.window("n", qk, qs, 1).tolist() == [1, 2, 1, 1, 0]
    assert np.isnan(ctr.last_step_before(np.array([0]), np.array([1]))[0])
    assert ctr.last_step_before(np.array([0]), np.array([5])).tolist() == [2]


def test_relational_features_simple_graph():
    tx = _tx([
        (1, "TRANSFER", 100, "A", "B", 500, 0),
        (2, "TRANSFER", 100, "C", "B", 500, 100),
        (3, "TRANSFER", 150, "B", "D", 200, 0),   # B a reçu 200 dans les 24 h
        (4, "TRANSFER", 50, "D", "B", 150, 50),   # relation inverse de B -> D
        (5, "TRANSFER", 10, "A", "B", 400, 0),    # paire déjà vue
    ])
    f = build_features(tx)
    assert f.loc[2, "orig_in_sum_24h_log"] == pytest.approx(np.log1p(200), rel=1e-5)
    assert f.loc[2, "pass_through_ratio"] == pytest.approx(200 / 150, rel=1e-5)
    assert f.loc[2, "orig_new_senders_24h"] == 2
    assert f.loc[1, "dest_distinct_senders_all"] == 1
    assert f.loc[3, "reverse_pair_prev_count"] == 1
    assert f.loc[4, "pair_prev_count"] == 1 and f.loc[4, "pair_is_new"] == 0
    assert f.loc[0, "pair_is_new"] == 1


def test_no_future_leakage(small_dataset):
    """Les variables d'une transaction ne changent pas si l'on retire le futur
    ou si l'on retire d'autres transactions du même pas."""
    tx = small_dataset
    full = build_features(tx)
    cut = int(tx["step"].quantile(0.6))
    past = tx[tx["step"] <= cut]
    partial = build_features(past)
    pd.testing.assert_frame_equal(full.loc[past.index, CAUSAL_COLS], partial[CAUSAL_COLS])

    # Retirer la moitié des transactions du pas `cut` ne modifie pas les autres.
    same_step = past.index[past["step"] == cut]
    dropped = same_step[::2]
    reduced = past.drop(index=dropped)
    feats = build_features(reduced)
    kept = same_step.difference(dropped)
    pd.testing.assert_frame_equal(full.loc[kept, CAUSAL_COLS], feats.loc[kept, CAUSAL_COLS])
