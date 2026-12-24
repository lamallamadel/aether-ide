/** Keeps imports and paths right when files get another path. */
import { isInside, movedId } from '../fileTree'
import { c, css, dirOf, html, json, markdown, nameOf, toml, type Known, type Rewrite } from './paths'
import { python } from './python'
import { aether, script } from './scripts'

export type Move = { from: string; to: string }
type Entry = { id: string; content: string; folder?: boolean }
export interface Updates {
  updates: { id: string; content: string }[]
  /** Files that name something that moved, in a way that could not be corrected. */
  broken: string[]
}

const LANGUAGES: [RegExp, Rewrite][] = [
  [/\.aether$/, aether],
  [/\.[cm]?[jt]sx?$/, script],
  [/\.py$/, python],
  [/(^|\/)(Wind|Cargo)\.toml$/, toml],
  [/\.json$/, json],
  [/\.mdx?$/, markdown],
  [/\.html?$/, html],
  [/\.css$/, css],
  [/\.(c|h|cc|hh|cpp|hpp|cxx|hxx)$/, c],
]

const known = (entries: { id: string; folder?: boolean }[]): Known => ({
  files: new Set(entries.flatMap(({ id, folder }) => (folder ? [] : [id]))),
  all: new Set(entries.map(({ id }) => id)),
})

function rewriteAll(entries: Entry[], files: Entry[], before: Known, oldIdOf: (id: string) => string, newIdOf: (id: string) => string): Updates {
  const result: Updates = { updates: [], broken: [] }
  const now = known(entries)
  for (const { id, content } of files) {
    const rewrite = LANGUAGES.find(([name]) => name.test(id))?.[1]
    if (!rewrite || !content) continue
    const next = rewrite(content, { oldDir: dirOf(oldIdOf(id)), newDir: dirOf(id), before, now, newIdOf })
    if (next.broken) result.broken.push(id)
    if (next.content !== content) result.updates.push({ id, content: next.content })
  }
  return result
}

/** The files that have to change after `moves`; `entries` have their new paths. */
export function updatesAfterMove(entries: Entry[], moves: Move[]): Updates {
  const oldIdOf = (id: string) => moves.reduceRight((path, move) => movedId(path, move.to, move.from), id)
  const newIdOf = (id: string) => moves.reduce((path, move) => movedId(path, move.from, move.to), id)
  // A file that stays has to change only if it names what moved.
  const names = moves.map((m) => nameOf(m.from).replace(/(\.d\.ts|(?<=.)\.[^.]+)$/, ''))
  const mayChange = ({ id, content }: Entry) =>
    moves.some((m) => isInside(id, m.to)) ||
    names.some((name) => name === 'index' || content.includes(name) || content.includes(encodeURI(name)) || content.includes(name.replaceAll(' ', '%20')))
  const before = known(entries.map(({ id, folder }) => ({ id: oldIdOf(id), folder })))
  return rewriteAll(entries, entries.filter(mayChange), before, oldIdOf, newIdOf)
}

/** The copies that have to change to go on naming what the originals name. */
export function updatesAfterCopy(entries: Entry[], copies: Move[]): Updates {
  const isCopy = ({ id }: Entry) => copies.some((m) => isInside(id, m.to))
  const oldIdOf = (id: string) => copies.reduce((path, m) => movedId(path, m.to, m.from), id)
  const newIdOf = (id: string) => copies.reduce((path, m) => movedId(path, m.from, m.to), id)
  return rewriteAll(entries, entries.filter(isCopy), known(entries.filter((e) => !isCopy(e))), oldIdOf, newIdOf)
}
