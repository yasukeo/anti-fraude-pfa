"""Fixtures partagées par les tests."""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

# Environnement isolé : stockage temporaire, base SQLite dédiée, pas d'appel réseau.
_TMP = Path(tempfile.mkdtemp(prefix="fraud_tests_"))
os.environ["FRAUD_ENV"] = "test"
os.environ["STORAGE_DIR"] = str(_TMP)
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["DATABASE_URL"] = ""


def pytest_sessionfinish(session, exitstatus):  # pragma: no cover
    try:
        from app.database import engine

        engine.dispose()
    except Exception:
        pass
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture(scope="session")
def small_synthetic():
    """Petit jeu synthétique (format CSV PaySim) + vérité terrain des motifs."""
    from app.services.data.synthetic import SyntheticConfig, generate

    cfg = SyntheticConfig(
        n_customers=400, n_merchants=40, n_agents=10, n_businesses=4, n_employers=2,
        days=8, seed=7, n_account_takeover=15, n_fan_in=4, n_fan_out=4,
        n_gather_scatter=3, n_cycle=4, n_chain=4, n_repeated=3, n_burst=4,
    )
    df, patterns = generate(cfg)
    return df, patterns


@pytest.fixture(scope="session")
def small_dataset(small_synthetic):
    """Même jeu, au format interne trié chronologiquement."""
    from app.services.data.preprocessing import to_internal

    return to_internal(small_synthetic[0])


@pytest.fixture(scope="session")
def app_env(small_synthetic):
    """Application initialisée : utilisateurs, modèle entraîné, données importées et analysées."""
    from fastapi.testclient import TestClient

    from app.database import SessionLocal, init_db
    from app.main import app
    from app.models import User
    from app.security import hash_password
    from app.services.data.preprocessing import to_internal
    from app.services.ml.registry import get_registry
    from app.services.ml.training import train_and_compare
    from app.config import get_settings

    init_db()
    with SessionLocal() as db:
        db.add_all([
            User(username="admin", full_name="Admin Test", role="admin",
                 hashed_password=hash_password("Admin123!")),
            User(username="analyste", full_name="Analyste Test", role="analyst",
                 hashed_password=hash_password("Analyste123!")),
        ])
        db.commit()
    report = train_and_compare(to_internal(small_synthetic[0]), get_settings().models_dir,
                               version="test-model", log=lambda *a: None)
    get_registry().set_active(report["version"])

    csv_path = _TMP / "small.csv"
    small_synthetic[0].to_csv(csv_path, index=False)
    client = TestClient(app)
    client.__enter__()
    tokens = {}
    for u, p in (("admin", "Admin123!"), ("analyste", "Analyste123!")):
        r = client.post("/api/auth/login", json={"username": u, "password": p})
        assert r.status_code == 200, r.text
        tokens[u] = {"Authorization": f"Bearer {r.json()['access_token']}"}
    with csv_path.open("rb") as fh:
        r = client.post("/api/imports", headers=tokens["admin"],
                        files={"file": ("small.csv", fh, "text/csv")}, data={"analyze_after": "true"})
    assert r.status_code == 202, r.text
    yield {"client": client, "admin": tokens["admin"], "analyst": tokens["analyste"],
           "import_id": r.json()["id"], "csv": csv_path, "tmp": _TMP}
    client.__exit__(None, None, None)
