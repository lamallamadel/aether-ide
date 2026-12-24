import { create } from 'zustand'
import { isInside, movedId } from '../../domain/fileTree'
import type { RunConfiguration } from '../../run/types'
import { useRunStore } from '../../run/runStore'
import { useEditorStore } from '../../state/editorStore'

export type EditKind = 'rename' | 'newFolder' | 'newFile'
type Editing = { kind: EditKind; id: string }

/** Its own type, so that a drop in the editor or elsewhere inserts nothing. */
export const ENTRY_DRAG_TYPE = 'application/x-aether-entry'

interface ExplorerUi {
  /** The name being typed: of an entry, or of a new one in the folder `id`. */
  editing: Editing | null
  menu: { id: string; x: number; y: number } | null
  dragged: string | null
  /** The folder that would receive what is dragged. */
  dropFolder: string | null
  setMenu: (menu: ExplorerUi['menu']) => void
  stopEditing: () => void
}

export const useExplorerUi = create<ExplorerUi>((set) => ({
  editing: null,
  menu: null,
  dragged: null,
  dropFolder: null,
  setMenu: (menu) => set({ menu }),
  stopEditing: () => set({ editing: null }),
}))

const store = () => useEditorStore.getState()

/** Actions need files on a disk; the sample shown at the start has none. */
function hasFolder(): boolean {
  if (store().workspaceRootPath || store().workspaceHandle) return true
  store().announce('Open a folder first.')
  return false
}

export function startNew(kind: 'newFolder' | 'newFile', parentId: string) {
  if (!hasFolder()) return
  const parent = store().findNode(parentId)
  if (parent?.type === 'folder' && !parent.isOpen) store().toggleFolder(parentId)
  useExplorerUi.setState({ editing: { kind, id: parentId } })
}

export function startRename(id: string) {
  if (id !== 'root' && hasFolder()) useExplorerUi.setState({ editing: { kind: 'rename', id } })
}

export async function removeEntry(id: string) {
  if (id === 'root' || !hasFolder()) return
  const error = await store().deleteEntry(id)
  if (error) store().announce(error, 6000)
}

/** Whether what is dragged can go into this folder; it may already be there. */
export function canDrop(folderId: string): boolean {
  const { dragged } = useExplorerUi.getState()
  return dragged !== null && !isInside(folderId, dragged) && (store().findNode(dragged)?.parentId ?? 'root') !== folderId
}

export async function dropInto(folderId: string) {
  const { dragged } = useExplorerUi.getState()
  const allowed = canDrop(folderId)
  useExplorerUi.setState({ dragged: null, dropFolder: null })
  if (!dragged || !allowed || !hasFolder()) return
  const error = await store().moveEntry(dragged, folderId)
  if (error) return store().announce(error, 6000)
  const name = dragged.slice(dragged.lastIndexOf('/') + 1)
  updateRunConfigurations(dragged, folderId === 'root' ? name : `${folderId}/${name}`)
}

/** Does what was typed; returns what is wrong with it, or null. */
export async function finishEditing({ kind, id }: Editing, name: string): Promise<string | null> {
  if (kind === 'newFolder') return store().createFolder(id, name)
  if (kind === 'newFile') return store().createFile(id, name)
  const error = await store().renameEntry(id, name)
  if (!error) updateRunConfigurations(id, id.slice(0, id.lastIndexOf('/') + 1) + name.trim())
  return error
}

/** Saved run configurations go on with the file they start. */
function updateRunConfigurations(from: string, to: string) {
  if (from === to) return
  const { configurations, updateConfig } = useRunStore.getState()
  for (const config of configurations) {
    const patch: Partial<RunConfiguration> = {}
    for (const key of ['aetherFile', 'nodeFile'] as const) {
      const file = config[key]
      if (file && isInside(file, from)) patch[key] = movedId(file, from, to)
    }
    if (Object.keys(patch).length > 0) updateConfig(config.id, patch)
  }
}
