/** The program being debugged: one at a time, in one of the runs of `runStore`. */
import { create } from 'zustand'
import { useEditorStore } from '../state/editorStore'
import { GdbSession, type DebugFrame, type DebugView, type SourceLine } from './gdbSession'

export type ShownFrame = DebugFrame & { fileId: string | null }

interface DebugState {
  /** The run that is debugged; null when there is none. */
  instanceId: string | null
  status: DebugView['status']
  message?: string
  /** Nearest first; empty unless the program is paused. */
  frames: ShownFrame[]
  selected: number
  selectFrame: (index: number) => void
  resume: () => void
  pause: () => void
  next: () => void
  stepInto: () => void
  finish: () => void
}

/** What the open session needs and nobody displays. */
type Session = { id: string; root: string; gdb: GdbSession; close: () => void }
let session: Session | null = null
/** Between the request and the answer, a second program must wait too. */
let opening = false

const NOTHING = { instanceId: null, status: 'ended' as const, message: undefined, frames: [], selected: 0 }

export const useDebugStore = create<DebugState>((set, get) => ({
  ...NOTHING,
  selectFrame: (index) => {
    const frame = get().frames[index]
    if (!frame?.fileId || frame.line === null) return
    set({ selected: index })
    const editor = useEditorStore.getState()
    const place = { line: frame.line - 1, character: 0 }
    if (editor.findNode(frame.fileId)?.type === 'file') editor.openFileAt(frame.fileId, place)
    else void editor.openOutsideFile(frame.fileId, place)
  },
  resume: () => session?.gdb.resume(),
  pause: () => session?.gdb.pause(),
  next: () => session?.gdb.next(),
  stepInto: () => session?.gdb.stepInto(),
  finish: () => session?.gdb.finish(),
}))

export const isDebugging = () => opening || session !== null

const sourceLines = (root: string, breakpoints = useEditorStore.getState().breakpoints): SourceLine[] =>
  Object.entries(breakpoints).flatMap(([fileId, list]) =>
    // A file outside the folder is known by its whole path.
    list.map(({ id, line }) => ({ id, line, path: fileId.startsWith('/') ? fileId : `${root}/${fileId}` }))
  )

const fileIdOf = (path: string | null, root: string) => (path?.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)

/** Opens the channel to gdb. Returns the folder of its pipes. */
export async function openDebugger(instanceId: string, root: string, distro: string | undefined): Promise<string> {
  const ipc = window.__aetherIpc
  if (!ipc) throw new Error('Electron required to debug programs')
  if (isDebugging()) throw new Error('Another program is being debugged')
  opening = true
  const early: string[] = []
  const mine = (data: unknown) => (data as { debugId?: string }).debugId === instanceId
  const unsubscribe = [
    ipc.on('aether:debug-line', (data) => {
      if (!mine(data)) return
      const { line } = data as { line: string }
      if (session) session.gdb.receive(line)
      else early.push(line)
    }),
  ]
  try {
    const answer = (await ipc.invoke('aether:debug-open', { id: instanceId, root, distro })) as { root: string; folder: string }
    const realRoot = answer.root.replace(/\/+$/, '')
    const gdb = new GdbSession(
      {
        send: (line) => ipc.send('aether:debug-send', instanceId, line),
        onChange: ({ status, message, frames }) => {
          const shown = frames.map((frame) => ({ ...frame, fileId: fileIdOf(frame.path, realRoot) }))
          useDebugStore.setState({ status, message, frames: shown, selected: 0 })
          if (status === 'paused') useDebugStore.getState().selectFrame(0)
        },
      },
      sourceLines(realRoot)
    )
    session = {
      id: instanceId,
      root: realRoot,
      gdb,
      close: () => {
        unsubscribe.forEach((f) => f())
        ipc.send('aether:debug-close', instanceId)
      },
    }
    useDebugStore.setState({ ...NOTHING, instanceId, status: 'starting' })
    early.forEach((line) => gdb.receive(line))
    return answer.folder
  } catch (err) {
    unsubscribe.forEach((f) => f())
    throw err
  } finally {
    opening = false
  }
}

/** To call when the program has ended, or could not start. */
export function closeDebugger(instanceId: string) {
  if (session?.id !== instanceId) return
  session.close()
  session = null
  useDebugStore.setState(NOTHING)
}

// Only new and removed breakpoints matter to gdb: the program keeps the lines it was built with.
useEditorStore.subscribe((now, before) => {
  if (now.breakpoints === before.breakpoints || !session) return
  const { root, gdb } = session
  const [is, was] = [sourceLines(root, now.breakpoints), sourceLines(root, before.breakpoints)]
  for (const old of was) if (!is.some((b) => b.id === old.id)) gdb.removeBreakpoint(old.id)
  for (const added of is) if (!was.some((b) => b.id === added.id)) gdb.addBreakpoint(added)
})
