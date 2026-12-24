import { create } from 'zustand'
import { isInside, movedId, outermost } from '../../domain/fileTree'
import type { RunConfiguration } from '../../run/types'
import { useRunStore } from '../../run/runStore'
import { readDrop } from '../../services/fileSystem/droppedEntries'
import { useEditorStore } from '../../state/editorStore'

export type EditKind = 'rename' | 'newFolder' | 'newFile'
type Editing = { kind: EditKind; id: string }

/** Its own type, so that a drop in the editor or elsewhere inserts nothing. */
export const ENTRY_DRAG_TYPE = 'application/x-aether-entry'

interface ExplorerUi {
  /** The name being typed: of an entry, or of a new one in the folder `id`. */
  editing: Editing | null
  menu: { id: string; x: number; y: number } | null
  selected: ReadonlySet<string>
  /** Where a selection with Shift starts. */
  anchor: string | null
  /** What Paste will copy, or move after Cut. */
  clipboard: { ids: string[]; cut: boolean }
  dragged: string[]
  /** The folder that would receive what is dragged. */
  dropFolder: string | null
  setMenu: (menu: ExplorerUi['menu']) => void
  stopEditing: () => void
}

export const useExplorerUi = create<ExplorerUi>((set) => ({
  editing: null,
  menu: null,
  selected: new Set(),
  anchor: null,
  clipboard: { ids: [], cut: false },
  dragged: [],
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

export async function removeEntries(ids: string[]) {
  if (outermost(ids).length === 0 || !hasFolder()) return
  const error = await store().deleteEntries(ids)
  if (error) store().announce(error, 6000)
}

/** Rows on screen, from top to bottom. */
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-entry]')]
const shownIds = () => rows().map((row) => row.dataset.entry!)

export function select(ids: string[]) {
  useExplorerUi.setState({ selected: new Set(ids), anchor: ids[0] ?? null })
}

export function toggleSelected(id: string) {
  const selected = new Set(useExplorerUi.getState().selected)
  if (!selected.delete(id)) selected.add(id)
  useExplorerUi.setState({ selected, anchor: id })
}

/** From the last entry that was chosen alone to this one. */
export function selectRange(id: string) {
  const shown = shownIds()
  const from = Math.max(shown.indexOf(useExplorerUi.getState().anchor ?? id), 0)
  const to = shown.indexOf(id)
  useExplorerUi.setState({ selected: new Set(shown.slice(Math.min(from, to), Math.max(from, to) + 1)) })
}

/** What an action on this row is about: the whole selection if the row is part of it. */
export function targetsOf(id: string): string[] {
  const { selected } = useExplorerUi.getState()
  return outermost(selected.has(id) ? [...selected] : [id]).filter((target) => store().findNode(target))
}

export const folderOf = (id: string) => {
  const node = store().findNode(id)
  return node?.type === 'folder' ? id : (node?.parentId ?? 'root')
}

/** The rows were drawn again elsewhere: the keyboard goes on from there. */
function focusRow(id: string) {
  window.setTimeout(() => {
    const active = document.activeElement
    if (active && active !== document.body && !active.closest('[data-entry]')) return
    rows().find((row) => row.dataset.entry === id)?.focus()
  })
}

async function move(ids: string[], folderId: string) {
  if (!hasFolder()) return
  const moved = await store().moveEntries(ids, folderId)
  if (moved.length === 0) return
  for (const { from, to } of moved) updateRunConfigurations(from, to)
  select(moved.map((m) => m.to))
  focusRow(moved[0].to)
}

export function take(id: string, cut: boolean) {
  const ids = targetsOf(id)
  if (ids.length === 0 || !hasFolder()) return
  useExplorerUi.setState({ clipboard: { ids, cut } })
  store().announce(`${ids.length} item${ids.length === 1 ? '' : 's'} ${cut ? 'cut' : 'copied'}. Paste in a folder.`, 4000)
}

export const forgetClipboard = () => useExplorerUi.setState({ clipboard: { ids: [], cut: false } })

export async function paste(id: string) {
  const { ids, cut } = useExplorerUi.getState().clipboard
  if (ids.length === 0) return
  if (cut) {
    forgetClipboard()
    return move(ids, folderOf(id))
  }
  if (!hasFolder()) return
  // Copy, then Paste, on the same folder makes a second one next to it.
  const folder = ids.includes(id) ? (store().findNode(id)?.parentId ?? 'root') : folderOf(id)
  const copies = await store().copyEntries(ids, folder)
  if (copies.length === 0) return
  select(copies.map((c) => c.to))
  focusRow(copies[0].to)
}

const hasFiles = (data: DataTransfer) => [...data.types].includes('Files')

/** How what is dragged would come into this folder, or null if it cannot. */
export function dropEffect(folderId: string, data: DataTransfer): 'move' | 'copy' | null {
  const { dragged } = useExplorerUi.getState()
  if (dragged.length === 0) return hasFiles(data) ? 'copy' : null
  if (dragged.some((id) => isInside(folderId, id))) return null
  return dragged.some((id) => (store().findNode(id)?.parentId ?? 'root') !== folderId) ? 'move' : null
}

export async function dropInto(folderId: string, data: DataTransfer) {
  const { dragged } = useExplorerUi.getState()
  const effect = dropEffect(folderId, data)
  const dropped = effect === 'copy' ? readDrop(data) : []
  useExplorerUi.setState({ dragged: [], dropFolder: null })
  if (effect === 'move') return move(dragged, folderId)
  if (dropped.length === 0 || !hasFolder()) return
  const added = await store().importEntries(folderId, dropped)
  if (added.length > 0) select(added)
}

/** Does what was typed; returns what is wrong with it, or null. */
export async function finishEditing({ kind, id }: Editing, name: string): Promise<string | null> {
  if (kind === 'newFolder') return store().createFolder(id, name)
  if (kind === 'newFile') return store().createFile(id, name)
  const error = await store().renameEntry(id, name)
  if (!error) {
    const to = id.slice(0, id.lastIndexOf('/') + 1) + name.trim()
    updateRunConfigurations(id, to)
    select([to])
    focusRow(to)
  }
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
