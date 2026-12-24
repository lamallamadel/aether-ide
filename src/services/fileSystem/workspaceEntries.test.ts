import { beforeEach, expect, it } from 'vitest'
import { changeEntry } from './workspaceEntries'

/** A folder of the File System Access API, in memory. */
class Dir {
  readonly kind = 'directory'
  readonly entries = new Map<string, Dir | File_>()
  readonly name: string
  constructor(name: string) { this.name = name }
  async *values() { yield* [...this.entries.values()] }
  private get(name: string, kind: string, create: boolean, make: () => Dir | File_) {
    const found = this.entries.get(name)
    if (found?.kind === kind) return found
    if (!create) throw new DOMException('no', 'NotFoundError')
    const made = make()
    this.entries.set(name, made)
    return made
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) { return this.get(name, 'directory', !!o?.create, () => new Dir(name)) as Dir }
  async getFileHandle(name: string, o?: { create?: boolean }) { return this.get(name, 'file', !!o?.create, () => new File_(name)) as File_ }
  async removeEntry(name: string) { this.entries.delete(name) }
}
class File_ {
  readonly kind = 'file'
  data = ''
  broken = false
  readonly name: string
  constructor(name: string) { this.name = name }
  async getFile() { if (this.broken) throw new Error('unreadable'); return this.data }
  async createWritable() { return { write: async (d: string) => { this.data = d }, close: async () => undefined } }
}

let root: Dir
const at = () => ({ handle: root as unknown as FileSystemDirectoryHandle })
beforeEach(async () => {
  root = new Dir('w')
  const src = await root.getDirectoryHandle('src', { create: true })
  ;(await src.getFileHandle('a.txt', { create: true })).data = 'a'
  ;(await (await src.getDirectoryHandle('in', { create: true })).getFileHandle('b.txt', { create: true })).data = 'b'
  await root.getFileHandle('other', { create: true })
})

it('renames a folder by copying it before it removes the original', async () => {
  const result = await changeEntry(at(), { op: 'rename', path: 'src', to: 'lib' })
  expect(result).toMatchObject({ ok: true })
  expect([...root.entries.keys()].sort()).toEqual(['lib', 'other'])
  const handles = result.ok ? result.fileHandles! : {}
  expect(Object.keys(handles).sort()).toEqual(['lib/a.txt', 'lib/in/b.txt'])
  expect((handles['lib/in/b.txt'] as unknown as File_).data).toBe('b')
})

it('creates a file and moves entries between folders', async () => {
  expect(await changeEntry(at(), { op: 'createFile', path: 'src/new.txt' })).toMatchObject({ ok: true, fileHandles: { 'src/new.txt': { name: 'new.txt' } } })
  expect(await changeEntry(at(), { op: 'createFile', path: 'src/a.txt' })).toMatchObject({ reason: 'exists' })
  expect(await changeEntry(at(), { op: 'rename', path: 'src/in', to: 'in' })).toMatchObject({ ok: true })
  expect(await changeEntry(at(), { op: 'rename', path: 'src/a.txt', to: 'in/a.txt' })).toMatchObject({ ok: true })
  expect(await changeEntry(at(), { op: 'rename', path: 'other', to: 'gone/other' })).toMatchObject({ ok: false, reason: 'failed' })
  expect([...(await root.getDirectoryHandle('in')).entries.keys()].sort()).toEqual(['a.txt', 'b.txt'])
  expect([...root.entries.keys()].sort()).toEqual(['in', 'other', 'src'])
})

it('keeps the original and removes the copy when a file cannot be copied', async () => {
  const src = await root.getDirectoryHandle('src')
  ;(await src.getFileHandle('a.txt')).broken = true
  expect(await changeEntry(at(), { op: 'rename', path: 'src', to: 'lib' })).toMatchObject({ ok: false, reason: 'failed' })
  expect([...root.entries.keys()].sort()).toEqual(['other', 'src'])
})

it('never replaces an entry, and says when one is missing', async () => {
  expect(await changeEntry(at(), { op: 'rename', path: 'src', to: 'other' })).toMatchObject({ reason: 'exists' })
  expect(await changeEntry(at(), { op: 'rename', path: 'src', to: 'SRC' })).toMatchObject({ ok: false })
  expect(await changeEntry(at(), { op: 'createFolder', path: 'src/in' })).toMatchObject({ reason: 'exists' })
  expect(await changeEntry(at(), { op: 'delete', path: 'no/x' })).toMatchObject({ reason: 'missing' })
  expect(await changeEntry(at(), { op: 'createFolder', path: 'src/new' })).toEqual({ ok: true })
  expect(await changeEntry(at(), { op: 'delete', path: 'src/a.txt' })).toEqual({ ok: true })
  expect([...(await root.getDirectoryHandle('src')).entries.keys()].sort()).toEqual(['in', 'new'])
})
