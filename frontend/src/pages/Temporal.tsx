import { useState } from "react";
import { Link } from "react-router-dom";
import { qs, useApi } from "../api";
import { useAuth } from "../auth";
import { PulseChart } from "../components/Charts";
import { PatternCard } from "../components/Explain";
import { AccountLink, Empty, ErrorBox, Loading, PageHeader, PillInput, PillSelect, Segmented, StatCard } from "../components/ui";
import { fmtAmount, fmtDate, fmtInt, fmtNum } from "../format";
import type { Pattern, SeriesPoint } from "../types";

interface Unusual {
  window: { hours: number; start_step: number; end_step: number; start: string; end: string; baseline: string; transaction_type: string };
  accounts: { account: string; recent_count: number; expected_count: number; ratio: number; recent_amount: number; distinct_beneficiaries_7d: number }[];
  detected_temporal_patterns: Pattern[];
}

const WINDOWS = [
  { key: "24", label: "24 h" },
  { key: "48", label: "48 h" },
  { key: "72", label: "72 h" },
  { key: "168", label: "7 jours" },
];

export default function Temporal() {
  const { overview } = useAuth();
  const last = overview?.last_step ?? 0;
  const [hours, setHours] = useState("24");
  const [endStep, setEndStep] = useState<string>("");
  const [txType, setTxType] = useState("TRANSFER");
  const end = endStep ? Number(endStep) : last;
  const h = Number(hours);
  const span = Math.max(h * 3, 72);
  const series = useApi<SeriesPoint[]>(last ? `/temporal/series${qs({ step_from: end - span + 1, step_to: end, bucket: span > 240 ? 6 : 1 })}` : null);
  const unusual = useApi<Unusual>(last ? `/temporal/unusual-activity${qs({ hours: h, end_step: end, tx_type: txType, min_count: 3, limit: 25 })}` : null);

  const accounts = unusual.data?.accounts ?? [];
  const pats = unusual.data?.detected_temporal_patterns ?? [];
  const maxRatio = Math.max(1, ...accounts.map((x) => x.ratio));
  const CARD = "fg-rise rounded-[28px] border border-rule bg-sheet p-6";

  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Analyse temporelle"
        title="Comportements dans le temps"
        subtitle="Comparez l'activité récente de chaque compte à sa propre moyenne des 7 jours précédents. Les données sont horaires (1 pas = 1 heure)."
        actions={<Segmented value={hours} options={WINDOWS} onChange={setHours} />}
      />

      {unusual.data && (
        <section className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
          <StatCard i={0} label="Comptes en hausse inhabituelle" value={fmtInt(accounts.length)} tag={`fenêtre ${WINDOWS.find((w) => w.key === hours)?.label}`} tagCls={accounts.length ? "bg-stamp-soft text-stamp" : undefined} />
          <StatCard i={1} label="Hausse maximale" value={accounts.length ? `×${fmtNum(maxRatio, 1)}` : "—"} tag="vs moyenne 7 j" tagCls="bg-ochre-soft text-ochre" />
          <StatCard i={2} label="Motifs temporels" value={fmtInt(pats.length)} tag="sur la fenêtre" />
          <StatCard i={3} label="Fenêtre analysée" value={<span className="text-[20px]">{fmtDate(unusual.data.window.end)}</span>} tag={`depuis ${fmtDate(unusual.data.window.start)}`} />
        </section>
      )}

      <article className={CARD} style={{ animationDelay: "0.1s" }}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl">Pouls des flux</h2>
            <p className="mt-1 text-[13px] text-muted">Volume d'opérations et opérations à risque élevé, heure par heure.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <PillInput label="Fin (pas)" type="number" min={1} max={last} value={endStep} placeholder={String(last)} onChange={(e) => setEndStep(e.target.value)} className="w-24" title={`Dernier pas disponible : ${last}`} />
            <PillSelect label="Type" value={txType} onChange={(e) => setTxType(e.target.value)}>
              <option value="TRANSFER">Virements</option>
              <option value="CASH_OUT">Retraits</option>
              <option value="">Tous types</option>
            </PillSelect>
          </div>
        </div>
        {series.loading && !series.data && <Loading />}
        {series.data && <PulseChart data={series.data} bucketHours={span > 240 ? 6 : 1} height={240} />}
      </article>

      <section className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <article className={`${CARD} min-w-0`} style={{ animationDelay: "0.16s" }}>
          <h2 className="mb-1 font-display text-xl">Augmentation inhabituelle de l'activité</h2>
          <p className="mb-4 text-[13px] text-muted">Rapport = opérations de la fenêtre ÷ opérations attendues d'après la moyenne des 7 jours précédents.</p>
          {unusual.error && <ErrorBox message={unusual.error} />}
          {unusual.loading && !unusual.data && <Loading />}
          {unusual.data && accounts.length === 0 && <Empty title="Aucun compte au-dessus du seuil" hint="Essayez une fenêtre plus large ou un autre type d'opération." />}
          {accounts.length > 0 && (
            <div className="flex flex-col gap-1.5">
              {accounts.map((x, i) => {
                const c = x.ratio >= 8 ? "#c81e1e" : x.ratio >= 4 ? "#b45309" : "#4f46e5";
                return (
                  <div key={x.account} className="fg-rise grid grid-cols-[minmax(110px,1fr)_minmax(120px,1.4fr)_auto] items-center gap-4 rounded-[18px] bg-[#fafbfc] px-4 py-3" style={{ animationDelay: `${0.2 + i * 0.03}s` }}>
                    <div className="min-w-0">
                      <AccountLink id={x.account} />
                      <p className="text-xs text-muted">{x.recent_count} op. · {fmtNum(x.expected_count, 1)} attendues · {x.distinct_beneficiaries_7d} bénéf.</p>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[#f1f2f6]">
                      <div className="fg-growx h-full rounded-full" style={{ width: `${Math.max(3, (x.ratio / maxRatio) * 100)}%`, background: c }} />
                    </div>
                    <div className="text-right">
                      <p className="font-mono text-sm font-semibold" style={{ color: c }}>×{fmtNum(x.ratio, 1)}</p>
                      <p className="font-mono text-xs text-muted">{fmtAmount(x.recent_amount)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </article>

        <article className={CARD} style={{ animationDelay: "0.22s" }}>
          <h2 className="mb-4 font-display text-xl">Motifs temporels sur la fenêtre</h2>
          {unusual.data && pats.length === 0 && <p className="text-sm text-muted">Aucun motif temporel sur cette fenêtre.</p>}
          <div className="flex flex-col gap-2.5">
            {pats.slice(0, 8).map((p, i) => <PatternCard key={p.id} p={p} i={i} />)}
          </div>
          {pats.length > 8 && (
            <Link to="/motifs?category=temporal" className="mt-3 inline-block text-[13px] font-semibold text-guilloche">
              Voir tous les motifs temporels
            </Link>
          )}
        </article>
      </section>
    </div>
  );
}
