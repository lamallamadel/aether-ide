import { create } from 'zustand'
import { isInside, movedId } from '../../domain/fileTree'
import type { RunConfiguration } from '../../run/types'
import { useRunStore } from '../../run/runStore'
import { useEditorStore } from '../../state/editorStore'

type Editing = { kind: 'rename' | 'newFolder'; id: string }

interface ExplorerUi {
  /** The name being typed: of an entry, or of a new folder in the folder `id`. */
  editing: Editing | null
  menu: { id: string; x: number; y: number } | null
  setMenu: (menu: ExplorerUi['menu']) => void
  stopEditing: () => void
}

export const useExplorerUi = create<ExplorerUi>((set) => ({
  editing: null,
  menu: null,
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

export function startNewFolder(parentId: string) {
  if (!hasFolder()) return
  const parent = store().findNode(parentId)
  if (parent?.type === 'folder' && !parent.isOpen) store().toggleFolder(parentId)
  useExplorerUi.setState({ editing: { kind: 'newFolder', id: parentId } })
}

export function startRename(id: string) {
  if (id !== 'root' && hasFolder()) useExplorerUi.setState({ editing: { kind: 'rename', id } })
}

export async function removeEntry(id: string) {
  if (id === 'root' || !hasFolder()) return
  const error = await store().deleteEntry(id)
  if (error) store().announce(error, 6000)
}

/** Does what was typed; returns what is wrong with it, or null. */
export async function finishEditing({ kind, id }: Editing, name: string): Promise<string | null> {
  if (kind === 'newFolder') return store().createFolder(id, name)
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
