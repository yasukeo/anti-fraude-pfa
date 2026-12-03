import { ChevronRight, Search } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { Ring } from "../components/motion";
import { Empty, ErrorBox, Loading, PageHeader, Pagination, Segmented, StatusBadge } from "../components/ui";
import { LEVEL_COLORS, PATTERN_LABELS, fmtAmount, fmtCompact, fmtDate, fmtInt, fmtPct, levelOf } from "../format";
import type { AlertRow, Page } from "../types";

const STATUS_FILTERS = [
  { key: "new,in_progress", label: "À traiter" },
  { key: "new", label: "Nouvelles" },
  { key: "in_progress", label: "En cours" },
  { key: "confirmed", label: "Confirmées" },
  { key: "rejected", label: "Rejetées" },
  { key: "closed", label: "Clôturées" },
  { key: "", label: "Toutes" },
];
const SOFT = { high: "#fdecec", medium: "#fef3e2", low: "#e7f6ee" } as const;
const pill = "h-10 rounded-full border border-rule bg-white px-3.5 text-[13px] text-ink focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15";

interface Summary { count: number; total_amount: number; status_counts: Record<string, number> }

function Stat({ label, value, tag, tagCls, i }: { label: string; value: string; tag: string; tagCls: string; i: number }) {
  return (
    <div className="fg-rise rounded-[24px] border border-rule bg-sheet px-5 py-[18px]" style={{ animationDelay: `${0.06 + i * 0.05}s` }}>
      <p className="text-[13px] text-muted">{label}</p>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
        <span className="font-display text-[30px] leading-none tabular">{value}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tagCls}`}>{tag}</span>
      </div>
    </div>
  );
}

function AlertCard({ a, i }: { a: AlertRow; i: number }) {
  const lvl = levelOf(a.risk_score);
  return (
    <Link
      to={`/alertes/${encodeURIComponent(a.alert_ref)}`}
      className="fg-rise group flex flex-wrap items-center gap-4 rounded-[20px] bg-[#fafbfc] px-4 py-3.5 text-ink transition-all duration-200 hover:-translate-y-0.5 hover:bg-white hover:text-ink hover:shadow-[0_18px_36px_-22px_rgb(11_18_32/0.35)]"
      style={{ animationDelay: `${0.15 + i * 0.03}s` }}
    >
      <Ring value={a.risk_score / 100} size={46} stroke={5} color={LEVEL_COLORS[lvl]} track={SOFT[lvl]}>
        <span className="font-display text-[14px] font-bold" style={{ color: LEVEL_COLORS[lvl] }}>{Math.round(a.risk_score)}</span>
      </Ring>
      <div className="min-w-0 flex-[1_1_260px]">
        <p className="truncate text-sm font-semibold" title={a.summary}>{a.title}</p>
        <p className="mt-0.5 text-xs text-muted">
          <span className="font-mono">{a.alert_ref}</span> · {fmtDate(a.detected_at)}
          {a.assigned_to && <> · assignée à {a.assigned_to}</>}
        </p>
      </div>
      <span className="max-w-[240px] truncate rounded-full bg-[#f1f2f6] px-2.5 py-1 text-xs text-ink-3" title={a.pattern_labels.join(", ")}>
        {a.pattern_labels.length ? a.pattern_labels.join(" · ") : "Transaction isolée"}
      </span>
      <span className="w-[140px] text-right font-mono text-[13px] tabular">{fmtAmount(a.total_amount)}</span>
      <StatusBadge status={a.status} />
      <ChevronRight className="h-4 w-4 text-[#98a2b3] transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

export default function Alerts() {
  const [sp, setSp] = useSearchParams();
  const status = sp.get("status") ?? "new,in_progress";
  const level = sp.get("risk_level") ?? "";
  const pattern = sp.get("pattern_type") ?? "";
  const q = sp.get("q") ?? "";
  const sort = sp.get("sort") ?? "risk";
  const page = Number(sp.get("page") ?? 1);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== "page") next.delete("page");
    if (k === "status" && !v) next.set("status", "");
    setSp(next, { replace: true });
  };
  const res = useApi<Page<AlertRow>>(`/alerts${qs({ status, risk_level: level, pattern_type: pattern, q, sort, page, page_size: 25 })}`);
  const sum = useApi<Summary>("/alerts/summary");
  const sc = sum.data?.status_counts ?? {};
  const pending = (sc.new ?? 0) + (sc.in_progress ?? 0);
  const total = sum.data?.count ?? 0;

  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Suivi des alertes"
        title="Alertes"
        subtitle="Chaque alerte regroupe les opérations à risque élevé qui partagent un même comportement suspect."
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              set("q", String(new FormData(e.currentTarget).get("q") ?? ""));
            }}
            className="flex h-[46px] min-w-[300px] items-center gap-2 rounded-full border border-rule bg-white px-4 focus-within:border-guilloche focus-within:ring-4 focus-within:ring-guilloche/15"
          >
            <Search className="h-4 w-4 text-muted" aria-hidden="true" />
            <input name="q" type="search" defaultValue={q} placeholder="ALT-000123 ou mot du titre" aria-label="Rechercher une alerte" className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted/80" />
          </form>
        }
      />

      {sum.data && (
        <section className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
          <Stat i={0} label="À traiter" value={fmtInt(pending)} tag={fmtPct(pending / Math.max(1, total), 0)} tagCls="bg-stamp-soft text-stamp" />
          <Stat i={1} label="En cours d'analyse" value={fmtInt(sc.in_progress ?? 0)} tag="prises en charge" tagCls="bg-[#f1f2f6] text-ink-3" />
          <Stat i={2} label="Confirmées" value={fmtInt(sc.confirmed ?? 0)} tag="décision humaine" tagCls="bg-[#f1f2f6] text-ink-3" />
          <Stat i={3} label="Montant concerné" value={fmtCompact(sum.data.total_amount)} tag={`${fmtInt(total)} alertes`} tagCls="bg-ochre-soft text-ochre" />
        </section>
      )}

      <section className="fg-rise flex min-w-0 flex-col gap-4 rounded-[28px] border border-rule bg-sheet p-5" style={{ animationDelay: "0.12s" }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented value={status} options={STATUS_FILTERS} onChange={(v) => set("status", v)} />
          <div className="flex flex-wrap gap-2.5">
            <label className="flex items-center gap-2 text-[13px] text-ink-3">Niveau
              <select value={level} onChange={(e) => set("risk_level", e.target.value)} className={pill}>
                <option value="">Tous</option>
                <option value="high">Élevé</option>
                <option value="medium">Modéré</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-ink-3">Motif
              <select value={pattern} onChange={(e) => set("pattern_type", e.target.value)} className={`${pill} max-w-[220px]`}>
                <option value="">Tous</option>
                {Object.entries(PATTERN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-[13px] text-ink-3">Tri
              <select value={sort} onChange={(e) => set("sort", e.target.value)} className={pill}>
                <option value="risk">Score décroissant</option>
                <option value="recent">Plus récentes</option>
                <option value="updated">Dernière mise à jour</option>
              </select>
            </label>
          </div>
        </div>

        {res.error && <ErrorBox message={res.error} onRetry={res.reload} />}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && (
          <Empty title="Aucune alerte ne correspond à ces filtres" hint="Élargissez le statut ou retirez un filtre." />
        )}
        {res.data && res.data.items.length > 0 && (
          <>
            <div className="flex flex-col gap-1.5">
              {res.data.items.map((a, i) => <AlertCard key={a.id} a={a} i={i} />)}
            </div>
            <div className="-mx-5 -mb-5">
              <Pagination page={page} pageSize={25} total={res.data.total} onPage={(p) => set("page", String(p))} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}
