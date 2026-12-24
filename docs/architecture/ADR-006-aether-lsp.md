# ADR-006: Utiliser le vrai serveur `aether-lsp`

## Statut

Accepté (2026-12-24)

## Contexte

L'analyse intégrée repose sur des expressions régulières : elle repère 3 des 37 programmes de test que le compilateur refuse. `aether-lsp`, dans aether-lang, utilise le vrai compilateur, mais l'éditeur ne savait pas lui parler.

## Décision

- En mode `auto`, devenu le mode par défaut, l'application desktop lance `aether-lsp` dès qu'un fichier `.aether` d'un dossier ouvert est affiché.
- Le processus tourne sur la machine, ou dans la distribution WSL qui contient le dossier.
- L'éditeur parle le protocole LSP standard : `didOpen`, `didChange` et `didClose` avec le texte complet et un numéro de version. Une réponse sur un texte plus ancien est ignorée.
- Le client suit le store et non la frappe : annulation, outil ou abandon des modifications sont vus aussi.
- Si le serveur s'arrête, il est relancé trois fois. S'il manque ou échoue encore, l'analyse intégrée reprend et la barre d'état le dit.

## Dans l'éditeur

- Survol : type ou signature.
- `F12`, `Ctrl/Cmd+clic` ou `Go > Go to Definition` : va à la définition, dans un autre fichier si besoin.
- `Shift+Alt+F` ou `Edit > Format Document` : met en forme en une seule étape annulable. Un fichier avec une erreur de syntaxe n'est pas touché.

## Recherche du serveur

Dans l'ordre : le chemin des réglages (seul essayé s'il est donné), `AETHER_LSP`, `AETHER_HOME/bin`, `AETHER_HOME/../aether-lang/build`, `PATH`, `~/.local/bin`, `~/work/aether-lang/build`.

Le dossier ouvert n'est jamais fouillé et sa configuration ne peut pas donner ce chemin : ouvrir un projet ne doit pas exécuter un programme qu'il contient.

## Fichiers

- `electron/lspProcess.mjs` : recherche, lancement et découpage des messages, sans dépendance à Electron
- `electron/lspSpawner.mjs` : canaux IPC
- `src/lsp/client/lspConnection.ts` : JSON-RPC
- `src/lsp/client/aetherLanguageServer.ts` : documents ouverts, erreurs, symboles, requêtes, relance
- `src/components/aetherServerFeatures.ts` : survol, définition et mise en forme

## Limites

- Dans un navigateur, seule l'analyse intégrée est disponible.
- Un dossier Windows ouvert sans WSL demande un `aether-lsp.exe`.
- Une définition hors du dossier ouvert, comme celles de la bibliothèque standard, n'est pas ouverte : son chemin s'affiche dans la barre de menu. C'est aussi le cas si le dossier a été ouvert par un lien symbolique.
- La complétion ne vient pas du serveur, qui ne la propose pas encore.
