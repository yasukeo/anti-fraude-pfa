import { LEVEL_COLORS, LEVEL_LABELS, levelOf } from "../format";

const SOFT = { low: "#e7f6ee", medium: "#fef3e2", high: "#fdecec" } as const;

/**
 * Anneau de score de risque (design « Calm Ops ») : l'arc se trace à l'apparition,
 * la couleur et le libellé indiquent le niveau.
 */
export default function RiskSeal({ score, size = 112, caption }: { score: number; size?: number; caption?: string }) {
  const level = levelOf(score);
  const color = LEVEL_COLORS[level];
  const stroke = Math.max(6, size * 0.09);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, score)) / 100);
  return (
    <figure className="m-0 inline-flex flex-col items-center gap-3" aria-label={`Score de risque ${Math.round(score)} sur 100, niveau ${LEVEL_LABELS[level]}`}>
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={SOFT[level]} strokeWidth={stroke} />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            style={{ animation: "fg-ring 1.4s cubic-bezier(.22,1,.36,1) .15s both", ["--fg-c" as string]: `${c}` }}
          />
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">
          <div>
            <div className="font-display leading-none" style={{ color, fontSize: size * 0.29, fontWeight: 700 }}>{Math.round(score)}</div>
            <div className="mt-0.5 text-[11px] text-muted">sur 100</div>
          </div>
        </div>
      </div>
      <figcaption className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: SOFT[level], color }}>
        {caption ?? `Risque ${LEVEL_LABELS[level].toLowerCase()}`}
      </figcaption>
    </figure>
  );
}
