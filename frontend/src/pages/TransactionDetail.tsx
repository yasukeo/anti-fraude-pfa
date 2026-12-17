import { ChevronLeft, MessageSquareText, Network } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApi } from "../api";
import { useAuth } from "../auth";
import { ContributionChart } from "../components/Charts";
import { PatternCard, ReasonList, ScoreBreakdown } from "../components/Explain";
import RiskSeal from "../components/RiskSeal";
import { AccountLink, AlertLink, Button, Empty, ErrorBox, Loading, StatusBadge, TypeTag } from "../components/ui";
import { fmtAmount, fmtDate } from "../format";
import type { TxDetail } from "../types";


const CARD = "fg-rise rounded-[28px] border border-rule bg-sheet p-[26px]";
const delay = (s: number) => ({ animationDelay: `${s}s` });

function Money({ label, v }: { label: string; v: number | null }) {
  return (
    <div className="rounded-[18px] bg-paper px-3.5 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 whitespace-nowrap font-mono text-sm">{fmtAmount(v)}</p>
    </div>
  );
}

export default function TransactionDetail() {
  const { ref = "" } = useParams();
  const { can, overview } = useAuth();
  const navigate = useNavigate();
  const res = useApi<TxDetail>(`/transactions/${encodeURIComponent(ref)}`);
  if (res.error) return <ErrorBox message={res.error} onRetry={res.reload} />;
  if (!res.data) return <Loading />;
  const t = res.data;
  const a = t.assessment;

  return (
    <div className="flex flex-col gap-[22px]">
      <header className="fg-rise flex flex-col gap-3.5 px-1 pt-2">
        <Link to="/transactions" className="inline-flex w-fit items-center gap-1.5 text-[13px] font-semibold text-guilloche hover:text-accent-dark">
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.4} /> Transactions
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-[13px] text-muted">{t.tx_ref}</span>
              <TypeTag type={t.type} />
              {t.is_fraud != null && (
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${t.is_fraud ? "bg-stamp-soft text-stamp" : "bg-low-soft text-low"}`} title="Étiquette du jeu de données (isFraud)">
                  {t.is_fraud ? "étiquetée fraude" : "étiquetée normale"}
                </span>
              )}
            </div>
            <h1 className="mt-1.5 font-display text-[40px] leading-tight tabular">{fmtAmount(t.amount)}</h1>
            <p className="mt-1.5 text-[15px] text-muted">
              Le {fmtDate(t.occurred_at)} (pas {t.step}) · de <AccountLink id={t.origin} /> vers <AccountLink id={t.dest} />
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link to={`/graphe?tx=${encodeURIComponent(t.tx_ref)}`}><Button><Network className="h-4 w-4" /> Voir le graphe</Button></Link>
            {can("assistant:use") && (
              <Button tone="ghost" onClick={() => navigate(`/assistant?tx=${t.tx_ref}`)}>
                <MessageSquareText className="h-4 w-4" /> Demander pourquoi
              </Button>
            )}
          </div>
        </div>
      </header>

      <section className="grid items-start gap-5 xl:grid-cols-3">
        <div className="flex flex-col gap-5">
          <article className={`${CARD} flex flex-col gap-[22px]`} style={delay(0.06)}>
            {a ? (
              <>
                <div className="flex items-center gap-5">
                  <RiskSeal score={a.risk_score} />
                  <p className="text-[13px] leading-relaxed text-muted">Indice de priorité d'investigation, pas une probabilité de fraude.</p>
                </div>
                <ScoreBreakdown a={a} threshold={overview?.model?.threshold} />
              </>
            ) : (
              <Empty title="Opération non analysée" hint="Lancez une analyse pour obtenir son score." />
            )}
          </article>
          <article className={CARD} style={delay(0.12)}>
            <h2 className="mb-4 font-display text-xl">Soldes</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <Money label="Émetteur avant" v={t.oldbalance_org} />
              <Money label="Émetteur après" v={t.newbalance_orig} />
              <Money label="Bénéficiaire avant" v={t.oldbalance_dest} />
              <Money label="Bénéficiaire après" v={t.newbalance_dest} />
            </div>
            <p className="mt-3 text-xs text-muted">Règle PaySim (isFlaggedFraud) : {t.is_flagged_fraud ? "déclenchée" : "non déclenchée"}.</p>
          </article>
        </div>

        <div className="flex min-w-0 flex-col gap-5 xl:col-span-2">
          <article className={CARD} style={delay(0.12)}>
            <h2 className="mb-4 font-display text-xl">Pourquoi cette opération est-elle signalée ?</h2>
            <ReasonList reasons={a?.reasons ?? []} />
          </article>
          {a?.contributions && a.contributions.length > 0 && (
            <article className={CARD} style={delay(0.18)}>
              <h2 className="mb-4 font-display text-xl">Contribution des variables au score du modèle</h2>
              <ContributionChart items={a.contributions} />
            </article>
          )}
          <section className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
            <article className={CARD} style={delay(0.24)}>
              <h2 className="mb-4 font-display text-xl">Comptes</h2>
              <div className="flex flex-col gap-2.5">
                {[t.origin_account, t.dest_account].map((acc, i) =>
                  acc ? (
                    <Link key={acc.id} to={`/comptes/${encodeURIComponent(acc.id)}`} className="rounded-[18px] bg-[#fafbfc] px-4 py-3 text-ink transition-colors hover:bg-mint hover:text-ink">
                      <p className="text-xs text-muted">{i === 0 ? "Émetteur" : "Bénéficiaire"} · {acc.kind === "merchant" ? "marchand" : acc.holder_name}</p>
                      <p className="mt-0.5 font-mono text-sm">{acc.id}</p>
                      {acc.email && <p className="mt-0.5 font-mono text-xs text-muted">{acc.email} · {acc.phone}</p>}
                    </Link>
                  ) : null,
                )}
              </div>
            </article>
            <article className={CARD} style={delay(0.3)}>
              <h2 className="mb-4 font-display text-xl">Alertes associées</h2>
              {t.alerts.length === 0 ? (
                <p className="text-sm text-muted">Aucune alerte ne référence cette opération.</p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {t.alerts.map((al) => (
                    <div key={al.alert_ref} className="flex items-center justify-between gap-3 rounded-[18px] bg-[#fafbfc] px-4 py-3">
                      <div className="min-w-0">
                        <AlertLink id={al.alert_ref} />
                        <p className="truncate text-xs text-muted">{al.title}</p>
                      </div>
                      <StatusBadge status={al.status as never} />
                    </div>
                  ))}
                </div>
              )}
            </article>
          </section>
          <article className={CARD} style={delay(0.36)}>
            <h2 className="mb-4 font-display text-xl">Motifs impliquant cette opération</h2>
            {t.patterns.length === 0 ? (
              <p className="text-sm text-muted">Aucun motif relationnel ou temporel détecté.</p>
            ) : (
              <div className="flex flex-col gap-2.5">{t.patterns.map((p, i) => <PatternCard key={p.id} p={p} i={i} />)}</div>
            )}
          </article>
        </div>
      </section>
    </div>
  );
}
