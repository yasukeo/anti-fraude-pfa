import { FileUp, Upload } from "lucide-react";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { api, useApi } from "../../api";
import { useAuth } from "../../auth";
import { Button, Card, Empty, ErrorBox, Loading, PageHeader, Table } from "../../components/ui";
import { fmtAmount, fmtDate, fmtInt } from "../../format";

interface ImportJob {
  id: number;
  filename: string;
  status: "pending" | "running" | "completed" | "failed" | "rejected";
  created_at: string;
  finished_at: string | null;
  rows_total: number;
  rows_imported: number;
  rows_rejected: number;
  error: string | null;
  quality_report: {
    file_error?: string;
    rejection_reasons?: Record<string, number>;
    rejected_samples?: { line: number; reason: string }[];
    warnings?: Record<string, number>;
    stats?: { step_min: number; step_max: number; types: Record<string, number>; amount: { min: number; median: number; max: number; total: number }; accounts: number; labels_available: boolean; fraud_rate?: number };
  } | null;
}

const STATUS: Record<ImportJob["status"], [string, string]> = {
  pending: ["En attente", "text-muted"],
  running: ["En cours", "text-ochre"],
  completed: ["Terminé", "text-low"],
  failed: ["Échec", "text-stamp"],
  rejected: ["Fichier rejeté", "text-stamp"],
};

const WARNINGS: Record<string, string> = {
  incoherences_solde_emetteur: "Incohérences de solde émetteur",
  marchand_emetteur: "Marchand émetteur",
  paiement_vers_non_marchand: "Paiement vers un non-marchand",
  doublons_exacts: "Doublons exacts",
};

function Report({ job }: { job: ImportJob }) {
  const r = job.quality_report;
  if (!r) return null;
  if (r.file_error) return <ErrorBox message={r.file_error} />;
  return (
    <div className="grid gap-4 text-sm md:grid-cols-3">
      <div>
        <p className="mb-1.5 text-[13px] font-medium text-ink-3">Contenu</p>
        {r.stats && (
          <ul className="space-y-0.5">
            <li>Pas {r.stats.step_min} → {r.stats.step_max}</li>
            <li>{fmtInt(r.stats.accounts)} comptes</li>
            <li>Montant médian {fmtAmount(r.stats.amount.median)}</li>
            <li>Étiquettes de fraude : {r.stats.labels_available ? `oui (${((r.stats.fraud_rate ?? 0) * 100).toFixed(2)} %)` : "non"}</li>
          </ul>
        )}
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-medium text-ink-3">Lignes rejetées</p>
        {Object.keys(r.rejection_reasons ?? {}).length === 0 ? (
          <p className="text-muted">Aucune.</p>
        ) : (
          <ul className="space-y-0.5">
            {Object.entries(r.rejection_reasons ?? {}).map(([k, v]) => (
              <li key={k}>{k} : <span className="font-mono">{v}</span></li>
            ))}
          </ul>
        )}
        {r.rejected_samples && r.rejected_samples.length > 0 && (
          <p className="mt-1 text-xs text-muted">Ex. lignes {r.rejected_samples.slice(0, 6).map((s) => s.line).join(", ")}</p>
        )}
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-medium text-ink-3">Avertissements de cohérence</p>
        <ul className="space-y-0.5">
          {Object.entries(r.warnings ?? {}).map(([k, v]) => (
            <li key={k} className={v ? "" : "text-muted"}>{WARNINGS[k] ?? k} : <span className="font-mono">{fmtInt(v)}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function Imports() {
  const { refreshOverview } = useAuth();
  const jobs = useApi<ImportJob[]>("/imports");
  const [file, setFile] = useState<File | null>(null);
  const [analyze, setAnalyze] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const active = jobs.data?.some((j) => j.status === "pending" || j.status === "running");
  const reloadJobs = jobs.reload;

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      reloadJobs();
      refreshOverview();
    }, 2000);
    return () => clearInterval(t);
  }, [active, reloadJobs, refreshOverview]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("analyze_after", String(analyze));
    try {
      const job = await api<ImportJob>("/imports", { method: "POST", body: fd });
      setOpen(job.id);
      jobs.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Gestion des données"
        title="Imports de transactions"
        subtitle="Format CSV PaySim. Colonnes obligatoires : step, type, amount, nameOrig, nameDest. Optionnelles : transaction_id, soldes (oldbalanceOrg…), isFraud, isFlaggedFraud."
      />
      <div className="space-y-5">
        <Card title="Nouvel import">
          <form onSubmit={submit} className="flex flex-wrap items-center gap-4">
            <label className="group flex min-w-[320px] flex-[1_1_360px] cursor-pointer items-center gap-4 rounded-[22px] border-2 border-dashed border-rule bg-[#fafbfc] px-5 py-4 transition-colors hover:border-guilloche-3 hover:bg-mint focus-within:border-guilloche">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-mint text-accent-dark transition-colors group-hover:bg-white">
                <FileUp className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{file ? file.name : "Choisir un fichier CSV"}</span>
                <span className="block text-xs text-muted">{file ? `${(file.size / 1024 / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo` : "Format PaySim · colonnes décrites ci-dessus"}</span>
              </span>
              <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="sr-only" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={analyze} onChange={(e) => setAnalyze(e.target.checked)} className="accent-guilloche" />
              Lancer l'analyse complète après l'import
            </label>
            <Button tone="primary" type="submit" disabled={!file || busy}>
              <Upload className="h-4 w-4" /> Importer
            </Button>
          </form>
          {error && <div className="mt-3"><ErrorBox message={error} /></div>}
        </Card>
        <Card title="Historique des imports" bodyClass="p-0">
          {jobs.loading && !jobs.data && <Loading />}
          {jobs.error && <div className="p-4"><ErrorBox message={jobs.error} /></div>}
          {jobs.data && jobs.data.length === 0 && <Empty title="Aucun import pour le moment" hint="Importez un fichier CSV pour alimenter la plateforme." />}
          {jobs.data && jobs.data.length > 0 && (
            <Table head={["#", "Fichier", "Date", "Statut", "Lignes", "Importées", "Rejetées", ""]}>
              {jobs.data.map((j) => (
                <Fragment key={j.id}>
                  <tr>
                    <td className="font-mono text-xs">{j.id}</td>
                    <td className="max-w-[260px] truncate">{j.filename}</td>
                    <td className="font-mono text-xs">{fmtDate(j.created_at)}</td>
                    <td className={`text-xs font-medium ${STATUS[j.status][1]}`}>{STATUS[j.status][0]}</td>
                    <td className="font-mono text-xs tabular">{fmtInt(j.rows_total)}</td>
                    <td className="font-mono text-xs tabular">{fmtInt(j.rows_imported)}</td>
                    <td className="font-mono text-xs tabular">{fmtInt(j.rows_rejected)}</td>
                    <td>
                      <Button size="sm" tone="ghost" onClick={() => setOpen(open === j.id ? null : j.id)}>
                        {open === j.id ? "Masquer" : "Rapport qualité"}
                      </Button>
                    </td>
                  </tr>
                  {open === j.id && (
                    <tr>
                      <td colSpan={8} className="bg-paper/60 !py-3">
                        {j.error && <p className="mb-2 text-sm text-stamp">{j.error}</p>}
                        <Report job={j} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
