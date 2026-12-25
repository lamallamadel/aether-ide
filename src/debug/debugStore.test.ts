import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { debugActiveFile } from '../run/runEngine'
import { useRunStore } from '../run/runStore'
import { useEditorStore } from '../state/editorStore'
import { closeDebugger, useDebugStore } from './debugStore'

const file = (id: string, content = '1\n2\n3\n4\n'): FileNode => ({ id, name: id, type: 'file', content })
const debug = () => useDebugStore.getState()
const editor = () => useEditorStore.getState()

/** An Electron window with a gdb that answers what the tests say. */
function fakeDesktop() {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const sent: string[] = []
  let count = 0
  const calls: string[] = []
  let exit = (_: number) => {}
  let output = (_: string) => {}
  vi.stubGlobal('aetherDesktop', {
    kind: 'electron', platform: 'linux',
    pty: {
      create: async () => { calls.push('program') },
      kill: () => calls.push('kill'),
      onData: (_: string, f: typeof output) => { output = f; return () => {} },
      onExit: (_: string, f: typeof exit) => { exit = f; return () => {} },
    },
  })
  vi.stubGlobal('__aetherIpc', {
    invoke: async (channel: string) => { calls.push(channel); return { root: '/real/w', folder: '/tmp/f' } },
    send: (channel: string, _id: string, line?: string) => (channel === 'aether:debug-send' ? sent.push(line!) : calls.push(channel)),
    on: (channel: string, f: () => void) => { const key = `${channel}#${++count}`; listeners.set(key, f); return () => listeners.delete(key) },
  })
  const say = (line: string, id = debug().instanceId) => listeners.forEach((f, key) => key.startsWith('aether:debug-line') && f({ debugId: id, line }))
  const answer = (to: string, text: string) => say(`${/^\d+/.exec(sent.filter((l) => l.includes(to)).at(-1)!)![0]}${text}`)
  const stopAt = (...frames: string[]) => {
    say('*stopped,reason="breakpoint-hit",thread-id="1"')
    answer('-stack-list-frames', `^done,stack=[${frames.join(',')}]`)
  }
  const stopAtIn = (id: string, ...frames: string[]) => {
    say('*stopped,reason="breakpoint-hit",thread-id="1"', id)
    const token = /^\d+/.exec(sent.filter((l) => l.includes('-stack-list-frames')).at(-1)!)![0]
    say(`${token}^done,stack=[${frames.join(',')}]`, id)
  }
  return { sent, calls, say, stopAtIn, answer, stopAt, exit: (code: number) => exit(code), output: (t: string) => output(t) }
}
const frame = (level: number, func: string, path: string, line: number) =>
  `frame={level="${level}",func="${func}",fullname="${path}",line="${line}"}`

beforeEach(() => {
  useRunStore.setState({ configurations: [], instances: {}, selectedConfigId: null })
  useEditorStore.setState({
    files: [file('a.aether'), file('b.aether')], activeFileId: 'a.aether', openFiles: ['a.aether'], outsideFiles: {},
    workspaceRootPath: '/w', unsavedFiles: {}, projectSettings: null, remoteConnection: null, breakpoints: {},
  })
  editor().toggleBreakpoint('a.aether', 2)
})
afterEach(() => {
  while (debug().instanceId) closeDebugger(debug().instanceId!)
  vi.unstubAllGlobals()
})

it('shows the place where the program stopped, and its callers', async () => {
  const desk = fakeDesktop()
  const id = (await debugActiveFile())!
  // gdb would wait for a channel that does not exist yet.
  expect(desk.calls).toEqual(['aether:debug-open', 'program'])
  desk.say('(gdb) ')
  expect(desk.sent.some((l) => l.includes('--source "/real/w/a.aether" --line 2'))).toBe(true)
  desk.stopAt(frame(0, 'f', '/real/w/b.aether', 3), frame(1, 'main', '/real/w/a.aether', 4))
  expect(debug()).toMatchObject({ instanceId: id, status: 'paused', selected: 0 })
  expect(debug().frames.map((f) => [f.name, f.fileId, f.line])).toEqual([['f', 'b.aether', 3], ['main', 'a.aether', 4]])
  expect(editor().activeFileId).toBe('b.aether')
  debug().selectFrame(1)
  expect(editor().activeFileId).toBe('a.aether')
  expect(editor().revealTarget).toMatchObject({ fileId: 'a.aether', line: 3 })
})

it('passes on the breakpoints set during the run, not the lines that moved', async () => {
  const desk = fakeDesktop()
  await debugActiveFile()
  desk.say('(gdb) ')
  desk.answer('-break-insert', '^done,bkpt={number="1"}')
  const before = desk.sent.length
  editor().setFileContent('a.aether', '0\n1\n2\n3\n4\n')
  expect(desk.sent.length).toBe(before)
  editor().toggleBreakpoint('b.aether', 1)
  expect(desk.sent.at(-1)).toContain('--source "/real/w/b.aether" --line 1')
  editor().toggleBreakpoint('a.aether', 3)
  expect(desk.sent.at(-1)).toContain('-break-delete 1')
})

it('ends with the program', async () => {
  const desk = fakeDesktop()
  const id = (await debugActiveFile())!
  desk.say('(gdb) ')
  desk.output('&"warning: GDB: Failed to set controlling terminal: Operation not permitted\\n"\r\nhello\r\n')
  expect(useRunStore.getState().instances[id].outputLines.join('')).toBe('hello\r\n')
  desk.exit(3)
  expect(debug()).toMatchObject({ instanceId: null, status: 'ended', frames: [] })
  expect(useRunStore.getState().instances[id].exitCode).toBe(3)
  expect(desk.calls.at(-1)).toBe('aether:debug-close')
})

it('debugs several programs, and shows the one that stopped last', async () => {
  const desk = fakeDesktop()
  const first = (await debugActiveFile())!
  desk.say('(gdb) ')
  const second = (await debugActiveFile())!
  expect(debug().instanceId).toBe(second)
  desk.say('(gdb) ', first)
  desk.stopAt(frame(0, 'f', '/real/w/a.aether', 2))
  desk.stopAtIn(first, frame(0, 'g', '/real/w/b.aether', 1))
  expect(debug()).toMatchObject({ instanceId: first, status: 'paused' })
  expect(useRunStore.getState().bottomTabs.find((t) => t.id === useRunStore.getState().activeBottomTabId)?.instanceId).toBe(first)
  debug().focus(second)
  expect(debug().frames[0].name).toBe('f')
  closeDebugger(second)
  expect(debug()).toMatchObject({ instanceId: first, status: 'paused' })
  closeDebugger(first)
  expect(debug().instanceId).toBeNull()
})

it('gives the variables of the selected function', async () => {
  const desk = fakeDesktop()
  await debugActiveFile()
  desk.say('(gdb) ')
  desk.stopAt(frame(0, 'f', '/real/w/a.aether', 2), frame(1, 'main', '/real/w/a.aether', 4))
  desk.answer('-aether-vars --thread 1 --frame 0', '^done,vars=[{name="n",type="i32",value="3"}]')
  await vi.waitFor(() => expect(debug().variables).toEqual([{ name: 'n', type: 'i32', value: '3' }]))
  debug().selectFrame(1)
  desk.answer('-aether-vars --thread 1 --frame 1', '^error,msg="Undefined MI command: aether-vars"')
  await vi.waitFor(() => expect(debug().variablesProblem).toContain('gdb 12'))
})
