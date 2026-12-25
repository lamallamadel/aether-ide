import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileNode } from '../../domain/fileNode'
import { parseFileContent } from '../../services/syntax/syntaxClient'
import { registerPendingEdits } from '../../state/editorSessions'
import { useEditorStore } from '../../state/editorStore'
import { aetherLanguageServer } from './aetherLanguageServer'

type Sent = { id?: number; method?: string; params?: any; error?: unknown }

/** Stands for the Electron side and a server that answers `initialize`. */
function fakeDesktop(options: { spawnError?: string; silent?: boolean; realRoot?: string } = {}) {
  const listeners = new Map<string, Set<(data: unknown) => void>>()
  const spawned: any[] = []
  const sent: Sent[] = []
  const killed: string[] = []
  const emit = (channel: string, data: unknown) => listeners.get(channel)?.forEach((fn) => fn(data))
  const last = () => spawned.at(-1).id as string
  const server = {
    spawned, sent, killed,
    say: (message: unknown, lspId = last()) => emit('aether:lsp-message', { lspId, message }),
    exit: (reason: string) => emit('aether:lsp-exit', { lspId: last(), code: 1, reason }),
    methods: () => sent.map((m) => m.method),
    listeners: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  }
  window.__aetherIpc = {
    invoke: async (_channel, opts) => {
      if (options.spawnError) throw new Error(`Error invoking remote method 'aether:lsp-spawn': Error: ${options.spawnError}`)
      spawned.push(opts)
      return { root: options.realRoot ?? (opts as { root: string }).root }
    },
    send: (channel, id, message) => {
      if (channel === 'aether:lsp-kill') return void killed.push(id as string)
      const m = message as Sent
      sent.push(m)
      if (options.silent) return
      if (m.method === 'initialize') queueMicrotask(() => server.say({ id: m.id, result: {} }, id as string))
      if (m.method === 'textDocument/documentSymbol') {
        const at = (line: number, character: number) => ({ line, character })
        const symbol = { name: 'fromServer', kind: 12, range: { start: at(0, 0), end: at(0, 3) }, selectionRange: { start: at(0, 0), end: at(0, 1) } }
        queueMicrotask(() => server.say({ id: m.id, result: [symbol] }, id as string))
      }
    },
    on: (channel, fn) => {
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set.add(fn as (data: unknown) => void))
      return () => set.delete(fn as (data: unknown) => void)
    },
  }
  return server
}

const file = (id: string, content: string): FileNode => ({ id, name: id, type: 'file', parentId: 'root', content })
const store = () => useEditorStore.getState()
const settle = () => vi.advanceTimersByTimeAsync(0)
const problem = { range: { start: { line: 0, character: 1 }, end: { line: 0, character: 2 } }, severity: 1, message: 'bad' }
const publish = (version: number, diagnostics: unknown[] = [problem]) => ({
  method: 'textDocument/publishDiagnostics',
  params: { uri: 'file:///w/a.aether', version, diagnostics },
})

let unfollow = () => {}
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.mocked(parseFileContent).mockClear()
  useEditorStore.setState({
    files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [file('a.aether', 'aaa'), file('b.aether', 'bbb'), file('c.json', '{}')] }],
    openFiles: ['a.aether', 'c.json'],
    activeFileId: 'a.aether',
    workspaceRootPath: '/w',
    remoteConnection: null,
    lspMode: 'auto',
    aetherServerPath: '',
    languageServer: { status: 'off' },
    diagnosticsByFile: {},
    symbolsByFile: {},
    unsavedFiles: {},
  })
})
afterEach(() => {
  unfollow()
  delete window.__aetherIpc
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('aetherLanguageServer', () => {
  it('opens, changes and closes the Aether files, and shows errors and symbols', async () => {
    const server = fakeDesktop()
    unfollow = aetherLanguageServer.follow()
    await settle()
    expect(store().languageServer.status).toBe('running')
    expect(server.methods()).toEqual(['initialize', 'initialized', 'textDocument/didOpen', 'textDocument/documentSymbol'])
    expect(server.sent[2].params.textDocument).toEqual({ uri: 'file:///w/a.aether', languageId: 'aether', version: 1, text: 'aaa' })
    server.say(publish(1))
    expect(store().diagnosticsByFile['a.aether']).toEqual([{ message: 'bad', severity: 'error', line: 1, range: problem.range }])
    expect(store().symbolsByFile['a.aether'].map((s) => s.name)).toEqual(['fromServer'])

    store().setFileContent('a.aether', 'aaaa')
    const change = server.sent.find((m) => m.method === 'textDocument/didChange')
    expect(change?.params).toEqual({ textDocument: { uri: 'file:///w/a.aether', version: 2 }, contentChanges: [{ text: 'aaaa' }] })
    server.say(publish(1, []))
    expect(store().diagnosticsByFile['a.aether']).toHaveLength(1)
    server.say(publish(2, []))
    expect(store().diagnosticsByFile['a.aether']).toEqual([])

    server.say(publish(2))
    store().closeFile('a.aether')
    expect(server.methods()).toContain('textDocument/didClose')
    expect(store().diagnosticsByFile['a.aether']).toEqual([])
  })

  it('does not start without an Aether file, a folder, the desktop or in embedded mode', async () => {
    const server = fakeDesktop()
    useEditorStore.setState({ openFiles: ['c.json'] })
    unfollow = aetherLanguageServer.follow()
    await settle()
    expect(server.spawned).toHaveLength(0)
    useEditorStore.setState({ openFiles: ['a.aether'], lspMode: 'embedded' })
    await settle()
    expect(aetherLanguageServer.handles('a.aether')).toBe(false)
    useEditorStore.setState({ lspMode: 'auto', workspaceRootPath: null })
    await settle()
    expect(server.spawned).toHaveLength(0)
    useEditorStore.setState({ workspaceRootPath: '/w' })
    await settle()
    expect(server.spawned).toHaveLength(1)
  })

  it('runs in the WSL distribution that holds the folder, and restarts for another one', async () => {
    const server = fakeDesktop()
    useEditorStore.setState({
      remoteConnection: { type: 'wsl', distro: 'Ubuntu', wslVersion: 2, linuxRootPath: '/w', status: 'connected' },
      aetherServerPath: ' /opt/aether-lsp ',
    })
    unfollow = aetherLanguageServer.follow()
    await settle()
    expect(server.spawned[0]).toMatchObject({ distro: 'Ubuntu', serverPath: '/opt/aether-lsp' })
    useEditorStore.setState({ remoteConnection: null, workspaceRootPath: '/other' })
    await settle()
    expect(server.killed).toEqual([server.spawned[0].id])
    expect(server.spawned).toHaveLength(2)
    expect(server.spawned[1].distro).toBeUndefined()
    expect(server.sent.at(-2)?.params.textDocument.uri).toBe('file:///other/a.aether')
    expect(server.listeners()).toBe(2)
  })

  it('goes back to the embedded analyser, with the reason, when the server is missing', async () => {
    fakeDesktop({ spawnError: 'aether-lsp not found' })
    vi.mocked(parseFileContent).mockResolvedValue({ tree: null, symbols: [], diagnostics: [{ message: 'basic', severity: 'error', line: 1 }] })
    unfollow = aetherLanguageServer.follow()
    await settle()
    expect(store().languageServer).toEqual({ status: 'failed', detail: 'aether-lsp not found' })
    expect(aetherLanguageServer.handles('a.aether')).toBe(false)
    expect(store().diagnosticsByFile['a.aether'][0].message).toBe('basic')
    const server = fakeDesktop()
    store().setFileContent('a.aether', 'x')
    await settle()
    expect(server.spawned).toHaveLength(0)
    aetherLanguageServer.restart()
    await settle()
    expect(store().languageServer.status).toBe('running')
  })

  it('starts a crashed server again with the current text, then gives up', async () => {
    const server = fakeDesktop()
    unfollow = aetherLanguageServer.follow()
    await settle()
    server.exit('crash')
    expect(store().languageServer.status).toBe('starting')
    store().setFileContent('a.aether', 'new')
    await vi.advanceTimersByTimeAsync(500)
    expect(server.spawned).toHaveLength(2)
    expect(server.sent.filter((m) => m.method === 'textDocument/didOpen').at(-1)?.params.textDocument.text).toBe('new')
    for (const delay of [2000, 5000]) {
      server.exit('crash')
      await vi.advanceTimersByTimeAsync(delay)
    }
    expect(server.spawned).toHaveLength(4)
    server.exit('crash')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(server.spawned).toHaveLength(4)
    expect(store().languageServer).toEqual({ status: 'failed', detail: 'crash' })
  })

  it('sends the same text again when a file it may import changed', async () => {
    const server = fakeDesktop()
    unfollow = aetherLanguageServer.follow()
    aetherLanguageServer.recheck()
    await settle()
    server.sent.length = 0
    aetherLanguageServer.recheck()
    expect(server.sent).toMatchObject([{ method: 'textDocument/didChange', params: { textDocument: { uri: 'file:///w/a.aether', version: 2 }, contentChanges: [{ text: 'aaa' }] } }])
  })

  it('asks about the current text, and refuses when the file is not followed', async () => {
    const server = fakeDesktop()
    unfollow = aetherLanguageServer.follow()
    await settle()
    expect(aetherLanguageServer.ready('a.aether')).toBe(true)
    const unregister = registerPendingEdits(() => store().setFileContent('a.aether', 'typed'))
    const answer = aetherLanguageServer.definition('a.aether', { line: 0, character: 1 })
    unregister()
    const [change, , request] = server.sent.slice(-3)
    expect(change).toMatchObject({ method: 'textDocument/didChange', params: { contentChanges: [{ text: 'typed' }] } })
    expect(request.params).toEqual({ textDocument: { uri: 'file:///w/a.aether' }, position: { line: 0, character: 1 } })
    server.say({ id: request.id, result: [{ uri: 'file:///w/sub/b.aether', range: problem.range }] })
    expect(await answer).toEqual({ fileId: 'sub/b.aether', path: '/w/sub/b.aether', position: { line: 0, character: 1 } })
    await expect(aetherLanguageServer.hover('b.aether', { line: 0, character: 0 })).rejects.toThrow('not running')
  })

  it('refuses requests from the server, and does not wait for ever', async () => {
    const server = fakeDesktop({ silent: true })
    unfollow = aetherLanguageServer.follow()
    await settle()
    server.say({ id: 'r1', method: 'client/registerCapability', params: {} })
    expect(server.sent.at(-1)).toMatchObject({ id: 'r1', error: { code: -32601 } })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(store().languageServer).toMatchObject({ status: 'starting', detail: expect.stringContaining('initialize') })
    expect(server.killed).toHaveLength(1)
  })
})

it('names files by their real path when the folder was opened through a link', async () => {
  const server = fakeDesktop({ realRoot: '/real/w' })
  unfollow = aetherLanguageServer.follow()
  await settle()
  await settle()
  expect(server.spawned[0].root).toBe('/w')
  expect(server.sent.find((m) => m.method === 'initialize')?.params.rootUri).toBe('file:///real/w')
  expect(server.sent.find((m) => m.method === 'textDocument/didOpen')?.params.textDocument.uri).toBe('file:///real/w/a.aether')
  const answer = aetherLanguageServer.definition('a.aether', { line: 0, character: 0 })
  const { id } = server.sent.find((m) => m.method === 'textDocument/definition')!
  const at = { line: 0, character: 0 }
  server.say({ id, result: { uri: 'file:///real/w/b.aether', range: { start: at, end: at } } })
  expect(await answer).toMatchObject({ fileId: 'b.aether' })
})
