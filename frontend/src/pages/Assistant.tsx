import clsx from "clsx";
import { Plus, SendHorizontal, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, useApi } from "../api";
import { SealMark } from "../components/Layout";
import Markdown from "../components/Markdown";
import { AccountLink, AlertLink, Button, ErrorBox, PageHeader, Textarea, TxLink } from "../components/ui";
import { fmtDate } from "../format";
import type { ChatMessage } from "../types";

interface ConvSummary {
  id: number;
  title: string;
  updated_at: string;
}

const TOOL_LABELS: Record<string, string> = {
  get_platform_overview: "Vue d'ensemble",
  search_transactions: "Recherche de transactions",
  get_transaction: "Détail d'une transaction",
  get_account_activity: "Activité d'un compte",
  find_unusual_activity: "Activité inhabituelle",
  get_alert: "Détail d'une alerte",
  list_alerts: "Liste d'alertes",
  summarize_alerts: "Synthèse d'alertes",
  get_relations: "Relations entre comptes",
  list_patterns: "Motifs détectés",
  explain_methodology: "Méthode et limites",
};

const EXAMPLES = [
  "Quels comptes ont présenté une augmentation inhabituelle du nombre de transferts au cours des dernières 24 heures ?",
  "Présente une synthèse des alertes à risque élevé enregistrées pendant les 7 derniers jours.",
  "Que signifie le score de risque et quelles sont ses limites ?",
  "Quels cycles de transferts ont été détectés et quels comptes impliquent-ils ?",
];

function RefChip({ id }: { id: string }) {
  if (id.startsWith("ALT-")) return <AlertLink id={id} />;
  if (/^TX/.test(id)) return <TxLink id={id} />;
  return <AccountLink id={id} />;
}

function AssistantMessage({ m }: { m: ChatMessage }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex gap-3">
      <SealMark className="mt-0.5 h-7 w-7 shrink-0 text-guilloche" />
      <div className="min-w-0 flex-1 rounded-md border border-rule bg-sheet px-4 py-3">
        <Markdown text={m.content} />
        {(m.references.length > 0 || m.tool_trace.length > 0) && (
          <div className="mt-3 border-t border-rule-2 pt-2 text-xs">
            {m.references.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="eyebrow text-muted">Sources consultées</span>
                {m.references.slice(0, 14).map((r) => (
                  <RefChip key={r} id={r} />
                ))}
                {m.references.length > 14 && <span className="text-muted">+{m.references.length - 14}</span>}
              </p>
            )}
            {m.tool_trace.length > 0 && (
              <button className="mt-1.5 text-muted hover:text-ink" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                {open ? "Masquer" : "Afficher"} le détail des consultations de données ({m.tool_trace.length})
                {m.mode === "offline" ? " · mode hors ligne" : " · Claude"}
              </button>
            )}
            {open && (
              <ol className="mt-2 space-y-1 font-mono text-[11px] text-ink-3">
                {m.tool_trace.map((t, i) => (
                  <li key={i} className={t.is_error ? "text-stamp" : ""}>
                    {i + 1}. {TOOL_LABELS[t.tool] ?? t.tool} {JSON.stringify(t.input)}
                    {t.is_error && " — refusé ou introuvable"}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function Assistant() {
  const [sp] = useSearchParams();
  const ctxAlert = sp.get("alert");
  const ctxTx = sp.get("tx");
  const status = useApi<{ mode: string; model: string | null; effort: string | null }>("/assistant/status");
  const convs = useApi<ConvSummary[]>("/assistant/conversations");
  const [current, setCurrent] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState(
    ctxTx ? `Pourquoi la transaction ${ctxTx} a-t-elle été signalée comme suspecte ?` : ctxAlert ? `Quels comptes sont impliqués dans les transferts associés à l'alerte ${ctxAlert} ?` : "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (current == null) {
      setMessages([]);
      return;
    }
    api<{ messages: ChatMessage[] }>(`/assistant/conversations/${current}`)
      .then((c) => setMessages(c.messages))
      .catch((e: Error) => setError(e.message));
  }, [current]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      let id = current;
      if (id == null) {
        const c = await api<ConvSummary>("/assistant/conversations", { method: "POST" });
        id = c.id;
        setCurrent(c.id);
      }
      const optimistic: ChatMessage = { id: -Date.now(), role: "user", content: text, tool_trace: [], references: [], mode: null, created_at: new Date().toISOString() };
      setMessages((m) => [...m, optimistic]);
      setInput("");
      const reply = await api<ChatMessage>(`/assistant/conversations/${id}/messages`, {
        method: "POST",
        json: { content: text, context: ctxAlert || ctxTx ? { alerte: ctxAlert, transaction: ctxTx } : null },
      });
      setMessages((m) => [...m, reply]);
      convs.reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: number) => {
    await api(`/assistant/conversations/${id}`, { method: "DELETE" });
    if (current === id) setCurrent(null);
    convs.reload();
  };

  return (
    <>
      <PageHeader
        eyebrow="Assistance à l'investigation"
        title="Assistant Sentinelle"
        subtitle="Posez vos questions en langage naturel : l'assistant consulte les transactions, alertes, graphes et analyses temporelles auxquels votre profil a accès, et cite ses sources."
        actions={
          status.data && (
            <span className={clsx("rounded border px-2 py-1 font-mono text-xs", status.data.mode === "claude" ? "border-guilloche/40 text-guilloche" : "border-ochre/50 text-ochre")}>
              {status.data.mode === "claude" ? `Claude · ${status.data.model} · effort ${status.data.effort}` : "Mode hors ligne (sans clé API)"}
            </span>
          )
        }
      />
      <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
        <aside className="space-y-2">
          <Button tone="primary" className="w-full" onClick={() => setCurrent(null)}>
            <Plus className="h-4 w-4" /> Nouvelle conversation
          </Button>
          <div className="scroll-thin max-h-[60vh] space-y-1 overflow-y-auto">
            {convs.data?.map((c) => (
              <div key={c.id} className={clsx("group flex items-start gap-1 rounded px-2 py-1.5 text-sm", current === c.id ? "bg-mint" : "hover:bg-sheet")}>
                <button className="min-w-0 flex-1 text-left" onClick={() => setCurrent(c.id)}>
                  <span className="line-clamp-2">{c.title}</span>
                  <span className="block font-mono text-[11px] text-muted">{fmtDate(c.updated_at)}</span>
                </button>
                <button className="invisible text-muted hover:text-stamp group-hover:visible" onClick={() => remove(c.id)} aria-label="Supprimer la conversation">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </aside>

        <section className="flex h-[calc(100vh-210px)] min-h-[480px] flex-col rounded-md border border-rule bg-paper/40">
          <div className="scroll-thin flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && !busy && (
              <div className="mx-auto max-w-xl py-8">
                <p className="text-sm text-ink-3">Exemples de questions :</p>
                <div className="mt-3 space-y-2">
                  {EXAMPLES.map((q) => (
                    <button key={q} onClick={() => setInput(q)} className="block w-full rounded border border-rule bg-sheet px-3 py-2 text-left text-sm hover:border-guilloche">
                      {q}
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-xs text-muted">
                  L'assistant ne confirme jamais une fraude et n'effectue aucune opération : il éclaire votre décision.
                </p>
              </div>
            )}
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="ml-auto max-w-[80%] rounded-md bg-ink px-4 py-2.5 text-sm text-white">{m.content}</div>
              ) : (
                <AssistantMessage key={m.id} m={m} />
              ),
            )}
            {busy && (
              <div className="flex items-center gap-3 text-sm text-muted" role="status">
                <SealMark className="h-7 w-7 animate-spin text-guilloche [animation-duration:2.4s]" />
                Sentinelle consulte les données…
              </div>
            )}
            <div ref={bottom} />
          </div>
          {error && <div className="px-4 pb-2"><ErrorBox message={error} /></div>}
          <form onSubmit={send} className="flex items-end gap-2 border-t border-rule bg-sheet p-3">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="Votre question (Entrée pour envoyer, Maj+Entrée pour un saut de ligne)"
              className="min-h-[56px] flex-1 resize-y"
              aria-label="Question pour l'assistant"
            />
            <Button tone="primary" type="submit" disabled={busy || !input.trim()}>
              <SendHorizontal className="h-4 w-4" /> Envoyer
            </Button>
          </form>
        </section>
      </div>
    </>
  );
}
