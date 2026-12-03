import { ArrowRight, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { qs, useApi } from "../api";
import { useAuth, usePeriodPresets } from "../auth";
import { AnimatedNumber, Ring, Sparkline } from "../components/motion";
import { Empty, ErrorBox, Segmented, StatusBadge } from "../components/ui";
import { LEVEL_COLORS, TYPE_LABELS, fmtAmount, fmtCompact, fmtDate, fmtInt, fmtPct, levelOf } from "../format";
import type { AlertRow, Dashboard as DashboardData, Page, SeriesPoint } from "../types";

type PresetKey = "24h" | "72h" | "7d" | "all";
const CARD = "rounded-[28px] border border-rule bg-sheet";
const delay = (s: number) => ({ animationDelay: `${s}s` });

/* ------------------------------------------------------------------ indicateur */
function Kpi({ label, chip, chipCls, value, format, note, spark, color, i }: {
  label: string; chip: string; chipCls: string; value: number; format: (v: number) => string;
  note: string; spark: number[]; color: string; i: number;
}) {
  return (
    <article className={`${CARD} fg-rise fg-lift px-[22px] pb-[18px] pt-[22px]`} style={delay(0.1 + i * 0.06)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-3">{label}</span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${chipCls}`}>{chip}</span>
      </div>
      <div className="mt-3.5 font-display text-[36px] leading-none">
        <AnimatedNumber value={value} format={format} />
      </div>
      <p className="mt-2 truncate text-[13px] text-muted">{note}</p>
      <div className="mt-3.5">
        <Sparkline data={spark} color={color} height={48} />
      </div>
    </article>
  );
}

/* ------------------------------------------------------- activité et risque */
function ActivityChart({ series, bucketHours }: { series: SeriesPoint[]; bucketHours: number }) {
  if (!series.length) return <Empty title="Aucune opération sur la période" />;
  const maxTx = Math.max(...series.map((s) => s.transactions), 1);
  const maxRisk = Math.max(...series.map((s) => s.high_risk), 1);
  const step = Math.max(1, Math.ceil(series.length / 16));
  const label = (s: SeriesPoint) => {
    const d = new Date(s.datetime);
    return bucketHours >= 24 ? String(d.getDate()).padStart(2, "0") : `${String(d.getHours()).padStart(2, "0")}h`;
  };
  return (
    <div>
      <div className="flex h-[190px] items-end gap-[clamp(2px,0.7vw,10px)]">
        {series.map((s, i) => (
          <div key={s.bucket} className="flex h-full flex-1 items-end justify-center">
            <div
              className="fg-grow w-full max-w-[34px] rounded-t-[10px] rounded-b-[6px] bg-gradient-to-b from-[#a5acff] to-[#c7cbff]"
              style={{ height: `${Math.max(2, (s.transactions / maxTx) * 100)}%`, ...delay(0.3 + i * 0.03) }}
              title={`${fmtDate(s.datetime)} : ${fmtInt(s.transactions)} opérations`}
            />
          </div>
        ))}
      </div>
      <div className="mt-3 flex h-16 items-end gap-[clamp(2px,0.7vw,10px)] border-t border-dashed border-rule pt-3">
        {series.map((s, i) => (
          <div key={s.bucket} className="flex h-full flex-1 items-end justify-center">
            <div
              className="fg-grow w-2.5 rounded-full bg-stamp"
              style={{ height: `${s.high_risk ? Math.max(6, (s.high_risk / maxRisk) * 100) : 0}%`, ...delay(0.6 + i * 0.03) }}
              title={`${fmtDate(s.datetime)} : ${fmtInt(s.high_risk)} à risque élevé`}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-[clamp(2px,0.7vw,10px)]">
        {series.map((s, i) => (
          <div key={s.bucket} className="flex-1 text-center font-mono text-[11px] text-muted">{i % step === 0 ? label(s) : ""}</div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ page */
export default function Dashboard() {
  const { user } = useAuth();
  const { presets } = usePeriodPresets();
  const [preset, setPreset] = useState<PresetKey>("all");
  const p = presets.find((x) => x.key === preset)!;
  const dash = useApi<DashboardData>(`/dashboard${qs({ step_from: p.step_from, step_to: p.step_to })}`);
  const queue = useApi<Page<AlertRow>>(`/alerts${qs({ status: "new,in_progress", sort: "risk", page_size: 5, step_from: p.step_from, step_to: p.step_to })}`);
  const d = dash.data;
  const firstName = user?.full_name.split(" ")[0] ?? "";
  const series = d?.series ?? [];
  const metrics = d?.overview.model?.test_metrics;
  const inProgress = d?.alerts_by_status.in_progress?.count ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="fg-rise flex flex-wrap items-center justify-end gap-3">
        <Segmented value={preset} options={presets.map((x) => ({ key: x.key as PresetKey, label: x.label }))} onChange={setPreset} />
      </header>

      {dash.error && <ErrorBox message={dash.error} onRetry={dash.reload} />}
      {!d && dash.loading && (
        <div className="space-y-6" aria-busy="true">
          <div className="h-24 w-2/3 animate-pulse rounded-[28px] bg-white" />
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[214px] animate-pulse rounded-[28px] bg-white" />)}</div>
          <div className="h-[360px] animate-pulse rounded-[28px] bg-white" />
        </div>
      )}

      {d && (
        <>
          <section className="fg-rise flex flex-wrap items-end justify-between gap-5 px-1" style={delay(0.05)}>
            <div>
              <p className="text-[15px] text-muted">Bonjour {firstName}</p>
              <h1 className="mt-1 font-display text-[40px] leading-[1.1]">
                <AnimatedNumber value={d.kpis.alerts_pending} format={fmtInt} /> alertes attendent votre décision
              </h1>
              <p className="mt-2.5 max-w-[680px] text-[15px] text-muted">
                Du {fmtDate(d.period.from)} au {fmtDate(d.period.to)} · {fmtInt(d.kpis.analyzed)} opérations analysées ·{" "}
                {inProgress ? `${fmtInt(inProgress)} en cours d'analyse` : "aucune alerte encore prise en charge"}.
              </p>
            </div>
            <Link
              to="/alertes?status=new,in_progress"
              className="inline-flex h-12 items-center gap-2 rounded-full bg-guilloche px-[22px] text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgb(79_70_229/0.8)] transition-colors hover:bg-guilloche-2 hover:text-white"
            >
              Ouvrir la file d'alertes <ArrowRight className="h-4 w-4" />
            </Link>
          </section>

          <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(230px,1fr))]">
            <Kpi i={0} label="Alertes à traiter" chip="Priorité" chipCls="bg-stamp-soft text-stamp" value={d.kpis.alerts_pending}
              format={fmtInt} note={`${fmtInt(d.kpis.alerts_total)} alertes au total`} spark={series.map((s) => s.high_risk)} color="#c81e1e" />
            <Kpi i={1} label="Montant signalé" chip="Exposition" chipCls="bg-ochre-soft text-ochre" value={d.kpis.suspicious_amount}
              format={fmtCompact} note={`${fmtPct(d.kpis.suspicious_amount / Math.max(1, d.kpis.total_amount), 1)} des ${fmtCompact(d.kpis.total_amount)} échangés`}
              spark={series.map((s) => s.amount)} color="#b45309" />
            <Kpi i={2} label="Opérations analysées" chip="Volume" chipCls="bg-mint text-accent-dark" value={d.kpis.analyzed}
              format={fmtInt} note={`${fmtInt(d.kpis.suspicious)} à risque élevé · ${fmtInt(d.kpis.moderate)} modérées`}
              spark={series.map((s) => s.transactions)} color="#4f46e5" />
            <Kpi i={3} label="Clients notifiés" chip="Canal simulé" chipCls="bg-low-soft text-low" value={d.kpis.notifications_sent}
              format={fmtInt} note="courriels et SMS" spark={series.map((s) => s.alerts)} color="#067647" />
          </section>

          <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(340px,1fr))]">
            <article className={`${CARD} fg-rise min-w-0 p-6 xl:col-span-2`} style={delay(0.25)}>
              <div className="mb-5 flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl">Activité et risque {d.period.bucket_hours >= 24 ? "par jour" : "par heure"}</h2>
                  <p className="mt-1 text-[13px] text-muted">Volume d'opérations (haut) et opérations à risque élevé (bas).</p>
                </div>
                <div className="flex gap-4 text-xs text-ink-3">
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[4px] bg-[#c7cbff]" />Opérations</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[4px] bg-stamp" />À risque élevé</span>
                </div>
              </div>
              <ActivityChart series={series} bucketHours={d.period.bucket_hours} />
            </article>

            <article className={`${CARD} fg-rise flex flex-col gap-[18px] p-6`} style={delay(0.32)}>
              <h2 className="font-display text-xl">Modèle de détection</h2>
              {d.overview.model && metrics ? (
                <>
                  <div className="flex justify-between gap-2">
                    {([["precision", "Précision", "#4f46e5"], ["recall", "Rappel", "#b45309"], ["f1", "F1", "#067647"]] as const).map(([k, lbl, color]) => (
                      <div key={k} className="flex flex-col items-center gap-2">
                        <Ring value={metrics[k]} size={92} stroke={8} color={color} track="#eef0f4">
                          <span className="font-display text-[18px]">{fmtPct(metrics[k], 1)}</span>
                        </Ring>
                        <span className="text-[13px] text-ink-3">{lbl}</span>
                      </div>
                    ))}
                  </div>
                  <p className="text-[13px] leading-relaxed text-muted">
                    <span className="font-mono text-ink-3">{d.overview.model.selected_model}</span>, mesuré sur une période de test jamais vue à l'entraînement.
                  </p>
                </>
              ) : (
                <Empty title="Aucun modèle actif" hint="Les scores reposent sur des règles de repli." />
              )}
              <div className="mt-auto border-t border-rule-2 pt-4">
                <p className="text-[13px] font-medium text-ink-3">Répartition du risque</p>
                <div className="mt-2.5 flex h-2.5 overflow-hidden rounded-full bg-low-soft">
                  {(["high", "medium"] as const).map((k) => {
                    const v = d.risk_levels[k]?.count ?? 0;
                    return v ? <div key={k} className="fg-growx" style={{ width: `${(v / Math.max(1, d.kpis.analyzed)) * 100}%`, minWidth: k === "high" ? 6 : 3, background: LEVEL_COLORS[k] }} /> : null;
                  })}
                </div>
                <div className="mt-3 flex flex-col gap-1.5 text-[13px]">
                  {(["high", "medium", "low"] as const).map((k) => {
                    const v = d.risk_levels[k]?.count ?? 0;
                    return (
                      <div key={k} className="flex justify-between">
                        <span className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: LEVEL_COLORS[k] }} />{{ high: "Élevé", medium: "Modéré", low: "Faible" }[k]}</span>
                        <span className="font-mono text-ink-3">{fmtInt(v)} · {fmtPct(v / Math.max(1, d.kpis.analyzed), 2)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </article>
          </section>

          <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(340px,1fr))]">
            <article className={`${CARD} fg-rise min-w-0 px-4 pb-4 pt-6 xl:col-span-2`} style={delay(0.4)}>
              <div className="flex items-center justify-between px-2 pb-2.5">
                <h2 className="font-display text-xl">À traiter en priorité</h2>
                <Link to="/alertes?status=new,in_progress" className="rounded-full bg-mint px-3.5 py-2 text-[13px] font-semibold text-accent-dark">
                  Voir les {fmtInt(d.kpis.alerts_pending)}
                </Link>
              </div>
              {queue.data && queue.data.items.length === 0 && <Empty title="Aucune alerte ouverte sur la période" hint="Les nouvelles alertes apparaissent ici après chaque analyse." />}
              {queue.data?.items.map((a, i) => {
                const lvl = levelOf(a.risk_score);
                return (
                  <Link key={a.id} to={`/alertes/${a.alert_ref}`} className="fg-rise group flex flex-wrap items-center gap-3.5 rounded-[18px] p-3 text-ink transition-colors hover:bg-[#f7f8fb]" style={delay(0.5 + i * 0.06)}>
                    <Ring value={a.risk_score / 100} size={48} stroke={5} color={LEVEL_COLORS[lvl]} track={{ high: "#fdecec", medium: "#fef3e2", low: "#e7f6ee" }[lvl]}>
                      <span className="text-xs font-bold" style={{ color: LEVEL_COLORS[lvl] }}>{Math.round(a.risk_score)}</span>
                    </Ring>
                    <div className="min-w-0 flex-[1_1_240px]">
                      <p className="truncate text-sm font-semibold">{a.title}</p>
                      <p className="mt-0.5 text-xs text-muted"><span className="font-mono">{a.alert_ref}</span> · {fmtDate(a.detected_at)}</p>
                    </div>
                    <span className="whitespace-nowrap font-mono text-[13px]">{fmtAmount(a.total_amount)}</span>
                    <StatusBadge status={a.status} />
                    <ChevronRight className="h-4 w-4 text-[#98a2b3] transition-transform group-hover:translate-x-0.5" />
                  </Link>
                );
              })}
            </article>

            <article className={`${CARD} fg-rise flex flex-col gap-3.5 p-6`} style={delay(0.48)}>
              <h2 className="font-display text-xl">Opérations par type</h2>
              {d.by_type.map((t, i) => {
                const max = Math.max(...d.by_type.map((x) => x.count), 1);
                return (
                  <div key={t.type}>
                    <div className="flex justify-between text-[13px]">
                      <span className="font-medium">{TYPE_LABELS[t.type] ?? t.type}</span>
                      <span className="text-muted"><span className="font-mono">{fmtInt(t.count)}</span> · {fmtInt(t.high_risk)} à risque</span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#f1f2f6]">
                      <div className="fg-growx h-full rounded-full" style={{ width: `${(t.count / max) * 100}%`, background: t.high_risk ? "#4f46e5" : "#c7cbff", ...delay(0.55 + i * 0.06) }} />
                    </div>
                  </div>
                );
              })}
              {d.patterns.length > 0 && (
                <div className="mt-2 border-t border-rule-2 pt-4">
                  <p className="text-[13px] font-medium text-ink-3">Motifs détectés</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {d.patterns.map((pt) => (
                      <Link key={pt.pattern_type} to={`/motifs?pattern_type=${pt.pattern_type}`} className="rounded-full bg-paper px-3 py-1 text-xs text-ink-3 hover:bg-mint hover:text-accent-dark">
                        {pt.label} <span className="font-mono">{fmtInt(pt.count)}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </article>
          </section>
        </>
      )}
    </div>
  );
}
