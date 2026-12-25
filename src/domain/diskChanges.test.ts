import { expect, it } from 'vitest'
import type { FileNode } from './fileNode'
import { applyDiskChanges, filesToRead, type DiskState, type Listing } from './diskChanges'
import { allNodes } from './fileTree'

const parentOf = (id: string) => (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'root')
const file = (id: string, content = id, stamp: string | null = '1', more = {}): FileNode => ({
  id, name: id.split('/').pop()!, type: 'file', content, stamp: stamp ?? undefined, parentId: parentOf(id), ...more,
})
const folder = (id: string, children: FileNode[]): FileNode => ({
  id, name: id.split('/').pop()!, type: 'folder', isOpen: false, stamp: 'folder', parentId: parentOf(id), children,
})
const state = (children: FileNode[], more: Partial<DiskState> = {}): DiskState => ({
  files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children }], unsavedFiles: {}, diskVersions: {}, openFiles: [], ...more,
})
const listing = (entries: Record<string, string>, more: Partial<Listing> = {}): Listing => ({ entries: Object.entries(entries), truncated: false, unread: [], ...more })
const ids = (s: DiskState) => allNodes(s.files).slice(1).map((n) => n.id)
const node = (s: DiskState, id: string) => allNodes(s.files).find((n) => n.id === id)

it('reads only the files whose stamp is new', () => {
  const s = state([file('a'), file('b'), file('c', 'c', null)])
  expect(filesToRead(s.files, listing({ a: '1', b: '2', c: '1', d: '1', sub: 'folder', 'e': '' }))).toEqual(['b', 'c', 'd'])
})

it('changes nothing, not even the identity of the tree, when nothing changed', () => {
  const s = state([folder('src', [file('src/a')])])
  expect(applyDiskChanges(s, listing({ src: 'folder', 'src/a': '1' }), [])).toMatchObject({ files: s.files, reloaded: [], removed: [] })
  expect(applyDiskChanges(s, listing({ src: 'folder', 'src/a': '1' }), []).files).toBe(s.files)
})

it('reloads a file that has no unsaved changes', () => {
  const s = state([file('a', 'old')], { openFiles: ['a'] })
  const next = applyDiskChanges(s, listing({ a: '2' }), [file('a', 'new', '2')])
  expect(node(next, 'a')).toMatchObject({ content: 'new', stamp: '2' })
  expect(next).toMatchObject({ reloaded: ['a'], unsavedFiles: {}, diskVersions: {} })
})

it('keeps unsaved text, and remembers what the disk holds', () => {
  const s = state([file('a', 'mine')], { unsavedFiles: { a: 'old' } })
  const theirs = file('a', 'theirs', '2')
  const next = applyDiskChanges(s, listing({ a: '2' }), [theirs])
  expect(node(next, 'a')).toMatchObject({ content: 'mine', stamp: '2' })
  expect(next).toMatchObject({ reloaded: [], unsavedFiles: { a: 'old' }, diskVersions: { a: theirs } })
  // The other program went back to the first text: nothing to decide any more.
  expect(applyDiskChanges(next, listing({ a: '3' }), [file('a', 'old', '3')])).toMatchObject({ diskVersions: {}, unsavedFiles: { a: 'old' } })
  // Or wrote the same text as the user.
  expect(applyDiskChanges(next, listing({ a: '3' }), [file('a', 'mine', '3')])).toMatchObject({ diskVersions: {}, unsavedFiles: {} })
})

it('is not disturbed by its own saves', () => {
  const s = state([file('a', 'saved then typed')], { unsavedFiles: { a: 'saved' } })
  const next = applyDiskChanges(s, listing({ a: '2' }), [file('a', 'saved', '2')])
  expect(next).toMatchObject({ unsavedFiles: { a: 'saved' }, diskVersions: {}, reloaded: [] })
  expect(node(next, 'a')?.content).toBe('saved then typed')
})

it('adds new files and folders, without opening folders', () => {
  const s = state([folder('src', [file('src/a'), file('src/c')])])
  const next = applyDiskChanges(
    s,
    listing({ src: 'folder', 'src/a': '1', 'src/c': '1', 'src/b': '1', new: 'folder', 'new/in': 'folder', 'new/in/x': '1', 'src/late': '1' }),
    [file('src/b'), file('new/in/x')]
  )
  // src/late could not be read yet.
  expect(ids(next)).toEqual(['new', 'new/in', 'new/in/x', 'src', 'src/a', 'src/b', 'src/c'])
  expect(allNodes(next.files).slice(1).filter((n) => n.isOpen)).toEqual([])
  expect(node(next, 'new/in')).toMatchObject({ name: 'in', parentId: 'new', stamp: 'folder' })
})

it('removes what is gone, but never text that is only here', () => {
  const s = state(
    [folder('src', [file('src/closed'), file('src/open'), file('src/typed', 'mine')]), folder('empty', []), file('Untitled-1', 'x', null)],
    { openFiles: ['src/open'], unsavedFiles: { 'src/typed': 'old' } }
  )
  const next = applyDiskChanges(s, listing({}), [])
  expect(ids(next)).toEqual(['src', 'src/open', 'src/typed', 'Untitled-1'])
  expect(next).toMatchObject({ removed: ['src/closed', 'empty'], diskVersions: { 'src/open': null, 'src/typed': null } })
  // Back again, as after a `git checkout` of another branch and back.
  const back = applyDiskChanges(next, listing({ src: 'folder', 'src/open': '5' }), [file('src/open', 'src/open', '5')])
  expect(back.diskVersions).toEqual({ 'src/typed': null })
})

it('removes nothing that the listing may have missed', () => {
  const s = state([folder('src', [file('src/a')]), file('b')])
  expect(applyDiskChanges(s, listing({}, { truncated: true }), []).files).toBe(s.files)
  expect(ids(applyDiskChanges(s, listing({ src: 'folder' }, { unread: ['src'] }), []))).toEqual(['src', 'src/a'])
})

it('shows why a file can no longer be edited', () => {
  const s = state([file('a')])
  const binary = file('a', '', '2', { unavailable: 'This is a binary file.' })
  expect(node(applyDiskChanges(s, listing({ a: '2' }), [binary]), 'a')).toMatchObject({ content: '', unavailable: 'This is a binary file.' })
  const s2 = state([binary])
  expect(node(applyDiskChanges(s2, listing({ a: '3' }), [file('a', 'text', '3')]), 'a')?.unavailable).toBeUndefined()
})
