"""Tests de l'espace client : rôle client, API de l'application et alertes d'urgence."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select


@pytest.fixture(scope="module")
def cenv(app_env):
    """Un client rattaché à un compte ayant au moins une alerte, et l'API client."""
    from app.client_main import app as client_app
    from app.database import SessionLocal
    from app.models import Account, AlertTransaction, Transaction

    with SessionLocal() as db:
        account_id = db.scalar(
            select(Transaction.origin_id)
            .join(AlertTransaction, AlertTransaction.transaction_id == Transaction.id)
            .join(Account, Account.id == Transaction.origin_id)
            .where(AlertTransaction.role == "primary", Account.kind == "customer"))
    assert account_id, "le jeu de test doit contenir une alerte sur un compte client"
    staff = app_env["client"]
    r = staff.post("/api/users", headers=app_env["admin"], json={
        "username": "client.demo", "full_name": "Client Démo", "role": "client",
        "password": "Client123!", "account_id": account_id})
    assert r.status_code == 201, r.text
    gw = TestClient(client_app)
    gw.__enter__()
    tok = gw.post("/api/auth/login", json={"username": "client.demo", "password": "Client123!"})
    assert tok.status_code == 200, tok.text
    yield {**app_env, "gw": gw, "account": account_id,
           "ctok": {"Authorization": f"Bearer {tok.json()['access_token']}"}}
    gw.__exit__(None, None, None)


def test_client_user_requires_a_customer_account(app_env):
    r = app_env["client"].post("/api/users", headers=app_env["admin"], json={
        "username": "sans.compte", "full_name": "Sans Compte", "role": "client", "password": "Client123!"})
    assert r.status_code == 422


def test_client_cannot_use_staff_platform(cenv):
    staff = cenv["client"]
    r = staff.post("/api/auth/login", json={"username": "client.demo", "password": "Client123!"})
    assert r.status_code == 403
    # même avec un jeton valide, aucune route du personnel n'est accessible
    assert staff.get("/api/transactions", headers=cenv["ctok"]).status_code == 403
    assert staff.get("/api/alerts", headers=cenv["ctok"]).status_code == 403


def test_staff_cannot_use_client_space(cenv):
    gw = cenv["gw"]
    assert gw.post("/api/auth/login", json={"username": "analyste", "password": "Analyste123!"}).status_code == 401
    assert gw.get("/api/client/me", headers=cenv["analyst"]).status_code == 403


def test_client_sees_only_own_account(cenv):
    gw = cenv["gw"]
    me = gw.get("/api/client/me", headers=cenv["ctok"]).json()
    assert me["account"]["id"] == cenv["account"]
    txs = gw.get("/api/client/transactions", headers=cenv["ctok"]).json()
    assert txs["total"] >= 1
    from app.database import SessionLocal
    from app.models import Transaction

    with SessionLocal() as db:
        for item in txs["items"]:
            t = db.scalar(select(Transaction).where(Transaction.tx_ref == item["ref"]))
            assert cenv["account"] in (t.origin_id, t.dest_id)


def test_client_response_reaches_the_analyst(cenv):
    gw = cenv["gw"]
    alerts = gw.get("/api/client/alerts", headers=cenv["ctok"]).json()
    assert alerts, "le client doit voir l'alerte qui le concerne"
    ref = alerts[0]["ref"]
    r = gw.post(f"/api/client/alerts/{ref}/reponse", headers=cenv["ctok"],
                json={"recognized": False, "comment": "Je n'ai pas fait ce virement"})
    assert r.status_code == 200 and r.json()["client_response"]["recognized"] is False
    history = cenv["client"].get(f"/api/alerts/{ref}", headers=cenv["analyst"]).json()["events"]
    assert any(e["event_type"] == "client_response" and "NE reconnaît PAS" in e["comment"] for e in history)
    # une alerte d'un autre compte est introuvable pour ce client
    assert gw.post("/api/client/alerts/ALT-999999/reponse", headers=cenv["ctok"],
                   json={"recognized": True}).status_code == 404


def test_urgent_push_notification(cenv, monkeypatch):
    import pywebpush

    sent = []
    monkeypatch.setattr(pywebpush, "webpush", lambda **kw: sent.append(kw))
    gw = cenv["gw"]
    assert gw.post("/api/client/push/abonnement", headers=cenv["ctok"],
                   json={"endpoint": "http://non-securise", "keys": {}}).status_code == 422
    r = gw.post("/api/client/push/abonnement", headers=cenv["ctok"], json={
        "endpoint": "https://push.example/abonnement-test", "keys": {"p256dh": "cle", "auth": "secret"}})
    assert r.status_code == 201
    assert gw.get("/api/client/push/cle-publique", headers=cenv["ctok"]).json()["public_key"]
    r = gw.post("/api/client/push/test", headers=cenv["ctok"])
    assert r.status_code == 200 and r.json() == {"delivered": 1, "devices": 1}
    assert sent and sent[0]["headers"]["Urgency"] == "high"
    assert '"urgent": true' in sent[0]["data"]
