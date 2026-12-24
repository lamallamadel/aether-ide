# ADR-009 — Renommer, supprimer et créer un dossier dans l'explorateur

## Décision

- **Accès** : clic droit, `F2`, `Suppr`, et le bouton « New Folder » en haut de l'explorateur. Le nom se tape à la place de l'entrée.
- **Rien n'est écrasé** : renommer vers un nom qui existe est refusé, même si l'explorateur ne montre pas ce fichier.
- **Suppression** : toujours après une question, qui nomme les fichiers non enregistrés. L'entrée va à la corbeille du système. Sans corbeille, une seconde question précède la suppression définitive. Un dossier WSL et un navigateur n'ont pas de corbeille : la première question le dit.
- **Renommer** garde le texte non enregistré, l'historique d'annulation, les onglets et les configurations de lancement.
- **WSL** : la suppression passe par `rm` dans la distribution, car Windows ne reconnaît pas les liens Linux.
- **Navigateur** : il ne sait pas renommer un dossier. Le dossier est copié, puis l'original est supprimé une fois la copie complète.

## Où

- `electron/workspaceEntries.mjs`, `src/services/fileSystem/workspaceEntries.ts`
- `src/domain/fileTree.ts`, `src/components/explorer/`

## Limites

- Les `import` des autres fichiers ne suivent pas un renommage.
- Une entrée ne peut pas être déplacée vers un autre dossier.
- L'explorateur ne voit pas ce qu'un autre programme change sur le disque.
