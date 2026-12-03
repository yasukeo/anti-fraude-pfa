import type { AlertStatus, Level } from "./types";

const amountFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat("fr-FR");
const compactFmt = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });
const dateFmt = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const dayFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" });
const hourFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit" });

export const fmtAmount = (x: number | null | undefined): string => (x == null ? "—" : amountFmt.format(x));
export const fmtInt = (x: number | null | undefined): string => (x == null ? "—" : intFmt.format(x));
export const fmtCompact = (x: number | null | undefined): string => (x == null ? "—" : compactFmt.format(x));
export const fmtPct = (x: number | null | undefined, digits = 1): string =>
  x == null ? "—" : `${(x * 100).toFixed(digits).replace(".", ",")} %`;
export const fmtScore = (x: number | null | undefined): string => (x == null ? "—" : Math.round(x).toString());
export const fmtNum = (x: number | null | undefined, digits = 2): string =>
  x == null ? "—" : x.toFixed(digits).replace(".", ",");

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dateFmt.format(d);
}
export function fmtDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : dayFmt.format(d);
}
export function fmtHour(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : hourFmt.format(d);
}

export const TYPE_LABELS: Record<string, string> = {
  CASH_IN: "Dépôt",
  CASH_OUT: "Retrait",
  DEBIT: "Débit",
  PAYMENT: "Paiement",
  TRANSFER: "Virement",
};

export const LEVEL_LABELS: Record<Level, string> = { low: "Faible", medium: "Modéré", high: "Élevé" };

export const STATUS_LABELS: Record<AlertStatus, string> = {
  new: "Nouvelle",
  in_progress: "En cours d'analyse",
  confirmed: "Confirmée après vérification",
  rejected: "Rejetée",
  closed: "Clôturée",
};

/** Transitions autorisées (miroir du workflow côté serveur). */
export const TRANSITIONS: Record<AlertStatus, { to: AlertStatus; label: string; needsComment?: boolean; tone: "primary" | "danger" | "neutral" }[]> = {
  new: [
    { to: "in_progress", label: "Prendre en charge", tone: "primary" },
    { to: "rejected", label: "Rejeter", needsComment: true, tone: "neutral" },
  ],
  in_progress: [
    { to: "confirmed", label: "Confirmer après vérification", needsComment: true, tone: "danger" },
    { to: "rejected", label: "Rejeter", needsComment: true, tone: "neutral" },
    { to: "new", label: "Remettre en file", tone: "neutral" },
  ],
  confirmed: [
    { to: "closed", label: "Clôturer", tone: "primary" },
    { to: "in_progress", label: "Rouvrir", tone: "neutral" },
  ],
  rejected: [
    { to: "closed", label: "Clôturer", tone: "primary" },
    { to: "in_progress", label: "Rouvrir", tone: "neutral" },
  ],
  closed: [{ to: "in_progress", label: "Rouvrir", tone: "neutral" }],
};

export const PATTERN_LABELS: Record<string, string> = {
  fan_in: "Concentration des transferts",
  fan_out: "Redistribution des fonds",
  gather_scatter: "Concentration puis redistribution rapide",
  cycle: "Transferts circulaires",
  chain: "Chaîne transactionnelle",
  repeated: "Interactions répétitives",
  activity_spike: "Augmentation inhabituelle de l'activité",
  rapid_succession: "Transferts successifs rapprochés",
  behavior_change: "Modification du comportement financier",
};

export function levelOf(score: number): Level {
  return score >= 70 ? "high" : score >= 40 ? "medium" : "low";
}

export const LEVEL_COLORS: Record<Level, string> = {
  low: "#4e8a73",
  medium: "#b8720b",
  high: "#c8102e",
};

/** Couleur continue d'un score 0-100 (graphes). */
export function riskColor(score: number | null | undefined): string {
  if (score == null || score <= 0) return "#9aa8b6";
  return LEVEL_COLORS[levelOf(score)];
}
