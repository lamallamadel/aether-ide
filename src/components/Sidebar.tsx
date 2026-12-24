import { ChevronDown, ChevronRight, FileText, Code2, Braces, Box, Image as ImageIcon, ListTree, Sparkles, FilePlus, FolderPlus } from 'lucide-react'
import { memo, useEffect, type DragEvent, type MouseEvent } from 'react'
import type { FileNode, FileType } from '../domain/fileNode'
import { useEditorStore } from '../state/editorStore'
import { useShallow } from 'zustand/react/shallow'
import { ExtensionSidebar } from './extensions/ExtensionSidebar'
import { RunSidebar } from './run/RunSidebar'
import { ExplorerMenu } from './explorer/ExplorerMenu'
import { NameInput } from './explorer/NameInput'
import { dropEffect, dropInto, ENTRY_DRAG_TYPE, select, selectRange, startNew, targetsOf, toggleSelected, useExplorerUi } from './explorer/explorerUi'
import { onTreeKeyDown } from './explorer/treeKeys'

function FileIcon({ name, type, isActive }: { name: string; type: FileType; isActive: boolean }) {
  const iconColor = isActive ? 'rgb(var(--color-primary-400))' : undefined
  
  if (type === 'folder') {
      return <Box size={16} color={iconColor ?? 'rgb(96 165 250)'} strokeWidth={1.5} />
  }

  const lower = name.toLowerCase()
  if (lower.endsWith('.aether')) {
      return <Sparkles size={16} color={iconColor ?? 'rgb(192 132 252)'} strokeWidth={1.5} />
  }
  if (lower.endsWith('.tsx') || lower.endsWith('.ts')) {
      return <Code2 size={16} color={iconColor ?? 'rgb(34 211 238)'} strokeWidth={1.5} />
  }
  if (lower.endsWith('.json')) {
      return <Braces size={16} color={iconColor ?? 'rgb(250 204 21)'} strokeWidth={1.5} />
  }
  if (lower.endsWith('.md')) {
      return <FileText size={16} color={iconColor ?? 'rgb(167 139 250)'} strokeWidth={1.5} />
  }
  if (lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.svg')) {
      return <ImageIcon size={16} color={iconColor ?? 'rgb(244 114 182)'} strokeWidth={1.5} />
  }

  return <FileText size={16} color={iconColor ?? 'rgb(156 163 175)'} strokeWidth={1.5} />
}

/** Accepts what is dragged over the explorer, for the folder `folderId`. */
const dropTarget = (folderId: string) => ({
  onDragOver: (e: DragEvent) => {
    e.stopPropagation()
    const effect = dropEffect(folderId, e.dataTransfer)
    if (effect) {
      e.preventDefault()
      e.dataTransfer.dropEffect = effect
    }
    const dropFolder = effect ? folderId : null
    if (useExplorerUi.getState().dropFolder !== dropFolder) useExplorerUi.setState({ dropFolder })
  },
  onDrop: (e: DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    void dropInto(folderId, e.dataTransfer)
  },
})

const FileTreeItem = memo(function FileTreeItem({ node, level = 0 }: { node: FileNode; level?: number }) {
  const isActive = useEditorStore((s) => s.activeFileId === node.id)
  const editing = useExplorerUi((s) => (s.editing?.id === node.id ? s.editing.kind : null))
  const { toggleFolder, openFile } = useEditorStore.getState()

  const handleClick = (e: MouseEvent) => {
    e.stopPropagation()
    if (e.shiftKey) return selectRange(node.id)
    if (e.ctrlKey || e.metaKey) return toggleSelected(node.id)
    select([node.id])
    if (node.type === 'folder') {
      toggleFolder(node.id)
    } else {
      openFile(node.id)
    }
  }

  const handleContextMenu = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!useExplorerUi.getState().selected.has(node.id)) select([node.id])
    useExplorerUi.getState().setMenu({ id: node.id, x: e.clientX, y: e.clientY })
  }

  // On a file, what is dragged goes next to it.
  const dropId = node.type === 'folder' ? node.id : (node.parentId ?? 'root')
  const isSelected = useExplorerUi((s) => s.selected.has(node.id))
  const isCut = useExplorerUi((s) => s.clipboard.cut && s.clipboard.ids.includes(node.id))
  const isDropFolder = useExplorerUi((s) => s.dropFolder === node.id)
  const drag = {
    draggable: node.id !== 'root' && editing !== 'rename',
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(ENTRY_DRAG_TYPE, node.id)
      e.dataTransfer.effectAllowed = 'move'
      if (!useExplorerUi.getState().selected.has(node.id)) select([node.id])
      useExplorerUi.setState({ dragged: targetsOf(node.id) })
    },
    onDragEnd: () => useExplorerUi.setState({ dragged: [], dropFolder: null }),
    ...dropTarget(dropId),
  }

  // A closed folder opens when something is held over it.
  const opensSoon = isDropFolder && !node.isOpen
  useEffect(() => {
    if (!opensSoon) return
    const timer = window.setTimeout(() => toggleFolder(node.id), 700)
    return () => window.clearTimeout(timer)
  }, [opensSoon, node.id, toggleFolder])

  return (
    <div className="select-none">
        <div
          {...drag}
          onClick={handleClick}
          onContextMenu={handleContextMenu}
          tabIndex={isActive || node.id === 'root' ? 0 : -1}
          data-entry={node.id}
          role="treeitem"
          aria-level={level + 1}
          aria-selected={isSelected}
          aria-expanded={node.type === 'folder' ? !!node.isOpen : undefined}
          className={`
            flex items-center py-1 px-2 cursor-pointer text-sm transition-colors duration-100 hover:bg-[rgb(var(--color-primary-600)/0.1)]
            ${isCut ? 'opacity-50' : ''}
            ${isActive ? 'text-white' : 'text-gray-400 hover:text-gray-200'}
          `}
          style={{
            paddingLeft: `${level * 12 + 12}px`,
            backgroundColor: isSelected ? 'rgb(var(--color-primary-600) / 0.35)' : isActive ? 'rgb(var(--color-primary-600) / 0.2)' : undefined,
            boxShadow: isDropFolder ? 'inset 0 0 0 1px rgb(var(--color-primary-400))' : undefined,
            color: isActive ? 'rgb(var(--color-primary-100))' : undefined,
          }}
        >
        <span className="mr-1.5 opacity-70">
          {node.type === 'folder' && (node.isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
          {node.type === 'file' && <span className="w-3" />}
        </span>
        <span className="mr-2">
          <FileIcon name={node.name} type={node.type} isActive={isActive} />
        </span>
        {editing === 'rename' ? <NameInput kind="rename" id={node.id} initial={node.name} /> : <span className="truncate">{node.name}</span>}
      </div>
      {node.type === 'folder' && node.isOpen && node.children && (
        <div>
          {(editing === 'newFolder' || editing === 'newFile') && (
            <div className="flex items-start py-1 pr-2" style={{ paddingLeft: `${(level + 1) * 12 + 30}px` }}>
              <span className="mr-2 mt-0.5">
                <FileIcon name="" type={editing === 'newFile' ? 'file' : 'folder'} isActive={false} />
              </span>
              <NameInput key={editing} kind={editing} id={node.id} />
            </div>
          )}
          {node.children.map((child) => (
            <FileTreeItem key={child.id} node={child} level={level + 1} />
          ))}
        </div>
      )}
    </div>
  )
})

function OutlinePanel() {
  const { activeFileId, symbolsByFile, openFile } = useEditorStore(
    useShallow((s) => ({
      activeFileId: s.activeFileId,
      symbolsByFile: s.symbolsByFile,
      openFile: s.openFile,
    }))
  )
  const symbols = activeFileId ? symbolsByFile[activeFileId] ?? [] : []
  if (!activeFileId || symbols.length === 0) return null

  const sorted = [...symbols].filter((s) => s.name?.trim()).sort((a, b) => a.startIndex - b.startIndex)

  return (
    <div className="border-t border-white/5 flex flex-col min-h-0 max-h-[40%] shrink">
      <div className="h-8 flex items-center px-3 text-[10px] font-bold tracking-wider text-gray-500 uppercase border-b border-white/5 shrink-0">
        <ListTree size={12} className="mr-1.5 opacity-70" />
        Outline
      </div>
      <div className="overflow-y-auto py-1 custom-scrollbar text-xs">
        {sorted.map((s) => (
          <button
            key={`${s.kind}-${s.name}-${s.startIndex}`}
            type="button"
            className="w-full text-left px-3 py-1 text-gray-400 hover:text-white hover:bg-white/5 truncate"
            title={`${s.name} (${s.kind})`}
            onClick={() => {
              openFile(activeFileId)
              window.dispatchEvent(
                new CustomEvent('aether-goto-symbol', {
                  detail: { fileId: activeFileId, startIndex: s.startIndex },
                })
              )
            }}
          >
            <span className="text-gray-200">{s.name}</span>
            <span className="ml-2 text-[10px] text-gray-600">{s.kind}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function Sidebar() {
  const { files, sidebarVisible, sidebarView } = useEditorStore(useShallow((s) => ({ files: s.files, sidebarVisible: s.sidebarVisible, sidebarView: s.sidebarView })))
  if (!sidebarVisible) return null

  if (sidebarView === 'extensions') {
    return (
      <div className="w-64 h-full bg-[#111111] border-r border-white/5 flex flex-col shrink-0 min-h-0">
        <ExtensionSidebar />
      </div>
    )
  }

  if (sidebarView === 'run') {
    return (
      <div className="w-64 h-full bg-[#111111] border-r border-white/5 flex flex-col shrink-0 min-h-0">
        <RunSidebar />
      </div>
    )
  }

  return (
    <div className="w-64 h-full bg-[#111111] border-r border-white/5 flex flex-col shrink-0 min-h-0">
      <div className="h-9 flex items-center px-4 text-xs font-bold tracking-wider text-gray-500 uppercase border-b border-white/5 shrink-0">
        <span className="flex-1">Explorer</span>
        {([['newFile', 'New File', FilePlus], ['newFolder', 'New Folder', FolderPlus]] as const).map(([kind, label, Icon]) => (
          <button
            key={kind}
            type="button"
            className="p-1 rounded hover:bg-white/10 hover:text-gray-200"
            title={label}
            aria-label={label}
            onClick={() => startNew(kind, 'root')}
          >
            <Icon size={14} />
          </button>
        ))}
      </div>
      <div
        role="tree"
        aria-label="Files"
        aria-multiselectable
        className="flex-1 min-h-0 overflow-y-auto py-2 custom-scrollbar"
        onKeyDown={onTreeKeyDown}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) useExplorerUi.setState({ dropFolder: null })
        }}
        {...dropTarget('root')}
      >
        {files.map((node) => (
          <FileTreeItem key={node.id} node={node} />
        ))}
      </div>
      <OutlinePanel />
      <ExplorerMenu />
    </div>
  )
}
