"""Outils mis à disposition de l'assistant conversationnel (section 9).

Chaque outil :
* est décrit par un schéma JSON (transmis au modèle) ;
* valide ses paramètres côté serveur (Pydantic) ;
* exige une permission du rôle de l'utilisateur connecté (mêmes règles que l'interface) ;
* ne fait que **lire** des données : aucun outil ne modifie une alerte ni n'effectue
  d'opération ;
* ne renvoie jamais les coordonnées personnelles des clients ;
* renvoie la liste des références consultées (traçabilité des réponses).
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Transaction, User
from app.security import has_permission
from app.services import queries
from app.services.detection_types import PATTERN_LABELS
from app.services.features.builder import FEATURE_GROUPS, FEATURE_LABELS
from app.services.graph.subgraph import build_subgraph
from app.services.ml.registry import get_registry
from app.services.app_settings import get_section

MAX_RESULT_CHARS = 14_000
PatternType = Literal[
    "fan_in", "fan_out", "gather_scatter", "cycle", "chain", "repeated",
    "activity_spike", "rapid_succession", "behavior_change",
]


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


@dataclass
class ToolResult:
    data: Any
    references: list[str] = field(default_factory=list)
    is_error: bool = False

    def to_text(self) -> str:
        return _compact_json(self.data)


def _compact_json(data: Any) -> str:
    text = json.dumps(data, ensure_ascii=False, default=str, separators=(",", ":"))
    if len(text) <= MAX_RESULT_CHARS:
        return text
    # Réduction progressive des listes les plus longues.
    data = json.loads(text)
    for _ in range(12):
        lists = []

        def walk(o):
            if isinstance(o, dict):
                for k, v in o.items():
                    if isinstance(v, list) and len(v) > 3:
                        lists.append((o, k))
                    walk(v)
            elif isinstance(o, list):
                for v in o:
                    walk(v)
        walk(data)
        if not lists:
            break
        for parent, key in lists:
            parent[key] = parent[key][: max(3, len(parent[key]) // 2)]
        text = json.dumps(data, ensure_ascii=False, default=str, separators=(",", ":"))
        if len(text) <= MAX_RESULT_CHARS:
            break
    if isinstance(data, dict):
        data["_note"] = "Résultat tronqué pour rester lisible : affinez la recherche si nécessaire."
        text = json.dumps(data, ensure_ascii=False, default=str, separators=(",", ":"))
    return text[:MAX_RESULT_CHARS]


def _now_step(db: Session) -> int:
    return int(db.scalar(select(func.max(Transaction.step))) or 0)


def _period(db: Session, step_from: int | None, step_to: int | None,
            last_hours: int | None) -> tuple[int | None, int | None]:
    if last_hours:
        end = step_to if step_to is not None else _now_step(db)
        return end - last_hours + 1, end
    return step_from, step_to


def _slim_tx(t: dict) -> dict:
    a = t.get("assessment") or {}
    return {"tx_ref": t["tx_ref"], "date": t["occurred_at"], "step": t["step"], "type": t["type"],
            "amount": t["amount"], "origin": t["origin"], "dest": t["dest"],
            "risk_score": a.get("risk_score"), "risk_level": a.get("risk_level"),
            "is_fraud_label": t.get("is_fraud")}


# ============================================================================ outils
class NoArgs(_Args):
    pass


def t_overview(db: Session, user: User, a: NoArgs) -> ToolResult:
    return ToolResult(queries.dataset_overview(db))


class SearchTxArgs(_Args):
    account: str | None = None
    tx_type: Literal["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER"] | None = None
    risk_level: Literal["low", "medium", "high"] | None = None
    min_amount: float | None = None
    max_amount: float | None = None
    step_from: int | None = None
    step_to: int | None = None
    last_hours: int | None = Field(None, ge=1, le=24 * 60)
    sort: Literal["step", "amount", "risk"] = "risk"
    limit: int = Field(20, ge=1, le=50)


def t_search_transactions(db: Session, user: User, a: SearchTxArgs) -> ToolResult:
    s_from, s_to = _period(db, a.step_from, a.step_to, a.last_hours)
    res = queries.search_transactions(
        db, account=a.account, type=a.tx_type, risk_level=a.risk_level, min_amount=a.min_amount,
        max_amount=a.max_amount, step_from=s_from, step_to=s_to, sort=a.sort, order="desc",
        page=1, page_size=a.limit)
    items = [_slim_tx(t) for t in res["items"]]
    return ToolResult({"total_matching": res["total"], "returned": len(items),
                       "period_steps": [s_from, s_to], "transactions": items},
                      [t["tx_ref"] for t in items])


class TxArgs(_Args):
    tx_ref: str = Field(min_length=2, max_length=40)


def t_get_transaction(db: Session, user: User, a: TxArgs) -> ToolResult:
    d = queries.transaction_detail(db, a.tx_ref.strip())
    if d is None:
        return ToolResult({"error": f"Transaction {a.tx_ref} introuvable."}, is_error=True)
    for k in ("origin_account", "dest_account"):
        if d.get(k):  # pas de coordonnées personnelles transmises au modèle
            d[k] = {x: d[k][x] for x in ("id", "kind", "first_step", "last_step")}
    for p in d.get("patterns", []):
        p.pop("details", None)
        p["accounts"] = p["accounts"][:15]
    refs = [d["tx_ref"], d["origin"], d["dest"]] + [al["alert_ref"] for al in d.get("alerts", [])]
    return ToolResult(d, refs)


class AccountArgs(_Args):
    account_id: str = Field(min_length=2, max_length=40)
    step_from: int | None = None
    step_to: int | None = None
    last_hours: int | None = Field(None, ge=1, le=24 * 60)


def t_get_account_activity(db: Session, user: User, a: AccountArgs) -> ToolResult:
    s_from, s_to = _period(db, a.step_from, a.step_to, a.last_hours)
    d = queries.account_summary(db, a.account_id.strip(), s_from, s_to)
    if d is None:
        return ToolResult({"error": f"Compte {a.account_id} introuvable."}, is_error=True)
    d["account"] = {k: d["account"][k] for k in ("id", "kind", "first_step", "last_step")}
    d["risky_transactions"] = [_slim_tx(t) for t in d["risky_transactions"]]
    d["alerts"] = [{k: al[k] for k in ("alert_ref", "title", "risk_score", "status_label", "detected_at")}
                   for al in d["alerts"]]
    for p in d["patterns"]:
        p.pop("details", None)
        p["accounts"] = p["accounts"][:10]
    refs = [a.account_id] + [al["alert_ref"] for al in d["alerts"]] + \
        [t["tx_ref"] for t in d["risky_transactions"]]
    return ToolResult(d, refs)


class UnusualArgs(_Args):
    hours: int = Field(24, ge=1, le=24 * 30)
    end_step: int | None = None
    min_count: int = Field(3, ge=1, le=100)
    tx_type: Literal["CASH_IN", "CASH_OUT", "DEBIT", "PAYMENT", "TRANSFER", "ALL"] = "TRANSFER"
    limit: int = Field(15, ge=1, le=50)


def t_find_unusual_activity(db: Session, user: User, a: UnusualArgs) -> ToolResult:
    d = queries.unusual_activity(db, hours=a.hours, end_step=a.end_step, min_count=a.min_count,
                                 limit=a.limit, tx_type=None if a.tx_type == "ALL" else a.tx_type)
    for p in d["detected_temporal_patterns"]:
        p.pop("details", None)
        p["accounts"] = p["accounts"][:10]
    return ToolResult(d, [x["account"] for x in d["accounts"]])


class AlertArgs(_Args):
    alert_ref: str = Field(min_length=3, max_length=20)


def t_get_alert(db: Session, user: User, a: AlertArgs) -> ToolResult:
    d = queries.alert_detail(db, a.alert_ref)
    if d is None:
        return ToolResult({"error": f"Alerte {a.alert_ref} introuvable."}, is_error=True)
    d["accounts"] = [{"id": x["id"], "kind": x["kind"]} for x in d["accounts"]]
    d["transactions"] = [_slim_tx(t) | {"role": t["role"]} for t in d["transactions"]][:60]
    for p in d["patterns"]:
        p.pop("details", None)
    d["notifications"] = [{k: n[k] for k in ("channel", "status", "created_at")} for n in d["notifications"]]
    refs = [d["alert_ref"]] + [t["tx_ref"] for t in d["transactions"] if t["role"] == "primary"]
    return ToolResult(d, refs)


class ListAlertsArgs(_Args):
    status: Literal["new", "in_progress", "confirmed", "rejected", "closed"] | None = None
    risk_level: Literal["medium", "high"] | None = None
    pattern_type: PatternType | None = None
    account: str | None = None
    step_from: int | None = None
    step_to: int | None = None
    last_hours: int | None = Field(None, ge=1, le=24 * 60)
    limit: int = Field(15, ge=1, le=50)


def t_list_alerts(db: Session, user: User, a: ListAlertsArgs) -> ToolResult:
    s_from, s_to = _period(db, a.step_from, a.step_to, a.last_hours)
    res = queries.list_alerts(db, status=a.status, risk_level=a.risk_level,
                              pattern_type=a.pattern_type, account=a.account, step_from=s_from,
                              step_to=s_to, sort="risk", page=1, page_size=a.limit)
    items = [{k: x[k] for k in ("alert_ref", "title", "risk_score", "risk_level", "status_label",
                                "detected_at", "total_amount", "pattern_labels")} for x in res["items"]]
    return ToolResult({"total_matching": res["total"], "alerts": items,
                       "period_steps": [s_from, s_to]}, [x["alert_ref"] for x in items])


class SummaryArgs(_Args):
    risk_level: Literal["medium", "high"] | None = None
    status: Literal["new", "in_progress", "confirmed", "rejected", "closed"] | None = None
    step_from: int | None = None
    step_to: int | None = None
    last_hours: int | None = Field(None, ge=1, le=24 * 60)


def t_summarize_alerts(db: Session, user: User, a: SummaryArgs) -> ToolResult:
    s_from, s_to = _period(db, a.step_from, a.step_to, a.last_hours)
    d = queries.alerts_summary(db, risk_level=a.risk_level, status=a.status, step_from=s_from,
                               step_to=s_to)
    return ToolResult(d, [x["alert_ref"] for x in d["top_alerts"]])


class RelationsArgs(_Args):
    alert_ref: str | None = None
    account_id: str | None = None
    tx_ref: str | None = None
    depth: int = Field(1, ge=1, le=2)


def t_get_relations(db: Session, user: User, a: RelationsArgs) -> ToolResult:
    if not (a.alert_ref or a.account_id or a.tx_ref):
        return ToolResult({"error": "Indiquez alert_ref, account_id ou tx_ref."}, is_error=True)
    g = build_subgraph(db, account=a.account_id, tx_ref=a.tx_ref, alert_ref=a.alert_ref,
                       depth=a.depth, max_edges=200)
    edges = sorted(g["edges"], key=lambda e: (-e["max_risk"], -e["amount"]))[:60]
    nodes = sorted(g["nodes"], key=lambda n: (-n["max_risk"], -(n["tx_in"] + n["tx_out"])))[:60]
    return ToolResult({
        "centers": g["centers"], "stats": g["stats"], "truncated": g["truncated"],
        "accounts": [{k: n[k] for k in ("id", "kind", "is_center", "in_alert", "tx_in", "tx_out",
                                        "amount_in", "amount_out", "max_risk")} for n in nodes],
        "relations": [{"from": e["source"], "to": e["target"], "count": e["count"],
                       "total_amount": e["amount"], "max_risk": e["max_risk"], "types": e["types"],
                       "steps": [e["first_step"], e["last_step"]], "examples": e["tx_refs"][:3],
                       "in_alert": e["highlight"]} for e in edges],
    }, g["centers"])


class PatternsArgs(_Args):
    pattern_type: PatternType | None = None
    account: str | None = None
    min_severity: float | None = Field(None, ge=0, le=1)
    step_from: int | None = None
    step_to: int | None = None
    last_hours: int | None = Field(None, ge=1, le=24 * 60)
    limit: int = Field(15, ge=1, le=50)


def t_list_patterns(db: Session, user: User, a: PatternsArgs) -> ToolResult:
    s_from, s_to = _period(db, a.step_from, a.step_to, a.last_hours)
    res = queries.list_patterns(db, pattern_type=a.pattern_type, account=a.account,
                                min_severity=a.min_severity, step_from=s_from, step_to=s_to,
                                page=1, page_size=a.limit)
    items = []
    for p in res["items"]:
        p.pop("details", None)
        p["accounts"] = p["accounts"][:10]
        items.append(p)
    return ToolResult({"total_matching": res["total"], "patterns": items,
                       "counts_all_types": res["counts"]}, [p["main_account"] for p in items])


class MethodArgs(_Args):
    topic: Literal["scoring", "model", "patterns", "features", "limits", "all"] = "all"


METHOD_DOC = {
    "scoring": (
        "Score de risque (0-100) = indice de priorité d'investigation, PAS une probabilité calibrée. "
        "Combinaison « OU bruité » de 4 indicateurs dans [0,1] : m (modèle IA, probabilité rapportée "
        "au seuil de décision : une transaction au seuil vaut 0,7), g (sévérité max. des motifs de "
        "graphe), t (sévérité max. des motifs temporels), a (atypicité, top 5 % de l'Isolation "
        "Forest). risque = 100 × [1 − (1 − w_ml·m)(1 − w_g·g)(1 − w_t·t)(1 − w_a·a)]. "
        "Un indicateur fort suffit à élever le score ; plusieurs indicateurs concordants le renforcent."
    ),
    "patterns": (
        "Motifs de graphe : concentration (fan-in), redistribution (fan-out), concentration puis "
        "redistribution rapide, transferts circulaires (cycles respectant la chronologie), chaînes "
        "de transferts successifs, interactions répétitives. Motifs temporels : augmentation "
        "inhabituelle d'activité (24 h vs moyenne des 7 jours précédents), transferts successifs "
        "rapprochés, modification du comportement (montants, nouveaux bénéficiaires). La sévérité "
        "(0-1) tient compte de circonstances aggravantes (transit rapide des fonds, montants "
        "fractionnés) et atténuantes (comportement habituel du compte). Ce sont des indicateurs, "
        "pas des preuves."
    ),
    "features": (
        "Variables transactionnelles (type, montant, solde avant opération, vidage du compte, "
        "heure...), temporelles (fréquences et volumes sur 1 h / 24 h / 7 j, délais depuis la "
        "dernière opération, rupture par rapport à la moyenne) et relationnelles (relation déjà "
        "observée, réciprocité, nouveaux bénéficiaires, nouveaux émetteurs vers le bénéficiaire, "
        "transit des fonds). Toutes sont calculées uniquement à partir des transactions "
        "antérieures (aucune information future)."
    ),
    "limits": (
        "Limites : (1) le score n'est pas une probabilité ; (2) le modèle est entraîné sur des "
        "données synthétiques ou publiques (PaySim) et peut se dégrader sur d'autres "
        "distributions ; (3) des structures légitimes (salaires, commerces) peuvent ressembler à "
        "des motifs suspects ; (4) la granularité est horaire : l'ordre des opérations d'une même "
        "heure est inconnu ; (5) les explications (contributions SHAP) décrivent le modèle, pas "
        "une causalité ; (6) toute alerte doit être vérifiée et confirmée par un analyste."
    ),
}


def t_explain_methodology(db: Session, user: User, a: MethodArgs) -> ToolResult:
    topics = list(METHOD_DOC) + ["model"] if a.topic == "all" else [a.topic]
    out: dict[str, Any] = {}
    for t in topics:
        if t == "model":
            reg = get_registry()
            v = reg.active_version()
            rep = reg.report(v) if v else None
            if rep is None:
                out["model"] = "Aucun modèle entraîné : la plateforme utilise des règles de repli."
            else:
                out["model"] = {
                    "version": v, "selected_model": rep["selected_model"],
                    "selection_rule": rep["selection_rule"], "decision_threshold": rep["threshold"],
                    "data": rep["dataset"],
                    "comparison_test": [{"name": c["name"], "family": c["family"],
                                         "description": c["description"], **{k: c["test"][k] for k in (
                                             "precision", "recall", "f1", "pr_auc")}}
                                        for c in rep["comparison"]],
                    "top_features": rep["feature_importance"][:10],
                }
        else:
            out[t] = METHOD_DOC[t]
    if a.topic in ("scoring", "all"):
        out["current_settings"] = get_section(db, "scoring")
    if a.topic in ("features", "all"):
        out["feature_groups"] = {g: [FEATURE_LABELS.get(f, f) for f in cols]
                                 for g, cols in FEATURE_GROUPS.items() if g != "post_transaction"}
    return ToolResult(out)


# ============================================================================ registre
@dataclass
class Tool:
    name: str
    description: str
    args: type[_Args]
    permission: str
    handler: Callable[[Session, User, Any], ToolResult]

    def definition(self) -> dict:
        schema = self.args.model_json_schema()
        schema.pop("title", None)
        for prop in schema.get("properties", {}).values():
            prop.pop("title", None)
        schema["additionalProperties"] = False
        return {"name": self.name, "description": self.description, "input_schema": schema}


TOOLS: list[Tool] = [
    Tool("get_platform_overview",
         "Vue d'ensemble de la plateforme : volume de données, période couverte (premier et dernier "
         "pas, 1 pas = 1 heure, « maintenant » = dernier pas), dernière analyse, modèle actif et "
         "nombre d'alertes. À utiliser pour situer une période relative (« dernières 24 heures »).",
         NoArgs, "dashboard:read", t_overview),
    Tool("search_transactions",
         "Recherche des transactions avec filtres (compte, type, niveau de risque, montants, "
         "période en pas ou last_hours relatif au dernier pas) ; tri par risque, montant ou date. "
         "Renvoie au plus 50 transactions et le nombre total correspondant.",
         SearchTxArgs, "transactions:read", t_search_transactions),
    Tool("get_transaction",
         "Détail d'une transaction (référence TX...) : montants, soldes, comptes, score de risque "
         "et ses composantes (modèle IA, graphe, temporel, anomalie), motifs de signalement, "
         "contributions des variables au score du modèle, motifs détectés et alertes associées.",
         TxArgs, "transactions:read", t_get_transaction),
    Tool("get_account_activity",
         "Synthèse de l'activité d'un compte (C... ou M...) sur une période : volumes émis/reçus, "
         "principaux bénéficiaires et émetteurs, activité quotidienne, transactions à risque, "
         "motifs détectés et alertes impliquant le compte.",
         AccountArgs, "transactions:read", t_get_account_activity),
    Tool("find_unusual_activity",
         "Comptes dont le nombre d'opérations émises sur les N dernières heures est inhabituel par "
         "rapport à leur moyenne des 7 jours précédents (ratio observé / attendu), et motifs "
         "temporels détectés sur la fenêtre. Fenêtre terminant au dernier pas sauf end_step.",
         UnusualArgs, "temporal:read", t_find_unusual_activity),
    Tool("get_alert",
         "Détail d'une alerte (référence ALT-...) : niveau et score, motifs, transactions "
         "principales et liées, comptes impliqués, historique de traitement, notifications.",
         AlertArgs, "alerts:read", t_get_alert),
    Tool("list_alerts",
         "Liste des alertes filtrées par statut, niveau, type de motif, compte ou période, triées "
         "par score de risque décroissant.",
         ListAlertsArgs, "alerts:read", t_list_alerts),
    Tool("summarize_alerts",
         "Statistiques agrégées sur un ensemble d'alertes (période, niveau, statut) : nombre, "
         "montant total, répartition par statut, niveau et motif, alertes les plus graves.",
         SummaryArgs, "alerts:read", t_summarize_alerts),
    Tool("get_relations",
         "Relations transactionnelles autour d'une alerte, d'un compte ou d'une transaction "
         "(sous-graphe agrégé : comptes, flux entre comptes, montants, risque maximal). "
         "Profondeur 1 ou 2.",
         RelationsArgs, "graph:read", t_get_relations),
    Tool("list_patterns",
         "Motifs suspects détectés (concentration, redistribution, cycles, chaînes, interactions "
         "répétitives, pics d'activité, transferts rapprochés, changements de comportement), "
         "filtrables par type, compte, sévérité minimale et période.",
         PatternsArgs, "graph:read", t_list_patterns),
    Tool("explain_methodology",
         "Documentation de la méthode : signification et calcul du score, modèle IA actif et ses "
         "performances, motifs recherchés, variables utilisées, limites des résultats.",
         MethodArgs, "dashboard:read", t_explain_methodology),
]
TOOLS_BY_NAME = {t.name: t for t in TOOLS}


def tool_definitions() -> list[dict]:
    return [t.definition() for t in TOOLS]


def execute(db: Session, user: User, name: str, raw_input: Any) -> ToolResult:
    tool = TOOLS_BY_NAME.get(name)
    if tool is None:
        return ToolResult({"error": f"Outil inconnu : {name}"}, is_error=True)
    if not has_permission(user, tool.permission):
        return ToolResult({"error": "Accès refusé : votre profil ne permet pas de consulter ces "
                                    f"informations (permission « {tool.permission} »)."}, is_error=True)
    try:
        args = tool.args.model_validate(raw_input or {})
    except ValidationError as exc:
        return ToolResult({"error": "Paramètres invalides", "details": exc.errors(include_url=False)},
                          is_error=True)
    try:
        return tool.handler(db, user, args)
    except Exception as exc:  # pragma: no cover - erreur inattendue
        return ToolResult({"error": f"Erreur lors de l'exécution de l'outil : {exc}"}, is_error=True)


def describe_patterns() -> dict[str, str]:
    return dict(PATTERN_LABELS)
