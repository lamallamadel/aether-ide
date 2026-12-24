import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { formattingChanges, offsetAt } from './textChanges'

describe('formattingChanges', () => {
  const apply = (from: string, to: string) =>
    ChangeSet.of(formattingChanges(from, to), from.length).apply(Text.of(from.split('\n'))).toString()

  it('always gives the wanted text', () => {
    const cases = [
      ['', ''], ['', ' a'], ['a \n', 'a'], ['fn f(a:i32){\nreturn a}\n\n\n', 'fn f(a: i32) {\n    return a\n}\n'],
      ['  x', 'x'], ['a b', 'a c'], ['f(a,)', 'f(a)'], ['a', ''], ['\n\n', '\n'],
    ]
    for (const [from, to] of cases) expect(apply(from, to)).toBe(to)
    expect(formattingChanges('a  b', 'a  b')).toEqual([])
  })

  it('keeps the cursor on the same word', () => {
    const from = 'fn f(a:i32){\nreturn value\n}'
    const to = 'fn f(a: i32) {\n    return value\n}\n'
    const at = ChangeSet.of(formattingChanges(from, to), from.length).mapPos(from.indexOf('value'), 1)
    expect(to.slice(at, at + 5)).toBe('value')
  })
})

it('offsetAt stays inside the text', () => {
  const doc = Text.of(['ab', 'c'])
  expect(offsetAt(doc, { line: 1, character: 0 })).toBe(3)
  expect(offsetAt(doc, { line: 0, character: 99 })).toBe(2)
  expect(offsetAt(doc, { line: 9, character: 0 })).toBe(4)
})
