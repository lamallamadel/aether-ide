/** Exact text search in the files of the open folder. */

export type SearchOptions = { matchCase?: boolean; matchWholeWord?: boolean; limit?: number }
/** One per line. `line` and `character` count from 0, like the editor's positions. */
export type TextMatch = { fileId: string; line: number; character: number; text: string }

const SLICE_MS = 10
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function searchPattern(query: string, { matchCase, matchWholeWord }: SearchOptions): RegExp {
  const word = '[\\p{L}\\p{N}_]'
  const text = matchWholeWord ? `(?<!${word})${escape(query)}(?!${word})` : escape(query)
  return new RegExp(text, matchCase ? 'gu' : 'giu')
}

/** Works in short slices so that typing stays smooth. `isCancelled` stops an outdated search. */
export async function searchText(
  files: Iterable<{ fileId: string; content: string }>,
  query: string,
  options: SearchOptions = {},
  isCancelled: () => boolean = () => false
): Promise<{ matches: TextMatch[]; truncated: boolean }> {
  const limit = options.limit ?? 1000
  const pattern = searchPattern(query, options)
  const matches: TextMatch[] = []
  let sliceEnd = performance.now() + SLICE_MS

  for (const { fileId, content } of files) {
    if (performance.now() > sliceEnd) {
      await new Promise((resolve) => setTimeout(resolve))
      sliceEnd = performance.now() + SLICE_MS
    }
    if (isCancelled()) break
    let line = 0
    let counted = 0
    pattern.lastIndex = 0
    for (let found = pattern.exec(content); found; found = pattern.exec(content)) {
      if (matches.length >= limit) return { matches, truncated: true }
      for (let at = content.indexOf('\n', counted); at !== -1 && at < found.index; at = content.indexOf('\n', counted)) {
        line++
        counted = at + 1
      }
      const end = content.indexOf('\n', found.index)
      const lineEnd = end === -1 ? content.length : end
      matches.push({ fileId, line, character: found.index - counted, text: content.slice(counted, lineEnd).replace(/\r$/, '') })
      if (end === -1) break
      pattern.lastIndex = lineEnd + 1
    }
  }
  return { matches, truncated: false }
}

/** The part of a long line around a match, without its indentation. */
export function excerpt(text: string, character: number, length = 240): string {
  const indent = text.length - text.trimStart().length
  if (text.length - indent <= length) return text.trim()
  const start = Math.max(indent, character - 60)
  return `${start > indent ? '…' : ''}${text.slice(start, start + length)}…`
}
