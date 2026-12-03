import clsx from "clsx";
import { Plus, SendHorizontal, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, useApi } from "../api";
import Markdown from "../components/Markdown";
import { AccountLink, AlertLink, Button, ErrorBox, TxLink } from "../components/ui";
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

function SentinelleIcon({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <span className={clsx("grid shrink-0 place-items-center rounded-[14px] bg-gradient-to-br from-[#6366f1] to-guilloche", className)}>
      <Sparkles className="h-[50%] w-[50%] text-white" strokeWidth={2} aria-hidden="true" />
    </span>
  );
}

function AssistantMessage({ m }: { m: ChatMessage }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="fg-rise max-w-[92%] rounded-[22px_22px_22px_6px] border border-rule bg-white px-5 py-[18px]">
      <Markdown text={m.content} />
      {(m.references.length > 0 || m.tool_trace.length > 0) && (
        <div className="mt-3 border-t border-rule-2 pt-3 text-xs">
          {m.references.length > 0 && (
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-muted">Sources consultées</span>
              {m.references.slice(0, 14).map((r) => (
                <span key={r} className="rounded-full bg-mint px-2.5 py-0.5"><RefChip id={r} /></span>
              ))}
              {m.references.length > 14 && <span className="text-muted">+{m.references.length - 14}</span>}
            </p>
          )}
          {m.tool_trace.length > 0 && (
            <button className="mt-2 text-muted hover:text-ink" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? "Masquer" : "Afficher"} le détail des consultations ({m.tool_trace.length})
              {m.mode === "offline" ? " · mode hors ligne" : " · Claude"}
            </button>
          )}
          {open && (
            <ol className="mt-2 space-y-1 rounded-2xl bg-paper p-3 font-mono text-[11px] text-ink-3">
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

  const suggestions = messages.length ? EXAMPLES.slice(0, 3) : [];

  return (
    <div className="flex flex-wrap items-start gap-5">
      <aside className="fg-rise flex max-w-[300px] flex-[1_1_240px] flex-col gap-2.5 rounded-[28px] border border-rule bg-sheet p-[18px]">
        <Button tone="primary" className="whitespace-nowrap px-4" onClick={() => setCurrent(null)}>
          <Plus className="h-4 w-4" strokeWidth={2.2} /> Nouvelle conversation
        </Button>
        {convs.data && convs.data.length > 0 && <p className="px-1.5 pt-2 text-xs text-muted">Récentes</p>}
        <div className="scroll-thin flex max-h-[62vh] flex-col gap-1 overflow-y-auto">
          {convs.data?.map((c) => (
            <div key={c.id} className={clsx("group flex items-start gap-1 rounded-2xl px-3 py-2.5 transition-colors", current === c.id ? "bg-mint" : "hover:bg-[#f7f8fb]")}>
              <button className="min-w-0 flex-1 text-left" onClick={() => setCurrent(c.id)}>
                <span className="line-clamp-2 text-[13px] font-semibold leading-snug">{c.title}</span>
                <span className="mt-1 block text-xs text-muted">{fmtDate(c.updated_at)}</span>
              </button>
              <button className="invisible mt-0.5 text-muted hover:text-stamp group-hover:visible" onClick={() => remove(c.id)} aria-label="Supprimer la conversation">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      <section className="fg-rise flex h-[calc(100vh-88px)] min-h-[520px] min-w-0 flex-[999_1_520px] flex-col overflow-hidden rounded-[28px] border border-rule bg-sheet" style={{ animationDelay: "0.06s" }}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule-2 px-6 py-[18px]">
          <div className="flex items-center gap-3">
            <SentinelleIcon />
            <div>
              <h1 className="font-display text-lg">Sentinelle</h1>
              <p className="text-xs text-muted">Consulte les données que votre profil peut voir et cite ses sources</p>
            </div>
          </div>
          {status.data && (
            <span className={clsx("rounded-full px-3 py-1.5 font-mono text-xs", status.data.mode === "claude" ? "bg-low-soft text-low" : "bg-ochre-soft text-ochre")}>
              {status.data.mode === "claude" ? `Claude · ${status.data.model}` : "Mode hors ligne (sans clé API)"}
            </span>
          )}
        </div>

        <div className="scroll-thin flex flex-1 flex-col gap-[18px] overflow-y-auto bg-[#fafbfc] p-6">
          {messages.length === 0 && !busy && (
            <div className="m-auto max-w-xl py-6 text-center">
              <SentinelleIcon className="fg-float mx-auto h-14 w-14 rounded-[18px]" />
              <p className="mt-4 font-display text-xl">Que voulez-vous examiner ?</p>
              <p className="mt-1 text-sm text-muted">Transactions, alertes, comptes, motifs ou évolution dans le temps.</p>
              <div className="mt-5 flex flex-col gap-2">
                {EXAMPLES.map((q, i) => (
                  <button key={q} onClick={() => setInput(q)} className="fg-rise rounded-2xl border border-rule bg-white px-4 py-3 text-left text-sm transition-all hover:-translate-y-0.5 hover:border-guilloche-3 hover:shadow-[0_12px_24px_-18px_rgb(11_18_32/0.35)]" style={{ animationDelay: `${0.1 + i * 0.06}s` }}>
                    {q}
                  </button>
                ))}
              </div>
              <p className="mt-4 text-xs text-muted">L'assistant ne confirme jamais une fraude et n'effectue aucune opération : il éclaire votre décision.</p>
            </div>
          )}
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="fg-rise max-w-[78%] self-end whitespace-pre-wrap rounded-[22px_22px_6px_22px] bg-ink px-[18px] py-3.5 text-sm leading-normal text-white">{m.content}</div>
            ) : (
              <AssistantMessage key={m.id} m={m} />
            ),
          )}
          {busy && (
            <div className="fg-rise inline-flex w-fit items-center gap-3 rounded-full border border-rule bg-white px-[18px] py-3 text-[13px] text-ink-3" role="status">
              <span className="inline-flex gap-1">
                <span className="fg-dot" />
                <span className="fg-dot" style={{ animationDelay: "0.15s" }} />
                <span className="fg-dot" style={{ animationDelay: "0.3s" }} />
              </span>
              Sentinelle consulte les données…
            </div>
          )}
          <div ref={bottom} />
        </div>

        {error && <div className="px-5 pt-3"><ErrorBox message={error} /></div>}
        <form onSubmit={send} className="flex flex-col gap-3 border-t border-rule-2 px-5 pb-5 pt-4">
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {suggestions.map((q) => (
                <button key={q} type="button" onClick={() => setInput(q)} className="max-w-full truncate rounded-full border border-rule-2 bg-paper px-3.5 py-2 text-[13px] text-ink-3 transition-colors hover:bg-mint hover:text-accent-dark">
                  {q}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2.5">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="Posez une question sur une transaction, une alerte ou un compte…"
              aria-label="Question pour l'assistant"
              className="min-h-[52px] flex-1 resize-y rounded-[20px] border border-rule px-4 py-3.5 text-sm transition-shadow placeholder:text-muted/80 focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Envoyer"
              className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full bg-guilloche text-white shadow-[0_10px_22px_-12px_rgb(79_70_229/0.8)] transition-all hover:bg-guilloche-2 active:scale-95 disabled:opacity-45"
            >
              <SendHorizontal className="h-5 w-5" />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
