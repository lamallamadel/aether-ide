# ADR-013 — Déboguer un programme Aether

## Décision

`Debug` lance le programme sous gdb. On pose des points d'arrêt dans la marge, on avance pas à pas et on voit les variables, la pile d'appels et les autres tâches.

- **Même terminal que `Run`** : gdb tourne dans le terminal du programme, avec le même `PATH` et le même arrêt. Le programme garde ce terminal pour lui ; gdb parle à l'IDE par deux tubes nommés, dans un dossier temporaire réservé à l'utilisateur.
- **WSL** : les tubes sont lus par un processus lancé du même côté que gdb. Rien d'autre ne change sous Windows.
- **Compilation** : `aethercc -g` pour un fichier seul, `wind build` pour un paquet, puis gdb sur `target/debug/<programme>`. `aethercc -g` compile sans optimisation, pour qu'aucune ligne ne disparaisse.
- **Pas à pas** : les fonctions C du runtime sont enjambées. À la fin d'un nœud, le pas suivant mène au nœud suivant.
- **Variables** : `aethercc -g` décrit chaque variable avec son type. Un script Python, envoyé à gdb au départ, les lit et les écrit comme en Aether, en une seule réponse. Il se limite à 100 éléments par collection.
- **Conditions** : elles s'écrivent en Aether et sont traduites pour gdb, qui lit du C. Une affectation ou un appel de fonction est refusé, car il changerait le programme. Si gdb refuse la condition, le point d'arrêt reste, s'arrête à chaque fois, et l'IDE dit pourquoi.
- **Tâches** : chaque tâche est un thread. À l'arrêt, toutes s'arrêtent ; choisir une fonction d'une autre tâche fait porter les pas sur elle. Après la dernière ligne d'une tâche, un pas laisse le programme continuer.
- **Pile d'appels** : seules les fonctions écrites en Aether y figurent.
- **Points d'arrêt** : ils suivent leur ligne quand le texte change, et sont gardés pour chaque dossier sur cette machine, hors du projet.
- **Code de sortie** : gdb se termine avec celui du programme, ou 128 + le signal.
- **Plusieurs programmes** : chacun a son gdb. Les touches agissent sur celui qui est affiché ; celui qui s'arrête passe devant.

## Où

- `electron/debugRelay.mjs`, `electron/debugSpawner.mjs` : canal vers gdb
- `src/debug/gdbMi.ts` : lecture des réponses de gdb
- `src/debug/gdbSession.ts` : commandes et états de gdb
- `src/debug/gdbVariables.ts` : script qui lit les variables
- `src/debug/condition.ts` : traduction des conditions
- `src/debug/debugStore.ts` : sessions en cours, fichiers de l'IDE
- `src/debug/breakpoints.ts` : points d'arrêt, avec `editorStore.ts`
- `src/debug/debugActions.ts` : touches, menu et palette
- `src/components/breakpointGutter.ts`, `src/components/BreakpointCondition.tsx`, `src/components/run/DebugControls.tsx` : affichage

## Limites

- Linux ou WSL seulement, comme les programmes Aether eux-mêmes : le runtime utilise des appels propres à Linux. Les variables demandent gdb 12 ou plus récent.
- On ne peut pas modifier une variable.
- Une condition ne peut pas appeler de méthode, sauf `len()`.
- Si le texte change pendant la session, les lignes affichées sont celles du programme déjà compilé.
