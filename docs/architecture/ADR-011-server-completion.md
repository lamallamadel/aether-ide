# ADR-011 — Complétion par `aether-lsp`

## Décision

- **Le serveur dit quels noms conviennent** : champs et méthodes du type avant le point, variables visibles, fonctions des modules importés, variantes, nœuds, types, attributs et modules. L'IDE n'ajoute plus tous les mots du fichier.
- **Les modèles restent dans l'IDE** (`match block`, `fn main`…). Un modèle n'apparaît que si le serveur propose son mot-clé à cet endroit.
- **Une seule demande par mot** : la liste est ensuite filtrée dans l'éditeur pendant la frappe.
- **Fonctions et méthodes** : les parenthèses sont écrites, avec le curseur dedans s'il y a des paramètres.
- **Sans serveur**, dans un navigateur par exemple, l'ancienne complétion prend le relais.

## Où

- `aether-lang/tools/aether-lsp.cpp`, classe `Completer` : le texte en cours de frappe est rarement valide, donc le serveur analyse une copie où un nom provisoire remplace le mot tapé et où la fin est réparée
- `src/lang-aether/completions.ts` : la liste affichée
- `src/components/aetherServerFeatures.ts` : la demande au serveur

## Limites

- Un nom d'un module qui n'est pas importé n'est pas proposé.
- Les attributs proposés par l'IDE sont ses modèles, pas la liste du serveur.
