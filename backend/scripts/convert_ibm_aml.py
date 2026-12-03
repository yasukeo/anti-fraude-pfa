"""Convertit un jeu IBM AML (ex. HI-Small) au format PaySim de la plateforme.

    python -m scripts.convert_ibm_aml --trans ../data/PFA/HI-Small_Trans.csv \
        --patterns ../data/PFA/HI-Small_Patterns.txt --name ibm_hi_small

Produit data/ibm/<name>.csv et data/ibm/<name>_patterns_truth.json (vérité terrain).
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
sys.stdout.reconfigure(encoding="utf-8")

from app.services.data.ibm_aml import amount_check, convert, save  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trans", type=Path, required=True)
    parser.add_argument("--patterns", type=Path, default=None)
    parser.add_argument("--name", default="ibm_hi_small")
    parser.add_argument("--out", type=Path, default=BACKEND_DIR.parent / "data" / "ibm")
    args = parser.parse_args()
    t0 = time.time()
    df, patterns, stats = convert(args.trans, args.patterns)
    csv_path, truth_path = save(df, patterns, stats, args.out, args.name)
    print(f"{stats['rows']:,} opérations converties en {time.time() - t0:.0f}s "
          f"({stats['self_transfers_dropped']:,} auto-transferts écartés, dont "
          f"{stats['laundering_dropped']} de blanchiment)")
    print(f"  blanchiment : {stats['laundering']:,} ; pas {stats['steps']} depuis {stats['start']}")
    print(f"  motifs annotés retrouvés : {stats['patterns']} {stats['pattern_types']}")
    print(f"  montants (USD) : {amount_check(df)}")
    print(f"  -> {csv_path}\n  -> {truth_path}")


if __name__ == "__main__":
    main()
