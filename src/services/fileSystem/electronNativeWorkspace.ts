import type { FileNode } from '../../domain/fileNode'
import type { WorkspaceProvider } from './workspaceProvider'

type Remote = Pick<WorkspaceProvider, 'readFile' | 'writeFile'>
let remote: Remote | null = null

/** When the open folder is in WSL, its files are read and written there. */
export function setRemoteFiles(provider: Remote | null) {
  remote = provider
}

/** Appels IPC vers le processus principal (fs natif). */

export async function nativeLoadWorkspace(rootPath: string): Promise<{
  files: FileNode[]
  rootPath: string
  workspaceLabel: string
  truncated?: boolean
}> {
  const d = window.aetherDesktop
  if (!d?.loadWorkspace) throw new Error('Electron workspace API unavailable')
  return d.loadWorkspace(rootPath) as Promise<{
    files: FileNode[]
    rootPath: string
    workspaceLabel: string
    truncated?: boolean
  }>
}

export async function nativeWriteFileRelative(rootPath: string, relativePath: string, content: string): Promise<void> {
  if (remote) return remote.writeFile(rootPath, relativePath, content)
  const d = window.aetherDesktop
  if (!d?.writeFileRelative) throw new Error('Electron workspace API unavailable')
  await d.writeFileRelative(rootPath, relativePath, content)
}

export async function nativeReadTextRelative(rootPath: string, relativePath: string): Promise<string | null> {
  if (remote) return remote.readFile(rootPath, relativePath)
  const d = window.aetherDesktop
  if (!d?.readTextRelative) return null
  const t = await d.readTextRelative(rootPath, relativePath)
  return typeof t === 'string' ? t : null
}
