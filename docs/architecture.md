# Architecture et choix techniques

Ce document justifie les choix de conception de la plateforme Anti-Fraude. Il sert de base aux chapitres
« conception » et « réalisation » du rapport.

## 1. Organisation logicielle

L'architecture sépare les responsabilités exigées par la section 11.2 du cahier des charges :

| Responsabilité | Module | Rôle |
|---|---|---|
| Accès et gestion des données | `app/models.py`, `app/database.py`, `services/data/` | ORM SQLAlchemy, import, contrôle qualité |
| Préparation | `services/data/preprocessing.py`, `services/features/` | format interne, variables causales |
| Composants d'IA | `services/ml/` | entraînement, comparaison, registre, explications |
| Analyse des graphes | `services/graph/` | motifs relationnels, sous-graphes de visualisation |
| Analyse temporelle | `services/temporal/`, `services/features/causal.py` | motifs temporels, agrégats par fenêtre |
| Scores et alertes | `services/scoring/` | score combiné, niveaux, alertes, workflow |
| Assistant | `services/assistant/` | boucle Claude, outils, mode hors ligne |
| Services applicatifs | `app/api/`, `services/pipeline.py`, `services/jobs.py` | API REST, orchestration, tâches de fond |
| Interface | `frontend/` | React (SPA) |

Les requêtes de consultation (`services/queries.py`) sont partagées par l'API **et** par l'assistant :
l'assistant voit exactement les mêmes données que l'interface, avec les mêmes règles de confidentialité.

**Choix de pile.** Python pour tout le traitement (FastAPI, pandas, scikit-learn, LightGBM, NetworkX),
conformément à « plateforme principalement en Python » ; React pour une interface riche (exploration de
graphes, chat, tableaux de bord) découplée de l'API. SQLite par défaut (aucune installation, reproductible),
PostgreSQL possible sans changer le code (`DATABASE_URL`).

## 2. Données

**PaySim** (format canonique) : 6,3 M d'opérations horaires sur 30 jours, 0,13 % de fraude, étiquettes
`isFraud`. Limite majeure pour ce projet : la structure relationnelle est presque absente (chaque compte
émetteur n'apparaît qu'une fois), donc pas de cycles ni de chaînes à analyser.

**Générateur synthétique** (`services/data/synthetic.py`) : même format que PaySim, avec :
* une activité normale réaliste (rythme jour/nuit, contacts habituels, marchands favoris) ;
* des **pièges légitimes** (employeurs versant des salaires = redistribution légitime ; petits commerces
  recevant de nombreux virements = concentration légitime), pour mesurer honnêtement les faux positifs ;
* 8 scénarios de fraude correspondant aux sections 6.4 et 7.4 (prise de contrôle de compte, concentration,
  redistribution, concentration puis redistribution, cycles, chaînes, interactions répétées, rafales) ;
* une **vérité terrain** des motifs, utilisée uniquement pour l'évaluation, jamais comme variable d'entrée.

**Intégrité (section 11.4).** `features/causal.py` agrège les opérations par (compte, pas) puis répond aux
requêtes « somme sur [s − w, s − 1] » par recherche dichotomique : une transaction au pas *s* ne voit que
les pas **strictement antérieurs** (ni le futur, ni les autres opérations de la même heure, dont l'ordre est
inconnu). Les soldes « après opération » ne sont pas utilisés ; un modèle « étude de fuite » les inclut
uniquement pour illustrer le biais. Le test `test_no_future_leakage` le vérifie automatiquement.

## 3. Variables

* **Transactionnelles (T)** : type, montant, solde émetteur/bénéficiaire avant opération, montant/solde,
  vidage du compte, bénéficiaire marchand ou à solde nul, heure.
* **Temporelles (Tm)** : nombre et montant des opérations émises/reçues sur 1 h, 6 h, 24 h, 7 j ; délai
  depuis la dernière opération ; montant rapporté à la moyenne habituelle ; pic d'activité ; ancienneté.
* **Relationnelles (R)** : relation déjà observée, réciprocité, bénéficiaires/émetteurs distincts,
  nouveaux bénéficiaires et nouveaux émetteurs sur 24 h, transit des fonds (reçu récemment / émis).

## 4. Détection par IA et protocole d'évaluation

Découpage **chronologique** sur des frontières de pas : 60 % entraînement, 20 % validation, 20 % test.
La validation sert à l'arrêt précoce, au choix du seuil (F1 maximal) et à la sélection du modèle
(PR-AUC, adaptée au déséquilibre) ; le test n'est utilisé que pour le rapport.

Approches comparées (F5) : règle PaySim, règles métier, régression logistique, LightGBM sur T, T+Tm,
T+Tm+R (mesure de l'apport temporel et relationnel), Isolation Forest (non supervisé, utilisable sans
étiquettes), étude de fuite. **Interprétation (F6)** : contributions SHAP calculées nativement par LightGBM
(`pred_contrib`), traduites en libellés lisibles ; importance globale par gain.

## 5. Graphes et temps

Graphe orienté multi-arcs daté G = (V, E). Les motifs sont recherchés dans des fenêtres temporelles et
respectent la chronologie (cycles et chaînes parcourus dans l'ordre des opérations). Chaque motif reçoit une
**sévérité** (0–1) : intensité + circonstances aggravantes (transit rapide des fonds, montants fractionnés
juste sous un seuil) − circonstances atténuantes (comportement habituel du compte). Ce sont des
indicateurs, jamais des preuves.

Visualisation : sous-graphes centrés sur un compte, une transaction ou une alerte ; profondeur 1–2 ; comptes
pivots (agents, marchands) non développés ; arcs plafonnés en privilégiant les plus risqués (section 13.4).

## 6. Score, niveaux et alertes

risque = 100 × [1 − (1 − w_ml·m)(1 − w_g·g)(1 − w_t·t)(1 − w_a·a)]

* m : probabilité du modèle rapportée à son seuil (au seuil → 0,7, soit la limite du niveau « élevé ») ;
* g, t : sévérités maximales des motifs de graphe et temporels ;
* a : atypicité (5 % d'opérations les plus anormales selon l'Isolation Forest).

« OU bruité » : un indicateur fort suffit, plusieurs indicateurs concordants renforcent, aucun indicateur
n'abaisse le score. Le score est un **indice de priorité**, pas une probabilité (section 8.2). Niveaux :
faible < 40 ≤ modéré < 70 ≤ élevé (paramétrables).

Alertes : les opérations à risque élevé partageant un motif suffisamment sévère sont regroupées
(union-find) afin de traiter un *comportement*. Workflow : nouvelle → en cours → confirmée / rejetée →
clôturée ; justification obligatoire pour confirmer ou rejeter ; historique complet. Le système ne confirme
jamais une fraude.

## 7. Notifications (section 8.6)

Message prudent (« opération inhabituelle », « il ne s'agit pas d'une confirmation de fraude », rappel de ne
jamais communiquer ses codes) au titulaire du compte émetteur. Canal simulé (fichiers `.eml`/`.txt` dans
`storage/outbox`), SMTP de test optionnel ; coordonnées fictives (domaine réservé `.example`).

## 8. Assistant conversationnel (section 9)

**Intégration retenue : API Messages de Claude avec utilisation d'outils**, boucle gérée par la plateforme.
* Le modèle n'accède aux données qu'au travers de 11 outils **en lecture seule** (transactions, comptes,
  alertes, relations, motifs, activité inhabituelle, méthode) ; aucun outil ne modifie une alerte ni
  n'effectue d'opération.
* Chaque outil vérifie la **permission du rôle** de l'utilisateur connecté et valide ses paramètres
  (Pydantic) ; les coordonnées des clients ne sont jamais transmises.
* Le prompt système impose : faits issus des outils uniquement, distinction faits / interprétations,
  signalement de l'absence d'information, références citées, jamais de confirmation de fraude.
* Traçabilité : chaque réponse conserve la liste des outils appelés et des références consultées ; les
  conversations sont stockées en base (historique rejoué à l'identique).
* Modèle `claude-opus-5-5`, réflexion adaptative, effort configurable, cache de prompt sur le préfixe stable,
  repli serveur en cas de refus des classificateurs, gestion des erreurs (clé invalide, quota, réseau)
  avec **bascule en mode hors ligne**.
* Pourquoi pas un RAG documentaire : les questions portent sur des données structurées et vivantes
  (transactions, alertes) ; des outils interrogeant directement la base sont plus fiables et plus
  vérifiables qu'une recherche par similarité.

## 9. Sécurité

JWT signé (HS256), mots de passe hachés (bcrypt), permissions par rôle sur chaque route, journal d'audit
(connexions, refus d'accès, imports, analyses, décisions, questions à l'assistant), validation des entrées
(Pydantic, contrôle qualité des imports), coordonnées masquées dans l'interface, secrets hors du dépôt.

## 10. Perspectives

* Entraînement et évaluation complets sur PaySim et sur le jeu IBM AML (motifs de blanchiment annotés).
* Réseau de neurones sur graphes temporels (TGN) comparé à LightGBM + variables relationnelles.
* Calibration des probabilités (isotonic) et suivi de la dérive des données.
* Traitement en flux (Kafka) plutôt que par analyses successives.
