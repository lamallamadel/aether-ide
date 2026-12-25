import type { FileNode } from '../../domain/fileNode'

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.aetheride',
  '.aether',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '__pycache__',
  '.venv',
  'venv',
])

/** `target` holds what these tools build, next to their project file. */
const BUILDS_IN_TARGET = ['Wind.toml', 'Cargo.toml']

const MAX_FILES = 10_000
const MAX_DEPTH = 64
const MAX_FILE_BYTES = 2 * 1024 * 1024

function getLanguageFromExtension(name: string): string | undefined {
  const lower = name.toLowerCase()
  if (lower.endsWith('.aether')) return 'aether'
  if (lower.endsWith('.tsx')) return 'typescript'
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) return 'typescript'
  if (lower.endsWith('.jsx') || lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
  if (lower.endsWith('.md') || lower.endsWith('.mdx')) return 'markdown'
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html'
  if (lower.endsWith('.css')) return 'css'
  if (lower.endsWith('.py')) return 'python'
  if (lower.endsWith('.rs')) return 'rust'
  if (lower.endsWith('.go')) return 'go'
  return undefined
}

export function isSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!isSupported()) return null
  try {
    const handle = await window.showDirectoryPicker!({ mode: 'readwrite' })
    return handle
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return null
    throw err
  }
}

export async function readFileContent(handle: FileSystemFileHandle): Promise<string> {
  const file = await handle.getFile()
  return file.text()
}

/** The text of a file, or why it cannot be edited (see electron/workspaceTree.mjs). */
async function readForEditing(handle: FileSystemFileHandle, stampOnly = false): Promise<{ content: string; unavailable?: string; stamp?: string }> {
  try {
    const file = await handle.getFile()
    const stamp = `${file.lastModified}:${file.size}`
    return stampOnly ? { content: '', stamp } : { ...(await textOf(file)), stamp }
  } catch {
    return { content: '', unavailable: 'This file cannot be read.' }
  }
}

/** The text on the disk now, or null if there is none. */
export async function readTextNow(handle: FileSystemFileHandle): Promise<string | null> {
  const { content, stamp } = await readForEditing(handle)
  return stamp === undefined ? null : content
}

async function textOf(file: File): Promise<{ content: string; unavailable?: string }> {
  if (file.size > MAX_FILE_BYTES) return { content: '', unavailable: 'This file is too large to edit here.' }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.includes(0)) return { content: '', unavailable: 'This is a binary file.' }
  try {
    return { content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
  } catch {
    return { content: '', unavailable: 'This file is not in UTF-8.' }
  }
}

export async function writeFileContent(handle: FileSystemFileHandle, content: string): Promise<void> {
  const writable = await handle.createWritable()
  await writable.write(content)
  await writable.close()
}

export interface ReadDirectoryOptions {
  maxDepth?: number
  maxFiles?: number
  excludedDirs?: Set<string>
  /** Path of `handle` in the open folder, when it is not that folder. */
  at?: string
  /** Leaves out the text of the files. */
  stampsOnly?: boolean
}

export interface ReadDirectoryResult {
  files: FileNode[]
  fileHandles: Record<string, FileSystemFileHandle>
  /** Some files are missing, because there are too many. */
  truncated: boolean
}

/**
 * Parcourt récursivement un dossier et construit un arbre FileNode.
 * Les ids des fichiers = chemin relatif (ex. src/App.tsx).
 */
export async function readDirectoryRecursive(
  handle: FileSystemDirectoryHandle,
  options?: ReadDirectoryOptions
): Promise<ReadDirectoryResult> {
  const maxDepth = options?.maxDepth ?? MAX_DEPTH
  const maxFiles = options?.maxFiles ?? MAX_FILES
  const excluded = options?.excludedDirs ?? EXCLUDED_DIRS

  let fileCount = 0
  let truncated = false
  const rootName = handle.name
  const fileHandles: Record<string, FileSystemFileHandle> = {}

  async function walk(
    dirHandle: FileSystemDirectoryHandle,
    pathPrefix: string,
    depth: number
  ): Promise<FileNode[]> {
    if (depth > maxDepth) {
      truncated = true
      return []
    }
    const children: FileNode[] = []
    const entries: FileSystemHandle[] = []
    for await (const entry of dirHandle.values()) entries.push(entry)
    const hasBuilds = entries.some((entry) => BUILDS_IN_TARGET.includes(entry.name))
    for (const entry of entries) {
      const name = entry.name
      if (entry.kind === 'directory') {
        if (excluded.has(name) || (hasBuilds && name === 'target')) continue
        const folderPath = pathPrefix ? `${pathPrefix}/${name}` : name
        const subChildren = await walk(entry as FileSystemDirectoryHandle, folderPath, depth + 1)
        children.push({
          id: folderPath,
          name,
          type: 'folder',
          stamp: 'folder',
          isOpen: depth < 2,
          parentId: pathPrefix || 'root',
          children: subChildren,
        })
      } else if (entry.kind === 'file') {
        if (fileCount >= maxFiles) {
          truncated = true
          break
        }
        fileCount++
        const filePath = pathPrefix ? `${pathPrefix}/${name}` : name
        const fileHandle = entry as FileSystemFileHandle
        fileHandles[filePath] = fileHandle
        children.push({
          id: filePath,
          name,
          type: 'file',
          language: getLanguageFromExtension(name),
          parentId: pathPrefix || 'root',
          ...(await readForEditing(fileHandle, options?.stampsOnly)),
        })
      }
    }
    return children
  }

  const children = await walk(handle, options?.at ?? '', 0)
  const files: FileNode[] = [
    {
      id: options?.at ?? 'root',
      name: rootName,
      type: 'folder',
      isOpen: true,
      children,
    },
  ]
  return { files, fileHandles, truncated }
}

/** One file or folder of the open folder, as `readDirectoryRecursive` would show it at `id`. */
export async function readEntry(handle: FileSystemFileHandle | FileSystemDirectoryHandle, id: string) {
  const parentId = id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'root'
  if (handle.kind === 'directory') {
    const { files, fileHandles, truncated } = await readDirectoryRecursive(handle, { at: id })
    return { node: { ...files[0], isOpen: false, parentId }, fileHandles, truncated }
  }
  const { name } = handle
  const node: FileNode = { id, name, type: 'file', language: getLanguageFromExtension(name), parentId, ...(await readForEditing(handle)) }
  return { node, fileHandles: { [id]: handle }, truncated: false }
}
