import { useEffect, useLayoutEffect, useRef } from 'react'
import { useEditorStore } from '../../state/editorStore'
import { folderOf, paste, removeEntries, startNew, startRename, take, targetsOf, useExplorerUi } from './explorerUi'

/** The menu of a right click in the explorer. */
export function ExplorerMenu() {
  const menu = useExplorerUi((s) => s.menu)
  const setMenu = useExplorerUi((s) => s.setMenu)
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !menu) return
    // Keep it inside the window.
    el.style.left = `${Math.max(0, Math.min(menu.x, window.innerWidth - el.offsetWidth - 4))}px`
    el.style.top = `${Math.max(0, Math.min(menu.y, window.innerHeight - el.offsetHeight - 4))}px`
    el.querySelector('button')?.focus()
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(null)
    }
    const close = () => setMenu(null)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('blur', close)
    }
  }, [menu, setMenu])

  if (!menu) return null
  const node = useEditorStore.getState().findNode(menu.id)
  if (!node) return null
  const folderId = folderOf(node.id)
  const targets = targetsOf(node.id)
  const waiting = useExplorerUi.getState().clipboard.ids
  const items = [
    { label: 'New File…', keys: '', run: () => startNew('newFile', folderId) },
    { label: 'New Folder…', keys: '', run: () => startNew('newFolder', folderId) },
    ...(node.id === 'root'
      ? []
      : [
          ...(targets.length > 1 ? [] : [{ label: 'Rename…', keys: 'F2', run: () => startRename(node.id) }]),
          { label: targets.length > 1 ? `Cut ${targets.length} items` : 'Cut', keys: 'Ctrl+X', run: () => take(node.id, true) },
          { label: targets.length > 1 ? `Copy ${targets.length} items` : 'Copy', keys: 'Ctrl+C', run: () => take(node.id, false) },
          { label: targets.length > 1 ? `Delete ${targets.length} items` : 'Delete', keys: 'Del', run: () => void removeEntries(targets) },
        ]),
    ...(waiting.length === 0 ? [] : [{ label: 'Paste', keys: 'Ctrl+V', run: () => void paste(node.id) }]),
  ]

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${node.name}`}
      className="fixed z-50 min-w-44 py-1 bg-[#1a1a1a] border border-white/10 rounded-md shadow-2xl text-sm text-gray-300"
      onKeyDown={(e) => {
        const buttons = [...e.currentTarget.querySelectorAll('button')]
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
        if (e.key === 'Escape') setMenu(null)
        else if (e.key === 'ArrowDown') buttons[(at + 1) % buttons.length].focus()
        else if (e.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length].focus()
        else return
        e.preventDefault()
      }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className="w-full flex justify-between px-3 py-1 text-left hover:bg-white/10 focus:bg-white/10 outline-none"
          onClick={() => {
            setMenu(null)
            item.run()
          }}
        >
          <span>{item.label}</span>
          <span className="text-gray-600 text-xs self-center">{item.keys}</span>
        </button>
      ))}
    </div>
  )
}
