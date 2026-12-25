/**
 * Finds and runs `aether-lsp`, here or inside a WSL distribution, and splits its
 * output into JSON-RPC messages. No Electron import, so that Node alone can test it.
 */
import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const HEADER_END = Buffer.from('\r\n\r\n')
/** Time left to the server to stop by itself once its input is closed. */
const STOP_DELAY_MS = 1000

export function encodeMessage(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8')
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body])
}

/** Lengths count bytes, not characters: the text is only decoded once a message is complete. */
export function createMessageReader(onMessage) {
  let buffer = Buffer.alloc(0)
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const headerEnd = buffer.indexOf(HEADER_END)
      if (headerEnd === -1) return
      const bodyStart = headerEnd + HEADER_END.length
      // A login shell may print something before the first header.
      const length = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString('latin1'))
      if (!length) {
        buffer = buffer.subarray(bodyStart)
        continue
      }
      const bodyEnd = bodyStart + Number(length[1])
      if (buffer.length < bodyEnd) return
      const body = buffer.subarray(bodyStart, bodyEnd).toString('utf8')
      buffer = buffer.subarray(bodyEnd)
      let message
      try {
        message = JSON.parse(body)
      } catch {
        continue
      }
      onMessage(message)
    }
  }
}

const isExecutableFile = (file) => {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * The path of `aether-lsp` on this machine, or null. A configured path is the only
 * one tried. The opened folder is never searched: opening it must not run its programs.
 */
export function findServer(configured, { env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  if (configured) {
    const file = configured.replace(/^~(?=[\\/])/, home)
    return path.isAbsolute(file) && isExecutableFile(file) ? file : null
  }
  const name = platform === 'win32' ? 'aether-lsp.exe' : 'aether-lsp'
  const candidates = [
    env.AETHER_LSP,
    // An installed toolchain, or a checkout of aether-core with aether-lang next to it.
    ...(env.AETHER_HOME
      ? [path.join(env.AETHER_HOME, 'bin', name), path.join(env.AETHER_HOME, '..', 'aether-lang', 'build', name)]
      : []),
    ...(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(path.isAbsolute).map((dir) => path.join(dir, name)),
    path.join(home, '.local', 'bin', name),
    path.join(home, 'work', 'aether-lang', 'build', name),
  ]
  return candidates.find((file) => file && isExecutableFile(file)) ?? null
}

/** The same search, inside the distribution. "auto" stands for "no configured path". */
const WSL_SCRIPT = [
  'if [ "$1" = auto ]; then',
  'set -- "$AETHER_LSP" "$AETHER_HOME/bin/aether-lsp" "$AETHER_HOME/../aether-lang/build/aether-lsp"',
  '"$(command -v aether-lsp)" "$HOME/.local/bin/aether-lsp" "$HOME/work/aether-lang/build/aether-lsp"; fi;',
  'for f; do case "$f" in "~/"*) f="$HOME/${f#??}";; esac;',
  'if [ -f "$f" ] && [ -x "$f" ]; then exec "$f"; fi; done;',
  'echo "aether-lsp not found" >&2; exit 127',
].join(' ')

/** `--exec` keeps wsl.exe from passing the arguments through another shell. */
export const wslArguments = (distro, configured) => [
  '-d', distro, '--exec', 'sh', '-lc', WSL_SCRIPT, 'aether-lsp', configured || 'auto',
]

const REAL_PATH_TIMEOUT_MS = 10_000

/**
 * The folder behind `root`, which may be reached through a link, or `root` itself if it is not known.
 * @param {{ root: string, distro?: string, wslCommand?: string }} options
 */
export async function realRoot({ root, distro, wslCommand = 'wsl.exe' }) {
  try {
    if (!distro) {
      const real = await realpath(root)
      // A Windows drive letter may stand for a network folder, which has no simple URI.
      return real.startsWith('\\\\') ? root : real
    }
    const { stdout } = await promisify(execFile)(wslCommand, ['-d', distro, '--exec', 'realpath', '--', root], {
      timeout: REAL_PATH_TIMEOUT_MS,
      windowsHide: true,
    })
    const real = stdout.replace(/\r?\n$/, '')
    return real.startsWith('/') ? real : root
  } catch {
    return root
  }
}

/**
 * @param {{ distro?: string, serverPath?: string, wslCommand?: string }} options
 * @param {{ onMessage: (m: unknown) => void, onExit: (e: { code: number | null, reason: string }) => void }} handlers
 */
export function startServer({ distro, serverPath, wslCommand = 'wsl.exe' }, { onMessage, onExit }) {
  let command = wslCommand
  let args = distro ? wslArguments(distro, serverPath) : []
  if (!distro) {
    command = findServer(serverPath)
    if (!command) {
      throw new Error(serverPath ? `aether-lsp not found: ${serverPath}` : 'aether-lsp not found')
    }
  }

  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let lastError = ''
  let ended = false
  let killTimer
  const end = (code, reason) => {
    if (ended) return
    ended = true
    clearTimeout(killTimer)
    onExit({ code, reason })
  }

  const read = createMessageReader(onMessage)
  child.stdout.on('data', read)
  child.stderr.on('data', (chunk) => {
    lastError = (lastError + chunk.toString('utf8')).slice(-2000)
  })
  // Writing to a server that just stopped fails here; `close` reports the stop.
  child.stdin.on('error', () => {})
  child.on('error', (err) => end(null, err.message))
  child.on('close', (code) => end(code, lastError.trim().split('\n').at(-1) ?? ''))

  return {
    send: (message) => {
      if (!ended && child.stdin.writable) child.stdin.write(encodeMessage(message))
    },
    /** Closing its input stops the server, also behind wsl.exe where a kill would not reach it. */
    stop: () => {
      if (ended || killTimer) return
      child.stdin.end()
      killTimer = setTimeout(() => child.kill(), STOP_DELAY_MS)
    },
  }
}
