/** Creates, renames, moves and deletes files and folders of the open workspace. */
import type { EntryChange } from '../../types/aether-desktop'
import type { ImportResult } from './droppedEntries'
import { diskWork } from './diskWork'
import { readEntry } from './fileSystemAccess'

export type EntryPlace =
  | { rootPath: string; distro?: string }
  | { handle: FileSystemDirectoryHandle }
export type EntryResult =
  | (Extract<EntryChange, { ok: true }> & { fileHandles?: Record<string, FileSystemFileHandle> })
  | Extract<EntryChange, { ok: false }>
type EntryRequest = { op: 'createFolder' | 'createFile' | 'rename' | 'copy' | 'delete'; path: string; to?: string; permanent?: boolean }

export async function changeEntry(place: EntryPlace, request: EntryRequest): Promise<EntryResult> {
  try {
    if ('handle' in place) return await diskWork(() => changeInBrowser(place.handle, request))
    const change = window.aetherDesktop?.changeEntry
    if (!change) throw new Error('This version of the application cannot change files.')
    return await diskWork(() => change({ ...request, root: place.rootPath, distro: place.distro }))
  } catch (err) {
    return { ok: false, reason: 'failed', error: err instanceof Error ? err.message : String(err) }
  }
}

const isMissing = (err: unknown) => err instanceof DOMException && err.name === 'NotFoundError'

async function childOf(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle | FileSystemFileHandle | null> {
  for await (const entry of dir.values()) {
    if (entry.name === name) return entry as FileSystemDirectoryHandle | FileSystemFileHandle
  }
  return null
}

const split = (path: string): [folder: string, name: string] => {
  const at = path.lastIndexOf('/')
  return [path.slice(0, Math.max(at, 0)), path.slice(at + 1)]
}

async function folderAt(root: FileSystemDirectoryHandle, path: string): Promise<FileSystemDirectoryHandle | null> {
  let dir = root
  try {
    for (const part of path.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part)
    return dir
  } catch (err) {
    if (isMissing(err)) return null
    throw err
  }
}

async function changeInBrowser(root: FileSystemDirectoryHandle, { op, path, to }: EntryRequest): Promise<EntryResult> {
  const [folder, name] = split(path)
  const parent = await folderAt(root, folder)
  if (!parent) return { ok: false, reason: 'missing', error: `"${path}" is no longer on the disk.` }
  const [newFolder, newName] = op === 'rename' || op === 'copy' ? split(to!) : [folder, name]
  const target = newFolder === folder ? parent : await folderAt(root, newFolder)
  if (!target) return { ok: false, reason: 'failed', error: `"${newFolder}" is no longer on the disk.` }
  if (op !== 'delete' && (await childOf(target, newName))) {
    return { ok: false, reason: 'exists', error: `"${newName}" already exists.` }
  }
  if (op === 'createFile') {
    return { ok: true, fileHandles: { [path]: await parent.getFileHandle(name, { create: true }) } }
  }
  if (op === 'createFolder') {
    await parent.getDirectoryHandle(name, { create: true })
    return { ok: true }
  }
  const source = await childOf(parent, name)
  if (!source) return { ok: false, reason: 'missing', error: `"${path}" is no longer on the disk.` }
  if (op === 'delete') {
    await parent.removeEntry(name, { recursive: true })
    return { ok: true }
  }

  if (op === 'copy') {
    if (source.kind === 'directory' && ((await source.isSameEntry(target)) || (await source.resolve(target)))) {
      return { ok: false, reason: 'failed', error: 'A folder cannot be copied into itself.' }
    }
    try {
      await copyInto(target, source, newName, to!, {})
    } catch (err) {
      await target.removeEntry(newName, { recursive: true }).catch(() => undefined)
      throw err
    }
    return { ok: true, ...(await readEntry((await childOf(target, newName))!, to!)) }
  }

  // Browsers cannot rename or move a folder: copy it, and remove the original once all is there.
  // On a disk that ignores case, the copy would be the original itself.
  if (target === parent && newName.toLowerCase() === name.toLowerCase()) {
    return { ok: false, reason: 'failed', error: 'A browser cannot change only the case of a name.' }
  }
  const fileHandles: Record<string, FileSystemFileHandle> = {}
  try {
    await copyInto(target, source, newName, to!, fileHandles)
  } catch (err) {
    await target.removeEntry(newName, { recursive: true }).catch(() => undefined)
    throw err
  }
  await parent.removeEntry(name, { recursive: true })
  return { ok: true, fileHandles }
}

async function copyInto(
  parent: FileSystemDirectoryHandle,
  source: FileSystemDirectoryHandle | FileSystemFileHandle,
  name: string,
  path: string,
  fileHandles: Record<string, FileSystemFileHandle>
): Promise<void> {
  if (source.kind === 'file') {
    const target = await parent.getFileHandle(name, { create: true })
    const writable = await target.createWritable()
    await writable.write(await source.getFile())
    await writable.close()
    fileHandles[path] = target
    return
  }
  const target = await parent.getDirectoryHandle(name, { create: true })
  for await (const entry of source.values()) {
    await copyInto(target, entry as FileSystemDirectoryHandle | FileSystemFileHandle, entry.name, `${path}/${entry.name}`, fileHandles)
  }
}

/** Copies what was dropped from another program; `folder` is '' for the open folder. */
export async function importIntoBrowserFolder(
  root: FileSystemDirectoryHandle,
  folder: string,
  source: FileSystemFileHandle | FileSystemDirectoryHandle
): Promise<ImportResult> {
  const { name } = source
  const parent = await folderAt(root, folder)
  if (!parent) return { ok: false, error: `"${folder}" is no longer on the disk.` }
  if (await childOf(parent, name)) return { ok: false, error: `"${name}" already exists.` }
  if (source.kind === 'directory' && ((await source.isSameEntry(parent)) || (await source.resolve(parent)))) {
    return { ok: false, error: 'A folder cannot be copied into itself.' }
  }
  try {
    await copyInto(parent, source, name, name, {})
  } catch (err) {
    await parent.removeEntry(name, { recursive: true }).catch(() => undefined)
    throw err
  }
  const copy = await childOf(parent, name)
  if (!copy) return { ok: false, error: `"${name}" could not be copied.` }
  return { ok: true, ...(await readEntry(copy, folder ? `${folder}/${name}` : name)) }
}
