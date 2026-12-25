/** The field for the condition of a breakpoint, above the text of its file. */
import { useState } from 'react'
import { gdbCondition } from '../debug/condition'
import { useDebugStore } from '../debug/debugStore'
import { useEditorStore } from '../state/editorStore'

function Field({ fileId, line }: { fileId: string; line: number }) {
  const [text, setText] = useState(() => useEditorStore.getState().breakpoints[fileId]?.find((b) => b.line === line)?.condition ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const close = () => useDebugStore.setState({ asking: null })
  const save = () => {
    try {
      gdbCondition(text)
    } catch (err) {
      return setProblem((err as Error).message)
    }
    useEditorStore.getState().setBreakpointCondition(fileId, line, text)
    close()
  }
  return (
    <div className="flex items-center gap-2 px-3 py-1.5 border-b border-white/10 bg-[#111] text-[11px] text-gray-300 shrink-0">
      <label className="flex flex-1 min-w-0 items-center gap-2">
        <span className="shrink-0">{`Line ${line}: stop only if`}</span>
        <input
          autoFocus
          value={text}
          placeholder="i == 3 && s.name == &quot;Ada&quot;"
          onChange={(e) => {
            setText(e.target.value)
            setProblem(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            else if (e.key === 'Escape') close()
          }}
          className="flex-1 min-w-0 rounded border border-white/10 bg-black/40 px-2 py-0.5 font-mono text-white outline-none focus:border-primary-500"
        />
      </label>
      <span className={problem ? 'text-red-400' : 'text-gray-500'}>{problem ?? 'Enter to keep, Esc to leave, empty to stop every time'}</span>
    </div>
  )
}

export function BreakpointCondition({ fileId }: { fileId: string | null }) {
  const asking = useDebugStore((s) => s.asking)
  if (!asking || asking.fileId !== fileId) return null
  return <Field key={`${asking.fileId}:${asking.line}`} {...asking} />
}
