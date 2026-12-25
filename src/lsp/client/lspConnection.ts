/** JSON-RPC with a language server that the desktop application runs (see `electron/lspSpawner.mjs`). */

type Message = {
  id?: string | number | null
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string }
}

type Handlers = {
  onNotification: (method: string, params: unknown) => void
  /** The server stopped by itself. Not called after `dispose`. */
  onExit: (reason: string) => void
}

const REQUEST_TIMEOUT_MS = 15_000
const METHOD_NOT_FOUND = -32601

export class LspConnection {
  private readonly id = crypto.randomUUID()
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>()
  private readonly unsubscribe: Array<() => void> = []
  private nextRequest = 1
  private open = false
  private readonly handlers: Handlers

  constructor(handlers: Handlers) {
    this.handlers = handlers
  }

  static available(): boolean {
    return window.__aetherIpc !== undefined
  }

  /** Returns the real path of `root`, which may be a link: the server only names real paths. */
  async start(options: { root: string; distro?: string; serverPath?: string }): Promise<string> {
    const ipc = window.__aetherIpc
    if (!ipc) throw new Error('Language servers need the desktop application')
    this.open = true
    this.unsubscribe.push(
      ipc.on('aether:lsp-message', (data) => {
        const { lspId, message } = data as { lspId: string; message: Message }
        if (lspId === this.id) this.receive(message)
      }),
      ipc.on('aether:lsp-exit', (data) => {
        const { lspId, code, reason } = data as { lspId: string; code: number | null; reason: string }
        if (lspId !== this.id || !this.open) return
        this.close()
        this.handlers.onExit(reason || `aether-lsp stopped (code ${code ?? 'unknown'})`)
      })
    )
    let answer: { root?: string } | undefined
    try {
      answer = (await ipc.invoke('aether:lsp-spawn', { id: this.id, ...options })) as typeof answer
    } catch (err) {
      this.close()
      throw err
    }
    // `dispose` may have been called while the process was starting.
    if (!this.open) ipc.send('aether:lsp-kill', this.id)
    return answer?.root ?? options.root
  }

  request<T>(method: string, params: unknown): Promise<T> {
    if (!this.open) return Promise.reject(new Error('The language server is not running'))
    const id = this.nextRequest++
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`No answer from the language server to ${method}`))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.send({ id, method, params })
    })
  }

  notify(method: string, params: unknown) {
    this.send({ method, params })
  }

  dispose() {
    if (!this.open) return
    this.send({ id: this.nextRequest++, method: 'shutdown' })
    this.send({ method: 'exit' })
    window.__aetherIpc?.send('aether:lsp-kill', this.id)
    this.close()
  }

  private send(message: Message) {
    if (this.open) window.__aetherIpc?.send('aether:lsp-send', this.id, { jsonrpc: '2.0', ...message })
  }

  private receive(message: Message) {
    if (message.method !== undefined) {
      if (message.id === undefined || message.id === null) this.handlers.onNotification(message.method, message.params)
      // The server waits for an answer to its own requests; none is supported.
      else this.send({ id: message.id, error: { code: METHOD_NOT_FOUND, message: `Not supported: ${message.method}` } })
      return
    }
    const request = this.pending.get(Number(message.id))
    if (!request) return
    this.pending.delete(Number(message.id))
    window.clearTimeout(request.timer)
    if (message.error) request.reject(new Error(message.error.message ?? 'Language server error'))
    else request.resolve(message.result)
  }

  private close() {
    this.open = false
    for (const stop of this.unsubscribe.splice(0)) stop()
    for (const { reject, timer } of this.pending.values()) {
      window.clearTimeout(timer)
      reject(new Error('The language server stopped'))
    }
    this.pending.clear()
  }
}
