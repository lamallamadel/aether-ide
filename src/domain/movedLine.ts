const linesOf = (text: string) => text.split(/\r\n?|\n/)

/** Where a line of `before`, counted from 0, is in `after`; the nearest place if it is gone. */
export function movedLine(before: string, after: string, line: number): number {
  const old = linesOf(before)
  const now = linesOf(after)
  const shortest = Math.min(old.length, now.length)
  let start = 0
  while (start < shortest && old[start] === now[start]) start++
  if (line < start) return line
  let same = 0
  while (same < shortest - start && old[old.length - 1 - same] === now[now.length - 1 - same]) same++
  const added = now.length - old.length
  if (line >= old.length - same) return line + added

  // Between the first change and the last one: the same text, if it is still there.
  const end = now.length - same
  // A line such as "}" is told from the others by its neighbours.
  const score = (at: number) =>
    (old[line - 1] === now[at - 1] ? 1 : 0) + (old[line + 1] === now[at + 1] ? 1 : 0) - Math.abs(at - line) / (now.length + old.length)
  let best = -1
  if (old[line]?.trim()) {
    for (let at = start; at < end; at++) {
      if (now[at] === old[line] && (best < 0 || score(at) > score(best))) best = at
    }
  }
  return best >= 0 ? best : Math.min(line, Math.max(start, end - 1), now.length - 1)
}
