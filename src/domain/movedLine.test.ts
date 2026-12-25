import { expect, it } from 'vitest'
import { movedLine } from './movedLine'

const text = (s: string) => s.split(' ').join('\n')

it('follows a line when lines come or go before it', () => {
  expect(movedLine(text('a b c d'), text('x y a b c d'), 2)).toBe(4)
  expect(movedLine(text('a b c d'), text('c d'), 3)).toBe(1)
  expect(movedLine(text('a b c d'), text('a b c d e'), 1)).toBe(1)
  expect(movedLine('a\r\nb\r\nc', 'x\na\nb\nc', 1)).toBe(2)
})

it('finds a line between two changes, the nearest one if there are several', () => {
  expect(movedLine(text('a b c d e'), text('x a b c d y e z'), 2)).toBe(3)
  expect(movedLine(text('a } b } c'), text('x a } b } c y'), 3)).toBe(4)
})

it('stays near a line that changed or went away', () => {
  expect(movedLine(text('a b c'), text('a B c'), 1)).toBe(1)
  expect(movedLine(text('a b c'), text('a c'), 1)).toBe(1)
  expect(movedLine(text('a b c'), '', 2)).toBe(0)
})
