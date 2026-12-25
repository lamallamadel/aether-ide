# ADR-011 — Complétion par `aether-lsp`

## Décision

- **Le serveur dit quels noms conviennent** : champs et méthodes du type avant le point, variables visibles, fonctions des modules importés, variantes, nœuds, types, attributs et modules. L'IDE n'ajoute plus tous les mots du fichier.
- **Les modèles restent dans l'IDE** (`match block`, `fn main`…). Un modèle n'apparaît que si le serveur propose son mot-clé à cet endroit.
- **Une seule demande par mot** : la liste est ensuite filtrée dans l'éditeur pendant la frappe.
- **Fonctions et méthodes** : les parenthèses sont écrites, avec le curseur dedans s'il y a des paramètres.
- **Module non importé** : ses noms viennent en dernier, avec l'import à ajouter dans la description. En choisir un écrit aussi l'`import`, et un seul `Ctrl+Z` annule les deux.
- **Sans serveur**, dans un navigateur par exemple, l'ancienne complétion prend le relais.

## Où

- `aether-lang/tools/aether-lsp.cpp`, classe `Completer` : le texte en cours de frappe est rarement valide, donc le serveur analyse une copie où un nom provisoire remplace le mot tapé et où la fin est réparée
- `src/lang-aether/completions.ts` : la liste affichée
- `src/components/aetherServerFeatures.ts` : la demande au serveur

## Limites

- Les nœuds, les fonctions `extern` et les programmes (un fichier avec `main`) ne sont proposés que s'ils sont déjà importés.
- Hors de la bibliothèque standard, la recherche s'arrête au projet : le dossier du `Wind.toml` le plus proche, ou celui du fichier.
- Les attributs proposés par l'IDE sont ses modèles, pas la liste du serveur.
