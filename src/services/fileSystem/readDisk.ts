/** What the disk holds now, wherever the open folder is. */
import type { Listing } from '../../domain/diskChanges'
import type { FileNode } from '../../domain/fileNode'
import { allNodes } from '../../domain/fileTree'
import { readDirectoryRecursive, readEntry } from './fileSystemAccess'
import type { EntryPlace } from './workspaceEntries'

export interface DiskReader {
  listing: Listing
  read: (ids: string[]) => Promise<{ nodes: FileNode[]; fileHandles?: Record<string, FileSystemFileHandle> }>
}

/** Null if this version of the application cannot do it. Fails if the open folder cannot be read. */
export async function lookAtDisk(place: EntryPlace): Promise<DiskReader | null> {
  if ('handle' in place) {
    const { files, fileHandles, truncated } = await readDirectoryRecursive(place.handle, { stampsOnly: true })
    const entries = allNodes(files).flatMap((n): Listing['entries'] => (n.id === 'root' ? [] : [[n.id, n.stamp ?? '']]))
    return {
      listing: { entries, truncated, unread: [] },
      async read(ids) {
        const nodes: FileNode[] = []
        for (const id of ids) {
          const { node } = await readEntry(fileHandles[id], id)
          if (node.stamp) nodes.push(node)
        }
        return { nodes, fileHandles: Object.fromEntries(ids.map((id) => [id, fileHandles[id]])) }
      },
    }
  }
  const { listWorkspace, readFiles } = window.aetherDesktop ?? {}
  if (!listWorkspace || !readFiles) return null
  const at = { root: place.rootPath, distro: place.distro }
  return { listing: await listWorkspace(at), read: async (ids) => ({ nodes: await readFiles({ ...at, ids }) }) }
}
