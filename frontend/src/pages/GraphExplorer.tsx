import { Download, Maximize2 } from "lucide-react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { usePeriodPresets } from "../auth";
import GraphView, { GraphLegend, type GraphHandle, type GraphLayout, type GraphSelection } from "../components/GraphView";
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Segmented, Select } from "../components/ui";
import type { GraphData } from "../types";
import { SelectionInfo } from "./AlertDetail";

export default function GraphExplorer() {
  const [sp, setSp] = useSearchParams();
  const { presets } = usePeriodPresets();
  const account = sp.get("account") ?? "";
  const tx = sp.get("tx") ?? "";
  const alert = sp.get("alert") ?? "";
  const depth = sp.get("depth") ?? "1";
  const period = sp.get("period") ?? "all";
  const minAmount = sp.get("min_amount") ?? "";
  const types = sp.get("types") ?? "";
  const [layout, setLayout] = useState<GraphLayout>("cose");
  const [selection, setSelection] = useState<GraphSelection>(null);
  const handle = useRef<GraphHandle>(null);
  const p = presets.find((x) => x.key === period) ?? presets[3];
  const hasCenter = Boolean(account || tx || alert);
  const path = hasCenter
    ? `/graph/subgraph${qs({
        account,
        tx_ref: tx,
        alert_ref: alert,
        depth,
        min_amount: minAmount,
        types,
        step_from: tx || alert ? undefined : p.step_from,
        step_to: tx || alert ? undefined : p.step_to,
        max_edges: 500,
      })}`
    : null;
  const res = useApi<GraphData>(path);

  const update = (entries: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(entries)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setSp(next, { replace: true });
    setSelection(null);
  };

  const exportPng = () => {
    const uri = handle.current?.exportPng();
    if (!uri) return;
    const a = document.createElement("a");
    a.href = uri;
    a.download = `graphe_${account || tx || alert}.png`;
    a.click();
  };

  return (
    <>
      <PageHeader
        eyebrow="Analyse des graphes transactionnels"
        title="Graphe des comptes"
        subtitle="G = (V, E) : chaque nœud est un compte, chaque flèche un ensemble d'opérations entre deux comptes. Partez d'un compte, d'une transaction ou d'une alerte."
      />
      <Card bodyClass="p-0">
        <form
          className="grid gap-3 border-b border-rule-2 px-4 py-3 md:grid-cols-[1.4fr_0.8fr_0.8fr_0.8fr_0.9fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const q = String(f.get("center") ?? "").trim();
            const up = q.toUpperCase();
            update({
              account: /^ALT/.test(up) || /^TX/.test(up) ? "" : q,
              tx: /^TX/.test(up) ? up : "",
              alert: /^ALT/.test(up) ? up : "",
              min_amount: String(f.get("min_amount") ?? ""),
            });
          }}
        >
          <Field label="Compte, transaction ou alerte">
            <Input name="center" defaultValue={account || tx || alert} placeholder="C123…, TX000…, ALT-000…" />
          </Field>
          <Field label="Profondeur">
            <Select value={depth} onChange={(e) => update({ depth: e.target.value })}>
              <option value="1">1 saut</option>
              <option value="2">2 sauts</option>
            </Select>
          </Field>
          <Field label="Période">
            <Select value={period} onChange={(e) => update({ period: e.target.value })} disabled={Boolean(tx || alert)}>
              {presets.map((x) => (
                <option key={x.key} value={x.key}>{x.key === "all" ? "Toute la période" : `Dernières ${x.label}`}</option>
              ))}
            </Select>
          </Field>
          <Field label="Types">
            <Select value={types} onChange={(e) => update({ types: e.target.value })}>
              <option value="">Tous</option>
              <option value="TRANSFER">Virements</option>
              <option value="TRANSFER,CASH_OUT">Virements et retraits</option>
            </Select>
          </Field>
          <Field label="Montant min.">
            <Input name="min_amount" type="number" min={0} defaultValue={minAmount} />
          </Field>
          <div className="flex items-end">
            <Button tone="primary" type="submit">Explorer</Button>
          </div>
        </form>
        <div className="p-4">
          {!hasCenter && (
            <Empty
              title="Choisissez un point de départ"
              hint="Saisissez un compte (ex. C1234567890), une transaction (TX…) ou une alerte (ALT-…). Les comptes très connectés (agents, marchands) ne sont pas développés pour garder le graphe lisible."
            />
          )}
          {res.loading && <Loading label="Construction du sous-graphe…" />}
          {res.error && <ErrorBox message={res.error} />}
          {res.data && res.data.nodes.length === 0 && <Empty title="Aucune relation trouvée" hint="Vérifiez l'identifiant ou retirez les filtres." />}
          {res.data && res.data.nodes.length > 0 && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Segmented
                    value={layout}
                    onChange={setLayout}
                    options={[
                      { key: "cose", label: "Force" },
                      { key: "concentric", label: "Concentrique" },
                      { key: "breadthfirst", label: "Flux" },
                    ]}
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => handle.current?.fit()}><Maximize2 className="h-3.5 w-3.5" /> Recentrer</Button>
                    <Button size="sm" onClick={exportPng}><Download className="h-3.5 w-3.5" /> Exporter PNG</Button>
                  </div>
                </div>
                <GraphView data={res.data} layout={layout} height={600} onSelect={setSelection} handle={handle} />
                <GraphLegend />
              </div>
              <div className="space-y-3">
                <div className="rounded border border-rule-2 p-3 text-sm">
                  <p className="eyebrow mb-1 text-muted">Sous-graphe</p>
                  <p className="font-mono text-xs">
                    {res.data.stats.nodes} comptes · {res.data.stats.edges} relations · {res.data.stats.transactions} opérations
                  </p>
                  {res.data.truncated && <p className="mt-1 text-xs text-ochre">Affichage plafonné : les opérations les plus risquées sont prioritaires. Affinez les filtres pour voir le reste.</p>}
                </div>
                {selection ? <SelectionInfo selection={selection} /> : <p className="text-sm text-muted">Cliquez sur un compte ou une relation pour en voir le détail.</p>}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
