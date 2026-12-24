# ADR-009 — Créer, renommer, déplacer et supprimer dans l'explorateur

## Décision

- **Accès** : clic droit, `F2`, `Suppr`, et les boutons « New File » et « New Folder » en haut de l'explorateur. Le nom se tape à la place de l'entrée.
- **Déplacer** : par glisser-déposer sur un dossier (ou sur un fichier, pour aller à côté de lui), ou avec `Ctrl+X` puis `Ctrl+V`. C'est un renommage vers un autre chemin, sans question : il se défait en sens inverse.
- **Plusieurs entrées** : `Ctrl+clic`, `Maj+clic`, `Maj+flèches` et `Ctrl+A` les choisissent. Copier, déplacer et supprimer valent pour toute la sélection, avec une seule question.
- **Copier** : `Ctrl+C` puis `Ctrl+V`. Un nom déjà pris devient `a_copy.aether`, qu'un import accepte. La copie part de ce qui est enregistré.
- **Imports et chemins** : après un renommage, un déplacement ou une copie, ils sont corrigés dans ces fichiers :
  - Aether, avec les règles du compilateur (`ModuleResolver.cpp`) : un import à points devient un chemin entre guillemets quand il doit remonter d'un dossier ;
  - TypeScript, JavaScript et C (`#include "…"`) ;
  - Python : les modules sont cherchés depuis le dossier du fichier, puis plus haut. `import a` devient `import b.a as a` pour que le reste du code ne change pas ;
  - `Wind.toml` et `Cargo.toml` : `path`, `members` et `exclude` seulement ;
  - Markdown, HTML et CSS, et dans les JSON ce qui commence par `./` ou `../`.
- **Enregistrement** : un fichier corrigé est enregistré s'il n'avait pas de modification en cours. Ce qui ne peut pas s'écrire est signalé, « To correct by hand ».
- **Fichiers d'un autre programme** : déposés sur l'explorateur, ils sont copiés, jamais déplacés. La copie se fait sous un nom provisoire, puis prend son nom une fois complète. Déposés ailleurs, ils sont ignorés au lieu de remplacer la page.
- **Rien n'est écrasé** : créer, renommer ou déplacer vers un nom qui existe est refusé, même si l'explorateur ne montre pas ce fichier.
- **Suppression** : toujours après une question, qui nomme les fichiers non enregistrés. L'entrée va à la corbeille du système. Sans corbeille, une seconde question précède la suppression définitive. Un dossier WSL et un navigateur n'ont pas de corbeille : la première question le dit.
- **Renommer ou déplacer** garde le texte non enregistré, l'historique d'annulation, les onglets et les configurations de lancement.
- **WSL** : la suppression passe par `rm` dans la distribution, car Windows ne reconnaît pas les liens Linux.
- **Navigateur** : il ne sait ni renommer ni déplacer un dossier. Le dossier est copié, puis l'original est supprimé une fois la copie complète.

## Où

- `electron/workspaceEntries.mjs`, `src/services/fileSystem/workspaceEntries.ts`
- `src/domain/fileTree.ts`, `src/domain/references/`, `src/components/explorer/`
- `src/services/fileSystem/droppedEntries.ts`

## Limites

- Go, Rust et les autres langages ne sont pas corrigés, ni un chemin écrit dans du code ou dans un autre fichier de configuration.
- Un chemin n'est corrigé que si l'explorateur connaît le fichier visé.
- L'explorateur ne voit pas ce qu'un autre programme change sur le disque.
