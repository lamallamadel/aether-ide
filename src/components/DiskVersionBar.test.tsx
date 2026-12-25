import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { useEditorStore } from '../state/editorStore'
import { EditorArea } from './EditorArea'

const mine: FileNode = { id: 'a.txt', name: 'a.txt', type: 'file', content: 'mine', parentId: 'root' }
const show = (diskVersions: Record<string, FileNode | null>, unsavedFiles: Record<string, string>) => {
  useEditorStore.setState({
    files: [{ id: 'root', name: 'w', type: 'folder', children: [mine] }], openFiles: ['a.txt'], activeFileId: 'a.txt', diskVersions, unsavedFiles,
  })
  render(<EditorArea />)
}
const write = vi.fn(async () => undefined)
beforeEach(() => {
  write.mockClear()
  vi.stubGlobal('confirm', () => true)
  window.aetherDesktop = { kind: 'electron', writeFileRelative: write, readTextRelative: async () => 'theirs' } as unknown as typeof window.aetherDesktop
  useEditorStore.setState({ workspaceRootPath: '/w', activeProvider: null, remoteConnection: null })
})
const text = () => document.querySelector('.cm-content')!.textContent

it('says nothing about other files', () => {
  show({}, {})
  expect(screen.queryByRole('alert')).toBeNull()
})

it('loads the version on disk into the editor', async () => {
  show({ 'a.txt': { ...mine, content: 'theirs' } }, { 'a.txt': 'old' })
  expect(screen.getByRole('img', { name: 'a.txt: changed on the disk' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Load the version on disk' }))
  expect(text()).toBe('theirs')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(write).not.toHaveBeenCalled()
})

it('saves the version of the user', async () => {
  show({ 'a.txt': { ...mine, content: 'theirs' } }, { 'a.txt': 'old' })
  await userEvent.click(screen.getByRole('button', { name: 'Save my version' }))
  expect(write).toHaveBeenCalledExactlyOnceWith('/w', 'a.txt', 'mine')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('closes a deleted file for good', async () => {
  show({ 'a.txt': null }, {})
  expect(screen.getByRole('alert')).toHaveTextContent('deleted from the disk.')
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(useEditorStore.getState()).toMatchObject({ openFiles: [], diskVersions: {} })
  expect(useEditorStore.getState().findNode('a.txt')).toBeNull()
})
