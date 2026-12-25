/** Reads the answers of gdb, in the format of its machine interface. */
export type MiValue = string | MiValue[] | { [name: string]: MiValue }
export type MiResults = Record<string, MiValue>
export type MiRecord = {
  /** The number given to the command, if this is its answer. */
  token: number | null
  /** `^`: an answer. `*`: the program moved or stopped. `=`: news. */
  kind: '^' | '*' | '='
  name: string
  results: MiResults
}

const ESCAPES: Record<string, number> = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, e: 27 }

class Reader {
  private at = 0
  private readonly text: string
  constructor(text: string) {
    this.text = text
  }

  get done() {
    return this.at >= this.text.length
  }

  take(expected: string): boolean {
    if (this.text[this.at] !== expected) return false
    this.at++
    return true
  }

  private must(expected: string) {
    if (!this.take(expected)) throw new Error(`"${expected}" expected`)
  }

  /** Bytes come as octal numbers, and may be parts of one letter. */
  private string(): string {
    this.must('"')
    const bytes: number[] = []
    let from = this.at
    const plain = () => bytes.push(...new TextEncoder().encode(this.text.slice(from, this.at)))
    for (;;) {
      if (this.done) throw new Error('unfinished text')
      const c = this.text[this.at]
      if (c === '"') break
      if (c !== '\\') {
        this.at++
        continue
      }
      plain()
      const octal = /^[0-3][0-7]{2}/.exec(this.text.slice(this.at + 1, this.at + 4))?.[0]
      const next = this.text[this.at + 1] ?? ''
      bytes.push(...(octal ? [parseInt(octal, 8)] : next in ESCAPES ? [ESCAPES[next]] : new TextEncoder().encode(next)))
      this.at += octal ? 4 : 2
      from = this.at
    }
    plain()
    this.at++
    return new TextDecoder().decode(new Uint8Array(bytes))
  }

  private value(): MiValue {
    if (this.take('{')) {
      const inside = this.text[this.at] === '}' ? {} : this.results()
      this.must('}')
      return inside
    }
    if (!this.take('[')) return this.string()
    const items: MiValue[] = []
    if (this.take(']')) return items
    do {
      // `[frame={…},frame={…}]`: the names say nothing more.
      const name = /^[\w-]+=/.exec(this.text.slice(this.at, this.at + 80))?.[0]
      if (name) this.at += name.length
      items.push(this.value())
    } while (this.take(','))
    this.must(']')
    return items
  }

  results(): MiResults {
    const results: MiResults = {}
    do {
      const name = /^[\w-]+=/.exec(this.text.slice(this.at, this.at + 80))?.[0]
      if (!name) throw new Error('a name was expected')
      this.at += name.length
      results[name.slice(0, -1)] = this.value()
    } while (this.take(','))
    return results
  }
}

/** Null for any other text, such as messages for people. */
export function parseMi(line: string): MiRecord | null {
  const start = /^(\d*)([\^*=])([a-z-]+)/.exec(line.trimEnd())
  if (!start) return null
  const [all, token, kind, name] = start
  const rest = line.trimEnd().slice(all.length)
  if (rest && rest[0] !== ',') return null
  try {
    const reader = new Reader(rest.slice(1))
    const results = rest ? reader.results() : {}
    return reader.done ? { token: token ? Number(token) : null, kind: kind as MiRecord['kind'], name, results } : null
  } catch {
    return null
  }
}

export const miQuote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`
