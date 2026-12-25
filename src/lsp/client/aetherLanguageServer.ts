/**
 * Keeps `aether-lsp` informed of the open `.aether` files and shows its answers.
 * It follows the store, so every change is seen: typing, undo, a tool, a discarded edit.
 * Without the server, the embedded analyser goes on as before (see `useFileSync`).
 */
import type { ServerCompletion } from '../../lang-aether/completions'
import { parseFileContent } from '../../services/syntax/syntaxClient'
import { flushPendingEdits } from '../../state/editorSessions'
import { useEditorStore, type EditorState } from '../../state/editorStore'
import { LspConnection } from './lspConnection'
import {
  fileIdOfUri,
  fileUri,
  pathOfUri,
  sameUri,
  toEditorDiagnostics,
  toEditorSymbols,
  type DocumentSymbol,
  type Hover,
  type Location,
  type LspPosition,
  type ProtocolDiagnostic,
  type TextEdit,
} from './lspConversion'

type Target = { rootPath: string; distro?: string; serverPath?: string }
/** `fileId` is null when the definition is outside the open folder, as in the standard library. */
export type Definition = { fileId: string | null; path: string; position: LspPosition }
type OpenDocument = { uri: string; version: number; text: string }

const RESTART_DELAYS_MS = [500, 2000, 5000]
/** A server that ran this long was healthy: a later stop starts the count again. */
const HEALTHY_AFTER_MS = 60_000

const isAether = (fileId: string) => fileId.toLowerCase().endsWith('.aether')

const openAetherFiles = (s: EditorState): string[] =>
  s.openFiles.filter((id) => isAether(id) && s.findNode(id)?.type === 'file')

/** The server to run for this state, or null to use the embedded analyser. */
function targetFor(s: EditorState): Target | null {
  if (s.lspMode !== 'auto' && s.lspMode !== 'wsl') return null
  if (!s.workspaceRootPath || !LspConnection.available()) return null
  const remote = s.remoteConnection
  return {
    rootPath: s.workspaceRootPath,
    distro: remote?.type === 'wsl' && remote.linuxRootPath === s.workspaceRootPath ? remote.distro : undefined,
    serverPath: s.aetherServerPath.trim() || undefined,
  }
}

class AetherLanguageServer {
  private connection: LspConnection | null = null
  private running = false
  private target: Target | null = null
  private targetKey = 'null'
  /** The open folder as the server names it, without links. */
  private rootPath = ''
  private readonly documents = new Map<string, OpenDocument>()
  private failures = 0
  private startedAt = 0
  private restartTimer: number | null = null

  /** Follows the store until the returned function is called. */
  follow(): () => void {
    const unsubscribe = useEditorStore.subscribe((state, before) => {
      if (
        state.files !== before.files ||
        state.outsideFiles !== before.outsideFiles ||
        state.openFiles !== before.openFiles ||
        state.lspMode !== before.lspMode ||
        state.workspaceRootPath !== before.workspaceRootPath ||
        state.workspaceEpoch !== before.workspaceEpoch ||
        state.remoteConnection !== before.remoteConnection ||
        state.aetherServerPath !== before.aetherServerPath
      ) {
        this.update()
      }
    })
    this.update()
    return () => {
      unsubscribe()
      this.stop()
      this.targetKey = 'null'
      this.target = null
    }
  }

  /** True if the diagnostics and symbols of this file come from the server. */
  handles(fileId: string): boolean {
    return isAether(fileId) && this.target !== null && useEditorStore.getState().languageServer.status !== 'failed'
  }

  restart() {
    this.stop()
    this.failures = 0
    this.targetKey = 'null'
    this.target = null
    this.update()
  }

  /** Files that open ones may import changed on the disk: has the open ones examined again. */
  recheck() {
    if (!this.running) return
    for (const document of this.documents.values()) {
      document.version++
      this.connection?.notify('textDocument/didChange', {
        textDocument: { uri: document.uri, version: document.version },
        contentChanges: [{ text: document.text }],
      })
    }
  }

  /** True if the server can answer about this file now. */
  ready(fileId: string): boolean {
    return this.running && this.documents.has(fileId)
  }

  hover(fileId: string, position: LspPosition): Promise<Hover | null> {
    return this.ask<Hover | null>('textDocument/hover', fileId, { position })
  }

  async definition(fileId: string, position: LspPosition): Promise<Definition | null> {
    const answer = await this.ask<Location | Location[] | null>('textDocument/definition', fileId, { position })
    const location = Array.isArray(answer) ? answer[0] : answer
    if (!location) return null
    return { fileId: fileIdOfUri(this.rootPath, location.uri), path: pathOfUri(location.uri), position: location.range.start }
  }

  async completion(fileId: string, position: LspPosition): Promise<ServerCompletion[]> {
    const answer = await this.ask<ServerCompletion[] | { items: ServerCompletion[] } | null>('textDocument/completion', fileId, { position })
    return Array.isArray(answer) ? answer : (answer?.items ?? [])
  }

  async formatting(fileId: string): Promise<TextEdit[]> {
    const options = { tabSize: 4, insertSpaces: true }
    return (await this.ask<TextEdit[] | null>('textDocument/formatting', fileId, { options })) ?? []
  }

  private ask<T>(method: string, fileId: string, params: object): Promise<T> {
    // The server must know the text the position refers to.
    flushPendingEdits()
    const document = this.documents.get(fileId)
    if (!this.running || !this.connection || !document) return Promise.reject(new Error('aether-lsp is not running'))
    return this.connection.request<T>(method, { textDocument: { uri: document.uri }, ...params })
  }

  private update() {
    const state = useEditorStore.getState()
    const target = targetFor(state)
    const key = JSON.stringify(target && [target, state.workspaceEpoch])
    if (key !== this.targetKey) {
      const hadServer = this.target !== null
      this.stop()
      this.failures = 0
      this.targetKey = key
      this.target = target
      if (!target && hadServer) this.useEmbeddedAnalyser()
    }
    if (!this.target) return
    if (this.running) this.sendDocuments()
    // Nothing runs until an Aether file is open.
    else if (!this.connection && this.restartTimer === null && this.status() === 'off' && openAetherFiles(state).length > 0) {
      void this.start(this.target)
    }
  }

  private status() {
    return useEditorStore.getState().languageServer.status
  }

  private async start(target: Target) {
    const connection = new LspConnection({
      onNotification: (method, params) => {
        if (this.connection === connection && method === 'textDocument/publishDiagnostics') {
          this.showDiagnostics(params as { uri: string; version?: number; diagnostics: ProtocolDiagnostic[] })
        }
      },
      onExit: (reason) => {
        if (this.connection === connection) this.failed(reason)
      },
    })
    this.connection = connection
    this.startedAt = Date.now()
    useEditorStore.getState().setLanguageServer({ status: 'starting' })
    try {
      const root = await connection.start({ root: target.rootPath, distro: target.distro, serverPath: target.serverPath })
      if (this.connection !== connection) return
      this.rootPath = root
      await connection.request('initialize', {
        processId: null,
        rootUri: fileUri(root, '').replace(/\/$/, ''),
        capabilities: {
          textDocument: {
            publishDiagnostics: { versionSupport: true },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          },
        },
      })
    } catch (err) {
      if (this.connection !== connection) return
      connection.dispose()
      this.failed(err instanceof Error ? err.message : String(err))
      return
    }
    if (this.connection !== connection) return
    connection.notify('initialized', {})
    this.running = true
    useEditorStore.getState().setLanguageServer({ status: 'running' })
    this.sendDocuments()
  }

  private stop() {
    if (this.restartTimer !== null) window.clearTimeout(this.restartTimer)
    this.restartTimer = null
    this.connection?.dispose()
    this.connection = null
    this.running = false
    this.documents.clear()
    if (this.status() !== 'off') useEditorStore.getState().setLanguageServer({ status: 'off' })
  }

  private failed(reason: string) {
    // Electron adds the name of its channel in front of the message.
    const detail = reason.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
    this.connection = null
    this.running = false
    this.documents.clear()
    if (Date.now() - this.startedAt > HEALTHY_AFTER_MS) this.failures = 0
    const missing = /not found|ENOENT|EACCES/.test(detail)
    const delay = missing ? undefined : RESTART_DELAYS_MS[this.failures++]
    if (delay === undefined) {
      useEditorStore.getState().setLanguageServer({ status: 'failed', detail })
      this.useEmbeddedAnalyser()
      return
    }
    console.warn(`aether-lsp stopped, starting it again: ${detail}`)
    useEditorStore.getState().setLanguageServer({ status: 'starting', detail })
    this.restartTimer = window.setTimeout(() => {
      this.restartTimer = null
      if (this.target) void this.start(this.target)
    }, delay)
  }

  /** Sends what changed since the last call: opened, modified and closed files. */
  private sendDocuments() {
    const { connection } = this
    if (!connection) return
    const state = useEditorStore.getState()
    const open = new Set(openAetherFiles(state))

    for (const [fileId, document] of [...this.documents]) {
      if (open.has(fileId)) continue
      this.documents.delete(fileId)
      connection.notify('textDocument/didClose', { textDocument: { uri: document.uri } })
      state.setDiagnosticsForFile(fileId, [])
    }

    for (const fileId of open) {
      const text = state.getFileContent(fileId)
      const document = this.documents.get(fileId)
      if (!document) {
        const uri = fileUri(this.rootPath, fileId)
        this.documents.set(fileId, { uri, version: 1, text })
        connection.notify('textDocument/didOpen', { textDocument: { uri, languageId: 'aether', version: 1, text } })
      } else if (document.text !== text) {
        document.text = text
        document.version++
        connection.notify('textDocument/didChange', {
          textDocument: { uri: document.uri, version: document.version },
          contentChanges: [{ text }],
        })
      } else {
        continue
      }
      void this.requestSymbols(connection, fileId)
    }
  }

  private showDiagnostics({ uri, version, diagnostics }: { uri: string; version?: number; diagnostics: ProtocolDiagnostic[] }) {
    for (const [fileId, document] of this.documents) {
      if (!sameUri(document.uri, uri)) continue
      // An answer about an older text would mark the wrong places.
      if (version !== undefined && version !== null && version !== document.version) return
      useEditorStore.getState().setDiagnosticsForFile(fileId, toEditorDiagnostics(diagnostics))
      return
    }
  }

  private async requestSymbols(connection: LspConnection, fileId: string) {
    const document = this.documents.get(fileId)
    if (!document) return
    const { uri, version, text } = document
    try {
      const symbols = await connection.request<DocumentSymbol[] | null>('textDocument/documentSymbol', { textDocument: { uri } })
      if (this.documents.get(fileId) !== document || document.version !== version) return
      useEditorStore.getState().setSymbolsForFile(fileId, toEditorSymbols(text, symbols ?? []))
    } catch (err) {
      if (this.connection === connection) console.warn('aether-lsp: no symbols for', fileId, err)
    }
  }

  private useEmbeddedAnalyser() {
    const state = useEditorStore.getState()
    for (const fileId of openAetherFiles(state)) {
      const text = state.getFileContent(fileId)
      void parseFileContent('aether', text).then(({ symbols, diagnostics }) => {
        const now = useEditorStore.getState()
        if (this.handles(fileId) || now.getFileContent(fileId) !== text) return
        now.setSymbolsForFile(fileId, symbols)
        now.setDiagnosticsForFile(fileId, diagnostics)
      })
    }
  }
}

export const aetherLanguageServer = new AetherLanguageServer()
