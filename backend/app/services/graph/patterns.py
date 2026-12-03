"""Identification des structures suspectes dans le graphe transactionnel (section 6.4).

Le graphe est G = (V, E) : V = comptes, E = transactions (multi-arcs orientés et datés,
ce qui permet de distinguer plusieurs opérations entre les mêmes comptes). Les motifs
recherchés tiennent compte de la chronologie (fenêtres temporelles, chemins respectant
l'ordre des opérations).

Chaque motif détecté est un **indicateur de risque** et non une preuve de fraude :
la sévérité (0-1) reflète l'intensité du motif et des circonstances aggravantes
(transit rapide des fonds, montants fractionnés...) ou atténuantes (comportement
habituel du compte).
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

import networkx as nx
import numpy as np
import pandas as pd

from app.services.detection_types import Detection, clip01, fmt_amount


@dataclass
class GraphParams:
    relational_types: tuple[str, ...] = ("TRANSFER",)
    fan_window: int = 24          # heures
    fan_in_min: int = 5           # émetteurs distincts
    fan_out_min: int = 5          # bénéficiaires distincts
    habit_window: int = 168       # historique pour juger du caractère habituel
    structuring_threshold: float = 10_000.0
    follow_window: int = 24       # délai de sortie des fonds après concentration
    gs_in_min: int = 3
    gs_out_min: int = 3
    gs_window: int = 24
    gs_ratio: float = 0.7
    cycle_window: int = 72
    cycle_max_len: int = 6
    cycle_max_count: int = 5000
    chain_max_gap: int = 6
    chain_min_tx: int = 3
    chain_ratio_low: float = 0.7
    chain_ratio_high: float = 1.05
    repeated_window: int = 48
    repeated_min: int = 6


REQUIRED = ["tx_id", "step", "type", "amount", "origin", "dest"]


def _p2p(tx: pd.DataFrame, p: GraphParams) -> pd.DataFrame:
    return tx.loc[tx["type"].isin(p.relational_types), REQUIRED]


def _dense_windows(steps: np.ndarray, keys: np.ndarray, window: int, min_distinct: int):
    """Fenêtres [i, j) de durée < window contenant au moins min_distinct clés distinctes.

    Les fenêtres retournées ne se chevauchent pas (balayage glouton).
    """
    n, i = len(steps), 0
    while i < n:
        end = int(np.searchsorted(steps, steps[i] + window, side="left"))
        if len(set(keys[i:end].tolist())) >= min_distinct:
            yield i, end
            i = end
        else:
            i += 1


class _Side:
    """Transactions triées par (compte, pas) ; accès à un compte par dichotomie.

    Évite de matérialiser un DataFrame par compte (PaySim compte ~6 M de comptes)."""

    def __init__(self, df: pd.DataFrame, key: str) -> None:
        self.df = df.sort_values([key, "step", "tx_id"], kind="stable").reset_index(drop=True)
        self.keys = self.df[key].to_numpy(dtype=object)

    def get(self, acct: str) -> pd.DataFrame | None:
        a = int(np.searchsorted(self.keys, acct, side="left"))
        b = int(np.searchsorted(self.keys, acct, side="right"))
        return self.df.iloc[a:b] if b > a else None


class _Flows:
    """Accès rapide aux flux entrants/sortants d'un compte."""

    def __init__(self, tx: pd.DataFrame, p: GraphParams) -> None:
        t = _p2p(tx, p)
        self.in_ = _Side(t, "dest")              # virements reçus
        self.p2p_out = _Side(t, "origin")        # virements émis
        self.out = _Side(tx.loc[tx["type"] != "CASH_IN", REQUIRED], "origin")  # toutes sorties

    @staticmethod
    def _between(g: pd.DataFrame | None, lo: int, hi: int) -> pd.DataFrame | None:
        if g is None:
            return None
        s = g["step"].to_numpy()
        a, b = np.searchsorted(s, lo, "left"), np.searchsorted(s, hi, "right")
        return g.iloc[a:b]

    def inflow(self, acct: str, lo: int, hi: int) -> float:
        g = self._between(self.in_.get(acct), lo, hi)
        return 0.0 if g is None else float(g["amount"].sum())

    def outflow(self, acct: str, lo: int, hi: int) -> pd.DataFrame | None:
        return self._between(self.out.get(acct), lo, hi)

    def distinct_senders(self, acct: str, lo: int, hi: int) -> int:
        g = self._between(self.in_.get(acct), lo, hi)
        return 0 if g is None else g["origin"].nunique()

    def distinct_recipients(self, acct: str, lo: int, hi: int) -> int:
        g = self._between(self.p2p_out.get(acct), lo, hi)
        return 0 if g is None else g["dest"].nunique()


# --------------------------------------------------------------------------- fan-in
def detect_fan_in(tx: pd.DataFrame, p: GraphParams, flows: _Flows) -> list[Detection]:
    t = _p2p(tx, p)
    nsend = t.groupby("dest")["origin"].nunique()
    cands = set(nsend[nsend >= p.fan_in_min].index)
    out: list[Detection] = []
    for acct, g in t[t["dest"].isin(cands)].sort_values(["step", "tx_id"]).groupby("dest", sort=False):
        steps, orig = g["step"].to_numpy(), g["origin"].to_numpy()
        for i, j in _dense_windows(steps, orig, p.fan_window, p.fan_in_min):
            w = g.iloc[i:j]
            s0, s1 = int(w["step"].min()), int(w["step"].max())
            senders = sorted(set(w["origin"]))
            total = float(w["amount"].sum())
            n = len(senders)
            sev = 0.55 + 0.25 * min(1.0, (n - p.fan_in_min) / p.fan_in_min)
            reasons = [f"{n} émetteurs distincts en {s1 - s0 + 1} h"]
            thr = p.structuring_threshold
            share_struct = float(((w["amount"] >= 0.8 * thr) & (w["amount"] < thr)).mean())
            if share_struct >= 0.6:
                sev += 0.10
                reasons.append(f"montants fractionnés juste sous {fmt_amount(thr)}")
            follow = flows.outflow(acct, s0, s1 + p.follow_window)
            out_sum = 0.0 if follow is None else float(follow["amount"].sum())
            if out_sum >= 0.7 * total:
                sev += 0.15
                reasons.append("fonds ressortis rapidement")
            habitual = flows.distinct_senders(acct, s0 - p.habit_window, s0 - 1) >= p.fan_in_min / 2
            if habitual:
                sev -= 0.25
                reasons.append("comportement habituel du compte (atténuant)")
            out.append(Detection(
                "fan_in", acct, [acct] + senders, w["tx_id"].astype(int).tolist(), s0, s1,
                total, clip01(sev),
                f"Le compte {acct} a reçu {len(w)} virements de {n} comptes distincts "
                f"en {s1 - s0 + 1} h (total {fmt_amount(total)}) : " + ", ".join(reasons) + ".",
                {"n_senders": n, "structuring_share": round(share_struct, 3),
                 "outflow_after": round(out_sum, 2), "habitual": habitual},
            ))
    return out


# -------------------------------------------------------------------------- fan-out
def detect_fan_out(tx: pd.DataFrame, p: GraphParams, flows: _Flows) -> list[Detection]:
    t = _p2p(tx, p)
    nrec = t.groupby("origin")["dest"].nunique()
    cands = set(nrec[nrec >= p.fan_out_min].index)
    out: list[Detection] = []
    for acct, g in t[t["origin"].isin(cands)].sort_values(["step", "tx_id"]).groupby("origin", sort=False):
        steps, dest = g["step"].to_numpy(), g["dest"].to_numpy()
        for i, j in _dense_windows(steps, dest, p.fan_window, p.fan_out_min):
            w = g.iloc[i:j]
            s0, s1 = int(w["step"].min()), int(w["step"].max())
            recips = sorted(set(w["dest"]))
            total = float(w["amount"].sum())
            n = len(recips)
            sev = 0.55 + 0.25 * min(1.0, (n - p.fan_out_min) / p.fan_out_min)
            reasons = [f"{n} bénéficiaires distincts en {s1 - s0 + 1} h"]
            inflow = flows.inflow(acct, s0 - p.fan_window, s1)
            if inflow >= 0.7 * total:
                sev += 0.15
                reasons.append(f"fonds reçus juste avant ({fmt_amount(inflow)}) : transit")
            habitual = flows.distinct_recipients(acct, s0 - p.habit_window, s0 - 1) >= p.fan_out_min / 2
            if habitual:
                sev -= 0.25
                reasons.append("comportement habituel du compte (atténuant)")
            out.append(Detection(
                "fan_out", acct, [acct] + recips, w["tx_id"].astype(int).tolist(), s0, s1,
                total, clip01(sev),
                f"Le compte {acct} a effectué {len(w)} virements vers {n} comptes distincts "
                f"en {s1 - s0 + 1} h (total {fmt_amount(total)}) : " + ", ".join(reasons) + ".",
                {"n_recipients": n, "inflow_before": round(inflow, 2), "habitual": habitual},
            ))
    return out


# ------------------------------------------------------------------- gather-scatter
def detect_gather_scatter(tx: pd.DataFrame, p: GraphParams, flows: _Flows) -> list[Detection]:
    t = _p2p(tx, p)
    nsend = t.groupby("dest")["origin"].nunique()
    nrec = t.groupby("origin")["dest"].nunique()
    cands = set(nsend[nsend >= p.gs_in_min].index) & set(nrec[nrec >= p.gs_out_min].index)
    out: list[Detection] = []
    for acct in cands:
        g = flows.in_.get(acct)
        if g is None:
            continue
        steps, orig = g["step"].to_numpy(), g["origin"].to_numpy()
        for i, j in _dense_windows(steps, orig, p.gs_window, p.gs_in_min):
            w_in = g.iloc[i:j]
            s0, s1 = int(w_in["step"].min()), int(w_in["step"].max())
            in_sum = float(w_in["amount"].sum())
            w_out = flows._between(flows.p2p_out.get(acct), s0, s1 + p.gs_window)
            if w_out is None or w_out["dest"].nunique() < p.gs_out_min:
                continue
            out_sum = float(w_out["amount"].sum())
            if out_sum < p.gs_ratio * in_sum:
                continue
            n_in, n_out = w_in["origin"].nunique(), w_out["dest"].nunique()
            s_end = int(w_out["step"].max())
            sev = 0.80 + 0.10 * min(1.0, (n_in + n_out - 6) / 6) + 0.05 * (out_sum <= in_sum * 1.05)
            accounts = [acct] + sorted(set(w_in["origin"])) + sorted(set(w_out["dest"]))
            ids = sorted(set(w_in["tx_id"].astype(int)) | set(w_out["tx_id"].astype(int)))
            out.append(Detection(
                "gather_scatter", acct, accounts, ids, s0, s_end, in_sum + out_sum, clip01(sev),
                f"Le compte {acct} a reçu {fmt_amount(in_sum)} de {n_in} comptes puis "
                f"redistribué {fmt_amount(out_sum)} vers {n_out} comptes en "
                f"{s_end - s0 + 1} h.",
                {"n_senders": n_in, "n_recipients": n_out, "in_sum": round(in_sum, 2),
                 "out_sum": round(out_sum, 2)},
            ))
    return out


# --------------------------------------------------------------------------- cycles
def _time_respecting(hops: list[list[tuple]], window: int):
    """Meilleure suite d'arcs (pas croissants) parcourant le cycle, durée <= window."""
    best = None
    for first in hops[0]:
        seq, t = [first], first[0]
        for options in hops[1:]:
            nxt = next((e for e in options if e[0] >= t), None)
            if nxt is None:
                seq = None
                break
            seq.append(nxt)
            t = nxt[0]
        if seq is None:
            continue
        duration = seq[-1][0] - seq[0][0]
        if duration <= window and (best is None or duration < best[0]):
            best = (duration, seq)
    return best


def detect_cycles(tx: pd.DataFrame, p: GraphParams) -> list[Detection]:
    t = _p2p(tx, p).sort_values(["step", "tx_id"])
    if t.empty:
        return []
    edges: dict[tuple[str, str], list[tuple]] = defaultdict(list)
    for s, i, a, o, d in zip(t["step"], t["tx_id"], t["amount"], t["origin"], t["dest"]):
        if o != d:
            edges[(o, d)].append((int(s), int(i), float(a)))
    G = nx.DiGraph()
    G.add_edges_from(edges.keys())
    # Élagage : un nœud sans arc entrant ou sortant ne peut appartenir à un cycle.
    changed = True
    while changed:
        dead = [n for n in G.nodes if G.in_degree(n) == 0 or G.out_degree(n) == 0]
        changed = bool(dead)
        G.remove_nodes_from(dead)
    out: list[Detection] = []
    seen: set[frozenset] = set()
    count = 0
    for comp in nx.strongly_connected_components(G):
        if len(comp) < 2:
            continue
        H = G.subgraph(comp)
        for cyc in nx.simple_cycles(H, length_bound=p.cycle_max_len):
            count += 1
            if count > p.cycle_max_count:
                break
            L = len(cyc)
            best = None
            for r in range(L):
                rot = cyc[r:] + cyc[:r]
                hops = [edges[(rot[k], rot[(k + 1) % L])] for k in range(L)]
                cand = _time_respecting(hops, p.cycle_window)
                if cand and (best is None or cand[0] < best[0][0]):
                    best = (cand, rot)
            if best is None:
                continue
            (duration, seq), rot = best
            ids = frozenset(e[1] for e in seq)
            if ids in seen:
                continue
            seen.add(ids)
            amounts = [e[2] for e in seq]
            total = float(sum(amounts))
            similar = max(amounts) <= 1.3 * min(amounts)
            sev = 0.85 + 0.05 * similar + 0.05 * (duration <= 24)
            path = " → ".join(rot + [rot[0]])
            out.append(Detection(
                "cycle", rot[0], list(rot), sorted(ids), seq[0][0], seq[-1][0], total,
                clip01(sev),
                f"Transferts circulaires sur {L} comptes en {duration + 1} h : {path} "
                f"(montants de {fmt_amount(min(amounts))} à {fmt_amount(max(amounts))}).",
                {"length": L, "duration_h": duration + 1, "similar_amounts": similar,
                 "path": rot + [rot[0]]},
            ))
    return out


# --------------------------------------------------------------------------- chaînes
def detect_chains(tx: pd.DataFrame, p: GraphParams) -> list[Detection]:
    """Chemins temporels A→B→C→… où chaque compte transfère rapidement un montant
    proche de celui qu'il vient de recevoir (le dernier maillon peut être un retrait)."""
    base = tx.loc[tx["type"].isin(p.relational_types), REQUIRED]
    terminal = tx.loc[tx["type"] == "CASH_OUT", REQUIRED]
    nxt = pd.concat([base, terminal], ignore_index=True)
    left = base.rename(columns={c: f"{c}_1" for c in REQUIRED})
    right = nxt.rename(columns={c: f"{c}_2" for c in REQUIRED})
    links = left.merge(right, left_on="dest_1", right_on="origin_2")
    gap = links["step_2"] - links["step_1"]
    ratio = links["amount_2"] / links["amount_1"].clip(lower=1e-9)
    order_ok = (gap > 0) | ((gap == 0) & (links["tx_id_2"] > links["tx_id_1"]))
    links = links[order_ok & (gap <= p.chain_max_gap)
                  & (ratio >= p.chain_ratio_low) & (ratio <= p.chain_ratio_high)
                  & (links["dest_2"] != links["origin_1"])]
    if links.empty:
        return []
    needed = set(links["tx_id_1"].astype(int)) | set(links["tx_id_2"].astype(int))
    info = {int(r.tx_id): r for r in nxt[nxt["tx_id"].isin(needed)].itertuples(index=False)}
    links = links.sort_values(["step_1", "tx_id_1"])
    depth: dict[int, int] = defaultdict(lambda: 1)
    parent: dict[int, int] = {}
    has_next: set[int] = set()
    for a, b in zip(links["tx_id_1"].astype(int), links["tx_id_2"].astype(int)):
        has_next.add(a)
        if depth[a] + 1 > depth[b]:
            depth[b] = depth[a] + 1
            parent[b] = a
    paths = []
    for end, d in list(depth.items()):
        if d >= p.chain_min_tx and end not in has_next:
            path, cur = [end], end
            while cur in parent:
                cur = parent[cur]
                path.append(cur)
            paths.append(path[::-1])
    out: list[Detection] = []
    for path in sorted(paths, key=len, reverse=True):
        rows = [info[i] for i in path]
        accounts = [rows[0].origin] + [r.dest for r in rows]
        n = len(rows)
        amounts = [float(r.amount) for r in rows]
        cash_out = rows[-1].type == "CASH_OUT"
        sev = 0.60 + 0.08 * min(3, n - p.chain_min_tx) + 0.10 * cash_out
        s0, s1 = int(rows[0].step), int(rows[-1].step)
        out.append(Detection(
            "chain", accounts[0], accounts, [int(i) for i in path], s0, s1, float(sum(amounts)),
            clip01(sev),
            f"Chaîne de {n} transferts successifs en {s1 - s0 + 1} h : "
            f"{' → '.join(accounts)}" + (" puis retrait en espèces" if cash_out else "")
            + f" (de {fmt_amount(amounts[0])} à {fmt_amount(amounts[-1])}).",
            {"n_tx": n, "ends_with_cash_out": bool(cash_out), "path": accounts},
        ))
    return out


# ------------------------------------------------------------ interactions répétées
def detect_repeated(tx: pd.DataFrame, p: GraphParams, flows: _Flows) -> list[Detection]:
    t = _p2p(tx, p)
    counts = t.groupby(["origin", "dest"]).size()
    cands = counts[counts >= p.repeated_min].index
    if len(cands) == 0:
        return []
    sub = t.set_index(["origin", "dest"]).loc[cands].reset_index().sort_values(["step", "tx_id"])
    out: list[Detection] = []
    for (o, d), g in sub.groupby(["origin", "dest"], sort=False):
        steps = g["step"].to_numpy()
        i, n = 0, len(g)
        while i < n:
            end = int(np.searchsorted(steps, steps[i] + p.repeated_window, side="left"))
            if end - i >= p.repeated_min:
                w = g.iloc[i:end]
                s0, s1 = int(w["step"].min()), int(w["step"].max())
                amounts = w["amount"].to_numpy()
                cv = float(amounts.std() / max(amounts.mean(), 1e-9))
                k = len(w)
                sev = 0.50 + 0.30 * min(1.0, (k - p.repeated_min) / p.repeated_min) + 0.10 * (cv < 0.1)
                prior = flows._between(flows.p2p_out.get(o), s0 - p.habit_window, s0 - 1)
                habitual = prior is not None and int((prior["dest"] == d).sum()) >= p.repeated_min / 2
                if habitual:
                    sev -= 0.25
                total = float(amounts.sum())
                out.append(Detection(
                    "repeated", o, [o, d], w["tx_id"].astype(int).tolist(), s0, s1, total,
                    clip01(sev),
                    f"{k} virements de {o} vers {d} en {s1 - s0 + 1} h (total "
                    f"{fmt_amount(total)}, montants {'très similaires' if cv < 0.1 else 'variables'})"
                    + (" — relation habituelle (atténuant)." if habitual else "."),
                    {"count": k, "amount_cv": round(cv, 3), "habitual": bool(habitual)},
                ))
                i = end
            else:
                i += 1
    return out


def detect_graph_patterns(tx: pd.DataFrame, p: GraphParams | None = None) -> list[Detection]:
    """Exécute tous les détecteurs de structures sur les transactions fournies."""
    p = p or GraphParams()
    if tx.empty:
        return []
    flows = _Flows(tx, p)
    detections: list[Detection] = []
    detections += detect_fan_in(tx, p, flows)
    detections += detect_fan_out(tx, p, flows)
    detections += detect_gather_scatter(tx, p, flows)
    detections += detect_cycles(tx, p)
    detections += detect_chains(tx, p)
    detections += detect_repeated(tx, p, flows)
    return detections
