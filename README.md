# Anti-Fraude — détection des fraudes bancaires, analyse temporelle des graphes et assistant d'investigation

Projet de Fin d'Année — EMSI, filière Intelligence Artificielle & Science des Données (2026-2027).
Cahier des charges : `Cahier d charges PFA banque.pdf`.

Anti-Fraude est une plateforme web complète : import et contrôle qualité des transactions, détection par IA,
analyse des graphes transactionnels et de leur évolution dans le temps, score de risque combiné, alertes avec
workflow de traitement, notification (simulée) des clients et assistant conversationnel fondé sur Claude.

---

## 1. Démarrage rapide (Windows)

Prérequis : Python 3.12+ (testé en 3.14), Node.js 20+ (testé en 22).

```powershell
# 1. Backend : environnement Python et dépendances
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt

# 2. Données + modèle + base de démonstration (≈ 1 min)
#    génère le jeu synthétique, entraîne/compare les modèles, importe, analyse
.venv\Scripts\python -m scripts.setup_demo

# 3. API (http://localhost:8000/docs pour la documentation interactive)
.venv\Scripts\python -m uvicorn app.main:app --reload

# 4. Interface (dans un second terminal)
cd ..\frontend
npm install
npm run dev          # http://localhost:5173
```

Comptes de démonstration (créés par `setup_demo`) :

| Profil | Identifiant | Mot de passe | Rôle |
|---|---|---|---|
| Analyste | `analyste` | `Analyste123!` | investigation, traitement des alertes, assistant |
| Administrateur | `admin` | `Admin123!` | utilisateurs, imports, analyses, modèles, paramètres, audit |

Sous Linux/macOS, remplacer `.venv\Scripts\python` par `.venv/bin/python`.

### Activer l'assistant Claude

Copier `backend/.env.example` en `backend/.env` et renseigner `ANTHROPIC_API_KEY`, puis redémarrer l'API.
Sans clé, l'assistant fonctionne en **mode hors ligne** : il appelle les mêmes outils de consultation mais
avec des réponses à formulation fixe. Ne jamais versionner le fichier `.env`.

### Jeux de données réels

| Jeu | Source | Emplacement attendu |
|---|---|---|
| PaySim | <https://www.kaggle.com/datasets/ealaxi/paysim1> | `data/PS_20174392719_1491204439457_log.csv` |
| IBM AML (HI-Small) | <https://www.kaggle.com/datasets/ealtman2019/ibm-transactions-for-anti-money-laundering-aml> | `data/PFA/HI-Small_Trans.csv` et `HI-Small_Patterns.txt` |

```powershell
cd backend
# Entraîner et comparer les modèles sur PaySim (6,3 M lignes, ≈ 4 min)
.venv\Scripts\python -m scripts.train_model --csv ..\data\PS_20174392719_1491204439457_log.csv --version paysim-v1
# Convertir IBM AML au format de la plateforme + vérité terrain des motifs annotés (≈ 1 min)
.venv\Scripts\python -m scripts.convert_ibm_aml --trans ..\data\PFA\HI-Small_Trans.csv --patterns ..\data\PFA\HI-Small_Patterns.txt
```

### Bases de démonstration

| Base | Données | Modèle à activer | Intérêt pour la démo |
|---|---|---|---|
| `storage/fraud.db` (par défaut) | PaySim, période de test (pas 408–743, 383 447 opérations, jamais vues à l'entraînement) | `paysim-v1` | jeu officiel du cahier des charges : précision 99,4 %, rappel 86,9 % au niveau « élevé » |
| `storage/fraud_paysim_complet.db` | PaySim complet (pas 1–743, 6 362 620 opérations) | `paysim-v1` | volume réel du jeu ; les pas 1–354 ayant servi à l'entraînement et à la validation, les scores y sont optimistes |
| `storage/fraud_synthetic.db` | jeu synthétique (93 438 opérations) | `synthetic-v1` | cycles, chaînes, concentrations visibles dans le graphe (absents de PaySim) |

Pour basculer sur une autre base : renseigner par exemple `DATABASE_URL=sqlite:///storage/fraud_synthetic.db`
dans `backend/.env`, redémarrer l'API, puis activer le modèle correspondant (Administration → Modèles IA).
Le modèle actif est commun à toutes les bases : il doit correspondre aux données affichées.

Créer la base PaySim complète (≈ 1 h, import par tranches pour tenir en mémoire) :
`python -m scripts.load_paysim_complet` depuis `backend/`.

Recréer la base PaySim : extraire les pas ≥ 408 du fichier PaySim dans `data/paysim_test_408_743.csv`, activer
`paysim-v1`, puis `python -m scripts.setup_demo --reset --csv ..\data\paysim_test_408_743.csv`.

### Notebooks d'analyse

Le dossier [`notebooks/`](notebooks/) contient la démarche complète, exécutée avec ses sorties : exploration et
nettoyage des données, variables et test de non-fuite, modèles (découpage chronologique, validation croisée
temporelle, courbes, SHAP, analyse des erreurs), graphes et analyse temporelle, étude IBM AML. Les figures
sont exportées dans `docs/figures/`. Voir [`notebooks/README.md`](notebooks/README.md).

### Application client (alertes d'urgence sur le téléphone)

Une application web installable (PWA), réservée aux clients de la banque, dans [`client-app/`](client-app/).
Le client y consulte ses opérations, reçoit une **notification d'urgence** dès qu'une alerte concerne son
compte (Web Push, notification persistante avec vibration) et répond « C'est bien moi » ou « Ce n'est pas
moi ». Sa réponse apparaît dans l'historique de l'alerte, côté analyste.

Elle parle à une **API séparée** (`app.client_main`, port 8001) qui n'expose que l'espace client : la mettre
en ligne ne publie ni l'administration ni les outils d'investigation. Les comptes clients ne peuvent pas se
connecter à la plateforme interne, et inversement.

```bash
# backend : API client
cd backend && .venv\Scripts\python -m uvicorn app.client_main:app --port 8001
# créer le client de démonstration (client / Client123!), relié au compte d'une alerte ouverte
.venv\Scripts\python -m scripts.create_client [--account C771213975]
# application client : http://localhost:5174
cd client-app && npm install && npm run dev
```

Un administrateur peut aussi créer un client depuis Administration → Utilisateurs (rôle « Client » et
numéro de compte). Les notifications exigent HTTPS (sauf sur `localhost`). Sur iPhone, iOS 16.4 ou plus est
nécessaire et l'application doit d'abord être ajoutée à l'écran d'accueil. Pour la mise en ligne :
`client-app/` se déploie tel quel sur Vercel (variable `VITE_API_URL` = adresse publique de l'API client).

---

## 2. Correspondance avec le cahier des charges

| Section | Réalisation | Où |
|---|---|---|
| 5.1 Utilisateurs et accès | Authentification JWT, rôles admin/analyste, matrice de permissions, refus tracés | `backend/app/security.py`, page Utilisateurs |
| 5.2 Données | Import CSV, contrôle qualité à 3 niveaux (fichier, ligne, cohérence), rapport qualité, consultation filtrable | `services/data/importer.py`, pages Imports et Transactions |
| 5.3 Détection IA (F1–F6) | 8 approches comparées (règles, régression logistique, LightGBM ×3, Isolation Forest, étude de fuite), seuil choisi en validation, explications SHAP | `services/ml/`, page Modèles IA |
| 6 Graphes | G = (V, E) multi-arcs datés ; concentration, redistribution, concentration+redistribution, cycles chronologiques, chaînes, interactions répétées ; visualisation Cytoscape filtrable | `services/graph/`, page Graphe des comptes |
| 7 Analyse temporelle | Variables causales (1 h / 24 h / 7 j), pics d'activité, transferts rapprochés, changements de comportement, fenêtre configurable | `services/features/`, `services/temporal/`, page Analyse temporelle |
| 8 Scoring et alertes | Score combiné « OU bruité » documenté, 3 niveaux, alertes regroupées par comportement, workflow à 5 statuts, historique | `services/scoring/`, pages Alertes |
| 8.6 Notifications | Message prudent par courriel/SMS simulé (boîte d'envoi locale), coordonnées fictives, traçabilité | `services/notifications/`, page Notifications clients |
| 9 Assistant | Claude + 11 outils de consultation en lecture seule, soumis aux droits de l'utilisateur, sources citées, conversations conservées, mode hors ligne | `services/assistant/`, page Assistant |
| 10 Tableau de bord | Indicateurs, pouls des flux, motifs, répartition par type et statut, période sélectionnable | page Tableau de bord |
| 10.x Tests | 28 tests automatisés couvrant les 9 scénarios, la non-fuite d'information et l'assistant | `backend/tests/` |
| 11 Données | Générateur synthétique au format PaySim avec vérité terrain des motifs ; PaySim pris en charge tel quel | `services/data/synthetic.py` |
| 11.4 Intégrité | Variables calculées uniquement sur les pas strictement antérieurs ; découpage chronologique ; soldes « après opération » exclus | `services/features/causal.py` |
| 12 Conception | Diagrammes UML (cas d'utilisation, classes, séquences, activité) | `docs/uml/` |
| 13 Non fonctionnel | Audit, validation des entrées, masquage des coordonnées, gros graphes plafonnés, installation reproductible | — |

---

## 3. Architecture

```
frontend (React 19 + TypeScript + Vite, Tailwind, Recharts, Cytoscape)
    │  HTTP/JSON (JWT)
backend  FastAPI ── api/            routes REST (auth, opérations, consultation, admin, assistant)
         │          security.py     authentification + permissions par rôle
         ├─ services/data           import, contrôle qualité, format PaySim, générateur synthétique
         ├─ services/features       variables transactionnelles, temporelles, relationnelles (causales)
         ├─ services/ml             entraînement, comparaison, registre des modèles, explications
         ├─ services/graph          motifs de graphe, extraction de sous-graphes
         ├─ services/temporal       motifs temporels
         ├─ services/scoring        score combiné, alertes et workflow, évaluation à la demande
         ├─ services/notifications  notification simulée des clients
         ├─ services/assistant      boucle Claude + outils + mode hors ligne
         └─ pipeline.py             chaîne d'analyse complète
         SQLAlchemy ── SQLite (défaut) ou PostgreSQL
```

Chaîne d'analyse : transactions ≤ t → variables causales → modèle IA (+ anomalies) → motifs de graphe
et temporels → score combiné → alertes regroupées → notifications. Voir `docs/architecture.md` pour les
choix techniques et leur justification.

---

## 4. Résultats (ensembles de test chronologiques, données jamais vues à l'entraînement)

**PaySim** (6,36 M opérations, 0,13 % de fraude ; entraînement pas 1–280, validation 281–354, test 355–743)

| Approche | Variables | Précision | Rappel | F1 | PR-AUC |
|---|---|---|---|---|---|
| Règles métier | T | 1,5 % | 99,7 % | 2,9 % | 0,015 |
| Régression logistique | T | 79,3 % | 50,3 % | 61,6 % | 0,637 |
| **LightGBM (retenu)** | T | 98,6 % | 86,5 % | 92,2 % | 0,989 |
| LightGBM | T + Tm + R | 98,9 % | 84,7 % | 91,2 % | 0,986 |
| Isolation Forest | T + Tm + R | 2,4 % | 31,2 % | 4,5 % | 0,018 |
| Étude de fuite (soldes après opération) | + post | 100 % | 99,5 % | 99,8 % | artificiel, non déployé |

Validation croisée temporelle (4 plis, LightGBM T) : F1 = 0,90 ± 0,03, PR-AUC = 0,97 ± 0,03.

**Apport des familles de variables (PR-AUC de test)**

| Variables | Synthétique | PaySim | IBM AML (blanchiment) |
|---|---|---|---|
| T (transactionnelles) | 0,851 | 0,989 | 0,021 |
| T + Tm (+ temporelles) | 0,961 | 0,986 | 0,145 |
| T + Tm + R (+ relationnelles) | 0,955 | 0,986 | **0,633** |

Lecture : l'apport des variables temporelles et relationnelles **dépend de la structure des données**. Il est
nul sur PaySim (99,85 % des comptes émetteurs n'apparaissent qu'une fois), mais décisif sur IBM AML, où le
blanchiment se manifeste par des enchaînements entre comptes (rappel des motifs FAN-IN 0,21 → 0,87).
Les détecteurs de motifs retrouvent 100 % des scénarios relationnels injectés dans le jeu synthétique, mais
seulement 22 à 48 % des motifs annotés par IBM, avec une faible précision : sur un réseau réaliste, ils
servent d'indicateurs d'explication combinés au modèle, pas de détecteurs autonomes. Détails dans les
notebooks et dans `backend/storage/models/<version>/report.md`.

---

## 5. Tests

```powershell
cd backend
.venv\Scripts\python -m pytest -q
cd ..\frontend
npm run build        # vérification TypeScript + build de production
```

## 6. Limites connues

* Granularité horaire : l'ordre des opérations d'une même heure est inconnu ; les variables n'utilisent donc
  que les heures précédentes.
* Le score est un indice de priorité d'investigation, pas une probabilité calibrée.
* Des structures légitimes (salaires, commerces) peuvent ressembler à des motifs suspects : le générateur en
  inclut volontairement pour mesurer ces faux positifs.
* Le modèle doit être réentraîné sur la source de données réellement utilisée (PaySim ou autre).
* L'assistant envoie à l'API Claude des données issues de la plateforme : à réserver à des données
  synthétiques ou autorisées (section 13.2).
