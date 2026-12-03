"""Mode hors ligne de l'assistant (sans clé API ou en cas d'indisponibilité du service).

Analyse simple de la question (expressions régulières et mots-clés) puis appel des
mêmes outils que le mode Claude : les réponses restent fondées sur les données réelles
de la plateforme, mais leur formulation est fixe.

Priorité : la question elle-même (références citées, intention) ; le contexte de
l'interface (alerte ou transaction ouverte) n'est utilisé que si la question n'en
désigne pas d'autre.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import User
from app.services.assistant import tools as T
from app.services.detection_types import fmt_amount, fmt_num
from app.services.queries import normalize_alert_ref

RE_TX = re.compile(r"\bTX[A-Z]*\d{4,}\b", re.I)
RE_ALERT = re.compile(r"\bALT-?\d{1,6}\b", re.I)
RE_ACCOUNT = re.compile(r"\b[CM]\d{5,}\b")
RE_HOURS = re.compile(r"(\d{1,3})\s*(?:h\b|heures?)", re.I)
RE_DAYS = re.compile(r"(\d{1,2})\s*(?:j\b|jours?)", re.I)
RELATION_WORDS = ("implique", "relation", "lie", "reseau", "graphe", "comptes")


def _norm(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def _fmt(x: float | None) -> str:
    return "-" if x is None else fmt_amount(x)


def _date(iso: str | None) -> str:
    if not iso:
        return "-"
    try:
        return datetime.fromisoformat(iso).strftime("%d/%m/%Y à %H h")
    except ValueError:
        return iso


def _hours(q: str) -> int | None:
    if m := RE_HOURS.search(q):
        return int(m.group(1))
    if m := RE_DAYS.search(q):
        return int(m.group(1)) * 24
    if "semaine" in q:
        return 168
    if "aujourd" in q or "journee" in q:
        return 24
    return None


def answer(db: Session, user: User, question: str, context: dict | None = None) -> dict:
    q = _norm(question)
    trace: list[dict] = []
    refs: list[str] = []
    lines: list[str] = []
    context = context or {}

    def call(name: str, args: dict) -> T.ToolResult:
        res = T.execute(db, user, name, args)
        trace.append({"tool": name, "input": args, "is_error": res.is_error,
                      "references": res.references[:20]})
        refs.extend(r for r in res.references if r not in refs)
        return res

    def error_of(res: T.ToolResult) -> str | None:
        return res.data.get("error") if res.is_error else None

    # ------------------------------------------------------------ réponses types
    def relations(ref: str) -> None:
        res = call("get_relations", {"alert_ref": ref})
        if err := error_of(res):
            lines.append(err)
            return
        d = res.data
        lines.append(f"**Comptes impliqués dans les transferts associés à l'alerte {ref}** "
                     f"({d['stats'].get('nodes', 0)} comptes, {d['stats'].get('transactions', 0)} opérations) :")
        for e in d["relations"][:12]:
            lines.append(f"- {e['from']} → {e['to']} : {e['count']} opération(s), "
                         f"{_fmt(e['total_amount'])}, risque max. {e['max_risk']:.0f}/100"
                         + (" — *liée à l'alerte*" if e["in_alert"] else ""))

    def alert_detail(ref: str) -> None:
        res = call("get_alert", {"alert_ref": ref})
        if err := error_of(res):
            lines.append(err)
            return
        d = res.data
        lines.extend([f"**Alerte {d['alert_ref']} — {d['title']}**",
                      f"- Niveau : {d['risk_level_label']} (score {d['risk_score']:.0f}/100) — statut : {d['status_label']}",
                      f"- Montant total : {_fmt(d['total_amount'])} — détectée le {_date(d['detected_at'])}",
                      "**Motifs de signalement (faits observés) :**"])
        lines.extend(f"- {r}" for r in d["reasons"][:6])

    def transaction(ref: str) -> None:
        res = call("get_transaction", {"tx_ref": ref.upper()})
        if err := error_of(res):
            lines.append(err)
            return
        d = res.data
        a = d.get("assessment") or {}
        lines.append(f"**Transaction {d['tx_ref']}** : {d['type']} de {_fmt(d['amount'])} "
                     f"de {d['origin']} vers {d['dest']}, le {_date(d['occurred_at'])}.")
        if not a:
            lines.append("Cette transaction n'a pas encore été analysée.")
        else:
            lines.append(f"Score de risque : **{a['risk_score']:.0f}/100** (niveau {a['risk_level_label']}) "
                         f"— modèle IA {fmt_num(a['ml_component'], 2)}, graphe {fmt_num(a['graph_score'], 2)}, "
                         f"temporel {fmt_num(a['temporal_score'], 2)}.")
            if a.get("reasons"):
                lines.append("**Facteurs ayant contribué au signalement :**")
                lines.extend(f"- {r['text']}" for r in a["reasons"][:6])
            else:
                lines.append("Aucun indicateur notable n'a été relevé pour cette opération.")
        if d.get("alerts"):
            lines.append("Alertes associées : " + ", ".join(x["alert_ref"] for x in d["alerts"]))

    # -------------------------------------------------------------- aiguillage
    tx = RE_TX.search(question)
    alert = RE_ALERT.search(question)
    account = RE_ACCOUNT.search(question)
    hours = _hours(q)
    ctx_alert = context.get("alerte") or context.get("alert_ref")
    ctx_tx = context.get("transaction") or context.get("tx_ref")

    if alert and any(k in q for k in RELATION_WORDS):
        relations(normalize_alert_ref(alert.group(0)))
    elif alert:
        alert_detail(normalize_alert_ref(alert.group(0)))
    elif tx:
        transaction(tx.group(0))
    elif any(k in q for k in ("synthese", "resume", "recapitul", "bilan")) and "alerte" in q:
        args: dict = {}
        if "eleve" in q:
            args["risk_level"] = "high"
        if hours:
            args["last_hours"] = hours
        res = call("summarize_alerts", args)
        if err := error_of(res):
            lines.append(err)
        else:
            d = res.data
            lines.append(f"**Synthèse : {d['count']} alerte(s)** pour un montant total de {_fmt(d['total_amount'])}"
                         + (f" (dernières {hours} h)" if hours else "") + ".")
            if d["by_status"]:
                lines.append("- Par statut : " + ", ".join(f"{k} {v}" for k, v in d["by_status"].items()))
            if d["by_pattern"]:
                lines.append("- Par motif : " + ", ".join(f"{k} {v}" for k, v in list(d["by_pattern"].items())[:6]))
            for x in d["top_alerts"][:5]:
                lines.append(f"- {x['alert_ref']} — {x['title']} (score {x['risk_score']:.0f}, {x['status']})")
    elif any(k in q for k in ("augmentation", "inhabituel", "hausse", "pic", "anormal")):
        res = call("find_unusual_activity", {"hours": hours or 24})
        if err := error_of(res):
            lines.append(err)
        else:
            d = res.data
            w = d["window"]
            lines.append(f"**Comptes à l'activité inhabituelle sur {w['hours']} h** "
                         f"(du {_date(w['start'])} au {_date(w['end'])} ; référence : {w['baseline']}) :")
            if not d["accounts"]:
                lines.append("Aucun compte ne dépasse le seuil sur cette fenêtre.")
            for x in d["accounts"][:10]:
                lines.append(f"- {x['account']} : {x['recent_count']} opérations contre "
                             f"{fmt_num(x['expected_count'], 1)} attendues (×{fmt_num(x['ratio'], 1)}), "
                             f"{_fmt(x['recent_amount'])}")
    elif account:
        args = {"account_id": account.group(0)}
        if hours:
            args["last_hours"] = hours
        res = call("get_account_activity", args)
        if err := error_of(res):
            lines.append(err)
        else:
            d = res.data
            tt = d["totals"]
            lines += [f"**Activité du compte {d['account']['id']}**",
                      f"- Émis : {tt['out_count']} opérations ({_fmt(tt['out_amount'])}) vers "
                      f"{tt['distinct_beneficiaries']} bénéficiaires",
                      f"- Reçu : {tt['in_count']} opérations ({_fmt(tt['in_amount'])}) de "
                      f"{tt['distinct_senders']} émetteurs"]
            if d["patterns"]:
                lines.append("**Opérations inhabituelles / motifs détectés :**")
                lines.extend(f"- {p['label']} (sévérité {fmt_num(p['severity'], 2)}) : {p['description']}"
                             for p in d["patterns"][:6])
            else:
                lines.append("Aucun motif inhabituel détecté pour ce compte.")
    elif any(k in q for k in ("score", "indicateur", "methode", "calcul", "signifi", "limite", "modele")):
        topic = "limits" if "limite" in q else "model" if "modele" in q else "scoring"
        res = call("explain_methodology", {"topic": topic})
        d = res.data
        if topic == "model" and isinstance(d.get("model"), dict):
            m = d["model"]
            lines.append(f"Modèle actif : **{m['selected_model']}** (version {m['version']}), "
                         f"seuil de décision {fmt_num(m['decision_threshold'], 3)}.")
            for c in m["comparison_test"]:
                lines.append(f"- {c['name']} : précision {fmt_num(c['precision'], 2)}, "
                             f"rappel {fmt_num(c['recall'], 2)}, F1 {fmt_num(c['f1'], 2)}")
        else:
            lines.append(str(d.get(topic) or d))
    elif ctx_alert:
        ref = normalize_alert_ref(str(ctx_alert))
        relations(ref) if any(k in q for k in RELATION_WORDS) else alert_detail(ref)
    elif ctx_tx:
        transaction(str(ctx_tx))
    else:
        res = call("get_platform_overview", {})
        d = res.data
        lines += [
            "Je n'ai pas identifié précisément votre demande. Voici l'état de la plateforme :",
            f"- {d['transactions']:,} transactions, {d['alerts']} alertes".replace(",", " "),
            f"- Période : {_date(d['first_datetime'])} → {_date(d['last_datetime'])}",
            "Exemples de questions : « Pourquoi la transaction TX00012345 a-t-elle été signalée ? », "
            "« Quels comptes ont présenté une augmentation inhabituelle des transferts au cours des "
            "dernières 24 heures ? », « Synthèse des alertes à risque élevé ».",
        ]
    lines.append("\n_Rappel : ces éléments sont des indicateurs de risque, pas une confirmation de fraude._")
    return {"text": "\n".join(lines), "trace": trace, "references": refs[:50]}
