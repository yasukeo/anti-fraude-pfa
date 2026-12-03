"""Construction des variables (features) pour la détection.

Trois familles de variables, conformément au cahier des charges :

* **transactionnelles** (T) : caractéristiques propres à l'opération, connues au
  moment où elle est soumise (type, montant, solde avant opération, heure...) ;
* **temporelles** (Tm) : comportement récent des comptes (fréquences, volumes,
  délais depuis la dernière opération, rupture par rapport à l'historique...) ;
* **relationnelles** (R) : structure du graphe transactionnel passé (relation
  déjà observée, réciprocité, nouveaux bénéficiaires, concentration de nouveaux
  émetteurs, transit des fonds...).

Toutes les variables temporelles et relationnelles sont **causales** : elles ne
dépendent que des transactions des pas strictement antérieurs (cf. ``causal.py``).

Une quatrième famille, ``post_transaction`` (soldes après opération), est calculée
uniquement pour l'étude de la fuite d'information : elle n'est jamais utilisée par
défaut car ces valeurs ne sont connues qu'après l'exécution de l'opération.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.services.data.schema import TX_TYPES
from app.services.features.causal import CausalCounter

H_1, H_6, H_24, H_7D = 1, 6, 24, 168

TRANSACTIONAL = [
    "amount_log",
    *[f"type_{t}" for t in TX_TYPES],
    "oldbalance_org_log",
    "oldbalance_dest_log",
    "amount_to_balance",
    "empties_account",
    "dest_is_merchant",
    "dest_balance_zero",
    "hour",
]
TEMPORAL = [
    "orig_out_count_1h",
    "orig_out_count_24h",
    "orig_out_count_7d",
    "orig_out_sum_24h_log",
    "orig_in_count_24h",
    "orig_in_sum_24h_log",
    "orig_hours_since_last_out",
    "orig_hours_since_last_in",
    "orig_amount_vs_mean",
    "orig_burst_ratio",
    "orig_account_age_h",
    "dest_in_count_6h",
    "dest_in_count_24h",
    "dest_in_sum_24h_log",
    "dest_out_count_24h",
    "dest_hours_since_last_in",
]
RELATIONAL = [
    "pair_prev_count",
    "pair_is_new",
    "reverse_pair_prev_count",
    "orig_distinct_benef_all",
    "orig_new_benef_24h",
    "orig_new_senders_24h",
    "dest_distinct_senders_all",
    "dest_new_senders_24h",
    "dest_distinct_benef_all",
    "pass_through_ratio",
]
POST_TRANSACTION = ["balance_error_orig", "balance_error_dest"]

FEATURE_GROUPS: dict[str, list[str]] = {
    "transactional": TRANSACTIONAL,
    "temporal": TEMPORAL,
    "relational": RELATIONAL,
    "post_transaction": POST_TRANSACTION,
}

# Libellés lisibles (utilisés pour les explications, l'interface et l'assistant).
FEATURE_LABELS: dict[str, str] = {
    "amount_log": "Montant de l'opération",
    "type_CASH_IN": "Type : dépôt (CASH_IN)",
    "type_CASH_OUT": "Type : retrait (CASH_OUT)",
    "type_DEBIT": "Type : débit (DEBIT)",
    "type_PAYMENT": "Type : paiement marchand (PAYMENT)",
    "type_TRANSFER": "Type : virement (TRANSFER)",
    "oldbalance_org_log": "Solde de l'émetteur avant l'opération",
    "oldbalance_dest_log": "Solde du bénéficiaire avant l'opération",
    "amount_to_balance": "Montant rapporté au solde de l'émetteur",
    "empties_account": "L'opération vide le compte émetteur",
    "dest_is_merchant": "Bénéficiaire marchand",
    "dest_balance_zero": "Bénéficiaire au solde nul avant l'opération",
    "hour": "Heure de l'opération",
    "orig_out_count_1h": "Nb d'opérations émises par l'émetteur (1 h précédente)",
    "orig_out_count_24h": "Nb d'opérations émises par l'émetteur (24 h précédentes)",
    "orig_out_count_7d": "Nb d'opérations émises par l'émetteur (7 j précédents)",
    "orig_out_sum_24h_log": "Montant émis par l'émetteur (24 h précédentes)",
    "orig_in_count_24h": "Nb d'opérations reçues par l'émetteur (24 h précédentes)",
    "orig_in_sum_24h_log": "Montant reçu par l'émetteur (24 h précédentes)",
    "orig_hours_since_last_out": "Heures depuis la dernière émission de l'émetteur",
    "orig_hours_since_last_in": "Heures depuis la dernière réception de l'émetteur",
    "orig_amount_vs_mean": "Montant / montant moyen habituel de l'émetteur",
    "orig_burst_ratio": "Pic d'activité de l'émetteur (24 h vs moyenne 7 j)",
    "orig_account_age_h": "Ancienneté observée du compte émetteur (heures)",
    "dest_in_count_6h": "Nb d'opérations reçues par le bénéficiaire (6 h précédentes)",
    "dest_in_count_24h": "Nb d'opérations reçues par le bénéficiaire (24 h précédentes)",
    "dest_in_sum_24h_log": "Montant reçu par le bénéficiaire (24 h précédentes)",
    "dest_out_count_24h": "Nb d'opérations émises par le bénéficiaire (24 h précédentes)",
    "dest_hours_since_last_in": "Heures depuis la dernière réception du bénéficiaire",
    "pair_prev_count": "Nb d'opérations antérieures entre ces deux comptes",
    "pair_is_new": "Première relation entre ces deux comptes",
    "reverse_pair_prev_count": "Nb d'opérations antérieures en sens inverse",
    "orig_distinct_benef_all": "Nb de bénéficiaires distincts de l'émetteur (historique)",
    "orig_new_benef_24h": "Nouveaux bénéficiaires de l'émetteur (24 h précédentes)",
    "orig_new_senders_24h": "Nouveaux émetteurs vers l'émetteur (24 h précédentes)",
    "dest_distinct_senders_all": "Nb d'émetteurs distincts vers le bénéficiaire (historique)",
    "dest_new_senders_24h": "Nouveaux émetteurs vers le bénéficiaire (24 h précédentes)",
    "dest_distinct_benef_all": "Nb de bénéficiaires distincts du bénéficiaire (historique)",
    "pass_through_ratio": "Fonds reçus récemment / montant émis (transit des fonds)",
    "balance_error_orig": "Écart de solde émetteur (post-opération)",
    "balance_error_dest": "Écart de solde bénéficiaire (post-opération)",
}


def feature_columns(groups: list[str]) -> list[str]:
    cols: list[str] = []
    for g in groups:
        cols.extend(FEATURE_GROUPS[g])
    return cols


def _log(x: np.ndarray) -> np.ndarray:
    return np.log1p(np.clip(x, 0, None))


def build_features(tx: pd.DataFrame) -> pd.DataFrame:
    """Calcule toutes les familles de variables.

    ``tx`` doit contenir (colonnes internes) : step, type, amount, origin, dest et,
    si disponibles, oldbalance_org, newbalance_orig, oldbalance_dest, newbalance_dest.
    L'ordre des lignes est conservé (index identique en sortie).
    """
    n = len(tx)
    out = pd.DataFrame(index=tx.index)
    if n == 0:
        for c in feature_columns(list(FEATURE_GROUPS)):
            out[c] = pd.Series(dtype=float)
        return out

    step = tx["step"].to_numpy(dtype=np.int64)
    amount = tx["amount"].to_numpy(dtype=np.float64)
    typ = tx["type"].astype(str).to_numpy()
    origin = tx["origin"].astype(str).to_numpy()
    dest = tx["dest"].astype(str).to_numpy()

    def col(name: str) -> np.ndarray:
        if name in tx.columns:
            return pd.to_numeric(tx[name], errors="coerce").to_numpy(dtype=np.float64)
        return np.full(n, np.nan)

    ob_o, nb_o, ob_d, nb_d = (col("oldbalance_org"), col("newbalance_orig"),
                              col("oldbalance_dest"), col("newbalance_dest"))

    # ------------------------------------------------------------ transactionnelles
    out["amount_log"] = _log(amount)
    for t in TX_TYPES:
        out[f"type_{t}"] = (typ == t).astype(np.int8)
    out["oldbalance_org_log"] = _log(ob_o)
    out["oldbalance_dest_log"] = _log(ob_d)
    out["amount_to_balance"] = np.clip(amount / (np.nan_to_num(ob_o, nan=0.0) + 1.0), 0, 100)
    out["empties_account"] = (
        (ob_o > 0) & (amount >= 0.99 * ob_o) & (typ != "CASH_IN")
    ).astype(np.int8)
    is_merchant = tx["dest"].astype(str).str.startswith("M").to_numpy(dtype=bool)
    out["dest_is_merchant"] = is_merchant.astype(np.int8)
    out["dest_balance_zero"] = ((np.nan_to_num(ob_d, nan=-1.0) == 0) & ~is_merchant).astype(np.int8)
    out["hour"] = (step % 24).astype(np.int8)

    # ------------------------------------------------------- index des comptes/paires
    acc_codes, _ = pd.factorize(np.concatenate([origin, dest]))
    o_code = acc_codes[:n].astype(np.int64)
    d_code = acc_codes[n:].astype(np.int64)
    n_acc = np.int64(acc_codes.max() + 1)
    pair_raw = o_code * n_acc + d_code
    pair_id, pair_uniques = pd.factorize(pair_raw)
    pair_id = pair_id.astype(np.int64)
    rev_raw = d_code * n_acc + o_code
    rev_id = pd.Index(pair_uniques).get_indexer(rev_raw).astype(np.int64)

    # Première occurrence de chaque paire (dans l'ordre chronologique).
    order = np.lexsort((np.arange(n), step))
    first_of_pair = np.zeros(n, dtype=np.float64)
    seen = pd.Series(pair_id[order]).duplicated().to_numpy()
    first_of_pair[order[~seen]] = 1.0

    # ------------------------------------------------------------------ compteurs
    # Événements "sortants" (clé = émetteur) et "entrants" (clé = bénéficiaire).
    out_ctr = CausalCounter(o_code, step, {"amount": amount, "new_pair": first_of_pair})
    in_ctr = CausalCounter(d_code, step, {"amount": amount, "new_pair": first_of_pair})
    pair_ctr = CausalCounter(pair_id, step)
    all_ctr = CausalCounter(np.concatenate([o_code, d_code]), np.concatenate([step, step]))

    # --------------------------------------------------------------- temporelles
    out["orig_out_count_1h"] = out_ctr.window("n", o_code, step, H_1)
    out["orig_out_count_24h"] = out_ctr.window("n", o_code, step, H_24)
    out["orig_out_count_7d"] = out_ctr.window("n", o_code, step, H_7D)
    out["orig_out_sum_24h_log"] = _log(out_ctr.window("amount", o_code, step, H_24))
    orig_in_count_24h = in_ctr.window("n", o_code, step, H_24)
    orig_in_sum_24h = in_ctr.window("amount", o_code, step, H_24)
    out["orig_in_count_24h"] = orig_in_count_24h
    out["orig_in_sum_24h_log"] = _log(orig_in_sum_24h)
    out["orig_hours_since_last_out"] = step - out_ctr.last_step_before(o_code, step)
    out["orig_hours_since_last_in"] = step - in_ctr.last_step_before(o_code, step)
    past_out_n = out_ctr.before("n", o_code, step)
    past_out_sum = out_ctr.before("amount", o_code, step)
    with np.errstate(divide="ignore", invalid="ignore"):
        mean_out = np.where(past_out_n > 0, past_out_sum / np.maximum(past_out_n, 1), np.nan)
        out["orig_amount_vs_mean"] = np.clip(amount / mean_out, 0, 1000)
    out["orig_burst_ratio"] = out["orig_out_count_24h"] / (out["orig_out_count_7d"] / 7.0 + 0.5)
    # Ancienneté observée : écart avec le premier pas où le compte apparaît (avant s).
    first_seen = all_ctr.s[np.searchsorted(all_ctr.k, o_code, side="left").clip(0, len(all_ctr.k) - 1)]
    has_hist = all_ctr.before("n", o_code, step) > 0
    out["orig_account_age_h"] = np.where(has_hist, step - first_seen, 0)

    out["dest_in_count_6h"] = in_ctr.window("n", d_code, step, H_6)
    out["dest_in_count_24h"] = in_ctr.window("n", d_code, step, H_24)
    out["dest_in_sum_24h_log"] = _log(in_ctr.window("amount", d_code, step, H_24))
    out["dest_out_count_24h"] = out_ctr.window("n", d_code, step, H_24)
    out["dest_hours_since_last_in"] = step - in_ctr.last_step_before(d_code, step)

    # ------------------------------------------------------------- relationnelles
    pair_prev = pair_ctr.before("n", pair_id, step)
    out["pair_prev_count"] = pair_prev
    out["pair_is_new"] = (pair_prev == 0).astype(np.int8)
    out["reverse_pair_prev_count"] = np.where(
        rev_id >= 0, pair_ctr.before("n", np.maximum(rev_id, 0), step), 0.0
    )
    out["orig_distinct_benef_all"] = out_ctr.before("new_pair", o_code, step)
    out["orig_new_benef_24h"] = out_ctr.window("new_pair", o_code, step, H_24)
    out["orig_new_senders_24h"] = in_ctr.window("new_pair", o_code, step, H_24)
    out["dest_distinct_senders_all"] = in_ctr.before("new_pair", d_code, step)
    out["dest_new_senders_24h"] = in_ctr.window("new_pair", d_code, step, H_24)
    out["dest_distinct_benef_all"] = out_ctr.before("new_pair", d_code, step)
    with np.errstate(divide="ignore", invalid="ignore"):
        out["pass_through_ratio"] = np.where(
            typ == "CASH_IN", 0.0, np.clip(orig_in_sum_24h / np.maximum(amount, 1.0), 0, 10)
        )

    # ------------------------------------------- post-opération (étude de fuite)
    with np.errstate(invalid="ignore"):
        sign = np.where(typ == "CASH_IN", -1.0, 1.0)
        out["balance_error_orig"] = ob_o - sign * amount - nb_o
        dest_sign = np.where(typ == "CASH_IN", -1.0, 1.0)
        out["balance_error_dest"] = np.where(is_merchant, np.nan, ob_d + dest_sign * amount - nb_d)

    return out.astype(np.float32)
