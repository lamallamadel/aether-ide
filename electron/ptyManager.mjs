/**
 * Manages multiple PTY sessions in the Electron main process.
 * Each session is identified by a unique `ptyId`.
 */
import { ipcMain } from 'electron'
import os from 'node:os'
import { commandToSpawn, exitCodeOf } from './runCommand.mjs'

/** @type {Map<string, import('@lydell/node-pty').IPty>} */
const sessions = new Map()
let counter = 0
const KILL_DELAY_MS = 2000

function defaultShell() {
  if (process.platform === 'win32') return process.env.COMSPEC || 'cmd.exe'
  return process.env.SHELL || '/bin/bash'
}

/** Ends the program and those it started, by force if it does not react. */
function stop(id) {
  const proc = sessions.get(id)
  if (!proc) return
  if (process.platform === 'win32') return proc.kill()
  const signal = (name) => {
    try { process.kill(-proc.pid, name) } catch { /* already gone */ }
  }
  signal('SIGHUP')
  setTimeout(() => { if (sessions.get(id) === proc) signal('SIGKILL') }, KILL_DELAY_MS).unref()
}

/**
 * Register all PTY-related IPC handlers.
 * @param {() => import('electron').BrowserWindow | null} getWindow
 */
export function registerPtyHandlers(getWindow) {
  ipcMain.handle('aether:pty-create', async (event, options) => {
    const pty = await import('@lydell/node-pty')
    const ptyApi = pty?.default ?? pty
    // The page may choose the id, so that it can listen before the first output.
    const id = typeof options?.id === 'string' && options.id ? options.id : `pty-${++counter}`
    if (sessions.has(id)) throw new Error('This terminal id is in use')
    const shell = (typeof options?.shell === 'string' && options.shell) ? options.shell : defaultShell()
    const args = Array.isArray(options?.args) ? options.args.filter((a) => typeof a === 'string') : []
    const cwd = (typeof options?.cwd === 'string' && options.cwd) ? options.cwd : os.homedir()
    const extraEnv = options?.env && typeof options.env === 'object' ? options.env : {}
    // `command` runs once and ends; without it, this is an interactive shell.
    const start = typeof options?.command === 'string'
      ? commandToSpawn({ command: options.command, cwd, env: extraEnv, wsl: options.wsl })
      : { file: shell, args, cwd, env: extraEnv }

    const proc = ptyApi.spawn(start.file, start.args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: start.cwd ?? os.homedir(),
      env: { ...process.env, ...start.env, TERM: 'xterm-256color' },
    })

    sessions.set(id, proc)
    // A reloaded page forgets its programs.
    const page = event.sender
    const stopThis = () => stop(id)
    page.on('did-navigate', stopThis)
    page.on('destroyed', stopThis)

    proc.onData((data) => {
      const win = getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('aether:pty-data', { ptyId: id, data })
      }
    })

    proc.onExit((result) => {
      page.off('did-navigate', stopThis)
      page.off('destroyed', stopThis)
      const win = getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send('aether:pty-exit', { ptyId: id, code: exitCodeOf(result) })
      }
      sessions.delete(id)
    })

    return id
  })

  ipcMain.on('aether:pty-write', (_event, ptyId, data) => {
    if (typeof ptyId !== 'string' || typeof data !== 'string') return
    sessions.get(ptyId)?.write(data)
  })

  ipcMain.on('aether:pty-resize', (_event, ptyId, cols, rows) => {
    try {
      sessions.get(ptyId)?.resize(cols, rows)
    } catch {
      // resize can fail if process already exited
    }
  })

  ipcMain.on('aether:pty-kill', (_event, ptyId) => stop(ptyId))
}

export function killAllPtySessions() {
  for (const id of sessions.keys()) stop(id)
}
