# ADR-007 — Lancer un programme

## Décision

`Run` démarre une commande par lancement, dans son propre terminal. Elle n'est plus tapée dans un shell qui reste ouvert : l'IDE reçoit donc la vraie fin du programme et son code de sortie.

- **Fichier `.aether` d'un paquet** : `wind run` dans le dossier du `Wind.toml` le plus proche, avec `--bin` si le paquet a plusieurs programmes.
- **Fichier `.aether` seul** : `aethercc` compile et lie le programme dans un dossier temporaire, supprimé à la fin. Rien n'est écrit dans le projet.
- **Avant le lancement**, les fichiers modifiés sont enregistrés. Si l'un d'eux ne peut pas l'être, rien n'est lancé.
- **Variables d'environnement** : la commande part du shell de l'utilisateur, pour avoir le même `PATH` que dans le terminal.
- **Windows** : `aether`, `wind` et `wsl` passent par WSL ; tout y passe si le dossier ouvert est dans WSL.
- **Arrêt** : le programme et ceux qu'il a lancés reçoivent `SIGHUP`, puis `SIGKILL` après deux secondes. Recharger la page les arrête aussi.
- **Signal** : un programme tué par un signal affiche 128 + son numéro (139 pour une erreur de segmentation).

## Où

- `electron/runCommand.mjs` : ce qui est démarré selon le système
- `electron/ptyManager.mjs` : terminaux et arrêt
- `src/run/runEngine.ts` : commandes, enregistrement, états
- `src/run/windTarget.ts` : paquet d'un fichier
- `src/components/run/RunOutputPane.tsx` : sortie et saisie

## Limites

- Un programme qui se détache de son terminal continue après l'arrêt.
- Le réglage `clangPath` d'un projet n'est plus utilisé : `aethercc` fait l'édition de liens.
