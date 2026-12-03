import { useState } from "react";
import { Link } from "react-router-dom";
import { qs, useApi } from "../api";
import { usePeriodPresets } from "../auth";
import { PulseChart } from "../components/Charts";
import { AlertLink, BarRow, Card, Empty, ErrorBox, Loading, PageHeader, ScoreCell, Segmented, StatusBadge, Table } from "../components/ui";
import { TYPE_LABELS, fmtAmount, fmtCompact, fmtDate, fmtInt, fmtPct } from "../format";
import type { AlertRow, Dashboard as DashboardData, Page } from "../types";

type PresetKey = "24h" | "72h" | "7d" | "all";

function Figure({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "stamp" | "ochre" }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="eyebrow text-muted">{label}</p>
      <p className={`mt-1 font-mono text-[1.45rem] font-semibold tabular leading-none ${tone === "stamp" ? "text-stamp" : tone === "ochre" ? "text-ochre" : "text-ink"}`}>{value}</p>
      {note && <p className="mt-1 truncate text-xs text-muted">{note}</p>}
    </div>
  );
}

export default function Dashboard() {
  const { presets } = usePeriodPresets();
  const [preset, setPreset] = useState<PresetKey>("all");
  const p = presets.find((x) => x.key === preset)!;
  const dash = useApi<DashboardData>(`/dashboard${qs({ step_from: p.step_from, step_to: p.step_to })}`);
  const queue = useApi<Page<AlertRow>>(`/alerts${qs({ status: "new,in_progress", sort: "risk", page_size: 8, step_from: p.step_from, step_to: p.step_to })}`);
  const d = dash.data;

  return (
    <>
      <PageHeader
        eyebrow="Vue d'ensemble"
        title="Tableau de bord"
        subtitle={d ? `Période : ${fmtDate(d.period.from)} → ${fmtDate(d.period.to)}` : undefined}
        actions={<Segmented value={preset} options={presets.map((x) => ({ key: x.key as PresetKey, label: x.label }))} onChange={setPreset} />}
      />
      {dash.error && <ErrorBox message={dash.error} onRetry={dash.reload} />}
      {!d && dash.loading && <Loading />}
      {d && (
        <div className="space-y-5">
          {/* Registre des chiffres clés : une ligne, des filets, des chiffres en chasse fixe. */}
          <div className="grid grid-cols-2 divide-rule rounded-md border border-rule bg-sheet sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
            <Figure label="Alertes à traiter" value={fmtInt(d.kpis.alerts_pending)} note={`${fmtInt(d.kpis.alerts_total)} alertes au total`} tone="stamp" />
            <Figure label="Suspectes" value={fmtInt(d.kpis.suspicious)} note={`${fmtPct(d.kpis.suspicious / Math.max(1, d.kpis.analyzed), 2)} des opérations`} tone="stamp" />
            <Figure label="Risque modéré" value={fmtInt(d.kpis.moderate)} tone="ochre" />
            <Figure label="Montant signalé" value={fmtCompact(d.kpis.suspicious_amount)} note={`sur ${fmtCompact(d.kpis.total_amount)} échangés`} />
            <Figure label="Analysées" value={fmtInt(d.kpis.analyzed)} note={`${fmtInt(d.kpis.transactions)} importées`} />
            <Figure label="Clients notifiés" value={fmtInt(d.kpis.notifications_sent)} note="courriels et SMS simulés" />
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Card
              title="File de traitement — alertes ouvertes les plus graves"
              action={<Link to="/alertes?status=new,in_progress" className="text-xs text-guilloche hover:underline">Toutes les alertes</Link>}
              bodyClass="p-0"
            >
              {queue.loading && !queue.data && <Loading />}
              {queue.data && queue.data.items.length === 0 && <Empty title="Aucune alerte ouverte sur la période" hint="Les nouvelles alertes apparaissent ici après chaque analyse." />}
              {queue.data && queue.data.items.length > 0 && (
                <Table head={["Alerte", "Comportement", "Score", "Statut"]}>
                  {queue.data.items.map((a) => (
                    <tr key={a.id}>
                      <td><AlertLink id={a.alert_ref} /></td>
                      <td className="max-w-[380px]">
                        <p className="truncate" title={a.title}>{a.title}</p>
                        <p className="font-mono text-[11px] text-muted">{fmtAmount(a.total_amount)} · {fmtDate(a.detected_at)}</p>
                      </td>
                      <td><ScoreCell score={a.risk_score} /></td>
                      <td><StatusBadge status={a.status} /></td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>

            <Card title="Motifs suspects détectés">
              {d.patterns.length === 0 ? (
                <Empty title="Aucun motif sur la période" />
              ) : (
                d.patterns.map((pt) => (
                  <BarRow
                    key={pt.pattern_type}
                    label={<Link className="hover:text-guilloche" to={`/motifs?pattern_type=${pt.pattern_type}`}>{pt.label}</Link>}
                    value={pt.count}
                    max={Math.max(...d.patterns.map((x) => x.count))}
                    right={`${fmtInt(pt.count)} · ${fmtInt(pt.high_severity)} sévères`}
                    color={pt.high_severity / Math.max(1, pt.count) > 0.5 ? "bg-stamp" : "bg-guilloche"}
                  />
                ))
              )}
            </Card>
          </div>

          <Card title={`Pouls des flux — ${d.period.bucket_hours >= 24 ? "par jour" : "par heure"}`}>
            <PulseChart data={d.series} bucketHours={d.period.bucket_hours} />
          </Card>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Opérations par type">
              {d.by_type.map((t) => (
                <BarRow
                  key={t.type}
                  label={TYPE_LABELS[t.type] ?? t.type}
                  value={t.count}
                  max={Math.max(...d.by_type.map((x) => x.count))}
                  right={`${fmtInt(t.count)} · ${fmtInt(t.high_risk)} à risque`}
                />
              ))}
            </Card>
            <Card title="Alertes par statut">
              {Object.entries(d.alerts_by_status).length === 0 && <Empty title="Aucune alerte" />}
              {Object.entries(d.alerts_by_status).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between border-b border-rule-2 py-1.5 last:border-0">
                  <StatusBadge status={k as AlertRow["status"]} />
                  <span className="font-mono text-sm tabular">{fmtInt(v.count)}</span>
                </div>
              ))}
            </Card>
            <Card title="Modèle de détection">
              {d.overview.model ? (
                <div className="space-y-2 text-sm">
                  <p>
                    <span className="font-mono">{d.overview.model.selected_model}</span>{" "}
                    <span className="text-muted">({d.overview.model.version})</span>
                  </p>
                  {d.overview.model.test_metrics && (
                    <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                      {(["precision", "recall", "f1"] as const).map((m) => (
                        <div key={m} className="rounded border border-rule-2 px-2 py-1.5">
                          <p className="eyebrow text-muted">{m === "precision" ? "Précision" : m === "recall" ? "Rappel" : "F1"}</p>
                          <p className="text-base tabular">{fmtPct(d.overview.model!.test_metrics![m], 1)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted">Mesuré sur l'ensemble de test chronologique (données jamais vues à l'entraînement).</p>
                </div>
              ) : (
                <Empty title="Aucun modèle actif" hint="Les scores reposent sur des règles de repli." />
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
