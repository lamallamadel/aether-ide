# ADR-012 — Réglages gardés, retour en arrière et fichiers hors du dossier

## Décision

- **Réglages d'affichage** : la police, sa taille, le thème, la couleur, le retour à la ligne et la minicarte sont gardés sur cette machine, dans une seule entrée de `localStorage`. Une valeur inutilisable est remplacée par celle d'origine.
- **Retour en arrière** : l'IDE retient l'endroit quitté (fichier et curseur) à chaque saut (`F12`, recherche) et à chaque changement de fichier. `Alt+←` et `Alt+→` parcourent ces endroits, ou `Ctrl+-` et `Ctrl+Maj+-` sur Mac, où `Alt` et une flèche déplacent le curseur d'un mot.
- **Un nouveau saut** oublie les endroits suivants, comme dans un navigateur. Les 50 derniers sont gardés, jusqu'à l'ouverture d'un autre dossier.
- **Un endroit suit sa ligne** quand le texte change, que ce soit par une frappe, une mise en forme ou un autre programme (`movedLine.ts`).
- **Un fichier supprimé** est passé ; un fichier renommé ou déplacé est suivi ; un onglet fermé est rouvert.
- **Fichiers hors du dossier ouvert** : `F12` ouvre un module de la bibliothèque standard dans un onglet, en lecture seule. Un bandeau le dit. Il n'apparaît ni dans l'explorateur, ni dans la recherche, et `Run` ne le lance pas.
- **`aether-lsp`** suit aussi ces fichiers : le survol et `F12` y marchent.
- **Changement sur le disque** : un fichier hors du dossier est relu avec les autres (ADR-010) tant qu'il est ouvert. S'il disparaît, son texte reste affiché.
- **Dossier ouvert par un lien symbolique** : `aether-lsp` ne donne que des chemins réels. L'IDE demande donc le chemin réel du dossier au démarrage du serveur, et ses fichiers restent modifiables.
- **Identifiant** : ces fichiers ont leur chemin complet ; ceux du dossier ouvert ont un chemin relatif. Les deux ne se confondent donc pas.

## Où

- `src/state/displaySettings.ts` : la lecture et l'écriture des réglages
- `src/state/editorStore.ts` : `jumpsBack`, `jumpsForward`, `goBack`, `goForward`, `outsideFiles`, `openOutsideFile`
- `src/state/editorSessions.ts` : le curseur de chaque fichier
- `electron/lspProcess.mjs` : `realRoot`
- `src/components/OutsideFileBar.tsx` : le bandeau

## Limites

- Si la ligne d'un endroit est elle-même réécrite ou supprimée, l'IDE revient au plus près.
- Un lien symbolique à l'intérieur du dossier n'est pas montré par l'explorateur. Un fichier qu'il désigne s'ouvre donc en lecture seule.
