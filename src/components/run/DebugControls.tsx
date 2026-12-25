/** Buttons and callers of the program being debugged, beside its terminal. */
import { ArrowDownToLine, ArrowUpFromLine, CornerUpRight, Pause, Play } from 'lucide-react'
import { useDebugStore } from '../../debug/debugStore'

export function DebugButtons() {
  const { status, resume, pause, next, stepInto, finish } = useDebugStore()
  const paused = status === 'paused'
  const buttons = [
    paused
      ? { title: 'Continue (F5)', icon: Play, action: resume, enabled: true }
      : { title: 'Pause (F6)', icon: Pause, action: pause, enabled: status === 'running' },
    { title: 'Step Over (F10)', icon: CornerUpRight, action: next, enabled: paused },
    { title: 'Step Into (F11)', icon: ArrowDownToLine, action: stepInto, enabled: paused },
    { title: 'Step Out (Shift+F11)', icon: ArrowUpFromLine, action: finish, enabled: paused },
  ]
  return (
    <div className="flex items-center gap-0.5">
      {buttons.map(({ title, icon: Icon, action, enabled }) => (
        <button
          key={title}
          type="button"
          title={title}
          aria-label={title}
          disabled={!enabled}
          onClick={() => action()}
          className="p-1 rounded text-sky-300 hover:bg-white/10 disabled:text-gray-600 disabled:hover:bg-transparent transition-colors"
        >
          <Icon size={12} />
        </button>
      ))}
    </div>
  )
}

/** The compiler gives closures a name that nobody wrote. */
const shownName = (name: string) => (name.startsWith('__closure_') ? 'closure' : name)

export function CallStack() {
  const { status, frames, selected, message, selectFrame } = useDebugStore()
  return (
    <div data-testid="call-stack" className="w-64 shrink-0 min-h-0 overflow-y-auto border-l border-white/5 text-[11px]">
      <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-gray-500">Call stack</div>
      {message && <div className="px-3 pb-1.5 text-red-400">{message}</div>}
      {status === 'paused' && frames.length === 0 && <div className="px-3 text-gray-500">Stopped outside Aether code</div>}
      {status !== 'paused' && <div className="px-3 text-gray-500">{status === 'starting' ? 'Building…' : 'Running…'}</div>}
      {frames.map((frame, i) => (
        <button
          key={i}
          type="button"
          onClick={() => selectFrame(i)}
          title={frame.path ?? undefined}
          className={`w-full flex items-baseline gap-2 px-3 py-1 text-left hover:bg-white/5 ${i === selected ? 'bg-white/10 text-white' : 'text-gray-300'}`}
        >
          <span className="truncate font-mono">{shownName(frame.name)}</span>
          <span className="ml-auto shrink-0 text-gray-500">{`${frame.path?.split('/').pop() ?? ''}:${frame.line ?? '?'}`}</span>
        </button>
      ))}
    </div>
  )
}
