/** Python imports. A module is known by its file, a package by its folder. */
import { dirOf, nameOf, type Change, type Known, type Rewrite } from './paths'

const KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' ')
)
const isName = (name: string) => /^[A-Za-z_]\w*$/.test(name) && !KEYWORDS.has(name)
const inside = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

function moduleIn(dir: string, names: string[], { files, all }: Known): string | null {
  const path = inside(dir, names.join('/'))
  if (files.has(`${path}/__init__.py`)) return path
  if (files.has(`${path}.py`)) return `${path}.py`
  return all.has(path) ? path : null
}

/**
 * A folder without `__init__.py` holds modules and nothing else: if something else is taken
 * from it, the name is that of an installed library, such as `datasets`.
 */
const isBareFolder = (target: string, { files }: Known) => !target.endsWith('.py') && !files.has(`${target}/__init__.py`)

/** `dir`, the folder that holds it, and so on up to the open folder. */
function upwards(dir: string): string[] {
  const dirs = [dir]
  while (dir) dirs.push((dir = dirOf(dir)))
  return dirs
}

/** Python looks in the folder of the program and in the project; the closest folder that fits is taken. */
function find(written: string, dir: string, known: Known): { target: string; root: string } | null {
  const dots = /^\.*/.exec(written)![0].length
  const names = written.slice(dots).split('.').filter(Boolean)
  if (dots > 0) {
    const base = upwards(dir)[dots - 1]
    if (base === undefined) return null
    const target = names.length === 0 ? base : moduleIn(base, names, known)
    return target === null ? null : { target, root: base }
  }
  for (const root of upwards(dir)) {
    const target = moduleIn(root, names, known)
    if (target !== null) return { target, root }
  }
  return null
}

const partsOf = (path: string) => path.replace(/\.py$/, '').split('/').filter(Boolean)

/** How to name `target` in a file of `dir`, as close as possible to `written`. */
function write(written: string, target: string, oldRoot: string, { newDir, now }: Change): string | null {
  const isRight = (text: string) => find(text, newDir, now)?.target === target
  if (isRight(written)) return written
  const to = partsOf(target)
  if (to.length === 0 || !to.every((name) => name)) return null
  if (written.startsWith('.')) {
    const from = partsOf(newDir)
    let same = 0
    while (same < from.length && same < to.length && from[same] === to[same]) same++
    const text = '.'.repeat(from.length - same + 1) + to.slice(same).join('.')
    // A package cannot reach above itself: from the open folder, use the full name.
    if (same > 0 && to.slice(same).every(isName) && isRight(text)) return text
  }
  const roots = upwards(newDir)
  for (const root of roots.includes(oldRoot) ? [oldRoot, ...roots] : roots) {
    if (root && !target.startsWith(`${root}/`)) continue
    const names = to.slice(partsOf(root).length)
    if (names.length > 0 && names.every(isName) && isRight(names.join('.'))) return names.join('.')
  }
  return null
}

const splitAlias = (item: string) => {
  const [, name, alias] = /^(\S+)(?:\s+as\s+(\S+))?$/.exec(item) ?? []
  return { name, alias }
}

const STATEMENT = /(^|[;:])([ \t]*)(?:import[ \t]+([^\n;#("']+)|from[ \t]+(\.*[ \t]*[\w.]*)[ \t]*\bimport\b[ \t]*(\([^)]*\)|[^\n;#"']+))/gm
/** Text that is not code; f-strings hold some. */
const LITERAL = String.raw`[A-Za-z]{0,2}(?:"""[^]*?"""|'''[^]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|#[^\n]*`

export const python: Rewrite = (content, change) => {
  const { oldDir, before, newIdOf } = change
  let broken = false
  const renamed: [from: string, to: string][] = []
  const newline = content.includes('\r\n') ? '\r\n' : '\n'

  const importList = (list: string) =>
    list
      .split(',')
      .map((item) => {
        const { name, alias } = splitAlias(item.trim())
        const found = name && find(name, oldDir, before)
        if (!found || isBareFolder(found.target, before)) return item
        const text = write(name, newIdOf(found.target), newIdOf(found.root), change)
        if (text === null) broken = true
        if (text === null || text === name) return item
        const space = /^\s*/.exec(item)![0]
        if (alias) return `${space}${text} as ${alias}`
        // `import a.b` is used as `a.b.f()`; for `import a`, the short name can stay.
        if (!name.includes('.')) return `${space}${text} as ${name}`
        renamed.push([name, text])
        return space + text
      })
      .join(',')

  /** The new statements, or null to leave this one alone. */
  const fromImport = (written: string, list: string): string[] | null => {
    const base = find(written, oldDir, before)
    if (!base) return null
    const newRoot = newIdOf(base.root)
    const items = list.replace(/^\(|\)$/g, '').split(',').map((item) => item.trim()).filter(Boolean)
    const isModule = (name?: string) => !!name && moduleIn(base.target, [name], before) !== null
    if (isBareFolder(base.target, before) && !items.every((item) => isModule(splitAlias(item).name))) return null
    const groups = new Map<string, string[]>()
    let same = true
    for (const item of items) {
      const { name, alias } = splitAlias(item)
      const module = name && !base.target.endsWith('.py') ? moduleIn(base.target, [name], before) : null
      let from = newIdOf(base.target)
      let text = item
      if (module) {
        const moved = newIdOf(module)
        const newName = nameOf(moved).replace(/\.py$/, '')
        from = dirOf(moved)
        if (!isName(newName)) from = '?'
        if (newName !== name) text = `${newName} as ${alias ?? name}`
      }
      const line = from === '' && module ? 'import ' : write(written, from, newRoot, change)
      if (line === null) {
        broken = true
        return null
      }
      if (line !== written || text !== item) same = false
      groups.set(line, [...(groups.get(line) ?? []), text])
    }
    if (same) return null
    const [only] = groups.keys()
    if (groups.size === 1 && only !== 'import ' && groups.get(only)!.every((text, i) => text === items[i])) return [`from ${only} import ${list}`]
    if (list.includes('#')) {
      // The comments would be lost.
      broken = true
      return null
    }
    return [...groups].map(([module, names]) => (module === 'import ' ? `import ${names.join(', ')}` : `from ${module} import ${names.join(', ')}`))
  }

  let next = content.replace(STATEMENT, (all, start: string, indent: string, modules?: string, from?: string, list?: string) => {
    const end = /\s*$/.exec(all)![0]
    if (modules !== undefined) return `${start}${indent}import ${importList(modules.trimEnd())}${end}`
    const lines = fromImport(from!.replace(/\s/g, ''), list!.trim())
    if (!lines) return all
    return start + indent + lines.join(start === '' ? newline + indent : '; ') + end
  })
  if (renamed.length > 0) {
    const uses = renamed.map(([name]) => name.replaceAll('.', '\\.')).sort((a, b) => b.length - a.length)
    const use = `(?<![\\w.])(?:${uses.join('|')})(?=\\s*\\.)`
    const newName = (name: string) => renamed.find(([from]) => from === name)![1]
    next = next.replace(new RegExp(`(${LITERAL})|${use}`, 'g'), (all, literal?: string) =>
      literal === undefined ? newName(all) : /^[rR]?[fF]/.test(literal) ? literal.replace(new RegExp(use, 'g'), newName) : literal
    )
  }
  return { content: next, broken }
}
