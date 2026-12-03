import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useApi } from "../../api";
import { useAuth } from "../../auth";
import { Button, Card, Empty, ErrorBox, Field, Input, Loading, PageHeader, Table } from "../../components/ui";
import { PATTERN_LABELS, fmtDate, fmtInt, fmtPct } from "../../format";

interface Run {
  id: number;
  status: string;
  started_at: string;
  finished_at: string | null;
  model_version: string | null;
  as_of_step: number | null;
  params: Record<string, unknown> | null;
  stats: {
    transactions: number;
    levels: Record<string, number>;
    patterns: Record<string, number>;
    new_alerts: number;
    notifications: number;
    duration_seconds: number;
    label_check?: { precision: number; recall: number; fraud: number; high_risk: number };
  } | null;
  error: string | null;
}

export default function Runs() {
  const { overview, refreshOverview } = useAuth();
  const runs = useApi<Run[]>("/analysis/runs");
  const [asOf, setAsOf] = useState("");
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const running = runs.data?.some((r) => r.status === "running");
  const reloadRuns = runs.reload;

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      reloadRuns();
      refreshOverview();
    }, 2000);
    return () => clearInterval(t);
  }, [running, reloadRuns, refreshOverview]);

  const start = async () => {
    setError(null);
    try {
      await api("/analysis/runs", { method: "POST", json: { as_of_step: asOf ? Number(asOf) : null, notify } });
      runs.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Chaîne d'analyse"
        title="Analyses"
        subtitle="Variables causales → modèle IA → motifs de graphe et temporels → score combiné → alertes → notifications. L'analyse « au pas t » n'utilise que les opérations connues à cet instant."
      />
      <div className="space-y-5">
        <Card title="Lancer une analyse">
          <div className="flex flex-wrap items-end gap-4">
            <Field label="Analyser jusqu'au pas (optionnel)" hint={`Dernier pas disponible : ${overview?.last_step ?? "—"} — laisser vide pour tout analyser.`}>
              <Input type="number" min={0} value={asOf} onChange={(e) => setAsOf(e.target.value)} className="w-56" />
            </Field>
            <label className="flex items-center gap-2 pb-6 text-sm">
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="accent-guilloche" />
              Notifier les clients concernés
            </label>
            <div className="pb-6">
              <Button tone="primary" onClick={start} disabled={running}>
                <Play className="h-4 w-4" /> {running ? "Analyse en cours…" : "Lancer l'analyse"}
              </Button>
            </div>
          </div>
          {error && <ErrorBox message={error} />}
        </Card>
        <Card title="Historique" bodyClass="p-0">
          {runs.loading && !runs.data && <Loading />}
          {runs.data && runs.data.length === 0 && <Empty title="Aucune analyse" hint="Lancez une première analyse après avoir importé des données." />}
          {runs.data && runs.data.length > 0 && (
            <Table head={["#", "Début", "Statut", "Jusqu'au pas", "Modèle", "Opérations", "Élevé / modéré", "Alertes", "Contrôle étiquettes", "Durée"]}>
              {runs.data.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="font-mono text-xs">{r.id}</td>
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(r.started_at)}</td>
                  <td className={`text-xs font-medium ${r.status === "completed" ? "text-low" : r.status === "failed" ? "text-stamp" : "text-ochre"}`}>
                    {r.status === "completed" ? "Terminée" : r.status === "failed" ? "Échec" : "En cours"}
                    {r.error && <p className="max-w-[220px] font-normal text-stamp">{r.error}</p>}
                  </td>
                  <td className="font-mono text-xs">{r.as_of_step ?? "—"}</td>
                  <td className="font-mono text-xs">{r.model_version ?? "règles"}</td>
                  <td className="font-mono text-xs tabular">{fmtInt(r.stats?.transactions)}</td>
                  <td className="font-mono text-xs tabular">{r.stats ? `${fmtInt(r.stats.levels.high)} / ${fmtInt(r.stats.levels.medium)}` : "—"}</td>
                  <td className="font-mono text-xs tabular" title={r.stats ? Object.entries(r.stats.patterns).map(([k, v]) => `${PATTERN_LABELS[k] ?? k} : ${v}`).join("\n") : ""}>
                    {r.stats ? `${fmtInt(r.stats.new_alerts)} (+${fmtInt(r.stats.notifications)} notif.)` : "—"}
                  </td>
                  <td className="text-xs">
                    {r.stats?.label_check ? `P ${fmtPct(r.stats.label_check.precision)} · R ${fmtPct(r.stats.label_check.recall)}` : "—"}
                  </td>
                  <td className="font-mono text-xs">{r.stats ? `${r.stats.duration_seconds.toFixed(1)} s` : "—"}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
