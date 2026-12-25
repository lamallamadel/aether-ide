import { Bot, CornerDownLeft, Eye, EyeOff, FileCode, FolderOpen, Play, Puzzle, Search, Server, Settings, Terminal, Unplug, Bug } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileNode } from '../domain/fileNode'
import { useShallow } from 'zustand/react/shallow'
import { SETTINGS_CATEGORIES } from '../config/settingsCategories'
import { DEBUG_COMMANDS, keyLabel } from '../debug/debugActions'
import { useEditorStore } from '../state/editorStore'
import { useRunStore } from '../run/runStore'
import { launchConfig, launchWindQuick } from '../run/runEngine'

const MAX_FILES_SHOWN = 100

function getAllFiles(nodes: FileNode[], files: FileNode[] = []): FileNode[] {
  for (const node of nodes) {
    if (node.type === 'file') files.push(node)
    if (node.children) getAllFiles(node.children, files)
  }
  return files
}

export function CommandPalette() {
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    files,
    openFile,
    toggleSidebar,
    toggleAiPanel,
    sidebarVisible,
    aiPanelVisible,
    setGlobalSearchOpen,
    openSettings,
    setMissionControlOpen,
    setRemotePickerOpen,
    disconnectRemote,
    remoteConnection,
    setWslFolderPromptOpen,
    setSidebarView,
  } = useEditorStore(
    useShallow((s) => ({
      commandPaletteOpen: s.commandPaletteOpen,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      files: s.files,
      openFile: s.openFile,
      toggleSidebar: s.toggleSidebar,
      toggleAiPanel: s.toggleAiPanel,
      sidebarVisible: s.sidebarVisible,
      aiPanelVisible: s.aiPanelVisible,
      setGlobalSearchOpen: s.setGlobalSearchOpen,
      openSettings: s.openSettings,
      setMissionControlOpen: s.setMissionControlOpen,
      setRemotePickerOpen: s.setRemotePickerOpen,
      disconnectRemote: s.disconnectRemote,
      remoteConnection: s.remoteConnection,
      setWslFolderPromptOpen: s.setWslFolderPromptOpen,
      setSidebarView: s.setSidebarView,
    }))
  )
  const [search, setSearch] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const { configurations: runConfigs, toggleBottomPanel } = useRunStore(
    useShallow((s) => ({ configurations: s.configurations, toggleBottomPanel: s.toggleBottomPanel }))
  )
  const workspaceRootPath = useEditorStore((s) => s.workspaceRootPath)
  const workspaceHasWindToml = useEditorStore((s) => s.workspaceHasWindToml)

  const fileList = useMemo(() => getAllFiles(files), [files])
  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return fileList
    return fileList.filter((f) => f.name.toLowerCase().includes(q))
  }, [fileList, search])

  const systemCommands = useMemo(
    () => [
      {
        id: 'cmd-sidebar',
        name: sidebarVisible ? 'Hide Sidebar' : 'Show Sidebar',
        type: 'command' as const,
        icon: sidebarVisible ? <EyeOff size={14} /> : <Eye size={14} />,
        action: () => toggleSidebar(),
      },
      {
        id: 'cmd-ai',
        name: aiPanelVisible ? 'Close AI Assistant' : 'Open AI Assistant',
        type: 'command' as const,
        icon: <Bot size={14} />,
        action: () => toggleAiPanel(),
      },
      {
        id: 'cmd-back',
        name: 'Go Back',
        type: 'command' as const,
        icon: <FileCode size={14} />,
        action: () => useEditorStore.getState().goBack(),
      },
      {
        id: 'cmd-forward',
        name: 'Go Forward',
        type: 'command' as const,
        icon: <FileCode size={14} />,
        action: () => useEditorStore.getState().goForward(),
      },
      {
        id: 'cmd-definition',
        name: 'Go to Definition',
        type: 'command' as const,
        icon: <FileCode size={14} />,
        action: () => useEditorStore.getState().executeEditorCommand('goToDefinition'),
      },
      {
        id: 'cmd-format',
        name: 'Format Document',
        type: 'command' as const,
        icon: <FileCode size={14} />,
        action: () => useEditorStore.getState().executeEditorCommand('formatDocument'),
      },
      {
        id: 'cmd-search',
        name: 'Global Search',
        type: 'command' as const,
        icon: <Search size={14} />,
        action: () => setGlobalSearchOpen(true),
      },
      {
        id: 'cmd-mission',
        name: 'Mission Control',
        type: 'command' as const,
        icon: <Terminal size={14} />,
        action: () => setMissionControlOpen(true),
      },
      {
        id: 'cmd-settings',
        name: 'Open Settings',
        type: 'command' as const,
        icon: <Settings size={14} />,
        action: () => openSettings({ open: true }),
      },
      ...SETTINGS_CATEGORIES.map((category) => ({
        id: `cmd-settings-${category.id}`,
        name: `Preferences: ${category.label}`,
        type: 'command' as const,
        icon: <Settings size={14} />,
        action: () => openSettings({ open: true, category: category.id }),
      })),
      {
        id: 'cmd-extensions',
        name: 'Extensions: Show Installed Extensions',
        type: 'command' as const,
        icon: <Puzzle size={14} />,
        action: () => setSidebarView('extensions'),
      },
      {
        id: 'cmd-remote-connect',
        name: 'Remote: Connect to WSL...',
        type: 'command' as const,
        icon: <Server size={14} />,
        action: () => setRemotePickerOpen(true),
      },
      ...(remoteConnection?.status === 'connected'
        ? [
            {
              id: 'cmd-remote-open-folder',
              name: 'Remote: Open Folder in WSL...',
              type: 'command' as const,
              icon: <FolderOpen size={14} />,
              action: () => setWslFolderPromptOpen(true),
            },
            {
              id: 'cmd-remote-disconnect',
              name: 'Remote: Close Remote Connection',
              type: 'command' as const,
              icon: <Unplug size={14} />,
              action: () => disconnectRemote(),
            },
          ]
        : []),
      ...DEBUG_COMMANDS.map((c) => ({
        id: `cmd-${c.id}`,
        name: `Debug: ${c.label} (${keyLabel(c)})`,
        type: 'command' as const,
        icon: <Bug size={14} />,
        action: c.run,
      })),
      {
        id: 'cmd-run-sidebar',
        name: 'Run: Show Run Configurations',
        type: 'command' as const,
        icon: <Play size={14} />,
        action: () => setSidebarView('run'),
      },
      {
        id: 'cmd-run-panel',
        name: 'Run: Toggle Run Panel',
        type: 'command' as const,
        icon: <Terminal size={14} />,
        action: () => toggleBottomPanel(),
      },
      ...(workspaceHasWindToml
        ? (
            [
              ['cmd-wind-build', 'Wind: build', 'build'],
              ['cmd-wind-run', 'Wind: run', 'run'],
              ['cmd-wind-check', 'Wind: check', 'check'],
              ['cmd-wind-test', 'Wind: test', 'test'],
            ] as const
          ).map(([id, name, cmd]) => ({
            id,
            name,
            type: 'command' as const,
            icon: <Play size={14} />,
            action: () => void launchWindQuick(cmd),
          }))
        : []),
      ...runConfigs.map((config) => ({
        id: `cmd-run-${config.id}`,
        name: `Run: ${config.name}`,
        type: 'command' as const,
        icon: <Play size={14} />,
        action: () => void launchConfig(config, workspaceRootPath),
      })),
    ],
    [aiPanelVisible, disconnectRemote, openSettings, setSidebarView, setWslFolderPromptOpen, remoteConnection?.status, setGlobalSearchOpen, setMissionControlOpen, setRemotePickerOpen, sidebarVisible, toggleAiPanel, toggleSidebar, runConfigs, toggleBottomPanel, workspaceRootPath, workspaceHasWindToml]
  )

  const filteredCommands = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return systemCommands
    return systemCommands.filter((c) => c.name.toLowerCase().includes(q))
  }, [search, systemCommands])

  const combinedResults = useMemo(() => [...filteredCommands, ...filteredFiles.slice(0, MAX_FILES_SHOWN)], [filteredCommands, filteredFiles])

  useEffect(() => {
    if (commandPaletteOpen) {
      setSelectedIndex(0)
      const t = window.setTimeout(() => inputRef.current?.focus(), 50)
      return () => window.clearTimeout(t)
    }
    setSearch('')
  }, [commandPaletteOpen])

  useEffect(() => {
    if (selectedIndex >= combinedResults.length) setSelectedIndex(0)
  }, [combinedResults.length, selectedIndex])

  const handleSelect = (item: (typeof combinedResults)[number]) => {
    if ('type' in item && item.type === 'command') {
      item.action()
    } else {
      openFile(item.id)
    }
    setCommandPaletteOpen(false)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (combinedResults.length === 0) return
      setSelectedIndex((prev) => (prev + 1) % combinedResults.length)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (combinedResults.length === 0) return
      setSelectedIndex((prev) => (prev - 1 + combinedResults.length) % combinedResults.length)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const item = combinedResults[selectedIndex]
      if (item) handleSelect(item)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setCommandPaletteOpen(false)
    }
  }

  if (!commandPaletteOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] bg-black/60 backdrop-blur-sm"
      onClick={() => setCommandPaletteOpen(false)}
    >
      <div
        className="w-[600px] bg-[#1a1a1a] rounded-xl shadow-2xl border border-white/10 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 py-3 border-b border-white/5">
          <Search size={18} className="text-gray-500 mr-3" />
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent text-white text-lg placeholder-gray-600 focus:outline-none"
            placeholder="Type a command or file name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div className="text-[10px] bg-white/5 px-1.5 py-0.5 rounded border border-white/10 text-gray-500 font-mono">
            ESC
          </div>
        </div>
        <div className="max-h-[400px] overflow-y-auto py-2 custom-scrollbar">
          {combinedResults.length === 0 ? (
            <div className="px-4 py-8 text-center text-gray-500 text-sm">No results found</div>
          ) : (
            combinedResults.map((item, idx) => (
              <div
                key={item.id}
                onClick={() => handleSelect(item)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`
                  flex items-center px-4 py-2 cursor-pointer transition-colors
                  ${idx === selectedIndex ? 'text-white' : 'text-gray-400 hover:bg-white/5'}
                `}
                style={{ backgroundColor: idx === selectedIndex ? 'rgb(var(--color-primary-600) / 0.2)' : undefined }}
              >
                <div className="mr-3 opacity-60">
                  {'type' in item && item.type === 'command' ? item.icon : <FileCode size={14} />}
                </div>
                <div className="flex flex-col flex-1 overflow-hidden">
                  <span className="text-sm font-medium truncate">{'type' in item && item.type === 'command' ? item.name : item.name}</span>
                  {'type' in item && item.type === 'command' ? null : (
                    <span className="text-[10px] text-gray-600 truncate">{item.parentId}</span>
                  )}
                </div>
                {idx === selectedIndex && <CornerDownLeft size={12} style={{ color: 'rgb(var(--color-primary-400))' }} opacity={0.5} />}
              </div>
            ))
          )}
        </div>
        <div className="px-4 py-2 bg-[#151515] border-t border-white/5 flex justify-between items-center text-[10px] text-gray-600 uppercase tracking-widest font-bold">
          <span>{filteredCommands.length + filteredFiles.length} Results</span>
          <div className="flex gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
          </div>
        </div>
      </div>
    </div>
  )
}
