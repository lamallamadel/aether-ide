/** Creates, renames and deletes files and folders of the open workspace. */
import type { EntryChange } from '../../types/aether-desktop'

export type EntryPlace =
  | { rootPath: string; distro?: string }
  | { handle: FileSystemDirectoryHandle }
export type EntryResult =
  | (Extract<EntryChange, { ok: true }> & { fileHandles?: Record<string, FileSystemFileHandle> })
  | Extract<EntryChange, { ok: false }>
type EntryRequest = { op: 'createFolder' | 'rename' | 'delete'; path: string; to?: string; permanent?: boolean }

export async function changeEntry(place: EntryPlace, request: EntryRequest): Promise<EntryResult> {
  try {
    if ('handle' in place) return await changeInBrowser(place.handle, request)
    const change = window.aetherDesktop?.changeEntry
    if (!change) throw new Error('This version of the application cannot change files.')
    return await change({ ...request, root: place.rootPath, distro: place.distro })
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

async function changeInBrowser(root: FileSystemDirectoryHandle, { op, path, to }: EntryRequest): Promise<EntryResult> {
  const parts = path.split('/')
  const name = parts.pop()!
  let parent = root
  try {
    for (const part of parts) parent = await parent.getDirectoryHandle(part)
  } catch (err) {
    if (isMissing(err)) return { ok: false, reason: 'missing', error: `"${path}" is no longer on the disk.` }
    throw err
  }
  const newName = op === 'rename' ? to!.split('/').pop()! : name
  if (op !== 'delete' && (await childOf(parent, newName))) {
    return { ok: false, reason: 'exists', error: `"${newName}" already exists.` }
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

  // Browsers cannot rename a folder: copy it, and remove the original once all is there.
  // On a disk that ignores case, the copy would be the original itself.
  if (newName.toLowerCase() === name.toLowerCase()) {
    return { ok: false, reason: 'failed', error: 'A browser cannot change only the case of a name.' }
  }
  const fileHandles: Record<string, FileSystemFileHandle> = {}
  try {
    await copyInto(parent, source, newName, to!, fileHandles)
  } catch (err) {
    await parent.removeEntry(newName, { recursive: true }).catch(() => undefined)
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
