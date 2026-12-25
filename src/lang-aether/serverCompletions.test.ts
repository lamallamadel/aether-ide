import { completionStatus, currentCompletions, startCompletion, acceptCompletion, autocompletion, CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { expect, it, vi } from 'vitest'
import { aetherCompletionServer, aetherCompletionSource, type ServerCompletion } from './completions'
import { aether } from './index'

const item = (label: string, kind: number, detail = '', rank = 1): ServerCompletion => ({ label, kind, detail, sortText: `${rank}${label}` })
const FIELD = 5, FUNCTION = 3, VARIANT = 20, KEYWORD = 14

function ask(doc: string, answer: ServerCompletion[] | Error, explicit = false) {
  const server = vi.fn(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  const pos = doc.includes('¦') ? doc.indexOf('¦') : doc.length
  const state = EditorState.create({ doc: doc.replace('¦', ''), extensions: [aether(), aetherCompletionServer.of(server)] })
  const result = aetherCompletionSource(new CompletionContext(state, pos, explicit)) as Promise<CompletionResult | null>
  return { server, result: Promise.resolve(result) }
}
const labels = async (r: Promise<CompletionResult | null>) => (await r)?.options.map((o) => o.label)

it('offers what the server knows, with types, and not every name of the file', async () => {
  const { result, server } = ask('let other = 1\np.¦', [item('x', FIELD, 'i32'), item('y', FIELD, 'i32')])
  expect(await result).toMatchObject({ from: 16, options: [{ label: 'x', type: 'property', detail: 'i32' }, { label: 'y' }] })
  expect(server).toHaveBeenCalledExactlyOnceWith(expect.anything(), 16)
})

it('asks inside a format string and an import, but not for each space', async () => {
  expect(await labels(ask('f"{p.¦}"', [item('x', FIELD)]).result)).toEqual(['x'])
  expect(await labels(ask('import "¦"', [item('util.aether', 9)]).result)).toEqual(['util.aether'])
  const space = ask('let a = ¦', [item('x', FIELD)])
  expect(await space.result).toBeNull()
  expect(space.server).not.toHaveBeenCalled()
})

it('shows nothing where the server says that nothing fits', async () => {
  expect(await ask('let na¦', []).result).toBeNull()
})

it('keeps the templates that fit the place', async () => {
  const statement = await labels(ask('  ma¦', [item('match', KEYWORD, '', 3), item('Next', KEYWORD, '', 3)]).result)
  expect(statement).toEqual(['match', 'Next', 'match block'])
  const top = await labels(ask('f¦', [item('fn', KEYWORD), item('struct', KEYWORD)]).result)
  expect(top).toEqual(expect.arrayContaining(['fn', 'fn main', '@node fn', 'struct block']))
  expect(await labels(ask('impl P { f¦', [item('fn', KEYWORD)]).result)).toEqual(['fn'])
})

it('puts what is near first', async () => {
  const options = (await ask('a¦', [item('mine', 6, 'i32', 0), item('raw', FUNCTION, 'extern fn raw()', 4)]).result)!.options
  expect(options[0].boost).toBeGreaterThan(options[1].boost!)
})

it('does without the server when it cannot answer', async () => {
  expect(await labels(ask('fn compute() {}\ncomp¦', new Error('not running')).result)).toContain('compute')
  const state = EditorState.create({ doc: 'ma', extensions: aether() })
  expect(await aetherCompletionSource(new CompletionContext(state, 2, false))).toMatchObject({ from: 0 })
})

it('writes the parentheses of a call, unless they are there', async () => {
  const insert = async (doc: string, answer: ServerCompletion) => {
    const pos = doc.indexOf('¦')
    const view = new EditorView({
      doc: doc.replace('¦', ''), selection: { anchor: pos },
      extensions: [aether(), autocompletion({ interactionDelay: 0 }), aetherCompletionServer.of(async () => [answer])],
    })
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    expect(currentCompletions(view.state)).toHaveLength(1)
    acceptCompletion(view)
    const { head } = view.state.selection.main
    const text = view.state.doc.toString()
    view.destroy()
    return `${text.slice(0, head)}¦${text.slice(head)}`
  }
  expect(await insert('hel¦', item('helper', FUNCTION, 'fn helper(a: i32) -> i32'))).toBe('helper(¦)')
  expect(await insert('hel¦', item('helper', FUNCTION, 'fn helper() -> i32'))).toBe('helper()¦')
  expect(await insert('s.su¦', item('sum', 2, 'fn sum(self) -> i32'))).toBe('s.sum()¦')
  expect(await insert('hel¦(1)', item('helper', FUNCTION, 'fn helper(a: i32)'))).toBe('helper¦(1)')
  expect(await insert('Li¦', item('Line', VARIANT, 'Shape::Line(Point, i32)'))).toBe('Line(¦)')
  expect(await insert('Do¦', item('Dot', VARIANT, 'Shape::Dot'))).toBe('Dot¦')
  expect(await insert('Node::¦', item('start', FUNCTION, 'fn start(mut s: S) -> Transition'))).toBe('Node::start¦')
})

it('adds the import that a name needs, and undoes both at once', async () => {
  const at = { line: 1, character: 0 }
  const additionalTextEdits = [{ range: { start: at, end: at }, newText: 'import util\n' }]
  const choose = async (last: string, answer: ServerCompletion) => {
    const doc = `import std.io\nfn main() {\n  ${last}`
    const view = new EditorView({
      doc, selection: { anchor: doc.length },
      extensions: [aether(), history(), autocompletion({ interactionDelay: 0 }), aetherCompletionServer.of(async () => [answer])],
    })
    startCompletion(view)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    acceptCompletion(view)
    const { head } = view.state.selection.main
    const text = view.state.doc.toString()
    undo(view)
    expect(view.state.doc.toString()).toBe(doc)
    view.destroy()
    return `${text.slice(0, head)}¦${text.slice(head)}`
  }
  const start = 'import std.io\nimport util\nfn main() {\n  '
  expect(await choose('tw', { ...item('twice', FUNCTION, 'fn twice(n: i32) -> i32 · import util', 5), additionalTextEdits })).toBe(`${start}twice(¦)`)
  expect(await choose('no', { ...item('now', FUNCTION, 'fn now() -> i64 · import util', 5), additionalTextEdits })).toBe(`${start}now()¦`)
  expect(await choose('Po', { ...item('Point', 22, 'struct Point · import util', 5), additionalTextEdits })).toBe(`${start}Point¦`)
  expect(await choose('No', { ...item('None', VARIANT, 'Option::None · import util', 5), additionalTextEdits })).toBe(`${start}None¦`)
})
