# ADR-009 — Créer, renommer, déplacer et supprimer dans l'explorateur

## Décision

- **Accès** : clic droit, `F2`, `Suppr`, et les boutons « New File » et « New Folder » en haut de l'explorateur. Le nom se tape à la place de l'entrée.
- **Déplacer** : par glisser-déposer sur un dossier, ou sur un fichier pour aller à côté de lui. C'est un renommage vers un autre chemin, sans question : il se défait en sens inverse.
- **Rien n'est écrasé** : créer, renommer ou déplacer vers un nom qui existe est refusé, même si l'explorateur ne montre pas ce fichier.
- **Suppression** : toujours après une question, qui nomme les fichiers non enregistrés. L'entrée va à la corbeille du système. Sans corbeille, une seconde question précède la suppression définitive. Un dossier WSL et un navigateur n'ont pas de corbeille : la première question le dit.
- **Renommer ou déplacer** garde le texte non enregistré, l'historique d'annulation, les onglets et les configurations de lancement.
- **WSL** : la suppression passe par `rm` dans la distribution, car Windows ne reconnaît pas les liens Linux.
- **Navigateur** : il ne sait ni renommer ni déplacer un dossier. Le dossier est copié, puis l'original est supprimé une fois la copie complète.

## Où

- `electron/workspaceEntries.mjs`, `src/services/fileSystem/workspaceEntries.ts`
- `src/domain/fileTree.ts`, `src/components/explorer/`

## Limites

- Les `import` des autres fichiers ne suivent ni un renommage ni un déplacement.
- Une seule entrée se déplace à la fois, et seulement à la souris. Des fichiers d'un autre programme ne peuvent pas être déposés.
- L'explorateur ne voit pas ce qu'un autre programme change sur le disque.
