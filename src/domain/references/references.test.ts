import { expect, it } from 'vitest'
import { updatesAfterCopy, updatesAfterMove, type Move } from '.'

/** Moves files, and gives the new text of those that changed. */
function after(files: Record<string, string>, ...moves: Move[]) {
  const moved = (id: string) => moves.reduce((p, m) => (p === m.from || p.startsWith(`${m.from}/`) ? m.to + p.slice(m.from.length) : p), id)
  return texts(updatesAfterMove(entries(Object.entries(files).map(([id, content]) => [moved(id), content])), moves))
}

const texts = ({ updates, broken }: ReturnType<typeof updatesAfterMove>) => ({
  ...Object.fromEntries(updates.map((f) => [f.id, f.content])),
  ...(broken.length > 0 ? { broken: broken.join() } : {}),
})

/** The files, and the folders that hold them. */
function entries(files: [string, string][]) {
  const folders = new Set(files.flatMap(([id]) => id.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))
  return [...[...folders].map((id) => ({ id, content: '', folder: true })), ...files.map(([id, content]) => ({ id, content }))]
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
  expect(after(files, { from: 'src/util.aether', to: 'src/util.txt' })).toEqual({ broken: 'src/main.aether,src/deep/x.aether' })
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

it('follows the paths of Wind.toml, but not other strings', () => {
  const files = {
    'Wind.toml': '[workspace]\nmembers = [\n  "apps/one", # first\n  "apps/two",\n]\n[dependencies]\nt = { path = "apps/two" }\n',
    'apps/one/Wind.toml': '[package]\nname = "src"\n[[bin]]\npath = "src/main.aether"\n', 'apps/one/src/main.aether': '', 'apps/two/Wind.toml': '',
  }
  expect(after(files, { from: 'apps/one/src', to: 'apps/one/code' })).toEqual({ 'apps/one/Wind.toml': '[package]\nname = "src"\n[[bin]]\npath = "code/main.aether"\n' })
  expect(after(files, { from: 'apps/two', to: 'two' })).toEqual({ 'Wind.toml': files['Wind.toml'].replaceAll('apps/two', 'two') })
})

it('follows links in Markdown, HTML, CSS, JSON and C', () => {
  const files = {
    'README.md': '[a](docs/a.md#top) ![i](<img/i.png>) [web](https://x.y/docs/a.md) [s](docs/a%20b.md)\n[r]: ./docs/a.md "t"\n',
    'index.html': '<a href="docs/a.md?x"><img src=\'img/i.png\'>', 'x.css': '@import "docs/s.css"; b{background:url(img/i.png)}',
    'tsconfig.json': '{"include":["./docs/"],"name":"docs"}', 'm.c': '#include "docs/h.h"\n#include <docs/h.h>\n',
    'docs/a.md': '', 'docs/a b.md': '', 'docs/s.css': '', 'docs/h.h': '', 'img/i.png': '',
  }
  expect(after(files, { from: 'docs', to: 'my docs' }, { from: 'img/i.png', to: 'my docs/i.png' })).toEqual({
    'README.md': '[a](my%20docs/a.md#top) ![i](<my%20docs/i.png>) [web](https://x.y/docs/a.md) [s](my%20docs/a%20b.md)\n[r]: ./my%20docs/a.md "t"\n',
    'index.html': '<a href="my%20docs/a.md?x"><img src=\'my%20docs/i.png\'>', 'x.css': '@import "my%20docs/s.css"; b{background:url(my%20docs/i.png)}',
    'tsconfig.json': '{"include":["./my docs/"],"name":"docs"}', 'm.c': '#include "my docs/h.h"\n#include <docs/h.h>\n',
  })
})

it('takes no detour when a file comes back, and keeps how a link was written', () => {
  const files = { 'moved/a.ts': "import '../src/b'\n", 'src/b.ts': '', 'README.md': "[x](./.ci/x.yml) [é](./Un%20d'é.md)\n", '.ci/x.yml': '', "Un d'é.md": '' }
  expect(after(files, { from: 'moved/a.ts', to: 'src/a.ts' })).toEqual({ 'src/a.ts': "import './b'\n" })
  expect(after(files, { from: '.ci', to: '.github' }, { from: "Un d'é.md", to: "docs/Un d'é.md" })).toEqual({ 'README.md': "[x](./.github/x.yml) [é](./docs/Un%20d'é.md)\n" })
})

it('does not take a library for a folder of the same name', () => {
  const files = { 'train.py': 'from datasets import load_dataset\nimport datasets\nfrom tools import a\n', 'datasets/x.jsonl': '', 'datasets/make.py': '', 'tools/a.py': '' }
  expect(after(files, { from: 'datasets', to: 'data' }, { from: 'tools', to: 'kit' })).toEqual({ 'train.py': 'from datasets import load_dataset\nimport datasets\nfrom kit import a\n' })
})

it('follows Python modules, and the names they are used by', () => {
  const files = {
    'app/main.py': 'import os, util\nimport pkg.tools\nfrom pkg import tools, other as o, VALUE\nfrom pkg.tools import (\n    f,  # keep\n)\nif 1:\n    from pkg import tools\nprint(util.x, pkg.tools.f(), "pkg.tools.f", f"{pkg.tools.f()}", my.pkg.tools.f)  # pkg.tools.f\n',
    'app/util.py': 'x = 1\n', 'app/pkg/__init__.py': 'VALUE = 1\n', 'app/pkg/tools.py': 'from . import other\nfrom .other import y\nfrom ..util import x\n', 'app/pkg/other.py': 'y = 1\n',
  }
  expect(after(files, { from: 'app/util.py', to: 'app/pkg/helpers.py' })).toEqual({
    'app/main.py': files['app/main.py'].replace('import os, util', 'import os, pkg.helpers as util'),
    'app/pkg/tools.py': 'from . import other\nfrom .other import y\nfrom .helpers import x\n',
  })
  expect(after(files, { from: 'app/pkg/tools.py', to: 'app/pkg/deep/kit.py' })).toEqual({
    'app/main.py': 'import os, util\nimport pkg.deep.kit\nfrom pkg.deep import kit as tools\nfrom pkg import other as o, VALUE\nfrom pkg.deep.kit import (\n    f,  # keep\n)\nif 1:\n    from pkg.deep import kit as tools\nprint(util.x, pkg.deep.kit.f(), "pkg.tools.f", f"{pkg.deep.kit.f()}", my.pkg.tools.f)  # pkg.tools.f\n',
    'app/pkg/deep/kit.py': 'from .. import other\nfrom ..other import y\nfrom ...util import x\n',
  })
  expect(after(files, { from: 'app/pkg', to: 'app/lib' })['app/main.py']).toContain('import lib.tools\nfrom lib import tools, other as o, VALUE\nfrom lib.tools import (')
  expect(after(files, { from: 'app/util.py', to: 'app/my-util.py' })).toEqual({ broken: 'app/main.py,app/pkg/tools.py' })
})

it('corrects a copy, and leaves the original and the rest alone', () => {
  const all = entries([['src/main.aether', 'import util\n'], ['src/util.aether', ''], ['lib/main.aether', 'import util\n'], ['other.aether', 'import src.main\n'], ['two/main.aether', 'import util\n'], ['two/util.aether', '']])
  expect(texts(updatesAfterCopy(all, [{ from: 'src/main.aether', to: 'lib/main.aether' }]))).toEqual({ 'lib/main.aether': 'import "../src/util.aether"\n' })
  expect(texts(updatesAfterCopy(all, [{ from: 'src', to: 'two' }]))).toEqual({})
})
