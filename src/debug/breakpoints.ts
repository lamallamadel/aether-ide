/** The breakpoints of each file, kept on this machine for each folder. */
export type Breakpoint = {
  /** Stays the same when the line moves. */
  id: number
  /** Counted from 1, as gdb does. */
  line: number
}
export type Breakpoints = Record<string, Breakpoint[]>

const STORAGE_KEY = 'aether-ide.breakpoints'
let lastId = 0

type Stored = Record<string, Record<string, number[]>>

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
    const usable = lines.filter((line) => Number.isInteger(line) && line > 0)
    if (usable.length > 0) found[fileId] = usable.map((line) => ({ id: ++lastId, line }))
  }
  return found
}

export function keepBreakpoints(folder: string, breakpoints: Breakpoints) {
  const all = stored()
  const files = Object.entries(breakpoints).filter(([, list]) => list.length > 0)
  if (files.length > 0) all[folder] = Object.fromEntries(files.map(([id, list]) => [id, list.map((b) => b.line)]))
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

/** Moves each one with `lineAfter`; two that meet become one. */
export function movedBreakpoints(list: Breakpoint[], lineAfter: (line: number) => number): Breakpoint[] {
  const moved = list.map((b) => {
    const line = lineAfter(b.line)
    return line === b.line ? b : { ...b, line }
  })
  if (moved.every((b, i) => b === list[i])) return list
  return ordered(moved.filter((b, i) => moved.findIndex((other) => other.line === b.line) === i))
}
