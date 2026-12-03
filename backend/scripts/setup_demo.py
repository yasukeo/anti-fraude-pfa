"""Prépare une plateforme de démonstration complète.

Étapes : création des tables, comptes utilisateurs par défaut, génération du jeu
synthétique (si absent), entraînement du modèle (si aucun), import des transactions,
analyse complète (scores, motifs, alertes, notifications).

    python -m scripts.setup_demo                 # première installation
    python -m scripts.setup_demo --reset         # repart d'une base vide
    python -m scripts.setup_demo --csv ../data/raw/paysim_extrait.csv
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8")

from sqlalchemy import func, select  # noqa: E402

from app.config import PROJECT_DIR, get_settings  # noqa: E402

DEFAULT_USERS = [
    ("admin", "Administrateur Plateforme", "admin@banque-demo.example", "admin", "Admin123!"),
    ("analyste", "Analyste Fraude", "analyste@banque-demo.example", "analyst", "Analyste123!"),
]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=PROJECT_DIR / "data" / "synthetic" / "transactions.csv")
    parser.add_argument("--reset", action="store_true", help="Supprime la base existante.")
    parser.add_argument("--retrain", action="store_true", help="Réentraîne le modèle.")
    args = parser.parse_args()

    s = get_settings()
    db_file = s.storage_dir / ("fraud_test.db" if s.env == "test" else "fraud.db")
    if args.reset and db_file.exists():
        for suffix in ("", "-wal", "-shm"):
            Path(str(db_file) + suffix).unlink(missing_ok=True)
        print(f"Base supprimée : {db_file}")

    from app.database import SessionLocal, init_db
    from app.models import AnalysisRun, ImportJob, Transaction, User
    from app.security import hash_password
    from app.services.data.importer import run_import
    from app.services.ml.registry import get_registry
    from app.services.pipeline import run_analysis

    init_db()
    with SessionLocal() as db:
        for username, name, email, role, pwd in DEFAULT_USERS:
            if db.scalar(select(User).where(User.username == username)) is None:
                db.add(User(username=username, full_name=name, email=email, role=role,
                            hashed_password=hash_password(pwd)))
                print(f"Utilisateur créé : {username} / {pwd} ({role})")
        db.commit()

        if not args.csv.exists():
            print("Génération du jeu de données synthétique...")
            from app.services.data.synthetic import SyntheticConfig, generate, save

            cfg = SyntheticConfig()
            df, patterns = generate(cfg)
            save(df, patterns, args.csv.parent, cfg, args.csv.stem)

        reg = get_registry()
        if args.retrain or reg.active_version() is None:
            import json

            from app.services.data.preprocessing import load_csv
            from app.services.ml.training import train_and_compare

            print("Entraînement et comparaison des modèles...")
            truth = args.csv.with_name(args.csv.stem + "_patterns_truth.json")
            pattern_of = None
            if truth.exists():
                pattern_of = {t: p["pattern_type"] for p in json.loads(truth.read_text(encoding="utf-8"))["patterns"]
                              for t in p["transaction_ids"]}
            report = train_and_compare(load_csv(args.csv), s.models_dir, pattern_of=pattern_of)
            reg.set_active(report["version"])

        if (db.scalar(select(func.count(Transaction.id))) or 0) == 0:
            print(f"Import de {args.csv.name}...")
            t0 = time.time()
            job = ImportJob(filename=args.csv.name, stored_path=str(args.csv))
            db.add(job)
            db.commit()
            run_import(db, job)
            print(f"  {job.status} : {job.rows_imported:,} transactions importées, "
                  f"{job.rows_rejected} rejetées ({time.time() - t0:.1f}s)")
            if job.status != "completed":
                print("  Erreur :", job.error)
                return

        print("Analyse complète (modèle, graphes, analyse temporelle, alertes)...")
        t0 = time.time()
        run = AnalysisRun(params={"trigger": "setup_demo"})
        db.add(run)
        db.commit()
        run_analysis(db, run, log=lambda m: print("  " + m))
        print(f"  Statut : {run.status} ({time.time() - t0:.1f}s)")
        if run.status != "completed":
            print(run.error)
            return
        st = run.stats
        print(f"  Niveaux de risque : {st['levels']}")
        print(f"  Motifs : {st['patterns']}")
        print(f"  Nouvelles alertes : {st['new_alerts']} — notifications : {st['notifications']}")
        if "label_check" in st:
            lc = st["label_check"]
            print(f"  Contrôle (étiquettes) : précision {lc['precision']:.2%}, rappel {lc['recall']:.2%} "
                  f"au niveau « élevé »")
    print("\nPrêt. Lancez l'API : uvicorn app.main:app --reload  (http://localhost:8000/docs)")


if __name__ == "__main__":
    main()
