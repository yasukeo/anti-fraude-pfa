import { ChevronLeft, MessageSquareText, Send } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, useApi } from "../api";
import { useAuth } from "../auth";
import GraphView, { GraphLegend, type GraphSelection } from "../components/GraphView";
import RiskSeal from "../components/RiskSeal";
import {
  AccountLink,
  Button,
  Empty,
  ErrorBox,
  KV,
  Loading,
  ScoreCell,
  StatusBadge,
  Table,
  Tabs,
  TxLink,
  TypeTag,
} from "../components/ui";
import { STATUS_LABELS, TRANSITIONS, fmtAmount, fmtDate, fmtNum } from "../format";
import type { AlertDetail as AlertDetailData, AlertEvent, AlertStatus, GraphData, Pattern, TxDetail } from "../types";

type TabKey = "transactions" | "graph" | "patterns" | "notifications";
const CARD = "fg-rise rounded-[28px] border border-rule bg-sheet p-[26px]";
const delay = (s: number) => ({ animationDelay: `${s}s` });

/* ------------------------------------------------------------ motifs lisibles */
const KIND_STYLE = {
  Modèle: "bg-mint text-accent-dark",
  Facteur: "bg-[#f1f2f6] text-ink-3",
  Graphe: "bg-[#e0e3ff] text-accent-dark",
  Temporel: "bg-ochre-soft text-ochre",
  Anomalie: "bg-ochre-soft text-ochre",
} as const;
type Kind = keyof typeof KIND_STYLE;

function classify(text: string, patterns: Pattern[]): { kind: Kind; text: string } {
  if (text.startsWith("Score du modèle")) return { kind: "Modèle", text };
  if (text.startsWith("Facteur contributif : ")) return { kind: "Facteur", text: text.slice("Facteur contributif : ".length) };
  if (text.startsWith("Profil atypique")) return { kind: "Anomalie", text };
  const p = patterns.find((x) => text.startsWith(`${x.label} :`));
  if (p) return { kind: p.category === "temporal" ? "Temporel" : "Graphe", text };
  return { kind: "Facteur", text };
}

/* ------------------------------------------------------------ historique */
function eventView(e: AlertEvent): { title: string; color: string } {
  switch (e.event_type) {
    case "created":
      return { title: "Alerte créée", color: "#4f46e5" };
    case "comment":
      return { title: "Observation ajoutée", color: "#344054" };
    case "notification":
      return { title: "Client notifié", color: "#067647" };
    default: {
      const to = e.to_status as AlertStatus;
      const color = to === "confirmed" ? "#c81e1e" : to === "in_progress" ? "#b45309" : to === "new" ? "#4f46e5" : "#5d6679";
      return { title: `${STATUS_LABELS[to] ?? to}`, color };
    }
  }
}

export default function AlertDetail() {
  const { ref = "" } = useParams();
  const { can, overview } = useAuth();
  const navigate = useNavigate();
  const res = useApi<AlertDetailData>(`/alerts/${encodeURIComponent(ref)}`);
  const [tab, setTab] = useState<TabKey>("transactions");
  const graph = useApi<GraphData>(tab === "graph" ? `/graph/subgraph?alert_ref=${encodeURIComponent(ref)}&depth=1` : null);
  const [selection, setSelection] = useState<GraphSelection>(null);
  const [comment, setComment] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstPrimary = res.data?.transactions.find((t) => t.role === "primary");
  const txd = useApi<TxDetail>(firstPrimary ? `/transactions/${encodeURIComponent(firstPrimary.tx_ref)}` : null);

  if (res.error) return <ErrorBox message={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const a = res.data;
  const canUpdate = can("alerts:update");
  const primary = a.transactions.filter((t) => t.role === "primary");
  const as = firstPrimary?.assessment ?? null;
  const tau = overview?.model?.threshold;
  const graphPatterns = a.patterns.filter((p) => p.category === "graph").length;
  const temporalPatterns = a.patterns.filter((p) => p.category === "temporal").length;
  const parts = as
    ? [
        { label: "Modèle IA", v: as.ml_component, color: "#4f46e5",
          note: as.ml_probability != null ? `probabilité ${fmtNum(as.ml_probability, 2)}${tau != null ? ` pour un seuil de décision de ${fmtNum(tau, 2)}` : ""}` : "règles de repli (aucun modèle actif)" },
        { label: "Structure du graphe", v: as.graph_score, color: "#4f46e5",
          note: graphPatterns ? `${graphPatterns} motif(s) relationnel(s) impliquant ces opérations` : "aucun motif relationnel impliquant cette opération" },
        { label: "Comportement temporel", v: as.temporal_score, color: "#4f46e5",
          note: temporalPatterns ? `${temporalPatterns} motif(s) temporel(s)` : "aucun motif temporel" },
        { label: "Atypicité", v: as.anomaly_score, color: "#b45309", note: "détection d'anomalies non supervisée" },
      ]
    : [];
  const lastNotif = a.notifications.find((n) => n.channel === "sms") ?? a.notifications[0];
  const tx = txd.data;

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
    <div className="flex flex-col gap-[22px]">
      {/* en-tête */}
      <header className="fg-rise flex flex-col gap-3.5 px-1 pt-2">
        <Link to="/alertes" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-semibold text-guilloche hover:text-accent-dark">
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.4} /> Toutes les alertes
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-[13px] text-muted">{a.alert_ref}</span>
              <StatusBadge status={a.status} />
              {a.assigned_to && <span className="text-xs text-muted">assignée à {a.assigned_to}</span>}
            </div>
            <h1 className="mt-1.5 max-w-[820px] font-display text-[34px] leading-tight">{a.title}</h1>
            <p className="mt-2 max-w-[900px] text-[15px] text-muted">
              Détectée le {fmtDate(a.detected_at)}
              {firstPrimary && (
                <>
                  {" "}· transaction <TxLink id={firstPrimary.tx_ref} /> · de <span className="font-mono text-ink">{firstPrimary.origin}</span> vers{" "}
                  <span className="font-mono text-ink">{firstPrimary.dest}</span>
                </>
              )}
            </p>
          </div>
          {can("assistant:use") && (
            <Button onClick={() => navigate(`/assistant?alert=${a.alert_ref}`)}>
              <MessageSquareText className="h-4 w-4" /> Demander à l'assistant
            </Button>
          )}
        </div>
      </header>

      <section className="grid items-start gap-5 xl:grid-cols-3">
        {/* score */}
        <article className={`${CARD} flex flex-col gap-[22px]`} style={delay(0.06)}>
          <div className="flex items-center gap-5">
            <RiskSeal score={a.risk_score} />
            <div>
              <p className="text-[13px] leading-relaxed text-muted">Indice de priorité d'investigation, pas une probabilité de fraude.</p>
              <p className="mt-2 font-mono text-[13px]">{fmtAmount(a.total_amount)}</p>
              <p className="text-xs text-muted">{primary.length} opération(s) principale(s) · {a.transactions.length - primary.length} liée(s) · {a.accounts.length} compte(s)</p>
            </div>
          </div>
          {parts.length > 0 && (
            <div className="flex flex-col gap-3.5">
              {parts.map((p, i) => (
                <div key={p.label}>
                  <div className="flex justify-between text-[13px]">
                    <span className="font-medium">{p.label}</span>
                    <span className="font-mono text-ink-3">{fmtNum(p.v, 2)}</span>
                  </div>
                  <div className="mt-[7px] h-2 overflow-hidden rounded-full bg-[#f1f2f6]">
                    <div className="fg-growx h-full rounded-full" style={{ width: `${Math.max(2, p.v * 100)}%`, background: p.color, ...delay(0.3 + i * 0.08) }} />
                  </div>
                  <p className="mt-1 text-xs text-muted">{p.note}</p>
                </div>
              ))}
            </div>
          )}
          {tx && (
            <div className="grid grid-cols-2 gap-3 border-t border-rule-2 pt-[18px]">
              {([
                ["Solde émetteur avant", tx.oldbalance_org],
                ["Solde émetteur après", tx.newbalance_orig],
                ["Solde bénéficiaire avant", tx.oldbalance_dest],
              ] as const).map(([k, v]) => (
                <div key={k}>
                  <p className="text-xs text-muted">{k}</p>
                  <p className="mt-0.5 font-mono text-sm">{v == null ? "—" : fmtAmount(v)}</p>
                </div>
              ))}
              <div>
                <p className="text-xs text-muted">Étiquette du jeu</p>
                <p className="mt-0.5 text-sm">{tx.is_fraud == null ? "inconnue" : tx.is_fraud ? "fraude" : "légitime"}</p>
              </div>
            </div>
          )}
        </article>

        <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
          {/* pourquoi */}
          <article className={CARD} style={delay(0.12)}>
            <h2 className="mb-4 font-display text-xl">Pourquoi cette alerte ?</h2>
            <div className="flex flex-col gap-2.5">
              {a.reasons.map((r, i) => {
                const c = classify(r, a.patterns);
                return (
                  <div key={i} className="fg-rise flex items-start gap-3 rounded-[18px] bg-[#fafbfc] px-3.5 py-3" style={delay(0.2 + i * 0.06)}>
                    <span className={`min-w-[78px] shrink-0 rounded-full px-2.5 py-1 text-center text-xs font-semibold ${KIND_STYLE[c.kind]}`}>{c.kind}</span>
                    <span className="text-sm leading-[1.45]">{c.text}</span>
                  </div>
                );
              })}
            </div>
          </article>

          <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
            {/* décision */}
            <article className={`${CARD} flex flex-col gap-3.5`} style={delay(0.18)}>
              <h2 className="font-display text-xl">Décision</h2>
              {!canUpdate ? (
                <p className="text-sm text-muted">Consultation seule : le traitement des alertes est réservé aux analystes.</p>
              ) : (
                <>
                  {actionError && <ErrorBox message={actionError} />}
                  <label className="flex flex-col gap-1.5 text-[13px] font-medium text-ink-3">
                    Observation ou justification
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Obligatoire pour confirmer ou rejeter…"
                      className="min-h-[96px] resize-y rounded-[18px] border border-rule px-3.5 py-3 text-sm font-normal text-ink transition-shadow placeholder:text-muted/80 focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2.5">
                    {TRANSITIONS[a.status].map((t) => (
                      <Button
                        key={t.to}
                        tone={t.tone}
                        disabled={busy || (t.needsComment && !comment.trim())}
                        title={t.needsComment && !comment.trim() ? "Une justification est requise" : undefined}
                        onClick={() => changeStatus(t.to)}
                      >
                        {t.label}
                      </Button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-rule-2 pt-3.5">
                    <Button size="sm" disabled={busy || !comment.trim()} onClick={addComment}>
                      <Send className="h-3.5 w-3.5" /> Ajouter l'observation
                    </Button>
                    <Button size="sm" tone="ghost" disabled={busy} onClick={notify}>Notifier le client</Button>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    Le système signale un risque ; la confirmation d'une fraude est toujours une décision de l'analyste.
                  </p>
                </>
              )}
            </article>

            {/* historique */}
            <article className={CARD} style={delay(0.24)}>
              <h2 className="mb-4 font-display text-xl">Historique</h2>
              <ol className="flex flex-col gap-4">
                {a.events.map((e) => {
                  const v = eventView(e);
                  return (
                    <li key={e.id} className="fg-rise flex gap-3">
                      <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: v.color, boxShadow: `0 0 0 4px ${v.color}22` }} />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{v.title}</p>
                        <p className="mt-0.5 text-xs text-muted">{e.username ?? "système"} · {fmtDate(e.created_at)}</p>
                        {e.comment && <p className="mt-1 text-[13px] text-ink-3">{e.comment}</p>}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {lastNotif && (
                <div className="mt-[18px] rounded-[20px] bg-paper px-4 py-3.5">
                  <p className="text-xs text-muted">
                    {lastNotif.channel === "sms" ? "SMS" : "Courriel"} envoyé au <span className="font-mono">{lastNotif.recipient}</span> (canal simulé)
                  </p>
                  <p className="mt-1.5 line-clamp-4 whitespace-pre-line text-[13px] leading-normal">{lastNotif.body}</p>
                </div>
              )}
            </article>
          </section>
        </div>
      </section>

      {/* investigation */}
      <section className={`${CARD} pt-3`} style={delay(0.3)}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { key: "transactions", label: "Opérations", count: a.transactions.length },
            { key: "graph", label: "Graphe des relations" },
            { key: "patterns", label: "Motifs", count: a.patterns.length },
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
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
              {a.patterns.map((p) => (
                <div key={p.id} className="rounded-[20px] bg-[#fafbfc] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{p.label}</p>
                    <span className="font-mono text-xs text-muted">sévérité {fmtNum(p.severity)} · {p.tx_count} op.</span>
                  </div>
                  <p className="mt-1 text-sm text-ink-3">{p.description}</p>
                  <Link to={`/motifs/${p.id}`} className="mt-2 inline-block text-xs font-semibold text-guilloche">Détail du motif</Link>
                </div>
              ))}
            </div>
          ))}
        {tab === "notifications" &&
          (a.notifications.length === 0 ? (
            <Empty title="Aucune notification envoyée" hint="Les clients sont notifiés automatiquement au-delà du seuil défini dans les paramètres." />
          ) : (
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(320px,1fr))]">
              {a.notifications.map((n) => (
                <div key={n.id} className="rounded-[20px] bg-paper p-4 text-sm">
                  <p className="text-xs text-muted">
                    {n.channel === "email" ? "Courriel" : "SMS"} à <span className="font-mono">{n.recipient}</span> ({n.account_id}) · {fmtDate(n.created_at)} ·{" "}
                    {n.status === "sent" ? "envoyé (canal simulé)" : `échec : ${n.error}`}
                  </p>
                  {n.subject && <p className="mt-1.5 font-semibold">{n.subject}</p>}
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-[13px] text-ink-3">{n.body}</pre>
                </div>
              ))}
            </div>
          ))}
      </section>
    </div>
  );
}

export function SelectionInfo({ selection }: { selection: NonNullable<GraphSelection> }) {
  if (selection.kind === "node") {
    const n = selection.node;
    return (
      <div className="rounded-[20px] bg-paper p-4 text-sm">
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
    <div className="rounded-[20px] bg-paper p-4 text-sm">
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
