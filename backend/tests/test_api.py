"""Tests fonctionnels de la plateforme (section 10.2) — un test par scénario attendu."""

from __future__ import annotations

import io

import pytest


@pytest.fixture(scope="module")
def env(app_env):
    return app_env


def _c(env):
    return env["client"]


# ------------------------------------------------- Scénario 1 : import et préparation
def test_import_completed_and_analysis_ran(env):
    c = _c(env)
    job = c.get(f"/api/imports/{env['import_id']}", headers=env["admin"]).json()
    assert job["status"] == "completed"
    assert job["rows_imported"] == job["rows_total"] > 1000
    assert job["quality_report"]["stats"]["labels_available"] is True
    runs = c.get("/api/analysis/runs", headers=env["admin"]).json()
    assert runs and runs[0]["status"] == "completed", runs[0].get("error")
    assert runs[0]["stats"]["new_alerts"] > 0


def test_import_rejects_incorrect_files(env):
    c, h = _c(env), env["admin"]
    r = c.post("/api/imports", headers=h, files={"file": ("x.txt", io.BytesIO(b"a,b\n1,2"), "text/plain")})
    assert r.status_code == 415
    bad = b"step,type,montant\n1,TRANSFER,100\n"
    r = c.post("/api/imports", headers=h, files={"file": ("bad.csv", io.BytesIO(bad), "text/csv")},
               data={"analyze_after": "false"})
    job = c.get(f"/api/imports/{r.json()['id']}", headers=h).json()
    assert job["status"] == "rejected" and "colonnes obligatoires manquantes" in job["error"]
    mixed = (b"step,type,amount,nameOrig,nameDest\n"
             b"1,TRANSFER,100,C1,C2\n2,PAYMENT,50,C1,M9\n3,BOGUS,10,C1,C2\n4,TRANSFER,-5,C1,C2\n"
             b"5,TRANSFER,30,C3,C3\n6,CASH_OUT,70,C2,C4\n7,CASH_IN,90,C5,C4\n")
    r = c.post("/api/imports", headers=h, files={"file": ("mixed.csv", io.BytesIO(mixed), "text/csv")},
               data={"analyze_after": "false"})
    job = c.get(f"/api/imports/{r.json()['id']}", headers=h).json()
    assert job["status"] == "completed"
    assert job["rows_imported"] == 4 and job["rows_rejected"] == 3
    reasons = job["quality_report"]["rejection_reasons"]
    assert "type d'opération inconnu" in reasons and "montant manquant ou non positif" in reasons


# ------------------------------------------ Scénario 2 : détection d'une transaction
def test_transaction_has_risk_score_and_explanations(env):
    c, h = _c(env), env["analyst"]
    res = c.get("/api/transactions", params={"risk_level": "high", "sort": "risk"}, headers=h).json()
    assert res["total"] > 0
    ref = res["items"][0]["tx_ref"]
    d = c.get(f"/api/transactions/{ref}", headers=h).json()
    a = d["assessment"]
    assert a["risk_level"] == "high" and 70 <= a["risk_score"] <= 100
    assert a["reasons"], "un signalement doit être motivé"
    assert d["origin_account"]["email"] is None or "***" in d["origin_account"]["email"]


def test_on_demand_scoring_and_persisted_alert(env):
    c, h = _c(env), env["analyst"]
    tx = c.get("/api/transactions", params={"type": "TRANSFER", "page_size": 1}, headers=h).json()["items"][0]
    body = {"type": "TRANSFER", "amount": 480000, "origin": tx["origin"], "dest": "C999000111",
            "oldbalance_org": 480000, "oldbalance_dest": 0}
    r = c.post("/api/detection/score", json=body, headers=h)
    assert r.status_code == 200, r.text
    res = r.json()
    assert 0 <= res["risk_score"] <= 100 and res["persisted"] is False
    assert res["ml_probability"] is not None
    r = c.post("/api/detection/score", json=body | {"persist": True}, headers=h).json()
    assert r["persisted"] and r["tx_ref"].startswith("TXS")
    if r["risk_level"] == "high":
        assert r["alert_ref"] and r["alert_ref"].startswith("ALT-")


# --------------------------------------- Scénario 3 : relations transactionnelles
def test_graph_exploration(env):
    c, h = _c(env), env["analyst"]
    alert = c.get("/api/alerts", params={"sort": "risk"}, headers=h).json()["items"][0]
    g = c.get("/api/graph/subgraph", params={"alert_ref": alert["alert_ref"]}, headers=h).json()
    assert g["nodes"] and g["edges"]
    assert any(e["highlight"] for e in g["edges"])
    node = g["nodes"][0]["id"]
    g2 = c.get("/api/graph/subgraph", params={"account": node, "depth": 2}, headers=h).json()
    assert any(n["is_center"] for n in g2["nodes"])
    pats = c.get("/api/patterns", params={"category": "graph"}, headers=h).json()
    assert pats["total"] > 0


# ------------------------------------- Scénario 4 : activité temporelle inhabituelle
def test_temporal_analysis(env):
    c, h = _c(env), env["analyst"]
    ov = c.get("/api/overview", headers=h).json()
    last = ov["last_step"]
    series = c.get("/api/temporal/series", params={"step_from": last - 47, "step_to": last}, headers=h).json()
    assert series and all(s["step"] <= last for s in series)
    un = c.get("/api/temporal/unusual-activity", params={"hours": 48, "min_count": 2}, headers=h).json()
    assert un["window"]["end_step"] == last and un["window"]["hours"] == 48
    acc = c.get("/api/transactions", params={"type": "TRANSFER", "page_size": 1}, headers=h).json()["items"][0]["origin"]
    d = c.get(f"/api/accounts/{acc}", headers=h).json()
    assert d["totals"]["transactions"] > 0 and d["daily"]


# --------------------------------------- Scénario 5 : génération et traitement d'alerte
def test_alert_workflow_and_history(env):
    c, h = _c(env), env["analyst"]
    alert = c.get("/api/alerts", params={"status": "new"}, headers=h).json()["items"][0]
    ref = alert["alert_ref"]
    assert c.post(f"/api/alerts/{ref}/status", json={"status": "confirmed", "comment": "x"},
                  headers=h).status_code == 422  # transition interdite depuis « nouvelle »
    assert c.post(f"/api/alerts/{ref}/status", json={"status": "in_progress"}, headers=h).status_code == 200
    r = c.post(f"/api/alerts/{ref}/status", json={"status": "confirmed"}, headers=h)
    assert r.status_code == 422 and "justification" in r.json()["detail"]
    c.post(f"/api/alerts/{ref}/comments", json={"comment": "Vérification auprès du client en cours."}, headers=h)
    d = c.post(f"/api/alerts/{ref}/status", json={"status": "confirmed", "comment": "Client injoignable, "
               "opérations non reconnues."}, headers=h).json()
    assert d["status"] == "confirmed" and d["assigned_to"] == "analyste"
    kinds = [e["event_type"] for e in d["events"]]
    assert kinds[0] == "created" and kinds.count("status_change") == 2 and "comment" in kinds


# ----------------------------------------------- Scénario 7 : statistiques globales
def test_dashboard(env):
    c = _c(env)
    for who in ("admin", "analyst"):
        d = c.get("/api/dashboard", headers=env[who]).json()
        k = d["kpis"]
        assert k["transactions"] > 0 and k["analyzed"] > 0 and k["alerts_total"] > 0
        assert d["by_type"] and d["series"] and d["alerts_by_status"]


# --------------------------------------------------------- Scénario 8 : contrôle d'accès
def test_access_control(env):
    c = _c(env)
    assert c.get("/api/transactions").status_code == 401
    assert c.get("/api/users", headers={"Authorization": "Bearer faux"}).status_code == 401
    assert c.get("/api/users", headers=env["analyst"]).status_code == 403
    assert c.get("/api/admin/audit", headers=env["analyst"]).status_code == 403
    assert c.put("/api/admin/settings/scoring", json={"w_ml": 0.9}, headers=env["analyst"]).status_code == 403
    ref = c.get("/api/alerts", headers=env["admin"]).json()["items"][0]["alert_ref"]
    assert c.post(f"/api/alerts/{ref}/comments", json={"comment": "x"}, headers=env["admin"]).status_code == 403
    assert c.get("/api/assistant/conversations", headers=env["admin"]).status_code == 403
    assert c.get("/api/users", headers=env["admin"]).status_code == 200
    assert c.post("/api/auth/login", json={"username": "admin", "password": "mauvais"}).status_code == 401
    audit = c.get("/api/admin/audit", params={"action": "access_denied"}, headers=env["admin"]).json()
    assert audit["total"] >= 4


def test_user_management_and_settings(env):
    c, h = _c(env), env["admin"]
    r = c.post("/api/users", json={"username": "analyste2", "full_name": "Second Analyste",
                                   "role": "analyst", "password": "Motdepasse1!"}, headers=h)
    assert r.status_code == 201
    assert c.post("/api/users", json={"username": "analyste2", "full_name": "Dup", "role": "analyst",
                                      "password": "Motdepasse1!"}, headers=h).status_code == 409
    uid = r.json()["id"]
    assert c.patch(f"/api/users/{uid}", json={"is_active": False}, headers=h).json()["is_active"] is False
    assert c.post("/api/auth/login", json={"username": "analyste2", "password": "Motdepasse1!"}).status_code == 401
    assert c.put("/api/admin/settings/scoring", json={"medium_threshold": 80}, headers=h).status_code == 422
    assert c.put("/api/admin/settings/scoring", json={"w_anomaly": 0.25}, headers=h).json()["w_anomaly"] == 0.25


# --------------------------------------------- Scénario 9 : notification au client
def test_notifications_traceability(env):
    c, h = _c(env), env["analyst"]
    notif = c.get("/api/notifications", headers=h).json()
    assert notif["total"] > 0
    n = notif["items"][0]
    assert n["status"] == "sent" and n["alert_ref"]
    assert "***" in n["recipient"] or "*" in n["recipient"]
    assert "confirmation de fraude" in n["body"] or n["channel"] == "sms"
    assert "fraude avérée" not in n["body"].lower()
    outbox = list((env["tmp"] / "outbox").iterdir())
    assert outbox, "les messages simulés doivent être écrits dans la boîte d'envoi"
    detail = c.get(f"/api/alerts/{n['alert_ref']}", headers=h).json()
    assert detail["notifications"] and any(e["event_type"] == "notification" for e in detail["events"])
