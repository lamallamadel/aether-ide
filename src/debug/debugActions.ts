/** What the keys, the menu and the palette do; each says why when it cannot. */
import { debugActiveFile, debugSelected, stopInstance } from '../run/runEngine'
import { useEditorStore } from '../state/editorStore'
import { cursorIn } from '../state/editorSessions'
import { isDebugging, useDebugStore } from './debugStore'

const announce = (message: string) => useEditorStore.getState().announce(message, 4000)

const whenPaused = (action: 'resume' | 'next' | 'stepInto' | 'finish') => () => {
  const debug = useDebugStore.getState()
  if (debug.status === 'paused') debug[action]()
  else announce(isDebugging() ? 'The program is running: pause it first' : 'No program is being debugged')
}

function startOrContinue() {
  if (isDebugging()) return whenPaused('resume')()
  const { activeFileId, outsideFiles } = useEditorStore.getState()
  const isProgram = activeFileId?.endsWith('.aether') && !(activeFileId in outsideFiles)
  void (isProgram ? debugActiveFile() : debugSelected())
}

function pause() {
  const debug = useDebugStore.getState()
  if (debug.status === 'running') debug.pause()
  else announce('No program is running under the debugger')
}

function stop() {
  const { instanceId } = useDebugStore.getState()
  if (instanceId) stopInstance(instanceId)
  else announce('No program is being debugged')
}

function toggleBreakpointHere() {
  const { activeFileId, toggleBreakpoint } = useEditorStore.getState()
  if (activeFileId?.endsWith('.aether')) toggleBreakpoint(activeFileId, cursorIn(activeFileId).line + 1)
  else announce('Breakpoints are for Aether files')
}

function editConditionHere() {
  const { activeFileId } = useEditorStore.getState()
  if (activeFileId?.endsWith('.aether')) useDebugStore.setState({ asking: { fileId: activeFileId, line: cursorIn(activeFileId).line + 1 } })
  else announce('Breakpoints are for Aether files')
}

export const DEBUG_COMMANDS = [
  { id: 'debug-start', label: 'Debug / Continue', key: 'F5', shift: false, run: startOrContinue },
  { id: 'debug-stop', label: 'Stop Debugging', key: 'F5', shift: true, run: stop },
  { id: 'debug-pause', label: 'Pause', key: 'F6', shift: false, run: pause },
  { id: 'debug-breakpoint', label: 'Toggle Breakpoint', key: 'F9', shift: false, run: toggleBreakpointHere },
  { id: 'debug-condition', label: 'Breakpoint Condition…', key: 'F9', shift: true, run: editConditionHere },
  { id: 'debug-next', label: 'Step Over', key: 'F10', shift: false, run: whenPaused('next') },
  { id: 'debug-into', label: 'Step Into', key: 'F11', shift: false, run: whenPaused('stepInto') },
  { id: 'debug-out', label: 'Step Out', key: 'F11', shift: true, run: whenPaused('finish') },
]

export const keyLabel = ({ key, shift }: { key: string; shift: boolean }) => (shift ? `Shift+${key}` : key)

const commandOf = (e: KeyboardEvent) =>
  e.ctrlKey || e.metaKey || e.altKey ? undefined : DEBUG_COMMANDS.find((c) => c.key === e.key && c.shift === e.shiftKey)

/** For a terminal: programs use these keys too, so the debugger takes them only while it is at work. */
export const isDebugKey = (e: KeyboardEvent) => isDebugging() && commandOf(e) !== undefined

/** Returns true if the key was one of the debugger's. */
export function handleDebugKey(e: KeyboardEvent, inTerminal: boolean): boolean {
  const command = inTerminal && !isDebugging() ? undefined : commandOf(e)
  command?.run()
  return command !== undefined
}
