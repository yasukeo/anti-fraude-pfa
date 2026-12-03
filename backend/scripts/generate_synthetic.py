"""Génère un jeu de données synthétique au format PaySim avec scénarios de fraude injectés.

Exemples :
    python -m scripts.generate_synthetic                       # jeu par défaut (~30 jours)
    python -m scripts.generate_synthetic --customers 800 --days 10 --name demo_small
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from app.services.data.synthetic import SyntheticConfig, generate, save  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--customers", type=int, default=3000)
    parser.add_argument("--days", type=int, default=30)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--scale-fraud", type=float, default=1.0,
                        help="Multiplie le nombre de scénarios frauduleux.")
    parser.add_argument("--out", type=Path, default=BACKEND_DIR.parent / "data" / "synthetic")
    parser.add_argument("--name", default="transactions")
    args = parser.parse_args()

    base = SyntheticConfig()
    ratio = args.customers / base.n_customers * args.days / base.days * args.scale_fraud

    def scaled(n: int) -> int:
        return max(1, round(n * ratio))

    cfg = SyntheticConfig(
        n_customers=args.customers,
        days=args.days,
        seed=args.seed,
        n_merchants=max(20, round(base.n_merchants * args.customers / base.n_customers)),
        n_account_takeover=scaled(base.n_account_takeover),
        n_fan_in=scaled(base.n_fan_in),
        n_fan_out=scaled(base.n_fan_out),
        n_gather_scatter=scaled(base.n_gather_scatter),
        n_cycle=scaled(base.n_cycle),
        n_chain=scaled(base.n_chain),
        n_repeated=scaled(base.n_repeated),
        n_burst=scaled(base.n_burst),
    )
    t0 = time.time()
    df, patterns = generate(cfg)
    csv_path, truth_path = save(df, patterns, args.out, cfg, args.name)
    print(f"{len(df):,} transactions générées en {time.time() - t0:.1f}s")
    print(f"  taux de fraude      : {df['isFraud'].mean():.3%} ({int(df['isFraud'].sum())} tx)")
    print(f"  pas (heures)        : {df['step'].min()} -> {df['step'].max()}")
    print("  types               :", df["type"].value_counts().to_dict())
    counts: dict[str, int] = {}
    for p in patterns:
        counts[p["pattern_type"]] = counts.get(p["pattern_type"], 0) + 1
    print("  scénarios injectés  :", counts)
    print(f"  -> {csv_path}\n  -> {truth_path}")


if __name__ == "__main__":
    main()
