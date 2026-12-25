import {
  history,
  historyKeymap,
  undo,
  redo,
  selectAll,
  defaultKeymap,
  indentWithTab,
} from '@codemirror/commands'
import { autocompletion, completionKeymap } from '@codemirror/autocomplete'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { keymap } from '@codemirror/view'
import { Annotation, Compartment, EditorState, Facet, type Text } from '@codemirror/state'
import { EditorView, drawSelection, highlightActiveLine, highlightSpecialChars, lineNumbers } from '@codemirror/view'
import { showMinimap } from '@replit/codemirror-minimap'
import type { Breakpoint } from '../debug/breakpoints'
import type { EditorMetrics } from './EditorPositionBar'
import type { EditorCommand } from '../state/editorStore'
import { useEditorStore } from '../state/editorStore'
import { flushPendingEdits, getEditorSession, keepEditorSession, noteCursor, registerPendingEdits, registerSessionKeeper } from '../state/editorSessions'
import { aetherServerFeatures, formatDocument, goToDefinition } from './aetherServerFeatures'
import { BreakpointCondition } from './BreakpointCondition'
import { breakpointGutter } from './breakpointGutter'
import { useDebugStore } from '../debug/debugStore'
import { offsetAt, smallestChange } from './textChanges'
import { useShallow } from 'zustand/react/shallow'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { yaml } from '@codemirror/lang-yaml'
import { aether } from '../lang-aether'
import { gutter, GutterMarker } from '@codemirror/view'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ExtractedSymbol } from '../services/syntax/syntaxTypes'
import type { SerializedNode, SerializedTree } from '../services/syntax/syntaxTypes'

// --- Syntax Highlighting ---
import { bracketMatching, foldGutter, foldKeymap, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import type { LspDiagnostic } from '../lsp/server/aetherEmbeddedServer'

const aetherHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#c084fc' }, // purple-400
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: '#d4d4d4' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: '#67e8f9' }, // cyan-300
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: '#fdba74' }, // orange-300
  { tag: [tags.definition(tags.name), tags.separator], color: '#d4d4d4' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: '#fdba74' }, // orange-300
  { tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link, tags.special(tags.string)], color: '#f472b6' }, // pink-400
  { tag: [tags.meta, tags.comment], color: '#6b7280', fontStyle: 'italic' }, // gray-500
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: '#6b7280', textDecoration: 'underline' },
  { tag: tags.heading, fontWeight: 'bold', color: '#c084fc' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: '#fdba74' }, // orange-300
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: '#fde047' }, // yellow-300
  { tag: tags.invalid, color: '#ff0000' },
])

// --- AI Gutter: connected to symbolsByFile + syntaxTrees ---

const aiGutterDataFacet = Facet.define<Record<number, 'warning' | 'suggestion'>, Record<number, 'warning' | 'suggestion'>>({
  combine: (values) => values[0] ?? {},
})

const aetherFileIdFacet = Facet.define<string | null, string | null>({
  combine: (values) => values.find((v) => v != null) ?? null,
})

const lineFromOffset = (content: string, offset: number): number =>
  content.slice(0, Math.min(offset, content.length)).split('\n').length

const collectErrorLines = (node: SerializedNode): number[] => {
  const lines: number[] = []
  if (node.type === 'ERROR') lines.push(node.startPosition.row + 1)
  for (const c of node.children ?? []) lines.push(...collectErrorLines(c))
  return lines
}

const EMPTY_SYMBOLS: ExtractedSymbol[] = []
const EMPTY_DIAGNOSTICS: LspDiagnostic[] = []

function lspDiagnosticsToCodeMirror(doc: Text, diags: LspDiagnostic[]): Diagnostic[] {
  return diags.map((d) => {
    const line = doc.line(Math.max(1, Math.min(d.line, doc.lines)))
    const from = d.range ? offsetAt(doc, d.range.start) : line.from
    const to = d.range ? offsetAt(doc, d.range.end) : line.to
    return { from, to: Math.max(from, to), severity: d.severity, message: d.message }
  })
}

const buildGutterData = (
  content: string,
  symbols: ExtractedSymbol[],
  tree: SerializedTree | undefined
): Record<number, 'warning' | 'suggestion'> => {
  const out: Record<number, 'warning' | 'suggestion'> = {}
  for (const s of symbols) {
    if (['function', 'class', 'import', 'export'].includes(s.kind)) {
      const line = lineFromOffset(content, s.startIndex)
      if (!out[line] || out[line] === 'suggestion') out[line] = 'suggestion'
    }
  }
  if (tree?.root) {
    for (const line of collectErrorLines(tree.root)) {
      out[line] = 'warning'
    }
  }
  return out
}

class AIGutterMarker extends GutterMarker {
  kind: 'warning' | 'suggestion'
  lineNumber: number
  fileId: string | null

  constructor(kind: 'warning' | 'suggestion', lineNumber: number, fileId: string | null) {
    super()
    this.kind = kind
    this.lineNumber = lineNumber
    this.fileId = fileId
  }

  toDOM() {
    const span = document.createElement('span')
    span.className = 'flex items-center justify-center w-full h-full cursor-pointer hover:bg-white/10 rounded transition-colors'
    if (this.kind === 'warning') {
      span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgb(234 179 8)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`
    } else {
      span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="rgb(168 85 247)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`
    }
    span.onclick = (e) => {
      e.stopPropagation()
      window.dispatchEvent(
        new CustomEvent('aether-ai-click', {
          detail: { kind: this.kind, line: this.lineNumber, fileId: this.fileId },
        })
      )
    }
    return span
  }
}

const aiGutter = gutter({
  class: 'cm-ai-gutter',
  lineMarker(view, line) {
    const data = view.state.facet(aiGutterDataFacet)
    const lineNum = view.state.doc.lineAt(line.from).number
    const marker = data[lineNum]
    const fileId = view.state.facet(aetherFileIdFacet)
    return marker ? new AIGutterMarker(marker, lineNum, fileId) : null
  },
  initialSpacer: () => new AIGutterMarker('suggestion', 0, null),
})

// --- End AI Gutter ---

function languageForFile(fileId: string | null) {
  if (!fileId) return []
  const lower = fileId.toLowerCase()
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return yaml()
  if (lower.endsWith('.aether')) return aether()
  if (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.js') || lower.endsWith('.jsx')) return javascript({ typescript: true })
  if (lower.endsWith('.json')) return json()
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return markdown()
  return []
}

const getThemeConfig = (theme: string) => {
  switch (theme) {
    case 'Sublime':
      return {
        bg: '#272822',
        text: '#F8F8F2',
        gutterBg: '#272822',
        gutterText: '#8F908A',
        selection: '#49483E',
      }
    case 'Monokai':
      return {
        bg: '#272822',
        text: '#F8F8F2',
        gutterBg: '#272822',
        gutterText: '#8F908A',
        selection: '#49483E',
      }
    case 'Nord':
      return {
        bg: '#2E3440',
        text: '#D8DEE9',
        gutterBg: '#2E3440',
        gutterText: '#4C566A',
        selection: '#434C5E',
      }
    case 'Solarized Light':
      return {
        bg: '#fdf6e3',
        text: '#657b83',
        gutterBg: '#fdf6e3',
        gutterText: '#93a1a1',
        selection: '#eee8d5',
      }
    case 'Solarized Dark':
      return {
        bg: '#002b36',
        text: '#839496',
        gutterBg: '#002b36',
        gutterText: '#586e75',
        selection: '#073642',
      }
    case 'Aether':
    default:
      return {
        bg: '#1e1e1e',
        text: '#d4d4d4',
        gutterBg: '#1e1e1e',
        gutterText: '#6b7280',
        selection: 'rgba(147, 51, 234, 0.30)',
      }
  }
}

const CHANGE_DELAY_MS = 250

// Shared by all editors: the state kept for a file may be shown later by another
// instance of this component, which must be able to replace these parts.
const languageCompartment = new Compartment()
const wrapCompartment = new Compartment()
const themeCompartment = new Compartment()
const minimapCompartment = new Compartment()
const aiGutterDataCompartment = new Compartment()
const fileIdFacetCompartment = new Compartment()
const listenerCompartment = new Compartment()
const readOnlyCompartment = new Compartment()
const debugCompartment = new Compartment()
const NO_BREAKPOINTS: Breakpoint[] = []

/** Marks a change that comes from the store, which must not be sent back to it. */
const fromStore = Annotation.define<boolean>()

const metricsOf = (state: EditorState): EditorMetrics => {
  const sel = state.selection.main
  const line = state.doc.lineAt(sel.head)
  return { line: line.number, column: sel.head - line.from + 1, selectionLength: sel.to - sel.from }
}

/** CodeMirror only keeps `\n`; files with Windows line ends must keep theirs. */
const textForDisk = (state: EditorState, crlf: boolean): string =>
  crlf ? state.doc.toString().replace(/\n/g, '\r\n') : state.doc.toString()

const travel = (direction: 'goBack' | 'goForward') => () => {
  useEditorStore.getState()[direction]()
  return true
}

/** On a Mac, Alt with an arrow moves by words. */
const historyOfPlaces = [
  { key: 'Alt-ArrowLeft', mac: 'Ctrl--', run: travel('goBack') },
  { key: 'Alt-ArrowRight', mac: 'Ctrl-Shift--', run: travel('goForward') },
]

const minimapExtension = (enabled: boolean) =>
  showMinimap.of(
    enabled
      ? { create: () => ({ dom: document.createElement('div') }), displayText: 'blocks', showOverlay: 'mouse-over' }
      : null
  )

/** Without a selection, the whole line is used, as Ctrl+C and Ctrl+X do. */
function copyToClipboard(view: EditorView, remove: boolean): boolean {
  if (!navigator.clipboard) return false
  const { state } = view
  const sel = state.selection.main
  const line = state.doc.lineAt(sel.head)
  const range = sel.empty ? { from: line.from, to: Math.min(line.to + 1, state.doc.length) } : { from: sel.from, to: sel.to }
  const text = sel.empty ? `${line.text}\n` : state.sliceDoc(range.from, range.to)
  navigator.clipboard.writeText(text).then(
    () => {
      // Only what was copied may go, and only if it is still there.
      if (remove && !view.state.readOnly && view.state.doc.eq(state.doc)) view.dispatch({ changes: range, userEvent: 'delete.cut' })
    },
    (err) => console.warn('Copy failed', err)
  )
  return true
}

function pasteFromClipboard(view: EditorView): boolean {
  if (!navigator.clipboard?.readText) return false
  if (view.state.readOnly) return true
  navigator.clipboard.readText().then(
    (text) => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true }),
    (err) => console.warn('Paste failed', err)
  )
  return true
}

export function CodeEditor(props: {
  fileId: string | null
  value: string
  /** Called shortly after the user typed, with the file the text belongs to. */
  onChange: (fileId: string, next: string) => void
  fontSizePx: number
  fontFamily: string
  theme: string
  wordWrap: boolean
  minimap?: boolean
  /** Rappel ligne / colonne / taille de sélection (barre type IDE). */
  onEditorMetrics?: (m: EditorMetrics) => void
  /** Volet pour split éditeur + commandes ciblées. */
  paneId?: 'primary' | 'secondary'
}) {
  const { fileId, value, onChange, fontSizePx, fontFamily, theme, wordWrap, minimap = false, onEditorMetrics, paneId = 'primary' } = props
  const onEditorMetricsRef = useRef(onEditorMetrics)
  onEditorMetricsRef.current = onEditorMetrics
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  /** The last text exchanged with the store, in either direction. */
  const knownValueRef = useRef<string | null>(null)
  const shownFileRef = useRef<string | null>(null)
  const crlfRef = useRef(false)
  const debounceRef = useRef<number | null>(null)

  const symbols = useEditorStore(useShallow((s) => s.symbolsByFile[fileId ?? ''] ?? EMPTY_SYMBOLS))
  const syntaxTree = useEditorStore(useShallow((s) => s.syntaxTrees[fileId ?? '']))
  const lspDiagnostics = useEditorStore(useShallow((s) => s.diagnosticsByFile[fileId ?? ''] ?? EMPTY_DIAGNOSTICS))

  const gutterData = useMemo(
    () => buildGutterData(value, symbols, syntaxTree),
    [value, symbols, syntaxTree]
  )

  const breakpoints = useEditorStore((s) => s.breakpoints[fileId ?? ''] ?? NO_BREAKPOINTS)
  const stoppedAt = useDebugStore((s) => {
    const frame = s.status === 'paused' ? s.frames[s.selected] : undefined
    return frame && frame.fileId === fileId ? frame.line : null
  })
  const debugMarks = useMemo(
    () =>
      fileId?.endsWith('.aether')
        ? breakpointGutter(
            breakpoints,
            stoppedAt,
            (line) => useEditorStore.getState().toggleBreakpoint(fileId, line),
            (line) => useDebugStore.setState({ asking: { fileId, line } })
          )
        : [],
    [fileId, breakpoints, stoppedAt]
  )

  const language = useMemo(() => languageForFile(fileId), [fileId])
  const baseTheme = useMemo(() => {
    const themeConfig = getThemeConfig(theme)
    return EditorView.theme(
      {
        '&': {
          height: '100%',
          backgroundColor: themeConfig.bg,
          color: themeConfig.text,
          fontSize: `${fontSizePx}px`,
          fontFamily: `${fontFamily}, monospace`,
        },
        '.cm-content': { caretColor: '#ffffff' },
        '.cm-gutters': {
          backgroundColor: themeConfig.gutterBg,
          color: themeConfig.gutterText,
          borderRight: '1px solid rgba(255,255,255,0.05)',
        },
        '.cm-ai-gutter': {
          width: '24px',
          backgroundColor: themeConfig.gutterBg,
          borderRight: '1px solid rgba(255,255,255,0.05)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        },
        '.cm-activeLineGutter': { backgroundColor: 'rgba(255,255,255,0.04)' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.03)' },
        '.cm-foldGutter': { minWidth: '14px' },
        '.cm-foldPlaceholder': { background: 'rgba(255,255,255,0.06)', border: 'none' },
        '.cm-selectionBackground': { backgroundColor: themeConfig.selection },
        '&.cm-focused .cm-selectionBackground': { backgroundColor: themeConfig.selection },
        '&.cm-focused': { outline: 'none' },
      },
      { dark: true }
    )
  }, [fontSizePx, fontFamily, theme])

  /** Sends the text typed since the last change event to the store. */
  const flush = useCallback(() => {
    if (debounceRef.current === null) return
    window.clearTimeout(debounceRef.current)
    debounceRef.current = null
    const view = viewRef.current
    const file = shownFileRef.current
    if (!view || file === null) return
    const text = textForDisk(view.state, crlfRef.current)
    knownValueRef.current = text
    onChangeRef.current(file, text)
  }, [])

  const listener = EditorView.updateListener.of((u) => {
    if (u.selectionSet || u.docChanged) {
      const metrics = metricsOf(u.state)
      onEditorMetricsRef.current?.(metrics)
      if (shownFileRef.current !== null) noteCursor(shownFileRef.current, { line: metrics.line - 1, character: metrics.column - 1 })
    }
    if (!u.docChanged || u.transactions.some((tr) => tr.annotation(fromStore))) return
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(flush, CHANGE_DELAY_MS)
  })

  /** Everything that belongs to this editor and not to the file. */
  const configEffects = () => [
    listenerCompartment.reconfigure([listener, aetherServerFeatures(() => shownFileRef.current)]),
    languageCompartment.reconfigure([language]),
    readOnlyCompartment.reconfigure(EditorState.readOnly.of(fileId !== null && fileId in useEditorStore.getState().outsideFiles)),
    themeCompartment.reconfigure(baseTheme),
    wrapCompartment.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    minimapCompartment.reconfigure(minimapExtension(minimap)),
    aiGutterDataCompartment.reconfigure(aiGutterDataFacet.of(gutterData)),
    fileIdFacetCompartment.reconfigure(aetherFileIdFacet.of(fileId)),
    debugCompartment.reconfigure(debugMarks),
  ]

  const createState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        debugCompartment.of([]),
        lineNumbers(),
        foldGutter(),
        highlightSpecialChars(),
        drawSelection(),
        highlightActiveLine(),
        bracketMatching(),
        history(),
        autocompletion(),
        keymap.of([...historyOfPlaces, ...completionKeymap, indentWithTab, ...foldKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        search(),
        highlightSelectionMatches({ highlightWordAroundCursor: true }),
        aiGutter,
        listenerCompartment.of([]),
        themeCompartment.of([]),
        wrapCompartment.of([]),
        languageCompartment.of([]),
        readOnlyCompartment.of([]),
        syntaxHighlighting(aetherHighlightStyle),
        minimapCompartment.of([]),
        aiGutterDataCompartment.of([]),
        fileIdFacetCompartment.of([]),
      ],
    })

  /** Keeps the undo history, the cursor and the scroll position of the file on screen. */
  const leaveFile = useCallback(() => {
    flush()
    const view = viewRef.current
    const file = shownFileRef.current
    if (view && file !== null && useEditorStore.getState().openFiles.includes(file)) {
      keepEditorSession(paneId, file, { state: view.state, scroll: view.scrollSnapshot() })
    }
  }, [flush, paneId])

  useEffect(() => {
    if (!hostRef.current) return
    const view = new EditorView({ parent: hostRef.current })
    viewRef.current = view
    const epoch = useEditorStore.getState().workspaceEpoch
    const unregister = registerPendingEdits(flush)
    const unregisterKeeper = registerSessionKeeper(leaveFile)

    const runner = (cmd: EditorCommand): boolean => {
      try {
        if (cmd === 'undo') return undo(view)
        if (cmd === 'redo') return redo(view)
        if (cmd === 'selectAll') return selectAll(view)
        if (cmd === 'findInFile') return openSearchPanel(view)
        view.focus()
        if (cmd === 'goToDefinition') return goToDefinition(view, shownFileRef.current)
        if (cmd === 'formatDocument') return formatDocument(view, shownFileRef.current)
        return cmd === 'paste' ? pasteFromClipboard(view) : copyToClipboard(view, cmd === 'cut')
      } catch {
        return false
      }
    }
    const tid = window.setTimeout(() => useEditorStore.getState().setEditorCommandRunner(paneId, runner), 0)

    const onFocusIn = () => {
      // Text just typed in the other pane must be here before this one is edited.
      flushPendingEdits()
      useEditorStore.getState().setActiveEditorPane(paneId)
    }
    view.dom.addEventListener('focusin', onFocusIn)

    return () => {
      // After another workspace was loaded, this text must not reach a file with the same name.
      if (useEditorStore.getState().workspaceEpoch === epoch) leaveFile()
      else if (debounceRef.current !== null) window.clearTimeout(debounceRef.current)
      debounceRef.current = null
      unregister()
      unregisterKeeper()
      view.dom.removeEventListener('focusin', onFocusIn)
      window.clearTimeout(tid)
      useEditorStore.getState().setEditorCommandRunner(paneId, null)
      view.destroy()
      viewRef.current = null
      shownFileRef.current = null
    }
  }, [flush, leaveFile, paneId])

  /** Shows `value`: another file, or a change that came from outside this editor. */
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const doc = value.replace(/\r\n?/g, '\n')
    if (shownFileRef.current !== fileId) {
      leaveFile()
      const session = fileId === null ? undefined : getEditorSession(paneId, fileId)
      view.setState(session?.state ?? createState(doc))
      shownFileRef.current = fileId
      view.dispatch({ effects: session ? [...configEffects(), session.scroll] : configEffects() })
      onEditorMetricsRef.current?.(metricsOf(view.state))
    } else if (value === knownValueRef.current) {
      return
    } else if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    knownValueRef.current = value
    crlfRef.current = value.includes('\r\n')
    const changes = smallestChange(view.state.doc.toString(), doc)
    if (changes) view.dispatch({ changes, annotations: fromStore.of(true) })
    // The other effects below follow the settings; only the file and its text matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, value, paneId, leaveFile])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: languageCompartment.reconfigure([language]) })
  }, [language])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: debugCompartment.reconfigure(debugMarks) })
  }, [debugMarks])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeCompartment.reconfigure(baseTheme) })
  }, [baseTheme])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: wrapCompartment.reconfigure(wordWrap ? EditorView.lineWrapping : []) })
  }, [wordWrap])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: minimapCompartment.reconfigure(minimapExtension(minimap)) })
  }, [minimap])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: aiGutterDataCompartment.reconfigure(aiGutterDataFacet.of(gutterData)) })
  }, [gutterData])

  useEffect(() => {
    const view = viewRef.current
    // CodeMirror then moves the marks along with the text, until the next answer.
    view?.dispatch(setDiagnostics(view.state, lspDiagnosticsToCodeMirror(view.state.doc, lspDiagnostics)))
  }, [lspDiagnostics, fileId])

  const reveal = useEditorStore((s) => (s.activeEditorPane === paneId ? s.revealTarget : null))
  useEffect(() => {
    const view = viewRef.current
    if (!view || !reveal || reveal.fileId !== fileId) return
    const pos = offsetAt(view.state.doc, reveal)
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    view.focus()
    useEditorStore.getState().revealDone()
  }, [reveal, fileId])

  useEffect(() => {
    const onGotoSymbol = (event: Event) => {
      const custom = event as CustomEvent<{ fileId: string; startIndex: number }>
      const detail = custom.detail
      if (!detail || detail.fileId !== fileId) return
      const view = viewRef.current
      if (!view) return
      // The index counts the characters of the file; the editor keeps one per line end.
      const before = useEditorStore.getState().getFileContent(detail.fileId).slice(0, detail.startIndex)
      const pos = Math.max(0, Math.min(before.replace(/\r\n/g, '\n').length, view.state.doc.length))
      view.dispatch({
        selection: { anchor: pos },
        scrollIntoView: true,
      })
      view.focus()
    }
    window.addEventListener('aether-goto-symbol', onGotoSymbol as EventListener)
    return () => window.removeEventListener('aether-goto-symbol', onGotoSymbol as EventListener)
  }, [fileId])

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      <BreakpointCondition fileId={fileId} />
      <div ref={hostRef} data-testid="code-editor" className="flex-1 min-h-0 w-full overflow-hidden" />
    </div>
  )
}
