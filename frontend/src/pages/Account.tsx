import { Network } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { useApi } from "../api";
import { DailyFlowChart } from "../components/Charts";
import { AccountLink, AlertLink, BarRow, Button, Card, ErrorBox, KV, Loading, PageHeader, ScoreCell, StatusBadge, Table, TxLink, TypeTag } from "../components/ui";
import { fmtAmount, fmtDate, fmtInt, fmtNum } from "../format";
import type { AlertRow, Pattern, Tx } from "../types";

interface Counterparty {
  account: string;
  count: number;
  amount: number;
  max_risk: number;
}
interface AccountData {
  account: { id: string; kind: string; holder_name: string | null; email: string | null; phone: string | null; first_step: number | null; last_step: number | null };
  totals: { transactions: number; out_count: number; out_amount: number; in_count: number; in_amount: number; distinct_beneficiaries: number; distinct_senders: number };
  risk_levels: Record<string, number>;
  top_beneficiaries: Counterparty[];
  top_senders: Counterparty[];
  daily: { day: number; date: string; out_count: number; out_amount: number; in_count: number; in_amount: number; high_risk: number }[];
  patterns: Pattern[];
  alerts: AlertRow[];
  risky_transactions: Tx[];
}

function Parties({ items }: { items: Counterparty[] }) {
  if (!items.length) return <p className="text-sm text-muted">Aucune.</p>;
  const max = Math.max(...items.map((i) => i.amount));
  return (
    <>
      {items.slice(0, 8).map((c) => (
        <BarRow
          key={c.account}
          label={<AccountLink id={c.account} />}
          value={c.amount}
          max={max}
          right={`${c.count} op. · ${fmtAmount(c.amount)}`}
          color={c.max_risk >= 70 ? "bg-stamp" : c.max_risk >= 40 ? "bg-ochre" : "bg-guilloche"}
        />
      ))}
    </>
  );
}

export default function Account() {
  const { id = "" } = useParams();
  const res = useApi<AccountData>(`/accounts/${encodeURIComponent(id)}`);
  if (res.error) return <ErrorBox message={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const d = res.data;
  const t = d.totals;

  return (
    <>
      <PageHeader
        eyebrow={d.account.kind === "merchant" ? "Compte marchand" : "Compte client"}
        title={<span className="font-mono">{d.account.id}</span>}
        subtitle={d.account.holder_name ? `${d.account.holder_name} · ${d.account.email ?? ""} · ${d.account.phone ?? ""} (coordonnées fictives, masquées)` : undefined}
        actions={<Link to={`/graphe?account=${encodeURIComponent(d.account.id)}`}><Button><Network className="h-4 w-4" /> Explorer ses relations</Button></Link>}
      />
      <div className="space-y-5">
        <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
          <Card title="Synthèse">
            <KV
              items={[
                ["Opérations", fmtInt(t.transactions)],
                ["Émis", <span className="font-mono tabular">{fmtInt(t.out_count)} · {fmtAmount(t.out_amount)}</span>],
                ["Reçu", <span className="font-mono tabular">{fmtInt(t.in_count)} · {fmtAmount(t.in_amount)}</span>],
                ["Bénéficiaires distincts", fmtInt(t.distinct_beneficiaries)],
                ["Émetteurs distincts", fmtInt(t.distinct_senders)],
                ["Opérations à risque", `${fmtInt(d.risk_levels.high ?? 0)} élevé · ${fmtInt(d.risk_levels.medium ?? 0)} modéré`],
              ]}
            />
          </Card>
          <Card title="Flux quotidiens">
            <DailyFlowChart data={d.daily} />
          </Card>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Principaux bénéficiaires"><Parties items={d.top_beneficiaries} /></Card>
          <Card title="Principaux émetteurs"><Parties items={d.top_senders} /></Card>
        </div>
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Comportements suspects détectés">
            {d.patterns.length === 0 ? (
              <p className="text-sm text-muted">Aucun motif inhabituel pour ce compte.</p>
            ) : (
              <div className="space-y-2">
                {d.patterns.slice(0, 10).map((p) => (
                  <Link key={p.id} to={`/motifs/${p.id}`} className="block rounded border border-rule-2 p-2.5 hover:border-guilloche">
                    <p className="flex justify-between text-sm font-semibold">{p.label}<span className="font-mono text-xs font-normal text-muted">{fmtNum(p.severity)}</span></p>
                    <p className="text-xs text-ink-3">{p.description}</p>
                  </Link>
                ))}
              </div>
            )}
          </Card>
          <Card title="Alertes impliquant ce compte">
            {d.alerts.length === 0 ? (
              <p className="text-sm text-muted">Aucune alerte.</p>
            ) : (
              d.alerts.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 border-b border-rule-2 py-2 last:border-0">
                  <div className="min-w-0">
                    <AlertLink id={a.alert_ref} /> <span className="ml-1 font-mono text-xs text-muted">{fmtDate(a.detected_at)}</span>
                    <p className="truncate text-xs text-muted">{a.title}</p>
                  </div>
                  <StatusBadge status={a.status} />
                </div>
              ))
            )}
          </Card>
        </div>
        <Card title="Opérations les plus risquées" bodyClass="p-0">
          <Table head={["Transaction", "Date", "Type", "Émetteur", "Bénéficiaire", "Montant", "Score"]}>
            {d.risky_transactions.map((x) => (
              <tr key={x.id}>
                <td><TxLink id={x.tx_ref} /></td>
                <td className="whitespace-nowrap font-mono text-xs">{fmtDate(x.occurred_at)}</td>
                <td><TypeTag type={x.type} /></td>
                <td><AccountLink id={x.origin} /></td>
                <td><AccountLink id={x.dest} /></td>
                <td className="text-right font-mono text-xs tabular">{fmtAmount(x.amount)}</td>
                <td><ScoreCell score={x.assessment?.risk_score} /></td>
              </tr>
            ))}
          </Table>
          {d.risky_transactions.length === 0 && <p className="p-4 text-sm text-muted">Aucune opération à risque modéré ou élevé.</p>}
        </Card>
      </div>
    </>
  );
}
