# ADR-010 — Suivre les changements sur le disque

## Décision

- **Comparer plutôt qu'écouter** : l'IDE compare la date et la taille des fichiers avec celles qu'il connaît (`FileNode.stamp`), et ne relit que ceux qui ont changé. Les événements de fichiers n'arrivent ni depuis WSL, ni dans un navigateur. Comparer marche partout.
- **Rythme** : toutes les 2 secondes tant que la fenêtre est visible, et dès qu'elle revient au premier plan. Si une comparaison est lente, les suivantes s'espacent pour ne pas prendre plus d'un vingtième du temps.
- **Fichier sans modification en cours** : il est rechargé. `Ctrl+Z` revient au texte d'avant.
- **Fichier avec des modifications en cours** : rien n'est remplacé. Un bandeau propose de charger la version du disque ou d'enregistrer la sienne (`diskVersions`).
- **Fichier supprimé** : il disparaît de l'explorateur, sauf s'il est ouvert ou modifié : son texte n'existe peut-être plus qu'ici.
- **Avant chaque enregistrement**, le texte sur le disque est comparé avec celui dont l'utilisateur est parti. S'il a changé, rien n'est écrit.
- **Travail de l'IDE lui-même** : une comparaison faite pendant qu'il renomme, copie ou enregistre est abandonnée (`diskWork.ts`).
- **Doute** : un dossier illisible ou une liste incomplète ne fait rien disparaître.
- **`aether-lsp`** réexamine les fichiers ouverts quand un fichier `.aether` change, car ils peuvent l'importer.

## Où

- `src/domain/diskChanges.ts` : la comparaison et la fusion, sans accès au disque
- `electron/workspaceTree.mjs`, `src/services/fileSystem/readDisk.ts` : la lecture
- `src/services/fileSystem/followDisk.ts` : le rythme
- `src/state/editorStore.ts` : `syncWithDisk`, `saveFileToDisk`, `takeDiskVersion`, `keepMyVersion`
- `src/components/DiskVersionBar.tsx` : le bandeau

## Limites

- Les deux versions ne sont ni comparées ligne par ligne, ni fusionnées.
- Un fichier renommé par un autre programme est vu comme supprimé puis créé.
- Un programme qui écrit entre la vérification et l'enregistrement, quelques millisecondes, n'est pas vu.
- Dans un navigateur, un fichier supprimé ne peut être enregistré de nouveau qu'avec `Save As`.
