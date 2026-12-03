"""Schéma de référence des transactions (format PaySim).

Le format PaySim (https://www.kaggle.com/datasets/ealaxi/paysim1) est le format canonique
de la plateforme. Une colonne optionnelle ``transaction_id`` est acceptée ; si elle est
absente, un identifiant est généré à l'importation.
"""

from __future__ import annotations

TX_TYPES: tuple[str, ...] = ("CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER")

# Colonnes indispensables : sans elles, le fichier est rejeté.
REQUIRED_COLUMNS: tuple[str, ...] = ("step", "type", "amount", "nameOrig", "nameDest")

# Colonnes optionnelles : exploitées si présentes.
OPTIONAL_COLUMNS: tuple[str, ...] = (
    "transaction_id",
    "oldbalanceOrg",
    "newbalanceOrig",
    "oldbalanceDest",
    "newbalanceDest",
    "isFraud",
    "isFlaggedFraud",
)

PAYSIM_COLUMNS: tuple[str, ...] = (
    "step",
    "type",
    "amount",
    "nameOrig",
    "oldbalanceOrg",
    "newbalanceOrig",
    "nameDest",
    "oldbalanceDest",
    "newbalanceDest",
    "isFraud",
    "isFlaggedFraud",
)

# Correspondance colonnes CSV -> colonnes internes (snake_case).
CSV_TO_INTERNAL: dict[str, str] = {
    "transaction_id": "tx_ref",
    "step": "step",
    "type": "type",
    "amount": "amount",
    "nameOrig": "origin",
    "oldbalanceOrg": "oldbalance_org",
    "newbalanceOrig": "newbalance_orig",
    "nameDest": "dest",
    "oldbalanceDest": "oldbalance_dest",
    "newbalanceDest": "newbalance_dest",
    "isFraud": "is_fraud",
    "isFlaggedFraud": "is_flagged_fraud",
}

# Seuil de la règle historique PaySim (isFlaggedFraud) : TRANSFER > 200 000.
PAYSIM_FLAG_THRESHOLD = 200_000.0

# Un "pas" (step) PaySim correspond à une heure de simulation.
STEP_HOURS = 1
