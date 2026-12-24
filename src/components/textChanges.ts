import type { Text } from '@codemirror/state'

export type TextChange = { from: number; to: number; insert: string }

/** The offset of a place counted from 0, kept inside the text. */
export function offsetAt(doc: Text, { line, character }: { line: number; character: number }): number {
  const l = doc.line(Math.max(1, Math.min(line + 1, doc.lines)))
  // A line after the last one, as in "replace everything", means the end.
  return line + 1 > doc.lines ? doc.length : Math.min(l.from + character, l.to)
}

/** The one replacement that turns `from` into `to`, so that the cursor and the undo history survive. */
export function smallestChange(from: string, to: string): TextChange | null {
  if (from === to) return null
  const shortest = Math.min(from.length, to.length)
  let start = 0
  while (start < shortest && from[start] === to[start]) start++
  let end = 0
  while (end < shortest - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) }
}

const blankEnd = (text: string, at: number) => {
  while (at < text.length && /\s/.test(text[at])) at++
  return at
}

/**
 * The changes that turn `from` into `to`. When only blanks differ, as after formatting,
 * each one is changed on its own, so that the cursor stays on the same word.
 */
export function formattingChanges(from: string, to: string): TextChange[] {
  const changes: TextChange[] = []
  let a = 0
  let b = 0
  for (;;) {
    const aEnd = blankEnd(from, a)
    const bEnd = blankEnd(to, b)
    const insert = to.slice(b, bEnd)
    if (from.slice(a, aEnd) !== insert) changes.push({ from: a, to: aEnd, insert })
    a = aEnd
    b = bEnd
    if (a === from.length && b === to.length) return changes
    if (from[a] !== to[b]) {
      const change = smallestChange(from, to)
      return change ? [change] : []
    }
    a++
    b++
  }
}
