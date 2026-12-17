import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { ContributionChart } from "../components/Charts";
import RiskSeal from "../components/RiskSeal";
import { AlertLink, Button, Card, ErrorBox, Field, Input, PageHeader, Select, TxLink } from "../components/ui";
import { TYPE_LABELS, fmtDate } from "../format";
import type { ScoreResult } from "../types";
import { ReasonList, ScoreBreakdown } from "../components/Explain";

const EXAMPLES = [
  {
    title: "Virement qui vide le compte",
    hint: "Le solde de l'émetteur part en totalité vers un compte au solde nul : profil typique des fraudes PaySim.",
    tone: "bg-stamp-soft text-stamp",
    tag: "suspect",
    values: { type: "TRANSFER", amount: "1258818.82", origin: "C1531301470", dest: "C1470998563", oldbalance_org: "1258818.82", oldbalance_dest: "0", step: "" },
  },
  {
    title: "Paiement marchand courant",
    hint: "Petit paiement vers un marchand, solde largement suffisant : opération ordinaire.",
    tone: "bg-low-soft text-low",
    tag: "ordinaire",
    values: { type: "PAYMENT", amount: "245.90", origin: "C1280323807", dest: "M1979787155", oldbalance_org: "18450", oldbalance_dest: "0", step: "" },
  },
];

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
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Détection à la demande"
        title="Soumettre une opération"
        subtitle="Le système calcule les variables de l'opération à partir de l'historique des deux comptes (uniquement le passé), puis produit un score de risque motivé."
      />
      <div className="grid items-start gap-5 xl:grid-cols-[400px_minmax(0,1fr)]">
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
                <Input type="number" min={0} step="0.01" value={form.oldbalance_org} onChange={set("oldbalance_org")} />
              </Field>
              <Field label="Solde bénéficiaire avant">
                <Input type="number" min={0} step="0.01" value={form.oldbalance_dest} onChange={set("oldbalance_dest")} />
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
            <article className="fg-rise rounded-[28px] border border-rule bg-sheet p-6" style={{ animationDelay: "0.08s" }}>
              <h2 className="font-display text-xl">Partir d'un exemple</h2>
              <p className="mt-1 text-[13px] text-muted">Remplit le formulaire ; reprenez un compte existant pour que son historique soit pris en compte.</p>
              <div className="mt-4 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
                {EXAMPLES.map((ex, i) => (
                  <button
                    key={ex.title}
                    type="button"
                    onClick={() => setForm(ex.values)}
                    className="fg-rise flex flex-col gap-2 rounded-[20px] bg-[#fafbfc] p-4 text-left transition-all hover:-translate-y-0.5 hover:bg-white hover:shadow-[0_18px_36px_-22px_rgb(11_18_32/0.35)]"
                    style={{ animationDelay: `${0.12 + i * 0.06}s` }}
                  >
                    <span className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${ex.tone}`}>{ex.tag}</span>
                    <span className="text-sm font-semibold">{ex.title}</span>
                    <span className="text-[13px] leading-relaxed text-muted">{ex.hint}</span>
                    <span className="font-mono text-xs text-ink-3">{TYPE_LABELS[ex.values.type]} · {Number(ex.values.amount).toLocaleString("fr-FR")} · {ex.values.origin} → {ex.values.dest}</span>
                  </button>
                ))}
              </div>
            </article>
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
                      <p className="mt-3 rounded-[18px] bg-mint px-4 py-3 text-sm">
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
    </div>
  );
}
