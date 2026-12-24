/**
 * Lecture / écriture de workspace sur disque (même logique d’exclusion que le renderer).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { readWorkspaceTree } from './workspaceTree.mjs'

/**
 * Vérifie que `resolvedFile` reste sous `resolvedRoot` (chemins absolus).
 */
export function isPathInsideWorkspace(resolvedRoot, resolvedFile) {
  const rel = path.relative(resolvedRoot, resolvedFile)
  if (rel === '') return true
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function resolveSafeUnderRoot(rootPath, relativePosix) {
  const root = path.resolve(rootPath)
  const rel = String(relativePosix).replaceAll('\\', '/')
  if (!rel || rel.split('/').includes('..')) throw new Error('Invalid path')
  const full = path.join(root, ...rel.split('/').filter(Boolean))
  const resolved = path.resolve(full)
  if (!isPathInsideWorkspace(root, resolved)) throw new Error('Path outside workspace')
  return resolved
}

/** @returns {Promise<{ files: unknown[], rootPath: string, workspaceLabel: string, truncated: boolean }>} */
export async function readWorkspaceTreeNative(absRoot) {
  const rootResolved = path.resolve(absRoot)
  let st
  try {
    st = await fs.stat(rootResolved)
  } catch {
    throw new Error('Cannot access directory')
  }
  if (!st.isDirectory()) throw new Error('Not a directory')

  const rootName = path.basename(rootResolved)
  const { files, truncated } = await readWorkspaceTree(rootResolved, rootName)
  return {
    files,
    rootPath: rootResolved,
    workspaceLabel: rootName,
    truncated,
  }
}

export async function writeFileUnderRoot(rootPath, relativePosix, content) {
  const full = resolveSafeUnderRoot(rootPath, relativePosix)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content, 'utf8')
}

export async function readTextUnderRoot(rootPath, relativePosix) {
  const full = resolveSafeUnderRoot(rootPath, relativePosix)
  try {
    return await fs.readFile(full, 'utf8')
  } catch {
    return null
  }
}
