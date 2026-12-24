# ADR-008 — Fichiers, recherche, complétion et extensions

## Décision

- **Chargement d'un dossier** : 10 000 fichiers et 100 Mo de texte au plus, 2 Mo par fichier, niveau par niveau pour garder les fichiers proches de la racine. Si des fichiers manquent, la barre d'état et la recherche le disent. `target` est ignoré à côté d'un `Wind.toml` ou d'un `Cargo.toml`.
- **Fichiers non modifiables** : un fichier binaire, trop gros, illisible ou qui n'est pas en UTF-8 porte la raison dans `FileNode.unavailable`. L'éditeur l'affiche à la place du texte, et rien ne peut l'enregistrer.
- **Recherche** : texte exact, ligne par ligne, dans les fichiers en mémoire, y compris le texte non enregistré. L'index TF-IDF et son worker sont supprimés.
- **Complétion** : elle fait partie du langage Aether (`aether()`), et n'apparaît donc plus dans les autres fichiers. Les modèles utilisent `snippetCompletion`. Seuls les attributs que le compilateur accepte sont proposés.
- **Extensions** : seules les deux extensions intégrées sont affichées. Le catalogue sans code est supprimé.
- **Dossier WSL** : ses fichiers sont lus et enregistrés par le fournisseur WSL qui l'a ouvert.

## Où

- `electron/workspaceTree.mjs`, `src/services/fileSystem/fileSystemAccess.ts`
- `src/services/search/textSearch.ts`, `src/components/GlobalSearch.tsx`
- `src/lang-aether/completions.ts`, `src/hooks/useGitBranch.ts`

## Limites

- La recherche affiche les 1 000 premières lignes trouvées.
- Les noms proposés viennent du fichier ouvert seulement : `aether-lsp` n'a pas encore de complétion.
- La branche Git est affichée si le dossier ouvert est la racine du dépôt.
