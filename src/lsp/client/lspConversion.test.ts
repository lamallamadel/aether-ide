import { describe, expect, it } from 'vitest'
import { fileUri, sameUri, toEditorSymbols } from './lspConversion'

describe('file URIs', () => {
  it('escapes names and accepts Windows folders', () => {
    expect(fileUri('/home/a b', 'src/é#1.aether')).toBe('file:///home/a%20b/src/%C3%A9%231.aether')
    expect(fileUri('C:\\work\\', 'src\\m.aether')).toBe('file:///C:/work/src/m.aether')
  })

  it('compares them once decoded', () => {
    expect(sameUri('file:///a/(b).aether', 'file:///a/%28b%29.aether')).toBe(true)
    expect(sameUri('file:///a/b', 'file:///a/c')).toBe(false)
    expect(sameUri('file:///100%', 'file:///a')).toBe(false)
  })
})

it('turns nested symbols into offsets', () => {
  const at = (line: number, character: number) => ({ line, character })
  const text = 'impl A {\r\n  fn f() {}\r\n}'
  const symbols = toEditorSymbols(text, [
    {
      name: 'A', kind: 23,
      range: { start: at(0, 0), end: at(2, 1) }, selectionRange: { start: at(0, 5), end: at(0, 6) },
      children: [{ name: 'f', kind: 6, range: { start: at(1, 2), end: at(1, 11) }, selectionRange: { start: at(1, 5), end: at(1, 6) } }],
    },
  ])
  expect(symbols).toEqual([
    { kind: 'class', name: 'A', startIndex: 5, endIndex: text.length },
    { kind: 'function', name: 'f', startIndex: text.indexOf('f()'), endIndex: text.indexOf('{}') + 2 },
  ])
})
