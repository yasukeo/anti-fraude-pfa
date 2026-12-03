import { MessageSquareText, Send } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, useApi } from "../api";
import { useAuth } from "../auth";
import GraphView, { GraphLegend, type GraphSelection } from "../components/GraphView";
import RiskSeal from "../components/RiskSeal";
import {
  AccountLink,
  Button,
  Card,
  Empty,
  ErrorBox,
  KV,
  Loading,
  PageHeader,
  ScoreCell,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  TxLink,
  TypeTag,
} from "../components/ui";
import { STATUS_LABELS, TRANSITIONS, fmtAmount, fmtDate, fmtNum } from "../format";
import type { AlertDetail as AlertDetailData, AlertStatus, GraphData } from "../types";

type TabKey = "transactions" | "graph" | "patterns" | "history" | "notifications";

export default function AlertDetail() {
  const { ref = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const res = useApi<AlertDetailData>(`/alerts/${encodeURIComponent(ref)}`);
  const [tab, setTab] = useState<TabKey>("transactions");
  const graph = useApi<GraphData>(tab === "graph" ? `/graph/subgraph?alert_ref=${encodeURIComponent(ref)}&depth=1` : null);
  const [selection, setSelection] = useState<GraphSelection>(null);
  const [comment, setComment] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (res.error) return <ErrorBox message={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const a = res.data;
  const canUpdate = can("alerts:update");
  const primary = a.transactions.filter((t) => t.role === "primary");

  const run = async (fn: () => Promise<AlertDetailData>) => {
    setBusy(true);
    setActionError(null);
    try {
      res.setData(await fn());
      setComment("");
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const changeStatus = (to: AlertStatus) =>
    run(() => api<AlertDetailData>(`/alerts/${a.alert_ref}/status`, { method: "POST", json: { status: to, comment: comment || null } }));
  const addComment = () => run(() => api<AlertDetailData>(`/alerts/${a.alert_ref}/comments`, { method: "POST", json: { comment } }));
  const notify = () => run(() => api<AlertDetailData>(`/alerts/${a.alert_ref}/notify`, { method: "POST" }));

  return (
    <>
      <PageHeader
        eyebrow={`Alerte ${a.alert_ref}`}
        title={a.title}
        subtitle={<>Détectée le {fmtDate(a.detected_at)} · {a.summary}</>}
        actions={
          <>
            <StatusBadge status={a.status} />
            {can("assistant:use") && (
              <Button tone="ghost" onClick={() => navigate(`/assistant?alert=${a.alert_ref}`)}>
                <MessageSquareText className="h-4 w-4" /> Interroger l'assistant
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card>
            <div className="flex justify-center pb-3">
              <RiskSeal score={a.risk_score} />
            </div>
            <KV
              items={[
                ["Montant", <span className="font-mono tabular">{fmtAmount(a.total_amount)}</span>],
                ["Opérations", `${primary.length} principale(s), ${a.transactions.length - primary.length} liée(s)`],
                ["Comptes", String(a.accounts.length)],
                ["Assignée à", a.assigned_to ?? "—"],
                ["Mise à jour", fmtDate(a.updated_at)],
              ]}
            />
          </Card>

          <Card title="Traitement">
            {!canUpdate ? (
              <p className="text-sm text-muted">Consultation seule : le traitement des alertes est réservé aux analystes.</p>
            ) : (
              <div className="space-y-3">
                {actionError && <ErrorBox message={actionError} />}
                <Textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Observation ou justification (obligatoire pour confirmer ou rejeter)…"
                  aria-label="Commentaire"
                />
                <div className="flex flex-wrap gap-2">
                  {TRANSITIONS[a.status].map((t) => (
                    <Button
                      key={t.to}
                      tone={t.tone}
                      size="sm"
                      disabled={busy || (t.needsComment && !comment.trim())}
                      title={t.needsComment && !comment.trim() ? "Une justification est requise" : undefined}
                      onClick={() => changeStatus(t.to)}
                    >
                      {t.label}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-rule-2 pt-3">
                  <Button size="sm" disabled={busy || !comment.trim()} onClick={addComment}>
                    <Send className="h-3.5 w-3.5" /> Ajouter l'observation
                  </Button>
                  <Button size="sm" tone="ghost" disabled={busy} onClick={notify}>
                    Notifier le client
                  </Button>
                </div>
                <p className="text-xs text-muted">
                  La confirmation est une décision de l'analyste : le système signale un risque, il ne conclut jamais à la fraude.
                </p>
              </div>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-5">
          <Card title="Motifs de signalement">
            <ol className="space-y-2 text-sm">
              {a.reasons.map((r, i) => (
                <li key={i} className="flex gap-3">
                  <span className="mt-[3px] h-2 w-2 shrink-0 rotate-45 bg-stamp/80" aria-hidden="true" />
                  <span>{r}</span>
                </li>
              ))}
            </ol>
          </Card>

          <Card bodyClass="pt-2">
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { key: "transactions", label: "Opérations", count: a.transactions.length },
                { key: "graph", label: "Graphe des relations" },
                { key: "patterns", label: "Motifs", count: a.patterns.length },
                { key: "history", label: "Historique", count: a.events.length },
                { key: "notifications", label: "Notifications", count: a.notifications.length },
              ]}
            />
            {tab === "transactions" && (
              <Table head={["Rôle", "Transaction", "Date", "Type", "Émetteur", "Bénéficiaire", "Montant", "Score"]}>
                {a.transactions.map((t) => (
                  <tr key={t.id} className={t.role === "primary" ? "" : "text-muted"}>
                    <td className="text-xs">{t.role === "primary" ? "Principale" : "Liée"}</td>
                    <td><TxLink id={t.tx_ref} /></td>
                    <td className="whitespace-nowrap font-mono text-xs">{fmtDate(t.occurred_at)}</td>
                    <td><TypeTag type={t.type} /></td>
                    <td><AccountLink id={t.origin} /></td>
                    <td><AccountLink id={t.dest} /></td>
                    <td className="text-right font-mono text-xs tabular">{fmtAmount(t.amount)}</td>
                    <td><ScoreCell score={t.assessment?.risk_score} /></td>
                  </tr>
                ))}
              </Table>
            )}
            {tab === "graph" && (
              <div className="space-y-3">
                {graph.loading && <Loading />}
                {graph.error && <ErrorBox message={graph.error} />}
                {graph.data && (
                  <>
                    <GraphView data={graph.data} layout="cose" height={480} onSelect={setSelection} />
                    <GraphLegend />
                    {selection && <SelectionInfo selection={selection} />}
                  </>
                )}
              </div>
            )}
            {tab === "patterns" &&
              (a.patterns.length === 0 ? (
                <Empty title="Aucun motif associé" hint="Cette alerte provient du score du modèle sur une opération isolée." />
              ) : (
                <div className="space-y-3">
                  {a.patterns.map((p) => (
                    <div key={p.id} className="rounded border border-rule-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold">{p.label}</p>
                        <span className="font-mono text-xs text-muted">sévérité {fmtNum(p.severity)} · {p.tx_count} opérations</span>
                      </div>
                      <p className="mt-1 text-sm text-ink-3">{p.description}</p>
                      <Link to={`/motifs/${p.id}`} className="mt-1 inline-block text-xs text-guilloche hover:underline">Détail du motif</Link>
                    </div>
                  ))}
                </div>
              ))}
            {tab === "history" && (
              <ol className="relative ml-2 space-y-4 border-l border-rule pl-5">
                {a.events.map((e) => (
                  <li key={e.id} className="relative">
                    <span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full border-2 border-sheet bg-guilloche" />
                    <p className="text-xs text-muted">
                      <span className="font-mono">{fmtDate(e.created_at)}</span> · {e.username ?? "système"}
                    </p>
                    <p className="text-sm">
                      {e.event_type === "status_change" && (
                        <>Statut : {STATUS_LABELS[e.from_status as AlertStatus] ?? e.from_status} → <strong>{STATUS_LABELS[e.to_status as AlertStatus] ?? e.to_status}</strong></>
                      )}
                      {e.event_type === "created" && "Alerte créée"}
                      {e.event_type === "comment" && "Observation"}
                      {e.event_type === "notification" && "Notification client"}
                    </p>
                    {e.comment && <p className="mt-0.5 text-sm text-ink-3">{e.comment}</p>}
                  </li>
                ))}
              </ol>
            )}
            {tab === "notifications" &&
              (a.notifications.length === 0 ? (
                <Empty title="Aucune notification envoyée" hint="Les clients sont notifiés automatiquement au-delà du seuil défini dans les paramètres." />
              ) : (
                <div className="space-y-3">
                  {a.notifications.map((n) => (
                    <div key={n.id} className="rounded border border-rule-2 p-3 text-sm">
                      <p className="text-xs text-muted">
                        {n.channel === "email" ? "Courriel" : "SMS"} à <span className="font-mono">{n.recipient}</span> ({n.account_id}) ·{" "}
                        {fmtDate(n.created_at)} · {n.status === "sent" ? "envoyé (canal simulé)" : `échec : ${n.error}`}
                      </p>
                      {n.subject && <p className="mt-1 font-semibold">{n.subject}</p>}
                      <pre className="mt-1 whitespace-pre-wrap font-sans text-ink-3">{n.body}</pre>
                    </div>
                  ))}
                </div>
              ))}
          </Card>
        </div>
      </div>
    </>
  );
}

export function SelectionInfo({ selection }: { selection: NonNullable<GraphSelection> }) {
  if (selection.kind === "node") {
    const n = selection.node;
    return (
      <div className="rounded border border-rule-2 bg-paper/60 p-3 text-sm">
        <p className="mb-2 flex items-center gap-2">
          <AccountLink id={n.id} /> <span className="text-xs text-muted">{n.kind === "merchant" ? "marchand" : n.kind === "agent" ? "agent / guichet" : "client"}</span>
        </p>
        <KV
          items={[
            ["Reçu", `${n.tx_in} op. · ${fmtAmount(n.amount_in)}`],
            ["Émis", `${n.tx_out} op. · ${fmtAmount(n.amount_out)}`],
            ["Risque max.", <ScoreCell score={n.max_risk} />],
          ]}
        />
      </div>
    );
  }
  const e = selection.edge;
  return (
    <div className="rounded border border-rule-2 bg-paper/60 p-3 text-sm">
      <p className="mb-2">
        <AccountLink id={e.source} /> → <AccountLink id={e.target} />
      </p>
      <KV
        items={[
          ["Opérations", `${e.count} (${e.types.join(", ")})`],
          ["Montant total", fmtAmount(e.amount)],
          ["Risque max.", <ScoreCell score={e.max_risk} />],
          ["Exemples", <span className="flex flex-wrap gap-2">{e.tx_refs.slice(0, 5).map((r) => <TxLink key={r} id={r} />)}</span>],
        ]}
      />
    </div>
  );
}
