# ADR-013 — Déboguer un programme Aether

## Décision

`Debug` lance le programme sous gdb. On pose des points d'arrêt dans la marge, on avance pas à pas et on voit la pile d'appels. Les variables ne sont pas affichées : `aethercc -g` n'écrit que les lignes et les noms de fonctions.

- **Même terminal que `Run`** : gdb tourne dans le terminal du programme, avec le même `PATH` et le même arrêt. Le programme garde ce terminal pour lui ; gdb parle à l'IDE par deux tubes nommés, dans un dossier temporaire réservé à l'utilisateur.
- **WSL** : les tubes sont lus par un processus lancé du même côté que gdb. Rien d'autre ne change sous Windows.
- **Compilation** : `aethercc -g` pour un fichier seul, `wind build` pour un paquet, puis gdb sur `target/debug/<programme>`. `aethercc -g` compile sans optimisation, pour qu'aucune ligne ne disparaisse.
- **Pas à pas** : les fonctions C du runtime sont enjambées. À la fin d'un nœud, le pas suivant mène au nœud suivant.
- **Pile d'appels** : seules les fonctions écrites en Aether y figurent.
- **Points d'arrêt** : ils suivent leur ligne quand le texte change, et sont gardés pour chaque dossier sur cette machine, hors du projet.
- **Code de sortie** : gdb se termine avec celui du programme, ou 128 + le signal.
- **Une seule session à la fois.**

## Où

- `electron/debugRelay.mjs`, `electron/debugSpawner.mjs` : canal vers gdb
- `src/debug/gdbMi.ts` : lecture des réponses de gdb
- `src/debug/gdbSession.ts` : commandes et états de gdb
- `src/debug/debugStore.ts` : session en cours, fichiers de l'IDE
- `src/debug/breakpoints.ts` : points d'arrêt, avec `editorStore.ts`
- `src/debug/debugActions.ts` : touches, menu et palette
- `src/components/breakpointGutter.ts`, `src/components/run/DebugControls.tsx` : affichage

## Limites

- Il faut gdb, donc Linux ou WSL. macOS n'est pas pris en charge.
- Si le texte change pendant la session, les lignes affichées sont celles du programme déjà compilé.
- Avec plusieurs tâches, seule la pile de celle qui s'est arrêtée est affichée.
- Pas de point d'arrêt conditionnel.
