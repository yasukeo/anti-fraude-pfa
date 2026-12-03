# Notebooks d'analyse

Ces notebooks présentent la démarche « science des données » du projet : données, nettoyage, variables,
modèles, protocole d'évaluation, graphiques et métriques. Ils **réutilisent le code de la plateforme**
(`backend/app/services`) : les résultats sont exactement ceux de l'application.
Les figures sont aussi enregistrées dans `docs/figures/` pour le rapport.

| Notebook | Contenu |
|---|---|
| `01_donnees_exploration_nettoyage` | Lecture, contrôle qualité (module d'import), classes, montants, temps, structure du graphe, incohérences de soldes, préparation retenue, jeux synthétique et IBM |
| `02_variables_et_non_fuite` | Moteur causal, catalogue des 41 variables (T / Tm / R), pouvoir discriminant, **test d'absence de fuite**, corrélations, exclusion des soldes après opération |
| `03_modeles_entrainement_evaluation` | Découpage chronologique, 8 approches comparées, choix du seuil, courbes PR/ROC, matrices de confusion, **validation croisée temporelle**, importance et SHAP, analyse des erreurs, ablation sur le jeu synthétique |
| `04_graphes_et_analyse_temporelle` | Détection des motifs, évaluation contre la vérité terrain (synthétique et **motifs IBM annotés**), visualisation de motifs, rafale temporelle, combinaison du score |
| `05_ibm_aml_apport_relationnel` | Même protocole sur IBM AML : apport des variables temporelles et relationnelles, rappel par type de motif, synthèse des trois jeux |

## Exécution

Prérequis : l'environnement du backend (`backend/.venv`, voir le README principal) et les données :

* `data/PS_20174392719_1491204439457_log.csv` (PaySim, Kaggle) ;
* `data/synthetic/transactions.csv` (`python -m scripts.generate_synthetic`) ;
* `data/ibm/ibm_hi_small.csv` (`python -m scripts.convert_ibm_aml --trans ../data/PFA/HI-Small_Trans.csv --patterns ../data/PFA/HI-Small_Patterns.txt`).

Dans VS Code : ouvrir un notebook, choisir le noyau **« Python (FraudGraph) »**, puis « Run All ».
Durées indicatives (Ryzen 7, 16 Go) : 01 ≈ 4 min, 02 ≈ 4 min, 03 ≈ 15 min, 04 ≈ 6 min, 05 ≈ 6 min.
