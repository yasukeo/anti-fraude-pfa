import { useState } from "react";
import { qs, useApi } from "../api";
import { AlertLink, Card, Empty, ErrorBox, Loading, PageHeader, Pagination, Table } from "../components/ui";
import { fmtDate } from "../format";
import type { NotificationRow, Page } from "../types";

export default function Notifications() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const res = useApi<Page<NotificationRow>>(`/notifications${qs({ page, page_size: 40 })}`);
  return (
    <>
      <PageHeader
        eyebrow="Service de notification"
        title="Notifications clients"
        subtitle="Messages envoyés aux titulaires des comptes concernés par une alerte. Canal simulé (boîte d'envoi locale) et coordonnées fictives : aucune donnée réelle n'est transmise."
      />
      <Card bodyClass="p-0">
        {res.error && <div className="p-4"><ErrorBox message={res.error} /></div>}
        {res.loading && !res.data && <Loading />}
        {res.data && res.data.items.length === 0 && <Empty title="Aucune notification envoyée" hint="Les notifications partent automatiquement pour les alertes au-delà du seuil défini par l'administrateur." />}
        {res.data && res.data.items.length > 0 && (
          <>
            <Table head={["Date", "Alerte", "Compte", "Canal", "Destinataire", "Statut", "Message"]}>
              {res.data.items.map((n) => (
                <tr key={n.id} className="align-top">
                  <td className="whitespace-nowrap font-mono text-xs">{fmtDate(n.created_at)}</td>
                  <td>{n.alert_ref ? <AlertLink id={n.alert_ref} /> : "—"}</td>
                  <td className="font-mono text-xs">{n.account_id}</td>
                  <td className="text-xs">{n.channel === "email" ? "Courriel" : "SMS"}</td>
                  <td className="font-mono text-xs">{n.recipient}</td>
                  <td className={`text-xs ${n.status === "sent" ? "text-low" : "text-stamp"}`}>{n.status === "sent" ? "Envoyé" : "Échec"}</td>
                  <td className="max-w-[420px] text-xs">
                    <button className="text-left text-ink-3 hover:text-ink" onClick={() => setOpen(open === n.id ? null : n.id)} aria-expanded={open === n.id}>
                      {open === n.id ? <pre className="whitespace-pre-wrap font-sans">{n.body}</pre> : <span className="line-clamp-1">{n.subject ?? n.body}</span>}
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
            <Pagination page={page} pageSize={40} total={res.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
