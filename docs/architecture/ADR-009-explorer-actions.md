# ADR-009 — Créer, renommer, déplacer et supprimer dans l'explorateur

## Décision

- **Accès** : clic droit, `F2`, `Suppr`, et les boutons « New File » et « New Folder » en haut de l'explorateur. Le nom se tape à la place de l'entrée.
- **Déplacer** : par glisser-déposer sur un dossier (ou sur un fichier, pour aller à côté de lui), ou avec `Ctrl+X` puis `Ctrl+V`. C'est un renommage vers un autre chemin, sans question : il se défait en sens inverse.
- **Plusieurs entrées** : `Ctrl+clic`, `Maj+clic`, `Maj+flèches` et `Ctrl+A` les choisissent. Déplacer et supprimer valent pour toute la sélection, avec une seule question.
- **Imports** : après un renommage ou un déplacement, ceux des fichiers Aether, TypeScript et JavaScript sont corrigés. Les règles sont celles du compilateur Aether (`ModuleResolver.cpp`). Un import à points devient un chemin entre guillemets quand il doit remonter d'un dossier. Un fichier sans modification en cours est enregistré ; les autres attendent `Ctrl+S`.
- **Fichiers d'un autre programme** : déposés sur l'explorateur, ils sont copiés, jamais déplacés. La copie se fait sous un nom provisoire, puis prend son nom une fois complète. Déposés ailleurs, ils sont ignorés au lieu de remplacer la page.
- **Rien n'est écrasé** : créer, renommer ou déplacer vers un nom qui existe est refusé, même si l'explorateur ne montre pas ce fichier.
- **Suppression** : toujours après une question, qui nomme les fichiers non enregistrés. L'entrée va à la corbeille du système. Sans corbeille, une seconde question précède la suppression définitive. Un dossier WSL et un navigateur n'ont pas de corbeille : la première question le dit.
- **Renommer ou déplacer** garde le texte non enregistré, l'historique d'annulation, les onglets et les configurations de lancement.
- **WSL** : la suppression passe par `rm` dans la distribution, car Windows ne reconnaît pas les liens Linux.
- **Navigateur** : il ne sait ni renommer ni déplacer un dossier. Le dossier est copié, puis l'original est supprimé une fois la copie complète.

## Où

- `electron/workspaceEntries.mjs`, `src/services/fileSystem/workspaceEntries.ts`
- `src/domain/fileTree.ts`, `src/domain/imports.ts`, `src/components/explorer/`
- `src/services/fileSystem/droppedEntries.ts`

## Limites

- Les chemins écrits ailleurs que dans un import ne suivent pas : `Wind.toml`, `tsconfig.json`, texte, autres langages.
- Un import n'est corrigé que si l'explorateur connaît le fichier visé.
- L'explorateur ne voit pas ce qu'un autre programme change sur le disque.
