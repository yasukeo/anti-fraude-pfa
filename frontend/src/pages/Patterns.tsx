import { ChevronLeft, ChevronRight, Network } from "lucide-react";
import { Ring } from "../components/motion";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { AccountLink, Button, Empty, ErrorBox, Loading, PageHeader, Pagination, PillSelect, ScoreCell, SearchPill, Segmented, Table, TxLink, TypeTag } from "../components/ui";
import { PATTERN_LABELS, fmtAmount, fmtDate, fmtNum } from "../format";
import type { Page, Pattern } from "../types";

const SEV = (v: number) => (v >= 0.85 ? { c: "#c81e1e", t: "#fdecec" } : v >= 0.6 ? { c: "#b45309", t: "#fef3e2" } : { c: "#4f46e5", t: "#eef0ff" });

function PatternRow({ p, i }: { p: Pattern; i: number }) {
  const sev = SEV(p.severity);
  return (
    <Link
      to={`/motifs/${p.id}`}
      className="fg-rise group flex flex-wrap items-center gap-4 rounded-[20px] bg-[#fafbfc] px-4 py-3.5 text-ink transition-all duration-200 hover:-translate-y-0.5 hover:bg-white hover:text-ink hover:shadow-[0_18px_36px_-22px_rgb(11_18_32/0.35)]"
      style={{ animationDelay: `${0.12 + i * 0.03}s` }}
    >
      <Ring value={p.severity} size={46} stroke={5} color={sev.c} track={sev.t}>
        <span className="font-display text-[12px] font-bold" style={{ color: sev.c }}>{fmtNum(p.severity, 2)}</span>
      </Ring>
      <div className="min-w-0 flex-[1_1_300px]">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {p.label}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${p.category === "temporal" ? "bg-ochre-soft text-ochre" : "bg-[#e0e3ff] text-accent-dark"}`}>
            {p.category === "temporal" ? "Temporel" : "Graphe"}
          </span>
        </p>
        <p className="mt-0.5 truncate text-xs text-muted" title={p.description}>{p.description}</p>
      </div>
      <span className="text-xs text-muted">
        <span className="font-mono text-ink">{p.main_account}</span> · {fmtDate(p.start_at)}
      </span>
      <span className="w-[150px] text-right font-mono text-[13px] tabular">{fmtAmount(p.total_amount)}</span>
      <span className="w-14 text-right text-xs text-muted">{p.tx_count} op.</span>
      <ChevronRight className="h-4 w-4 text-[#98a2b3] transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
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
  const counts = Object.entries(res.data?.counts ?? {}).sort((x, y) => y[1].count - x[1].count);

  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Indicateurs de risque"
        title="Motifs détectés"
        subtitle="Structures relationnelles (concentration, redistribution, cycles, chaînes, répétitions) et comportements temporels inhabituels. Ce sont des indicateurs, pas des preuves de fraude."
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set("account", String(new FormData(e.currentTarget).get("account") ?? "").trim());
            }}
          >
            <SearchPill name="account" defaultValue={get("account")} placeholder="Filtrer par compte" aria-label="Compte" />
          </form>
        }
      />
      {counts.length > 0 && (
        <div className="fg-rise flex flex-wrap gap-2" style={{ animationDelay: "0.04s" }}>
          {counts.map(([k, c]) => (
            <button
              key={k}
              type="button"
              onClick={() => set("pattern_type", get("pattern_type") === k ? "" : k)}
              aria-pressed={get("pattern_type") === k}
              className={`rounded-full border px-3.5 py-2 text-[13px] transition-colors ${get("pattern_type") === k ? "border-guilloche bg-mint font-semibold text-accent-dark" : "border-rule bg-white text-ink-3 hover:bg-mint"}`}
            >
              {c.label} <span className="ml-1 font-mono text-xs">{c.count}</span>
            </button>
          ))}
        </div>
      )}
      <section className="fg-rise flex min-w-0 flex-col gap-4 rounded-[28px] border border-rule bg-sheet p-5" style={{ animationDelay: "0.08s" }}>
        <div className="flex flex-wrap items-center gap-2.5">
          <Segmented
            value={get("category")}
            onChange={(v) => set("category", v)}
            options={[
              { key: "", label: "Tous" },
              { key: "graph", label: "Graphe" },
              { key: "temporal", label: "Temporel" },
            ]}
          />
          <PillSelect label="Motif" value={get("pattern_type")} onChange={(e) => set("pattern_type", e.target.value)} className="max-w-[260px]">
            <option value="">Tous</option>
            {Object.entries(PATTERN_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </PillSelect>
          <PillSelect label="Sévérité" value={get("min_severity")} onChange={(e) => set("min_severity", e.target.value)}>
            <option value="">Toute</option>
            <option value="0.5">≥ 0,5</option>
            <option value="0.7">≥ 0,7</option>
            <option value="0.85">≥ 0,85</option>
          </PillSelect>
        </div>
        {res.error && <ErrorBox message={res.error} />}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && (
          <Empty title="Aucun motif ne correspond" hint="Les jeux de type PaySim produisent peu de structures relationnelles ; la base synthétique en contient davantage. Relancez une analyse ou modifiez les filtres." />
        )}
        {res.data && res.data.items.length > 0 && (
          <>
            <div className="flex flex-col gap-1.5">{res.data.items.map((p, i) => <PatternRow key={p.id} p={p} i={i} />)}</div>
            <div className="-mx-5 -mb-5">
              <Pagination page={page} pageSize={30} total={res.data.total} onPage={(n) => set("page", String(n))} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export function PatternDetail() {
  const { id = "" } = useParams();
  const res = useApi<Pattern>(`/patterns/${encodeURIComponent(id)}`);
  if (res.error) return <ErrorBox message={res.error} />;
  if (!res.data) return <Loading />;
  const p = res.data;
  const facts: [string, string][] = [
    ["Début", fmtDate(p.start_at)],
    ["Fin", fmtDate(p.end_at)],
    ["Opérations", String(p.tx_count)],
    ["Montant total", fmtAmount(p.total_amount)],
    ["Comptes impliqués", String(p.accounts.length)],
    ...Object.entries(p.details ?? {})
      .filter(([, v]) => typeof v !== "object")
      .map(([k, v]) => [k, typeof v === "number" ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : String(v)] as [string, string]),
  ];
  const sev = SEV(p.severity);
  return (
    <div className="flex flex-col gap-[22px]">
      <header className="fg-rise flex flex-col gap-3.5 px-1 pt-2">
        <Link to="/motifs" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-semibold text-guilloche hover:text-accent-dark">
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.4} /> Tous les motifs
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${p.category === "temporal" ? "bg-ochre-soft text-ochre" : "bg-[#e0e3ff] text-accent-dark"}`}>
              {p.category === "graph" ? "Motif de graphe" : "Motif temporel"}
            </span>
            <h1 className="mt-2 font-display text-[34px] leading-tight">{p.label}</h1>
            <p className="mt-2 max-w-[820px] text-[15px] text-muted">{p.description}</p>
          </div>
          <Link to={`/graphe?account=${encodeURIComponent(p.main_account)}`}><Button><Network className="h-4 w-4" /> Voir dans le graphe</Button></Link>
        </div>
      </header>
      <section className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <article className="fg-rise flex flex-col gap-5 rounded-[28px] border border-rule bg-sheet p-[26px]" style={{ animationDelay: "0.06s" }}>
          <div className="flex items-center gap-4">
            <Ring value={p.severity} size={96} stroke={9} color={sev.c} track={sev.t}>
              <span className="font-display text-[22px]" style={{ color: sev.c }}>{fmtNum(p.severity, 2)}</span>
            </Ring>
            <div>
              <p className="text-[13px] font-medium">Sévérité</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">Indicateur de 0 à 1 utilisé dans le score de risque des opérations concernées.</p>
            </div>
          </div>
          <div className="rounded-[18px] bg-paper px-4 py-3">
            <p className="text-xs text-muted">Compte principal</p>
            <p className="mt-0.5"><AccountLink id={p.main_account} /></p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {facts.map(([k, v]) => (
              <div key={k} className={`min-w-0 rounded-[18px] bg-[#fafbfc] px-3.5 py-2.5 ${v.length > 12 ? "col-span-2" : ""}`}>
                <p className="truncate text-xs text-muted" title={k}>{k}</p>
                <p className="mt-0.5 truncate font-mono text-[13px]" title={v}>{v}</p>
              </div>
            ))}
          </div>
        </article>
        <article className="fg-rise min-w-0 rounded-[28px] border border-rule bg-sheet p-[26px]" style={{ animationDelay: "0.12s" }}>
          <h2 className="mb-4 font-display text-xl">Opérations du motif (ordre chronologique)</h2>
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
        </article>
      </section>
    </div>
  );
}
