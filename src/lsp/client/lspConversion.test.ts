import { describe, expect, it } from 'vitest'
import { fileIdOfUri, fileUri, hoverParts, pathOfUri, sameUri, toEditorSymbols } from './lspConversion'

describe('file URIs', () => {
  it('escapes names and accepts Windows folders', () => {
    expect(fileUri('/home/a b', 'src/é#1.aether')).toBe('file:///home/a%20b/src/%C3%A9%231.aether')
    expect(fileUri('C:\\work\\', 'src\\m.aether')).toBe('file:///C:/work/src/m.aether')
  })

  it('finds the file of the open folder again', () => {
    expect(fileIdOfUri('/home/a b/', fileUri('/home/a b', 'src/é#1.aether'))).toBe('src/é#1.aether')
    expect(fileIdOfUri('C:\\work', 'file:///c%3A/work/src/m.aether')).toBe('src/m.aether')
    expect(fileIdOfUri('/w', 'file:///w2/a.aether')).toBeNull()
    expect(pathOfUri('file:///lib/a%20b.aether')).toBe('/lib/a b.aether')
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

it('separates code from text in a hover', () => {
  expect(hoverParts({ contents: { value: '```aether\nx: i32\n```\nA *note*' } })).toEqual([
    { code: true, text: 'x: i32' },
    { code: false, text: 'A *note*' },
  ])
  expect(hoverParts({ contents: '' })).toEqual([])
})

it('leaves the full path of a file outside the open folder as it is', () => {
  expect(fileUri('/w', '/lib/std/a b.aether')).toBe('file:///lib/std/a%20b.aether')
  expect(fileUri('C:/w', 'C:/lib/x.aether')).toBe('file:///C:/lib/x.aether')
})
