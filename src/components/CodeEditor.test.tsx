import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { clearEditorSessions, flushPendingEdits } from '../state/editorSessions'
import { useEditorStore } from '../state/editorStore'
import { CodeEditor } from './CodeEditor'
import { EditorArea } from './EditorArea'

const file = (id: string, content: string): FileNode => ({ id, name: id, type: 'file', parentId: 'root', content })

function Pane({ paneId, wordWrap = false }: { paneId?: 'primary' | 'secondary'; wordWrap?: boolean }) {
  const fileId = useEditorStore((s) => s.activeFileId)
  const value = useEditorStore((s) => (fileId ? s.getFileContent(fileId) : ''))
  const onChange = useEditorStore((s) => s.setFileContent)
  return (
    <CodeEditor
      fileId={fileId}
      value={value}
      onChange={onChange}
      fontSizePx={14}
      fontFamily="monospace"
      theme="Aether"
      wordWrap={wordWrap}
      paneId={paneId}
    />
  )
}

const views = () =>
  [...document.querySelectorAll<HTMLElement>('.cm-editor')].map((el) => EditorView.findFromDOM(el) as EditorView)
const text = (index = 0) => views()[index].state.doc.toString()
const type = (insert: string, index = 0) =>
  act(() => {
    const view = views()[index]
    view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: 'input.type' })
  })
const show = (fileId: string) => act(() => useEditorStore.getState().setActiveFile(fileId))
const stored = (fileId: string) => useEditorStore.getState().getFileContent(fileId)

beforeEach(() => {
  clearEditorSessions()
  useEditorStore.setState({
    files: [
      {
        id: 'root',
        name: 'w',
        type: 'folder',
        isOpen: true,
        children: [file('a.aether', 'aaa'), file('b.aether', 'bbb'), file('dos.aether', 'x\r\ny\r\n')],
      },
    ],
    openFiles: ['a.aether', 'b.aether', 'dos.aether'],
    activeFileId: 'a.aether',
    unsavedFiles: {},
    diagnosticsByFile: {},
  })
})

describe('CodeEditor', () => {
  it('keeps the text typed just before another file is shown', () => {
    render(<Pane />)
    type('!')
    show('b.aether')
    expect(text()).toBe('bbb')
    expect(stored('a.aether')).toBe('aaa!')
    expect(stored('b.aether')).toBe('bbb')
  })

  it('keeps the undo history of each file', () => {
    render(<Pane />)
    type('!')
    show('b.aether')
    act(() => void undo(views()[0]))
    expect(text()).toBe('bbb')
    show('a.aether')
    expect(text()).toBe('aaa!')
    act(() => void undo(views()[0]))
    expect(text()).toBe('aaa')
  })

  it('keeps the view, its text and its history when a setting changes', () => {
    const { rerender } = render(<Pane />)
    const before = views()[0]
    type('!')
    rerender(<Pane wordWrap />)
    expect(views()[0]).toBe(before)
    act(() => void undo(views()[0]))
    expect(text()).toBe('aaa')
  })

  it('goes on saving the text, the history and the settings after it was removed and shown again', () => {
    render(<Pane />).unmount()
    const first = render(<Pane />)
    type('1')
    first.unmount()
    const { rerender } = render(<Pane />)
    type('2')
    act(() => flushPendingEdits())
    expect(stored('a.aether')).toBe('aaa12')
    rerender(<Pane wordWrap />)
    expect(document.querySelector('.cm-lineWrapping')).not.toBeNull()
    act(() => void undo(views()[0]))
    act(() => flushPendingEdits())
    expect(stored('a.aether')).not.toBe('aaa12')
  })

  it('sends pending text at once when asked, and when it is removed', () => {
    const { unmount } = render(<Pane />)
    type('1')
    expect(stored('a.aether')).toBe('aaa')
    act(() => flushPendingEdits())
    expect(stored('a.aether')).toBe('aaa1')
    type('2')
    unmount()
    expect(stored('a.aether')).toBe('aaa12')
  })

  it('drops pending text when another workspace was loaded', () => {
    const { unmount } = render(<Pane />)
    type('!')
    act(() => useEditorStore.setState((s) => ({ workspaceEpoch: s.workspaceEpoch + 1 })))
    unmount()
    expect(stored('a.aether')).toBe('aaa')
  })

  it('shows in one pane of a split what is typed in the other, and loses neither', () => {
    useEditorStore.setState({ editorSplit: 'columns' })
    render(<EditorArea />)
    type('!', 0)
    act(() => void views()[1].dom.dispatchEvent(new FocusEvent('focusin', { bubbles: true })))
    expect(text(1)).toBe('aaa!')
    type('?', 1)
    act(() => flushPendingEdits())
    expect(text(0)).toBe('aaa!?')
    expect(stored('a.aether')).toBe('aaa!?')
    useEditorStore.setState({ editorSplit: 'none' })
  })

  it('marks the exact place of an error, moves it with the text, and only in its own file', () => {
    const marks = () => [...document.querySelectorAll('.cm-lintRange-error')].map((el) => el.textContent)
    render(<Pane />)
    const range = { start: { line: 0, character: 1 }, end: { line: 0, character: 3 } }
    act(() => useEditorStore.getState().setDiagnosticsForFile('a.aether', [{ message: 'm', severity: 'error', line: 1, range }]))
    expect(marks()).toEqual(['aa'])
    act(() => views()[0].dispatch({ changes: { from: 0, insert: 'xyz' } }))
    expect(marks()).toEqual(['aa'])
    show('b.aether')
    expect(marks()).toEqual([])
    act(() => useEditorStore.getState().setDiagnosticsForFile('a.aether', []))
    show('a.aether')
    expect(marks()).toEqual([])
    // Out of the text: an answer about a longer version.
    const far = { start: { line: 9, character: 9 }, end: { line: 10, character: 0 } }
    act(() => useEditorStore.getState().setDiagnosticsForFile('a.aether', [{ message: 'm', severity: 'error', line: 10, range: far }]))
    expect(text()).toBe('xyzaaa')
  })

  it('keeps Windows line ends, and does not mark a file that was only opened', () => {
    render(<Pane />)
    show('dos.aether')
    show('b.aether')
    expect(useEditorStore.getState().unsavedFiles).toEqual({})
    show('dos.aether')
    type('z')
    act(() => flushPendingEdits())
    expect(stored('dos.aether')).toBe('x\r\ny\r\nz')
  })
})
