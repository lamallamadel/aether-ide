/** The programs being debugged, each in one of the runs of `runStore`. */
import { create } from 'zustand'
import { useRunStore } from '../run/runStore'
import { useEditorStore } from '../state/editorStore'
import { GdbSession, type DebugFrame, type DebugTask, type DebugView, type SourceLine } from './gdbSession'
import type { Variable } from './gdbVariables'

export type ShownFrame = DebugFrame & { fileId: string | null }
export type ShownTask = { thread: string; frames: ShownFrame[] }

type Program = {
  status: DebugView['status']
  message?: string
  /** Nearest first; empty unless the program is paused. */
  frames: ShownFrame[]
  /** The task whose functions are in `frames`. */
  thread: string
  selected: number
  /** The other tasks. */
  tasks: ShownTask[]
  /** Those of the selected function; null while gdb has not answered. */
  variables: Variable[] | null
  variablesProblem?: string
}

/** The fields of `Program` are those of the current one: the keys and the editor follow it. */
interface DebugState extends Program {
  /** The run that is debugged; null when there is none. */
  instanceId: string | null
  /** The breakpoint whose condition is being written. */
  asking: { fileId: string; line: number } | null
  /** Makes another program the current one, if it is being debugged. */
  focus: (instanceId: string) => void
  selectFrame: (index: number) => void
  /** Shows another task; the steps are then its own. */
  selectTask: (thread: string, index: number) => void
  resume: () => void
  pause: () => void
  next: () => void
  stepInto: () => void
  finish: () => void
}

/** What an open session needs and nobody displays. */
type Session = { root: string; gdb: GdbSession; program: Program; close: () => void }
const sessions = new Map<string, Session>()
/** Requested, and not answered yet. */
let opening = 0
let lastQuestion = 0

const NOTHING: Program = {
  status: 'ended', message: undefined, frames: [], thread: '', selected: 0, tasks: [], variables: null, variablesProblem: undefined,
}
const current = () => sessions.get(useDebugStore.getState().instanceId ?? '')

function change(instanceId: string, changes: Partial<Program>) {
  const session = sessions.get(instanceId)
  if (!session) return
  session.program = { ...session.program, ...changes }
  if (useDebugStore.getState().instanceId === instanceId) useDebugStore.setState(changes)
}

export const useDebugStore = create<DebugState>((set, get) => ({
  ...NOTHING,
  instanceId: null,
  asking: null,
  focus: (instanceId) => {
    const session = sessions.get(instanceId)
    if (session && get().instanceId !== instanceId) set({ ...NOTHING, ...session.program, instanceId })
  },
  selectFrame: (index) => {
    const { instanceId, frames, thread } = get()
    const frame = frames[index]
    if (!frame || !instanceId) return
    change(instanceId, { selected: index, variables: null, variablesProblem: undefined })
    void askVariables(instanceId, thread, frame.level)
    if (!frame.fileId || frame.line === null) return
    const editor = useEditorStore.getState()
    const place = { line: frame.line - 1, character: 0 }
    if (editor.findNode(frame.fileId)?.type === 'file') editor.openFileAt(frame.fileId, place)
    else void editor.openOutsideFile(frame.fileId, place)
  },
  selectTask: (thread, index) => {
    const { instanceId, tasks, frames, thread: before } = get()
    const task = tasks.find((t) => t.thread === thread)
    if (!task || !instanceId) return
    const others = tasks.map((t) => (t === task ? { thread: before, frames } : t))
    change(instanceId, { thread, frames: task.frames, tasks: others })
    current()?.gdb.selectThread(thread)
    get().selectFrame(index)
  },
  resume: () => current()?.gdb.resume(),
  pause: () => current()?.gdb.pause(),
  next: () => current()?.gdb.next(),
  stepInto: () => current()?.gdb.stepInto(),
  finish: () => current()?.gdb.finish(),
}))

async function askVariables(instanceId: string, thread: string, level: number) {
  const question = ++lastQuestion
  const answered = (changes: Partial<Program>) => {
    if (question === lastQuestion) change(instanceId, changes)
  }
  try {
    answered({ variables: (await sessions.get(instanceId)?.gdb.variables(thread, level)) ?? null })
  } catch (err) {
    const { message } = err as Error
    answered({ variables: [], variablesProblem: /undefined mi command/i.test(message) ? 'Showing variables takes gdb 12 or later' : message })
  }
}

export const isDebugging = () => opening > 0 || sessions.size > 0

const sourceLines = (root: string, breakpoints = useEditorStore.getState().breakpoints): SourceLine[] =>
  Object.entries(breakpoints).flatMap(([fileId, list]) =>
    // A file outside the folder is known by its whole path.
    list.map((b) => ({ ...b, path: fileId.startsWith('/') ? fileId : `${root}/${fileId}` }))
  )

const fileIdOf = (path: string | null, root: string) => (path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)

function refused(id: number, reason: string) {
  const { breakpoints, announce } = useEditorStore.getState()
  for (const [fileId, list] of Object.entries(breakpoints)) {
    const line = list.find((b) => b.id === id)?.line
    if (line) announce(`${fileId}:${line} stops every time, its condition cannot be used: ${reason}`, 8000)
  }
}

/** Opens the channel to gdb. Returns the folder of its pipes. */
export async function openDebugger(instanceId: string, root: string, distro: string | undefined): Promise<string> {
  const ipc = window.__aetherIpc
  if (!ipc) throw new Error('Electron required to debug programs')
  opening++
  const early: string[] = []
  const unsubscribe = ipc.on('aether:debug-line', (data) => {
    const { debugId, line } = data as { debugId?: string; line: string }
    if (debugId !== instanceId) return
    const session = sessions.get(instanceId)
    if (session) session.gdb.receive(line)
    else early.push(line)
  })
  try {
    const answer = (await ipc.invoke('aether:debug-open', { id: instanceId, root, distro })) as { root: string; folder: string }
    const realRoot = answer.root.replace(/\/+$/, '')
    const shown = (frames: DebugFrame[]) => frames.map((frame) => ({ ...frame, fileId: fileIdOf(frame.path, realRoot) }))
    const gdb = new GdbSession(
      {
        send: (line) => ipc.send('aether:debug-send', instanceId, line),
        onChange: ({ status, message, frames, thread }) => {
          change(instanceId, { ...NOTHING, status, message, frames: shown(frames), thread: thread ?? '' })
          if (status !== 'paused') return
          // The one that stopped is the one to look at.
          useDebugStore.getState().focus(instanceId)
          const { bottomTabs, activeBottomTabId, setActiveBottomTab } = useRunStore.getState()
          const tab = bottomTabs.find((t) => t.instanceId === instanceId)
          if (tab && tab.id !== activeBottomTabId) setActiveBottomTab(tab.id)
          useDebugStore.getState().selectFrame(0)
        },
        onTasks: (tasks: DebugTask[]) => change(instanceId, { tasks: tasks.map((t) => ({ ...t, frames: shown(t.frames) })) }),
        onRefused: refused,
      },
      sourceLines(realRoot)
    )
    const program: Program = { ...NOTHING, status: 'starting' }
    const close = () => {
      unsubscribe()
      ipc.send('aether:debug-close', instanceId)
    }
    sessions.set(instanceId, { root: realRoot, gdb, program, close })
    useDebugStore.setState({ ...program, instanceId })
    early.forEach((line) => gdb.receive(line))
    return answer.folder
  } catch (err) {
    unsubscribe()
    throw err
  } finally {
    opening--
  }
}

/** To call when the program has ended, or could not start. */
export function closeDebugger(instanceId: string) {
  const session = sessions.get(instanceId)
  if (!session) return
  sessions.delete(instanceId)
  session.close()
  if (useDebugStore.getState().instanceId !== instanceId) return
  const [next] = [...sessions].reverse()
  useDebugStore.setState(next ? { ...next[1].program, instanceId: next[0] } : { ...NOTHING, instanceId: null })
}

// Only new and removed breakpoints matter to gdb: the program keeps the lines it was built with.
useEditorStore.subscribe((now, before) => {
  if (now.breakpoints === before.breakpoints) return
  for (const { root, gdb } of sessions.values()) {
    const [is, was] = [sourceLines(root, now.breakpoints), sourceLines(root, before.breakpoints)]
    for (const old of was) if (!is.some((b) => b.id === old.id)) gdb.removeBreakpoint(old.id)
    for (const added of is) if (!was.some((b) => b.id === added.id)) gdb.addBreakpoint(added)
  }
})
