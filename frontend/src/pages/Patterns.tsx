import { Network } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { AccountLink, Button, Card, Empty, ErrorBox, Input, KV, Loading, PageHeader, Pagination, ScoreCell, Select, Table, TxLink, TypeTag } from "../components/ui";
import { PATTERN_LABELS, fmtAmount, fmtDate, fmtNum } from "../format";
import type { Page, Pattern } from "../types";

function Severity({ value }: { value: number }) {
  return <ScoreCell score={value * 100} />;
}

export function Patterns() {
  const [sp, setSp] = useSearchParams();
  const get = (k: string) => sp.get(k) ?? "";
  const page = Number(get("page") || 1);
  const res = useApi<Page<Pattern> & { counts: Record<string, { label: string; count: number }> }>(
    `/patterns${qs({ pattern_type: get("pattern_type"), category: get("category"), min_severity: get("min_severity"), account: get("account"), page, page_size: 30 })}`,
  );
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== "page") next.delete("page");
    setSp(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        eyebrow="Indicateurs de risque"
        title="Motifs détectés"
        subtitle="Structures relationnelles (concentration, redistribution, cycles, chaînes, répétitions) et comportements temporels inhabituels. Ce sont des indicateurs, pas des preuves de fraude."
      />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-rule-2 px-4 py-3">
          <Select aria-label="Type de motif" value={get("pattern_type")} onChange={(e) => set("pattern_type", e.target.value)} className="w-72">
            <option value="">Tous les motifs</option>
            {Object.entries(PATTERN_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
                {res.data?.counts[k] ? ` (${res.data.counts[k].count})` : ""}
              </option>
            ))}
          </Select>
          <Select aria-label="Catégorie" value={get("category")} onChange={(e) => set("category", e.target.value)} className="w-44">
            <option value="">Graphe et temporel</option>
            <option value="graph">Graphe</option>
            <option value="temporal">Temporel</option>
          </Select>
          <Select aria-label="Sévérité minimale" value={get("min_severity")} onChange={(e) => set("min_severity", e.target.value)} className="w-44">
            <option value="">Toute sévérité</option>
            <option value="0.5">≥ 0,5</option>
            <option value="0.7">≥ 0,7</option>
            <option value="0.85">≥ 0,85</option>
          </Select>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set("account", String(new FormData(e.currentTarget).get("account") ?? "").trim());
            }}
          >
            <Input name="account" defaultValue={get("account")} placeholder="Filtrer par compte" className="w-52" aria-label="Compte" />
          </form>
        </div>
        {res.error && <div className="p-4"><ErrorBox message={res.error} /></div>}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && <Empty title="Aucun motif ne correspond" hint="Relancez une analyse ou modifiez les filtres." />}
        {res.data && res.data.items.length > 0 && (
          <>
            <Table head={["Motif", "Compte principal", "Période", "Opérations", "Montant", "Sévérité", "Description"]}>
              {res.data.items.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap"><Link to={`/motifs/${p.id}`} className="font-medium text-guilloche hover:underline">{p.label}</Link></td>
                  <td><AccountLink id={p.main_account} /></td>
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(p.start_at)}</td>
                  <td className="font-mono text-xs tabular">{p.tx_count}</td>
                  <td className="text-right font-mono text-xs tabular">{fmtAmount(p.total_amount)}</td>
                  <td><Severity value={p.severity} /></td>
                  <td className="max-w-[420px] truncate text-xs text-ink-3" title={p.description}>{p.description}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={30} total={res.data.total} onPage={(n) => set("page", String(n))} />
          </>
        )}
      </Card>
    </>
  );
}

export function PatternDetail() {
  const { id = "" } = useParams();
  const res = useApi<Pattern>(`/patterns/${encodeURIComponent(id)}`);
  if (res.error) return <ErrorBox message={res.error} />;
  if (!res.data) return <Loading />;
  const p = res.data;
  return (
    <>
      <PageHeader
        eyebrow={p.category === "graph" ? "Motif de graphe" : "Motif temporel"}
        title={p.label}
        subtitle={p.description}
        actions={<Link to={`/graphe?account=${encodeURIComponent(p.main_account)}`}><Button><Network className="h-4 w-4" /> Voir dans le graphe</Button></Link>}
      />
      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card title="Caractéristiques">
          <KV
            items={[
              ["Compte principal", <AccountLink id={p.main_account} />],
              ["Début", fmtDate(p.start_at)],
              ["Fin", fmtDate(p.end_at)],
              ["Opérations", String(p.tx_count)],
              ["Montant total", fmtAmount(p.total_amount)],
              ["Sévérité", fmtNum(p.severity)],
              ["Comptes impliqués", String(p.accounts.length)],
              ...Object.entries(p.details ?? {})
                .filter(([, v]) => typeof v !== "object")
                .map(([k, v]) => [k, String(v)] as [string, string]),
            ]}
          />
        </Card>
        <Card title="Opérations du motif (ordre chronologique)" bodyClass="p-0">
          <Table head={["Transaction", "Date", "Type", "Émetteur", "Bénéficiaire", "Montant", "Score"]}>
            {(p.transactions ?? []).map((t) => (
              <tr key={t.id}>
                <td><TxLink id={t.tx_ref} /></td>
                <td className="whitespace-nowrap font-mono text-xs">{fmtDate(t.occurred_at)}</td>
                <td><TypeTag type={t.type} /></td>
                <td><AccountLink id={t.origin} /></td>
                <td><AccountLink id={t.dest} /></td>
                <td className="text-right font-mono text-xs tabular">{fmtAmount(t.amount)}</td>
                <td><ScoreCell score={t.assessment?.risk_score} /></td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
