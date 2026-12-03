"""Vérification des analyses relationnelles et temporelles (section 10.3).

Les scénarios sont injectés par le générateur synthétique : on vérifie que la plateforme
reconnaît les comportements recherchés et respecte l'ordre chronologique.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.services.graph.patterns import GraphParams, detect_cycles, detect_graph_patterns
from app.services.temporal.anomalies import detect_temporal_patterns


def _with_ids(tx: pd.DataFrame) -> pd.DataFrame:
    tx = tx.copy()
    tx["tx_id"] = np.arange(1, len(tx) + 1)
    return tx


def _recall(truth, dets, tx, ptype):
    ref2id = dict(zip(tx["tx_ref"], tx["tx_id"]))
    items = [p for p in truth if p["pattern_type"] == ptype]
    hit = 0
    for p in items:
        ids = {ref2id[r] for r in p["transaction_ids"]}
        if any(len(ids & set(d.tx_ids)) >= 0.5 * len(ids) for d in dets):
            hit += 1
    return hit, len(items)


def test_injected_graph_patterns_are_detected(small_dataset, small_synthetic):
    tx = _with_ids(small_dataset)
    truth = small_synthetic[1]
    dets = detect_graph_patterns(tx)
    by = {}
    for d in dets:
        by.setdefault(d.pattern_type, []).append(d)
    expected = {"cycle": "cycle", "chain": "chain", "fan_in": "fan_in", "fan_out": "fan_out",
                "gather_scatter": "gather_scatter", "repeated": "repeated"}
    for scenario, detector in expected.items():
        hit, n = _recall(truth, by.get(detector, []), tx, scenario)
        assert n > 0 and hit / n >= 0.75, f"{scenario}: {hit}/{n}"


def test_temporal_patterns_detect_bursts(small_dataset, small_synthetic):
    tx = _with_ids(small_dataset)
    dets = detect_temporal_patterns(tx)
    hit, n = _recall(small_synthetic[1], dets, tx, "burst")
    assert n > 0 and hit / n >= 0.75


def test_cycles_respect_chronology():
    rows = [  # A->B (pas 5), B->C (pas 3), C->A (pas 6) : pas de cycle chronologique
        (1, 5, "TRANSFER", 100, "A", "B"), (2, 3, "TRANSFER", 100, "B", "C"),
        (3, 6, "TRANSFER", 100, "C", "A"),
        # D->E (1), E->F (2), F->D (4) : cycle chronologique valide
        (4, 1, "TRANSFER", 500, "D", "E"), (5, 2, "TRANSFER", 480, "E", "F"),
        (6, 4, "TRANSFER", 470, "F", "D"),
    ]
    tx = pd.DataFrame(rows, columns=["tx_id", "step", "type", "amount", "origin", "dest"])
    cycles = detect_cycles(tx, GraphParams())
    assert len(cycles) == 1
    assert set(cycles[0].accounts) == {"D", "E", "F"} and cycles[0].step_start == 1


def test_detection_does_not_use_future_transactions(small_dataset):
    """Un motif détecté à l'instant t reste identique si l'on retire les transactions futures."""
    tx = _with_ids(small_dataset)
    cut = int(tx["step"].quantile(0.5))
    past = tx[tx["step"] <= cut]
    full = {d.signature() for d in detect_graph_patterns(tx) if d.step_end <= cut - 48}
    partial = {d.signature() for d in detect_graph_patterns(past)}
    # Les motifs entièrement terminés bien avant t sont retrouvés à l'identique avec le seul passé.
    assert full <= partial
