import { useState } from "react";
import { qs, useApi } from "../../api";
import { Card, ErrorBox, Input, Loading, PageHeader, Pagination, Segmented, Table } from "../../components/ui";
import { fmtDate } from "../../format";
import type { Page } from "../../types";

interface AuditRow {
  id: number;
  created_at: string;
  username: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  success: boolean;
  details: Record<string, unknown> | null;
  ip: string | null;
}

const ACTION_LABELS: Record<string, string> = {
  login: "Connexion",
  login_failed: "Échec de connexion",
  access_denied: "Accès refusé",
  user_created: "Utilisateur créé",
  user_updated: "Utilisateur modifié",
  import_started: "Import lancé",
  import_rejected: "Import refusé",
  analysis_started: "Analyse lancée",
  model_activated: "Modèle activé",
  training_started: "Entraînement lancé",
  settings_updated: "Paramètres modifiés",
  alert_status_changed: "Statut d'alerte modifié",
  alert_commented: "Observation sur une alerte",
  alert_notification_sent: "Notification envoyée",
  transaction_scored: "Opération évaluée",
  assistant_query: "Question à l'assistant",
};

export default function Audit() {
  const [page, setPage] = useState(1);
  const [username, setUsername] = useState("");
  const [outcome, setOutcome] = useState<"all" | "ok" | "ko">("all");
  const res = useApi<Page<AuditRow>>(
    `/admin/audit${qs({ page, page_size: 50, username, success: outcome === "all" ? undefined : outcome === "ok" })}`,
  );
  return (
    <>
      <PageHeader eyebrow="Traçabilité" title="Journal d'audit" subtitle="Connexions, accès refusés, imports, analyses, décisions sur les alertes et consultations de l'assistant." />
      <Card bodyClass="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-rule-2 px-4 py-3">
          <Segmented
            value={outcome}
            onChange={(v) => {
              setOutcome(v);
              setPage(1);
            }}
            options={[
              { key: "all", label: "Tout" },
              { key: "ok", label: "Réussites" },
              { key: "ko", label: "Échecs et refus" },
            ]}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setUsername(String(new FormData(e.currentTarget).get("u") ?? "").trim());
              setPage(1);
            }}
          >
            <Input name="u" placeholder="Filtrer par utilisateur" className="w-52" aria-label="Utilisateur" />
          </form>
        </div>
        {res.error && <div className="p-4"><ErrorBox message={res.error} /></div>}
        {res.loading && !res.data && <Loading />}
        {res.data && (
          <>
            <Table head={["Date", "Utilisateur", "Action", "Objet", "Détails", "IP"]}>
              {res.data.items.map((r) => (
                <tr key={r.id} className={r.success ? "" : "text-stamp"}>
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(r.created_at)}</td>
                  <td className="font-mono text-xs">{r.username ?? "—"}</td>
                  <td className="text-xs">{ACTION_LABELS[r.action] ?? r.action}</td>
                  <td className="font-mono text-xs">{r.entity_type ? `${r.entity_type} ${r.entity_id ?? ""}` : "—"}</td>
                  <td className="max-w-[420px] truncate font-mono text-[11px] text-muted" title={r.details ? JSON.stringify(r.details) : ""}>
                    {r.details ? JSON.stringify(r.details) : ""}
                  </td>
                  <td className="font-mono text-xs text-muted">{r.ip ?? ""}</td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={50} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
