import { Mail, MessageSquareText } from "lucide-react";
import { useState } from "react";
import { qs, useApi } from "../api";
import { AlertLink, Empty, ErrorBox, Loading, PageHeader, Pagination, Segmented, StatCard } from "../components/ui";
import { fmtDate, fmtInt } from "../format";
import type { NotificationRow, Page } from "../types";

export default function Notifications() {
  const [page, setPage] = useState(1);
  const [channel, setChannel] = useState<"" | "email" | "sms">("");
  const [open, setOpen] = useState<number | null>(null);
  const res = useApi<Page<NotificationRow>>(`/notifications${qs({ page, page_size: 40, channel })}`);
  const items = res.data?.items ?? [];

  return (
    <div className="flex flex-col gap-[22px]">
      <PageHeader
        eyebrow="Service de notification"
        title="Notifications clients"
        subtitle="Messages envoyés aux titulaires des comptes concernés par une alerte. Canal simulé (boîte d'envoi locale) et coordonnées fictives : aucune donnée réelle n'est transmise."
        actions={
          <Segmented
            value={channel}
            onChange={(v) => {
              setChannel(v);
              setPage(1);
            }}
            options={[
              { key: "", label: "Tous" },
              { key: "email", label: "Courriels" },
              { key: "sms", label: "SMS" },
            ]}
          />
        }
      />

      {res.data && (
        <section className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
          <StatCard i={0} label="Messages" value={fmtInt(res.data.total)} tag={channel === "sms" ? "SMS" : channel === "email" ? "courriels" : "tous canaux"} tagCls="bg-mint text-accent-dark" />
          <StatCard i={1} label="Canal" value="Simulé" tag="boîte d'envoi locale" tagCls="bg-low-soft text-low" />
          <StatCard i={2} label="Coordonnées" value="Fictives" tag="masquées à l'affichage" />
        </section>
      )}

      <section className="fg-rise flex min-w-0 flex-col gap-4 rounded-[28px] border border-rule bg-sheet p-5" style={{ animationDelay: "0.1s" }}>
        {res.error && <ErrorBox message={res.error} />}
        {res.loading && !res.data && <Loading />}
        {res.data && items.length === 0 && (
          <Empty title="Aucune notification envoyée" hint="Les notifications partent automatiquement pour les alertes au-delà du seuil défini par l'administrateur." />
        )}
        {items.length > 0 && (
          <>
            <div className="flex flex-col gap-1.5">
              {items.map((n, i) => {
                const Icon = n.channel === "email" ? Mail : MessageSquareText;
                const expanded = open === n.id;
                return (
                  <div key={n.id} className="fg-rise rounded-[20px] bg-[#fafbfc] px-4 py-3.5 transition-colors hover:bg-white" style={{ animationDelay: `${0.12 + i * 0.02}s` }}>
                    <div className="flex flex-wrap items-center gap-3.5">
                      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-[14px] ${n.channel === "email" ? "bg-mint text-accent-dark" : "bg-low-soft text-low"}`}>
                        <Icon className="h-[18px] w-[18px]" />
                      </span>
                      <div className="min-w-0 flex-[1_1_320px]">
                        <button onClick={() => setOpen(expanded ? null : n.id)} aria-expanded={expanded} className="block max-w-full truncate text-left text-sm font-semibold hover:text-accent-dark">
                          {n.subject ?? n.body.split("\n")[0]}
                        </button>
                        <p className="mt-0.5 text-xs text-muted">
                          {n.channel === "email" ? "Courriel" : "SMS"} à <span className="font-mono">{n.recipient}</span> · compte <span className="font-mono">{n.account_id}</span> · {fmtDate(n.created_at)}
                        </p>
                      </div>
                      {n.alert_ref && <AlertLink id={n.alert_ref} />}
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${n.status === "sent" ? "bg-low-soft text-low" : "bg-stamp-soft text-stamp"}`}>
                        {n.status === "sent" ? "Envoyé" : "Échec"}
                      </span>
                    </div>
                    {expanded && (
                      <pre className="fg-rise mt-3 whitespace-pre-wrap rounded-[16px] bg-paper px-4 py-3 font-sans text-[13px] leading-relaxed text-ink-3">
                        {n.body}
                        {n.error && `\n\nErreur : ${n.error}`}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="-mx-5 -mb-5">
              <Pagination page={page} pageSize={40} total={res.data!.total} onPage={setPage} />
            </div>
          </>
        )}
      </section>
    </div>
  );
}
