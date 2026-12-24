/** Paths as the open folder names them: `src/main.aether`, and '' for the folder itself. */

export interface Known {
  files: Set<string>
  /** Files and folders. */
  all: Set<string>
}

/** What a language needs to correct one file. */
export interface Change {
  oldDir: string
  newDir: string
  before: Known
  now: Known
  newIdOf: (id: string) => string
}

/** `broken` when something points at a file that moved, but cannot be written. */
export type Rewrite = (content: string, change: Change) => { content: string; broken: boolean }

export const dirOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const extensionOf = (path: string) => /\.[^./]+$/.exec(path)?.[0] ?? ''

/** `path` seen from the folder `dir`, or null when it leaves the open folder. */
export function join(dir: string, path: string): string | null {
  if (path.startsWith('/')) return null
  const parts = dir.split('/').filter(Boolean)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return null
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

export function relative(dir: string, target: string): string {
  const from = dir.split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)
  let same = 0
  while (same < from.length && same < to.length && from[same] === to[same]) same++
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/') || '.'
}

const climbs = (path: string) => path.split('/').filter((part) => /^["']?\.\.$/.test(part)).length

export interface Pattern {
  /** Its first group is what comes before the path, its second one the path. */
  find: RegExp
  resolve: (written: string, dir: string, known: Known) => string | null
  /** Where else it may have been read from; new paths never rely on it. */
  fallback?: (written: string, known: Known) => string | null
  /** Ways to write a path to `target`, the closest to `written` first. */
  write: (written: string, dir: string, target: string) => string[]
}

/** For languages where each reference is one path, whatever stands around it. */
export const rewritePattern =
  ({ find, resolve, fallback, write }: Pattern): Rewrite =>
  (content, { oldDir, newDir, before, now, newIdOf }) => {
    let broken = false
    const next = content.replace(find, (all, head: string, written: string) => {
      const oldTarget = resolve(written, oldDir, before) ?? fallback?.(written, before) ?? null
      if (oldTarget === null) return all
      const target = newIdOf(oldTarget)
      if (target === oldTarget && newDir === oldDir) return all
      const isRight = (text: string) => resolve(text, newDir, now) === target
      // Still right, but `../src/a` can be `./a` for a file that is now in src.
      const detour = climbs(written) > climbs(relative(newDir, target))
      if (isRight(written) && !detour) return all
      const text = write(written, newDir, target).find(isRight)
      if (text === undefined && !isRight(written)) broken = true
      return text === undefined ? all : head + text
    })
    return { content: next, broken }
  }

/** A plain path to a file or a folder, from the folder of the file that holds it. */
function plainPath(find: RegExp, kind: 'text' | 'link' | 'url'): Rewrite {
  const decode = (text: string) => {
    if (kind === 'text') return text
    try {
      return decodeURI(text)
    } catch {
      return text
    }
  }
  return rewritePattern({
    find,
    resolve(written, dir, known) {
      const id = join(dir, decode(written))
      return id && known.all.has(id) ? id : null
    },
    write(written, dir, target) {
      const path = relative(dir, target)
      const text = (written.startsWith('./') && !path.startsWith('../') ? './' : '') + path + (written.endsWith('/') ? '/' : '')
      if (kind === 'text') return /["\\\n]/.test(text) ? [] : [text]
      const special = kind === 'link' ? /[\s"()<>%#?]/g : /[\s"'()<>%#?]/g
      return [text.replace(special, (char) => `%${char.charCodeAt(0).toString(16)}`)]
    },
  })
}

/** Only keys that hold paths: a package may well be called `src`. */
export const toml = plainPath(/((?:\bpath\s*=\s*|(?<=\b(?:members|exclude)\s*=\s*\[[^\]]*))")([^"\\\n]+)(?=")/g, 'text')
/** Without `./`, a string of a JSON file may be anything. */
export const json = plainPath(/(")(\.\.?\/[^"\\\n]*)(?=")/g, 'text')
export const c = plainPath(/(#[ \t]*include[ \t]*")([^"\n]+)(?=")/g, 'text')
export const markdown = plainPath(/(\]\(\s*<?|^\[[^\]\n]+\]:[ \t]*<?)([^\s<>()#?:"]+)/gm, 'link')
export const html = plainPath(/(\b(?:src|href)\s*=\s*["'])([^"'#?:]+)/g, 'url')
export const css = plainPath(/(\burl\(\s*["']?|@import\s+["'])([^"'()#?:]+)/g, 'url')
