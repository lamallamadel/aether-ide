/** Files and folders that come from another program. */
import type { FileNode } from '../../domain/fileNode'
import { diskWork } from './diskWork'
import type { EntryPlace } from './workspaceEntries'
import { importIntoBrowserFolder } from './workspaceEntries'

type Dropped = { name: string; path?: string; handle?: Promise<FileSystemHandle | null> }
export type ImportResult =
  | { ok: true; node: FileNode; truncated?: boolean; fileHandles?: Record<string, FileSystemFileHandle> }
  | { ok: false; error: string }

/** Has to run during the drop: the browser empties `data` right after. */
export function readDrop(data: DataTransfer): Dropped[] {
  const pathOf = window.aetherDesktop?.pathForFile
  if (pathOf) return [...data.files].map((file) => ({ name: file.name, path: pathOf(file) }))
  return [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => ({ name: item.getAsFile()?.name ?? '', handle: item.getAsFileSystemHandle?.() }))
}

/** Copies one of them into a folder of the workspace; it never replaces anything. */
export async function importEntry(place: EntryPlace, folder: string, dropped: Dropped): Promise<ImportResult> {
  try {
    if ('handle' in place) {
      const source = await dropped.handle
      if (!source) return { ok: false, error: `"${dropped.name}" cannot be read here.` }
      return await diskWork(() => importIntoBrowserFolder(place.handle, folder, source as FileSystemFileHandle | FileSystemDirectoryHandle))
    }
    const copy = window.aetherDesktop?.importEntry
    if (!copy || !dropped.path) return { ok: false, error: `"${dropped.name}" is not a file on this computer.` }
    const { path } = dropped
    return await diskWork(() => copy({ root: place.rootPath, distro: place.distro, folder, source: path }))
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
