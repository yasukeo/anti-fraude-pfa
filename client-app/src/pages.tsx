import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowDownLeft, ArrowUpRight, BellRing, CheckCircle2, ChevronRight, LogOut, ShieldAlert, ShieldCheck, XCircle,
} from "lucide-react";
import clsx from "clsx";
import { api, ApiError, dateTime, money, setToken, type ClientAlert, type Me, type Operation } from "./api";
import { enablePush, pushState, testPush, type PushState } from "./push";

/* ------------------------------------------------------------------ petits éléments */

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={clsx("rounded-2xl border border-rule bg-sheet p-4", className)}>{children}</section>;
}
function Title({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 mt-6 flex items-center justify-between px-1">
      <h2 className="text-sm font-semibold text-ink-3">{children}</h2>
      {action}
    </div>
  );
}
function Loading() {
  return <div className="py-12 text-center text-sm text-muted">Chargement…</div>;
}
function ErrorNote({ msg }: { msg: string }) {
  return <div className="rounded-xl bg-stamp-soft px-4 py-3 text-sm text-stamp">{msg}</div>;
}

function OperationRow({ op }: { op: Operation }) {
  const debit = op.direction === "debit";
  return (
    <li className="flex items-center gap-3 py-3">
      <span className={clsx("grid h-9 w-9 shrink-0 place-items-center rounded-full", debit ? "bg-paper text-ink-3" : "bg-low-soft text-low")}>
        {debit ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownLeft className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          {op.type}
          {op.flagged && (
            <span className="rounded-full bg-stamp-soft px-1.5 py-0.5 text-[10px] font-semibold text-stamp">À vérifier</span>
          )}
        </div>
        <div className="truncate text-xs text-muted">
          {dateTime(op.occurred_at)}
          {op.counterparty && ` · ${debit ? "vers" : "de"} ${op.counterparty}`}
        </div>
      </div>
      <div className={clsx("text-sm font-semibold tabular", debit ? "text-ink" : "text-low")}>
        {debit ? "−" : "+"}
        {money(op.amount)}
      </div>
    </li>
  );
}

function AlertRow({ a }: { a: ClientAlert }) {
  const waiting = !a.closed && !a.client_response;
  return (
    <Link to={`/alertes/${a.ref}`} className="flex items-center gap-3 py-3">
      <span className={clsx("grid h-9 w-9 shrink-0 place-items-center rounded-full", waiting ? "bg-stamp text-white" : "bg-paper text-muted")}>
        {waiting ? <BellRing className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">
          {a.operation ? `${a.operation.type} de ${money(a.operation.amount)}` : "Opération à vérifier"}
        </div>
        <div className="text-xs text-muted">
          {dateTime(a.created_at)} · {waiting ? "En attente de votre réponse" : a.client_response ? "Réponse envoyée" : "Dossier clos"}
        </div>
      </div>
      <ChevronRight className="h-4 w-4 text-muted" />
    </Link>
  );
}

/* ------------------------------------------------------------------ connexion */

export function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ access_token: string }>("/auth/login", { json: { username, password } });
      setToken(r.access_token);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Connexion impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-10">
      <img src="/bouclier.svg" alt="" className="mx-auto h-16 w-16" />
      <h1 className="mt-5 text-center text-2xl font-bold">Anti-Fraude</h1>
      <p className="mt-1 text-center text-sm text-muted">Votre espace client sécurisé</p>
      <form onSubmit={submit} className="mt-10 flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Identifiant
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            required
            className="rounded-xl border border-rule bg-sheet px-4 py-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-mint"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Mot de passe
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            className="rounded-xl border border-rule bg-sheet px-4 py-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-mint"
          />
        </label>
        {error && <ErrorNote msg={error} />}
        <button disabled={busy} className="mt-2 rounded-xl bg-accent py-3.5 text-base font-semibold text-white disabled:opacity-60">
          {busy ? "Connexion…" : "Se connecter"}
        </button>
      </form>
      <p className="mt-8 text-center text-xs leading-relaxed text-muted">
        Votre banque ne vous demandera jamais votre mot de passe par téléphone, SMS ou courriel.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ accueil */

export function HomePage({ alerts }: { alerts: ClientAlert[] }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ops, setOps] = useState<Operation[] | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Me>("/client/me").then(setMe).catch((e) => setError(e.message));
    api<{ items: Operation[] }>("/client/transactions?limit=5").then((r) => setOps(r.items)).catch(() => {});
    pushState().then(setPush);
  }, []);

  if (error) return <ErrorNote msg={error} />;
  if (!me) return <Loading />;
  const pending = alerts.filter((a) => !a.closed && !a.client_response);

  return (
    <>
      <p className="px-1 text-sm text-muted">Bonjour,</p>
      <h1 className="px-1 text-xl font-bold">{me.user.full_name || me.account.holder_name || me.user.username}</h1>

      <Card className="mt-4 bg-gradient-to-br from-accent to-accent-2 text-white border-transparent">
        <div className="text-xs text-white/80">Compte {me.account.id}</div>
        <div className="mt-1 text-xs text-white/80">Solde après la dernière opération</div>
        <div className="mt-1 text-3xl font-bold tabular">{money(me.account.balance)}</div>
      </Card>

      {pending.length > 0 ? (
        <Link to={`/alertes/${pending[0].ref}`} className="mt-4 flex items-center gap-3 rounded-2xl bg-stamp p-4 text-white">
          <ShieldAlert className="h-6 w-6 shrink-0" />
          <div className="flex-1">
            <div className="font-semibold">
              {pending.length === 1 ? "Une opération attend votre confirmation" : `${pending.length} opérations attendent votre confirmation`}
            </div>
            <div className="text-xs text-white/85">Touchez pour vérifier</div>
          </div>
          <ChevronRight className="h-5 w-5" />
        </Link>
      ) : (
        <div className="mt-4 flex items-center gap-3 rounded-2xl bg-low-soft p-4 text-low">
          <ShieldCheck className="h-6 w-6 shrink-0" />
          <div className="text-sm font-medium">Aucune opération à vérifier pour le moment.</div>
        </div>
      )}

      {push && push !== "on" && (
        <Link to="/reglages" className="mt-3 flex items-center gap-3 rounded-2xl border border-rule bg-sheet p-4">
          <BellRing className="h-5 w-5 text-accent" />
          <div className="flex-1 text-sm">
            <div className="font-medium">Activez les alertes d'urgence</div>
            <div className="text-xs text-muted">Soyez prévenu sur ce téléphone, même application fermée.</div>
          </div>
          <ChevronRight className="h-4 w-4 text-muted" />
        </Link>
      )}

      <Title action={<Link to="/operations" className="text-xs font-medium text-accent">Tout voir</Link>}>Dernières opérations</Title>
      <Card className="py-1">
        {ops === null ? <Loading /> : ops.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted">Aucune opération.</div>
        ) : (
          <ul className="divide-y divide-rule">{ops.map((o) => <OperationRow key={o.ref} op={o} />)}</ul>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ opérations */

const PAGE = 30;

export function OperationsPage() {
  const [items, setItems] = useState<Operation[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (offset: number) => {
    setBusy(true);
    api<{ total: number; items: Operation[] }>(`/client/transactions?limit=${PAGE}&offset=${offset}`)
      .then((r) => {
        setTotal(r.total);
        setItems((prev) => (offset === 0 ? r.items : [...prev, ...r.items]));
      })
      .finally(() => setBusy(false));
  };
  useEffect(() => load(0), []);

  return (
    <>
      <h1 className="px-1 text-xl font-bold">Mes opérations</h1>
      <p className="px-1 text-sm text-muted">{total == null ? "…" : `${total} opération${total > 1 ? "s" : ""}`}</p>
      <Card className="mt-4 py-1">
        {total === null ? <Loading /> : items.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted">Aucune opération.</div>
        ) : (
          <ul className="divide-y divide-rule">{items.map((o) => <OperationRow key={o.ref} op={o} />)}</ul>
        )}
      </Card>
      {total !== null && items.length < total && (
        <button disabled={busy} onClick={() => load(items.length)} className="mt-3 w-full rounded-xl border border-rule bg-sheet py-3 text-sm font-medium">
          {busy ? "Chargement…" : "Afficher plus"}
        </button>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ alertes */

export function AlertsPage({ alerts }: { alerts: ClientAlert[] }) {
  return (
    <>
      <h1 className="px-1 text-xl font-bold">Alertes de sécurité</h1>
      <p className="px-1 text-sm text-muted">Les opérations que votre banque vous demande de vérifier.</p>
      <Card className="mt-4 py-1">
        {alerts.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted">Aucune alerte.</div>
        ) : (
          <div className="divide-y divide-rule">{alerts.map((a) => <AlertRow key={a.ref} a={a} />)}</div>
        )}
      </Card>
    </>
  );
}

export function AlertDetail({ onAnswered }: { onAnswered: () => void }) {
  const { ref } = useParams();
  const [alert, setAlert] = useState<ClientAlert | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ClientAlert[]>("/client/alerts")
      .then((list) => {
        const a = list.find((x) => x.ref === ref);
        if (a) setAlert(a);
        else setError("Alerte introuvable.");
      })
      .catch((e) => setError(e.message));
  }, [ref]);

  async function answer(recognized: boolean) {
    setBusy(true);
    setError(null);
    try {
      const a = await api<ClientAlert>(`/client/alerts/${ref}/reponse`, {
        json: { recognized, comment: comment.trim() || null },
      });
      setAlert(a);
      onAnswered();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Envoi impossible.");
    } finally {
      setBusy(false);
    }
  }

  if (error && !alert) return <ErrorNote msg={error} />;
  if (!alert) return <Loading />;
  const op = alert.operation;
  const answered = alert.client_response;

  return (
    <>
      <Link to="/alertes" className="px-1 text-sm text-accent">‹ Alertes</Link>
      <h1 className="mt-2 px-1 text-xl font-bold">Opération à vérifier</h1>
      <p className="mt-1 px-1 text-sm leading-relaxed text-ink-3">{alert.message}</p>

      {op && (
        <Card className="mt-4">
          <div className="text-sm text-muted">{op.type}</div>
          <div className="mt-1 text-3xl font-bold tabular">{money(op.amount)}</div>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Date</dt>
            <dd>{dateTime(op.occurred_at)}</dd>
            {op.beneficiary && (
              <>
                <dt className="text-muted">Bénéficiaire</dt>
                <dd>Compte {op.beneficiary}</dd>
              </>
            )}
            <dt className="text-muted">Référence</dt>
            <dd className="font-mono text-xs leading-5">{op.ref}</dd>
          </dl>
        </Card>
      )}

      {answered ? (
        <div className={clsx("mt-4 flex items-start gap-3 rounded-2xl p-4", answered.recognized ? "bg-low-soft text-low" : "bg-stamp-soft text-stamp")}>
          {answered.recognized ? <CheckCircle2 className="h-6 w-6 shrink-0" /> : <XCircle className="h-6 w-6 shrink-0" />}
          <div className="text-sm">
            <div className="font-semibold">
              {answered.recognized ? "Vous avez confirmé cette opération." : "Vous avez signalé que ce n'était pas vous."}
            </div>
            <div className="mt-0.5">
              {answered.recognized
                ? "Merci. Aucune autre action n'est nécessaire."
                : "Un analyste de la banque traite votre dossier en priorité. Ne communiquez jamais vos codes à quiconque."}
            </div>
          </div>
        </div>
      ) : alert.closed ? (
        <div className="mt-4 rounded-2xl bg-paper p-4 text-sm text-muted">Ce dossier a été clos par la banque.</div>
      ) : (
        <>
          <Title>Est-ce bien vous ?</Title>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Commentaire facultatif (par exemple : « virement à mon frère »)"
            className="w-full rounded-xl border border-rule bg-sheet px-4 py-3 text-sm outline-none focus:border-accent"
          />
          {error && <div className="mt-2"><ErrorNote msg={error} /></div>}
          <div className="mt-3 grid gap-3">
            <button disabled={busy} onClick={() => answer(true)} className="flex items-center justify-center gap-2 rounded-xl bg-low py-4 font-semibold text-white disabled:opacity-60">
              <CheckCircle2 className="h-5 w-5" /> Oui, c'est bien moi
            </button>
            <button disabled={busy} onClick={() => answer(false)} className="flex items-center justify-center gap-2 rounded-xl bg-stamp py-4 font-semibold text-white disabled:opacity-60">
              <XCircle className="h-5 w-5" /> Non, ce n'est pas moi
            </button>
          </div>
        </>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ réglages */

const PUSH_TEXT: Record<PushState, string> = {
  on: "Activées sur cet appareil.",
  off: "Désactivées sur cet appareil.",
  denied: "Bloquées par le navigateur : autorisez les notifications pour ce site dans les réglages du téléphone.",
  unsupported:
    "Ce navigateur ne gère pas les notifications. Sur iPhone, ajoutez d'abord l'application à l'écran d'accueil (Partager → Sur l'écran d'accueil).",
};

export function SettingsPage() {
  const navigate = useNavigate();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    pushState().then(setState);
  }, []);

  async function enable() {
    setBusy(true);
    setNote(null);
    try {
      setState(await enablePush());
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Activation impossible.");
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    setNote(null);
    try {
      const r = await testPush();
      setNote(r.delivered > 0 ? "Alerte de test envoyée : elle doit apparaître dans quelques secondes." : "L'envoi a échoué.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="px-1 text-xl font-bold">Réglages</h1>

      <Title>Alertes d'urgence</Title>
      <Card>
        <div className="flex items-start gap-3">
          <BellRing className={clsx("mt-0.5 h-5 w-5 shrink-0", state === "on" ? "text-low" : "text-muted")} />
          <div className="text-sm">
            <div className="font-medium">Notifications sur ce téléphone</div>
            <div className="mt-0.5 text-muted">{state ? PUSH_TEXT[state] : "…"}</div>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Dès qu'une opération suspecte est détectée, vous recevez une alerte prioritaire qui reste affichée jusqu'à ce
          que vous la consultiez, même lorsque l'application est fermée.
        </p>
        <div className="mt-4 grid gap-2">
          {state !== "on" && state !== "unsupported" && (
            <button disabled={busy} onClick={enable} className="rounded-xl bg-accent py-3 text-sm font-semibold text-white disabled:opacity-60">
              Activer les alertes d'urgence
            </button>
          )}
          {state === "on" && (
            <button disabled={busy} onClick={test} className="rounded-xl border border-rule py-3 text-sm font-medium disabled:opacity-60">
              Envoyer une alerte de test
            </button>
          )}
        </div>
        {note && <p className="mt-3 text-sm text-ink-3">{note}</p>}
      </Card>

      <Title>Compte</Title>
      <Card>
        <button
          onClick={() => {
            setToken(null);
            navigate("/connexion", { replace: true });
          }}
          className="flex w-full items-center gap-3 text-sm font-medium text-stamp"
        >
          <LogOut className="h-5 w-5" /> Se déconnecter
        </button>
      </Card>
    </>
  );
}
