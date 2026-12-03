import { Download, Maximize2 } from "lucide-react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { usePeriodPresets } from "../auth";
import GraphView, { GraphLegend, type GraphHandle, type GraphLayout, type GraphSelection } from "../components/GraphView";
import { Button, Empty, ErrorBox, Loading, PageHeader, Segmented } from "../components/ui";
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

  const pill = "h-10 rounded-full border border-rule bg-white px-3.5 text-[13px] text-ink focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15 disabled:opacity-50";
  const chip = "rounded-full bg-[#f1f2f6] px-3 py-1.5 text-xs font-semibold text-ink-3";

  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Analyse des graphes transactionnels"
        title="Graphe des comptes"
        subtitle="Chaque nœud est un compte, chaque flèche un ensemble d'opérations entre deux comptes. Partez d'un compte, d'une transaction ou d'une alerte."
      />
      <form
        className="fg-rise flex flex-wrap items-center gap-2.5 rounded-[28px] border border-rule bg-sheet p-3.5"
        style={{ animationDelay: "0.04s" }}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const q = String(f.get("center") ?? "").trim();
          const up = q.toUpperCase();
          update({
            account: /^ALT/.test(up) || /^(TX|PS)\d/.test(up) ? "" : q,
            tx: /^(TX|PS)\d/.test(up) ? up : "",
            alert: /^ALT/.test(up) ? up : "",
            min_amount: String(f.get("min_amount") ?? ""),
          });
        }}
      >
        <label className="flex h-[46px] min-w-[280px] flex-[1_1_280px] items-center gap-2 rounded-full border border-rule bg-white px-4 focus-within:border-guilloche focus-within:ring-4 focus-within:ring-guilloche/15">
          <span className="text-[13px] text-muted">Centre</span>
          <input name="center" defaultValue={account || tx || alert} placeholder="C123…, transaction ou ALT-000…" aria-label="Compte, transaction ou alerte" className="flex-1 bg-transparent font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-muted/80" />
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink-3">Profondeur
          <select value={depth} onChange={(e) => update({ depth: e.target.value })} className={pill}>
            <option value="1">1 saut</option>
            <option value="2">2 sauts</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink-3">Période
          <select value={period} onChange={(e) => update({ period: e.target.value })} disabled={Boolean(tx || alert)} className={pill}>
            {presets.map((x) => (
              <option key={x.key} value={x.key}>{x.key === "all" ? "Toute la période" : `Dernières ${x.label}`}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink-3">Types
          <select value={types} onChange={(e) => update({ types: e.target.value })} className={pill}>
            <option value="">Tous</option>
            <option value="TRANSFER">Virements</option>
            <option value="TRANSFER,CASH_OUT">Virements et retraits</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink-3">Montant min.
          <input name="min_amount" type="number" min={0} defaultValue={minAmount} className={`${pill} w-28`} />
        </label>
        <Button tone="primary" type="submit">Explorer</Button>
      </form>

      {!hasCenter && (
        <div className="fg-rise rounded-[28px] border border-rule bg-sheet p-6" style={{ animationDelay: "0.08s" }}>
          <Empty
            title="Choisissez un point de départ"
            hint="Saisissez un compte (ex. C1234567890), une transaction ou une alerte (ALT-…). Les comptes très connectés (agents, marchands) ne sont pas développés pour garder le graphe lisible."
          />
        </div>
      )}
      {res.loading && <Loading label="Construction du sous-graphe…" />}
      {res.error && <ErrorBox message={res.error} />}
      {res.data && res.data.nodes.length === 0 && <Empty title="Aucune relation trouvée" hint="Vérifiez l'identifiant ou retirez les filtres." />}
      {res.data && res.data.nodes.length > 0 && (
        <section className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <article className="fg-rise min-w-0 rounded-[28px] border border-rule bg-sheet p-5" style={{ animationDelay: "0.08s" }}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
              <div className="flex flex-wrap gap-2">
                <span className={chip}>{res.data.stats.nodes} comptes</span>
                <span className={chip}>{res.data.stats.edges} relations</span>
                <span className={chip}>{res.data.stats.transactions} opérations</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  value={layout}
                  onChange={setLayout}
                  options={[
                    { key: "cose", label: "Force" },
                    { key: "concentric", label: "Concentrique" },
                    { key: "breadthfirst", label: "Flux" },
                  ]}
                />
                <Button size="sm" onClick={() => handle.current?.fit()} aria-label="Recentrer"><Maximize2 className="h-3.5 w-3.5" /></Button>
                <Button size="sm" onClick={exportPng}><Download className="h-3.5 w-3.5" /> PNG</Button>
              </div>
            </div>
            <GraphView data={res.data} layout={layout} height={580} onSelect={setSelection} handle={handle} />
            <div className="px-1 pt-3"><GraphLegend /></div>
          </article>
          <div className="flex flex-col gap-5">
            <article className="fg-rise rounded-[28px] border border-rule bg-sheet p-6" style={{ animationDelay: "0.14s" }}>
              <p className="text-xs text-muted">Sélection</p>
              <div className="mt-2">
                {selection ? <SelectionInfo selection={selection} /> : <p className="text-sm text-muted">Cliquez sur un compte ou une relation pour en voir le détail.</p>}
              </div>
            </article>
            {res.data.truncated && (
              <p className="fg-rise rounded-[20px] bg-ochre-soft px-4 py-3 text-[13px] text-ochre">Affichage plafonné : les opérations les plus risquées sont prioritaires. Affinez les filtres pour voir le reste.</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
