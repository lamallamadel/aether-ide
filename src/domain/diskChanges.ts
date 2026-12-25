/** Brings the open folder in line with what other programs did on the disk. */
import type { FileNode } from './fileNode'
import { allNodes, insertSorted, isInside } from './fileTree'

/** What is on the disk now, without the text of the files (see `listWorkspace`). */
export interface Listing {
  /** Path and stamp; the stamp of a folder is 'folder', and '' is that of a file that cannot be examined. */
  entries: [id: string, stamp: string][]
  /** Some entries are missing, because there are too many. */
  truncated: boolean
  /** Folders whose content is not known. */
  unread: string[]
}

export interface DiskState {
  files: FileNode[]
  /** Modified files, with the text their changes started from. */
  unsavedFiles: Record<string, string>
  /**
   * Files the user has to decide about, with what the disk holds; null if they were deleted.
   * Their text here is either modified, or the only one left.
   */
  diskVersions: Record<string, FileNode | null>
  openFiles: string[]
}

const isFolder = (stamp: string | undefined) => stamp === 'folder'

/** New files, and those whose stamp is not the one we know. */
export function filesToRead(files: FileNode[], { entries }: Listing): string[] {
  const known = new Map(allNodes(files).map((n) => [n.id, n]))
  return entries.flatMap(([id, stamp]) => {
    const node = known.get(id)
    return stamp === '' || isFolder(stamp) || node?.type === 'folder' || node?.stamp === stamp ? [] : [id]
  })
}

/** `read` holds the files that `filesToRead` asked for; one that is missing waits for the next time. */
export function applyDiskChanges(
  state: DiskState,
  { entries, truncated, unread }: Listing,
  read: FileNode[]
): DiskState & { reloaded: string[]; removed: string[] } {
  const listed = new Map(entries)
  const fresh = new Map(read.map((n) => [n.id, n]))
  const known = new Set(allNodes(state.files).map((n) => n.id))
  const open = new Set(state.openFiles)
  const unsavedFiles = { ...state.unsavedFiles }
  const diskVersions = { ...state.diskVersions }
  const reloaded: string[] = []
  const removed: string[] = []

  const added = new Map<string, FileNode[]>()
  for (const [id, stamp] of entries) {
    if (known.has(id)) continue
    const at = id.lastIndexOf('/')
    const parentId = at < 0 ? 'root' : id.slice(0, at)
    const node = isFolder(stamp)
      ? { id, name: id.slice(at + 1), type: 'folder' as const, stamp, parentId, isOpen: false, children: [] }
      : fresh.get(id)
    if (node) added.set(parentId, [...(added.get(parentId) ?? []), node])
  }
  const withAdded = (node: FileNode): FileNode => {
    const more = added.get(node.id)
    if (!more) return node
    const children = [...(node.children ?? [])]
    for (const child of more) insertSorted(children, child.type === 'folder' ? withAdded(child) : child)
    return { ...node, children }
  }

  // Only what the disk once held can be gone from it: a new file may not be saved yet.
  const isGone = ({ id, type, stamp }: FileNode) => {
    const now = listed.get(id)
    if (now !== undefined && isFolder(now) === (type === 'folder')) return false
    return stamp !== undefined && !truncated && !unread.some((folder) => isInside(id, folder))
  }

  const updateFile = (node: FileNode): FileNode | null => {
    const { id } = node
    if (isGone(node)) {
      if (!open.has(id) && !(id in unsavedFiles)) {
        delete diskVersions[id]
        removed.push(id)
        return null
      }
      diskVersions[id] = null
      return { ...node, stamp: undefined }
    }
    const now = fresh.get(id)
    if (!now) return node
    const { stamp, content = '', unavailable } = now
    const base = unsavedFiles[id] ?? node.content ?? ''
    delete diskVersions[id]
    if (content === base && unavailable === node.unavailable) return { ...node, stamp }
    if (id in unsavedFiles && (unavailable || content !== node.content)) {
      diskVersions[id] = now
      return { ...node, stamp }
    }
    if (!(id in unsavedFiles)) reloaded.push(id)
    delete unsavedFiles[id]
    return { ...node, stamp, content, unavailable }
  }

  const update = (nodes: FileNode[]): FileNode[] => {
    const next = nodes.flatMap((node) => {
      if (node.type === 'file') return updateFile(node) ?? []
      const children = update(node.children ?? [])
      let folder = children === node.children ? node : { ...node, children }
      if (node.id !== 'root') {
        if (isGone(node)) {
          if (children.length === 0) {
            removed.push(node.id)
            return []
          }
        } else if (isFolder(listed.get(node.id)) && !isFolder(node.stamp)) folder = { ...folder, stamp: 'folder' }
      }
      return withAdded(folder)
    })
    return next.length === nodes.length && next.every((n, i) => n === nodes[i]) ? nodes : next
  }

  return { files: update(state.files), unsavedFiles, diskVersions, openFiles: state.openFiles, reloaded, removed }
}
