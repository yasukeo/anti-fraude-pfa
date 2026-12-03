import clsx from "clsx";
import { Link } from "react-router-dom";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { LEVEL_LABELS, STATUS_LABELS, TYPE_LABELS, fmtScore, levelOf } from "../format";
import type { AlertStatus, Level } from "../types";

/* ----------------------------------------------------------------- mise en page */
export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-1 text-guilloche">{eyebrow}</p>}
        <h1 className="font-display text-[1.65rem] leading-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ title, action, children, className, bodyClass }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx("rounded-md border border-rule bg-sheet", className)}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-rule-2 px-4 py-2.5">
          {title && <h2 className="eyebrow text-ink-3">{title}</h2>}
          {action}
        </div>
      )}
      <div className={clsx("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

/* --------------------------------------------------------------------- contrôles */
type Tone = "primary" | "danger" | "neutral" | "ghost";
export function Button({ tone = "neutral", size = "md", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; size?: "sm" | "md" }) {
  return (
    <button
      {...props}
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-[5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3.5 py-2 text-sm",
        tone === "primary" && "bg-guilloche text-white hover:bg-guilloche-2",
        tone === "danger" && "bg-stamp text-white hover:bg-[#a50d26]",
        tone === "neutral" && "border border-rule bg-sheet text-ink hover:border-ink-3",
        tone === "ghost" && "text-guilloche hover:bg-mint",
        className,
      )}
    />
  );
}

const field = "rounded-[5px] border border-rule bg-white px-2.5 py-1.5 text-sm text-ink placeholder:text-muted/70 focus:border-guilloche focus:outline-none";
/** Pleine largeur par défaut, sauf si une largeur explicite (w-…) est fournie. */
const width = (cls?: string) => (cls && /(^|s)w-/.test(cls) ? "" : "w-full");
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={clsx(field, width(props.className), props.className)} />;
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={clsx(field, width(props.className), "pr-7", props.className)} />;
}
export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={clsx(field, width(props.className), "min-h-[84px]", props.className)} />;
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-xs">
      <span className="mb-1 block font-medium text-ink-3">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-muted">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-[5px] border border-rule bg-sheet p-0.5" role="group">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          className={clsx(
            "rounded-[4px] px-2.5 py-1 text-xs font-medium",
            value === o.key ? "bg-ink text-white" : "text-ink-3 hover:bg-paper",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { key: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="mb-4 flex gap-1 border-b border-rule" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={clsx(
            "-mb-px border-b-2 px-3 py-2 text-sm",
            value === t.key ? "border-guilloche font-semibold text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
          {t.count != null && <span className="ml-1.5 font-mono text-xs text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ badges */
const levelStyle: Record<Level, string> = {
  low: "bg-low-soft text-low",
  medium: "bg-ochre-soft text-ochre",
  high: "bg-stamp-soft text-stamp",
};
export function LevelBadge({ level }: { level: Level }) {
  return <span className={clsx("inline-flex items-center rounded-[3px] px-1.5 py-0.5 text-[11px] font-semibold", levelStyle[level])}>{LEVEL_LABELS[level]}</span>;
}

const statusStyle: Record<AlertStatus, string> = {
  new: "border-stamp/40 text-stamp",
  in_progress: "border-ochre/50 text-ochre",
  confirmed: "border-ink bg-ink text-white",
  rejected: "border-rule text-muted",
  closed: "border-rule bg-paper text-muted",
};
export function StatusBadge({ status }: { status: AlertStatus }) {
  return <span className={clsx("inline-flex whitespace-nowrap rounded-[3px] border px-1.5 py-0.5 text-[11px] font-medium", statusStyle[status])}>{STATUS_LABELS[status]}</span>;
}

export function TypeTag({ type }: { type: string }) {
  return <span className="font-cond text-xs font-medium uppercase tracking-wide text-ink-3">{TYPE_LABELS[type] ?? type}</span>;
}

/** Score compact pour les tableaux : valeur + barre proportionnelle. */
export function ScoreCell({ score }: { score: number | null | undefined }) {
  if (score == null) return <span className="text-muted">—</span>;
  const lvl = levelOf(score);
  const color = lvl === "high" ? "bg-stamp" : lvl === "medium" ? "bg-ochre" : "bg-low";
  return (
    <span className="inline-flex items-center gap-2">
      <span className="w-7 text-right font-mono text-xs tabular">{fmtScore(score)}</span>
      <span className="h-1.5 w-14 rounded-full bg-rule-2">
        <span className={clsx("block h-1.5 rounded-full", color)} style={{ width: `${Math.max(3, Math.min(100, score))}%` }} />
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------- références */
export function TxLink({ id }: { id: string }) {
  return <Link to={`/transactions/${encodeURIComponent(id)}`} className="whitespace-nowrap font-mono text-[12.5px] text-guilloche hover:underline">{id}</Link>;
}
export function AlertLink({ id }: { id: string }) {
  return <Link to={`/alertes/${encodeURIComponent(id)}`} className="whitespace-nowrap font-mono text-[12.5px] text-guilloche hover:underline">{id}</Link>;
}
export function AccountLink({ id }: { id: string }) {
  return <Link to={`/comptes/${encodeURIComponent(id)}`} className="whitespace-nowrap font-mono text-[12.5px] text-ink hover:text-guilloche hover:underline">{id}</Link>;
}

/* --------------------------------------------------------------------- états */
export function Loading({ label = "Chargement…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-10 text-sm text-muted" role="status">
      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-rule border-t-guilloche" />
      {label}
    </div>
  );
}
export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-stamp/30 bg-stamp-soft px-4 py-3 text-sm text-stamp" role="alert">
      <span>{message}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>Réessayer</Button>}
    </div>
  );
}
export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="py-10 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-md text-sm text-muted">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between border-t border-rule-2 px-4 py-2 text-xs text-muted">
      <span className="tabular">
        {total === 0 ? "0 résultat" : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} sur ${total.toLocaleString("fr-FR")}`}
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Précédent</Button>
        <span className="px-2 font-mono tabular">{page} / {pages}</span>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Suivant</Button>
      </div>
    </div>
  );
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-5 gap-y-1.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 break-words text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Table dense : en-têtes en capitales étroites, lignes séparées par des filets. */
export function Table({ head, children, dense = true }: { head: ReactNode[]; children: ReactNode; dense?: boolean }) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className={clsx("w-full border-collapse text-left", dense ? "text-[13px]" : "text-sm")}>
        <thead>
          <tr className="border-b border-rule">
            {head.map((h, i) => (
              <th key={i} className="eyebrow whitespace-nowrap px-2.5 py-2 font-semibold text-muted">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="font-cond [&_td]:px-2.5 [&_td]:py-1.5 [&_tr]:border-b [&_tr]:border-rule-2 [&_tr:hover]:bg-paper/70">{children}</tbody>
      </table>
    </div>
  );
}

/** Barre horizontale proportionnelle (répartition). */
export function BarRow({ label, value, max, color = "bg-guilloche", right }: { label: ReactNode; value: number; max: number; color?: string; right?: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1 text-sm">
      <span className="truncate text-ink">{label}</span>
      <span className="font-mono text-xs tabular text-ink-3">{right ?? value.toLocaleString("fr-FR")}</span>
      <span className="col-span-2 h-1.5 rounded-full bg-rule-2">
        <span className={clsx("block h-1.5 rounded-full", color)} style={{ width: `${max ? Math.max(1.5, (value / max) * 100) : 0}%` }} />
      </span>
    </div>
  );
}
