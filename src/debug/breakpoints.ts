/** The breakpoints of each file, kept on this machine for each folder. */
export type Breakpoint = {
  /** Stays the same when the line moves. */
  id: number
  /** Counted from 1, as gdb does. */
  line: number
  /** The program stops only if it holds; written as in Aether. */
  condition?: string
}
export type Breakpoints = Record<string, Breakpoint[]>

const STORAGE_KEY = 'aether-ide.breakpoints'
let lastId = 0

/** The line alone when there is no condition. */
type StoredBreakpoint = number | { line: number; condition: string }
type Stored = Record<string, Record<string, StoredBreakpoint[]>>

function stored(): Stored {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}')
    return value && typeof value === 'object' ? (value as Stored) : {}
  } catch {
    return {}
  }
}

export function storedBreakpoints(folder: string): Breakpoints {
  const found: Breakpoints = {}
  for (const [fileId, lines] of Object.entries(stored()[folder] ?? {})) {
    if (!Array.isArray(lines)) continue
    const usable = lines
      .map((kept) => (typeof kept === 'object' && kept ? { line: kept.line, condition: String(kept.condition) } : { line: kept as number }))
      .filter(({ line }) => Number.isInteger(line) && line > 0)
    if (usable.length > 0) found[fileId] = usable.map((b) => ({ id: ++lastId, ...b }))
  }
  return found
}

export function keepBreakpoints(folder: string, breakpoints: Breakpoints) {
  const all = stored()
  const files = Object.entries(breakpoints).filter(([, list]) => list.length > 0)
  if (files.length > 0) all[folder] = Object.fromEntries(files.map(([id, list]) => [id, list.map(({ line, condition }) => (condition ? { line, condition } : line))]))
  else delete all[folder]
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Without storage, they last until the window closes.
  }
}

const ordered = (list: Breakpoint[]) => [...list].sort((a, b) => a.line - b.line)

export const toggled = (list: Breakpoint[], line: number): Breakpoint[] =>
  list.some((b) => b.line === line) ? list.filter((b) => b.line !== line) : ordered([...list, { id: ++lastId, line }])

/** Sets the breakpoint too if there was none. It gets a new id: gdb has to take it again. */
export function withCondition(list: Breakpoint[], line: number, condition: string): Breakpoint[] {
  const wanted = condition.trim()
  const old = list.find((b) => b.line === line)
  if (old && (old.condition ?? '') === wanted) return list
  return ordered([...list.filter((b) => b !== old), { id: ++lastId, line, ...(wanted ? { condition: wanted } : {}) }])
}

/** Moves each one with `lineAfter`; two that meet become one. */
export function movedBreakpoints(list: Breakpoint[], lineAfter: (line: number) => number): Breakpoint[] {
  const moved = list.map((b) => {
    const line = lineAfter(b.line)
    return line === b.line ? b : { ...b, line }
  })
  if (moved.every((b, i) => b === list[i])) return list
  return ordered(moved.filter((b, i) => moved.findIndex((other) => other.line === b.line) === i))
}
