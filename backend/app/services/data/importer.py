"""Importation des fichiers de transactions et contrôle de la qualité (section 5.2).

Niveaux de contrôle :
1. **Fichier** : lisibilité CSV, présence des colonnes obligatoires. Un fichier
   incompatible est rejeté en bloc.
2. **Ligne** : types, valeurs autorisées, montants positifs, identifiants, doublons.
   Les lignes invalides sont écartées et décrites dans le rapport ; si plus de la moitié
   des lignes sont invalides, le fichier est rejeté.
3. **Cohérence** (avertissements, sans rejet) : incohérences de soldes, marchand émetteur,
   paiement vers un non-marchand, doublons exacts.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Account, ImportJob, Transaction
from app.services.data.preprocessing import to_internal
from app.services.data.schema import OPTIONAL_COLUMNS, REQUIRED_COLUMNS, TX_TYPES

MAX_REJECTION_RATE = 0.5


class FileRejected(Exception):
    """Fichier incompatible (format, colonnes...)."""


def read_csv_file(path: Path) -> pd.DataFrame:
    try:
        df = pd.read_csv(path, dtype=str, keep_default_na=False, na_values=[""])
    except UnicodeDecodeError:
        df = pd.read_csv(path, dtype=str, keep_default_na=False, na_values=[""], encoding="latin-1")
    except (pd.errors.ParserError, pd.errors.EmptyDataError, ValueError) as exc:
        raise FileRejected(f"Fichier illisible ou non CSV : {exc}") from exc
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        raise FileRejected(
            "Format incompatible : colonnes obligatoires manquantes : " + ", ".join(missing)
            + f". Colonnes attendues : {', '.join(REQUIRED_COLUMNS)} "
            f"(optionnelles : {', '.join(OPTIONAL_COLUMNS)})."
        )
    if df.empty:
        raise FileRejected("Le fichier ne contient aucune transaction.")
    return df


def validate(df: pd.DataFrame, existing_refs: set[str] | None = None) -> tuple[pd.DataFrame, dict]:
    """Valide les lignes. Renvoie (lignes valides au format CSV, rapport qualité)."""
    n = len(df)
    reasons = pd.Series([""] * n, index=df.index, dtype=object)

    def flag(mask: pd.Series, msg: str) -> None:
        mask = mask.fillna(True) if mask.dtype == object else mask
        reasons[mask & (reasons == "")] = msg

    step = pd.to_numeric(df["step"], errors="coerce")
    flag(step.isna() | (step < 0) | (step != step.round()), "pas (step) invalide")
    typ = df["type"].astype(str).str.strip().str.upper()
    flag(~typ.isin(TX_TYPES), "type d'opération inconnu")
    amount = pd.to_numeric(df["amount"], errors="coerce")
    flag(amount.isna() | (amount <= 0), "montant manquant ou non positif")
    orig = df["nameOrig"].fillna("").astype(str).str.strip()
    dest = df["nameDest"].fillna("").astype(str).str.strip()
    flag((orig == "") | (orig.str.len() > 40), "compte émetteur invalide")
    flag((dest == "") | (dest.str.len() > 40), "compte bénéficiaire invalide")
    flag(orig == dest, "émetteur et bénéficiaire identiques")
    for c in ("oldbalanceOrg", "newbalanceOrig", "oldbalanceDest", "newbalanceDest"):
        if c in df.columns:
            v = pd.to_numeric(df[c], errors="coerce")
            flag(df[c].notna() & (v.isna() | (v < 0)), f"solde invalide ({c})")
    for c in ("isFraud", "isFlaggedFraud"):
        if c in df.columns:
            v = pd.to_numeric(df[c], errors="coerce")
            flag(df[c].notna() & ~v.isin([0, 1]), f"indicateur {c} invalide (0/1 attendu)")
    if "transaction_id" in df.columns:
        ref = df["transaction_id"].fillna("").astype(str).str.strip()
        flag(ref == "", "identifiant de transaction manquant")
        flag(ref.duplicated(keep="first") & (ref != ""), "identifiant de transaction en double")
        if existing_refs:
            flag(ref.isin(existing_refs), "transaction déjà importée")

    invalid = reasons != ""
    valid = df[~invalid].copy()
    valid["type"] = typ[~invalid]

    # ----------------------------------------------- avertissements de cohérence
    warnings: dict[str, int] = {}
    v_amount = pd.to_numeric(valid["amount"], errors="coerce")
    if {"oldbalanceOrg", "newbalanceOrig"} <= set(valid.columns):
        ob = pd.to_numeric(valid["oldbalanceOrg"], errors="coerce")
        nb = pd.to_numeric(valid["newbalanceOrig"], errors="coerce")
        sign = np.where(valid["type"] == "CASH_IN", -1.0, 1.0)
        err = (ob - sign * v_amount - nb).abs()
        warnings["incoherences_solde_emetteur"] = int((err > 0.01 * np.maximum(v_amount, 1)).sum())
    warnings["marchand_emetteur"] = int(valid["nameOrig"].astype(str).str.startswith("M").sum())
    warnings["paiement_vers_non_marchand"] = int(
        ((valid["type"] == "PAYMENT") & ~valid["nameDest"].astype(str).str.startswith("M")).sum())
    warnings["doublons_exacts"] = int(valid.drop(columns=[c for c in ["transaction_id"]
                                                          if c in valid.columns]).duplicated().sum())

    stats: dict = {
        "step_min": int(pd.to_numeric(valid["step"]).min()) if len(valid) else None,
        "step_max": int(pd.to_numeric(valid["step"]).max()) if len(valid) else None,
        "types": valid["type"].value_counts().to_dict(),
        "amount": {
            "min": float(v_amount.min()) if len(valid) else None,
            "median": float(v_amount.median()) if len(valid) else None,
            "max": float(v_amount.max()) if len(valid) else None,
            "total": float(v_amount.sum()) if len(valid) else 0.0,
        },
        "accounts": int(pd.concat([valid["nameOrig"], valid["nameDest"]]).nunique()) if len(valid) else 0,
    }
    if "isFraud" in valid.columns:
        f = pd.to_numeric(valid["isFraud"], errors="coerce")
        stats["labels_available"] = bool(f.notna().any())
        stats["fraud_count"] = int(f.fillna(0).sum())
        stats["fraud_rate"] = round(float(f.fillna(0).mean()), 6) if len(valid) else 0.0
    else:
        stats["labels_available"] = False

    rejected_samples = [
        {"line": int(i) + 2, "reason": reasons[i],
         "data": {k: (None if pd.isna(v) else str(v)) for k, v in df.loc[i].items()}}
        for i in reasons[invalid].index[:20]
    ]
    report = {
        "rows_total": n,
        "rows_valid": int((~invalid).sum()),
        "rows_rejected": int(invalid.sum()),
        "rejection_reasons": reasons[invalid].value_counts().to_dict(),
        "rejected_samples": rejected_samples,
        "warnings": warnings,
        "columns": list(df.columns),
        "optional_columns_present": [c for c in OPTIONAL_COLUMNS if c in df.columns],
        "stats": stats,
    }
    return valid, report


def fictitious_contact(account_id: str) -> tuple[str, str, str]:
    """Coordonnées FICTIVES et déterministes (domaine réservé .example, numéros de test)."""
    h = int(hashlib.sha256(account_id.encode()).hexdigest(), 16)
    return (f"Client {account_id}", f"{account_id.lower()}@client.example",
            f"+2126{h % 10**8:08d}")


def _existing_refs(db: Session, refs: list[str]) -> set[str]:
    found: set[str] = set()
    for i in range(0, len(refs), 5000):
        chunk = refs[i:i + 5000]
        found.update(db.scalars(select(Transaction.tx_ref).where(Transaction.tx_ref.in_(chunk))))
    return found


def insert_transactions(db: Session, valid_csv: pd.DataFrame, job_id: int | None) -> int:
    """Insère les transactions valides (et les comptes nouveaux). Renvoie le nombre inséré."""
    tx = to_internal(valid_csv)
    if tx.empty:
        return 0
    start: datetime = get_settings().dataset_start
    if "tx_ref" not in tx.columns:
        tx["tx_ref"] = [f"TXI{job_id or 0:04d}{i:08d}" for i in range(1, len(tx) + 1)]

    # ------------------------------------------------------------------ comptes
    acc = pd.concat([
        tx[["origin", "step"]].rename(columns={"origin": "id"}),
        tx[["dest", "step"]].rename(columns={"dest": "id"}),
    ])
    span = acc.groupby("id")["step"].agg(["min", "max"])
    ids = span.index.tolist()
    existing: dict[str, Account] = {}
    for i in range(0, len(ids), 5000):
        for a in db.scalars(select(Account).where(Account.id.in_(ids[i:i + 5000]))):
            existing[a.id] = a
    new_rows = []
    for acc_id, (smin, smax) in span.iterrows():
        a = existing.get(acc_id)
        if a is None:
            merchant = str(acc_id).startswith("M")
            name, email, phone = fictitious_contact(str(acc_id))
            new_rows.append({
                "id": acc_id, "kind": "merchant" if merchant else "customer",
                "holder_name": None if merchant else name,
                "email": None if merchant else email,
                "phone": None if merchant else phone,
                "first_step": int(smin), "last_step": int(smax),
            })
        else:
            a.first_step = min(a.first_step or int(smin), int(smin))
            a.last_step = max(a.last_step or int(smax), int(smax))
    for i in range(0, len(new_rows), 20_000):
        db.execute(insert(Account), new_rows[i:i + 20_000])

    # ------------------------------------------------------------- transactions
    def opt(col: str) -> list:
        if col not in tx.columns:
            return [None] * len(tx)
        return [None if pd.isna(v) else float(v) for v in tx[col]]

    def opt_int(col: str) -> list:
        if col not in tx.columns:
            return [None] * len(tx)
        return [None if pd.isna(v) else int(v) for v in tx[col]]

    occurred = [start + timedelta(hours=int(s)) for s in tx["step"]]
    cols = {
        "tx_ref": tx["tx_ref"].astype(str).tolist(),
        "step": tx["step"].astype(int).tolist(),
        "occurred_at": occurred,
        "type": tx["type"].tolist(),
        "amount": tx["amount"].astype(float).tolist(),
        "origin_id": tx["origin"].tolist(),
        "dest_id": tx["dest"].tolist(),
        "oldbalance_org": opt("oldbalance_org"),
        "newbalance_orig": opt("newbalance_orig"),
        "oldbalance_dest": opt("oldbalance_dest"),
        "newbalance_dest": opt("newbalance_dest"),
        "is_fraud": opt_int("is_fraud"),
        "is_flagged_fraud": opt_int("is_flagged_fraud"),
    }
    rows = [dict(zip(cols, vals)) for vals in zip(*cols.values())]
    for r in rows:
        r["import_job_id"] = job_id
    for i in range(0, len(rows), 20_000):
        db.execute(insert(Transaction), rows[i:i + 20_000])
    db.commit()
    return len(rows)


def run_import(db: Session, job: ImportJob) -> ImportJob:
    """Exécute un import complet (lecture, validation, insertion) et met à jour le job."""
    job.status = "running"
    db.commit()
    try:
        df = read_csv_file(Path(job.stored_path))
        refs = (df["transaction_id"].dropna().astype(str).str.strip().tolist()
                if "transaction_id" in df.columns else [])
        valid, report = validate(df, _existing_refs(db, refs) if refs else None)
        job.rows_total = report["rows_total"]
        job.rows_rejected = report["rows_rejected"]
        job.quality_report = report
        if report["rows_valid"] == 0 or report["rows_rejected"] / max(report["rows_total"], 1) > MAX_REJECTION_RATE:
            job.status = "rejected"
            job.error = (f"Fichier rejeté : {report['rows_rejected']} lignes invalides sur "
                         f"{report['rows_total']}.")
        else:
            job.rows_imported = insert_transactions(db, valid, job.id)
            job.status = "completed"
    except FileRejected as exc:
        db.rollback()
        job.status = "rejected"
        job.error = str(exc)
        job.quality_report = {"file_error": str(exc)}
    except Exception as exc:  # pragma: no cover - erreur inattendue
        db.rollback()
        job.status = "failed"
        job.error = f"Erreur inattendue : {exc}"
    job.finished_at = datetime.now()
    db.commit()
    return job
