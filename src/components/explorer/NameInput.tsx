import { useEffect, useRef, useState } from 'react'
import { finishEditing, useExplorerUi, type EditKind } from './explorerUi'

const LABELS: Record<EditKind, string> = { rename: 'New name', newFolder: 'Folder name', newFile: 'File name' }

/** The field for a new name, in place of the entry. Enter accepts it, Escape gives up. */
export function NameInput({ kind, id, initial = '' }: { kind: EditKind; id: string; initial?: string }) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const stopEditing = useExplorerUi((s) => s.stopEditing)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    // The extension usually stays.
    const dot = initial.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [initial])

  const finish = async (leaving: boolean) => {
    if (busy.current) return
    if (leaving && (!name.trim() || name === initial)) return stopEditing()
    busy.current = true
    const problem = await finishEditing({ kind, id }, name)
    busy.current = false
    if (problem) setError(problem)
    else stopEditing()
  }

  return (
    <span className="flex-1 min-w-0" onClick={(e) => e.stopPropagation()}>
      <input
        ref={inputRef}
        value={name}
        aria-label={LABELS[kind]}
        aria-invalid={error !== null}
        spellCheck={false}
        className="w-full bg-black/40 border border-primary-500 rounded px-1 text-sm text-white outline-none"
        onChange={(e) => {
          setName(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) void finish(false)
          if (e.key === 'Escape') stopEditing()
        }}
        onBlur={() => {
          // After an error, clicking elsewhere gives up instead of asking again.
          if (error) stopEditing()
          else void finish(true)
        }}
      />
      {error && (
        <span role="alert" className="block text-xs text-red-400 whitespace-normal">
          {error}
        </span>
      )}
    </span>
  )
}
