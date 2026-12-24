// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { changeEntry, resolveEntry } from './workspaceEntries.mjs'

let dir, root
const at = (p) => path.join(root, p)
const trash = vi.fn(async (file) => rmSync(file, { recursive: true }))
const change = (request) => changeEntry({ root, ...request }, { trash })

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'entries é '))
  root = path.join(dir, 'work')
  mkdirSync(at('src/deep'), { recursive: true })
  writeFileSync(at('src/a.txt'), 'a')
  writeFileSync(at('src/b.txt'), 'b')
  writeFileSync(at('src/deep/c.txt'), 'c')
  writeFileSync(path.join(dir, 'outside.txt'), 'keep')
  trash.mockClear()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('creates a folder, and refuses one that exists', async () => {
  expect(await change({ op: 'createFolder', path: 'src/new é' })).toEqual({ ok: true })
  expect(existsSync(at('src/new é'))).toBe(true)
  expect(await change({ op: 'createFolder', path: 'src/deep' })).toMatchObject({ ok: false, reason: 'exists' })
  expect(await change({ op: 'createFolder', path: 'no/parent' })).toMatchObject({ ok: false, reason: 'failed' })
})

it('creates an empty file, and never empties one that exists', async () => {
  expect(await change({ op: 'createFile', path: 'src/n é.txt' })).toEqual({ ok: true })
  expect(readFileSync(at('src/n é.txt'), 'utf8')).toBe('')
  expect(await change({ op: 'createFile', path: 'src/a.txt' })).toMatchObject({ ok: false, reason: 'exists' })
  expect(readFileSync(at('src/a.txt'), 'utf8')).toBe('a')
})

it('moves to another folder, but not a folder into itself', async () => {
  expect(await change({ op: 'rename', path: 'src/deep', to: 'deep' })).toEqual({ ok: true })
  expect(readFileSync(at('deep/c.txt'), 'utf8')).toBe('c')
  expect(await change({ op: 'rename', path: 'src/a.txt', to: 'none/a.txt' })).toMatchObject({ ok: false, reason: 'failed' })
  expect(await change({ op: 'rename', path: 'src', to: 'src/in' })).toMatchObject({ ok: false, error: expect.stringContaining('itself') })
  expect(existsSync(at('src/a.txt'))).toBe(true)
})

it('renames files and folders, and never replaces another one', async () => {
  expect(await change({ op: 'rename', path: 'src/a.txt', to: 'src/b.txt' })).toMatchObject({ ok: false, reason: 'exists' })
  expect(readFileSync(at('src/b.txt'), 'utf8')).toBe('b')
  expect(await change({ op: 'rename', path: 'src/a.txt', to: 'src/A.txt' })).toEqual({ ok: true })
  expect(await change({ op: 'rename', path: 'src/deep', to: 'src/far' })).toEqual({ ok: true })
  expect(readFileSync(at('src/far/c.txt'), 'utf8')).toBe('c')
  expect(await change({ op: 'rename', path: 'gone', to: 'x' })).toMatchObject({ ok: false, reason: 'missing' })
})

it('deletes to the trash, and for good only when asked', async () => {
  expect(await change({ op: 'delete', path: 'src/a.txt' })).toEqual({ ok: true })
  expect(trash).toHaveBeenCalledWith(at('src/a.txt'))
  trash.mockRejectedValueOnce(new Error('no trash here'))
  expect(await change({ op: 'delete', path: 'src' })).toMatchObject({ ok: false, reason: 'noTrash' })
  expect(existsSync(at('src/b.txt'))).toBe(true)

  symlinkSync(path.join(dir, 'outside.txt'), at('src/link'))
  expect(await change({ op: 'delete', path: 'src', permanent: true })).toEqual({ ok: true })
  expect(existsSync(at('src'))).toBe(false)
  expect(existsSync(path.join(dir, 'outside.txt'))).toBe(true)
})

it('never touches the open folder itself or anything outside', async () => {
  for (const bad of ['', '/', '.', './', '..', '../outside.txt', 'src/../..', 'src\\..\\..\\outside.txt']) {
    expect(() => resolveEntry(root, bad), bad).toThrow('Invalid path')
    expect(await change({ op: 'delete', path: bad, permanent: true })).toMatchObject({ ok: false })
  }
  expect(await change({ op: 'rename', path: 'src/a.txt', to: '../a.txt' })).toMatchObject({ ok: false })
  expect(existsSync(at('src/a.txt'))).toBe(true)
  expect(resolveEntry(root, 'src/a..b')).toBe(at('src/a..b'))
})
