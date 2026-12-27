# Diagrammes UML — Anti-Fraude

Sources PlantUML de la conception. Elles partagent le thème `_theme.iuml` (palette de l'interface « Calm Ops »).

Deux niveaux de lecture :

* les **vues du rapport**, découpées pour rester lisibles une fois imprimées en A4 ;
* les **vues intégrales**, qui réunissent tout un domaine sur une seule figure (à lire à l'écran ; reprises
  en annexe du rapport).

### Vues du rapport

| Fichier | Type | Contenu |
|---|---|---|
| `uc_vue_ensemble.puml` | Cas d'utilisation | Vue d'ensemble : acteurs et grandes fonctions, plateforme et application client |
| `uc_consultation.puml` | Cas d'utilisation | Accès, consultation et investigation (utilisateur authentifié) |
| `uc_analyste.puml` | Cas d'utilisation | Traitement des alertes et assistant (analyste, client, API Claude) |
| `uc_administration.puml` | Cas d'utilisation | Administration (utilisateurs, imports, analyses, modèles, paramètres, audit) |
| `architecture.puml` | Classes (architecture) | Couches et dépendances, sans le détail des méthodes |
| `classes_donnees.puml` | Classes (domaine) | Données transactionnelles, client bancaire, modèle IA, paramètres et résultats d'analyse |
| `classes_alertes.puml` | Classes (domaine) | Rôles (User → Administrateur, Analyste, Client), appareils du client, alertes et notifications reliées au client, à l'analyste et au modèle IA, assistant |
| `sequence_authentification.puml` | Séquence | Connexion (JWT, bcrypt, audit) et contrôle d'accès d'une requête protégée (401 / 403) |
| `sequence_transaction.puml` | Séquence | Évaluation d'une opération soumise depuis le simulateur |
| `sequence_import.puml` | Séquence | Import CSV en tâche de fond et contrôle qualité |
| `sequence_analyse.puml` | Séquence | Analyse complète, alertes et notifications |
| `sequence_alerte_investigation.puml` | Séquence | Prise en charge, observations, notification manuelle |
| `sequence_alerte_decision.puml` | Séquence | Décision justifiée et clôture |
| `sequence_assistant.puml` | Séquence | Boucle d'outils de l'assistant Claude et repli hors ligne |
| `sequence_alerte_client.puml` | Séquence | Alerte d'urgence (Web Push) au client et réponse transmise à l'analyste |
| `activite_import.puml` | Activité | Import d'un fichier et contrôle qualité |
| `activite_analyse.puml` | Activité | Analyse complète et génération des alertes |
| `activite_traitement_alerte.puml` | Activité | Investigation et décision de l'analyste |
| `etat_alerte.puml` | États | Cycle de vie d'une alerte (transitions autorisées du workflow) |

### Vues intégrales

| Fichier | Type | Contenu |
|---|---|---|
| `cas_utilisation.puml` | Cas d'utilisation | Tous les acteurs et cas d'utilisation |
| `classes.puml` | Classes (domaine) | Toutes les entités persistées, énumérations et multiplicités |
| `classes_services.puml` | Classes (architecture) | Architecture avec les attributs et méthodes principales |
| `sequence_import_analyse.puml` | Séquence | Import puis analyse complète |
| `sequence_traitement_alerte.puml` | Séquence | Traitement complet d'une alerte |
| `activite_detection_alertes.puml` | Activité | De l'import d'un fichier à la création des alertes |

## Rendu

Les images générées (PNG et SVG) sont dans [`docs/figures/uml/`](../figures/uml/).

Les diagrammes de cas d'utilisation, de classes et d'états utilisent `!pragma layout smetana` ; les séquences et activités ont leur propre mise en page. Graphviz n'est donc pas nécessaire, seul Java l'est.

- **VS Code** : extension « PlantUML » (jebbs), puis `Alt+D` pour l'aperçu, ou « Export Current Diagram » pour générer un PNG/SVG.
- **IntelliJ / PyCharm** : plugin « PlantUML Integration ».
- **Ligne de commande** (avec `plantuml.jar`) :

  ```bash
  java -DPLANTUML_LIMIT_SIZE=16384 -jar plantuml.jar -charset UTF-8 -tpng -o ../figures/uml docs/uml/*.puml
  ```

Les fichiers commençant par `_` sont des inclusions et ne produisent pas de diagramme.
