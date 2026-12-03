"""Générateur de transactions synthétiques au format PaySim.

Pourquoi un générateur ?
------------------------
PaySim est le jeu de données de référence suggéré par le cahier des charges, mais sa
structure relationnelle est très pauvre : presque chaque compte émetteur n'apparaît
qu'une seule fois, si bien que les cycles, chaînes et redistributions y sont quasi
absents. Pour développer, tester et démontrer les modules d'analyse de graphes et
d'analyse temporelle (sections 6, 7 et 10.3 du cahier des charges), ce module produit
des données **au même format que PaySim** dans lesquelles on injecte, de façon
contrôlée, les comportements suspects décrits dans le cahier des charges.

Le générateur produit aussi une **vérité terrain** (liste des scénarios injectés) qui
permet de mesurer objectivement la capacité de détection des motifs. Cette vérité
terrain n'est jamais utilisée comme variable d'entrée des modèles.

Comportements simulés
---------------------
* Activité normale : paiements marchands, dépôts/retraits via des agents, virements
  vers des contacts habituels, avec une saisonnalité horaire (jour > nuit).
* Pièges légitimes (faux positifs potentiels) : petites entreprises recevant de nombreux
  virements (concentration légitime) et employeurs versant des salaires
  (redistribution légitime).
* Scénarios frauduleux (isFraud = 1) :
    - account_takeover  : vidage du compte puis retrait (schéma PaySim) ;
    - fan_in            : concentration de virements vers un collecteur (structuration) ;
    - fan_out           : redistribution rapide d'un montant reçu ;
    - gather_scatter    : concentration puis redistribution rapide ;
    - cycle             : transferts circulaires revenant au compte d'origine ;
    - chain             : chaîne de transferts successifs (layering) puis retrait ;
    - repeated          : interactions répétitives inhabituelles entre deux comptes ;
    - burst             : hausse soudaine d'activité vers de nouveaux bénéficiaires.
"""

from __future__ import annotations

import heapq
import json
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from app.services.data.schema import PAYSIM_FLAG_THRESHOLD

# Profil horaire de l'activité légitime (heure 0 -> 23).
HOUR_PROFILE = np.array(
    [0.15, 0.10, 0.08, 0.08, 0.10, 0.20, 0.45, 0.80, 1.10, 1.30, 1.35, 1.35,
     1.30, 1.30, 1.30, 1.30, 1.35, 1.40, 1.35, 1.20, 1.00, 0.75, 0.50, 0.30]
)
HOUR_PROFILE = HOUR_PROFILE / HOUR_PROFILE.sum()

LEGIT_TYPES = np.array(["PAYMENT", "CASH_OUT", "CASH_IN", "TRANSFER", "DEBIT"])
LEGIT_TYPE_PROBS = np.array([0.40, 0.24, 0.20, 0.13, 0.03])


@dataclass
class SyntheticConfig:
    n_customers: int = 3000
    n_merchants: int = 400
    n_agents: int = 40
    n_businesses: int = 15
    n_employers: int = 8
    days: int = 30
    seed: int = 42
    # Nombre de scénarios frauduleux injectés, par type.
    n_account_takeover: int = 140
    n_fan_in: int = 25
    n_fan_out: int = 25
    n_gather_scatter: int = 15
    n_cycle: int = 20
    n_chain: int = 20
    n_repeated: int = 15
    n_burst: int = 25

    @property
    def n_steps(self) -> int:
        return self.days * 24


# Spécification de montant :
#   float               -> montant absolu
#   ("ALL",)            -> tout le solde de l'émetteur
#   ("FRAC_BAL", f)     -> fraction f du solde de l'émetteur
#   ("PREV", f)         -> f x montant de l'événement précédent du même scénario
AmountSpec = float | tuple


class _EventQueue:
    """File d'événements ordonnée par (step, priorité)."""

    def __init__(self) -> None:
        self._heap: list[tuple] = []
        self._counter = 0

    def push(self, step: int, prio: float, typ: str, orig: str, dest: str,
             amount: AmountSpec, is_fraud: int, pattern_id: int | None) -> None:
        self._counter += 1
        heapq.heappush(self._heap, (step, prio, self._counter, typ, orig, dest, amount,
                                    is_fraud, pattern_id))

    def __len__(self) -> int:
        return len(self._heap)

    def drain(self):
        while self._heap:
            yield heapq.heappop(self._heap)


def _unique_ids(rng: np.random.Generator, prefix: str, n: int, taken: set[str]) -> list[str]:
    out: list[str] = []
    while len(out) < n:
        cand = f"{prefix}{rng.integers(100_000_000, 2_000_000_000)}"
        if cand not in taken:
            taken.add(cand)
            out.append(cand)
    return out


class SyntheticGenerator:
    def __init__(self, cfg: SyntheticConfig) -> None:
        self.cfg = cfg
        self.rng = np.random.default_rng(cfg.seed)
        self.queue = _EventQueue()
        self.patterns: list[dict] = []
        taken: set[str] = set()
        rng = self.rng
        self.customers = _unique_ids(rng, "C", cfg.n_customers, taken)
        self.agents = _unique_ids(rng, "C", cfg.n_agents, taken)
        self.merchants = _unique_ids(rng, "M", cfg.n_merchants, taken)
        self.businesses = _unique_ids(rng, "C", cfg.n_businesses, taken)
        self.employers = _unique_ids(rng, "C", cfg.n_employers, taken)
        self.taken = taken
        n = cfg.n_customers
        self.balance0 = np.round(rng.lognormal(np.log(15_000), 1.1, n), 2)
        self.rate = np.clip(rng.lognormal(np.log(0.9), 0.5, n), 0.1, 6.0)
        self.scale = np.clip(rng.lognormal(np.log(700), 0.8, n), 30, 20_000)
        self.type_probs = rng.dirichlet(LEGIT_TYPE_PROBS * 60, n)
        self.contacts = [
            list(rng.choice(n, size=rng.integers(1, 6), replace=False)) for _ in range(n)
        ]
        self.fav_merchants = [
            list(rng.choice(cfg.n_merchants, size=rng.integers(3, 9), replace=False))
            for _ in range(n)
        ]
        # Comptes réservés aux rôles frauduleux "complices" (mules, collecteurs...).
        self._used: set[int] = set()

    # ------------------------------------------------------------------ utilitaires
    def _pick_customers(self, k: int, rich: bool = False) -> list[int]:
        """Sélectionne k clients distincts non encore impliqués dans un scénario."""
        rng = self.rng
        pool = np.arange(self.cfg.n_customers)
        if rich:
            pool = pool[self.balance0 >= np.median(self.balance0)]
        out: list[int] = []
        attempts = 0
        while len(out) < k and attempts < 100_000:
            attempts += 1
            c = int(rng.choice(pool))
            if c not in self._used and c not in out:
                out.append(c)
        self._used.update(out)
        return out

    def _fraud_step(self, margin_after: int = 72) -> int:
        """Pas de départ d'un scénario : laisse un historique avant et de la marge après."""
        return int(self.rng.integers(48, self.cfg.n_steps - margin_after))

    def _fraud_prio(self) -> float:
        return float(self.rng.random())

    def _new_pattern(self, ptype: str, accounts: list[str]) -> int:
        pid = len(self.patterns) + 1
        self.patterns.append({"pattern_id": pid, "pattern_type": ptype,
                              "accounts": accounts, "transaction_ids": []})
        return pid

    def _agent(self) -> str:
        return self.agents[int(self.rng.integers(len(self.agents)))]

    # ---------------------------------------------------------- activité légitime
    def _legit_activity(self) -> None:
        cfg, rng = self.cfg, self.rng
        for c in range(cfg.n_customers):
            n_ev = rng.poisson(self.rate[c] * cfg.days)
            if n_ev == 0:
                continue
            days = rng.integers(0, cfg.days, n_ev)
            hours = rng.choice(24, n_ev, p=HOUR_PROFILE)
            steps = days * 24 + hours + 1
            types = rng.choice(LEGIT_TYPES, n_ev, p=self.type_probs[c])
            noise = rng.lognormal(0, 0.6, n_ev)
            orig = self.customers[c]
            for step, typ, z in zip(steps, types, noise):
                s = self.scale[c]
                if typ == "PAYMENT":
                    dest = self.merchants[int(rng.choice(self.fav_merchants[c]))]
                    amount = s * z * 0.35
                elif typ == "TRANSFER":
                    u = rng.random()
                    if u < 0.12:
                        dest = self.businesses[int(rng.integers(len(self.businesses)))]
                    elif u < 0.85:
                        dest = self.customers[int(rng.choice(self.contacts[c]))]
                    else:
                        dest = self.customers[int(rng.integers(cfg.n_customers))]
                    if dest == orig:
                        continue
                    amount = s * z * 1.8
                elif typ == "CASH_OUT":
                    dest, amount = self._agent(), s * z * 1.4
                elif typ == "CASH_IN":
                    dest, amount = self._agent(), s * z * 2.6
                else:  # DEBIT
                    dest, amount = self._agent(), s * z * 0.4
                self.queue.push(int(step), float(rng.random()), str(typ), orig, dest,
                                round(float(amount), 2), 0, None)

    def _legit_hard_negatives(self) -> None:
        """Structures légitimes ressemblant à des motifs suspects."""
        cfg, rng = self.cfg, self.rng
        # Employeurs : versement des salaires (redistribution légitime) en fin de mois.
        for emp in self.employers:
            employees = rng.choice(cfg.n_customers, size=rng.integers(10, 35), replace=False)
            pay_day = int(rng.integers(max(0, cfg.days - 6), cfg.days))
            base_step = pay_day * 24 + int(rng.integers(8, 11)) + 1
            for e in employees:
                step = base_step + int(rng.integers(0, 3))
                amount = round(float(rng.uniform(3_000, 12_000)), 2)
                self.queue.push(step, float(rng.random()), "TRANSFER", emp,
                                self.customers[int(e)], amount, 0, None)
            # Rentrées d'argent régulières de l'employeur (encaissements clients).
            for d in range(0, cfg.days, 3):
                self.queue.push(d * 24 + 10, float(rng.random()), "CASH_IN", emp,
                                self._agent(), round(float(rng.uniform(20_000, 90_000)), 2),
                                0, None)
        # Petites entreprises : retraits réguliers de la recette (concentration légitime).
        for biz in self.businesses:
            for d in range(1, cfg.days, 2):
                self.queue.push(d * 24 + 19, float(rng.random()), "CASH_OUT", biz,
                                self._agent(), ("FRAC_BAL", 0.6), 0, None)

    # -------------------------------------------------------- scénarios frauduleux
    def _scenario_account_takeover(self) -> None:
        rng = self.rng
        victim, mule = self._pick_customers(1, rich=True)[0], self._pick_customers(1)[0]
        v, m = self.customers[victim], self.customers[mule]
        pid = self._new_pattern("account_takeover", [v, m])
        s = self._fraud_step()
        # Heure uniforme (la fraude ne suit pas le rythme jour/nuit des clients).
        s = (s // 24) * 24 + int(rng.integers(0, 24)) + 1
        self.queue.push(s, self._fraud_prio(), "TRANSFER", v, m, ("ALL",), 1, pid)
        self.queue.push(s + int(rng.integers(0, 3)), 0.999, "CASH_OUT", m, self._agent(),
                        ("ALL",), 1, pid)

    def _scenario_fan_in(self) -> None:
        rng = self.rng
        k = int(rng.integers(5, 13))
        collector = self._pick_customers(1)[0]
        senders = self._pick_customers(k)
        c = self.customers[collector]
        pid = self._new_pattern("fan_in", [c] + [self.customers[x] for x in senders])
        s = self._fraud_step()
        width = int(rng.integers(2, 13))
        for x in senders:
            self.queue.push(s + int(rng.integers(0, width)), self._fraud_prio(), "TRANSFER",
                            self.customers[x], c, round(float(rng.uniform(8_000, 9_900)), 2),
                            1, pid)
        self.queue.push(s + width + int(rng.integers(1, 4)), 0.999, "CASH_OUT", c,
                        self._agent(), ("ALL",), 1, pid)

    def _scenario_fan_out(self) -> None:
        rng = self.rng
        k = int(rng.integers(5, 11))
        source = self._pick_customers(1, rich=True)[0]
        dist = self._pick_customers(1)[0]
        recips = self._pick_customers(k)
        src, d = self.customers[source], self.customers[dist]
        pid = self._new_pattern("fan_out", [src, d] + [self.customers[x] for x in recips])
        s = self._fraud_step()
        self.queue.push(s, 0.001, "TRANSFER", src, d,
                        round(float(rng.uniform(60_000, 300_000)), 2), 1, pid)
        # Étapes triées : la i-ème part est versée après la (i-1)-ème (parts égales).
        steps = np.sort(s + 1 + rng.integers(0, 6, k))
        for i, (x, step) in enumerate(zip(recips, steps)):
            step = int(step)
            self.queue.push(step, 0.1 + i * 1e-3, "TRANSFER", d, self.customers[x],
                            ("FRAC_BAL", 1.0 / (k - i)), 1, pid)
            if rng.random() < 0.5:
                self.queue.push(step + int(rng.integers(1, 4)), 0.999, "CASH_OUT",
                                self.customers[x], self._agent(), ("ALL",), 1, pid)

    def _scenario_gather_scatter(self) -> None:
        rng = self.rng
        k_in, k_out = int(rng.integers(4, 9)), int(rng.integers(4, 9))
        hub = self._pick_customers(1)[0]
        senders, recips = self._pick_customers(k_in), self._pick_customers(k_out)
        h = self.customers[hub]
        pid = self._new_pattern(
            "gather_scatter",
            [h] + [self.customers[x] for x in senders] + [self.customers[x] for x in recips],
        )
        s = self._fraud_step()
        width = int(rng.integers(2, 9))
        for x in senders:
            self.queue.push(s + int(rng.integers(0, width)), self._fraud_prio(), "TRANSFER",
                            self.customers[x], h, round(float(rng.uniform(15_000, 60_000)), 2),
                            1, pid)
        t0 = s + width + 1
        steps = np.sort(t0 + rng.integers(0, 5, k_out))
        for i, (x, step) in enumerate(zip(recips, steps)):
            self.queue.push(int(step), 0.1 + i * 1e-3, "TRANSFER", h, self.customers[x],
                            ("FRAC_BAL", 0.95 / (k_out - i)), 1, pid)

    def _scenario_cycle(self) -> None:
        rng = self.rng
        length = int(rng.integers(3, 7))
        members = [self.customers[x] for x in self._pick_customers(length)]
        pid = self._new_pattern("cycle", members)
        step = self._fraud_step()
        amount: AmountSpec = round(float(rng.uniform(20_000, 150_000)), 2)
        for i in range(length):
            orig, dest = members[i], members[(i + 1) % length]
            self.queue.push(step, 0.5 + i * 1e-4, "TRANSFER", orig, dest, amount, 1, pid)
            amount = ("PREV", float(rng.uniform(0.93, 0.99)))
            step += int(rng.integers(1, 5))

    def _scenario_chain(self) -> None:
        rng = self.rng
        length = int(rng.integers(4, 8))
        source = self._pick_customers(1, rich=True)[0]
        members = [self.customers[source]] + [
            self.customers[x] for x in self._pick_customers(length - 1)
        ]
        pid = self._new_pattern("chain", members)
        step = self._fraud_step()
        amount: AmountSpec = ("FRAC_BAL", float(rng.uniform(0.7, 1.0)))
        for i in range(length - 1):
            self.queue.push(step, 0.5 + i * 1e-4, "TRANSFER", members[i], members[i + 1],
                            amount, 1, pid)
            amount = ("PREV", float(rng.uniform(0.95, 0.995)))
            step += int(rng.integers(1, 4))
        self.queue.push(step, 0.999, "CASH_OUT", members[-1], self._agent(), ("PREV", 1.0),
                        1, pid)

    def _scenario_repeated(self) -> None:
        rng = self.rng
        u, v = self._pick_customers(2)
        a, b = self.customers[u], self.customers[v]
        pid = self._new_pattern("repeated", [a, b])
        s = self._fraud_step()
        n = int(rng.integers(8, 21))
        span = int(rng.integers(18, 48))
        base = float(rng.uniform(2_000, 9_000))
        for _ in range(n):
            self.queue.push(s + int(rng.integers(0, span)), self._fraud_prio(), "TRANSFER",
                            a, b, round(base * float(rng.uniform(0.95, 1.05)), 2), 1, pid)

    def _scenario_burst(self) -> None:
        rng = self.rng
        victim = self._pick_customers(1, rich=True)[0]
        v = self.customers[victim]
        n = int(rng.integers(6, 16))
        bens = [self.customers[x] for x in self._pick_customers(n)]
        pid = self._new_pattern("burst", [v] + bens)
        s = self._fraud_step()
        span = int(rng.integers(4, 24))
        for b in bens:
            self.queue.push(s + int(rng.integers(0, span)), self._fraud_prio(), "TRANSFER",
                            v, b, ("FRAC_BAL", float(rng.uniform(0.10, 0.25))), 1, pid)

    def _fraud_scenarios(self) -> None:
        cfg = self.cfg
        plan = [
            (cfg.n_account_takeover, self._scenario_account_takeover),
            (cfg.n_fan_in, self._scenario_fan_in),
            (cfg.n_fan_out, self._scenario_fan_out),
            (cfg.n_gather_scatter, self._scenario_gather_scatter),
            (cfg.n_cycle, self._scenario_cycle),
            (cfg.n_chain, self._scenario_chain),
            (cfg.n_repeated, self._scenario_repeated),
            (cfg.n_burst, self._scenario_burst),
        ]
        for n, fn in plan:
            for _ in range(n):
                fn()

    # ------------------------------------------------------- simulation des soldes
    def _simulate(self) -> pd.DataFrame:
        rng = self.rng
        bal: dict[str, float] = {}
        for i, c in enumerate(self.customers):
            bal[c] = float(self.balance0[i])
        for a in self.agents:
            bal[a] = float(rng.uniform(5e6, 2e7))
        for b in self.businesses:
            bal[b] = float(rng.uniform(5_000, 40_000))
        for e in self.employers:
            bal[e] = float(rng.uniform(4e5, 1.5e6))
        merchants = set(self.merchants)
        last_amount: dict[int, float] = {}
        pattern_by_id = {p["pattern_id"]: p for p in self.patterns}
        rows: list[tuple] = []

        def emit(step, typ, orig, dest, amount, is_fraud, pid):
            ob_o = bal.get(orig, 0.0)
            if typ == "CASH_IN":
                nb_o = ob_o + amount
            else:
                nb_o = ob_o - amount
            bal[orig] = nb_o
            if dest in merchants:
                ob_d = nb_d = 0.0
            else:
                ob_d = bal.get(dest, 0.0)
                nb_d = ob_d - amount if typ == "CASH_IN" else ob_d + amount
                bal[dest] = nb_d
            flagged = int(typ == "TRANSFER" and amount > PAYSIM_FLAG_THRESHOLD)
            rows.append((step, typ, round(amount, 2), orig, round(ob_o, 2), round(nb_o, 2),
                         dest, round(ob_d, 2), round(nb_d, 2), is_fraud, flagged))
            if pid is not None:
                pattern_by_id[pid]["transaction_ids"].append(len(rows))

        for (step, _prio, _cnt, typ, orig, dest, spec, is_fraud, pid) in self.queue.drain():
            if step < 1 or step > self.cfg.n_steps:
                continue
            ob = bal.get(orig, 0.0)
            if isinstance(spec, tuple):
                kind = spec[0]
                if kind == "ALL":
                    amount = ob
                elif kind == "FRAC_BAL":
                    amount = ob * spec[1]
                else:  # PREV
                    amount = last_amount.get(pid, 0.0) * spec[1]
            else:
                amount = float(spec)
            amount = round(amount, 2)
            if amount < 1.0:
                continue
            if typ != "CASH_IN" and amount > ob:
                if is_fraud:
                    # Alimentation préalable du compte (dépôt d'espèces), non étiquetée fraude.
                    need = round(amount - ob + float(rng.uniform(10, 500)), 2)
                    emit(step, "CASH_IN", orig, self._agent(), need, 0, None)
                else:
                    amount = round(ob * float(rng.uniform(0.1, 0.6)), 2)
                    if amount < 1.0:
                        continue
            if pid is not None:
                last_amount[pid] = amount
            emit(step, typ, orig, dest, amount, is_fraud, pid)

        df = pd.DataFrame(rows, columns=[
            "step", "type", "amount", "nameOrig", "oldbalanceOrg", "newbalanceOrig",
            "nameDest", "oldbalanceDest", "newbalanceDest", "isFraud", "isFlaggedFraud",
        ])
        df.insert(0, "transaction_id", [f"TX{i:08d}" for i in range(1, len(df) + 1)])
        for p in self.patterns:
            p["transaction_ids"] = [f"TX{i:08d}" for i in p["transaction_ids"]]
            steps = df.loc[df["transaction_id"].isin(p["transaction_ids"]), "step"]
            p["step_start"] = int(steps.min()) if len(steps) else None
            p["step_end"] = int(steps.max()) if len(steps) else None
        self.patterns = [p for p in self.patterns if p["transaction_ids"]]
        return df

    def run(self) -> tuple[pd.DataFrame, list[dict]]:
        self._legit_activity()
        self._legit_hard_negatives()
        self._fraud_scenarios()
        df = self._simulate()
        return df, self.patterns


def generate(cfg: SyntheticConfig | None = None) -> tuple[pd.DataFrame, list[dict]]:
    """Génère (transactions, vérité_terrain_des_motifs)."""
    return SyntheticGenerator(cfg or SyntheticConfig()).run()


def save(df: pd.DataFrame, patterns: list[dict], out_dir: Path, cfg: SyntheticConfig,
         name: str = "transactions") -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / f"{name}.csv"
    truth_path = out_dir / f"{name}_patterns_truth.json"
    df.to_csv(csv_path, index=False)
    truth_path.write_text(
        json.dumps({"config": asdict(cfg), "patterns": patterns}, indent=1),
        encoding="utf-8",
    )
    return csv_path, truth_path
