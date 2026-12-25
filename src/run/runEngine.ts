/**
 * Run Engine — translates a RunConfiguration into PTY sessions,
 * manages instance lifecycle, and feeds output to runStore.
 */
import type { RunConfiguration, RunInstance, WindSubcommand } from './types'
import type { AetherProject } from '../config/projectConfig'
import { DEFAULT_SDK, DEFAULT_WIND_PATH } from '../config/projectConfig'
import { flushPendingEdits } from '../state/editorSessions'
import { useRunStore } from './runStore'
import { windTargetOf } from './windTarget'

let _instanceCounter = 0

function makeInstanceId(): string {
  return `inst-${Date.now()}-${++_instanceCounter}`
}

function nowIso(): string {
  return new Date().toISOString()
}

// ---------------------------------------------------------------------------
// Shell escaping — prevents command injection via user-controlled fields
// ---------------------------------------------------------------------------

type Quote = (s: string) => string

const posixQuote: Quote = (s) =>
  /^[a-zA-Z0-9_./~$:=-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`

/** For cmd.exe, which knows only double quotes. */
const windowsQuote: Quote = (s) => (/^[\w./\\:=-]+$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`)

const isWindows = () => typeof window !== 'undefined' && window.aetherDesktop?.platform === 'win32'

// ---------------------------------------------------------------------------
// Resolve the shell command from a RunConfiguration
// ---------------------------------------------------------------------------

interface ResolvedCommand {
  /** On Windows, run it in WSL. Ignored elsewhere. */
  wsl: boolean
  cmd: string
  cwd?: string
  env: Record<string, string>
}

/** `cwd` may be relative to the workspace. */
function workingFolder(cwd: string | undefined, root: string | null): string | undefined {
  if (!cwd) return root ?? undefined
  if (!root || /^([\\/~]|[A-Za-z]:)/.test(cwd)) return cwd
  return `${root.replace(/[\\/]+$/, '')}/${cwd}`
}

/** Exported for unit tests. `remote`: the workspace is in a connected WSL distribution. */
export function resolveCommand(
  config: RunConfiguration,
  workspaceRoot: string | null,
  project: AetherProject | null,
  remote = false
): ResolvedCommand {
  const wsl = remote || config.type === 'wsl' || config.type === 'aether' || config.type === 'wind'
  const quote = isWindows() && !wsl ? windowsQuote : posixQuote
  const cmd = mainCommand(config, project, quote)
  const before = config.beforeLaunch?.trim()
  return {
    wsl,
    // A failed first step stops the launch.
    cmd: !before ? cmd : quote === windowsQuote ? `(${before}) && ${cmd}` : `{ ${before}\n} && {\n${cmd}\n}`,
    cwd: workingFolder(config.cwd, workspaceRoot),
    env: config.env ?? {},
  }
}

function mainCommand(config: RunConfiguration, project: AetherProject | null, shellEscape: Quote): string {
  const args = (config.args ?? []).map((a) => ` ${shellEscape(a)}`).join('')
  const sdk = project?.sdk ?? null

  switch (config.type) {
    case 'npm':
      return `npm run ${shellEscape(config.npmScript ?? 'dev')}${args && ` --${args}`}`
    case 'node':
      return `node ${shellEscape(config.nodeFile ?? 'index.js')}${args}`
    case 'shell':
    case 'wsl':
      return `${config.command ?? 'echo "no command"'}${args}`
    case 'aether': {
      const source = config.aetherFile ?? 'main.aether'
      const file = shellEscape(source.startsWith('-') ? `./${source}` : source)
      const program = `"$d"/${shellEscape(source.replace(/\.aether$/, '').split('/').pop() || 'main')}`
      const compiler = shellEscape(sdk?.aetherccPath || DEFAULT_SDK.aetherccPath)
      // aethercc links the program itself, and finds the runtime unless told where it is.
      const runtime = sdk?.runtimeLibPath?.trim()
      const library = runtime && runtime !== DEFAULT_SDK.runtimeLibPath ? ` -L ${shellEscape(runtime)}` : ''
      // The program is built outside the workspace, and removed however the run ends.
      return [
        'd=$(mktemp -d) || exit 1',
        `trap 'rm -rf "$d"' EXIT`,
        `trap 'exit 129' HUP`,
        `trap 'exit 130' INT`,
        `trap 'exit 143' TERM`,
        `${compiler} ${file}${library} -o ${program} && ${program}${args}`,
      ].join('\n')
    }
    case 'wind': {
      const windExe = shellEscape((project?.windPath?.trim() || DEFAULT_WIND_PATH).trim() || DEFAULT_WIND_PATH)
      const parts: string[] = [windExe]
      if (config.windRelease) parts.push('--release')
      if (config.windVerbose) parts.push('--verbose')
      const manifest = (config.windManifest?.trim() || project?.windManifestPath?.trim()) ?? ''
      if (manifest) {
        parts.push('--manifest')
        parts.push(shellEscape(manifest))
      }
      if (config.windBin?.trim()) {
        parts.push('--bin')
        parts.push(shellEscape(config.windBin.trim()))
      }
      if (config.windFilter?.trim() && config.windCommand === 'test') {
        parts.push('--filter')
        parts.push(shellEscape(config.windFilter.trim()))
      }
      const sub = config.windCommand ?? 'build'
      parts.push(sub)
      if (sub === 'run' && config.args?.length) {
        parts.push('--')
        for (const a of config.args) parts.push(shellEscape(a))
      } else if (config.args?.length) {
        for (const a of config.args) parts.push(shellEscape(a))
      }
      return parts.join(' ')
    }
    case 'cmake': {
      const buildDir = shellEscape(config.cmakeBuildDir ?? 'build')
      const target = config.cmakeTarget ? ` --target ${shellEscape(config.cmakeTarget)}` : ''
      return `cmake --build ${buildDir}${target}${args}`
    }
    case 'python':
      return `${isWindows() && shellEscape === windowsQuote ? 'python' : 'python3'} ${config.pythonModule ?? 'main.py'}${args}`
    default:
      return 'echo "unknown config type"'
  }
}

// ---------------------------------------------------------------------------
// PTY bridge
// ---------------------------------------------------------------------------

function getPty() {
  if (typeof window !== 'undefined' && window.aetherDesktop?.pty) {
    return window.aetherDesktop.pty
  }
  return null
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Writes what the user typed, since programs read the disk. Returns the files that failed. */
async function saveUnsavedFiles(): Promise<string[]> {
  const { useEditorStore } = await import('../state/editorStore')
  flushPendingEdits()
  const failed: string[] = []
  for (const fileId of Object.keys(useEditorStore.getState().unsavedFiles)) {
    if (!(await useEditorStore.getState().saveFileToDisk(fileId))) failed.push(fileId)
  }
  return failed
}

const isActive = (instance: RunInstance | undefined) =>
  instance?.state === 'starting' || instance?.state === 'running' || instance?.state === 'stopping'

/**
 * Launch a configuration, after its optional `beforeLaunch` command. Returns the RunInstance id.
 */
export async function launchConfig(
  config: RunConfiguration,
  workspaceRoot: string | null
): Promise<string> {
  const store = useRunStore.getState()
  const instanceId = makeInstanceId()

  const instance: RunInstance = {
    id: instanceId,
    configId: config.id,
    configName: config.name,
    config,
    state: 'starting',
    startedAt: nowIso(),
    outputLines: [],
  }

  store.addInstance(instance)
  store.ensureRunTab(instance)

  // A quick run is not in the list, and must not write launch.json.
  if (store.configurations.some((c) => c.id === config.id)) store.updateConfig(config.id, { lastRunAt: nowIso() })

  const fail = (message: string) => {
    store.appendOutput(instanceId, `[${message}]\r\n`)
    store.updateInstance(instanceId, { state: 'error', finishedAt: nowIso() })
    return instanceId
  }

  const pty = getPty()
  if (!pty) return fail('PTY unavailable — Electron required to run processes')
  if (!workspaceRoot && (config.type === 'aether' || config.type === 'wind')) return fail('Open a folder first')

  let unsubData: (() => void) | undefined
  let unsubExit: (() => void) | undefined
  try {
    const failed = await saveUnsavedFiles()
    if (failed.length > 0) return fail(`Not started: could not save ${failed.join(', ')}`)

    const { useEditorStore } = await import('../state/editorStore')
    const { projectSettings, remoteConnection } = useEditorStore.getState()
    const remote = remoteConnection?.type === 'wsl' && remoteConnection.status === 'connected' ? remoteConnection : null
    const { cmd, cwd, env, wsl } = resolveCommand(config, workspaceRoot, projectSettings ?? null, remote !== null)

    // Stopped while the files were being saved.
    if (useRunStore.getState().instances[instanceId]?.state !== 'starting') return instanceId

    // Listening first: a short program may end before `create` answers.
    unsubData = pty.onData(instanceId, (data) => store.appendOutput(instanceId, data))
    unsubExit = pty.onExit(instanceId, (code) => {
      unsubData?.()
      unsubExit?.()
      const stopped = useRunStore.getState().instances[instanceId]?.state === 'stopping'
      store.appendOutput(instanceId, stopped ? '\r\n[Stopped]\r\n' : `\r\n[Ended with code ${code}]\r\n`)
      store.updateInstance(instanceId, {
        state: stopped || code === 0 ? 'stopped' : 'error',
        exitCode: stopped ? null : code,
        finishedAt: nowIso(),
      })
    })
    store.updateInstance(instanceId, { ptyId: instanceId, state: 'running' })
    await pty.create({ id: instanceId, command: cmd, cwd, env, wsl: wsl ? { distro: remote?.distro } : undefined })
    // `create` had not registered the program yet if Stop came before.
    if (useRunStore.getState().instances[instanceId]?.state === 'stopping') pty.kill(instanceId)
    return instanceId
  } catch (err) {
    unsubData?.()
    unsubExit?.()
    return fail(`Launch failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Stop a running instance. Its state becomes `stopped` when the program has really ended.
 */
export function stopInstance(instanceId: string): void {
  const store = useRunStore.getState()
  const instance = store.instances[instanceId]
  if (!isActive(instance)) return
  if (!instance.ptyId) {
    store.updateInstance(instanceId, { state: 'stopped', finishedAt: nowIso() })
    return
  }
  store.updateInstance(instanceId, { state: 'stopping' })
  getPty()?.kill(instance.ptyId)
}

const RESTART_WAIT_MS = 5000

/** Waits for the program to end, so that a restart finds its port or its files free. */
function whenEnded(instanceId: string): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      unsubscribe()
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(done, RESTART_WAIT_MS)
    const unsubscribe = useRunStore.subscribe((s) => {
      if (!isActive(s.instances[instanceId])) done()
    })
    if (!isActive(useRunStore.getState().instances[instanceId])) done()
  })
}

/**
 * Re-launch an existing instance (stop if still running, then start fresh).
 */
export async function restartInstance(instanceId: string): Promise<string> {
  const store = useRunStore.getState()
  const instance = store.instances[instanceId]
  if (!instance) return instanceId

  // The saved configuration may have been edited since; a quick run has none.
  const config = store.configurations.find((c) => c.id === instance.configId) ?? instance.config
  if (!config) return instanceId

  if (isActive(instance)) {
    stopInstance(instanceId)
    await whenEnded(instanceId)
  }

  const { useEditorStore } = await import('../state/editorStore')
  const workspaceRoot = useEditorStore.getState().workspaceRootPath
  return launchConfig(config, workspaceRoot)
}

/**
 * Launch the currently selected configuration.
 */
export async function launchSelected(): Promise<string | null> {
  const store = useRunStore.getState()
  const configId = store.selectedConfigId
  if (!configId) return null

  const config = store.configurations.find((c) => c.id === configId)
  if (!config) return null

  const { useEditorStore } = await import('../state/editorStore')
  const workspaceRoot = useEditorStore.getState().workspaceRootPath
  return launchConfig(config, workspaceRoot)
}

/**
 * Launch the active .aether file: with `wind run` if it belongs to a package, else alone.
 * Nothing is added to the saved configurations.
 */
export async function launchActiveFile(): Promise<string | null> {
  const { useEditorStore } = await import('../state/editorStore')
  const { activeFileId, workspaceRootPath, files, outsideFiles } = useEditorStore.getState()
  if (!activeFileId || !activeFileId.endsWith('.aether') || activeFileId in outsideFiles) return null

  const name = activeFileId.split('/').pop() ?? activeFileId
  const target = windTargetOf(files, activeFileId)
  const tempConfig: RunConfiguration = target
    ? {
        id: `temp-${Date.now()}`,
        name: `Run: ${target.name}`,
        type: 'wind',
        windCommand: 'run',
        cwd: target.folder || undefined,
        windManifest: 'Wind.toml',
        windBin: target.bin,
      }
    : { id: `temp-${Date.now()}`, name: `Run: ${name}`, type: 'aether', aetherFile: activeFileId }

  return launchConfig(tempConfig, workspaceRootPath)
}

/** One-shot `wind <command>` using project wind settings (Wind.toml workspace). */
export async function launchWindQuick(command: WindSubcommand): Promise<string | null> {
  const { useEditorStore } = await import('../state/editorStore')
  const { workspaceRootPath } = useEditorStore.getState()
  const tempConfig: RunConfiguration = {
    id: `temp-wind-${Date.now()}`,
    name: `Wind: ${command}`,
    type: 'wind',
    windCommand: command,
  }
  return launchConfig(tempConfig, workspaceRootPath)
}
