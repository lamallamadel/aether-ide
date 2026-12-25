// @vitest-environment node
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { GdbSession, type DebugTask, type DebugView, type SourceLine } from './gdbSession'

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
    expect(views.at(-1)!.frames).toEqual([{ name: 'f', path: '/w/a.aether', line: 3, level: 1 }])
    session.next()
    expect(sent.at(-1)).toMatch(/-exec-finish --thread 2 --frame 0$/)
    stop('function-finished', 'frame={level="0",func="f",fullname="/w/a.aether",line="3"}')
    expect(sent.at(-1)).toMatch(/-exec-next --thread 2$/)
    expect(views.at(-1)!.status).toBe('running')
  })

  it('shows the other tasks, and steps in the one that is selected', () => {
    const sent: string[] = []
    let tasks: DebugTask[] = []
    const session = new GdbSession({ send: (l) => void sent.push(l), onChange: () => {}, onTasks: (t) => { tasks = t } }, [])
    session.receive('(gdb) ')
    const answer = (part: string, text: string) => session.receive(`${/^\d+/.exec(sent.filter((l) => l.includes(part)).at(-1)!)![0]}${text}`)
    session.receive('*stopped,reason="breakpoint-hit",thread-id="2"')
    answer('-stack-list-frames', '^done,stack=[frame={level="0",func="work",fullname="/w/a.aether",line="3"}]')
    answer('-thread-info', '^done,threads=[{id="1",name="a"},{id="2",name="a"},{id="3",name="a"}],current-thread-id="2"')
    answer('--thread 1', '^done,stack=[frame={level="0",func="wait"},frame={level="1",func="main",fullname="/w/a.aether",line="9"}]')
    answer('--thread 3', '^done,stack=[frame={level="0",func="helper"}]')
    expect(tasks).toEqual([{ thread: '1', frames: [{ name: 'main', path: '/w/a.aether', line: 9, level: 1 }] }])
    session.selectThread('1')
    session.next()
    expect(sent.at(-1)).toMatch(/-exec-finish --thread 1 --frame 0$/)
  })

  it('keeps a breakpoint whose condition gdb refuses, and says so', () => {
    const sent: string[] = []
    const refused = vi.fn()
    const session = new GdbSession({ send: (l) => void sent.push(l), onChange: () => {}, onRefused: refused }, [
      { id: 1, path: '/w/a.aether', line: 3, condition: 'zz == "a"' }, { id: 2, path: '/w/a.aether', line: 5, condition: 'n = 1' }])
    session.receive('(gdb) ')
    const first = sent.find((l) => l.includes('--line 3'))!
    expect(first).toContain('-c "$_streq(zz, \\"a\\")"')
    session.receive(`${/^\d+/.exec(first)![0]}^error,msg="No symbol \\"zz\\" in current context."`)
    expect(refused).toHaveBeenCalledWith(1, 'No symbol "zz" in current context.')
    expect(sent.at(-1)).toMatch(/--line 3$/)
    expect(sent.at(-1)).not.toContain('-c ')
    expect(refused).toHaveBeenCalledWith(2, expect.stringContaining('=='))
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

  const debug = (lines: number[], args: string[] = [], more: SourceLine[] = []) => {
    const gdb = spawn('gdb', ['-q', '-nx', '--interpreter=mi3', '--args', path.join(dir, 'prog'), ...args])
    const ended = new Promise<number | null>((resolve) => gdb.on('exit', resolve))
    let view: DebugView = { status: 'starting', frames: [] }
    let wake = () => {}
    const session = new GdbSession(
      { send: (l) => void gdb.stdin.write(`${l}\n`), onChange: (v) => { view = v; wake() } },
      [...lines.map((line, id) => ({ id, path: source, line })), ...more]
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

  it('stops only when the condition holds', async () => {
    const run = debug([], [], [{ id: 5, path: source, line: 3, condition: 'r == 100' }, { id: 6, path: source, line: 12, condition: 'y == 3' }])
    expect(run.where(await run.until('paused'))).toBe('last:12')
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

const aethercc = process.env.AETHERCC ?? path.join(os.homedir(), 'work/aether-core/build/aethercc')

/** The real compiler, where there is one: it describes the variables. */
describe.skipIf(!works('gdb') || !existsSync(aethercc))('with an Aether program', () => {
  let dir: string
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'aether vars ')))
    writeFileSync(path.join(dir, 'main.aether'), [
      'import std.io', //                                                       1
      'struct Point { x: i32, y: f64 }', //                                     2
      'enum Color { Red, Green }', //                                           3
      'enum Shape { Circle(f64), Box(Point, bool), Empty }', //                 4
      'state struct S { n: i32, name: String, tags: Vec<String> }', //          5
      '@node(tier = LOW)', //                                                   6
      'fn start(mut s: S) -> Transition {', //                                  7
      '    s.name = "Zoé"', //                                                  8
      '    s.tags.push("un")', //                                               9
      '    let shape = Shape::Box(Point { x: 7, y: 2.5 }, true)', //           10
      '    let empty = Shape::Empty', //                                       11
      '    let color = Color::Green', //                                       12
      '    let ages: Map<String, i32> = Map::new()', //                        13
      '    ages.insert("Ada", 36)', //                                         14
      '    let add = |x: i32| x + 1', //                                       15
      '    for (let i: i32 = 0; i < 5; i = i + 1) {', //                       16
      '        s.n = add(i)', //                                               17
      '    }', //                                                              18
      '    aether_log("end")', //                                              19
      '    yield Finish(s)', //                                                20
      '}', //                                                                  21
    ].join('\n'))
    execFileSync(aethercc, ['-g', path.join(dir, 'main.aether'), '-o', path.join(dir, 'prog')], { stdio: 'pipe' })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('shows the variables as Aether writes them', async () => {
    const gdb = spawn('gdb', ['-q', '-nx', '--interpreter=mi3', path.join(dir, 'prog')])
    let paused = (_: DebugView) => {}
    const session = new GdbSession(
      { send: (l) => void gdb.stdin.write(`${l}\n`), onChange: (v) => { if (v.status === 'paused') paused(v) } },
      [{ id: 1, path: path.join(dir, 'main.aether'), line: 17, condition: 'i == 3 && color == Color::Green && s.name == "Zoé"' }]
    )
    let rest = ''
    gdb.stdout.setEncoding('utf8').on('data', (text: string) => {
      const all = (rest + text).split('\n')
      rest = all.pop()!
      all.forEach((l) => session.receive(l))
    })
    const view = await new Promise<DebugView>((resolve) => { paused = resolve })
    const found = await session.variables('1', view.frames[0].level)
    gdb.kill()
    const short = Object.fromEntries(found.map((v) => [v.name, v.value]))
    expect(short).toMatchObject({ i: '3', color: 'Green', empty: 'Empty', shape: 'Box(Point { x: 7, y: 2.5 }, true)', ages: '{ "Ada": 36 }' })
    expect(short.add).toContain('fn')
    expect(short.s).toBe('S { n: 3, name: "Zoé", tags: ["un"] }')
    const s = found.find((v) => v.name === 's')!
    expect(s.type).toBe('S')
    expect(s.children!.map((c) => [c.name, c.type, c.value])).toEqual([['n', 'i32', '3'], ['name', 'String', '"Zoé"'], ['tags', 'Vec<String>', '["un"]']])
    expect(s.children![2].children![0]).toMatchObject({ name: '0', value: '"un"' })
  })

  it('leaves an async function, whose starter is not shown', async () => {
    writeFileSync(path.join(dir, 'tasks.aether'), [
      'import std.io', //                       1
      'async fn work(n: i32) -> i32 {', //      2
      '    let r = n + 1', //                   3
      '    return r', //                        4
      '}', //                                   5
      'fn main() -> i32 {', //                  6
      '    let a = work(1)', //                 7
      '    return await a', //                  8
      '}', //                                   9
    ].join('\n'))
    execFileSync(aethercc, ['-g', path.join(dir, 'tasks.aether'), '-o', path.join(dir, 'tasks')], { stdio: 'pipe' })
    const gdb = spawn('gdb', ['-q', '-nx', '--interpreter=mi3', path.join(dir, 'tasks')])
    const seen: string[] = []
    const ended = new Promise<number | null>((resolve) => gdb.on('exit', resolve))
    const session = new GdbSession(
      {
        send: (l) => void gdb.stdin.write(`${l}\n`),
        onChange: (v) => {
          if (v.status !== 'paused') return
          seen.push(v.frames.map((f) => `${f.name}:${f.line}`).join())
          queueMicrotask(() => session.next())
        },
      },
      [{ id: 1, path: path.join(dir, 'tasks.aether'), line: 3 }]
    )
    let rest = ''
    gdb.stdout.setEncoding('utf8').on('data', (text: string) => {
      const all = (rest + text).split('\n')
      rest = all.pop()!
      all.forEach((l) => session.receive(l))
    })
    expect(await ended).toBe(2)
    expect(seen.slice(0, 2)).toEqual(['work:3', 'work:4'])
    expect(seen.join()).not.toContain('__')
  })
})
