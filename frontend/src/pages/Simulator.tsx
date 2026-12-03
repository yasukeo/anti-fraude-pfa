import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ContributionChart } from "../components/Charts";
import RiskSeal from "../components/RiskSeal";
import { AlertLink, Button, Card, ErrorBox, Field, Input, PageHeader, Select, TxLink } from "../components/ui";
import { TYPE_LABELS, fmtDate } from "../format";
import type { ScoreResult } from "../types";
import { ReasonList, ScoreBreakdown } from "./TransactionDetail";

export default function Simulator() {
  const { overview, refreshOverview } = useAuth();
  const [form, setForm] = useState({ type: "TRANSFER", amount: "", origin: "", dest: "", oldbalance_org: "", oldbalance_dest: "", step: "" });
  const [persist, setPersist] = useState(false);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<ScoreResult>("/detection/score", {
        method: "POST",
        json: {
          type: form.type,
          amount: Number(form.amount),
          origin: form.origin.trim(),
          dest: form.dest.trim(),
          oldbalance_org: num(form.oldbalance_org),
          oldbalance_dest: num(form.oldbalance_dest),
          step: num(form.step),
          persist,
        },
      });
      setResult(r);
      if (r.persisted) refreshOverview();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Détection à la demande"
        title="Soumettre une opération"
        subtitle="Le système calcule les variables de l'opération à partir de l'historique des deux comptes (uniquement le passé), puis produit un score de risque motivé."
      />
      <div className="grid gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
        <Card title="Opération">
          <form onSubmit={submit} className="space-y-3">
            <Field label="Type">
              <Select value={form.type} onChange={set("type")}>
                {Object.entries(TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v} ({k})</option>
                ))}
              </Select>
            </Field>
            <Field label="Montant">
              <Input type="number" min={0.01} step="0.01" required value={form.amount} onChange={set("amount")} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Compte émetteur">
                <Input required value={form.origin} onChange={set("origin")} placeholder="C…" className="font-mono" />
              </Field>
              <Field label="Compte bénéficiaire">
                <Input required value={form.dest} onChange={set("dest")} placeholder="C… ou M…" className="font-mono" />
              </Field>
              <Field label="Solde émetteur avant">
                <Input type="number" min={0} value={form.oldbalance_org} onChange={set("oldbalance_org")} />
              </Field>
              <Field label="Solde bénéficiaire avant">
                <Input type="number" min={0} value={form.oldbalance_dest} onChange={set("oldbalance_dest")} />
              </Field>
            </div>
            <Field label="Pas (heure)" hint={`Par défaut : pas suivant le dernier connu (${(overview?.last_step ?? 0) + 1}).`}>
              <Input type="number" min={0} value={form.step} onChange={set("step")} />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={persist} onChange={(e) => setPersist(e.target.checked)} className="mt-1 accent-guilloche" />
              <span>Enregistrer l'opération : elle est ajoutée à la base et, si le risque est élevé, une alerte est créée et le client est notifié.</span>
            </label>
            {error && <ErrorBox message={error} />}
            <Button tone="primary" type="submit" disabled={busy} className="w-full">
              {busy ? "Analyse…" : "Évaluer le risque"}
            </Button>
          </form>
        </Card>

        <div className="min-w-0 space-y-5">
          {!result && (
            <Card>
              <p className="text-sm text-muted">
                Exemple de cas suspect : un virement qui vide le compte émetteur vers un compte jamais utilisé auparavant, au milieu de la nuit.
                Reprenez un compte existant (page Transactions) pour que son historique soit pris en compte.
              </p>
            </Card>
          )}
          {result && (
            <>
              <Card>
                <div className="grid gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
                  <div className="flex justify-center">
                    <RiskSeal score={result.risk_score} size={150} />
                  </div>
                  <div>
                    <p className="text-sm text-muted">
                      Évaluée au {fmtDate(result.occurred_at)} (pas {result.step}) à partir de {result.history_used} opération(s) d'historique.
                      {result.model_version && <> Modèle {result.model_version}.</>}
                    </p>
                    {result.persisted && (
                      <p className="mt-2 rounded border border-guilloche/30 bg-mint px-3 py-2 text-sm">
                        Opération enregistrée : <TxLink id={result.tx_ref!} />
                        {result.alert_ref ? <> — alerte <AlertLink id={result.alert_ref} /> créée, {result.notifications} notification(s) envoyée(s).</> : " — aucune alerte (risque non élevé)."}
                      </p>
                    )}
                    <div className="mt-4">
                      <ScoreBreakdown a={result} threshold={result.decision_threshold} />
                    </div>
                  </div>
                </div>
              </Card>
              <Card title="Motifs de signalement">
                <ReasonList reasons={result.reasons} />
              </Card>
              {result.contributions.length > 0 && (
                <Card title="Contribution des variables">
                  <ContributionChart items={result.contributions} />
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
