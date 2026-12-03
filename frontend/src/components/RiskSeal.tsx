import { useMemo } from "react";
import { LEVEL_COLORS, LEVEL_LABELS, levelOf } from "../format";

/**
 * Sceau de risque — élément signature de l'interface.
 *
 * Inspiré des rosaces guillochées de l'impression de sécurité (billets, chèques) :
 * des courbes concentriques ondulées se superposent. La couleur suit le niveau de
 * risque ; le nombre de lobes et de traits augmente avec le score : un sceau « calme »
 * pour une opération banale, une rosace dense et serrée pour une opération à risque.
 */
export default function RiskSeal({ score, size = 132, caption }: { score: number; size?: number; caption?: string }) {
  const level = levelOf(score);
  const color = LEVEL_COLORS[level];
  const paths = useMemo(() => {
    const c = 50;
    const lobes = 5 + Math.round((score / 100) * 9); // 5 -> 14 lobes
    const lines = 5 + Math.round((score / 100) * 5); // 5 -> 10 traits
    const out: { d: string; o: number }[] = [];
    for (let k = 0; k < lines; k++) {
      const base = 30 + k * (16 / lines);
      const amp = 2.2 + (score / 100) * 2.6;
      const phase = (k * Math.PI) / lines;
      let d = "";
      const steps = 220;
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * Math.PI * 2;
        const r = base + amp * Math.sin(lobes * t + phase) + 0.9 * Math.sin((lobes * 2 + 1) * t - phase);
        const x = c + r * Math.cos(t);
        const y = c + r * Math.sin(t);
        d += `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
      }
      out.push({ d: d + "Z", o: 0.35 + 0.55 * (k / Math.max(1, lines - 1)) });
    }
    return out;
  }, [score]);

  return (
    <figure className="inline-flex flex-col items-center" aria-label={`Score de risque ${Math.round(score)} sur 100, niveau ${LEVEL_LABELS[level]}`}>
      <svg width={size} height={size} viewBox="0 0 100 100" role="img">
        <circle cx="50" cy="50" r="49" fill="none" stroke={color} strokeOpacity="0.25" strokeWidth="0.6" />
        {paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            pathLength={1}
            className="seal-line"
            style={{ animationDelay: `${i * 55}ms` }}
            fill="none"
            stroke={color}
            strokeOpacity={p.o}
            strokeWidth="0.45"
          />
        ))}
        <circle cx="50" cy="50" r="22" fill="#fbfcfb" stroke={color} strokeWidth="0.8" />
        <text x="50" y="52.5" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontWeight="600" fontSize="15" fill={color}>
          {Math.round(score)}
        </text>
        <text x="50" y="62" textAnchor="middle" fontFamily="IBM Plex Mono, monospace" fontSize="4.6" fill="#5b6b7f" letterSpacing="0.6">
          / 100
        </text>
      </svg>
      <figcaption className="eyebrow mt-1" style={{ color }}>
        {caption ?? `Risque ${LEVEL_LABELS[level].toLowerCase()}`}
      </figcaption>
    </figure>
  );
}
