import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { fmtNum, fmtPct } from "../format";
import type { Assessment, Pattern, Reason } from "../types";

/* Éléments d'explication partagés (alerte, transaction, simulateur, analyse temporelle). */

export const KIND_LABELS: Record<string, string> = {
  model: "Modèle",
  feature: "Facteur",
  graph: "Graphe",
  temporal: "Temporel",
  anomaly: "Anomalie",
  rule: "Règle",
};
const KIND_STYLE: Record<string, string> = {
  model: "bg-mint text-accent-dark",
  feature: "bg-[#f1f2f6] text-ink-3",
  graph: "bg-[#e0e3ff] text-accent-dark",
  temporal: "bg-ochre-soft text-ochre",
  anomaly: "bg-ochre-soft text-ochre",
  rule: "bg-[#f1f2f6] text-ink-3",
};

/** Motifs de signalement, chacun précédé d'une étiquette de type. */
export function ReasonList({ reasons }: { reasons: Pick<Reason, "kind" | "text">[] }) {
  if (!reasons.length) return <p className="text-sm text-muted">Aucun indicateur notable n'a été relevé pour cette opération.</p>;
  return (
    <div className="flex flex-col gap-2.5">
      {reasons.map((r, i) => (
        <div key={i} className="fg-rise flex items-start gap-3 rounded-[18px] bg-[#fafbfc] px-3.5 py-3" style={{ animationDelay: `${0.15 + i * 0.05}s` }}>
          <span className={`min-w-[78px] shrink-0 rounded-full px-2.5 py-1 text-center text-xs font-semibold ${KIND_STYLE[r.kind] ?? KIND_STYLE.feature}`}>
            {KIND_LABELS[r.kind] ?? r.kind}
          </span>
          <span className="text-sm leading-[1.45]">{r.text.replace(/^Facteur contributif : /, "")}</span>
        </div>
      ))}
    </div>
  );
}

/** Convertit les motifs textuels d'une alerte en motifs typés. */
export function reasonsFromText(texts: string[], patterns: Pattern[]): Pick<Reason, "kind" | "text">[] {
  return texts.map((text) => {
    if (text.startsWith("Score du modèle")) return { kind: "model", text };
    if (text.startsWith("Facteur contributif : ")) return { kind: "feature", text };
    if (text.startsWith("Profil atypique")) return { kind: "anomaly", text };
    const p = patterns.find((x) => text.startsWith(`${x.label} :`));
    if (p) return { kind: p.category, text };
    return { kind: "feature", text };
  });
}

type BreakdownInput = Pick<Assessment, "ml_component" | "graph_score" | "temporal_score" | "anomaly_score" | "ml_probability">;

/** Décomposition du score en ses quatre indicateurs (barres animées). */
export function ScoreBreakdown({ a, threshold, notes }: { a: BreakdownInput; threshold?: number | null; notes?: { graph?: string; temporal?: string } }) {
  const rows: { label: string; v: number; note: string; color: string }[] = [
    {
      label: "Modèle IA",
      v: a.ml_component,
      color: "#4f46e5",
      note: a.ml_probability != null ? `probabilité ${fmtNum(a.ml_probability, 2)}${threshold != null ? ` pour un seuil de décision de ${fmtNum(threshold, 2)}` : ""}` : "règles de repli (aucun modèle actif)",
    },
    { label: "Structure du graphe", v: a.graph_score, color: "#4f46e5", note: notes?.graph ?? "sévérité maximale des motifs relationnels" },
    { label: "Comportement temporel", v: a.temporal_score, color: "#4f46e5", note: notes?.temporal ?? "sévérité maximale des motifs temporels" },
    {
      label: "Atypicité",
      v: Math.max(0, (a.anomaly_score - 0.95) / 0.05),
      color: "#b45309",
      note: `rang d'anomalie ${fmtPct(a.anomaly_score, 1)} (compte au-delà de 95 %)`,
    },
  ];
  return (
    <div className="flex flex-col gap-3.5">
      {rows.map((r, i) => (
        <div key={r.label}>
          <div className="flex justify-between text-[13px]">
            <span className="font-medium">{r.label}</span>
            <span className="font-mono text-ink-3">{fmtNum(r.v, 2)}</span>
          </div>
          <div className="mt-[7px] h-2 overflow-hidden rounded-full bg-[#f1f2f6]">
            <div className="fg-growx h-full rounded-full" style={{ width: `${Math.max(2, Math.min(1, r.v) * 100)}%`, background: r.color, animationDelay: `${0.3 + i * 0.08}s` }} />
          </div>
          <p className="mt-1 text-xs text-muted">{r.note}</p>
        </div>
      ))}
      <p className="border-t border-rule-2 pt-3 text-xs leading-relaxed text-muted">
        Score = 100 × [1 − Π(1 − poids × indicateur)] : un indicateur fort suffit à élever le risque ; ce n'est pas une probabilité de fraude.
      </p>
    </div>
  );
}

/** Carte cliquable d'un motif détecté. */
export function PatternCard({ p, i = 0 }: { p: Pattern; i?: number }) {
  return (
    <Link
      to={`/motifs/${p.id}`}
      className="fg-rise group flex items-start gap-3 rounded-[20px] bg-[#fafbfc] p-4 text-ink transition-all hover:-translate-y-0.5 hover:bg-white hover:text-ink hover:shadow-[0_18px_36px_-22px_rgb(11_18_32/0.35)]"
      style={{ animationDelay: `${0.1 + i * 0.04}s` }}
    >
      <span className={`mt-0.5 shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${p.category === "temporal" ? KIND_STYLE.temporal : KIND_STYLE.graph}`}>
        {p.category === "temporal" ? "Temporel" : "Graphe"}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
          {p.label}
          <span className="font-mono text-xs font-normal text-muted">sévérité {fmtNum(p.severity)} · {p.tx_count} op.</span>
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-3">{p.description}</p>
      </div>
      <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#98a2b3] transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
