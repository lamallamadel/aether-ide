// @vitest-environment node
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { GdbSession, type DebugView } from './gdbSession'

vi.setConfig({ testTimeout: 30_000 })

const works = (command: string) => spawnSync(command, ['--version']).status === 0

describe('without a debugger', () => {
  const start = () => {
    const sent: string[] = []
    const views: DebugView[] = []
    const session = new GdbSession({ send: (l) => void sent.push(l), onChange: (v) => void views.push(v) }, [{ id: 1, path: '/w/a.aether', line: 3 }])
    session.receive('(gdb) ')
    const answer = (part: string, text: string) => {
      const token = /^\d+/.exec(sent.filter((l) => l.includes(part)).at(-1)!)![0]
      session.receive(`${token}${text}`)
    }
    return { sent, views, session, answer }
  }

  it('sets the breakpoints before the program starts', () => {
    const { sent } = start()
    const at = (part: string) => sent.findIndex((l) => l.includes(part))
    expect(at('--source "/w/a.aether" --line 3')).toBeGreaterThan(-1)
    expect(at('-exec-run')).toBeGreaterThan(at('-break-insert'))
  })

  it('removes a breakpoint that was taken away before gdb had numbered it', () => {
    const { sent, session, answer } = start()
    session.addBreakpoint({ id: 2, path: '/w/a.aether', line: 9 })
    session.removeBreakpoint(2)
    expect(sent.some((l) => l.includes('-break-delete'))).toBe(false)
    answer('--line 9', '^done,bkpt={number="7"}')
    expect(sent.at(-1)).toMatch(/-break-delete 7$/)
  })

  it('goes on only once a removed breakpoint is really gone', () => {
    const { sent, session, answer } = start()
    answer('--line 3', '^done,bkpt={number="1"}')
    session.receive('*stopped,reason="breakpoint-hit"')
    answer('-stack-list-frames', '^done,stack=[frame={level="0",func="f",fullname="/w/a.aether",line="3"}]')
    session.addBreakpoint({ id: 2, path: '/w/a.aether', line: 9 })
    session.removeBreakpoint(2)
    session.resume()
    expect(sent.at(-1)).toContain('-break-insert')
    answer('--line 9', '^done,bkpt={number="7"}')
    expect(sent.slice(-2).map((l) => l.replace(/^\d+/, ''))).toEqual(['-break-delete 7', '-exec-continue'])
  })

  it('steps from the Aether line when the pause fell inside the runtime', () => {
    const { sent, views, session, answer } = start()
    const stop = (reason: string, ...frames: string[]) => {
      session.receive(`*stopped,reason="${reason}",thread-id="2"`)
      answer('-stack-list-frames', `^done,stack=[${frames.join(',')}]`)
    }
    const sleep = 'frame={level="0",func="nanosleep"}'
    answer('--line 3', '^done,bkpt={number="1"}')
    stop('signal-received', sleep, 'frame={level="1",func="f",fullname="/w/a.aether",line="3"}')
    expect(views.at(-1)!.frames).toEqual([{ name: 'f', path: '/w/a.aether', line: 3 }])
    session.next()
    expect(sent.at(-1)).toMatch(/-exec-finish --thread 2 --frame 0$/)
    stop('function-finished', 'frame={level="0",func="f",fullname="/w/a.aether",line="3"}')
    expect(sent.at(-1)).toMatch(/-exec-next$/)
    expect(views.at(-1)!.status).toBe('running')
  })

  it('tells why the program could not start, and leaves gdb', () => {
    const { sent, views, answer } = start()
    answer('-exec-run', '^error,msg="ptrace: Operation not permitted."')
    expect(views.at(-1)).toMatchObject({ status: 'ended', message: 'ptrace: Operation not permitted.' })
    expect(sent.at(-1)).toContain('quit 1')
  })
})

/** C stands for Aether here: only the name of the file and its lines matter. */
describe.skipIf(!works('gdb') || !works('cc'))('with gdb', () => {
  let dir: string
  let source: string
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'aether gdb é ')))
    source = path.join(dir, 'main.aether')
    writeFileSync(source, [
      'int twice(int n) {', //            1
      '    int r = n * 2;', //            2
      '    return r;', //                 3
      '}', //                             4
      'int first(int n) {', //            5
      '    int x = twice(n);', //         6
      '    return x;', //                 7
      '}', //                             8
      'int last(int n) {', //             9
      '    int y = n - 1;', //           10
      '    if (n == 100) *(volatile int *)0 = 1;', // 11
      '    return y;', //                12
      '}', //                            13
    ].join('\n'))
    // As the code around the nodes of an agent: no lines.
    const around = path.join(dir, 'around.c')
    writeFileSync(around, 'int first(int); int last(int);\nint run(int n) { return last(first(n)); }\nint main(int c, char **v) { return run(c == 1 ? 2 : 50); }\n')
    execFileSync('cc', ['-c', '-O0', '-o', path.join(dir, 'around.o'), around])
    execFileSync('cc', ['-g', '-O0', '-x', 'c', source, '-x', 'none', path.join(dir, 'around.o'), '-o', path.join(dir, 'prog')])
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const debug = (lines: number[], args: string[] = []) => {
    const gdb = spawn('gdb', ['-q', '-nx', '--interpreter=mi3', '--args', path.join(dir, 'prog'), ...args])
    const ended = new Promise<number | null>((resolve) => gdb.on('exit', resolve))
    let view: DebugView = { status: 'starting', frames: [] }
    let wake = () => {}
    const session = new GdbSession(
      { send: (l) => void gdb.stdin.write(`${l}\n`), onChange: (v) => { view = v; wake() } },
      lines.map((line, id) => ({ id, path: source, line }))
    )
    let rest = ''
    gdb.stdout.setEncoding('utf8').on('data', (text: string) => {
      const all = (rest + text).split('\n')
      rest = all.pop()!
      all.forEach((l) => session.receive(l))
    })
    const until = (status: DebugView['status']) =>
      new Promise<DebugView>((resolve) => {
        wake = () => { if (view.status === status) { wake = () => {}; resolve(view) } }
        wake()
      })
    const where = (v: DebugView) => v.frames.map((f) => `${f.name}:${f.line}`).join(' ')
    const move = async (how: 'next' | 'step' | 'finish' | 'resume') => { session[how === 'step' ? 'stepInto' : how](); return where(await until('paused')) }
    return { session, until, where, move, ended }
  }

  it('stops, shows who called, and gives the code of the program', async () => {
    const run = debug([3])
    const view = await run.until('paused')
    expect(run.where(view)).toBe('twice:3 first:6')
    expect(view.frames[0].path).toBe(source)
    run.session.resume()
    await run.until('ended')
    expect(await run.ended).toBe(3)
  })

  it('goes by steps, over and into calls, and from one node to the next', async () => {
    const run = debug([6])
    await run.until('paused')
    expect(await run.move('step')).toBe('twice:2 first:6')
    expect(await run.move('finish')).toBe('first:6')
    expect(await run.move('next')).toBe('first:7')
    expect(await run.move('next')).toBe('first:8')
    expect(await run.move('next')).toBe('last:10')
    run.session.finish()
    await run.until('ended')
    expect(await run.ended).toBe(3)
  })

  it('takes breakpoints set and removed during the run', async () => {
    const run = debug([2])
    await run.until('paused')
    run.session.addBreakpoint({ id: 8, path: source, line: 7 })
    run.session.addBreakpoint({ id: 9, path: source, line: 12 })
    run.session.removeBreakpoint(8)
    expect(await run.move('resume')).toBe('last:12')
    run.session.resume()
    expect(await run.ended).toBe(3)
  })

  it('stops where the program crashes, then ends with the code a shell gives', async () => {
    const run = debug([], ['x'])
    const view = await run.until('paused')
    expect(run.where(view)).toBe('last:11')
    expect(view.message).toContain('SIGSEGV')
    run.session.resume()
    expect(await run.ended).toBe(139)
  })
})
