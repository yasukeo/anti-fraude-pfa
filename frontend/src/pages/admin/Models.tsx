import { BrainCircuit } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useApi } from "../../api";
import { useAuth } from "../../auth";
import { Ring } from "../../components/motion";
import { BarRow, Button, Card, ErrorBox, Loading, PageHeader, Select, StatCard, Table } from "../../components/ui";
import { fmtDate, fmtInt, fmtNum, fmtPct } from "../../format";

interface Metrics {
  precision: number;
  recall: number;
  f1: number;
  pr_auc: number | null;
  roc_auc: number | null;
  alert_rate: number;
  tp: number;
  fp: number;
  fn: number;
}
interface Report {
  version: string;
  created_at: string;
  selected_model: string;
  selection_rule: string;
  threshold: number;
  dataset: { rows: number; fraud: number; fraud_rate: number; steps: number[]; split: Record<string, number[]> };
  comparison: { name: string; family: string; description: string; feature_groups: string[]; deployable: boolean; threshold: number; validation: Metrics; test: Metrics; fit_seconds: number }[];
  feature_importance: { feature: string; label: string; importance: number }[];
  error_analysis: { by_type: Record<string, { fraud: number; detected: number; false_positives: number }>; by_pattern: Record<string, { fraud: number; detected: number; recall: number }> };
}

const FAMILY: Record<string, string> = { rule: "Règles", supervised: "Supervisé", unsupervised: "Non supervisé", leakage_study: "Étude de fuite" };

export default function Models() {
  const { refreshOverview } = useAuth();
  const list = useApi<{ active: string | null; versions: Report[] }>("/models");
  const jobs = useApi<{ id: number; status: string; version: string | null; error: string | null; started_at: string }[]>("/models-training");
  const [selected, setSelected] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const version = selected || list.data?.active || list.data?.versions[0]?.version || "";
  const report = list.data?.versions.find((v) => v.version === version);
  const training = jobs.data?.some((j) => j.status === "running");
  const reloadJobs = jobs.reload;
  const reloadList = list.reload;

  useEffect(() => {
    if (!training) return;
    const t = setInterval(() => {
      reloadJobs();
      reloadList();
    }, 2500);
    return () => clearInterval(t);
  }, [training, reloadJobs, reloadList]);

  const activate = async () => {
    setError(null);
    try {
      await api(`/models/${encodeURIComponent(version)}/activate`, { method: "POST" });
      list.reload();
      refreshOverview();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const train = async () => {
    setError(null);
    try {
      await api("/models/train", { method: "POST", json: { activate: false } });
      jobs.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (list.loading && !list.data) return <Loading />;
  return (
    <>
      <PageHeader
        eyebrow="Intelligence artificielle"
        title="Modèles de détection"
        subtitle="Comparaison des approches sur un découpage chronologique (entraînement → validation → test). Le modèle retenu maximise la PR-AUC de validation."
        actions={
          <>
            <Select value={version} onChange={(e) => setSelected(e.target.value)} className="w-56" aria-label="Version">
              {list.data?.versions.map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                  {v.version === list.data?.active ? " (active)" : ""}
                </option>
              ))}
            </Select>
            <Button onClick={activate} disabled={!version || version === list.data?.active}>Activer cette version</Button>
            <Button tone="primary" onClick={train} disabled={training}>
              <BrainCircuit className="h-4 w-4" /> {training ? "Entraînement…" : "Réentraîner sur les données importées"}
            </Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      {jobs.data && jobs.data[0] && jobs.data[0].status === "failed" && (
        <div className="mb-4"><ErrorBox message={`Dernier entraînement en échec : ${jobs.data[0].error}`} /></div>
      )}
      {!report ? (
        <Card><p className="text-sm text-muted">Aucun modèle entraîné.</p></Card>
      ) : (
        <div className="space-y-5">
          {(() => {
            const best = report.comparison.find((c) => c.name === report.selected_model);
            return (
              <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
                <article className="fg-rise flex flex-wrap items-center justify-around gap-4 rounded-[28px] border border-rule bg-sheet p-6">
                  {best &&
                    ([["precision", "Précision", "#4f46e5"], ["recall", "Rappel", "#b45309"], ["f1", "F1", "#067647"]] as const).map(([k, lbl, color]) => (
                      <div key={k} className="flex flex-col items-center gap-2">
                        <Ring value={best.test[k]} size={96} stroke={8} color={color}>
                          <span className="font-display text-[18px]">{fmtPct(best.test[k], 1)}</span>
                        </Ring>
                        <span className="text-[13px] text-ink-3">{lbl}</span>
                      </div>
                    ))}
                </article>
                <div className="grid grid-cols-2 gap-4">
                  <StatCard i={0} label="Modèle retenu" value={<span className="font-mono text-[20px]">{report.selected_model}</span>} tag="max. PR-AUC validation" tagCls="bg-mint text-accent-dark" />
                  <StatCard i={1} label="Seuil de décision" value={fmtNum(report.threshold, 3)} tag="max. F1 validation" />
                  <StatCard i={2} label="Données" value={fmtInt(report.dataset.rows)} tag={`${fmtPct(report.dataset.fraud_rate, 2)} de fraude`} tagCls="bg-stamp-soft text-stamp" />
                  <StatCard i={3} label="Découpage chronologique" value={<span className="text-[18px]">{report.dataset.split.train.join("–")} → {report.dataset.split.test.join("–")}</span>} tag="entraînement → test (pas)" />
                </div>
              </section>
            );
          })()}
          <Card title={`Comparaison des approches — ensemble de test (version du ${fmtDate(report.created_at)})`} bodyClass="p-0">
            <Table head={["Approche", "Famille", "Variables", "Précision", "Rappel", "F1", "PR-AUC", "ROC-AUC", "Taux d'alerte"]}>
              {report.comparison.map((c) => (
                <tr key={c.name} className={c.name === report.selected_model ? "bg-mint font-semibold [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl" : c.deployable ? "" : "text-muted"}>
                  <td title={c.description} className="font-mono text-xs">{c.name}</td>
                  <td className="text-xs">{FAMILY[c.family] ?? c.family}</td>
                  <td className="text-xs">{c.feature_groups.map((g) => ({ transactional: "T", temporal: "Tm", relational: "R", post_transaction: "post" })[g] ?? g).join(" + ")}</td>
                  <td className="font-mono text-xs tabular">{fmtPct(c.test.precision)}</td>
                  <td className="font-mono text-xs tabular">{fmtPct(c.test.recall)}</td>
                  <td className="font-mono text-xs tabular">{fmtPct(c.test.f1)}</td>
                  <td className="font-mono text-xs tabular">{fmtNum(c.test.pr_auc, 3)}</td>
                  <td className="font-mono text-xs tabular">{fmtNum(c.test.roc_auc, 3)}</td>
                  <td className="font-mono text-xs tabular">{fmtPct(c.test.alert_rate, 2)}</td>
                </tr>
              ))}
            </Table>
            <p className="border-t border-rule-2 px-4 py-2 text-xs text-muted">
              T = transactionnelles, Tm = temporelles, R = relationnelles. L'écart entre lgbm_T, lgbm_T_Tm et lgbm_T_Tm_R mesure l'apport des informations temporelles et relationnelles.
              « lgbm_leaky » utilise les soldes après opération (information future) : il n'est jamais déployé.
            </p>
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Variables les plus influentes (gain)">
              {report.feature_importance.slice(0, 12).map((f) => (
                <BarRow key={f.feature} label={f.label} value={f.importance} max={report.feature_importance[0]?.importance ?? 1} right={fmtPct(f.importance)} />
              ))}
            </Card>
            <Card title="Analyse des erreurs (test)">
              <Table head={["Type", "Fraudes", "Détectées", "Faux positifs"]}>
                {Object.entries(report.error_analysis.by_type).map(([t, v]) => (
                  <tr key={t}>
                    <td className="text-xs">{t}</td>
                    <td className="font-mono text-xs">{v.fraud}</td>
                    <td className="font-mono text-xs">{v.detected}</td>
                    <td className="font-mono text-xs">{v.false_positives}</td>
                  </tr>
                ))}
              </Table>
              {Object.keys(report.error_analysis.by_pattern).length > 0 && (
                <div className="mt-4">
                  <p className="eyebrow mb-1 text-muted">Rappel par scénario injecté (données synthétiques)</p>
                  {Object.entries(report.error_analysis.by_pattern).map(([p, v]) => (
                    <BarRow key={p} label={p} value={v.recall} max={1} right={`${v.detected}/${v.fraud}`} color={v.recall < 0.8 ? "bg-ochre" : "bg-guilloche"} />
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
