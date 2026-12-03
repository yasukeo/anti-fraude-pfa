import { useEffect, useState } from "react";
import { api, useApi } from "../../api";
import { Button, Card, ErrorBox, Field, Input, Loading, PageHeader, Select } from "../../components/ui";

type Section = Record<string, unknown>;
type AllSettings = Record<string, Section>;

const SECTIONS: { key: string; title: string; help: string; labels: Record<string, string> }[] = [
  {
    key: "scoring",
    title: "Score de risque",
    help: "risque = 100 × [1 − (1 − w_ml·m)(1 − w_g·g)(1 − w_t·t)(1 − w_a·a)]. Les seuils définissent les niveaux faible / modéré / élevé.",
    labels: {
      w_ml: "Poids du modèle IA (w_ml)",
      w_graph: "Poids des motifs de graphe (w_g)",
      w_temporal: "Poids des motifs temporels (w_t)",
      w_anomaly: "Poids de l'atypicité (w_a)",
      anomaly_floor: "Rang d'anomalie minimal pris en compte",
      medium_threshold: "Seuil « modéré »",
      high_threshold: "Seuil « élevé »",
    },
  },
  {
    key: "alerts",
    title: "Génération des alertes",
    help: "Les opérations au niveau choisi déclenchent une alerte ; celles qui partagent un motif assez sévère sont regroupées.",
    labels: { min_level: "Niveau déclenchant une alerte", link_min_severity: "Sévérité minimale de regroupement", max_group_size: "Taille maximale d'un groupe" },
  },
  {
    key: "notifications",
    title: "Notifications clients",
    help: "Message prudent envoyé au titulaire du compte émetteur (canal simulé, coordonnées fictives).",
    labels: {
      enabled: "Notifications activées",
      min_risk_score: "Score minimal de notification",
      channels: "Canaux",
      max_recipients_per_alert: "Destinataires maximum par alerte",
      bank_name: "Nom de la banque",
      contact_phone: "Numéro de contact",
    },
  },
  { key: "graph", title: "Analyse des graphes", help: "Fenêtres en heures (pas) et seuils des détecteurs de motifs.", labels: {} },
  { key: "temporal", title: "Analyse temporelle", help: "Fenêtres en heures et seuils des détecteurs temporels.", labels: {} },
];

function SectionForm({ sectionKey, title, help, labels, initial, onSaved }: { sectionKey: string; title: string; help: string; labels: Record<string, string>; initial: Section; onSaved: () => void }) {
  const [values, setValues] = useState<Section>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setValues(initial), [initial]);

  const save = async () => {
    setError(null);
    setSaved(false);
    try {
      await api(`/admin/settings/${sectionKey}`, { method: "PUT", json: values });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Card title={title} action={<Button size="sm" tone="primary" onClick={save}>Enregistrer</Button>}>
      <p className="mb-3 text-xs text-muted">{help}</p>
      {error && <div className="mb-3"><ErrorBox message={error} /></div>}
      {saved && <p className="mb-3 text-xs text-low">Paramètres enregistrés : ils s'appliquent à la prochaine analyse.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(values).map(([k, v]) => {
          const label = labels[k] ?? k;
          if (typeof v === "boolean")
            return (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={v} onChange={(e) => setValues({ ...values, [k]: e.target.checked })} className="accent-guilloche" />
                {label}
              </label>
            );
          if (k === "min_level")
            return (
              <Field key={k} label={label}>
                <Select value={String(v)} onChange={(e) => setValues({ ...values, [k]: e.target.value })}>
                  <option value="high">Élevé uniquement</option>
                  <option value="medium">Modéré et élevé</option>
                </Select>
              </Field>
            );
          if (Array.isArray(v))
            return (
              <Field key={k} label={label} hint="Valeurs séparées par des virgules">
                <Input value={v.join(", ")} onChange={(e) => setValues({ ...values, [k]: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
              </Field>
            );
          if (typeof v === "number")
            return (
              <Field key={k} label={label}>
                <Input type="number" step="any" value={String(v)} onChange={(e) => setValues({ ...values, [k]: e.target.value === "" ? 0 : Number(e.target.value) })} />
              </Field>
            );
          return (
            <Field key={k} label={label}>
              <Input value={String(v ?? "")} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
            </Field>
          );
        })}
      </div>
    </Card>
  );
}

export default function Settings() {
  const res = useApi<AllSettings>("/admin/settings");
  if (res.error) return <ErrorBox message={res.error} />;
  if (!res.data) return <Loading />;
  return (
    <>
      <PageHeader eyebrow="Administration" title="Paramètres" subtitle="Pondérations du score, seuils de risque, alertes, notifications et paramètres des détecteurs. Toute modification est tracée dans le journal d'audit." />
      <div className="grid gap-5 xl:grid-cols-2">
        {SECTIONS.map((s) => (
          <SectionForm key={s.key} sectionKey={s.key} title={s.title} help={s.help} labels={s.labels} initial={res.data![s.key]} onSaved={res.reload} />
        ))}
      </div>
    </>
  );
}
