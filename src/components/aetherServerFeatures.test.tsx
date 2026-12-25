import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { aetherLanguageServer } from '../lsp/client/aetherLanguageServer'
import { clearEditorSessions, flushPendingEdits } from '../state/editorSessions'
import { useEditorStore } from '../state/editorStore'
import { EditorArea } from './EditorArea'

const file = (id: string, content: string): FileNode => ({ id, name: id, type: 'file', parentId: 'root', content })
const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const store = () => useEditorStore.getState()
const press = (init: KeyboardEventInit) => act(async () => void fireEvent.keyDown(view().contentDOM, init))
const F12 = { key: 'F12', keyCode: 123 }
const FORMAT = { key: 'F', keyCode: 70, shiftKey: true, altKey: true }
const all = { start: { line: 0, character: 0 }, end: { line: 99, character: 0 } }

beforeEach(() => {
  clearEditorSessions()
  useEditorStore.setState({
    files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [
      file('a.aether', 'fn a(){\r\nb()\r\n}\r\n'), file('b.aether', 'x\nfn b() {}\n'), file('c.json', '{}'),
    ] }],
    openFiles: ['a.aether'], activeFileId: 'a.aether', unsavedFiles: {}, diagnosticsByFile: {}, announcement: '',
    editorSplit: 'none', activeEditorPane: 'primary', revealTarget: null,
  })
  vi.spyOn(aetherLanguageServer, 'ready').mockReturnValue(true)
})
afterEach(() => vi.restoreAllMocks())

describe('Go to Definition', () => {
  it('opens the file and puts the cursor at the definition', async () => {
    const ask = vi.spyOn(aetherLanguageServer, 'definition').mockResolvedValue({ fileId: 'b.aether', path: '/w/b.aether', position: { line: 1, character: 3 } })
    render(<EditorArea />)
    act(() => view().dispatch({ selection: { anchor: 9 } }))
    await press(F12)
    expect(ask).toHaveBeenCalledWith('a.aether', { line: 1, character: 1 })
    expect(store().activeFileId).toBe('b.aether')
    expect(view().state.selection.main.head).toBe(5)
    expect(screen.getByRole('status', { name: /Line 2, column 4/ })).toBeInTheDocument()
    expect(store().revealTarget).toBeNull()
    expect(store().unsavedFiles).toEqual({})
  })

  it('says why when there is nothing to open', async () => {
    const ask = vi.spyOn(aetherLanguageServer, 'definition').mockResolvedValue({ fileId: null, path: '/lib/std/math.aether', position: { line: 4, character: 0 } })
    render(<EditorArea />)
    await press(F12)
    expect(store().announcement).toBe('Defined outside the open folder: /lib/std/math.aether:5')
    ask.mockResolvedValue(null)
    await press(F12)
    expect(store().announcement).toBe('No definition found')
    vi.mocked(aetherLanguageServer.ready).mockReturnValue(false)
    await press(F12)
    expect(store().announcement).toContain('not running')
    expect(store().activeFileId).toBe('a.aether')
  })
})

describe('Format Document', () => {
  it('formats in one undoable step and keeps Windows line ends', async () => {
    vi.spyOn(aetherLanguageServer, 'formatting').mockResolvedValue([{ range: all, newText: 'fn a() {\n    b()\n}\n' }])
    render(<EditorArea />)
    act(() => view().dispatch({ selection: { anchor: 9 } }))
    await press(FORMAT)
    expect(view().state.doc.toString()).toBe('fn a() {\n    b()\n}\n')
    expect(view().state.sliceDoc(view().state.selection.main.head).startsWith('()')).toBe(true)
    act(() => flushPendingEdits())
    expect(store().getFileContent('a.aether')).toBe('fn a() {\r\n    b()\r\n}\r\n')
    act(() => void store().editorCommandRunnerPrimary?.('undo'))
    await press({ key: 'z', keyCode: 90, ctrlKey: true })
    expect(view().state.doc.toString()).toBe('fn a(){\nb()\n}\n')
  })

  it('leaves the text alone if it changed meanwhile, or if there is nothing to do', async () => {
    let answer = (_: never[]) => {}
    const ask = vi.spyOn(aetherLanguageServer, 'formatting').mockReturnValue(new Promise((r) => (answer = r)))
    render(<EditorArea />)
    await press(FORMAT)
    act(() => view().dispatch({ changes: { from: 0, insert: '!' } }))
    await act(async () => answer([]))
    expect(store().announcement).toContain('text changed')
    ask.mockResolvedValue([])
    await press(FORMAT)
    expect(store().announcement).toBe('Already formatted')
    expect(view().state.doc.toString()).toBe('!fn a(){\nb()\n}\n')
  })
})

describe('Completion', () => {
  const typeDot = async () => {
    act(() => view().dispatch({ changes: { from: 11, insert: '.' }, selection: { anchor: 12 }, userEvent: 'input.type' }))
    await vi.waitFor(() => expect(screen.getByRole('listbox')).toBeInTheDocument())
    return screen.getAllByRole('option').map((o) => o.textContent)
  }

  it('shows what the server offers as soon as a dot is typed', async () => {
    const ask = vi.spyOn(aetherLanguageServer, 'completion').mockResolvedValue([{ label: 'x', kind: 5, detail: 'i32', sortText: '0x' }])
    render(<EditorArea />)
    expect(await typeDot()).toEqual(['xi32'])
    expect(ask).toHaveBeenCalledWith('a.aether', { line: 1, character: 4 })
  })

  it('offers the names of the file when the server is not there', async () => {
    vi.mocked(aetherLanguageServer.ready).mockReturnValue(false)
    const ask = vi.spyOn(aetherLanguageServer, 'completion')
    useEditorStore.setState({ files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [file('a.aether', 'fn a(){\nb()\n}\nfn compute() {}')] }] })
    render(<EditorArea />)
    expect(await typeDot()).toContain('compute')
    expect(ask).not.toHaveBeenCalled()
  })
})
