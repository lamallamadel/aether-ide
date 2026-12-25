/** The margin for breakpoints, and the line where the program stopped. */
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, gutter, GutterMarker } from '@codemirror/view'

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const dot = document.createElement('span')
    dot.className = 'cm-breakpoint'
    return dot
  }
}
const marker = new BreakpointMarker()

const look = EditorView.baseTheme({
  '.cm-breakpoint-gutter': { width: '16px', cursor: 'pointer' },
  '.cm-breakpoint-gutter .cm-gutterElement': { display: 'flex', alignItems: 'center', justifyContent: 'center' },
  '.cm-breakpoint-gutter .cm-gutterElement:hover:empty::before': {
    content: '""', width: '9px', height: '9px', borderRadius: '50%', backgroundColor: 'rgba(239, 68, 68, 0.35)',
  },
  '.cm-breakpoint': { width: '9px', height: '9px', borderRadius: '50%', backgroundColor: 'rgb(239, 68, 68)' },
  '.cm-line.cm-debug-line': { backgroundColor: 'rgba(250, 204, 21, 0.22)' },
})

/** Lines are counted from 1. */
export function breakpointGutter(lines: number[], stoppedAt: number | null, toggle: (line: number) => void): Extension {
  const set = new Set(lines)
  return [
    look,
    gutter({
      class: 'cm-breakpoint-gutter',
      lineMarker: (view, block) => (set.has(view.state.doc.lineAt(block.from).number) ? marker : null),
      domEventHandlers: {
        mousedown: (view, block, event) => {
          if ((event as MouseEvent).button !== 0) return false
          toggle(view.state.doc.lineAt(block.from).number)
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
