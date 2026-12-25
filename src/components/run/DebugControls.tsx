/** Buttons and callers of the program being debugged, beside its terminal. */
import { useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, CornerUpRight, Pause, Play } from 'lucide-react'
import { useDebugStore, type ShownFrame } from '../../debug/debugStore'
import type { Variable } from '../../debug/gdbVariables'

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

const TITLE = 'px-3 py-1.5 text-[10px] uppercase tracking-wider text-gray-500'

function VariableRow({ variable, path, depth, open, toggle }: { variable: Variable; path: string; depth: number; open: ReadonlySet<string>; toggle: (path: string) => void }) {
  const { name, type, value, children } = variable
  const isOpen = children !== undefined && open.has(path)
  return (
    <>
      <button
        type="button"
        onClick={() => children && toggle(path)}
        aria-expanded={children ? isOpen : undefined}
        title={`${name}: ${type} = ${value}`}
        style={{ paddingLeft: `${12 + depth * 12}px` }}
        className="w-full flex items-baseline gap-1.5 pr-3 py-0.5 text-left font-mono hover:bg-white/5"
      >
        <span className="w-2 shrink-0 text-gray-500">{children ? (isOpen ? '▾' : '▸') : ''}</span>
        <span className="shrink-0 text-sky-300">{name}</span>
        <span className="truncate text-gray-200">{value}</span>
      </button>
      {isOpen && children.map((child, i) => <VariableRow key={i} variable={child} path={`${path}/${child.name}`} depth={depth + 1} open={open} toggle={toggle} />)}
    </>
  )
}

function Variables() {
  const { status, variables, variablesProblem } = useDebugStore()
  // By path, so that a value stays open from one step to the next.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (path: string) =>
    setOpen((before) => {
      const after = new Set(before)
      if (!after.delete(path)) after.add(path)
      return after
    })
  if (status !== 'paused') return null
  return (
    <div data-testid="variables" className="pb-1.5 border-b border-white/5">
      <div className={TITLE}>Variables</div>
      {variablesProblem && <div className="px-3 text-gray-500">{variablesProblem}</div>}
      {!variablesProblem && variables?.length === 0 && <div className="px-3 text-gray-500">None here</div>}
      {variables?.map((v) => <VariableRow key={v.name} variable={v} path={v.name} depth={0} open={open} toggle={toggle} />)}
    </div>
  )
}

function Frames({ frames, selected, onSelect }: { frames: ShownFrame[]; selected: number | null; onSelect: (index: number) => void }) {
  return frames.map((frame, i) => (
    <button
      key={i}
      type="button"
      onClick={() => onSelect(i)}
      title={frame.path ?? undefined}
      className={`w-full flex items-baseline gap-2 px-3 py-1 text-left hover:bg-white/5 ${i === selected ? 'bg-white/10 text-white' : 'text-gray-300'}`}
    >
      <span className="truncate font-mono">{shownName(frame.name)}</span>
      <span className="ml-auto shrink-0 text-gray-500">{`${frame.path?.split('/').pop() ?? ''}:${frame.line ?? '?'}`}</span>
    </button>
  ))
}

/** The variables, the callers and the other tasks of the paused program. */
export function CallStack() {
  const { status, frames, selected, message, tasks, selectFrame, selectTask } = useDebugStore()
  return (
    <div data-testid="call-stack" className="w-80 shrink-0 min-h-0 overflow-y-auto border-l border-white/5 text-[11px]">
      {message && <div className="px-3 pt-1.5 text-red-400">{message}</div>}
      <Variables />
      <div className={TITLE}>Call stack</div>
      {status === 'paused' && frames.length === 0 && <div className="px-3 text-gray-500">Stopped outside Aether code</div>}
      {status !== 'paused' && <div className="px-3 text-gray-500">{status === 'starting' ? 'Building…' : 'Running…'}</div>}
      <Frames frames={frames} selected={selected} onSelect={selectFrame} />
      {tasks.map((task) => (
        <div key={task.thread}>
          <div className={TITLE}>{`Task ${task.thread}`}</div>
          <Frames frames={task.frames} selected={null} onSelect={(i) => selectTask(task.thread, i)} />
        </div>
      ))}
    </div>
  )
}
