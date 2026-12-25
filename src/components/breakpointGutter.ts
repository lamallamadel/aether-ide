/** The margin for breakpoints, and the line where the program stopped. */
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, gutter, GutterMarker } from '@codemirror/view'
import type { Breakpoint } from '../debug/breakpoints'

class BreakpointMarker extends GutterMarker {
  private readonly condition: string | undefined
  constructor(condition: string | undefined) {
    super()
    this.condition = condition
  }
  override eq(other: BreakpointMarker) {
    return other.condition === this.condition
  }
  override toDOM() {
    const dot = document.createElement('span')
    dot.className = this.condition ? 'cm-breakpoint cm-conditional' : 'cm-breakpoint'
    if (this.condition) dot.title = this.condition
    return dot
  }
}

const look = EditorView.baseTheme({
  '.cm-breakpoint-gutter': { width: '16px', cursor: 'pointer' },
  '.cm-breakpoint-gutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'center' },
  '.cm-breakpoint-gutter .cm-gutterElement:hover:empty::before': {
    content: '""', width: '9px', height: '9px', borderRadius: '50%', backgroundColor: 'rgba(239, 68, 68, 0.35)',
  },
  '.cm-breakpoint': { width: '9px', height: '9px', borderRadius: '50%', backgroundColor: 'rgb(239, 68, 68)' },
  '.cm-conditional': { backgroundColor: 'transparent', border: '2px solid rgb(239, 68, 68)', boxSizing: 'border-box' },
  '.cm-line.cm-debug-line': { backgroundColor: 'rgba(250, 204, 21, 0.22)' },
})

/** Lines are counted from 1. */
export function breakpointGutter(
  breakpoints: Breakpoint[],
  stoppedAt: number | null,
  toggle: (line: number) => void,
  editCondition: (line: number) => void
): Extension {
  const markers = new Map(breakpoints.map((b) => [b.line, new BreakpointMarker(b.condition)]))
  return [
    look,
    gutter({
      class: 'cm-breakpoint-gutter',
      lineMarker: (view, block) => markers.get(view.state.doc.lineAt(block.from).number) ?? null,
      domEventHandlers: {
        mousedown: (view, block, event) => {
          if ((event as MouseEvent).button !== 0) return false
          toggle(view.state.doc.lineAt(block.from).number)
          return true
        },
        contextmenu: (view, block, event) => {
          event.preventDefault()
          editCondition(view.state.doc.lineAt(block.from).number)
          return true
        },
      },
    }),
    EditorView.decorations.of((view) => {
      const marks = new RangeSetBuilder<Decoration>()
      if (stoppedAt !== null && stoppedAt <= view.state.doc.lines) {
        const { from } = view.state.doc.line(stoppedAt)
        marks.add(from, from, Decoration.line({ class: 'cm-debug-line' }))
      }
      return marks.finish()
    }),
  ]
}
