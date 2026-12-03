import { useSearchParams } from "react-router-dom";
import { qs, useApi } from "../api";
import { AlertLink, Card, Empty, ErrorBox, Input, Loading, PageHeader, Pagination, ScoreCell, Segmented, Select, StatusBadge, Table } from "../components/ui";
import { PATTERN_LABELS, fmtAmount, fmtDate } from "../format";
import type { AlertRow, Page } from "../types";

const STATUS_FILTERS = [
  { key: "new,in_progress", label: "À traiter" },
  { key: "new", label: "Nouvelles" },
  { key: "in_progress", label: "En cours" },
  { key: "confirmed", label: "Confirmées" },
  { key: "rejected", label: "Rejetées" },
  { key: "closed", label: "Clôturées" },
  { key: "", label: "Toutes" },
];

export default function Alerts() {
  const [sp, setSp] = useSearchParams();
  const status = sp.get("status") ?? "new,in_progress";
  const level = sp.get("risk_level") ?? "";
  const pattern = sp.get("pattern_type") ?? "";
  const q = sp.get("q") ?? "";
  const sort = sp.get("sort") ?? "risk";
  const page = Number(sp.get("page") ?? 1);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(sp);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== "page") next.delete("page");
    if (k === "status" && !v) next.set("status", "");
    setSp(next, { replace: true });
  };
  const res = useApi<Page<AlertRow>>(`/alerts${qs({ status, risk_level: level, pattern_type: pattern, q, sort, page, page_size: 25 })}`);

  return (
    <>
      <PageHeader eyebrow="Suivi des alertes" title="Alertes" subtitle="Chaque alerte regroupe les opérations à risque élevé qui partagent un même comportement suspect." />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-end gap-3 border-b border-rule-2 px-4 py-3">
          <Segmented value={status} options={STATUS_FILTERS} onChange={(v) => set("status", v)} />
          <Select aria-label="Niveau de risque" value={level} onChange={(e) => set("risk_level", e.target.value)} className="w-36">
            <option value="">Tous niveaux</option>
            <option value="high">Élevé</option>
            <option value="medium">Modéré</option>
          </Select>
          <Select aria-label="Motif" value={pattern} onChange={(e) => set("pattern_type", e.target.value)} className="w-64">
            <option value="">Tous les motifs</option>
            {Object.entries(PATTERN_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
          <Select aria-label="Tri" value={sort} onChange={(e) => set("sort", e.target.value)} className="w-44">
            <option value="risk">Score décroissant</option>
            <option value="recent">Plus récentes</option>
            <option value="updated">Dernière mise à jour</option>
          </Select>
          <form
            className="ml-auto"
            onSubmit={(e) => {
              e.preventDefault();
              set("q", String(new FormData(e.currentTarget).get("q") ?? ""));
            }}
          >
            <Input name="q" defaultValue={q} placeholder="ALT-000123 ou mot du titre" className="w-60" aria-label="Rechercher une alerte" />
          </form>
        </div>
        {res.error && <div className="p-4"><ErrorBox message={res.error} onRetry={res.reload} /></div>}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && (
          <Empty title="Aucune alerte ne correspond à ces filtres" hint="Élargissez le statut ou retirez un filtre." />
        )}
        {res.data && res.data.items.length > 0 && (
          <>
            <Table head={["Alerte", "Détectée le", "Comportement", "Motifs", "Score", "Montant", "Statut", "Assignée à"]}>
              {res.data.items.map((a) => (
                <tr key={a.id}>
                  <td><AlertLink id={a.alert_ref} /></td>
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(a.detected_at)}</td>
                  <td className="max-w-[360px] truncate" title={a.summary}>{a.title}</td>
                  <td className="max-w-[220px] truncate text-xs text-muted" title={a.pattern_labels.join(", ")}>
                    {a.pattern_labels.length ? a.pattern_labels.join(" · ") : "Transaction isolée"}
                  </td>
                  <td><ScoreCell score={a.risk_score} /></td>
                  <td className="text-right font-mono text-xs tabular">{fmtAmount(a.total_amount)}</td>
                  <td><StatusBadge status={a.status} /></td>
                  <td className="text-xs text-muted">{a.assigned_to ?? "—"}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={25} total={res.data.total} onPage={(p) => set("page", String(p))} />
          </>
        )}
      </Card>
    </>
  );
}
