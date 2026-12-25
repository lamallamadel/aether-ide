// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { LIMITS, listWorkspace, readFiles, readWorkspaceTree } from './workspaceTree.mjs'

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

const everything = (nodes) => nodes.flatMap((n) => [n, ...everything(n.children ?? [])])

it('lists the same files and folders as it loads, with the same stamps', async () => {
  const { files } = await readWorkspaceTree(dir, 'w')
  const loaded = everything(files).filter((n) => n.id !== 'root').map((n) => [n.id, n.stamp])
  const listing = await listWorkspace(dir)
  expect(listing).toMatchObject({ truncated: false, unread: [] })
  expect(listing.entries.sort()).toEqual(loaded.sort())
  expect(Object.fromEntries(listing.entries)).toMatchObject({ a: 'folder', 'z.txt': expect.stringMatching(/^\d.*:/) })
})

it('says when a listing is cut, and fails when the open folder is gone', async () => {
  expect(await listWorkspace(dir, { ...LIMITS, files: 2 })).toMatchObject({ truncated: true })
  await expect(listWorkspace(path.join(dir, 'gone'))).rejects.toThrow()
})

it('names the folders it could not read, so that their files do not seem deleted', async () => {
  if (process.getuid?.() === 0 || process.platform === 'win32') return
  put('locked/in.txt', 'x')
  chmodSync(path.join(dir, 'locked'), 0)
  try {
    expect((await listWorkspace(dir)).unread).toEqual(['locked'])
  } finally {
    chmodSync(path.join(dir, 'locked'), 0o700)
    rmSync(path.join(dir, 'locked'), { recursive: true })
  }
})

it('reads some files again, and leaves out what is gone or outside', async () => {
  const nodes = await readFiles(dir, ['z.txt', 'a/b/c/deep.aether', 'gone.txt', '../x', 'photo.dat'])
  expect(nodes.map((n) => n.id)).toEqual(['z.txt', 'a/b/c/deep.aether', 'photo.dat'])
  expect(nodes[1]).toMatchObject({ name: 'deep.aether', type: 'file', parentId: 'a/b/c', language: 'aether', content: 'fn', stamp: expect.any(String) })
})
