/**
 * Tests for runEngine: the commands, and the life of a program with a fake terminal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunConfiguration } from './types'
import type { AetherProject } from '../config/projectConfig'
import type { FileNode } from '../domain/fileNode'
import { useEditorStore } from '../state/editorStore'
import { canDebug, launchActiveFile, launchConfig, resolveCommand, restartInstance, stopInstance } from './runEngine'
import { useRunStore } from './runStore'

type Options = { id: string; command: string; cwd?: string; wsl?: object }

function fakeDesktop() {
  const data = new Map<string, (d: string) => void>()
  const exit = new Map<string, (c: number) => void>()
  const created: Options[] = []
  const killed: string[] = []
  const written: string[] = []
  const pty = {
    create: vi.fn(async (o: Options) => { created.push(o); return o.id }),
    kill: (id: string) => void killed.push(id),
    onData: (id: string, f: (d: string) => void) => { data.set(id, f); return () => data.delete(id) },
    onExit: (id: string, f: (c: number) => void) => { exit.set(id, f); return () => exit.delete(id) },
  }
  const writeFileRelative = async (_root: string, path: string) => {
    if (path === 'locked.aether') throw new Error('read-only')
    written.push(path)
  }
  vi.stubGlobal('aetherDesktop', { kind: 'electron', platform: 'linux', pty, writeFileRelative })
  return { pty, created, killed, written, say: (id: string, d: string) => data.get(id)?.(d), end: (id: string, c: number) => exit.get(id)?.(c) }
}

const file = (id: string, content = ''): FileNode => ({ id, name: id, type: 'file', content })
const run = (id: string) => useRunStore.getState().instances[id]
const shell: RunConfiguration = { id: 'c', name: 'c', type: 'shell', command: 'make' }

beforeEach(() => {
  useRunStore.setState({ configurations: [], instances: {}, selectedConfigId: null })
  useEditorStore.setState({
    files: [file('a.aether', 'fn main() {}'), file('locked.aether')],
    activeFileId: 'a.aether', workspaceRootPath: '/w', unsavedFiles: {}, projectSettings: null,
    remoteConnection: null, activeProvider: null,
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('a program', () => {
  it('ends with its own code', async () => {
    const desk = fakeDesktop()
    // Everything happens before `create` answers, as with a very short program.
    desk.pty.create.mockImplementation(async (o) => { desk.say(o.id, 'hi'); desk.end(o.id, 3); return o.id })
    const id = await launchConfig(shell, '/w')
    expect(run(id)).toMatchObject({ state: 'error', exitCode: 3 })
    expect(run(id).outputLines.join('')).toBe('hi\r\n[Ended with code 3]\r\n')
    desk.pty.create.mockImplementation(async (o) => { desk.end(o.id, 0); return o.id })
    expect(run(await launchConfig(shell, '/w'))).toMatchObject({ state: 'stopped', exitCode: 0 })
  })

  it('is stopped only once it has ended', async () => {
    const desk = fakeDesktop()
    const id = await launchConfig(shell, '/w')
    stopInstance(id)
    expect(desk.killed).toEqual([id])
    expect(run(id).state).toBe('stopping')
    desk.end(id, 129)
    expect(run(id)).toMatchObject({ state: 'stopped', exitCode: null })
  })

  it('restarts after the end of the previous run, even if it was not saved', async () => {
    const desk = fakeDesktop()
    const id = (await launchActiveFile())!
    const restarted = restartInstance(id)
    await new Promise((r) => setTimeout(r))
    expect(desk.created).toHaveLength(1)
    desk.end(id, 129)
    expect(run(await restarted).state).toBe('running')
    expect(desk.created).toHaveLength(2)
    expect(desk.written).toEqual([])
  })

  it('starts with what the user typed, or not at all', async () => {
    const desk = fakeDesktop()
    useEditorStore.getState().setFileContent('a.aether', 'typed')
    await launchActiveFile()
    expect(desk.written).toEqual(['a.aether'])
    expect(desk.created).toHaveLength(1)
    useEditorStore.getState().setFileContent('locked.aether', 'typed')
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = (await launchActiveFile())!
    quiet.mockRestore()
    expect(run(id).state).toBe('error')
    expect(run(id).outputLines.join('')).toContain('could not save locked.aether')
    expect(desk.created).toHaveLength(1)
  })

  it('says why it cannot start', async () => {
    expect(run(await launchConfig(shell, '/w')).outputLines.join('')).toContain('Electron required')
    fakeDesktop()
    expect(run((await launchConfig({ ...shell, type: 'wind' }, null))).outputLines.join('')).toContain('Open a folder')
  })
})

describe('launchActiveFile', () => {
  it('ignores other files', async () => {
    fakeDesktop()
    useEditorStore.setState({ activeFileId: null })
    expect(await launchActiveFile()).toBeNull()
    useEditorStore.setState({ activeFileId: 'index.ts' })
    expect(await launchActiveFile()).toBeNull()
  })

  it('runs the package of the file', async () => {
    const desk = fakeDesktop()
    useEditorStore.setState({
      files: [file('Wind.toml', '[workspace]\nmembers = ["m"]'), file('m/Wind.toml', '[package]\nname = "m"'), file('m/src/main.aether')],
      activeFileId: 'm/src/main.aether',
      projectSettings: { version: 1, name: 'p', type: 'aether-app', sdk: null as never, modules: [], windManifestPath: 'other/Wind.toml' },
    })
    await launchActiveFile()
    expect(desk.created[0]).toMatchObject({ cwd: '/w/m', command: 'wind --manifest Wind.toml run', wsl: {} })
  })
})

describe('resolveCommand', () => {
  const aether: RunConfiguration = { id: '1', name: 'a', type: 'aether', aetherFile: "src/it's.aether", args: ['x y'] }

  it('lets aethercc link, and quotes names', () => {
    const { cmd, cwd } = resolveCommand(aether, '/w', null)
    expect(cwd).toBe('/w')
    expect(cmd).toContain(`aethercc 'src/it'\\''s.aether' -o "$d"/'it'\\''s' && "$d"/'it'\\''s' 'x y'`)
    expect(cmd).not.toContain('-laether-rt')
  })

  it('passes a runtime folder only when it was changed', () => {
    const sdk = { aetherccPath: '/opt/aethercc', runtimeLibPath: '/opt/rt', clangPath: 'clang' }
    const project: AetherProject = { version: 1, name: 'p', type: 'aether-app', sdk, modules: [] }
    expect(resolveCommand(aether, '/w', project).cmd).toContain('/opt/aethercc ')
    expect(resolveCommand(aether, '/w', project).cmd).toContain(' -L /opt/rt ')
  })

  it('stops if the first step fails, and accepts a relative folder', () => {
    const r = resolveCommand({ ...shell, beforeLaunch: 'npm ci', cwd: 'sub' }, '/w/', null)
    expect(r).toMatchObject({ cmd: '{ npm ci\n} && {\nmake\n}', cwd: '/w/sub', wsl: false })
    expect(resolveCommand(shell, '/w', null, true).wsl).toBe(true)
  })

  it('quotes for cmd.exe on Windows', () => {
    vi.stubGlobal('aetherDesktop', { platform: 'win32' })
    const r = resolveCommand({ id: '1', name: 'n', type: 'node', nodeFile: 'my app.js' }, 'C:\\w', null)
    expect(r).toMatchObject({ cmd: 'node "my app.js"', wsl: false })
  })
})

describe('runEngine', () => {
  describe('resolveCommand wind', () => {
    it('builds wind build with defaults', async () => {
      const cfg: RunConfiguration = {
        id: '1',
        name: 'Wind: build',
        type: 'wind',
        windCommand: 'build',
      }
      const project: AetherProject = {
        version: 1,
        name: 'p',
        type: 'aether-app',
        sdk: {
          aetherccPath: 'aethercc',
          runtimeLibPath: '/rt',
          clangPath: 'clang',
        },
        modules: [],
        windPath: 'wind',
      }
      const r = resolveCommand(cfg, '/ws', project)
      expect(r.wsl).toBe(true)
      expect(r.cmd).toBe('wind build')
    })

    it('includes --release, --manifest, --bin, and run passthrough', async () => {
      const cfg: RunConfiguration = {
        id: '1',
        name: 'r',
        type: 'wind',
        windCommand: 'run',
        windRelease: true,
        windBin: 'my_agent',
        windManifest: 'sub/Wind.toml',
        args: ['foo'],
      }
      const project: AetherProject = {
        version: 1,
        name: 'p',
        type: 'aether-app',
        sdk: {
          aetherccPath: 'aethercc',
          runtimeLibPath: '/rt',
          clangPath: 'clang',
        },
        modules: [],
      }
      const r = resolveCommand(cfg, '/ws', project)
      expect(r.cmd).toMatch(/^wind --release --manifest/)
      expect(r.cmd).toContain('--bin')
      expect(r.cmd).toContain('my_agent')
      expect(r.cmd).toContain('run')
      expect(r.cmd).toContain('--')
      expect(r.cmd).toContain('foo')
    })

    it('adds --filter for wind test', async () => {
      const cfg: RunConfiguration = {
        id: '1',
        name: 't',
        type: 'wind',
        windCommand: 'test',
        windFilter: 'smoke',
      }
      const r = resolveCommand(cfg, '/ws', null)
      expect(r.cmd).toContain('--filter')
      expect(r.cmd).toContain('smoke')
      expect(r.cmd).toContain('test')
    })
  })
})

describe('debugging', () => {
  const folder = '/tmp/aether-debug-x'
  const wind: RunConfiguration = { id: 'w', name: 'w', type: 'wind', windCommand: 'run', cwd: 'app', windManifest: 'Wind.toml', args: ['x y'] }
  const manifest = file('app/Wind.toml', '[package]\nname = "app"\n')

  it('builds with the lines of the source, then hands the program to gdb', () => {
    const { cmd } = resolveCommand({ id: '1', name: 'a', type: 'aether', aetherFile: 'src/a.aether', args: ['x y'] }, '/w', null, false, { folder, files: [] })
    expect(cmd).toContain('aethercc -g src/a.aether -o "$d"/a &&')
    expect(cmd).toMatch(/gdb .*--interpreter=mi3.* --args "\$d"\/a 'x y' < "\$c\/in" > "\$c\/out"/)
    expect(cmd).toContain(`c=${folder}`)
  })

  it('finds the program that wind builds', () => {
    const { cmd } = resolveCommand(wind, '/w', null, false, { folder, files: [manifest] })
    expect(cmd).toContain('wind --manifest Wind.toml build &&')
    expect(cmd).toContain("--args ./target/debug/app 'x y' <")
  })

  it('refuses what gdb could not follow', () => {
    expect(canDebug(wind)).toBe(true)
    expect(canDebug({ ...wind, windRelease: true })).toBe(false)
    expect(canDebug({ ...wind, windCommand: 'test' })).toBe(false)
    expect(canDebug(shell)).toBe(false)
    expect(() => resolveCommand(wind, '/w', null, false, { folder, files: [] })).toThrow('Wind.toml')
  })
})
