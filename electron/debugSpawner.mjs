/** Lets the page exchange lines with gdb, which runs in the terminal of the program. */
import { ipcMain } from 'electron'
import { startRelay } from './debugRelay.mjs'

/** @type {Map<string, { send: (l: string) => void, stop: () => void }>} */
const sessions = new Map()

export function registerDebugHandlers() {
  // Answers once gdb can be started.
  ipcMain.handle('aether:debug-open', (event, options) => {
    const { id, root, distro } = options ?? {}
    if (typeof id !== 'string' || sessions.has(id)) throw new Error('Invalid session id')
    if (typeof root !== 'string' || !root) throw new Error('Invalid root path')
    if (distro !== undefined && (typeof distro !== 'string' || !distro)) throw new Error('Invalid distro')

    const page = event.sender
    const emit = (channel, data) => {
      if (!page.isDestroyed()) page.send(channel, { debugId: id, ...data })
    }
    return new Promise((resolve, reject) => {
      const relay = startRelay({ id, root, distro }, {
        onReady: resolve,
        onLine: (line) => emit('aether:debug-line', { line }),
        onEnd: ({ reason }) => {
          sessions.delete(id)
          page.off('did-navigate', relay.stop)
          page.off('destroyed', relay.stop)
          emit('aether:debug-end', { reason })
          reject(new Error(reason || 'The channel to gdb was closed'))
        },
      })
      sessions.set(id, relay)
      page.on('did-navigate', relay.stop)
      page.on('destroyed', relay.stop)
    })
  })
  ipcMain.on('aether:debug-send', (_event, id, line) => {
    if (typeof line === 'string' && !/[\r\n]/.test(line)) sessions.get(id)?.send(line)
  })
  ipcMain.on('aether:debug-close', (_event, id) => sessions.get(id)?.stop())
}

export function closeAllDebugSessions() {
  for (const relay of sessions.values()) relay.stop()
}
