import { expect, it } from 'vitest'
import { importUpdates, type Move } from './imports'

/** Moves files, and gives the new text of those that changed. */
function after(files: Record<string, string>, ...moves: Move[]) {
  const moved = (id: string) => moves.reduce((p, m) => (p === m.from || p.startsWith(`${m.from}/`) ? m.to + p.slice(m.from.length) : p), id)
  const list = Object.entries(files).map(([id, content]) => ({ id: moved(id), content }))
  return Object.fromEntries(importUpdates(list, moves).map((f) => [f.id, f.content]))
}

it('follows an Aether file that moves, in the form that was used when it can', () => {
  const files = {
    'src/main.aether': 'import std.io\nimport util\nimport "util.aether"; import deep.x\r\n// import util\nfn f() {}\n',
    'src/util.aether': '',
    'src/deep/x.aether': 'import "../util.aether"\n',
  }
  expect(after(files, { from: 'src/util.aether', to: 'src/lib/helpers.aether' })).toEqual({
    'src/main.aether': 'import std.io\nimport lib.helpers\nimport "lib/helpers.aether"; import deep.x\r\n// import util\nfn f() {}\n',
    'src/deep/x.aether': 'import "../lib/helpers.aether"\n',
  })
  // Dots cannot go up, nor hold such a name.
  expect(after(files, { from: 'src/util.aether', to: 'util.aether' })['src/main.aether']).toContain('import "../util.aether"\nimport "../util.aether";')
  expect(after(files, { from: 'src/util.aether', to: 'src/my-é.aether' })['src/main.aether']).toContain('import "my-é.aether"\n')
  expect(after(files, { from: 'src/util.aether', to: 'src/model.aether' })['src/main.aether']).toContain('import "model.aether"\n')
  expect(after(files, { from: 'src/util.aether', to: 'src/util.txt' })).toEqual({})
})

it('corrects the imports of the file that moves, and leaves a folder that moves whole alone', () => {
  const files = { 'src/main.aether': 'import util\nimport "lib/z.aether"\n', 'src/util.aether': 'import main\n', 'lib/z.aether': '', 'other.aether': 'import src.util\n' }
  expect(after(files, { from: 'src/main.aether', to: 'main.aether' })).toEqual({
    'main.aether': 'import src.util\nimport "lib/z.aether"\n',
    'src/util.aether': 'import "../main.aether"\n',
  })
  expect(after(files, { from: 'src', to: 'app/src' })).toEqual({
    'app/src/main.aether': 'import util\nimport "../../lib/z.aether"\n',
    'other.aether': 'import app.src.util\n',
  })
  expect(after(files, { from: 'src/main.aether', to: 'm.aether' }, { from: 'src/util.aether', to: 'u.aether' })).toEqual({
    'm.aether': 'import u\nimport "lib/z.aether"\n',
    'u.aether': 'import m\n',
    'other.aether': 'import u\n',
  })
})

it('follows TypeScript and JavaScript files, and keeps how the import was written', () => {
  const files = {
    'src/app.ts': `import a from './a'\nimport { b } from "./b.js"\nexport * from './dir'\nconst c = await import('./c.css')\nrequire('./a')\nimport react from 'react'\n`,
    'src/a.tsx': '', 'src/b.ts': '', 'src/c.css': '', 'src/dir/index.ts': `import '../a'\n`,
  }
  expect(after(files, { from: 'src/a.tsx', to: 'ui/a2.tsx' }, { from: 'src/b.ts', to: 'ui/b.ts' }, { from: 'src/c.css', to: 'ui/c.css' }, { from: 'src/dir', to: 'ui/dir' })).toEqual({
    'src/app.ts': `import a from '../ui/a2'\nimport { b } from "../ui/b.js"\nexport * from '../ui/dir'\nconst c = await import('../ui/c.css')\nrequire('../ui/a2')\nimport react from 'react'\n`,
    'ui/dir/index.ts': `import '../a2'\n`,
  })
})
