"""Structures communes aux détecteurs de motifs (graphes et analyse temporelle)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

PATTERN_LABELS: dict[str, str] = {
    # Analyse des graphes transactionnels (section 6.4)
    "fan_in": "Concentration des transferts",
    "fan_out": "Redistribution des fonds",
    "gather_scatter": "Concentration puis redistribution rapide",
    "cycle": "Transferts circulaires",
    "chain": "Chaîne transactionnelle",
    "repeated": "Interactions répétitives",
    # Analyse temporelle (section 7.4)
    "activity_spike": "Augmentation inhabituelle de l'activité",
    "rapid_succession": "Transferts successifs rapprochés",
    "behavior_change": "Modification du comportement financier",
}

PATTERN_CATEGORY: dict[str, str] = {
    "fan_in": "graph", "fan_out": "graph", "gather_scatter": "graph", "cycle": "graph",
    "chain": "graph", "repeated": "graph",
    "activity_spike": "temporal", "rapid_succession": "temporal", "behavior_change": "temporal",
}


@dataclass
class Detection:
    pattern_type: str
    main_account: str
    accounts: list[str]
    tx_ids: list[int]
    step_start: int
    step_end: int
    total_amount: float
    severity: float
    description: str
    details: dict = field(default_factory=dict)

    @property
    def category(self) -> str:
        return PATTERN_CATEGORY[self.pattern_type]

    @property
    def label(self) -> str:
        return PATTERN_LABELS[self.pattern_type]

    def signature(self) -> str:
        """Identifiant stable (évite les doublons entre deux analyses)."""
        return f"{self.pattern_type}:{min(self.tx_ids)}:{max(self.tx_ids)}:{len(self.tx_ids)}"

    def to_dict(self) -> dict:
        d = asdict(self)
        d["category"] = self.category
        d["label"] = self.label
        return d


NNBSP = "\u00a0"  # espace insécable (séparateur de milliers en français)


def fmt_amount(x: float) -> str:
    """12345.6 -> « 12 345,60 » (format français)."""
    return f"{x:,.2f}".replace(",", NNBSP).replace(".", ",")


def fmt_num(x: float, digits: int = 1) -> str:
    """1.25 -> « 1,3 » (format français)."""
    return f"{x:,.{digits}f}".replace(",", NNBSP).replace(".", ",")


def clip01(x: float) -> float:
    return float(max(0.0, min(1.0, x)))
