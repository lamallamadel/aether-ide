/** Drives gdb for one run of a program. Knows nothing of the editor: paths are those of the disk. */
import { gdbCondition } from './condition'
import { miQuote, parseMi, type MiRecord, type MiResults, type MiValue } from './gdbMi'
import { DEFINE_VARIABLES, type Variable } from './gdbVariables'

/** `level`: its number for gdb, which also counts the functions that are not shown. */
export type DebugFrame = { name: string; path: string | null; line: number | null; level: number }
/** Something that runs beside the rest: a branch, an async call or the main program. */
export type DebugTask = { thread: string; frames: DebugFrame[] }
export type DebugView = {
  status: 'starting' | 'running' | 'paused' | 'ended'
  /** The callers of the place where the program stopped, nearest first; only those written in Aether. */
  frames: DebugFrame[]
  /** The task that stopped. */
  thread?: string
  /** Why it stopped, when it is not a step or a breakpoint. */
  message?: string
}
export type SourceLine = { id: number; path: string; line: number; condition?: string }

type Move = 'next' | 'step' | 'finish'

/** Steps through code without lines, as between two nodes, before letting the program run. */
const MAX_BLIND_STEPS = 40
const MAX_FRAMES = 200
const MAX_TASKS = 50

const SETUP = [
  '-gdb-set mi-async on',
  '-gdb-set debuginfod enabled off',
  '-gdb-set confirm off',
  '-gdb-set pagination off',
  // The runtime is written in C: steps go over it.
  `-interpreter-exec console ${miQuote('skip -gfi *.c')}`,
  `-interpreter-exec console ${miQuote('skip -gfi *.h')}`,
  `-interpreter-exec console ${miQuote('handle SIGPIPE nostop noprint pass')}`,
  `-interpreter-exec console ${miQuote(DEFINE_VARIABLES)}`,
]

const text = (value: MiValue | undefined) => (typeof value === 'string' ? value : undefined)
const part = (value: MiValue | undefined): MiResults =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}

const frameOf = (value: MiValue): DebugFrame => {
  const frame = part(value)
  const line = Number(text(frame.line))
  return {
    level: Number(text(frame.level) ?? 0),
    name: text(frame.func) ?? '?',
    path: text(frame.fullname) ?? null,
    line: Number.isFinite(line) ? line : null,
  }
}
const framesOf = (answer: MiRecord) => (Array.isArray(answer.results.stack) ? answer.results.stack.map(frameOf) : [])
const variableOf = (value: MiValue): Variable => {
  const v = part(value)
  const children = Array.isArray(v.children) ? v.children.map(variableOf) : undefined
  return { name: text(v.name) ?? '?', type: text(v.type) ?? '', value: text(v.value) ?? '', ...(children ? { children } : {}) }
}
/** Not what the compiler adds around a function: `__run.work` starts the call of an async one. */
const isAether = (frame: DebugFrame) =>
  frame.path?.endsWith('.aether') === true && frame.line !== null && !/^__\w+\./.test(frame.name)

export class GdbSession {
  private readonly send: (line: string) => void
  private readonly onChange: (view: DebugView) => void
  private readonly onTasks: (others: DebugTask[]) => void
  private readonly onRefused: (id: number, reason: string) => void
  private readonly atStart: SourceLine[]
  private token = 0
  private readonly waiting = new Map<number, (answer: MiRecord) => void>()
  /** The numbers gdb gave, by the id of the breakpoint; null while it has not answered. */
  private readonly numbers = new Map<number, string | null>()
  private view: DebugView = { status: 'starting', frames: [] }
  /** All the functions of each task, those of the runtime too. */
  private readonly stacks = new Map<string, DebugFrame[]>()
  /** Counts the stops: an answer about an earlier one is of no use. */
  private stops = 0
  private thread = '1'
  private blindSteps = 0
  /** The step that was asked, while the program first leaves the runtime. */
  private stepAfter: string | null = null
  private prepared = false
  /** Breakpoints sent and not answered yet; the program goes on only after them. */
  private inserting = 0
  private afterInserting: (() => void) | null = null

  constructor(
    io: {
      send: (line: string) => void
      onChange: (view: DebugView) => void
      /** The tasks beside the one that stopped, a little after each stop. */
      onTasks?: (others: DebugTask[]) => void
      /** The condition of a breakpoint means nothing to gdb: it stops there every time. */
      onRefused?: (id: number, reason: string) => void
    },
    breakpoints: SourceLine[]
  ) {
    this.send = io.send
    this.onChange = io.onChange
    this.onTasks = io.onTasks ?? (() => {})
    this.onRefused = io.onRefused ?? (() => {})
    this.atStart = breakpoints
  }

  private command(command: string, answered?: (answer: MiRecord) => void) {
    const token = ++this.token
    if (answered) this.waiting.set(token, answered)
    this.send(`${token}${command}`)
  }

  private show(view: DebugView) {
    this.view = view
    this.onChange(view)
  }

  /** One line of what gdb writes. */
  receive(line: string) {
    // The first prompt: gdb is ready to read commands.
    if (!this.prepared && line.startsWith('(gdb)')) return this.prepare()
    const record = parseMi(line)
    if (!record) return
    if (record.kind === '^' && record.token !== null) {
      const answered = this.waiting.get(record.token)
      this.waiting.delete(record.token)
      answered?.(record)
    }
    if (record.kind === '*' && record.name === 'stopped') this.stopped(record.results)
  }

  private prepare() {
    this.prepared = true
    SETUP.forEach((c) => this.command(c))
    this.atStart.forEach((b) => this.insert(b))
    this.command('-exec-run', (answer) => {
      if (answer.name === 'error') this.end('1', text(answer.results.msg))
      else this.show({ status: 'running', frames: [] })
    })
  }

  private insert({ id, path, line, condition }: SourceLine) {
    let when = ''
    try {
      if (condition) when = `-c ${miQuote(gdbCondition(condition))} `
    } catch (err) {
      this.onRefused(id, (err as Error).message)
    }
    this.numbers.set(id, null)
    this.inserting++
    // -f: a line that gdb does not know is no reason to refuse.
    this.command(`-break-insert -f ${when}--source ${miQuote(path)} --line ${line}`, (answer) => {
      const number = text(part(answer.results.bkpt).number)
      if (!number && when && this.numbers.has(id)) {
        this.onRefused(id, text(answer.results.msg) ?? '')
        this.insert({ id, path, line })
      }
      else if (!number) this.numbers.delete(id)
      else if (this.numbers.has(id)) this.numbers.set(id, number)
      else this.command(`-break-delete ${number}`)
      if (--this.inserting > 0) return
      const next = this.afterInserting
      this.afterInserting = null
      next?.()
    })
  }

  addBreakpoint(breakpoint: SourceLine) {
    if (this.view.status === 'ended') return
    if (this.prepared) this.insert(breakpoint)
    else this.atStart.push(breakpoint)
  }

  removeBreakpoint(id: number) {
    const waiting = this.atStart.findIndex((b) => b.id === id)
    if (!this.prepared && waiting >= 0) return void this.atStart.splice(waiting, 1)
    const number = this.numbers.get(id)
    this.numbers.delete(id)
    if (number && this.view.status !== 'ended') this.command(`-break-delete ${number}`)
  }

  private end(code: string, message?: string) {
    this.show({ status: 'ended', frames: [], ...(message ? { message } : {}) })
    // The terminal then ends with the code of the program.
    this.command(`-interpreter-exec console ${miQuote(`quit ${code}`)}`)
  }

  private stopped(results: MiResults) {
    const reason = text(results.reason) ?? ''
    if (reason === 'exited-normally') return this.end('0')
    if (reason === 'exited') return this.end('$_exitcode')
    if (reason === 'exited-signalled') return this.end('128 + $_exitsignal')
    this.thread = text(results['thread-id']) ?? this.thread
    const stepping = reason === 'end-stepping-range' || reason === 'function-finished'
    const signal = reason === 'signal-received' ? text(results['signal-name']) : undefined
    this.command(`-stack-list-frames 0 ${MAX_FRAMES}`, (answer) => {
      const frames = framesOf(answer)
      this.stacks.clear()
      this.stacks.set(this.thread, frames)
      const top = frames[0]
      if (stepping && top && !isAether(top)) return this.leaveBlindCode(top)
      const then = this.stepAfter
      this.stepAfter = null
      if (then && reason === 'function-finished') return this.run(then)
      this.blindSteps = 0
      this.show({
        status: 'paused',
        frames: frames.filter(isAether),
        thread: this.thread,
        // Its own pause arrives as SIGINT.
        ...(signal && signal !== 'SIGINT' && signal !== '0' ? { message: `${signal}: ${text(results['signal-meaning']) ?? ''}` } : {}),
      })
      this.findOtherTasks()
    })
  }

  private findOtherTasks() {
    const stop = ++this.stops
    const isNow = () => stop === this.stops && this.view.status === 'paused'
    this.command('-thread-info', (answer) => {
      if (!isNow() || !Array.isArray(answer.results.threads)) return
      const others = answer.results.threads
        .map((t) => text(part(t).id) ?? '')
        .filter((id) => id && id !== this.view.thread)
        .slice(0, MAX_TASKS)
      let waiting = others.length
      for (const thread of others)
        this.command(`-stack-list-frames --thread ${thread} 0 ${MAX_FRAMES}`, (found) => {
          if (!isNow()) return
          this.stacks.set(thread, framesOf(found))
          if (--waiting > 0) return
          const tasks = others.map((id) => ({ thread: id, frames: (this.stacks.get(id) ?? []).filter(isAether) }))
          this.onTasks(tasks.filter((t) => t.frames.length > 0))
        })
    })
  }

  /** The next steps are those of this task. */
  selectThread(thread: string) {
    if (this.view.status === 'paused') this.thread = thread
  }

  /** What a function of a paused program holds. */
  variables(thread: string, level: number): Promise<Variable[]> {
    return new Promise((resolve, reject) =>
      this.command(`-aether-vars --thread ${thread} --frame ${level}`, (answer) => {
        const vars = answer.results.vars
        if (answer.name === 'error') reject(new Error(text(answer.results.msg) ?? ''))
        else resolve(Array.isArray(vars) ? vars.map(variableOf) : [])
      })
    )
  }

  /** A step ended where there is nothing to show. */
  private leaveBlindCode(top: DebugFrame) {
    if (this.finishTowardsAether()) return
    // After `main`, or the function of a task, only the end of the thread is left.
    const over = this.thread !== '1' || top.name === 'main' || top.name.startsWith('__libc') || ++this.blindSteps > MAX_BLIND_STEPS
    this.run(over ? '-exec-continue' : `-exec-step --thread ${this.thread}`)
  }

  /** Runs until the nearest caller written in Aether goes on. */
  private finishTowardsAether(): boolean {
    const frames = this.stacks.get(this.thread) ?? []
    const caller = frames.findIndex(isAether)
    if (caller < 1) return false
    this.run(`-exec-finish --thread ${this.thread} --frame ${frames[caller].level - 1}`)
    return true
  }

  private run(command: string) {
    if (this.inserting > 0) {
      this.afterInserting = () => this.run(command)
      return
    }
    this.command(command, (answer) => {
      if (answer.name !== 'error') return
      this.show({ ...this.view, status: 'paused', message: text(answer.results.msg) })
    })
  }

  private move(command: string) {
    if (this.view.status !== 'paused') return
    this.blindSteps = 0
    this.show({ status: 'running', frames: [] })
    this.stepAfter = null
    const top = this.stacks.get(this.thread)?.[0]
    if (command !== '-exec-continue' && top && !isAether(top) && this.finishTowardsAether()) {
      this.stepAfter = command
      return
    }
    this.run(command)
  }

  private step(how: Move) {
    this.move(`-exec-${how} --thread ${this.thread}`)
  }
  next() { this.step('next') }
  stepInto() { this.step('step') }
  finish() { this.step('finish') }
  resume() { this.move('-exec-continue') }
  pause() {
    if (this.view.status === 'running') this.command('-exec-interrupt')
  }
}
