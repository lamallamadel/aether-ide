/** How to start one command so that its real exit code comes back. No Electron import: tested alone. */
import path from 'node:path'

// The user's shell reads its start-up files, which often set PATH (nvm, ~/.local/bin),
// then becomes `sh`. The command goes through a variable, so no shell quotes it again.
const BECOME_SH = 'exec sh -c "$AETHER_RUN_COMMAND"'
// Start-up files may print a welcome text: the screen is cleared after them.
const PREFIX = "unset AETHER_RUN_COMMAND; printf '\\033[H\\033[2J\\033[3J'; "
const WSL_SCRIPT = `AETHER_RUN_COMMAND=$1 exec "\${SHELL:-/bin/sh}" -ilc '${BECOME_SH}'`

const posixQuote = (s) => `'${s.replace(/'/g, "'\\''")}'`

/** wsl.exe does not pass on the variables of Windows. */
const exportAll = (env) =>
  Object.entries(env)
    .filter(([name]) => /^[A-Za-z_]\w*$/.test(name))
    .map(([name, value]) => `export ${name}=${posixQuote(String(value))}; `)
    .join('')

/**
 * @param {{ command: string, cwd?: string, env?: Record<string, string>, wsl?: { distro?: string } }} run
 * @returns {{ file: string, args: string[] | string, cwd?: string, env: Record<string, string> }}
 */
export function commandToSpawn({ command, cwd, env = {}, wsl }, { platform = process.platform, shell = process.env.SHELL } = {}) {
  if (platform === 'win32' && wsl) {
    const args = [
      ...(wsl.distro ? ['-d', wsl.distro] : []),
      ...(cwd ? ['--cd', cwd] : []),
      '--exec', 'sh', '-c', WSL_SCRIPT, 'sh', PREFIX + exportAll(env) + command,
    ]
    return { file: 'wsl.exe', args, env }
  }
  // As one string: cmd.exe does not understand the usual escaping of quotes.
  if (platform === 'win32') return { file: 'cmd.exe', args: `/d /s /c "${command}"`, cwd, env }

  const known = ['bash', 'zsh', 'fish'].includes(path.basename(shell ?? ''))
  if (!known) return { file: '/bin/sh', args: ['-c', PREFIX + command], cwd, env }
  // On macOS, PATH is only complete in a login shell.
  const flags = platform === 'darwin' ? '-ilc' : '-ic'
  return { file: shell, args: [flags, BECOME_SH], cwd, env: { ...env, AETHER_RUN_COMMAND: PREFIX + command } }
}

/** A program ended by a signal reports code 0 to node-pty; shells report 128 + the signal. */
export const exitCodeOf = ({ exitCode, signal }) => (signal ? 128 + signal : exitCode)
