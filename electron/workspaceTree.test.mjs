// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { LIMITS, readWorkspaceTree } from './workspaceTree.mjs'

let dir
const put = (file, data) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(path.join(dir, file), data)
}
beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'tree é '))
  put('a/b/c/deep.aether', 'fn')
  put('z.txt', '\uFEFFé\r\n')
  put('photo.dat', Buffer.from([1, 0, 2]))
  put('latin.txt', Buffer.from([0x63, 0xe9]))
  put('big.txt', 'x'.repeat(200))
  put('node_modules/x/i.js', 'no')
  put('pkg/Wind.toml', '')
  put('pkg/target/out.txt', 'no')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const all = (nodes) => nodes.flatMap((n) => (n.type === 'file' ? [n] : all(n.children)))
const read = async (limits = {}) => {
  const { files, truncated } = await readWorkspaceTree(dir, 'w', { ...LIMITS, ...limits })
  return { truncated, files: Object.fromEntries(all(files).map((f) => [f.id, f])) }
}

it('reads text as it is, and says why other files cannot be edited', async () => {
  const { files, truncated } = await read({ fileBytes: 100 })
  expect(truncated).toBe(false)
  expect(Object.keys(files).sort()).toEqual(['a/b/c/deep.aether', 'big.txt', 'latin.txt', 'photo.dat', 'pkg/Wind.toml', 'z.txt'])
  expect(files['z.txt'].content).toBe('\uFEFFé\r\n')
  expect(files['a/b/c/deep.aether']).toMatchObject({ content: 'fn', language: 'aether', parentId: 'a/b/c' })
  for (const id of ['big.txt', 'latin.txt', 'photo.dat']) expect(files[id]).toMatchObject({ content: '', unavailable: expect.any(String) })
})

it('keeps the files near the top when there are too many, and says so', async () => {
  const { files, truncated } = await read({ files: 5 })
  expect(truncated).toBe(true)
  expect(files).toHaveProperty(['z.txt'])
  expect(files).not.toHaveProperty(['a/b/c/deep.aether'])
  expect((await read({ depth: 1 })).truncated).toBe(true)
  expect((await read({ totalBytes: 50 })).truncated).toBe(true)
})
