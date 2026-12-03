import { MessageSquareText, Network } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../api";
import { useAuth } from "../auth";
import { ContributionChart } from "../components/Charts";
import RiskSeal from "../components/RiskSeal";
import { AccountLink, AlertLink, Button, Card, Empty, ErrorBox, KV, Loading, PageHeader, StatusBadge, TypeTag } from "../components/ui";
import { fmtAmount, fmtDate, fmtNum, fmtPct } from "../format";
import type { Assessment, Reason, TxDetail } from "../types";

/** Décomposition du score en ses quatre indicateurs. */
export function ScoreBreakdown({ a, threshold }: { a: Pick<Assessment, "ml_component" | "graph_score" | "temporal_score" | "anomaly_score" | "ml_probability">; threshold?: number | null }) {
  const rows: [string, number, string][] = [
    ["Modèle IA", a.ml_component, a.ml_probability != null ? `probabilité ${fmtNum(a.ml_probability, 3)}${threshold ? ` (seuil ${fmtNum(threshold, 3)})` : ""}` : "règles de repli"],
    ["Structure du graphe", a.graph_score, "sévérité max. des motifs relationnels"],
    ["Comportement temporel", a.temporal_score, "sévérité max. des motifs temporels"],
    ["Atypicité", Math.max(0, (a.anomaly_score - 0.95) / 0.05), `rang d'anomalie ${fmtPct(a.anomaly_score, 1)}`],
  ];
  return (
    <div className="space-y-2.5">
      {rows.map(([label, v, note]) => (
        <div key={label}>
          <div className="flex items-baseline justify-between text-sm">
            <span>{label}</span>
            <span className="font-mono text-xs tabular">{fmtNum(v)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-rule-2">
            <div className="h-1.5 rounded-full bg-ink-3" style={{ width: `${Math.max(1, Math.min(1, v) * 100)}%` }} />
          </div>
          <p className="mt-0.5 text-[11px] text-muted">{note}</p>
        </div>
      ))}
      <p className="border-t border-rule-2 pt-2 text-[11px] text-muted">
        Score = 100 × [1 − Π(1 − poids × indicateur)] : un indicateur fort suffit à élever le risque ; ce n'est pas une probabilité de fraude.
      </p>
    </div>
  );
}

function Amount({ v }: { v: number | null }) {
  return <span className="whitespace-nowrap font-mono tabular">{fmtAmount(v)}</span>;
}

export function ReasonList({ reasons }: { reasons: Reason[] }) {
  if (!reasons.length) return <p className="text-sm text-muted">Aucun indicateur notable n'a été relevé pour cette opération.</p>;
  const kindLabel: Record<string, string> = { model: "Modèle", feature: "Facteur", graph: "Graphe", temporal: "Temporel", anomaly: "Anomalie", rule: "Règle" };
  return (
    <ul className="space-y-2 text-sm">
      {reasons.map((r, i) => (
        <li key={i} className="grid grid-cols-[72px_1fr] gap-3">
          <span className="eyebrow pt-0.5 text-muted">{kindLabel[r.kind] ?? r.kind}</span>
          <span>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

export default function TransactionDetail() {
  const { ref = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const res = useApi<TxDetail>(`/transactions/${encodeURIComponent(ref)}`);
  if (res.error) return <ErrorBox message={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const t = res.data;
  const a = t.assessment;

  return (
    <>
      <PageHeader
        eyebrow={`Transaction ${t.tx_ref}`}
        title={<>{fmtAmount(t.amount)} <span className="text-muted">·</span> <TypeTag type={t.type} /></>}
        subtitle={<>Le {fmtDate(t.occurred_at)} (pas {t.step}) · de <AccountLink id={t.origin} /> vers <AccountLink id={t.dest} /></>}
        actions={
          <>
            <Link to={`/graphe?tx=${encodeURIComponent(t.tx_ref)}`}><Button><Network className="h-4 w-4" /> Voir le graphe</Button></Link>
            {can("assistant:use") && (
              <Button tone="ghost" onClick={() => navigate(`/assistant?tx=${t.tx_ref}`)}>
                <MessageSquareText className="h-4 w-4" /> Demander pourquoi
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card>
            {a ? (
              <>
                <div className="flex justify-center pb-3"><RiskSeal score={a.risk_score} /></div>
                <ScoreBreakdown a={a} />
              </>
            ) : (
              <Empty title="Opération non analysée" hint="Lancez une analyse pour obtenir son score." />
            )}
          </Card>
          <Card title="Soldes">
            <KV
              items={[
                ["Émetteur avant", <Amount v={t.oldbalance_org} />],
                ["Émetteur après", <Amount v={t.newbalance_orig} />],
                ["Bénéf. avant", <Amount v={t.oldbalance_dest} />],
                ["Bénéf. après", <Amount v={t.newbalance_dest} />],
                ["Étiquette", t.is_fraud == null ? "—" : t.is_fraud ? "fraude" : "normale"],
                ["Règle PaySim", t.is_flagged_fraud ? "déclenchée" : "non déclenchée"],
              ]}
            />
          </Card>
        </div>
        <div className="min-w-0 space-y-5">
          <Card title="Pourquoi cette opération est-elle signalée ?">
            <ReasonList reasons={a?.reasons ?? []} />
          </Card>
          {a?.contributions && a.contributions.length > 0 && (
            <Card title="Contribution des variables au score du modèle">
              <ContributionChart items={a.contributions} />
            </Card>
          )}
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Comptes">
              {[t.origin_account, t.dest_account].map((acc, i) =>
                acc ? (
                  <div key={acc.id} className="border-b border-rule-2 py-2 last:border-0">
                    <p className="text-xs text-muted">{i === 0 ? "Émetteur" : "Bénéficiaire"}</p>
                    <p><AccountLink id={acc.id} /> <span className="text-xs text-muted">{acc.kind === "merchant" ? "marchand" : acc.holder_name}</span></p>
                    {acc.email && <p className="font-mono text-xs text-muted">{acc.email} · {acc.phone}</p>}
                  </div>
                ) : null,
              )}
            </Card>
            <Card title="Alertes associées">
              {t.alerts.length === 0 ? (
                <p className="text-sm text-muted">Aucune alerte ne référence cette opération.</p>
              ) : (
                t.alerts.map((al) => (
                  <div key={al.alert_ref} className="flex items-center justify-between gap-2 border-b border-rule-2 py-2 last:border-0">
                    <div className="min-w-0">
                      <AlertLink id={al.alert_ref} />
                      <p className="truncate text-xs text-muted">{al.title}</p>
                    </div>
                    <StatusBadge status={al.status as never} />
                  </div>
                ))
              )}
            </Card>
          </div>
          <Card title="Motifs impliquant cette opération">
            {t.patterns.length === 0 ? (
              <p className="text-sm text-muted">Aucun motif relationnel ou temporel détecté.</p>
            ) : (
              <div className="space-y-2">
                {t.patterns.map((p) => (
                  <Link key={p.id} to={`/motifs/${p.id}`} className="block rounded border border-rule-2 p-3 hover:border-guilloche">
                    <p className="flex justify-between text-sm font-semibold">{p.label}<span className="font-mono text-xs font-normal text-muted">sévérité {fmtNum(p.severity)}</span></p>
                    <p className="mt-1 text-sm text-ink-3">{p.description}</p>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
