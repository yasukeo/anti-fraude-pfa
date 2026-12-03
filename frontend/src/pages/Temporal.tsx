import { useState } from "react";
import { Link } from "react-router-dom";
import { qs, useApi } from "../api";
import { useAuth } from "../auth";
import { PulseChart } from "../components/Charts";
import { AccountLink, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Segmented, Select, Table } from "../components/ui";
import { fmtAmount, fmtDate, fmtNum } from "../format";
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

  return (
    <>
      <PageHeader
        eyebrow="Analyse temporelle"
        title="Comportements dans le temps"
        subtitle="Comparez l'activité récente de chaque compte à sa propre moyenne des 7 jours précédents. Les données sont horaires (1 pas = 1 heure)."
        actions={<Segmented value={hours} options={WINDOWS} onChange={setHours} />}
      />
      <div className="space-y-5">
        <Card bodyClass="pb-2">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <Field label="Fin de la fenêtre (pas)" hint={`Dernier pas disponible : ${last}`}>
              <Input type="number" min={1} max={last} value={endStep} placeholder={String(last)} onChange={(e) => setEndStep(e.target.value)} className="w-40" />
            </Field>
            <Field label="Type d'opération">
              <Select value={txType} onChange={(e) => setTxType(e.target.value)} className="w-48">
                <option value="TRANSFER">Virements</option>
                <option value="CASH_OUT">Retraits</option>
                <option value="">Tous types</option>
              </Select>
            </Field>
            {unusual.data && (
              <p className="pb-2 font-mono text-xs text-muted">
                Fenêtre : {fmtDate(unusual.data.window.start)} → {fmtDate(unusual.data.window.end)}
              </p>
            )}
          </div>
          {series.loading && !series.data && <Loading />}
          {series.data && <PulseChart data={series.data} bucketHours={span > 240 ? 6 : 1} height={220} />}
        </Card>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Card title={`Augmentation inhabituelle de l'activité — ${WINDOWS.find((w) => w.key === hours)?.label}`} bodyClass="p-0">
            {unusual.error && <div className="p-4"><ErrorBox message={unusual.error} /></div>}
            {unusual.loading && !unusual.data && <Loading />}
            {unusual.data && unusual.data.accounts.length === 0 && <Empty title="Aucun compte au-dessus du seuil" hint="Essayez une fenêtre plus large ou un autre type d'opération." />}
            {unusual.data && unusual.data.accounts.length > 0 && (
              <Table head={["Compte", "Opérations", "Attendues", "Rapport", "Montant", "Bénéf. 7 j"]}>
                {unusual.data.accounts.map((x) => (
                  <tr key={x.account}>
                    <td><AccountLink id={x.account} /></td>
                    <td className="font-mono text-xs tabular">{x.recent_count}</td>
                    <td className="font-mono text-xs tabular text-muted">{fmtNum(x.expected_count, 1)}</td>
                    <td className={`font-mono text-xs font-semibold tabular ${x.ratio >= 8 ? "text-stamp" : x.ratio >= 4 ? "text-ochre" : ""}`}>×{fmtNum(x.ratio, 1)}</td>
                    <td className="text-right font-mono text-xs tabular">{fmtAmount(x.recent_amount)}</td>
                    <td className="font-mono text-xs tabular">{x.distinct_beneficiaries_7d}</td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="border-t border-rule-2 px-4 py-2 text-[11px] text-muted">Rapport = opérations de la fenêtre ÷ opérations attendues d'après la moyenne des 7 jours précédents.</p>
          </Card>

          <Card title="Motifs temporels détectés sur la fenêtre">
            {unusual.data && unusual.data.detected_temporal_patterns.length === 0 && <p className="text-sm text-muted">Aucun motif temporel sur cette fenêtre.</p>}
            <div className="space-y-2">
              {unusual.data?.detected_temporal_patterns.slice(0, 8).map((p) => (
                <Link key={p.id} to={`/motifs/${p.id}`} className="block rounded border border-rule-2 p-2.5 hover:border-guilloche">
                  <p className="flex justify-between gap-2 text-sm font-semibold">{p.label}<span className="font-mono text-xs font-normal text-muted">{fmtNum(p.severity)}</span></p>
                  <p className="text-xs text-ink-3">{p.description}</p>
                </Link>
              ))}
            </div>
            {unusual.data && unusual.data.detected_temporal_patterns.length > 8 && (
              <Link to="/motifs?category=temporal" className="mt-3 inline-block text-xs text-guilloche hover:underline">
                Voir tous les motifs temporels
              </Link>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
