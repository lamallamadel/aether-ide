import { Menu, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { SETTINGS_CATEGORIES } from '../config/settingsCategories'
import { DEBUG_COMMANDS, keyLabel } from '../debug/debugActions'
import { useEditorStore } from '../state/editorStore'
import { isSupported, pickDirectory } from '../services/fileSystem/fileSystemAccess'
import { getWorkspaceShellKind, pickNativeWorkspaceRootPath } from '../services/fileSystem/workspaceBackend'
import { useRunStore } from '../run/runStore'
import { launchSelected, stopInstance } from '../run/runEngine'

type MenuKey = 'File' | 'Edit' | 'Selection' | 'View' | 'Go' | 'Run' | 'Terminal' | 'Preferences' | 'Help'

type MenuItem =
  | { kind: 'action'; id: string; label: string; action: () => void; checked?: boolean }
  | { kind: 'separator'; id: string }

export function MenuBar() {
  const {
    activeFileId,
    setCommandPaletteOpen,
    setGlobalSearchOpen,
    setGoToSymbolOpen,
    openSettings,
    commandPaletteOpen,
    globalSearchOpen,
    missionControlOpen,
    setSidebarView,
    toggleSidebar,
    toggleAiPanel,
    createUntitledFile,
    requestCloseFile,
    editorFontSizePx,
    setEditorFontSizePx,
    editorWordWrap,
    toggleEditorWordWrap,
    editorMinimap,
    toggleEditorMinimap,
    executeEditorCommand,
    loadProjectFromDirectory,
    loadProjectFromNativePath,
    saveFileToDisk,
    saveFileAsInWorkspace,
    hasFileHandle,
    setEditorSplit,
    editorSplit,
    setTerminalDock,
    terminalDock,
    workspaceRootPath,
    setRemotePickerOpen,
    remoteConnection,
    setWslFolderPromptOpen,
  } = useEditorStore(
    useShallow((s) => ({
      activeFileId: s.activeFileId,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      setGlobalSearchOpen: s.setGlobalSearchOpen,
      setGoToSymbolOpen: s.setGoToSymbolOpen,
      openSettings: s.openSettings,
      commandPaletteOpen: s.commandPaletteOpen,
      globalSearchOpen: s.globalSearchOpen,
      missionControlOpen: s.missionControlOpen,
      setSidebarView: s.setSidebarView,
      toggleSidebar: s.toggleSidebar,
      toggleAiPanel: s.toggleAiPanel,
      createUntitledFile: s.createUntitledFile,
      requestCloseFile: s.requestCloseFile,
      editorFontSizePx: s.editorFontSizePx,
      setEditorFontSizePx: s.setEditorFontSizePx,
      editorWordWrap: s.editorWordWrap,
      toggleEditorWordWrap: s.toggleEditorWordWrap,
      editorMinimap: s.editorMinimap,
      toggleEditorMinimap: s.toggleEditorMinimap,
      executeEditorCommand: s.executeEditorCommand,
      loadProjectFromDirectory: s.loadProjectFromDirectory,
      loadProjectFromNativePath: s.loadProjectFromNativePath,
      saveFileToDisk: s.saveFileToDisk,
      saveFileAsInWorkspace: s.saveFileAsInWorkspace,
      hasFileHandle: s.hasFileHandle,
      setEditorSplit: s.setEditorSplit,
      editorSplit: s.editorSplit,
      setTerminalDock: s.setTerminalDock,
      terminalDock: s.terminalDock,
      workspaceRootPath: s.workspaceRootPath,
      setRemotePickerOpen: s.setRemotePickerOpen,
      remoteConnection: s.remoteConnection,
      setWslFolderPromptOpen: s.setWslFolderPromptOpen,
    }))
  )

  const { selectedConfigId, instances, toggleBottomPanel, configurations } = useRunStore(
    useShallow((s) => ({
      selectedConfigId: s.selectedConfigId,
      instances: s.instances,
      toggleBottomPanel: s.toggleBottomPanel,
      configurations: s.configurations,
    }))
  )

  const [activeMenu, setActiveMenu] = useState<MenuKey | null>(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const announcement = useEditorStore((s) => s.announcement)
  const announce = useEditorStore((s) => s.announce)
  const rootRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const menuButtonRefs = useRef<Record<MenuKey, HTMLButtonElement | null>>({
    File: null,
    Edit: null,
    Selection: null,
    View: null,
    Go: null,
    Run: null,
    Terminal: null,
    Preferences: null,
    Help: null,
  })

  const menus: Record<MenuKey, MenuItem[]> = useMemo(
    () => ({
      File: [
        { kind: 'action', id: 'file-new', label: 'New File', action: () => createUntitledFile() },
        { kind: 'action', id: 'file-open', label: 'Open File...', action: () => setCommandPaletteOpen(true) },
        {
          kind: 'action',
          id: 'file-folder',
          label: remoteConnection?.status === 'connected' ? `Open Folder in WSL (${remoteConnection.distro})...` : 'Open Folder...',
          action: async () => {
            if (remoteConnection?.status === 'connected' && remoteConnection.type === 'wsl') {
              setWslFolderPromptOpen(true)
              return
            }
            if (getWorkspaceShellKind() === 'electron') {
              const nativePath = await pickNativeWorkspaceRootPath()
              if (nativePath) {
                await loadProjectFromNativePath(nativePath)
                announce('Projet chargé (disque natif)')
                return
              }
            }
            if (!isSupported()) {
              announce('File System Access non supporté. Utilisez Chrome ou Edge.')
              return
            }
            const handle = await pickDirectory()
            if (handle) {
              await loadProjectFromDirectory(handle)
              announce('Projet chargé')
            }
          },
        },
        {
          kind: 'action',
          id: 'file-open-remote',
          label: 'Open Remote...',
          action: () => setRemotePickerOpen(true),
        },
        { kind: 'separator', id: 'file-sep-1' },
        {
          kind: 'action',
          id: 'file-save',
          label: 'Save',
          action: async () => {
            if (!activeFileId) {
              announce('No active file to save')
              return
            }
            if (hasFileHandle(activeFileId)) {
              const ok = await saveFileToDisk(activeFileId)
              // Otherwise the store said why.
              if (ok) announce(`Saved ${activeFileId}`)
            } else {
              announce('No workspace handle for this file. Use Save As in workspace.')
            }
          },
        },
        {
          kind: 'action',
          id: 'file-saveas',
          label: 'Save As...',
          action: () => {
            if (!activeFileId) {
              announce('No active file to save')
              return
            }
            const suggestion = activeFileId.includes('/') ? activeFileId : `src/${activeFileId}`
            const targetPath = window.prompt('Save As (workspace relative path)', suggestion)?.trim()
            if (!targetPath) {
              announce('Save As cancelled')
              return
            }
            void saveFileAsInWorkspace(activeFileId, targetPath).then((result) => {
              if (result.ok && result.fileId) announce(`Saved as ${result.fileId}`)
              else announce(result.error ?? 'Save As failed')
            })
          },
        },
        { kind: 'separator', id: 'file-sep-2' },
        {
          kind: 'action',
          id: 'file-close',
          label: 'Close Editor',
          action: () => {
             if (activeFileId) requestCloseFile(activeFileId)
          }
        },
        { kind: 'separator', id: 'file-sep-3' },
        { kind: 'action', id: 'file-exit', label: 'Exit', action: () => announce('Exit is not supported in the browser') },
      ],
      Edit: [
        { kind: 'action', id: 'edit-undo', label: 'Undo', action: () => executeEditorCommand('undo') || announce('Focus the editor first') },
        { kind: 'action', id: 'edit-redo', label: 'Redo', action: () => executeEditorCommand('redo') || announce('Focus the editor first') },
        { kind: 'separator', id: 'edit-sep-1' },
        { kind: 'action', id: 'edit-cut', label: 'Cut', action: () => executeEditorCommand('cut') || announce('Focus the editor first') },
        { kind: 'action', id: 'edit-copy', label: 'Copy', action: () => executeEditorCommand('copy') || announce('Focus the editor first') },
        { kind: 'action', id: 'edit-paste', label: 'Paste', action: () => executeEditorCommand('paste') || announce('Focus the editor first') },
        { kind: 'separator', id: 'edit-sep-2' },
        { kind: 'action', id: 'edit-find', label: 'Find', action: () => executeEditorCommand('findInFile') || setGlobalSearchOpen(true) },
        { kind: 'separator', id: 'edit-sep-3' },
        { kind: 'action', id: 'edit-format', label: 'Format Document', action: () => executeEditorCommand('formatDocument') || announce('Focus the editor first') },
      ],
      Selection: [
        { kind: 'action', id: 'sel-all', label: 'Select All', action: () => executeEditorCommand('selectAll') || announce('Focus the editor first') },
      ],
      View: [
        { kind: 'action', id: 'view-palette', label: 'Command Palette', action: () => setCommandPaletteOpen(true) },
        { kind: 'action', id: 'view-search', label: 'Global Search', action: () => setGlobalSearchOpen(true) },
        { kind: 'separator', id: 'view-sep-1' },
        { kind: 'action', id: 'view-zoom-in', label: 'Zoom In', action: () => setEditorFontSizePx(editorFontSizePx + 1) },
        { kind: 'action', id: 'view-zoom-out', label: 'Zoom Out', action: () => setEditorFontSizePx(Math.max(8, editorFontSizePx - 1)) },
        { kind: 'action', id: 'view-zoom-reset', label: 'Reset Zoom', action: () => setEditorFontSizePx(14) },
        { kind: 'separator', id: 'view-sep-2' },
        { kind: 'action', id: 'view-word-wrap', label: 'Toggle Word Wrap', action: () => toggleEditorWordWrap(), checked: editorWordWrap },
        { kind: 'action', id: 'view-minimap', label: 'Toggle Minimap', action: () => toggleEditorMinimap(), checked: editorMinimap },
        { kind: 'separator', id: 'view-sep-3' },
        { kind: 'action', id: 'view-split-right', label: 'Split Editor Right', action: () => setEditorSplit('columns') },
        { kind: 'action', id: 'view-split-down', label: 'Split Editor Down', action: () => setEditorSplit('rows') },
        {
          kind: 'action',
          id: 'view-split-join',
          label: 'Join Editor',
          action: () => setEditorSplit('none'),
          checked: editorSplit === 'none',
        },
        { kind: 'separator', id: 'view-sep-split' },
        { kind: 'action', id: 'view-sidebar', label: 'Toggle Sidebar', action: () => toggleSidebar() },
        { kind: 'action', id: 'view-ai', label: 'Toggle AI Panel', action: () => toggleAiPanel() },
        {
          kind: 'action',
          id: 'view-term-dock',
          label: terminalDock === 'editor' ? 'Terminal: dock to workspace bar' : 'Terminal: dock under editor',
          action: () => {
            setTerminalDock(terminalDock === 'editor' ? 'workspace' : 'editor')
            announce(terminalDock === 'editor' ? 'Terminal dock: workspace' : 'Terminal dock: under editor')
          },
        },
        { kind: 'action', id: 'view-settings', label: 'Open Settings', action: () => openSettings({ open: true }) },
      ],
      Go: [
        { kind: 'action', id: 'go-back', label: 'Back', action: () => useEditorStore.getState().goBack() },
        { kind: 'action', id: 'go-forward', label: 'Forward', action: () => useEditorStore.getState().goForward() },
        { kind: 'action', id: 'go-definition', label: 'Go to Definition', action: () => executeEditorCommand('goToDefinition') || announce('Focus the editor first') },
        { kind: 'action', id: 'go-file', label: 'Go to File...', action: () => setCommandPaletteOpen(true) },
        { kind: 'action', id: 'go-symbol', label: 'Go to Symbol...', action: () => setGoToSymbolOpen(true, 'all') },
        { kind: 'action', id: 'go-class', label: 'Go to Class...', action: () => setGoToSymbolOpen(true, 'class') },
      ],
      Run: [
        {
          kind: 'action',
          id: 'run-selected',
          label: selectedConfigId
            ? `Run ${configurations.find((c) => c.id === selectedConfigId)?.name ?? 'Selected'}`
            : 'Run Selected Configuration',
          action: () => {
            if (!selectedConfigId) { announce('No configuration selected'); return }
            void launchSelected()
          },
        },
        {
          kind: 'action',
          id: 'run-stop',
          label: 'Stop Running Process',
          action: () => {
            const running = Object.values(instances).find(
              (i) => i.configId === selectedConfigId && (i.state === 'running' || i.state === 'starting')
            )
            if (running) stopInstance(running.id)
            else announce('No active process to stop')
          },
        },
        { kind: 'separator', id: 'run-sep-debug' },
        ...DEBUG_COMMANDS.map((c) => ({ kind: 'action' as const, id: c.id, label: `${c.label} (${keyLabel(c)})`, action: c.run })),
        { kind: 'separator', id: 'run-sep-1' },
        { kind: 'action', id: 'run-show-sidebar', label: 'Show Run Sidebar', action: () => setSidebarView('run') },
        { kind: 'action', id: 'run-show-panel', label: 'Show Run Panel', action: () => toggleBottomPanel() },
        { kind: 'separator', id: 'run-sep-2' },
        {
          kind: 'action',
          id: 'run-npm-dev',
          label: 'Quick Run: npm run dev',
          action: () => {
            const desk = getWorkspaceShellKind() === 'electron'
            const root = workspaceRootPath
            if (!desk) { announce('Packaged npm run requires Electron'); return }
            if (!root) { announce('Open a workspace folder first'); return }
            const bridge = typeof window !== 'undefined' ? window.aetherDesktop : undefined
            if (bridge?.runNpmScript) {
              void bridge.runNpmScript(root, 'dev').then((r: { message?: string }) => announce(r?.message ?? 'Started'))
            } else {
              announce('Run bridge unavailable')
            }
          },
        },
      ],
      Terminal: [
        { kind: 'action', id: 'term-new', label: 'New Terminal', action: () => useEditorStore.getState().newTerminal() },
        { kind: 'action', id: 'term-toggle', label: 'Toggle Panel', action: () => toggleBottomPanel() },
      ],
      Preferences: [
        { kind: 'action', id: 'prefs-open', label: 'Open Settings', action: () => openSettings({ open: true }) },
        { kind: 'separator', id: 'prefs-sep-1' },
        ...SETTINGS_CATEGORIES.map((category) => ({
          kind: 'action' as const,
          id: `prefs-${category.id}`,
          label: category.label,
          action: () => openSettings({ open: true, category: category.id }),
        })),
        { kind: 'separator', id: 'prefs-sep-2' },
        { kind: 'action', id: 'prefs-ext-manager', label: 'Extension Manager', action: () => setSidebarView('extensions') },
      ],
      Help: [
        { kind: 'action', id: 'help-welcome', label: 'Welcome', action: () => announce('Welcome') },
        { kind: 'action', id: 'help-docs', label: 'Documentation', action: () => announce('See README.md') },
        { kind: 'action', id: 'help-about', label: 'About', action: () => openSettings({ open: true }) },
      ],
    }),
    [
      activeFileId,
      createUntitledFile,
      hasFileHandle,
      loadProjectFromDirectory,
      loadProjectFromNativePath,
      saveFileToDisk,
      saveFileAsInWorkspace,
      setCommandPaletteOpen,
      setGlobalSearchOpen,
      setGoToSymbolOpen,
      openSettings,
      toggleAiPanel,
      toggleSidebar,
      requestCloseFile,
      editorFontSizePx,
      setEditorFontSizePx,
      editorWordWrap,
      toggleEditorWordWrap,
      editorMinimap,
      toggleEditorMinimap,
      executeEditorCommand,
      announce,
      setEditorSplit,
      editorSplit,
      setTerminalDock,
      terminalDock,
      workspaceRootPath,
      remoteConnection,
      setWslFolderPromptOpen,
      setRemotePickerOpen,
      setSidebarView,
      selectedConfigId,
      instances,
      toggleBottomPanel,
      configurations,
    ]
  )

  useEffect(() => {
    const onAnyPointerDown = (event: MouseEvent | PointerEvent) => {
      const el = rootRef.current
      if (!el) return
      if (!el.contains(event.target as Node)) setActiveMenu(null)
    }
    document.addEventListener('pointerdown', onAnyPointerDown)
    document.addEventListener('mousedown', onAnyPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onAnyPointerDown)
      document.removeEventListener('mousedown', onAnyPointerDown)
    }
  }, [])

  useEffect(() => {
    if (!activeMenu) return
    const t = window.setTimeout(() => itemRefs.current[0]?.focus(), 0)
    return () => window.clearTimeout(t)
  }, [activeMenu])

  useEffect(() => {
    if (!activeMenu) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenuAndFocus(activeMenu)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeMenu])

  const closeAll = () => {
    setActiveMenu(null)
    setMobileOpen(false)
  }

  const closeMenuAndFocus = (key: MenuKey) => {
    setActiveMenu(null)
    window.setTimeout(() => menuButtonRefs.current[key]?.focus(), 0)
  }

  useEffect(() => {
    if (!activeMenu && !mobileOpen) return
    if (!commandPaletteOpen && !globalSearchOpen && !missionControlOpen) return
    closeAll()
  }, [activeMenu, commandPaletteOpen, globalSearchOpen, missionControlOpen, mobileOpen])

  const onMenuButtonKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, key: MenuKey) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      setActiveMenu((prev) => (prev === key ? null : key))
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveMenu(key)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      closeMenuAndFocus(key)
    }
  }

  const onMenuItemKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number, count: number) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (activeMenu) closeMenuAndFocus(activeMenu)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      itemRefs.current[(idx + 1) % count]?.focus()
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      itemRefs.current[(idx - 1 + count) % count]?.focus()
    }
  }

  const renderDropdown = (key: MenuKey) => {
    const items = menus[key]
    const actionable = items.filter((i) => i.kind === 'action') as Array<Extract<MenuItem, { kind: 'action' }>>
    itemRefs.current = []
    return (
      <div
        role="menu"
        aria-label={`${key} menu`}
        className="absolute top-full left-0 z-50 flex flex-col menu-dropdown menu-dropdown-in"
      >
        {items.map((it) => {
          if (it.kind === 'separator') {
            return <div key={it.id} className="my-1 h-px bg-white/10" />
          }

          const idx = actionable.findIndex((a) => a.id === it.id)
          return (
            <button
              key={it.id}
              type="button"
              tabIndex={0}
              role="menuitem"
              aria-checked={it.checked}
              ref={(el) => {
                itemRefs.current[idx] = el
              }}
              className="px-4 py-2 text-[12px] flex items-center justify-between text-left menu-item cursor-pointer group"
              onKeyDown={(e) => onMenuItemKeyDown(e, idx, actionable.length)}
              onClick={() => {
                it.action()
                closeAll()
              }}
            >
              <span>{it.label}</span>
              {it.checked !== undefined && (
                 <span className={`ml-3 ${it.checked ? 'text-primary-400 opacity-100' : 'opacity-0'}`}>✓</span>
              )}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className="menu-bar flex items-center px-2 select-none shrink-0 z-30 relative"
    >
      <div className="flex items-center gap-2 mr-2">
        <button
          type="button"
          className="sm:hidden p-1 rounded hover:bg-white/10 text-gray-300 menu-focus"
          aria-label="Open menu"
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
        >
          <Menu size={16} strokeWidth={1.5} />
        </button>
        <div className="mr-2 ml-1 font-bold text-sm tracking-tight flex items-center gap-2 menu-brand">
          <Sparkles size={14} strokeWidth={1.5} />
          Aether
        </div>
      </div>

      <nav aria-label="Top menu" className="hidden sm:flex text-[13px] h-full">
        {(Object.keys(menus) as MenuKey[]).map((key) => (
          <div key={key} className="relative h-full">
            <button
              type="button"
              tabIndex={0}
              ref={(el) => {
                menuButtonRefs.current[key] = el
              }}
              className={`px-3 h-full flex items-center cursor-pointer menu-button menu-focus ${activeMenu === key ? 'menu-button-active' : ''}`}
              aria-haspopup="menu"
              aria-expanded={activeMenu === key}
              onKeyDown={(e) => onMenuButtonKeyDown(e, key)}
              onClick={() => setActiveMenu((prev) => (prev === key ? null : key))}
              onMouseEnter={() => {
                if (activeMenu) setActiveMenu(key)
              }}
            >
              {key}
            </button>
            {activeMenu === key ? renderDropdown(key) : null}
          </div>
        ))}
      </nav>

      <div className="ml-auto text-[11px] text-gray-500 px-2" aria-live="polite">
        {announcement}
      </div>

      {mobileOpen ? (
        <div className="sm:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" onClick={closeAll}>
          <div
            className="absolute top-0 left-0 right-0 menu-bar p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-xs text-gray-400 font-bold uppercase tracking-widest mb-2">Menu</div>
            <div className="space-y-2">
              {(Object.keys(menus) as MenuKey[]).map((key) => (
                <details key={key} className="bg-white/5 rounded-[var(--menu-radius)] border border-white/10">
                  <summary className="cursor-pointer px-3 py-2 text-sm text-gray-200 menu-focus rounded-[var(--menu-radius)]">
                    {key}
                  </summary>
                  <div className="p-1">
                    {menus[key].map((it) => {
                      if (it.kind === 'separator') return <div key={it.id} className="my-1 h-px bg-white/10" />
                      return (
                        <button
                          key={it.id}
                          type="button"
                          tabIndex={0}
                          className="w-full text-left px-3 py-2 text-xs menu-item cursor-pointer flex justify-between items-center"
                          onClick={() => {
                            it.action()
                            closeAll()
                          }}
                        >
                          <span>{it.label}</span>
                          {it.checked !== undefined && it.checked && <span>✓</span>}
                        </button>
                      )
                    })}
                  </div>
                </details>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
