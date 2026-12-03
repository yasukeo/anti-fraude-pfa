import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtAmount, fmtCompact, fmtDay, fmtHour, fmtInt } from "../format";
import type { SeriesPoint } from "../types";

const AXIS = { fontSize: 11, fill: "#5b6b7f", fontFamily: "IBM Plex Mono, monospace" };

/**
 * « Pouls des flux » : volume d'opérations (aire) et opérations à risque élevé
 * (barres rouges, axe secondaire) sur la même échelle de temps.
 */
export function PulseChart({ data, bucketHours, height = 240 }: { data: SeriesPoint[]; bucketHours: number; height?: number }) {
  const fmtX = (iso: string) => (bucketHours >= 24 ? fmtDay(iso) : fmtHour(iso));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#e4eae6" vertical={false} />
        <XAxis dataKey="datetime" tickFormatter={fmtX} tick={AXIS} tickLine={false} axisLine={{ stroke: "#d3dbd6" }} minTickGap={28} />
        <YAxis yAxisId="tx" tick={AXIS} tickLine={false} axisLine={false} width={46} tickFormatter={(v: number) => fmtCompact(v)} />
        <YAxis yAxisId="risk" orientation="right" tick={{ ...AXIS, fill: "#c8102e" }} tickLine={false} axisLine={false} width={36} />
        <Tooltip
          labelFormatter={(l) => fmtX(String(l))}
          formatter={(v, name) => [fmtInt(Number(v)), String(name)]}
          contentStyle={{ fontSize: 12, borderRadius: 6, borderColor: "#d3dbd6" }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area yAxisId="tx" type="monotone" dataKey="transactions" name="Opérations" stroke="#2f6e62" fill="#dfece6" strokeWidth={1.4} isAnimationActive={false} />
        <Bar yAxisId="risk" dataKey="high_risk" name="À risque élevé" fill="#c8102e" barSize={bucketHours >= 24 ? 10 : 4} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function DailyFlowChart({ data, height = 220 }: { data: { date: string; out_amount: number; in_amount: number; high_risk: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#e4eae6" vertical={false} />
        <XAxis dataKey="date" tickFormatter={(d: string) => fmtDay(d)} tick={AXIS} tickLine={false} axisLine={{ stroke: "#d3dbd6" }} minTickGap={20} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => fmtCompact(v)} />
        <Tooltip formatter={(v, name) => [fmtAmount(Number(v)), String(name)]} labelFormatter={(l) => fmtDay(String(l))} contentStyle={{ fontSize: 12, borderRadius: 6 }} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="in_amount" name="Reçu" fill="#7fc4b0" isAnimationActive={false} />
        <Bar dataKey="out_amount" name="Émis" fill="#2a3b55" isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Contributions des variables (valeurs SHAP) : vers « suspect » à droite, « normal » à gauche. */
export function ContributionChart({ items }: { items: { label: string; contribution: number; value: number | null; display?: string | null }[] }) {
  const max = Math.max(0.01, ...items.map((i) => Math.abs(i.contribution)));
  return (
    <div className="space-y-1.5">
      {items.map((i) => {
        const w = (Math.abs(i.contribution) / max) * 50;
        const pos = i.contribution > 0;
        return (
          <div key={i.label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs">
            <span className="truncate text-ink" title={i.label}>
              {i.label}
              {(i.display ?? i.value) != null && <span className="ml-1 font-mono text-muted">: {i.display ?? i.value?.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</span>}
            </span>
            <span className="relative h-3.5 rounded-sm bg-paper">
              <span className="absolute inset-y-0 left-1/2 w-px bg-rule" />
              <span
                className={pos ? "absolute inset-y-0.5 rounded-sm bg-stamp/80" : "absolute inset-y-0.5 rounded-sm bg-low/80"}
                style={pos ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }}
              />
            </span>
          </div>
        );
      })}
      <p className="pt-1 text-[11px] text-muted">À droite : pousse vers « suspect » · à gauche : vers « normal » (contributions SHAP du modèle, en log-odds).</p>
    </div>
  );
}
