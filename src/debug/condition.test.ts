import { expect, it } from 'vitest'
import { gdbCondition } from './condition'

it('writes an Aether condition the way gdb reads it', () => {
  expect(gdbCondition('i == 3 && !done')).toBe('i == 3 && !done')
  expect(gdbCondition('s.ok == true || false')).toBe('s.ok == 1 || 0')
  expect(gdbCondition('color == Color::Green')).toBe('color == Green')
  expect(gdbCondition('s.tags.len() > 2')).toBe('s.tags.len > 2')
  expect(gdbCondition('v[i + 1] <= 4')).toBe('v.data[i + 1] <= 4')
  expect(gdbCondition('s.name == "true [x]"')).toBe('$_streq(s.name, "true [x]")')
  expect(gdbCondition('"a" != s.tags[0] && n >= 1')).toBe('!$_streq(s.tags.data[0], "a") && n >= 1')
})

it('refuses what would change the program', () => {
  expect(() => gdbCondition('n = 3')).toThrow('==')
  expect(() => gdbCondition('n += 3')).toThrow()
  expect(() => gdbCondition('n++ == 3')).toThrow()
  expect(() => gdbCondition('twice(n) == 4')).toThrow('call')
})
