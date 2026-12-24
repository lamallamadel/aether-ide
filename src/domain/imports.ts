/** Keeps the imports of Aether and TypeScript/JavaScript files right when files get another path. */
import { DECLARATION_KEYWORDS, KEYWORDS } from '../lang-aether/tokenizer'
import { isInside, movedId } from './fileTree'

export type Move = { from: string; to: string }
type Source = { id: string; content: string }

const dirOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

/** `path` seen from the folder `dir`, or null when it leaves the open folder. */
function join(dir: string, path: string): string | null {
  if (path.startsWith('/')) return null
  const parts = dir.split('/').filter(Boolean)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return null
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

function relative(dir: string, target: string): string {
  const from = dir.split('/').filter(Boolean)
  const to = target.split('/')
  let same = 0
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/')
}

interface Language {
  imports: RegExp
  /** The file that an import written in the folder `dir` means, if it is one of `ids`. */
  resolve: (written: string, dir: string, ids: Set<string>) => string | null
  /** Where else the import may have been read from; new ones never rely on it. */
  fallback?: (written: string, ids: Set<string>) => string | null
  /** Ways to write an import of `target`, the closest to `written` first. */
  write: (written: string, dir: string, target: string) => string[]
}

/** As ModuleResolver.cpp does. The standard library is never found here, so it is left alone. */
const aether: Language = {
  imports: /((?:^|;)[ \t]*import[ \t]+)("[^"\\\n]*"|[A-Za-z_]\w*(?:\.\w+)*)/gm,
  resolve(written, dir, ids) {
    const quoted = written.startsWith('"')
    const path = quoted ? written.slice(1, -1) : written
    const id = join(dir, path.endsWith('.aether') ? path : `${path.replaceAll('.', '/')}.aether`)
    return id !== null && ids.has(id) ? id : null
  },
  // From where the compiler runs: most often the open folder.
  fallback: (written, ids) => (written.endsWith('.aether"') ? aether.resolve(written, '', ids) : null),
  write(written, dir, target) {
    if (!target.endsWith('.aether')) return []
    const path = relative(dir, target)
    const names = path.slice(0, -'.aether'.length).split('/')
    const usable = (name: string, i: number) =>
      /^[A-Za-z_]\w*$/.test(name) &&
      ((!KEYWORDS.has(name) && !DECLARATION_KEYWORDS.has(name)) || (i > 0 && ['state', 'fn', 'struct'].includes(name)))
    const quoted = `"${path}"`
    // Dots cannot go up a folder.
    return !written.startsWith('"') && names.every(usable) ? [names.join('.'), quoted] : [quoted]
  },
}

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json']
/** `./a.js` may mean `a.ts`. */
const COMPILED: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }
const extensionOf = (path: string) => /\.[^./]+$/.exec(path)?.[0] ?? ''
const withoutExtension = (path: string) => path.replace(/(\.d\.ts|\.[^./]+)$/, '')

const script: Language = {
  imports: /(\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)("\.[^"\\\n]*"|'\.[^'\\\n]*')/g,
  resolve(written, dir, ids) {
    const base = join(dir, written.slice(1, -1))
    if (base === null) return null
    const extension = extensionOf(base)
    const candidates = [
      base,
      ...(COMPILED[extension] ?? []).map((e) => base.slice(0, -extension.length) + e),
      ...EXTENSIONS.map((e) => base + e),
      ...EXTENSIONS.map((e) => `${base ? `${base}/` : ''}index${e}`),
    ]
    return candidates.find((id) => ids.has(id)) ?? null
  },
  write(written, dir, target) {
    const quote = written[0]
    const old = written.slice(1, -1)
    const path = relative(dir, target)
    const full = path.startsWith('../') ? path : `./${path}`
    const extension = extensionOf(old)
    const forms: string[] = []
    if (COMPILED[extension] && COMPILED[extension].includes(extensionOf(target))) forms.push(withoutExtension(full) + extension)
    else if (!EXTENSIONS.includes(extension) && extension !== extensionOf(target)) {
      if (/\/index\.[^/]+$/.test(full) && !/\/index$/.test(old)) forms.push(full.replace(/\/index\.[^/]+$/, ''))
      forms.push(withoutExtension(full))
    }
    return [...forms, full].map((form) => quote + form + quote)
  },
}

function languageOf(id: string): Language | null {
  if (id.endsWith('.aether')) return aether
  return /\.[cm]?[jt]sx?$/.test(id) ? script : null
}

/** The files, named by their new paths, whose text has to change after `moves`. */
export function importUpdates(files: Source[], moves: Move[]): Source[] {
  const oldIdOf = (id: string) => moves.reduceRight((path, move) => movedId(path, move.to, move.from), id)
  const newIdOf = (id: string) => moves.reduce((path, move) => movedId(path, move.from, move.to), id)
  const newIds = new Set(files.map((f) => f.id))
  const oldIds = new Set(files.map((f) => oldIdOf(f.id)))
  // A file that stays has to change only if it names what moved.
  const names = moves.map((m) => withoutExtension(m.from.slice(m.from.lastIndexOf('/') + 1)))
  const mayChange = ({ id, content }: Source) =>
    moves.some((m) => isInside(id, m.to)) || names.some((name) => name === 'index' || content.includes(name))

  return files.flatMap((file) => {
    const language = languageOf(file.id)
    if (!language || !file.content || !mayChange(file)) return []
    const oldDir = dirOf(oldIdOf(file.id))
    const newDir = dirOf(file.id)
    const content = file.content.replace(language.imports, (all, before: string, written: string) => {
      const oldTarget = language.resolve(written, oldDir, oldIds) ?? language.fallback?.(written, oldIds) ?? null
      if (oldTarget === null) return all
      const target = newIdOf(oldTarget)
      if (target === oldTarget && newDir === oldDir) return all
      const isRight = (text: string) => language.resolve(text, newDir, newIds) === target
      if (isRight(written) || /["'\\]/.test(target)) return all
      const next = language.write(written, newDir, target).find(isRight)
      return next === undefined ? all : before + next
    })
    return content === file.content ? [] : [{ id: file.id, content }]
  })
}
