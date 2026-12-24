import { describe, expect, it } from 'vitest'
import { excerpt, searchText } from './textSearch'

const files = [
  { fileId: 'a', content: 'one\r\n  Été one one\r\nclone' },
  { fileId: 'b', content: 'a.b(c)\n' },
]
const places = async (query: string, options = {}) =>
  (await searchText(files, query, options)).matches.map((m) => `${m.fileId}:${m.line}:${m.character}`)

describe('searchText', () => {
  it('finds each line once, at the right place', async () => {
    expect(await places('one')).toEqual(['a:0:0', 'a:1:6', 'a:2:2'])
    expect((await searchText(files, 'été')).matches[0].text).toBe('  Été one one')
    expect(await places('a.b(')).toEqual(['b:0:0'])
    expect(await places('axb')).toEqual([])
  })

  it('follows its options', async () => {
    expect(await places('one', { matchWholeWord: true })).toEqual(['a:0:0', 'a:1:6'])
    expect(await places('t', { matchWholeWord: true })).toEqual([])
    expect(await places('été', { matchCase: true })).toEqual([])
    const limited = await searchText(files, 'one', { limit: 2 })
    expect(limited).toMatchObject({ truncated: true, matches: { length: 2 } })
    expect((await searchText(files, 'one', { limit: 3 })).truncated).toBe(false)
  })

  it('handles thousands of files', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ fileId: `${i}`, content: `${'line\n'.repeat(50)}needle ${i}` }))
    const { matches } = await searchText(many, 'needle 4999')
    expect(matches).toEqual([{ fileId: '4999', line: 50, character: 0, text: 'needle 4999' }])
  })
})

it('excerpt shows the match of a long line', () => {
  expect(excerpt('    short', 4)).toBe('short')
  expect(excerpt(`${'x'.repeat(5000)}needle${'y'.repeat(5000)}`, 5000)).toContain('needle')
})
