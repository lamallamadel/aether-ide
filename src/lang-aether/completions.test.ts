import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import { aether } from './index'
import { aetherCompletions } from './completions'

function makeContext(doc: string, pos?: number): CompletionContext {
  const state = EditorState.create({ doc })
  return new CompletionContext(state, pos ?? doc.length, false)
}

function makeExplicitContext(doc: string, pos?: number): CompletionContext {
  const state = EditorState.create({ doc })
  return new CompletionContext(state, pos ?? doc.length, true)
}

describe('aetherCompletions', () => {
  it('returns null for empty non-explicit context', () => {
    const ctx = makeContext('')
    const result = aetherCompletions(ctx)
    expect(result).toBeNull()
  })

  it('returns completions for explicit trigger', () => {
    const ctx = makeExplicitContext('')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    expect(result!.options.length).toBeGreaterThan(20)
  })

  it('includes Aether keywords', () => {
    const ctx = makeExplicitContext('f')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    const labels = result!.options.map((o) => o.label)
    expect(labels).toContain('fn')
    expect(labels).toContain('for')
  })

  it('includes agent builtins', () => {
    const ctx = makeExplicitContext('N')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    const labels = result!.options.map((o) => o.label)
    expect(labels).toContain('Next')
    expect(labels).toContain('Finish')
    expect(labels).toContain('Fault')
  })

  it('includes type completions', () => {
    const ctx = makeExplicitContext('i')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    const labels = result!.options.map((o) => o.label)
    expect(labels).toContain('i32')
    expect(labels).toContain('i64')
  })

  it('includes annotations after @', () => {
    const ctx = makeExplicitContext('@n')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    const labels = result!.options.map((o) => o.label)
    expect(labels).toContain('@node')
    expect(labels).toContain('@reducer')
  })

  it('includes snippets', () => {
    const ctx = makeExplicitContext('state')
    const result = aetherCompletions(ctx)
    expect(result).not.toBeNull()
    const labels = result!.options.map((o) => o.label)
    expect(labels).toContain('state struct')
    expect(labels).toContain('state')
  })

  it('offers attributes only after @, and names of the file', () => {
    expect(aetherCompletions(makeContext('@n'))!.options.every((o) => o.label.startsWith('@'))).toBe(true)
    const doc = 'fn compute_total() {}\ncomp'
    const labels = aetherCompletions(makeContext(doc))!.options.map((o) => o.label)
    expect(labels).toContain('compute_total')
    expect(labels).not.toContain('comp')
    expect(aetherCompletions(makeContext('12'))).toBeNull()
  })

  it('stays silent in comments and strings', () => {
    const at = (doc: string) => aetherCompletions(new CompletionContext(EditorState.create({ doc, extensions: aether() }), doc.length, false))
    expect(at('// st')).toBeNull()
    expect(at('let a = "st')).toBeNull()
    expect(at('st')).not.toBeNull()
  })

  it('inserts templates without leaving their marks in the text', () => {
    const options = aetherCompletions(makeExplicitContext(''))!.options
    for (const option of options.filter((o) => typeof o.apply === 'function')) {
      const view = new EditorView()
      ;(option.apply as (v: EditorView, c: typeof option, from: number, to: number) => void)(view, option, 0, 0)
      expect(view.state.doc.length).toBeGreaterThan(0)
      expect(view.state.doc.toString()).not.toMatch(/[$]|\}\}$/)
      view.destroy()
    }
  })
})
