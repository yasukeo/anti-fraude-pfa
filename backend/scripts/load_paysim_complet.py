"""Charge le jeu PaySim complet (6,36 M d'opérations) dans une base dédiée, puis l'analyse.

Le fichier est importé par tranches chronologiques afin de rester dans la mémoire d'un poste
ordinaire ; chaque tranche passe par le même contrôle qualité que l'import depuis l'interface.
La base actuelle n'est pas modifiée : le résultat est écrit dans une base séparée.

    python -m scripts.load_paysim_complet
    python -m scripts.load_paysim_complet --reset          # repart d'une base vide
    python -m scripts.load_paysim_complet --no-notify      # sans notifications clients

Pour l'utiliser ensuite : DATABASE_URL=sqlite:///storage/fraud_paysim_complet.db dans backend/.env.

Attention : le modèle paysim-v1 a été entraîné sur les pas 1 à 280 et validé sur les pas 281 à 354.
Sur ces périodes, les scores sont donc optimistes ; les performances honnêtes restent celles de la
période de test (pas 355 à 743).
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8")

DEFAULT_CSV = PROJECT_DIR / "data" / "PS_20174392719_1491204439457_log.csv"
DEFAULT_DB = BACKEND_DIR / "storage" / "fraud_paysim_complet.db"
DEFAULT_USERS = [
    ("admin", "Administrateur Plateforme", "admin@banque-demo.example", "admin", "Admin123!"),
    ("analyste", "Analyste Fraude", "analyste@banque-demo.example", "analyst", "Analyste123!"),
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB)
    parser.add_argument("--chunk", type=int, default=800_000, help="Lignes par tranche d'import.")
    parser.add_argument("--reset", action="store_true", help="Supprime la base cible avant le chargement.")
    parser.add_argument("--no-notify", action="store_true", help="N'envoie pas de notifications clients.")
    args = parser.parse_args()

    if not args.csv.exists():
        sys.exit(f"Fichier introuvable : {args.csv}")
    db_path = args.db.resolve()
    if args.reset:
        for suffix in ("", "-wal", "-shm"):
            Path(str(db_path) + suffix).unlink(missing_ok=True)
    # La base doit être choisie avant le premier import des modules de l'application.
    os.environ["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"

    import pandas as pd
    from sqlalchemy import func, select

    from app.database import SessionLocal, init_db
    from app.models import AnalysisRun, ImportJob, Transaction, User
    from app.security import hash_password
    from app.services.data.importer import run_import
    from app.services.ml.registry import get_registry
    from app.services.pipeline import run_analysis

    t_start = time.time()
    print(f"Base cible : {db_path}")
    print(f"Modèle actif : {get_registry().active_version()}")
    init_db()

    with SessionLocal() as db:
        for username, name, email, role, pwd in DEFAULT_USERS:
            if db.scalar(select(User).where(User.username == username)) is None:
                db.add(User(username=username, full_name=name, email=email, role=role,
                            hashed_password=hash_password(pwd)))
        db.commit()

        if (db.scalar(select(func.count(Transaction.id))) or 0) > 0:
            sys.exit("La base contient déjà des transactions : relancez avec --reset pour repartir de zéro.")

        parts_dir = PROJECT_DIR / "data" / "paysim_complet"
        parts_dir.mkdir(parents=True, exist_ok=True)
        total, offset = 0, 0
        for k, chunk in enumerate(pd.read_csv(args.csv, chunksize=args.chunk)):
            chunk.insert(0, "transaction_id", [f"PS{offset + i + 1:08d}" for i in range(len(chunk))])
            offset += len(chunk)
            part = parts_dir / f"paysim_part_{k + 1:02d}.csv"
            chunk.to_csv(part, index=False)
            steps = f"pas {int(chunk['step'].min())}-{int(chunk['step'].max())}"
            del chunk

            t0 = time.time()
            job = ImportJob(filename=part.name, stored_path=str(part))
            db.add(job)
            db.commit()
            run_import(db, job)
            print(f"Tranche {k + 1:02d} ({steps}) : {job.status}, {job.rows_imported:,} importées, "
                  f"{job.rows_rejected} rejetées ({time.time() - t0:.0f} s)", flush=True)
            if job.status != "completed":
                sys.exit(f"Import interrompu : {job.error}")
            total += job.rows_imported
            part.unlink(missing_ok=True)
        print(f"Import terminé : {total:,} transactions ({time.time() - t_start:.0f} s)", flush=True)

        print("Analyse complète (modèle, graphes, analyse temporelle, alertes)...", flush=True)
        t0 = time.time()
        run = AnalysisRun(params={"trigger": "load_paysim_complet"})
        db.add(run)
        db.commit()
        run_analysis(db, run, notify=not args.no_notify, log=lambda m: print("  " + m, flush=True))
        print(f"  Statut : {run.status} ({time.time() - t0:.0f} s)")
        if run.status != "completed":
            sys.exit(run.error)
        st = run.stats
        print(f"  Niveaux de risque : {st['levels']}")
        print(f"  Nouvelles alertes : {st['new_alerts']:,} ; notifications : {st['notifications']:,}")
        if "label_check" in st:
            lc = st["label_check"]
            print(f"  Contrôle (étiquettes, toutes périodes) : précision {lc['precision']:.2%}, "
                  f"rappel {lc['recall']:.2%} au niveau « élevé »")
    print(f"\nTerminé en {(time.time() - t_start) / 60:.0f} min.")


if __name__ == "__main__":
    main()
