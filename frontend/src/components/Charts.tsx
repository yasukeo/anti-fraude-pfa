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

const AXIS = { fontSize: 11, fill: "#5d6679", fontFamily: "JetBrains Mono Variable, monospace" };
const GRID = "#eef0f4";
const TOOLTIP = {
  contentStyle: { fontSize: 12, borderRadius: 16, border: "1px solid #e6e8ee", boxShadow: "0 18px 36px -22px rgb(11 18 32 / 0.35)", padding: "8px 12px" },
  cursor: { fill: "#eef0ff", opacity: 0.6 },
};
const LEGEND = { fontSize: 12, color: "#344054", paddingTop: 6 };

/**
 * « Pouls des flux » : volume d'opérations (aire) et opérations à risque élevé
 * (barres rouges, axe secondaire) sur la même échelle de temps.
 */
export function PulseChart({ data, bucketHours, height = 240 }: { data: SeriesPoint[]; bucketHours: number; height?: number }) {
  const fmtX = (iso: string) => (bucketHours >= 24 ? fmtDay(iso) : fmtHour(iso));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id="fg-pulse" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.22} />
            <stop offset="100%" stopColor="#4f46e5" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="datetime" tickFormatter={fmtX} tick={AXIS} tickLine={false} axisLine={{ stroke: "#e6e8ee" }} minTickGap={28} />
        <YAxis yAxisId="tx" tick={AXIS} tickLine={false} axisLine={false} width={46} tickFormatter={(v: number) => fmtCompact(v)} />
        <YAxis yAxisId="risk" orientation="right" tick={{ ...AXIS, fill: "#c81e1e" }} tickLine={false} axisLine={false} width={36} />
        <Tooltip
          labelFormatter={(l) => fmtX(String(l))}
          formatter={(v, name) => [fmtInt(Number(v)), String(name)]}
          {...TOOLTIP}
        />
        <Legend wrapperStyle={LEGEND} iconType="circle" iconSize={8} />
        <Area yAxisId="tx" type="monotone" dataKey="transactions" name="Opérations" stroke="#4f46e5" fill="url(#fg-pulse)" strokeWidth={1.8} animationDuration={900} />
        <Bar yAxisId="risk" dataKey="high_risk" name="À risque élevé" fill="#c81e1e" radius={[4, 4, 4, 4]} barSize={bucketHours >= 24 ? 10 : 4} animationDuration={900} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function DailyFlowChart({ data, height = 220 }: { data: { date: string; out_amount: number; in_amount: number; high_risk: number }[]; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="date" tickFormatter={(d: string) => fmtDay(d)} tick={AXIS} tickLine={false} axisLine={{ stroke: "#e6e8ee" }} minTickGap={20} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => fmtCompact(v)} />
        <Tooltip formatter={(v, name) => [fmtAmount(Number(v)), String(name)]} labelFormatter={(l) => fmtDay(String(l))} {...TOOLTIP} />
        <Legend wrapperStyle={LEGEND} iconType="circle" iconSize={8} />
        <Bar dataKey="in_amount" name="Reçu" fill="#a5b4fc" radius={[8, 8, 4, 4]} maxBarSize={36} animationDuration={900} />
        <Bar dataKey="out_amount" name="Émis" fill="#4f46e5" radius={[8, 8, 4, 4]} maxBarSize={36} animationDuration={900} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Contributions des variables (valeurs SHAP) : vers « suspect » à droite, « normal » à gauche. */
export function ContributionChart({ items }: { items: { label: string; contribution: number; value: number | null; display?: string | null }[] }) {
  const max = Math.max(0.01, ...items.map((i) => Math.abs(i.contribution)));
  return (
    <div className="space-y-2">
      {items.map((i) => {
        const w = (Math.abs(i.contribution) / max) * 50;
        const pos = i.contribution > 0;
        return (
          <div key={i.label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 text-xs">
            <span className="truncate text-ink" title={i.label}>
              {i.label}
              {(i.display ?? i.value) != null && <span className="ml-1 font-mono text-muted">: {i.display ?? i.value?.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}</span>}
            </span>
            <span className="relative h-3 rounded-full bg-[#f1f2f6]">
              <span className="absolute inset-y-0 left-1/2 w-px bg-rule" />
              <span
                className={`fg-growx absolute inset-y-0 rounded-full ${pos ? "bg-stamp" : "bg-[#818cf8]"}`}
                style={pos ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%`, transformOrigin: "right" }}
              />
            </span>
          </div>
        );
      })}
      <p className="pt-1 text-[11px] text-muted">À droite : pousse vers « suspect » · à gauche : vers « normal » (contributions SHAP du modèle, en log-odds).</p>
    </div>
  );
}
