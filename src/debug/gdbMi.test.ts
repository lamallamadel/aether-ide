import { describe, expect, it } from 'vitest'
import { miQuote, parseMi } from './gdbMi'

describe('parseMi', () => {
  it('reads nested answers', () => {
    expect(parseMi('12^done,stack=[frame={level="0",func="a"},frame={level="1",func="b"}],n=[],t={}')).toEqual({
      token: 12, kind: '^', name: 'done',
      results: { stack: [{ level: '0', func: 'a' }, { level: '1', func: 'b' }], n: [], t: {} },
    })
    expect(parseMi('*stopped,reason="exited",exit-code="03"')).toEqual({
      token: null, kind: '*', name: 'stopped', results: { reason: 'exited', 'exit-code': '03' },
    })
  })

  it('reads accents, which gdb writes as bytes', () => {
    expect(parseMi('*stopped,file="p \\303\\251/a\\"b\\\\.aether"')!.results.file).toBe('p é/a"b\\.aether')
  })

  it('ignores what a program could print', () => {
    for (const text of ['', 'hello', '^', '*stopped,reason=', '(gdb) ', '~"text\\n"']) expect(parseMi(text)).toBeNull()
  })
})

it('quotes a path for a command', () => {
  expect(miQuote('/w é/a "b"\\c')).toBe('"/w é/a \\"b\\"\\\\c"')
})
