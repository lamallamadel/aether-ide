// The store with a real folder: the bridge calls the same functions as Electron does.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { changeEntry } from '../../electron/workspaceEntries.mjs'
import { readTextUnderRoot, readWorkspaceTreeNative, writeFileUnderRoot } from '../../electron/workspaceNative.mjs'
import { listWorkspace, readFiles } from '../../electron/workspaceTree.mjs'
import { useEditorStore } from './editorStore'

let dir: string
let tick = 1
const store = () => useEditorStore.getState()
const disk = (id: string) => readFileSync(path.join(dir, id), 'utf8')
/** Written by another program, at a time of its own. */
const write = (id: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, id)), { recursive: true })
  writeFileSync(path.join(dir, id), text)
  utimesSync(path.join(dir, id), tick, tick++)
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'sync é '))
  write('a.txt', 'one')
  write('src/b.txt', 'two')
  vi.stubGlobal('confirm', vi.fn(() => true))
  window.aetherDesktop = {
    kind: 'electron', platform: 'linux',
    loadWorkspace: readWorkspaceTreeNative,
    writeFileRelative: writeFileUnderRoot,
    readTextRelative: readTextUnderRoot,
    listWorkspace: ({ root }: { root: string }) => listWorkspace(root),
    readFiles: ({ root, ids }: { root: string; ids: string[] }) => readFiles(root, ids),
    changeEntry: (request: object) => changeEntry(request as never, { trash: null } as never),
  } as unknown as typeof window.aetherDesktop
  useEditorStore.setState({ unsavedFiles: {}, remoteConnection: null, activeProvider: null, lspMode: 'embedded' })
  await store().loadProjectFromNativePath(dir)
  useEditorStore.setState({ openFiles: ['a.txt'], activeFileId: 'a.txt' })
})
afterEach(() => {
  delete window.aetherDesktop
  rmSync(dir, { recursive: true, force: true })
})

it('follows what other programs write, add and delete', async () => {
  write('a.txt', 'new')
  write('src/deep/c.txt', 'three')
  rmSync(path.join(dir, 'src/b.txt'))
  await store().syncWithDisk()
  expect(store().getFileContent('a.txt')).toBe('new')
  expect(store().getFileContent('src/deep/c.txt')).toBe('three')
  expect(store().findNode('src/b.txt')).toBeNull()
  expect(store()).toMatchObject({ unsavedFiles: {}, diskVersions: {}, announcement: 'Reloaded from the disk: a.txt' })
})

it('does not save over a change it has not seen', async () => {
  store().setFileContent('a.txt', 'mine')
  write('a.txt', 'theirs')
  expect(await store().saveFileToDisk('a.txt')).toBe(false)
  expect(disk('a.txt')).toBe('theirs')
  expect(store().getFileContent('a.txt')).toBe('mine')
  expect(store().diskVersions['a.txt']).toMatchObject({ content: 'theirs' })
  expect(store().announcement).toContain('was changed on the disk')
})

it('saves the version of the user once they choose it', async () => {
  store().setFileContent('a.txt', 'mine')
  write('a.txt', 'theirs')
  await store().syncWithDisk()
  expect(await store().saveFileToDisk('a.txt')).toBe(false)
  expect(await store().keepMyVersion('a.txt')).toBe(true)
  expect(disk('a.txt')).toBe('mine')
  expect(store()).toMatchObject({ unsavedFiles: {}, diskVersions: {} })
  await store().syncWithDisk()
  expect(store()).toMatchObject({ unsavedFiles: {}, diskVersions: {} })
})

it('takes the version of the disk once the user chooses it', async () => {
  store().setFileContent('a.txt', 'mine')
  write('a.txt', 'theirs')
  await store().syncWithDisk()
  store().takeDiskVersion('a.txt')
  expect(store().getFileContent('a.txt')).toBe('theirs')
  expect(store()).toMatchObject({ unsavedFiles: {}, diskVersions: {} })
  store().setFileContent('a.txt', 'theirs, then mine')
  expect(await store().saveFileToDisk('a.txt')).toBe(true)
})

it('closing without saving shows the version of the disk next time', async () => {
  store().setFileContent('a.txt', 'mine')
  write('a.txt', 'theirs')
  await store().syncWithDisk()
  expect(store().requestCloseFile('a.txt')).toBe(true)
  expect(store().getFileContent('a.txt')).toBe('theirs')
  expect(store()).toMatchObject({ unsavedFiles: {}, diskVersions: {} })
})

it('keeps an open file that was deleted, until it is saved again or closed', async () => {
  rmSync(path.join(dir, 'a.txt'))
  await store().syncWithDisk()
  expect(store().getFileContent('a.txt')).toBe('one')
  expect(store().diskVersions).toEqual({ 'a.txt': null })
  expect(await store().saveFileToDisk('a.txt')).toBe(true)
  expect(disk('a.txt')).toBe('one')
  expect(store().diskVersions).toEqual({})

  await store().syncWithDisk()
  rmSync(path.join(dir, 'a.txt'))
  await store().syncWithDisk()
  store().requestCloseFile('a.txt')
  expect(store().findNode('a.txt')).toBeNull()
  expect(store().diskVersions).toEqual({})
})

it('drops a comparison that the user overtook', async () => {
  // Saved while the disk was being read: what was read is already old.
  const bridge = window.aetherDesktop!
  const read = bridge.readFiles!
  write('a.txt', 'theirs')
  bridge.readFiles = async (request) => {
    const nodes = await read(request)
    await store().renameEntry('src/b.txt', 'renamed.txt')
    return nodes
  }
  await store().syncWithDisk()
  expect(store().findNode('src/renamed.txt')).not.toBeNull()
  expect(store().getFileContent('a.txt')).toBe('one')
  bridge.readFiles = read
  await store().syncWithDisk()
  expect(store().getFileContent('a.txt')).toBe('theirs')
  expect(store().findNode('src/b.txt')).toBeNull()
  expect(store().findNode('src/renamed.txt')).toMatchObject({ content: 'two' })
})

it('removes nothing when the folder itself cannot be read', async () => {
  rmSync(dir, { recursive: true })
  await expect(store().syncWithDisk()).rejects.toThrow()
  expect(store().findNode('src/b.txt')).not.toBeNull()
})
