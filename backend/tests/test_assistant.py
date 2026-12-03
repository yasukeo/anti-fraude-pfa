"""Tests de l'assistant conversationnel (section 10.4).

* mode hors ligne (déterministe) branché sur les vraies données ;
* boucle d'appel d'outils avec un client Claude simulé (aucun appel réseau) ;
* respect des droits d'accès et absence d'invention.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api import assistant as assistant_api
from app.services.assistant.agent import AssistantService


@pytest.fixture(scope="module")
def env(app_env):
    assistant_api.set_assistant(AssistantService(client=None))  # mode hors ligne
    yield app_env
    assistant_api.set_assistant(None)


def _ask(env, text, conv=None, context=None):
    c, h = env["client"], env["analyst"]
    if conv is None:
        conv = c.post("/api/assistant/conversations", headers=h).json()["id"]
    r = c.post(f"/api/assistant/conversations/{conv}/messages",
               json={"content": text, "context": context}, headers=h)
    assert r.status_code == 200, r.text
    return conv, r.json()


def test_question_on_existing_transaction(env):
    c, h = env["client"], env["analyst"]
    ref = c.get("/api/transactions", params={"risk_level": "high", "sort": "risk"}, headers=h).json()["items"][0]["tx_ref"]
    _, msg = _ask(env, f"Pourquoi la transaction {ref} a-t-elle été signalée comme suspecte ?")
    assert ref in msg["content"] and "Score de risque" in msg["content"]
    assert msg["tool_trace"][0]["tool"] == "get_transaction"
    assert ref in msg["references"]
    assert "pas une confirmation de fraude" in msg["content"]


def test_question_on_existing_alert_and_relations(env):
    c, h = env["client"], env["analyst"]
    ref = c.get("/api/alerts", headers=h).json()["items"][0]["alert_ref"]
    _, msg = _ask(env, f"Quels comptes sont impliqués dans les transferts associés à l'alerte {ref} ?")
    assert msg["tool_trace"][0]["tool"] == "get_relations"
    assert "→" in msg["content"]


def test_question_on_alert_status(env):
    c, h = env["client"], env["analyst"]
    ref = c.get("/api/alerts", headers=h).json()["items"][0]["alert_ref"]
    _, msg = _ask(env, f"Que contient l'alerte {ref.lower().replace('-0000', '')} ?")
    assert msg["tool_trace"][0]["tool"] == "get_alert"
    assert ref in msg["content"] and "Motifs de signalement" in msg["content"]


def test_summary_and_temporal_questions(env):
    _, msg = _ask(env, "Présente une synthèse des alertes à risque élevé enregistrées pendant cette période.")
    assert msg["tool_trace"][0]["tool"] == "summarize_alerts"
    assert msg["tool_trace"][0]["input"]["risk_level"] == "high"
    _, msg = _ask(env, "Quels comptes ont présenté une augmentation inhabituelle du nombre de transferts "
                       "au cours des dernières 24 heures ?")
    assert msg["tool_trace"][0]["tool"] == "find_unusual_activity"
    assert msg["tool_trace"][0]["input"]["hours"] == 24


def test_question_takes_priority_over_interface_context(env):
    c, h = env["client"], env["analyst"]
    ref = c.get("/api/transactions", params={"risk_level": "high"}, headers=h).json()["items"][0]["tx_ref"]
    conv, msg = _ask(env, "Quels comptes ont présenté une augmentation inhabituelle des transferts "
                          "au cours des dernières 24 heures ?", context={"transaction": ref})
    assert msg["tool_trace"][0]["tool"] == "find_unusual_activity"
    # Sans référence explicite, le contexte de l'interface désigne l'élément consulté.
    _, msg = _ask(env, "Pourquoi a-t-elle été signalée ?", conv=conv, context={"transaction": ref})
    assert msg["tool_trace"][0]["tool"] == "get_transaction" and ref in msg["content"]


def test_missing_information_is_reported_not_invented(env):
    _, msg = _ask(env, "Pourquoi la transaction TX99999999 a-t-elle été signalée ?")
    assert "introuvable" in msg["content"]


def test_conversations_are_private_to_their_owner(env):
    c = env["client"]
    conv, _ = _ask(env, "Bonjour")
    r = c.post("/api/users", json={"username": "analyste3", "full_name": "Autre Analyste",
                                   "role": "analyst", "password": "Motdepasse1!"}, headers=env["admin"])
    assert r.status_code == 201
    tok = c.post("/api/auth/login", json={"username": "analyste3", "password": "Motdepasse1!"}).json()["access_token"]
    other = {"Authorization": f"Bearer {tok}"}
    assert c.get(f"/api/assistant/conversations/{conv}", headers=other).status_code == 404


def test_tools_enforce_permissions():
    from app.database import SessionLocal
    from app.models import User
    from app.services.assistant import tools as T

    viewer = User(id=999, username="invite", full_name="Invité", role="viewer", hashed_password="x")
    with SessionLocal() as db:
        res = T.execute(db, viewer, "summarize_alerts", {})
        assert res.is_error and "Accès refusé" in res.data["error"]
        analyst = User(id=998, username="a", full_name="A", role="analyst", hashed_password="x")
        bad = T.execute(db, analyst, "search_transactions", {"limit": 500})
        assert bad.is_error and "Paramètres invalides" in bad.data["error"]
        unknown = T.execute(db, analyst, "delete_everything", {})
        assert unknown.is_error


# --------------------------------------------------------- client Claude simulé
class _Block(SimpleNamespace):
    def to_dict(self):
        return {k: v for k, v in vars(self).items()}


class _FakeMessages:
    """Simule l'API : 1er appel -> demande d'outil ; 2e appel -> réponse finale."""

    def __init__(self, tx_ref):
        self.calls = []
        self.tx_ref = tx_ref

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if len(self.calls) == 1:
            return SimpleNamespace(
                stop_reason="tool_use", model="claude-opus-5-5", usage=None,
                content=[_Block(type="thinking", thinking="", signature="sig"),
                         _Block(type="tool_use", id="toolu_1", name="get_transaction",
                                input={"tx_ref": self.tx_ref})])
        tool_result = kwargs["messages"][-1]["content"][0]
        assert tool_result["type"] == "tool_result" and tool_result["tool_use_id"] == "toolu_1"
        assert self.tx_ref in tool_result["content"]
        return SimpleNamespace(stop_reason="end_turn", model="claude-opus-5-5", usage=None,
                               content=[_Block(type="text", text=f"**Faits observés** : {self.tx_ref} ...")])


def test_claude_tool_loop_with_fake_client(env):
    c, h = env["client"], env["analyst"]
    ref = c.get("/api/transactions", params={"risk_level": "high"}, headers=h).json()["items"][0]["tx_ref"]
    fake = _FakeMessages(ref)
    client = SimpleNamespace(beta=SimpleNamespace(messages=fake))
    assistant_api.set_assistant(AssistantService(client=client))
    try:
        conv, msg = _ask(env, f"Explique la transaction {ref}")
        assert msg["mode"] == "claude" and ref in msg["content"]
        assert msg["tool_trace"][0]["tool"] == "get_transaction"
        first = fake.calls[0]
        assert first["model"] == "claude-opus-5-5"
        assert first["thinking"] == {"type": "adaptive"}
        assert "fallbacks" in first and "budget_tokens" not in str(first)
        assert {t["name"] for t in first["tools"]} >= {"get_transaction", "summarize_alerts"}
        # Le tour suivant rejoue l'historique complet (blocs de réflexion compris) sans altération.
        fake2 = _FakeMessages(ref)
        assistant_api.set_assistant(AssistantService(client=SimpleNamespace(beta=SimpleNamespace(messages=fake2))))
        _ask(env, f"Et la transaction {ref} ?", conv=conv)
        hist = fake2.calls[0]["messages"]
        assert hist[0]["role"] == "user" and hist[1]["content"][0]["type"] == "thinking"
        assert hist[1]["content"][0]["signature"] == "sig"
    finally:
        assistant_api.set_assistant(AssistantService(client=None))


def test_refusal_is_handled(env):
    class Refuse:
        def create(self, **kw):
            return SimpleNamespace(stop_reason="refusal", content=[], model="m", usage=None)

    assistant_api.set_assistant(AssistantService(client=SimpleNamespace(beta=SimpleNamespace(messages=Refuse()))))
    try:
        _, msg = _ask(env, "question")
        assert "ne peux pas traiter" in msg["content"]
    finally:
        assistant_api.set_assistant(AssistantService(client=None))
