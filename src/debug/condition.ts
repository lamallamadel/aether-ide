/** Writes an Aether condition the way gdb, which reads C, understands it. */

const TEXT = /"(?:[^"\\]|\\.)*"/g
// Stands for a text while the rest is rewritten; no source can hold it.
const HOLE = '\u0001'
const PLACE = String.raw`[A-Za-z_][\w.]*(?:\[[^\]]*\][\w.]*)*`

/** Throws, with the reason, for what could change the program. */
export function gdbCondition(condition: string): string {
  const texts: string[] = []
  let c = condition.trim().replace(TEXT, (text) => {
    texts.push(text)
    return HOLE
  })
  if (/\+\+|--/.test(c) || /(^|[^=!<>])=(?!=)/.test(c)) throw new Error('A condition cannot change a variable: compare with ==')
  c = c.replace(/\.len\(\)/g, '.len')
  if (/[\w\]]\s*\(/.test(c)) throw new Error('A condition cannot call a function')
  c = c
    .replace(/\btrue\b/g, '1')
    .replace(/\bfalse\b/g, '0')
    .replace(/\b[A-Za-z_]\w*::(\w+)/g, '$1')
    // The elements of a Vec.
    .replace(/([\w\]])\[/g, '$1.data[')
  const same = (sign: string, place: string) => `${sign === '!=' ? '!' : ''}$_streq(${place}, ${HOLE})`
  c = c
    .replace(new RegExp(`(${PLACE})\\s*(==|!=)\\s*${HOLE}`, 'g'), (_, place: string, sign: string) => same(sign, place))
    .replace(new RegExp(`${HOLE}\\s*(==|!=)\\s*(${PLACE})`, 'g'), (_, sign: string, place: string) => same(sign, place))
  return c.replaceAll(HOLE, () => texts.shift()!)
}
