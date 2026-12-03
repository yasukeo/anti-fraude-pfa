import { useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { usePeriodPresets } from "../auth";
import { AccountLink, Card, Empty, ErrorBox, Input, LevelBadge, Loading, PageHeader, Pagination, ScoreCell, Select, Table, TxLink, TypeTag } from "../components/ui";
import { TYPE_LABELS, fmtAmount, fmtDate } from "../format";
import type { Page, Tx } from "../types";

export default function Transactions() {
  const [sp, setSp] = useSearchParams();
  const { presets } = usePeriodPresets();
  const get = (k: string) => sp.get(k) ?? "";
  const period = get("period") || "all";
  const p = presets.find((x) => x.key === period) ?? presets[3];
  const page = Number(get("page") || 1);
  const params = {
    q: get("q"),
    type: get("type"),
    risk_level: get("risk_level"),
    min_amount: get("min_amount"),
    max_amount: get("max_amount"),
    is_fraud: get("is_fraud"),
    sort: get("sort") || "step",
    order: get("order") || "desc",
    step_from: p.step_from,
    step_to: p.step_to,
    page,
    page_size: 50,
  };
  const res = useApi<Page<Tx>>(`/transactions${qs(params)}`);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== "page") next.delete("page");
    setSp(next, { replace: true });
  };

  return (
    <>
      <PageHeader eyebrow="Consultation" title="Transactions" subtitle="Recherchez une opération par référence ou par compte, filtrez par type, niveau de risque, montant et période." />
      <Card bodyClass="p-0">
        <form
          className="grid grid-cols-2 gap-3 border-b border-rule-2 px-4 py-3 md:grid-cols-4 xl:grid-cols-8"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const next = new URLSearchParams(sp);
            for (const k of ["q", "min_amount", "max_amount"]) {
              const v = String(f.get(k) ?? "").trim();
              if (v) next.set(k, v);
              else next.delete(k);
            }
            next.delete("page");
            setSp(next, { replace: true });
          }}
        >
          <Input name="q" defaultValue={get("q")} placeholder="TX… ou compte C…/M…" aria-label="Référence ou compte" className="col-span-2" />
          <Select aria-label="Type" value={get("type")} onChange={(e) => set("type", e.target.value)}>
            <option value="">Tous types</option>
            {Object.entries(TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
          <Select aria-label="Niveau de risque" value={get("risk_level")} onChange={(e) => set("risk_level", e.target.value)}>
            <option value="">Tous niveaux</option>
            <option value="high">Élevé</option>
            <option value="medium">Modéré</option>
            <option value="medium,high">Modéré et élevé</option>
            <option value="low">Faible</option>
          </Select>
          <Input name="min_amount" type="number" min={0} defaultValue={get("min_amount")} placeholder="Montant min." aria-label="Montant minimum" />
          <Input name="max_amount" type="number" min={0} defaultValue={get("max_amount")} placeholder="Montant max." aria-label="Montant maximum" />
          <Select aria-label="Période" value={period} onChange={(e) => set("period", e.target.value)}>
            {presets.map((x) => (
              <option key={x.key} value={x.key}>{x.key === "all" ? "Toute la période" : `Dernières ${x.label}`}</option>
            ))}
          </Select>
          <Select
            aria-label="Tri"
            value={`${params.sort}:${params.order}`}
            onChange={(e) => {
              const [s, o] = e.target.value.split(":");
              const next = new URLSearchParams(sp);
              next.set("sort", s);
              next.set("order", o);
              next.delete("page");
              setSp(next, { replace: true });
            }}
          >
            <option value="step:desc">Plus récentes</option>
            <option value="step:asc">Plus anciennes</option>
            <option value="risk:desc">Score décroissant</option>
            <option value="amount:desc">Montant décroissant</option>
          </Select>
          <button type="submit" className="sr-only">Rechercher</button>
        </form>
        {res.error && <div className="p-4"><ErrorBox message={res.error} onRetry={res.reload} /></div>}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && <Empty title="Aucune transaction ne correspond" hint="Vérifiez la référence saisie ou élargissez la période." />}
        {res.data && res.data.items.length > 0 && (
          <>
            <Table head={["Transaction", "Date", "Type", "Émetteur", "Bénéficiaire", "Montant", "Score", "Niveau", "Étiquette"]}>
              {res.data.items.map((t) => (
                <tr key={t.id}>
                  <td><TxLink id={t.tx_ref} /></td>
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(t.occurred_at)}</td>
                  <td><TypeTag type={t.type} /></td>
                  <td><AccountLink id={t.origin} /></td>
                  <td><AccountLink id={t.dest} /></td>
                  <td className="text-right font-mono text-xs tabular">{fmtAmount(t.amount)}</td>
                  <td><ScoreCell score={t.assessment?.risk_score} /></td>
                  <td>{t.assessment ? <LevelBadge level={t.assessment.risk_level} /> : <span className="text-xs text-muted">non analysée</span>}</td>
                  <td className="text-xs text-muted" title="Étiquette du jeu de données (isFraud)">{t.is_fraud == null ? "—" : t.is_fraud ? "fraude" : "normale"}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={50} total={res.data.total} onPage={(n) => set("page", String(n))} />
          </>
        )}
      </Card>
    </>
  );
}
