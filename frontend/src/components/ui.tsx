import clsx from "clsx";
import { Search } from "lucide-react";
import { motion } from "motion/react";
import { useId } from "react";
import { Link } from "react-router-dom";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { LEVEL_LABELS, STATUS_LABELS, TYPE_LABELS, fmtScore, levelOf } from "../format";
import type { AlertStatus, Level } from "../types";

/* ----------------------------------------------------------------- mise en page */
export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="fg-rise mb-6 flex flex-wrap items-end justify-between gap-4 px-1 pt-2">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-sm text-muted">{eyebrow}</p>}
        <h1 className="font-display text-[2.25rem] leading-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-2 max-w-3xl text-[15px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({ title, action, children, className, bodyClass }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx("rounded-[28px] border border-rule bg-sheet", className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-1 pt-6">
          {title && <h2 className="font-display text-xl text-ink">{title}</h2>}
          {action}
        </div>
      )}
      <div className={clsx("p-6", bodyClass)}>{children}</div>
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
        "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        size === "sm" ? "h-9 px-4 text-[13px]" : "h-[46px] px-5 text-sm",
        tone === "primary" && "bg-guilloche text-white shadow-[0_10px_22px_-12px_rgb(79_70_229/0.8)] hover:bg-guilloche-2",
        tone === "danger" && "bg-stamp text-white hover:bg-[#a51818]",
        tone === "neutral" && "border border-rule bg-sheet text-ink hover:bg-paper",
        tone === "ghost" && "bg-mint text-accent-dark hover:bg-[#e0e3ff]",
        className,
      )}
    />
  );
}

const field = "rounded-2xl border border-rule bg-white px-4 py-2.5 text-sm text-ink transition-shadow placeholder:text-muted/80 focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15";
/** Pleine largeur par défaut, sauf si une largeur explicite (w-…) est fournie. */
const width = (cls?: string) => (cls && /(^|\s)w-/.test(cls) ? "" : "w-full");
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
      <span className="mb-1.5 block text-[13px] font-medium text-ink-3">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-muted">{hint}</span>}
    </label>
  );
}

/* --------------------------------------------------------- barres de filtres */
export const pillField =
  "h-10 rounded-full border border-rule bg-white px-3.5 text-[13px] text-ink transition-shadow focus:border-guilloche focus:outline-none focus:ring-4 focus:ring-guilloche/15 disabled:opacity-50";

/** Liste déroulante en pastille, précédée de son libellé. */
export function PillSelect({ label, className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-ink-3">
      {label}
      <select {...props} className={clsx(pillField, className)}>{children}</select>
    </label>
  );
}

/** Champ de saisie en pastille avec libellé intégré. */
export function PillInput({ label, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-ink-3">
      {label}
      <input {...props} className={clsx(pillField, className)} />
    </label>
  );
}

/** Recherche arrondie avec icône (à placer dans un <form>). */
export function SearchPill({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span className={clsx("flex h-[46px] min-w-[260px] items-center gap-2 rounded-full border border-rule bg-white px-4 transition-shadow focus-within:border-guilloche focus-within:ring-4 focus-within:ring-guilloche/15", className)}>
      <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <input type="search" {...props} className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/80" />
    </span>
  );
}

/** Carte de chiffre clé (valeur + étiquette colorée). */
export function StatCard({ label, value, tag, tagCls = "bg-[#f1f2f6] text-ink-3", i = 0 }: { label: string; value: ReactNode; tag?: ReactNode; tagCls?: string; i?: number }) {
  return (
    <div className="fg-rise rounded-[24px] border border-rule bg-sheet px-5 py-[18px]" style={{ animationDelay: `${0.06 + i * 0.05}s` }}>
      <p className="text-[13px] text-muted">{label}</p>
      <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
        <span className="font-display text-[30px] leading-none tabular">{value}</span>
        {tag != null && <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-semibold", tagCls)}>{tag}</span>}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-full bg-[#eceef3] p-[5px]" role="group">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          className={clsx("relative h-9 rounded-full px-4 text-[13px] font-semibold transition-colors", value === o.key ? "text-ink" : "text-muted hover:text-ink")}
        >
          {value === o.key && (
            <motion.span layoutId={`seg-${id}`} className="absolute inset-0 rounded-full bg-white shadow-[0_2px_8px_rgb(11_18_32/0.10)]" transition={{ type: "spring", stiffness: 420, damping: 34 }} />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { key: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="mb-4 flex gap-1 border-b border-rule-2" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={value === t.key}
          onClick={() => onChange(t.key)}
          className={clsx("relative px-3 pb-2.5 pt-2 text-sm transition-colors", value === t.key ? "font-semibold text-ink" : "text-muted hover:text-ink")}
        >
          {t.label}
          {t.count != null && <span className="ml-1.5 rounded-full bg-paper px-1.5 py-0.5 font-mono text-[11px] text-muted">{t.count}</span>}
          {value === t.key && <motion.span layoutId={`tab-${id}`} className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-guilloche" />}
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
  return <span className={clsx("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold", levelStyle[level])}>{LEVEL_LABELS[level]}</span>;
}

const statusStyle: Record<AlertStatus, string> = {
  new: "bg-stamp-soft text-stamp",
  in_progress: "bg-ochre-soft text-ochre",
  confirmed: "bg-ink text-white",
  rejected: "bg-[#f1f2f6] text-ink-3",
  closed: "bg-[#f1f2f6] text-muted",
};
export function StatusBadge({ status }: { status: AlertStatus }) {
  return <span className={clsx("inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold", statusStyle[status])}>{STATUS_LABELS[status]}</span>;
}

export function TypeTag({ type }: { type: string }) {
  return <span className="rounded-full bg-[#f1f2f6] px-2.5 py-1 text-xs font-medium text-ink-3">{TYPE_LABELS[type] ?? type}</span>;
}

/** Score compact pour les tableaux : valeur + barre proportionnelle. */
export function ScoreCell({ score }: { score: number | null | undefined }) {
  if (score == null) return <span className="text-muted">—</span>;
  const lvl = levelOf(score);
  const color = lvl === "high" ? "bg-stamp" : lvl === "medium" ? "bg-ochre" : "bg-low";
  return (
    <span className="inline-flex items-center gap-2">
      <span className="w-7 text-right font-mono text-xs tabular">{fmtScore(score)}</span>
      <span className="h-2 w-14 overflow-hidden rounded-full bg-[#f1f2f6]">
        <span className={clsx("block h-2 rounded-full", color)} style={{ width: `${Math.max(3, Math.min(100, score))}%` }} />
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------- références */
export function TxLink({ id }: { id: string }) {
  return <Link to={`/transactions/${encodeURIComponent(id)}`} className="whitespace-nowrap font-mono text-[12.5px] text-guilloche hover:text-accent-dark">{id}</Link>;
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
    <div className="flex items-start justify-between gap-3 rounded-[20px] bg-stamp-soft px-5 py-3.5 text-sm text-stamp" role="alert">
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
    <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-[13px] text-muted">
      <span className="tabular">
        {total === 0 ? "0 résultat" : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} sur ${total.toLocaleString("fr-FR")}`}
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Précédent</Button>
        <span className="px-1 font-mono tabular">{page} / {pages}</span>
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
          <tr>
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap bg-paper px-3 py-3 text-[12.5px] font-semibold text-ink-3 first:rounded-l-2xl last:rounded-r-2xl">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="font-cond [&_td]:px-3 [&_td]:py-2.5 [&_tr]:border-b [&_tr]:border-rule-2 [&_tr]:transition-colors [&_tr:hover]:bg-[#fafbfc]">{children}</tbody>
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
      <span className="col-span-2 h-2 overflow-hidden rounded-full bg-[#f1f2f6]">
        <motion.span
          className={clsx("block h-2 rounded-full", color)}
          initial={{ width: 0 }}
          animate={{ width: `${max ? Math.max(1.5, (value / max) * 100) : 0}%` }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </span>
    </div>
  );
}
