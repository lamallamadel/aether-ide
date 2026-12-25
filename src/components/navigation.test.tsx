import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { aetherLanguageServer } from '../lsp/client/aetherLanguageServer'
import { clearEditorSessions } from '../state/editorSessions'
import { useEditorStore } from '../state/editorStore'
import { EditorArea } from './EditorArea'

// The first test also loads the editor, which is slow on a busy machine.
vi.setConfig({ testTimeout: 20_000 })

const file = (id: string, content: string): FileNode => ({ id, name: id, type: 'file', parentId: 'root', content })
const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const store = () => useEditorStore.getState()
const press = (init: KeyboardEventInit) => act(async () => void fireEvent.keyDown(view().contentDOM, init))
const back = () => press({ key: 'ArrowLeft', keyCode: 37, altKey: true })
const forward = () => press({ key: 'ArrowRight', keyCode: 39, altKey: true })
const place = () => `${store().activeFileId}:${view().state.doc.lineAt(view().state.selection.main.head).number}`
const cursor = (line: number) => act(() => view().dispatch({ selection: { anchor: view().state.doc.line(line).from } }))

const MATH = '/lib/std/math.aether'
const readTextRelative = vi.fn()

beforeEach(() => {
  clearEditorSessions()
  readTextRelative.mockReset().mockResolvedValue('import std.io\nfn sqrt() {}\n')
  vi.stubGlobal('aetherDesktop', { kind: 'electron', readTextRelative })
  useEditorStore.setState({
    files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [file('a.aether', '1\n2\n3\n4\n'), file('b.aether', '1\n2\n3\n')] }],
    openFiles: ['a.aether'], activeFileId: 'a.aether', unsavedFiles: {}, diagnosticsByFile: {}, announcement: '', workspaceRootPath: '/w',
    editorSplit: 'none', activeEditorPane: 'primary', revealTarget: null, outsideFiles: {}, jumpsBack: [], jumpsForward: [],
  })
  vi.spyOn(aetherLanguageServer, 'ready').mockReturnValue(true)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Go Back and Go Forward', () => {
  it('returns to where a jump started, and to where it led', async () => {
    render(<EditorArea />)
    cursor(3)
    act(() => store().openFileAt('b.aether', { line: 1, character: 0 }))
    expect(place()).toBe('b.aether:2')
    act(() => store().openFileAt('b.aether', { line: 2, character: 0 }))
    await back()
    expect(place()).toBe('b.aether:2')
    await back()
    expect(place()).toBe('a.aether:3')
    await back()
    expect(store().announcement).toBe('No earlier place')
    expect(place()).toBe('a.aether:3')
    await forward()
    await forward()
    expect(place()).toBe('b.aether:3')
    await forward()
    expect(store().announcement).toBe('No later place')
  })

  it('follows the text when lines are added above, here or by another program', async () => {
    render(<EditorArea />)
    cursor(3)
    act(() => store().openFileAt('b.aether', { line: 2, character: 0 }))
    act(() => store().openFileAt('a.aether', { line: 0, character: 0 }))
    act(() => view().dispatch({ changes: { from: 0, insert: 'new\nnew\n' }, selection: { anchor: 0 } }))
    // Leaving at once: the store has not yet seen what was typed.
    act(() => store().setActiveFile('b.aether'))
    act(() => store().setFileContent('b.aether', '0\n1\n2\n3\n'))
    await back()
    expect(place()).toBe('a.aether:1')
    await back()
    expect(place()).toBe('b.aether:4')
    await back()
    expect(place()).toBe('a.aether:5')
  })

  it('forgets the later places after a new jump', async () => {
    render(<EditorArea />)
    act(() => store().openFileAt('b.aether', { line: 1, character: 0 }))
    await back()
    act(() => store().openFileAt('a.aether', { line: 3, character: 0 }))
    await forward()
    expect(place()).toBe('a.aether:4')
  })

  it('counts a click on a tab, opens a closed file again and skips a deleted one', async () => {
    useEditorStore.setState({ openFiles: ['a.aether', 'b.aether'] })
    render(<EditorArea />)
    cursor(2)
    act(() => store().setActiveFile('b.aether'))
    act(() => void store().requestCloseFile('a.aether'))
    await back()
    expect(place()).toBe('a.aether:2')
    expect(store().openFiles).toEqual(['b.aether', 'a.aether'])
    act(() => store().openFile('b.aether'))
    useEditorStore.setState((s) => ({ files: [{ ...s.files[0], children: [file('b.aether', '1\n')] }], openFiles: ['b.aether'] }))
    await back()
    expect(place()).toBe('b.aether:1')
  })
})

describe('a file outside the open folder', () => {
  const goThere = async () => {
    vi.spyOn(aetherLanguageServer, 'definition').mockResolvedValue({ fileId: null, path: MATH, position: { line: 1, character: 3 } })
    await press({ key: 'F12', keyCode: 123 })
  }

  it('opens for reading only, at the definition', async () => {
    render(<EditorArea />)
    cursor(2)
    await goThere()
    expect(readTextRelative).toHaveBeenCalledWith('/lib/std', 'math.aether')
    expect(place()).toBe(`${MATH}:2`)
    expect(view().state.readOnly).toBe(true)
    expect(screen.getByRole('note')).toHaveTextContent('read-only')
    expect(screen.getByRole('button', { name: 'Close math.aether' })).toBeInTheDocument()
    // Nothing may change it, whatever asks.
    act(() => store().setFileContent(MATH, 'other'))
    expect(store().getFileContent(MATH)).toContain('sqrt')
    expect(store().unsavedFiles).toEqual({})
    expect(await store().saveFileToDisk(MATH)).toBe(false)
    const format = vi.spyOn(aetherLanguageServer, 'formatting')
    await press({ key: 'F', keyCode: 70, shiftKey: true, altKey: true })
    expect(format).not.toHaveBeenCalled()
    expect(store().announcement).toContain('read-only')
    await back()
    expect(place()).toBe('a.aether:2')
    expect(view().state.readOnly).toBe(false)
    expect(screen.queryByRole('note')).toBeNull()
  })

  it('follows the disk while it is open', async () => {
    render(<EditorArea />)
    await goThere()
    expect(await store().syncOutsideFiles()).toEqual([])
    readTextRelative.mockResolvedValue('// new\nimport std.io\nfn sqrt() {}\n')
    await act(async () => expect(await store().syncOutsideFiles()).toEqual([MATH]))
    expect(place()).toBe(`${MATH}:3`)
    expect(view().state.doc.toString()).toContain('// new')
    expect(store().announcement).toBe(`Reloaded from the disk: ${MATH}`)
    // Gone or out of reach: what is open stays.
    readTextRelative.mockResolvedValue(null)
    expect(await store().syncOutsideFiles()).toEqual([])
    expect(store().getFileContent(MATH)).toContain('// new')
    act(() => void store().requestCloseFile(MATH))
    readTextRelative.mockClear()
    await store().syncOutsideFiles()
    expect(readTextRelative).not.toHaveBeenCalled()
  })

  it('says so when it cannot be read', async () => {
    readTextRelative.mockResolvedValue(null)
    render(<EditorArea />)
    await goThere()
    expect(store().announcement).toBe(`Cannot be read: ${MATH}`)
    expect(store().openFiles).toEqual(['a.aether'])
  })
})
