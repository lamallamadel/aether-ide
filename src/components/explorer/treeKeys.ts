import type { KeyboardEvent } from 'react'
import { useEditorStore } from '../../state/editorStore'
import { forgetClipboard, paste, removeEntries, select, selectRange, startRename, take, targetsOf, toggleSelected } from './explorerUi'

/** The keys of the explorer; `e.currentTarget` holds its rows. */
export function onTreeKeyDown(e: KeyboardEvent<HTMLElement>) {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-entry]')
  const id = row?.dataset.entry
  if (!row || !id || e.altKey) return
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-entry]')]
  const at = rows.indexOf(row)
  const node = useEditorStore.getState().findNode(id)
  const command = e.ctrlKey || e.metaKey

  const go = (to: number) => {
    const next = rows[Math.max(0, Math.min(to, rows.length - 1))]
    next.focus()
    if (e.shiftKey) selectRange(next.dataset.entry!)
    else if (!command) select([next.dataset.entry!])
  }

  if (e.key === 'ArrowDown') go(at + 1)
  else if (e.key === 'ArrowUp') go(at - 1)
  else if (e.key === 'Home') go(0)
  else if (e.key === 'End') go(rows.length - 1)
  else if (command) {
    const key = e.key.toLowerCase()
    if (key === 'x' || key === 'c') take(id, key === 'x')
    else if (key === 'v') void paste(id)
    else if (key === 'a') select(rows.map((r) => r.dataset.entry!).filter((r) => r !== 'root'))
    else if (key === ' ') toggleSelected(id)
    else return
  } else if (e.key === 'ArrowRight') {
    if (node?.type === 'folder' && !node.isOpen) useEditorStore.getState().toggleFolder(id)
    else if (node?.children?.length) go(at + 1)
  } else if (e.key === 'ArrowLeft') {
    if (node?.type === 'folder' && node.isOpen) useEditorStore.getState().toggleFolder(id)
    else if (node?.parentId) go(rows.findIndex((r) => r.dataset.entry === node.parentId))
  } else if (e.key === 'Enter') row.click()
  else if (e.key === 'F2') startRename(id)
  else if (e.key === 'Delete') void removeEntries(targetsOf(id))
  else if (e.key === 'Escape') {
    forgetClipboard()
    select([id])
  } else return
  e.preventDefault()
}
