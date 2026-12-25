/**
 * The channel to gdb. gdb runs in the terminal of the program (see `src/run/runEngine.ts`), which
 * keeps that terminal clean by talking through two named pipes; this process joins them to the IDE.
 * No Electron import: tested alone.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

const READY = 'aether-debug-ready '
const STOP_DELAY_MS = 1000

// `cat > in` comes last: a background command would not read what is sent.
const SCRIPT = [
  'c=$1',
  'mkdir -m 700 "$c" && mkfifo "$c/in" "$c/out" || exit 1',
  `trap 'rm -rf "$c"' EXIT`,
  `trap 'exit 0' HUP INT TERM`,
  `printf '${READY}%s\\n' "$(pwd -P)"`,
  'cat "$c/out" &',
  'cat > "$c/in"',
  'wait',
].join('\n')

export function relayToSpawn({ id, root, distro }, platform = process.platform) {
  if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) throw new Error('Invalid debug session id')
  const folder = `/tmp/aether-debug-${id}`
  const script = ['-c', SCRIPT, 'sh', folder]
  if (platform !== 'win32') return { file: 'sh', args: script, cwd: root, folder }
  return { file: 'wsl.exe', args: [...(distro ? ['-d', distro] : []), '--cd', root, '--exec', 'sh', ...script], cwd: undefined, folder }
}

/**
 * @param {{ id: string, root: string, distro?: string }} options
 * @param {{ onReady: (r: { root: string, folder: string }) => void, onLine: (l: string) => void, onEnd: (e: { reason: string }) => void }} handlers
 */
export function startRelay(options, { onReady, onLine, onEnd }) {
  const { file, args, cwd, folder } = relayToSpawn(options)
  // Its own group, so that stopping it reaches both `cat`.
  const child = spawn(file, args, { cwd, stdio: 'pipe', windowsHide: true, detached: process.platform !== 'win32' })
  let errors = ''
  let ready = false
  let ended = false
  const end = (reason) => {
    if (ended) return
    ended = true
    onEnd({ reason })
  }
  child.stdin.on('error', () => { /* gdb has gone */ })
  child.stderr.setEncoding('utf8').on('data', (text) => { errors = (errors + text).slice(-1000) })
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
    if (ready) return onLine(line)
    if (!line.startsWith(READY)) return
    ready = true
    onReady({ root: line.slice(READY.length), folder })
  })
  child.on('error', (err) => end(err.message))
  child.on('close', () => end(errors.trim()))

  const signal = (name) => {
    try {
      if (process.platform === 'win32') child.kill()
      else process.kill(-child.pid, name)
    } catch { /* already gone */ }
  }
  return {
    send: (line) => { if (child.stdin.writable) child.stdin.write(`${line}\n`) },
    stop: () => {
      if (ended) return
      child.stdin.end()
      signal('SIGTERM')
      setTimeout(() => { if (!ended) signal('SIGKILL') }, STOP_DELAY_MS).unref()
    },
  }
}
