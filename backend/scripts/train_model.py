"""Entraîne et compare les approches de détection à partir d'un fichier CSV (format PaySim).

Exemples :
    python -m scripts.train_model --csv ../data/synthetic/transactions.csv
    python -m scripts.train_model --csv ../data/raw/PS_20174392719_1491204439457_log.csv

Le rapport (comparaison, importance des variables, analyse des erreurs) est écrit dans
storage/models/<version>/report.md ; la version produite devient la version active
sauf si --no-activate est passé.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8")

from app.config import get_settings  # noqa: E402
from app.services.data.preprocessing import load_csv  # noqa: E402
from app.services.ml.registry import get_registry  # noqa: E402
from app.services.ml.training import train_and_compare  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, required=True)
    parser.add_argument("--truth", type=Path, default=None,
                        help="Vérité terrain des scénarios (générateur synthétique).")
    parser.add_argument("--nrows", type=int, default=None)
    parser.add_argument("--version", default=None)
    parser.add_argument("--no-activate", action="store_true")
    args = parser.parse_args()

    tx = load_csv(args.csv, nrows=args.nrows)
    truth_path = args.truth or args.csv.with_name(args.csv.stem + "_patterns_truth.json")
    pattern_of = None
    if truth_path.exists():
        pattern_of = {}
        for p in json.loads(truth_path.read_text(encoding="utf-8"))["patterns"]:
            for t in p["transaction_ids"]:
                pattern_of[t] = p["pattern_type"]
    report = train_and_compare(tx, get_settings().models_dir, version=args.version,
                               pattern_of=pattern_of)
    if not args.no_activate:
        get_registry().set_active(report["version"])
        print(f"Version active : {report['version']}")


if __name__ == "__main__":
    main()
