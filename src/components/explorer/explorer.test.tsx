import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { FileNode } from '../../domain/fileNode'
import { useRunStore } from '../../run/runStore'
import { useEditorStore } from '../../state/editorStore'
import { CodeEditor } from '../CodeEditor'
import { Sidebar } from '../Sidebar'
import { useExplorerUi } from './explorerUi'

const file = (id: string, content = ''): FileNode => ({
  id, name: id.split('/').pop()!, type: 'file', content, parentId: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'root',
})
const folder = (id: string, children: FileNode[]): FileNode => ({ id, name: id.split('/').pop()!, type: 'folder', isOpen: true, parentId: 'root', children })
const store = () => useEditorStore.getState()
const changeEntry = vi.fn()
const confirm = vi.fn()

beforeEach(() => {
  changeEntry.mockReset().mockResolvedValue({ ok: true })
  confirm.mockReset().mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  window.aetherDesktop = { kind: 'electron', platform: 'linux', changeEntry, writeFileRelative: async () => undefined } as unknown as typeof window.aetherDesktop
  useExplorerUi.setState({ editing: null, menu: null })
  useRunStore.setState({ configurations: [] })
  useEditorStore.setState({
    files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [folder('src', [file('src/a.aether', 'one'), file('src/b.ts', 'two')]), file('src2.md')] }],
    workspaceRootPath: '/w', workspaceHandle: null, remoteConnection: null, fileHandles: {}, unsavedFiles: { 'src/a.aether': 'old' },
    openFiles: ['src/a.aether', 'src2.md'], activeFileId: 'src/a.aether', symbolsByFile: {}, syntaxTrees: {}, worktreeChanges: {},
    diagnosticsByFile: { 'src/a.aether': [] }, sidebarVisible: true, sidebarView: 'explorer', announcement: '', lspMode: 'embedded',
  })
})

const row = (id: string) => document.querySelector<HTMLElement>(`[data-entry="${id}"]`)!
const choose = async (id: string, label: RegExp) => {
  fireEvent.contextMenu(row(id))
  await userEvent.click(screen.getByRole('menuitem', { name: label }))
}

it('renames a folder, and everything known about its files follows', async () => {
  useRunStore.setState({ configurations: [{ id: 'r', name: 'r', type: 'aether', aetherFile: 'src/a.aether' }] })
  render(<Sidebar />)
  await choose('src', /Rename/)
  const input = screen.getByRole('textbox', { name: 'New name' })
  await userEvent.clear(input)
  await userEvent.type(input, 'lib{Enter}')
  await waitFor(() => expect(store().activeFileId).toBe('lib/a.aether'))
  expect(changeEntry).toHaveBeenCalledWith({ op: 'rename', path: 'src', to: 'lib', root: '/w', distro: undefined })
  expect(store().openFiles).toEqual(['lib/a.aether', 'src2.md'])
  expect(store().unsavedFiles).toEqual({ 'lib/a.aether': 'old' })
  expect(store().findNode('lib/b.ts')).toMatchObject({ parentId: 'lib', content: 'two' })
  expect(store().findNode('src')).toBeNull()
  expect(useRunStore.getState().configurations[0].aetherFile).toBe('lib/a.aether')
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('keeps the old name and says why when the new one cannot be used', async () => {
  render(<Sidebar />)
  row('src/a.aether').focus()
  await userEvent.keyboard('{F2}')
  const input = screen.getByRole('textbox')
  for (const [name, message] of [['b.ts', 'already exists'], ['x/y', 'cannot contain'], [' ', 'Type a name']]) {
    await userEvent.clear(input)
    await userEvent.type(input, `${name}{Enter}`)
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
  }
  expect(changeEntry).not.toHaveBeenCalled()
  changeEntry.mockResolvedValue({ ok: false, reason: 'failed', error: 'EACCES' })
  await userEvent.clear(input)
  await userEvent.type(input, 'c.aether{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent('EACCES')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(store().findNode('src/a.aether')).not.toBeNull()
})

it('creates a folder next to the file that was clicked', async () => {
  render(<Sidebar />)
  await choose('src/b.ts', /New Folder/)
  await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), 'deep{Enter}')
  await waitFor(() => expect(store().findNode('src/deep')).toMatchObject({ type: 'folder', children: [] }))
  expect(changeEntry).toHaveBeenCalledWith(expect.objectContaining({ op: 'createFolder', path: 'src/deep' }))
})

it('deletes only after a yes, and closes the files that are gone', async () => {
  render(<Sidebar />)
  confirm.mockReturnValueOnce(false)
  row('src').focus()
  await userEvent.keyboard('{Delete}')
  expect(changeEntry).not.toHaveBeenCalled()
  expect(confirm.mock.calls[0][0]).toMatch(/trash[^]*2 files[^]*src\/a\.aether/)

  changeEntry.mockResolvedValueOnce({ ok: false, reason: 'noTrash', error: '' })
  await choose('src', /Delete/)
  await waitFor(() => expect(store().findNode('src')).toBeNull())
  expect(confirm.mock.calls[2][0]).toContain('permanently')
  expect(changeEntry).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'delete', path: 'src', permanent: true }))
  expect(store()).toMatchObject({ openFiles: ['src2.md'], activeFileId: 'src2.md', unsavedFiles: {} })
})

it('refuses to touch the sample project and the open folder', async () => {
  render(<Sidebar />)
  fireEvent.contextMenu(row('root'))
  expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  expect(await store().deleteEntry('root')).not.toBeNull()
  useEditorStore.setState({ workspaceRootPath: null })
  await userEvent.click(screen.getByRole('button', { name: 'New Folder' }))
  expect(store().announcement).toBe('Open a folder first.')
  expect(changeEntry).not.toHaveBeenCalled()
})

it('renames a new file that was never saved', async () => {
  changeEntry.mockResolvedValue({ ok: false, reason: 'missing', error: 'gone' })
  store().createUntitledFile()
  const id = store().activeFileId!
  expect(await store().renameEntry(id, 'main.aether')).toBeNull()
  expect(store().activeFileId).toBe('main.aether')
  expect(await store().renameEntry('src', 'lib')).toBe('gone')
})

it('keeps the undo history of an open file that is renamed', async () => {
  function Shown() {
    const id = useEditorStore((s) => s.activeFileId)!
    const value = useEditorStore((s) => s.getFileContent(id))
    return <CodeEditor fileId={id} value={value} onChange={store().setFileContent} fontSizePx={14} fontFamily="mono" theme="Aether" wordWrap={false} />
  }
  render(<Shown />)
  await waitFor(() => expect(store().editorCommandRunnerPrimary).not.toBeNull())
  store().setActiveEditorPane('primary')
  const { EditorView } = await import('@codemirror/view')
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
  view.dispatch({ changes: { from: 3, insert: ' more' }, userEvent: 'input.type' })
  expect(await store().renameEntry('src/a.aether', 'z.aether')).toBeNull()
  await waitFor(() => expect(store().activeFileId).toBe('src/z.aether'))
  expect(store().getFileContent('src/z.aether')).toBe('one more')
  await waitFor(() => expect(view.state.doc.toString()).toBe('one more'))
  store().executeEditorCommand('undo')
  expect(view.state.doc.toString()).toBe('one')
})
