/**
 * WSL file system backend — reads/writes files inside a WSL distribution
 * via the `\\wsl$\<distro>\...` UNC path (accessible from Windows host).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { ipcMain } from 'electron'
import { readWorkspaceTree } from './workspaceTree.mjs'

/**
 * Convert a WSL linux path to a Windows UNC path.
 * E.g. `toUncPath('Ubuntu', '/home/user/proj')` → `\\wsl$\Ubuntu\home\user\proj`
 */
export function toUncPath(distro, linuxPath) {
  if (!linuxPath.startsWith('/')) throw new Error(`WSL path must be absolute (got "${linuxPath}")`)
  const normalized = linuxPath.replace(/\//g, '\\')
  return `\\\\wsl$\\${distro}${normalized}`
}

function isPathInsideRoot(root, target) {
  const rel = path.relative(root, target)
  if (rel === '') return true
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

function resolveSafe(uncRoot, relativePosix) {
  const rel = String(relativePosix).replace(/\\/g, '/')
  if (!rel || rel.split('/').includes('..')) throw new Error('Invalid path')
  const full = path.join(uncRoot, ...rel.split('/').filter(Boolean))
  const resolved = path.resolve(full)
  if (!isPathInsideRoot(path.resolve(uncRoot), resolved)) throw new Error('Path outside workspace')
  return resolved
}

export async function readWorkspaceTreeWsl(distro, linuxPath) {
  const uncRoot = toUncPath(distro, linuxPath)
  let st
  try {
    st = await fs.stat(uncRoot)
  } catch {
    throw new Error(`Cannot access WSL directory: ${linuxPath} (UNC: ${uncRoot})`)
  }
  if (!st.isDirectory()) throw new Error('Not a directory')

  const rootName = path.basename(linuxPath) || distro
  const { files, truncated } = await readWorkspaceTree(uncRoot, rootName)
  return { files, rootPath: linuxPath, workspaceLabel: `${rootName} [WSL: ${distro}]`, truncated }
}

export async function writeFileInWsl(distro, rootLinuxPath, relativePosix, content) {
  const uncRoot = toUncPath(distro, rootLinuxPath)
  const full = resolveSafe(uncRoot, relativePosix)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content, 'utf8')
}

export async function readTextInWsl(distro, rootLinuxPath, relativePosix) {
  const uncRoot = toUncPath(distro, rootLinuxPath)
  const full = resolveSafe(uncRoot, relativePosix)
  try {
    return await fs.readFile(full, 'utf8')
  } catch {
    return null
  }
}

export function registerWslFileSystemHandlers() {
  ipcMain.handle('aether:wsl-load-workspace', async (_event, distro, linuxPath) => {
    if (typeof distro !== 'string' || typeof linuxPath !== 'string') {
      throw new Error('Invalid distro or path')
    }
    return readWorkspaceTreeWsl(distro, linuxPath)
  })

  ipcMain.handle('aether:wsl-write-file-relative', async (_event, distro, rootPath, relativePath, content) => {
    if (typeof distro !== 'string' || !distro) throw new Error('Invalid distro')
    if (typeof rootPath !== 'string' || !rootPath) throw new Error('Invalid rootPath')
    if (typeof relativePath !== 'string' || !relativePath) throw new Error('Invalid relativePath')
    if (typeof content !== 'string') throw new Error('Invalid content')
    await writeFileInWsl(distro, rootPath, relativePath, content)
  })

  ipcMain.handle('aether:wsl-read-text-relative', async (_event, distro, rootPath, relativePath) => {
    if (typeof distro !== 'string' || !distro) throw new Error('Invalid distro')
    if (typeof rootPath !== 'string' || !rootPath) throw new Error('Invalid rootPath')
    if (typeof relativePath !== 'string' || !relativePath) throw new Error('Invalid relativePath')
    return readTextInWsl(distro, rootPath, relativePath)
  })
}
