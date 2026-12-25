/** Lets the page start `aether-lsp` and exchange JSON-RPC messages with it. */
import { ipcMain } from 'electron'
import { realRoot, startServer } from './lspProcess.mjs'

/** @type {Map<string, { send: (m: unknown) => void, stop: () => void }>} */
const sessions = new Map()

export function registerLspSpawnerHandlers() {
  // The page chooses the id, so that it can listen before anything is sent.
  ipcMain.handle('aether:lsp-spawn', async (event, options) => {
    const { id, root, distro, serverPath } = options ?? {}
    if (typeof id !== 'string' || !id || sessions.has(id)) throw new Error('Invalid session id')
    if (typeof root !== 'string' || !root) throw new Error('Invalid root path')
    if (distro !== undefined && (typeof distro !== 'string' || !distro)) throw new Error('Invalid distro')
    if (serverPath !== undefined && typeof serverPath !== 'string') throw new Error('Invalid server path')

    const page = event.sender
    const emit = (channel, data) => {
      if (!page.isDestroyed()) page.send(channel, { lspId: id, ...data })
    }
    const session = startServer(
      { distro, serverPath },
      {
        onMessage: (message) => emit('aether:lsp-message', { message }),
        onExit: (result) => {
          sessions.delete(id)
          page.off('did-navigate', session.stop)
          page.off('destroyed', session.stop)
          emit('aether:lsp-exit', result)
        },
      }
    )
    sessions.set(id, session)
    // A reloaded page forgets its servers.
    page.on('did-navigate', session.stop)
    page.on('destroyed', session.stop)
    return { root: await realRoot({ root, distro }) }
  })

  ipcMain.on('aether:lsp-send', (_event, id, message) => sessions.get(id)?.send(message))
  ipcMain.on('aether:lsp-kill', (_event, id) => sessions.get(id)?.stop())
}

export function killAllLspSessions() {
  for (const session of sessions.values()) session.stop()
  sessions.clear()
}
