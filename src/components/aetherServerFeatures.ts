/** What the editor asks `aether-lsp`: the type under the mouse, definitions, completion and formatting. */
import { ChangeSet, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap } from '@codemirror/view'
import { aetherCompletionServer } from '../lang-aether/completions'
import { aetherLanguageServer } from '../lsp/client/aetherLanguageServer'
import { hoverParts, type HoverPart } from '../lsp/client/lspConversion'
import { useEditorStore } from '../state/editorStore'
import { formattingChanges, offsetAt } from './textChanges'

const MESSAGE_MS = 5000

const say = (message: string) => useEditorStore.getState().announce(message, MESSAGE_MS)

const positionOf = ({ state }: { state: EditorState }, offset: number) => {
  const line = state.doc.lineAt(offset)
  return { line: line.number - 1, character: offset - line.from }
}

/** Explains why nothing happens instead of staying silent. */
function serverReady(fileId: string | null): fileId is string {
  if (fileId === null || !fileId.toLowerCase().endsWith('.aether')) say('Only available for Aether files')
  else if (!aetherLanguageServer.ready(fileId)) say('Needs aether-lsp, which is not running')
  else return true
  return false
}

export function goToDefinition(view: EditorView, fileId: string | null, offset = view.state.selection.main.head): boolean {
  if (!serverReady(fileId)) return true
  aetherLanguageServer.definition(fileId, positionOf(view, offset)).then(
    (definition) => {
      const store = useEditorStore.getState()
      if (store.activeFileId !== fileId) return
      if (!definition) say('No definition found')
      else if (definition.fileId !== null && store.findNode(definition.fileId)?.type === 'file') {
        store.openFileAt(definition.fileId, definition.position)
      } else void store.openOutsideFile(definition.path, definition.position)
    },
    (err) => say(`Go to Definition failed: ${(err as Error).message}`)
  )
  return true
}

export function formatDocument(view: EditorView, fileId: string | null): boolean {
  if (view.state.readOnly) {
    say('This file is read-only')
    return true
  }
  if (!serverReady(fileId)) return true
  const { doc } = view.state
  aetherLanguageServer.formatting(fileId).then(
    (edits) => {
      // Another file or another text: the answer no longer applies.
      if (view.state.doc !== doc) return say('Not formatted: the text changed meanwhile')
      const wanted = ChangeSet.of(
        edits.map(({ range, newText }) => ({ from: offsetAt(doc, range.start), to: offsetAt(doc, range.end), insert: newText })),
        doc.length
      ).apply(doc)
      const changes = formattingChanges(doc.toString(), wanted.toString())
      if (changes.length > 0) {
        view.dispatch({ changes, userEvent: 'format' })
        return say('Formatted')
      }
      const hasErrors = (useEditorStore.getState().diagnosticsByFile[fileId] ?? []).some((d) => d.severity === 'error')
      say(hasErrors ? 'Nothing changed. A file with a syntax error is not formatted.' : 'Already formatted')
    },
    (err) => say(`Format Document failed: ${(err as Error).message}`)
  )
  return true
}

function hoverElement(parts: HoverPart[]): HTMLElement {
  const dom = document.createElement('div')
  dom.className = 'cm-aether-hover'
  for (const { code, text } of parts) {
    const part = dom.appendChild(document.createElement(code ? 'pre' : 'p'))
    part.textContent = text
  }
  return dom
}

/** `currentFile` gives the file on screen, since one editor shows several in turn. */
export function aetherServerFeatures(currentFile: () => string | null): Extension {
  return [
    keymap.of([
      { key: 'F12', run: (view) => goToDefinition(view, currentFile()) },
      { key: 'Shift-Alt-f', run: (view) => formatDocument(view, currentFile()) },
    ]),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
        const fileId = currentFile()
        const offset = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (offset === null || fileId === null || !aetherLanguageServer.ready(fileId)) return false
        event.preventDefault()
        return goToDefinition(view, fileId, offset)
      },
    }),
    aetherCompletionServer.of(async (state, offset) => {
      const fileId = currentFile()
      if (fileId === null || !aetherLanguageServer.ready(fileId)) throw new Error('aether-lsp is not running')
      return aetherLanguageServer.completion(fileId, positionOf({ state }, offset))
    }),
    hoverTooltip(async (view, offset) => {
      const fileId = currentFile()
      if (fileId === null || !aetherLanguageServer.ready(fileId)) return null
      const { doc } = view.state
      const answer = await aetherLanguageServer.hover(fileId, positionOf(view, offset)).catch(() => null)
      if (!answer || view.state.doc !== doc) return null
      const parts = hoverParts(answer)
      if (parts.length === 0) return null
      return {
        pos: answer.range ? offsetAt(doc, answer.range.start) : offset,
        end: answer.range ? offsetAt(doc, answer.range.end) : offset,
        above: true,
        create: () => ({ dom: hoverElement(parts) }),
      }
    }),
    EditorView.baseTheme({
      '.cm-aether-hover': { padding: '4px 8px', maxWidth: '600px' },
      '.cm-aether-hover pre': { whiteSpace: 'pre-wrap', margin: 0 },
    }),
  ]
}
