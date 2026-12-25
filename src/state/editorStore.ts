import { create } from 'zustand'
import type { FileNode } from '../domain/fileNode'
import { applyDiskChanges, filesToRead } from '../domain/diskChanges'
import { allNodes, copyName, countFiles, insertNode, isInside, moveNode, movedId, nameProblem, outermost } from '../domain/fileTree'
import { movedLine } from '../domain/movedLine'
import { keepBreakpoints, movedBreakpoints, storedBreakpoints, toggled, withCondition, type Breakpoints } from '../debug/breakpoints'
import { updatesAfterCopy, updatesAfterMove, type Move } from '../domain/references'
import { importEntry, type readDrop } from '../services/fileSystem/droppedEntries'
import { keepDisplay, storedDisplay } from './displaySettings'
import { clearEditorSessions, cursorIn, dropEditorSessions, flushPendingEdits, moveEditorSessions } from './editorSessions'
import { changeEntry, type EntryPlace } from '../services/fileSystem/workspaceEntries'
import { INITIAL_FILES } from '../domain/fileNode'
import type { ExtractedSymbol, SerializedTree } from '../services/syntax/syntaxTypes'
import type { PerfMetrics } from '../services/perf/perfMonitor'
import { readDirectoryRecursive, readTextNow, writeFileContent } from '../services/fileSystem/fileSystemAccess'
import type { AetherLspMode, LspDiagnostic } from '../lsp/server/aetherEmbeddedServer'
import type { RuntimeEnvironment, WorkspaceEnvironment, WorkspaceEnvironmentStatus, ResolvedEnvironment } from '../config/environment'
import { resolveEnvironment } from '../config/environment'
import { DEFAULT_SETTINGS_CATEGORY, isSettingsCategory, SETTINGS_CATEGORY_STORAGE_KEY, type SettingsCategory } from '../config/settingsCategories'
import {
  readWorkspaceOverridesFromRoot,
  readWorkspaceOverridesFromNativeRoot,
  writeWorkspaceProjectConfig,
  writeWorkspaceProjectConfigNative,
} from '../config/workspaceProjectConfig'
import { diskWork, watchDiskWork } from '../services/fileSystem/diskWork'
import { lookAtDisk } from '../services/fileSystem/readDisk'
import { nativeLoadWorkspace, nativeReadTextRelative, nativeWriteFileRelative, setRemoteFiles } from '../services/fileSystem/electronNativeWorkspace'
import type { WorkspaceProvider } from '../services/fileSystem/workspaceProvider'
import type { RemoteConnectionStatus } from '../types/aether-desktop'
import type { AetherProject, AetherSdk } from '../config/projectConfig'
import {
  readProjectConfig,
  writeProjectConfig,
  readProjectConfigFsa,
  writeProjectConfigFsa,
  createDefaultProject,
  detectProjectType,
  treeHasWindToml,
} from '../config/projectConfig'

let _connectionEpoch = 0

export type AiHealthStatus = 'full' | 'degraded' | 'offline' | 'loading'

export interface RemoteConnection {
  type: 'wsl'
  distro: string
  wslVersion: 1 | 2
  linuxRootPath: string
  status: RemoteConnectionStatus
  errorMessage?: string
}


/** Commands exécutables depuis le MenuBar vers CodeMirror */
export type EditorCommand = 'undo' | 'redo' | 'copy' | 'cut' | 'paste' | 'selectAll' | 'findInFile' | 'goToDefinition' | 'formatDocument'

/** Split éditeur : colonnes (côte à côte) ou lignes (empilé). */
export type EditorSplitMode = 'none' | 'columns' | 'rows'

/** Terminal : barre pleine largeur (historique) ou ancré sous la colonne éditeur. */
export type TerminalDockMode = 'workspace' | 'editor'

export type SidebarView = 'explorer' | 'extensions' | 'run'

export const SPECIAL_TAB_SETTINGS = '__settings__'
export const SPECIAL_TAB_EXT_DETAIL_PREFIX = '__ext_detail__:'
export const SPECIAL_TAB_RUN_CONFIG_PREFIX = '__run_config__:'
export const isSpecialTab = (id: string) =>
  id === SPECIAL_TAB_SETTINGS ||
  id.startsWith(SPECIAL_TAB_EXT_DETAIL_PREFIX) ||
  id.startsWith(SPECIAL_TAB_RUN_CONFIG_PREFIX)

export type LanguageServerState = {
  status: 'off' | 'starting' | 'running' | 'failed'
  /** Why it failed, or why it is being started again. */
  detail?: string
}

/** Kept on this machine and never read from a project, which could name any program. */
const AETHER_SERVER_PATH_STORAGE_KEY = 'aether-ide.aether-server-path'

const storedServerPath = (): string => {
  try {
    return window.localStorage.getItem(AETHER_SERVER_PATH_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Where the user was: a file, and the cursor in it. */
export type Place = { fileId: string; line: number; character: number }

const MAX_PLACES = 50

/** What belongs to one workspace: places to return to, and files read outside it. */
const NOWHERE_ELSE = { jumpsBack: [] as Place[], jumpsForward: [] as Place[], outsideFiles: {} as Record<string, FileNode> }

/** The place on screen, unless it is not a file, as the settings. */
const currentPlace = (state: EditorState): Place[] => {
  const fileId = state.activeFileId
  return fileId !== null && state.findNode(fileId)?.type === 'file' ? [{ fileId, ...cursorIn(fileId) }] : []
}

/** What a jump leaves behind. */
const leaving = (state: EditorState) => ({
  jumpsBack: [...state.jumpsBack, ...currentPlace(state)].slice(-MAX_PLACES),
  jumpsForward: [],
})

export interface EditorState {
  files: FileNode[]
  fileHandles: Record<string, FileSystemFileHandle>
  workspaceHandle: FileSystemDirectoryHandle | null
  /** Racine workspace absolue (Electron + IPC natif) ; exclusif avec un chargement FSA classique. */
  workspaceRootPath: string | null
  activeFileId: string | null
  openFiles: string[]
  sidebarVisible: boolean
  sidebarView: SidebarView
  aiPanelVisible: boolean
  commandPaletteOpen: boolean
  globalSearchOpen: boolean
  goToSymbolOpen: boolean
  /** Filtre symboles dans Go to Symbol : tout ou classes uniquement. */
  goToSymbolFilter: 'all' | 'class'
  settingsCategory: SettingsCategory
  missionControlOpen: boolean
  terminalPanelOpen: boolean
  terminalPanelHeight: number
  terminalSessionId: number
  terminalDock: TerminalDockMode
  editorSplit: EditorSplitMode
  /** Volet actif pour les commandes Edit et la barre de position. */
  activeEditorPane: 'primary' | 'secondary'
  /** Fraction [0.2–0.8] : largeur (columns) ou hauteur (rows) du volet primaire. */
  editorSplitRatio: number
  aiMode: 'cloud' | 'local'
  aiHealth: AiHealthStatus
  workspaceProblem: string | null
  storageQuotaExceeded: boolean
  perf: PerfMetrics
  worktreeChanges: Record<string, { fileId: string; originalContent: string; proposedContent: string }>
  /** Modified files, with the content they have on disk. */
  unsavedFiles: Record<string, string>
  /** Files that another program changed or deleted, and the user has to decide about; see `DiskState`. */
  diskVersions: Record<string, FileNode | null>
  /** Changes each time another workspace is loaded, so that editors start afresh. */
  workspaceEpoch: number
  editorFontSizePx: number
  editorWordWrap: boolean
  editorMinimap: boolean
  editorTheme: string
  editorFontFamily: string
  ideThemeColor: string
  lspMode: AetherLspMode
  externalLspEndpoint: string
  /** Path of `aether-lsp`; empty to search for it. */
  aetherServerPath: string
  languageServer: LanguageServerState
  /** Where the active editor must put its cursor, until it has done so. */
  revealTarget: { fileId: string; line: number; character: number } | null
  announcement: string
  runtimeEnvironment: RuntimeEnvironment
  workspaceEnvironment: WorkspaceEnvironment | null
  workspaceEnvironmentStatus: WorkspaceEnvironmentStatus
  resolvedEnvironment: ResolvedEnvironment
  activeWorkspaceId: string | null
  _untitledCounter: number
  syntaxTrees: Record<string, SerializedTree>
  symbolsByFile: Record<string, ExtractedSymbol[]>
  /** LSP diagnostics per file (errors, warnings). */
  diagnosticsByFile: Record<string, LspDiagnostic[]>

  /** Aether project settings loaded from .aetheride/project.json (null if not initialized). */
  projectSettings: AetherProject | null

  /** True when the workspace file tree contains `Wind.toml` (wind / aether-wind package). */
  workspaceHasWindToml: boolean

  /** Active remote connection (null = local). */
  remoteConnection: RemoteConnection | null
  /** Active workspace provider (null = FSA browser mode). */
  activeProvider: WorkspaceProvider | null
  /** Modal picker for remote connections. */
  remotePickerOpen: boolean
  /** Modal for opening a folder in WSL. */
  wslFolderPromptOpen: boolean

  toggleFolder: (folderId: string) => void
  openFile: (fileId: string) => void
  /** Opens a file and puts the cursor at a place in it, counted from 0. */
  openFileAt: (fileId: string, position: { line: number; character: number }) => void
  /** Opens a file that is not in the open folder, for reading only. */
  openOutsideFile: (path: string, position: { line: number; character: number }) => Promise<void>
  breakpoints: Breakpoints
  /** `line` is counted from 1. */
  toggleBreakpoint: (fileId: string, line: number) => void
  /** An empty condition: it stops every time. */
  setBreakpointCondition: (fileId: string, line: number, condition: string) => void
  jumpsBack: Place[]
  jumpsForward: Place[]
  /** Files outside the open folder, by absolute path. */
  outsideFiles: Record<string, FileNode>
  /** Reads the open ones again; returns those that changed. */
  syncOutsideFiles: () => Promise<string[]>
  goBack: () => void
  goForward: () => void
  revealDone: () => void
  /** Shows a short message in the menu bar. */
  announce: (message: string, durationMs?: number) => void
  closeFile: (fileId: string) => void
  /** Closes a file, after asking if it has unsaved changes. Returns false if the user kept it open. */
  requestCloseFile: (fileId: string) => boolean
  setActiveFile: (fileId: string) => void
  setFileContent: (fileId: string, content: string) => void
  setSyntaxForFile: (fileId: string, tree: SerializedTree, symbols: ExtractedSymbol[]) => void
  setSymbolsForFile: (fileId: string, symbols: ExtractedSymbol[]) => void
  setDiagnosticsForFile: (fileId: string, diagnostics: LspDiagnostic[]) => void
  toggleSidebar: () => void
  toggleAiPanel: () => void
  setCommandPaletteOpen: (open: boolean) => void
  setGlobalSearchOpen: (open: boolean) => void
  setGoToSymbolOpen: (open: boolean, filter?: 'all' | 'class') => void
  setEditorSplit: (mode: EditorSplitMode) => void
  setActiveEditorPane: (pane: 'primary' | 'secondary') => void
  setEditorSplitRatio: (ratio: number) => void
  setTerminalDock: (dock: TerminalDockMode) => void
  setSettingsCategory: (category: SettingsCategory) => void
  openSettings: (params?: { open?: boolean; category?: SettingsCategory }) => void
  setSidebarView: (view: SidebarView) => void
  openExtensionDetail: (extId: string) => void
  openRunConfigEditor: (configId: string) => void
  setMissionControlOpen: (open: boolean) => void
  setTerminalPanelOpen: (open: boolean) => void
  setTerminalPanelHeight: (height: number) => void
  toggleTerminalPanel: () => void
  newTerminal: () => void
  setAiMode: (mode: 'cloud' | 'local') => void
  setAiHealth: (status: AiHealthStatus) => void
  setWorkspaceProblem: (error: string | null) => void
  setStorageQuotaExceeded: (exceeded: boolean) => void
  setPerf: (metrics: PerfMetrics) => void
  getFileContent: (fileId: string) => string
  findNode: (id: string) => FileNode | null
  setEditorFontSizePx: (value: number) => void
  toggleEditorWordWrap: () => void
  toggleEditorMinimap: () => void
  setEditorTheme: (theme: string) => void
  setEditorFontFamily: (font: string) => void
  setIdeThemeColor: (color: string) => void
  setLspMode: (mode: AetherLspMode) => void
  setAetherServerPath: (path: string) => void
  setLanguageServer: (state: LanguageServerState) => void
  setExternalLspEndpoint: (endpoint: string) => void
  setRuntimeEnvironment: (env: RuntimeEnvironment) => void
  setWorkspaceEnvironment: (env: WorkspaceEnvironment | null, status?: WorkspaceEnvironmentStatus) => void
  setWorkspaceEnvironmentStatus: (status: WorkspaceEnvironmentStatus) => void
  resetWorkspaceEnvironment: () => void
  createUntitledFile: () => void
  upsertWorktreeChange: (change: { fileId: string; originalContent: string; proposedContent: string }) => void
  rejectWorktreeChange: (fileId: string) => void
  applyWorktreeChange: (fileId: string) => void
  clearWorktree: () => void
  loadProjectFromDirectory: (handle: FileSystemDirectoryHandle) => Promise<void>
  loadProjectFromNativePath: (absolutePath: string) => Promise<void>
  /** Returns false, and says why, if it was not saved. Never replaces a version of the disk that the user has not seen, unless `force`. */
  saveFileToDisk: (fileId: string, options?: { force?: boolean }) => Promise<boolean>
  /** Takes over what other programs did; returns the files that changed. Fails if the open folder cannot be read. */
  syncWithDisk: () => Promise<string[]>
  /** Drops the unsaved changes of a file in `diskVersions`. */
  takeDiskVersion: (fileId: string) => void
  /** Saves over the version of the disk. */
  keepMyVersion: (fileId: string) => Promise<boolean>
  saveFileAsInWorkspace: (fileId: string, targetPath: string) => Promise<{ ok: boolean; fileId?: string; error?: string }>
  hasFileHandle: (fileId: string) => boolean
  /** Each returns what went wrong, or null. */
  createFolder: (parentId: string, name: string) => Promise<string | null>
  /** The new file is opened. */
  createFile: (parentId: string, name: string) => Promise<string | null>
  renameEntry: (id: string, name: string) => Promise<string | null>
  /** Moves what it can, says what it could not, and returns what moved. */
  moveEntries: (ids: string[], folderId: string) => Promise<Move[]>
  /** Like `moveEntries`; a name that is taken gets `_copy`. */
  copyEntries: (ids: string[], folderId: string) => Promise<Move[]>
  /** Copies what another program dropped; returns the new entries. */
  importEntries: (folderId: string, dropped: ReturnType<typeof readDrop>) => Promise<string[]>
  /** Asks first. */
  deleteEntries: (ids: string[]) => Promise<string | null>
  /** Exécute une commande sur l'éditeur actif. Retourne false si aucune vue ou commande non dispo. */
  executeEditorCommand: (cmd: EditorCommand) => boolean
  /** Enregistré par CodeEditor au mount, null au unmount. */
  setEditorCommandRunner: (pane: 'primary' | 'secondary', runner: ((cmd: EditorCommand) => boolean) | null) => void
  editorCommandRunnerPrimary: ((cmd: EditorCommand) => boolean) | null
  editorCommandRunnerSecondary: ((cmd: EditorCommand) => boolean) | null
  /** Quick fix / gutter IA : contexte ou null si fermé. */
  aiQuickFixContext: { fileId: string; line: number; kind: 'warning' | 'suggestion' } | null
  setAiQuickFixContext: (ctx: EditorState['aiQuickFixContext']) => void

  setProjectSettings: (project: AetherProject | null) => void
  updateProjectSdk: (sdk: Partial<AetherSdk>) => void
  initProjectIfNeeded: () => Promise<void>

  setRemotePickerOpen: (open: boolean) => void
  setWslFolderPromptOpen: (open: boolean) => void
  setRemoteConnection: (conn: RemoteConnection | null) => void
  setRemoteStatus: (status: RemoteConnectionStatus, errorMessage?: string) => void
  setActiveProvider: (provider: WorkspaceProvider | null) => void
  connectToWsl: (distro: string, wslVersion: 1 | 2) => Promise<void>
  openWslFolder: (linuxPath: string) => Promise<void>
  disconnectRemote: () => void
}

/** `unsavedFiles` after `fileId` got `content`. */
const trackUnsaved = (state: EditorState, fileId: string, content: string): Record<string, string> => {
  const node = findNode(state.files, fileId)
  if (node?.type !== 'file') return state.unsavedFiles
  const onDisk = state.unsavedFiles[fileId] ?? node.content ?? ''
  if (content !== onDisk) return { ...state.unsavedFiles, [fileId]: onDisk }
  return without(state.unsavedFiles, fileId)
}

/** `unsavedFiles` after `written` reached the disk; the user may have typed more meanwhile. */
const trackSaved = (state: EditorState, fileId: string, written: string): Record<string, string> => {
  const current = findNode(state.files, fileId)?.content ?? ''
  if (current !== written) return { ...state.unsavedFiles, [fileId]: written }
  return without(state.unsavedFiles, fileId)
}

const without = <T>(files: Record<string, T>, fileId: string): Record<string, T> => {
  if (!(fileId in files)) return files
  const next = { ...files }
  delete next[fileId]
  return next
}

/** `state` after the user took what the disk holds of a file, or gave up one that was deleted. */
const withDiskVersion = (state: EditorState, fileId: string) => {
  const version = state.diskVersions[fileId]
  if (version === undefined) return {}
  const replace = (nodes: FileNode[]): FileNode[] =>
    nodes.flatMap((n) => {
      if (n.id !== fileId) return n.children && isInside(fileId, n.id === 'root' ? fileId : n.id) ? { ...n, children: replace(n.children) } : n
      return version ? { ...n, content: version.content, unavailable: version.unavailable } : []
    })
  return {
    files: replace(state.files),
    unsavedFiles: without(state.unsavedFiles, fileId),
    diskVersions: without(state.diskVersions, fileId),
  }
}

/** Loading another workspace drops the current files: ask first if some are not saved. */
const mayDropWorkspace = (get: () => EditorState): boolean => {
  flushPendingEdits()
  const names = Object.keys(get().unsavedFiles)
  if (names.length === 0) return true
  return window.confirm(`Unsaved changes will be lost:\n${names.slice(0, 10).join('\n')}\n\nContinue without saving?`)
}

/** Persistance asynchrone de `.aether/workspace.json` après mise à jour du store. */
const schedulePersistWorkspaceProjectConfig = (get: () => EditorState) => {
  queueMicrotask(() => {
    const { workspaceHandle, workspaceRootPath, workspaceEnvironment } = get()
    if (!workspaceEnvironment) return
    if (workspaceHandle) {
      void writeWorkspaceProjectConfig(workspaceHandle, workspaceEnvironment.overrides).catch((err) =>
        console.error('writeWorkspaceProjectConfig failed', err)
      )
    } else if (workspaceRootPath) {
      void writeWorkspaceProjectConfigNative(workspaceRootPath, workspaceEnvironment.overrides).catch((err) =>
        console.error('writeWorkspaceProjectConfigNative failed', err)
      )
    }
  })
}

export const findNode = (nodes: FileNode[], id: string): FileNode | null => {
  for (const node of nodes) {
    if (node.id === id) return node
    if (node.children) {
      const found = findNode(node.children, id)
      if (found) return found
    }
  }
  return null
}

export const toggleNode = (nodes: FileNode[], id: string): FileNode[] => {
  return nodes.map((node) => {
    if (node.id === id) return { ...node, isOpen: !node.isOpen }
    if (node.children) return { ...node, children: toggleNode(node.children, id) }
    return node
  })
}

export const updateFileContentInTree = (nodes: FileNode[], fileId: string, content: string): FileNode[] => {
  // What does not change keeps its identity, so that the explorer does not draw it again.
  let changed = false
  const next = nodes.map((node) => {
    if (node.id === fileId && node.type === 'file') {
      changed = true
      return { ...node, content }
    }
    if (!node.children) return node
    const children = updateFileContentInTree(node.children, fileId, content)
    if (children === node.children) return node
    changed = true
    return { ...node, children }
  })
  return changed ? next : nodes
}

export const insertFileIntoFolder = (nodes: FileNode[], folderId: string, file: FileNode): FileNode[] => {
  return nodes.map((node) => {
    if (node.id === folderId && node.type === 'folder') {
      const children = [...(node.children ?? []), file]
      return { ...node, isOpen: true, children }
    }
    if (node.children) return { ...node, children: insertFileIntoFolder(node.children, folderId, file) }
    return node
  })
}

/** Retire un fichier ou dossier de l’arbre (par id). */
export const removeFileNodeById = (nodes: FileNode[], id: string): FileNode[] => {
  return nodes
    .filter((n) => n.id !== id)
    .map((n) =>
      n.children?.length ? { ...n, children: removeFileNodeById(n.children, id) } : n
    )
}

/** Après Save As : l’onglet actif doit afficher le nouveau chemin, pas dupliquer l’entrée. */
const replaceOpenFilesAfterSaveAs = (openFiles: string[], fileId: string, normalized: string): string[] => {
  const mapped = openFiles.map((id) => (id === fileId ? normalized : id))
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of mapped) {
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  if (!openFiles.includes(fileId) && !result.includes(normalized)) result.push(normalized)
  return result
}

/** The new file is saved. An Untitled one is gone; any other source keeps its own changes. */
const unsavedAfterSaveAs = (state: EditorState, fileId: string, normalized: string): Record<string, string> => {
  const next = without(state.unsavedFiles, normalized)
  return fileId.startsWith('Untitled-') ? without(next, fileId) : next
}

const languageForName = (name: string): string | undefined => {
  const lower = name.toLowerCase()
  if (lower.endsWith('.tsx') || lower.endsWith('.ts')) return 'typescript'
  if (lower.endsWith('.jsx') || lower.endsWith('.js')) return 'javascript'
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.md')) return 'markdown'
  if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
  if (lower.endsWith('.aether')) return 'aether'
  return undefined
}

const upsertFileInWorkspaceTree = (nodes: FileNode[], filePath: string, content: string): FileNode[] => {
  const parts = filePath.split('/').filter(Boolean)
  if (parts.length === 0) return nodes
  const fileName = parts[parts.length - 1]
  const folders = parts.slice(0, -1)

  const upsertChildren = (
    children: FileNode[],
    remainingFolders: string[],
    parentId: string,
    prefix: string
  ): FileNode[] => {
    if (remainingFolders.length === 0) {
      const fileIndex = children.findIndex((n) => n.type === 'file' && n.id === filePath)
      if (fileIndex >= 0) {
        const nextChildren = [...children]
        nextChildren[fileIndex] = {
          ...nextChildren[fileIndex],
          name: fileName,
          content,
          language: languageForName(fileName),
        }
        return nextChildren
      }
      return [
        ...children,
        {
          id: filePath,
          name: fileName,
          type: 'file',
          parentId,
          language: languageForName(fileName),
          content,
        },
      ]
    }

    const folderName = remainingFolders[0]
    const folderId = prefix ? `${prefix}/${folderName}` : folderName
    const folderIndex = children.findIndex((n) => n.type === 'folder' && n.id === folderId)
    const nextChildren = [...children]
    const folderNode: FileNode =
      folderIndex >= 0
        ? nextChildren[folderIndex]
        : {
            id: folderId,
            name: folderName,
            type: 'folder',
            parentId,
            isOpen: true,
            children: [],
          }
    const updatedFolder: FileNode = {
      ...folderNode,
      isOpen: true,
      children: upsertChildren(folderNode.children ?? [], remainingFolders.slice(1), folderId, folderId),
    }

    if (folderIndex >= 0) nextChildren[folderIndex] = updatedFolder
    else nextChildren.push(updatedFolder)
    return nextChildren
  }

  return nodes.map((node) => {
    if (node.id !== 'root' || node.type !== 'folder') return node
    return {
      ...node,
      isOpen: true,
      children: upsertChildren(node.children ?? [], folders, 'root', ''),
    }
  })
}

/** Where the files of the open workspace are, or null for the built-in sample. */
const placeOf = (state: EditorState): EntryPlace | null => {
  if (state.workspaceRootPath) {
    return { rootPath: state.workspaceRootPath, distro: remoteDistro(state) }
  }
  return state.workspaceHandle ? { handle: state.workspaceHandle } : null
}

const remoteDistro = ({ remoteConnection: remote, workspaceRootPath }: EditorState) =>
  remote?.type === 'wsl' && remote.linuxRootPath === workspaceRootPath ? remote.distro : undefined

const NO_FOLDER = 'Open a folder first.'

/** The name as it will be on the disk, or why it cannot be used. */
const checkedName = (state: EditorState, text: string): { name: string } | { error: string } => {
  const name = text.trim()
  const error = nameProblem(name, window.aetherDesktop?.platform === 'win32' && !remoteDistro(state))
  return error ? { error } : { name }
}

/** `record` for the files that remain, under their new paths. */
const rekey = <T>(record: Record<string, T>, newId: (id: string) => string | null): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record).flatMap(([id, value]) => {
      const next = newId(id)
      return next === null ? [] : [[next, value]]
    })
  )

/** The text of a file by its full path, or null. */
const readOutside = (path: string): Promise<string | null> => {
  const slash = path.lastIndexOf('/')
  const folder = path.slice(0, slash)
  // `/` and `C:/` are folders, their names without the slash are not.
  const root = folder === '' || folder.endsWith(':') ? `${folder}/` : folder
  return nativeReadTextRelative(root, path.slice(slash + 1)).catch(() => null)
}

const placesAfter = (places: Place[], newId: (id: string) => string | null): Place[] =>
  places.flatMap((place) => {
    const fileId = newId(place.fileId)
    return fileId === null ? [] : [{ ...place, fileId }]
  })

/** All that the store keeps by file, after files moved or went away (null). */
const rekeyAll = (state: EditorState, newId: (id: string) => string | null) => {
  const worktreeChanges = rekey(state.worktreeChanges, newId)
  for (const [fileId, change] of Object.entries(worktreeChanges)) worktreeChanges[fileId] = { ...change, fileId }
  return {
    unsavedFiles: rekey(state.unsavedFiles, newId),
    diskVersions: rekey(state.diskVersions, newId),
    fileHandles: rekey(state.fileHandles, newId),
    syntaxTrees: rekey(state.syntaxTrees, newId),
    symbolsByFile: rekey(state.symbolsByFile, newId),
    diagnosticsByFile: rekey(state.diagnosticsByFile, newId),
    breakpoints: rekey(state.breakpoints, newId),
    worktreeChanges,
    openFiles: state.openFiles.flatMap((id) => newId(id) ?? []),
    jumpsBack: placesAfter(state.jumpsBack, newId),
    jumpsForward: placesAfter(state.jumpsForward, newId),
  }
}

const pathIn = (folderId: string, name: string) => (folderId === 'root' ? name : `${folderId}/${name}`)

type Get = () => EditorState
type Set = (change: (state: EditorState) => Partial<EditorState>) => void

/** Goes to the last of the places `from` that still exists; the present one is added to `to`. */
function travel(get: Get, set: Set, from: 'jumpsBack' | 'jumpsForward', to: 'jumpsBack' | 'jumpsForward', none: string) {
  flushPendingEdits()
  const state = get()
  const here = currentPlace(state)
  const isUseful = (place: Place) =>
    state.findNode(place.fileId)?.type === 'file' && !(here[0]?.fileId === place.fileId && here[0].line === place.line)
  const index = state[from].map(isUseful).lastIndexOf(true)
  if (index < 0) return state.announce(none)
  const place = state[from][index]
  const openFiles = state.openFiles.includes(place.fileId) ? state.openFiles : [...state.openFiles, place.fileId]
  set(() => ({
    [from]: state[from].slice(0, index),
    [to]: [...state[to], ...here],
    openFiles,
    activeFileId: place.fileId,
    revealTarget: place,
  }))
}

async function createEntry(get: Get, set: Set, type: 'file' | 'folder', parentId: string, text: string): Promise<string | null> {
  const before = get()
  const place = placeOf(before)
  if (!place) return NO_FOLDER
  const checked = checkedName(before, text)
  if ('error' in checked) return checked.error
  const { name } = checked
  const id = pathIn(parentId, name)
  // Also a file that is not saved yet, which the disk does not know.
  if (findNode(before.files, id)) return `"${name}" already exists.`
  const result = await changeEntry(place, { op: type === 'file' ? 'createFile' : 'createFolder', path: id })
  if (get().workspaceEpoch !== before.workspaceEpoch) return null
  if (!result.ok) return result.error
  const node: FileNode =
    type === 'file'
      ? { id, name, type, parentId, language: languageForName(name), content: '' }
      : { id, name, type, parentId, isOpen: true, children: [] }
  set((state) => {
    const files = insertNode(state.files, parentId, node)
    return {
      files,
      fileHandles: { ...state.fileHandles, ...result.fileHandles },
      workspaceHasWindToml: treeHasWindToml(files),
    }
  })
  if (type === 'file') get().openFile(id)
  return null
}

/** Gives a file or a folder the path `to`: another name, or another folder. */
async function relocate(get: Get, set: Set, id: string, to: string): Promise<string | null> {
  const before = get()
  const place = placeOf(before)
  if (!place) return NO_FOLDER
  if (to === id) return null
  const name = to.slice(to.lastIndexOf('/') + 1)
  // Also a file that is not saved yet, which the disk does not know.
  if (findNode(before.files, to) && to.toLowerCase() !== id.toLowerCase()) return `"${name}" already exists.`
  const result = await changeEntry(place, { op: 'rename', path: id, to })
  if (get().workspaceEpoch !== before.workspaceEpoch) return null
  // A new file that was never saved is only here: Save will write it at its new place.
  const onlyHere = !result.ok && result.reason === 'missing' && findNode(get().files, id)?.type === 'file'
  if (!result.ok && !onlyHere) return result.error

  const newId = (fileId: string) => movedId(fileId, id, to)
  flushPendingEdits()
  moveEditorSessions(newId)
  set((state) => {
    const node = findNode(state.files, id)
    if (!node) return state
    const moved = moveNode(node, id, to, languageForName)
    const files = insertNode(removeFileNodeById(state.files, id), moved.parentId ?? 'root', moved)
    const records = rekeyAll(state, newId)
    const copied = result.ok ? result.fileHandles : undefined
    if (copied) {
      for (const fileId of Object.keys(records.fileHandles)) {
        if (copied[fileId]) records.fileHandles[fileId] = copied[fileId]
      }
    }
    return {
      ...records,
      files,
      activeFileId: state.activeFileId && newId(state.activeFileId),
      workspaceHasWindToml: treeHasWindToml(files),
    }
  })
  return null
}

/**
 * Corrects the imports and paths that `moves` broke, or those of the copies. A file without unsaved changes is saved;
 * in the others, the new text waits with the rest. Returns what to tell the user.
 */
async function updateReferences(get: Get, moves: Move[], copied = false): Promise<string | null> {
  if (moves.length === 0) return null
  const entries = allNodes(get().files)
    .filter((n) => n.id !== 'root')
    .map(({ id, type, content, unavailable }) => ({ id, folder: type === 'folder', content: unavailable ? '' : (content ?? '') }))
  const { updates, broken } = (copied ? updatesAfterCopy : updatesAfterMove)(entries, moves)
  const epoch = get().workspaceEpoch
  const toSave = updates.filter(({ id }) => get().unsavedFiles[id] === undefined)
  for (const { id, content } of updates) get().setFileContent(id, content)
  for (const { id } of toSave) {
    if (get().workspaceEpoch !== epoch) return null
    await get().saveFileToDisk(id)
  }
  const unsaved = updates.filter(({ id }) => get().unsavedFiles[id] !== undefined).map(({ id }) => id)
  const notes = [
    updates.length > 0 && `Paths updated in ${updates.length} file${updates.length === 1 ? '' : 's'}.`,
    unsaved.length > 0 && `Not saved yet: ${unsaved.join(', ')}.`,
    broken.length > 0 && `To correct by hand: ${broken.join(', ')}.`,
  ].filter(Boolean)
  return notes.join(' ') || null
}

const TOO_MANY_FILES = 'This folder is too large: some files are missing here and in the search.'

let announcementTimer: number | undefined

export const useEditorStore = create<EditorState>((set, get) => ({
  files: INITIAL_FILES,
  fileHandles: {} as Record<string, FileSystemFileHandle>,
  workspaceHandle: null,
  workspaceRootPath: null,
  activeFileId: 'App.tsx',
  openFiles: ['App.tsx', 'main.tsx'],
  sidebarVisible: true,
  sidebarView: 'explorer' as SidebarView,
  aiPanelVisible: true,
  commandPaletteOpen: false,
  globalSearchOpen: false,
  goToSymbolOpen: false,
  goToSymbolFilter: 'all' as const,
  settingsCategory: (() => {
    if (typeof window === 'undefined') return DEFAULT_SETTINGS_CATEGORY
    const value = window.localStorage.getItem(SETTINGS_CATEGORY_STORAGE_KEY)
    return value && isSettingsCategory(value) ? value : DEFAULT_SETTINGS_CATEGORY
  })(),
  missionControlOpen: false,
  terminalPanelOpen: false,
  terminalPanelHeight: 200,
  terminalSessionId: 0,
  terminalDock: 'workspace' as TerminalDockMode,
  editorSplit: 'none' as EditorSplitMode,
  activeEditorPane: 'primary' as const,
  editorSplitRatio: 0.5,
  aiMode: 'cloud',
  aiHealth: 'loading',
  workspaceProblem: null,
  storageQuotaExceeded: false,
  perf: { longTaskCount: 0, longTaskMaxMs: 0, slowFrameCount: 0, slowFrameMaxMs: 0 },
  worktreeChanges: {},
  unsavedFiles: {},
  diskVersions: {},
  workspaceEpoch: 0,
  ...NOWHERE_ELSE,
  ...storedDisplay(),
  breakpoints: {},
  lspMode: 'embedded',
  externalLspEndpoint: '',
  aetherServerPath: storedServerPath(),
  languageServer: { status: 'off' },
  revealTarget: null,
  announcement: '',
  runtimeEnvironment: { mode: 'development', aiMode: 'cloud', lspMode: 'embedded', externalLspEndpoint: '' },
  workspaceEnvironment: null,
  workspaceEnvironmentStatus: 'not_loaded',
  resolvedEnvironment: {
    mode: 'development',
    aiMode: 'cloud',
    lspMode: 'embedded',
    externalLspEndpoint: '',
    sourceByField: { aiMode: 'runtime', lspMode: 'runtime', externalLspEndpoint: 'fallback' },
  },
  activeWorkspaceId: null,
  _untitledCounter: 1,
  syntaxTrees: {},
  symbolsByFile: {},
  diagnosticsByFile: {},

  projectSettings: null,
  workspaceHasWindToml: false,

  remoteConnection: null,
  activeProvider: null,
  remotePickerOpen: false,
  wslFolderPromptOpen: false,

  toggleFolder: (folderId) =>
    set((state) => ({
      files: toggleNode(state.files, folderId),
    })),

  openFile: (fileId) => {
    flushPendingEdits()
    set((state) => {
      const isAlreadyOpen = state.openFiles.includes(fileId)
      return {
        ...(fileId === state.activeFileId ? {} : leaving(state)),
        activeFileId: fileId,
        openFiles: isAlreadyOpen ? state.openFiles : [...state.openFiles, fileId],
      }
    })
  },

  openFileAt: (fileId, position) => {
    flushPendingEdits()
    const left = leaving(get())
    get().openFile(fileId)
    set({ ...left, revealTarget: { fileId, ...position } })
  },
  openOutsideFile: async (path, position) => {
    const { workspaceEpoch } = get()
    const content = await readOutside(path)
    if (get().workspaceEpoch !== workspaceEpoch) return
    if (content === null) return get().announce(`Cannot be read: ${path}`, 5000)
    const node: FileNode = { id: path, name: path.slice(path.lastIndexOf('/') + 1), type: 'file', content }
    set((state) => ({ outsideFiles: { ...state.outsideFiles, [path]: node } }))
    get().openFileAt(path, position)
  },
  syncOutsideFiles: async () => {
    const { workspaceEpoch, openFiles, outsideFiles } = get()
    const paths = openFiles.filter((id) => id in outsideFiles)
    const texts = await Promise.all(paths.map(readOutside))
    if (get().workspaceEpoch !== workspaceEpoch) return []
    const changed: Record<string, FileNode> = {}
    paths.forEach((path, i) => {
      const node = get().outsideFiles[path]
      const content = texts[i]
      // A file that is gone or out of reach stays as it is.
      if (content !== null && content !== node.content) changed[path] = { ...node, content }
    })
    const ids = Object.keys(changed)
    if (ids.length === 0) return []
    set((state) => ({ outsideFiles: { ...state.outsideFiles, ...changed } }))
    get().announce(`Reloaded from the disk: ${ids.join(', ')}`, 4000)
    return ids
  },
  toggleBreakpoint: (fileId, line) => {
    // The line that the user sees may be newer than the text of the store.
    flushPendingEdits()
    set((state) => ({ breakpoints: { ...state.breakpoints, [fileId]: toggled(state.breakpoints[fileId] ?? [], line) } }))
  },
  setBreakpointCondition: (fileId, line, condition) => {
    flushPendingEdits()
    set((state) => ({ breakpoints: { ...state.breakpoints, [fileId]: withCondition(state.breakpoints[fileId] ?? [], line, condition) } }))
  },
  goBack: () => travel(get, set, 'jumpsBack', 'jumpsForward', 'No earlier place'),
  goForward: () => travel(get, set, 'jumpsForward', 'jumpsBack', 'No later place'),
  revealDone: () => set({ revealTarget: null }),
  announce: (message, durationMs = 2000) => {
    window.clearTimeout(announcementTimer)
    set({ announcement: message })
    announcementTimer = window.setTimeout(() => set({ announcement: '' }), durationMs)
  },

  requestCloseFile: (fileId) => {
    flushPendingEdits()
    const onDisk = get().unsavedFiles[fileId]
    if (onDisk !== undefined) {
      if (!window.confirm(`${fileId} has unsaved changes.\n\nClose it without saving?`)) return false
      set((state) => ({
        files: updateFileContentInTree(state.files, fileId, onDisk),
        unsavedFiles: without(state.unsavedFiles, fileId),
      }))
    }
    get().closeFile(fileId)
    dropEditorSessions(fileId)
    return true
  },

  closeFile: (fileId) =>
    set((state) => {
      const newOpenFiles = state.openFiles.filter((id) => id !== fileId)
      let newActiveId = state.activeFileId
      if (state.activeFileId === fileId) {
        newActiveId = newOpenFiles.length > 0 ? newOpenFiles[newOpenFiles.length - 1] : null
      }
      return {
        ...withDiskVersion(state, fileId),
        openFiles: newOpenFiles,
        activeFileId: newActiveId,
      }
    }),

  setActiveFile: (fileId) => {
    flushPendingEdits()
    set((state) => (fileId === state.activeFileId ? {} : { ...leaving(state), activeFileId: fileId }))
  },
  setFileContent: (fileId, content) => {
    // Its text is not the content of the file: saving it would destroy the file.
    if (fileId in get().outsideFiles || findNode(get().files, fileId)?.unavailable) return
    set((state) => ({
      files: updateFileContentInTree(state.files, fileId, content),
      unsavedFiles: trackUnsaved(state, fileId, content),
    }))
  },
  setSyntaxForFile: (fileId, tree, symbols) => set((state) => ({ syntaxTrees: { ...state.syntaxTrees, [fileId]: tree }, symbolsByFile: { ...state.symbolsByFile, [fileId]: symbols } })),
  setSymbolsForFile: (fileId, symbols) => set((state) => ({ symbolsByFile: { ...state.symbolsByFile, [fileId]: symbols } })),
  setDiagnosticsForFile: (fileId, diagnostics) => set((state) => ({ diagnosticsByFile: { ...state.diagnosticsByFile, [fileId]: diagnostics } })),
  toggleSidebar: () => set((state) => ({ sidebarVisible: !state.sidebarVisible })),
  toggleAiPanel: () => set((state) => ({ aiPanelVisible: !state.aiPanelVisible })),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setGlobalSearchOpen: (open) => set({ globalSearchOpen: open }),
  setGoToSymbolOpen: (open, filter) =>
    set((state) => ({
      goToSymbolOpen: open,
      goToSymbolFilter: open ? (filter ?? 'all') : state.goToSymbolFilter,
    })),
  setEditorSplit: (mode) =>
    set(() => ({
      editorSplit: mode,
      ...(mode === 'none'
        ? { editorCommandRunnerSecondary: null, activeEditorPane: 'primary' as const }
        : {}),
    })),
  setActiveEditorPane: (pane) => set({ activeEditorPane: pane }),
  setEditorSplitRatio: (ratio) =>
    set({ editorSplitRatio: Math.min(0.85, Math.max(0.15, ratio)) }),
  setTerminalDock: (dock) => set({ terminalDock: dock }),
  setSettingsCategory: (category) => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SETTINGS_CATEGORY_STORAGE_KEY, category)
    }
    set({ settingsCategory: category })
  },
  openSettings: ({ open = true, category } = {}) => {
    if (category && typeof window !== 'undefined') {
      window.localStorage.setItem(SETTINGS_CATEGORY_STORAGE_KEY, category)
    }
    if (open) {
      set((state) => ({
        settingsCategory: category ?? state.settingsCategory,
        activeFileId: SPECIAL_TAB_SETTINGS,
        openFiles: state.openFiles.includes(SPECIAL_TAB_SETTINGS)
          ? state.openFiles
          : [...state.openFiles, SPECIAL_TAB_SETTINGS],
      }))
    } else {
      get().closeFile(SPECIAL_TAB_SETTINGS)
    }
  },
  setSidebarView: (view) => set({ sidebarView: view, sidebarVisible: true }),
  openExtensionDetail: (extId) => {
    const tabId = `${SPECIAL_TAB_EXT_DETAIL_PREFIX}${extId}`
    set((state) => ({
      activeFileId: tabId,
      openFiles: state.openFiles.includes(tabId) ? state.openFiles : [...state.openFiles, tabId],
    }))
  },
  openRunConfigEditor: (configId) => {
    const tabId = `${SPECIAL_TAB_RUN_CONFIG_PREFIX}${configId}`
    set((state) => ({
      activeFileId: tabId,
      openFiles: state.openFiles.includes(tabId) ? state.openFiles : [...state.openFiles, tabId],
    }))
  },
  setMissionControlOpen: (open) => set({ missionControlOpen: open }),
  setTerminalPanelOpen: (open) => set({ terminalPanelOpen: open }),
  setTerminalPanelHeight: (height) => set({ terminalPanelHeight: height }),
  toggleTerminalPanel: () => set((s) => ({ terminalPanelOpen: !s.terminalPanelOpen })),
  newTerminal: () => set((s) => ({ terminalPanelOpen: true, terminalSessionId: s.terminalSessionId + 1 })),
  setAiMode: (mode) =>
    set((state) => {
      const workspaceEnvironment = state.workspaceEnvironment
        ? { ...state.workspaceEnvironment, overrides: { ...state.workspaceEnvironment.overrides, aiMode: mode } }
        : null
      schedulePersistWorkspaceProjectConfig(get)
      return {
        aiMode: mode,
        workspaceEnvironment,
        resolvedEnvironment: resolveEnvironment(state.runtimeEnvironment, workspaceEnvironment),
      }
    }),
  setAiHealth: (status) => set({ aiHealth: status }),
  setWorkspaceProblem: (error) => set({ workspaceProblem: error }),
  setStorageQuotaExceeded: (exceeded) => set({ storageQuotaExceeded: exceeded }),
  setPerf: (metrics) => set({ perf: metrics }),

  setEditorFontSizePx: (value) => set({ editorFontSizePx: value }),
  toggleEditorWordWrap: () => set((state) => ({ editorWordWrap: !state.editorWordWrap })),
  toggleEditorMinimap: () => set((state) => ({ editorMinimap: !state.editorMinimap })),
  setEditorTheme: (theme) => set({ editorTheme: theme }),
  setEditorFontFamily: (font) => set({ editorFontFamily: font }),
  setIdeThemeColor: (color) => set({ ideThemeColor: color }),
  setAetherServerPath: (path) => {
    try {
      window.localStorage.setItem(AETHER_SERVER_PATH_STORAGE_KEY, path)
    } catch {
      // Without storage, the setting lasts until the window closes.
    }
    set({ aetherServerPath: path })
  },
  setLanguageServer: (languageServer) => set({ languageServer }),
  setLspMode: (mode) =>
    set((state) => {
      const workspaceEnvironment = state.workspaceEnvironment
        ? { ...state.workspaceEnvironment, overrides: { ...state.workspaceEnvironment.overrides, lspMode: mode } }
        : null
      schedulePersistWorkspaceProjectConfig(get)
      return {
        lspMode: mode,
        workspaceEnvironment,
        resolvedEnvironment: resolveEnvironment(state.runtimeEnvironment, workspaceEnvironment),
      }
    }),
  setExternalLspEndpoint: (endpoint) =>
    set((state) => {
      const workspaceEnvironment = state.workspaceEnvironment
        ? { ...state.workspaceEnvironment, overrides: { ...state.workspaceEnvironment.overrides, externalLspEndpoint: endpoint } }
        : null
      schedulePersistWorkspaceProjectConfig(get)
      return {
        externalLspEndpoint: endpoint,
        workspaceEnvironment,
        resolvedEnvironment: resolveEnvironment(state.runtimeEnvironment, workspaceEnvironment),
      }
    }),
  setRuntimeEnvironment: (env) =>
    set((state) => {
      const resolved = resolveEnvironment(env, state.workspaceEnvironment)
      return {
        runtimeEnvironment: env,
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
      }
    }),
  setWorkspaceEnvironment: (env, status = 'ready') =>
    set((state) => {
      const resolved = resolveEnvironment(state.runtimeEnvironment, env)
      schedulePersistWorkspaceProjectConfig(get)
      return {
        workspaceEnvironment: env,
        workspaceEnvironmentStatus: status,
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
      }
    }),
  setWorkspaceEnvironmentStatus: (status) => set({ workspaceEnvironmentStatus: status }),
  resetWorkspaceEnvironment: () =>
    set((state) => {
      const resolved = resolveEnvironment(state.runtimeEnvironment, null)
      const { workspaceHandle, workspaceRootPath } = state
      if (workspaceHandle) {
        queueMicrotask(() => {
          void writeWorkspaceProjectConfig(workspaceHandle, {}).catch((err) =>
            console.error('writeWorkspaceProjectConfig failed', err)
          )
        })
      } else if (workspaceRootPath) {
        queueMicrotask(() => {
          void writeWorkspaceProjectConfigNative(workspaceRootPath, {}).catch((err) =>
            console.error('writeWorkspaceProjectConfigNative failed', err)
          )
        })
      }
      return {
        workspaceEnvironment: null,
        workspaceEnvironmentStatus: state.activeWorkspaceId ? 'ready' : 'not_loaded',
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
      }
    }),

  createUntitledFile: () =>
    set((state) => {
      // A workspace may already hold an Untitled file, which must not be overwritten.
      let n = state._untitledCounter
      while (findNode(state.files, `Untitled-${n}.aether`)) n++
      const name = `Untitled-${n}.aether`
      // The id is the path under the root: that is where Save writes it.
      const inWorkspace = state.workspaceRootPath !== null || state.workspaceHandle !== null
      const folderId = !inWorkspace && findNode(state.files, 'src') ? 'src' : 'root'
      const file: FileNode = {
        id: name,
        name,
        type: 'file',
        language: 'aether',
        parentId: folderId,
        content: '',
      }
      const nextFiles = insertFileIntoFolder(state.files, folderId, file)
      return {
        files: nextFiles,
        activeFileId: file.id,
        openFiles: state.openFiles.includes(file.id) ? state.openFiles : [...state.openFiles, file.id],
        _untitledCounter: n + 1,
      }
    }),

  getFileContent: (fileId) => {
    return get().findNode(fileId)?.content || ''
  },

  findNode: (id) => findNode(get().files, id) ?? get().outsideFiles[id] ?? null,

  upsertWorktreeChange: (change) =>
    set((state) => ({
      worktreeChanges: { ...state.worktreeChanges, [change.fileId]: change },
    })),

  rejectWorktreeChange: (fileId) =>
    set((state) => {
      const next = { ...state.worktreeChanges }
      delete next[fileId]
      return { worktreeChanges: next }
    }),

  applyWorktreeChange: (fileId) =>
    set((state) => {
      const change = state.worktreeChanges[fileId]
      if (!change) return state
      const nextFiles = updateFileContentInTree(state.files, fileId, change.proposedContent)
      const nextChanges = { ...state.worktreeChanges }
      delete nextChanges[fileId]
      return {
        files: nextFiles,
        worktreeChanges: nextChanges,
        unsavedFiles: trackUnsaved(state, fileId, change.proposedContent),
      }
    }),

  clearWorktree: () => set({ worktreeChanges: {} }),

  loadProjectFromDirectory: async (handle) => {
    if (!mayDropWorkspace(get)) return
    set({ workspaceEnvironmentStatus: 'loading' })
    try {
      const { files: newFiles, fileHandles: handles, truncated } = await readDirectoryRecursive(handle)
      const firstFileId = (() => {
        const flat: FileNode[] = []
        const visit = (n: FileNode) => {
          if (n.type === 'file') flat.push(n)
          if (n.children) n.children.forEach(visit)
        }
        newFiles.forEach((root) => visit(root))
        return (flat.find((f) => !f.unavailable) ?? flat[0])?.id ?? null
      })()
      const workspaceId = handle.name || 'workspace'
      const overrides = await readWorkspaceOverridesFromRoot(handle)
      const workspaceEnvironment: WorkspaceEnvironment = {
        workspaceId,
        overrides,
      }
      const runtimeEnv = get().runtimeEnvironment
      const resolved = resolveEnvironment(runtimeEnv, workspaceEnvironment)
      clearEditorSessions()
      set({
        files: newFiles,
        unsavedFiles: {},
        diskVersions: {},
        workspaceEpoch: get().workspaceEpoch + 1, ...NOWHERE_ELSE,
        fileHandles: handles,
        workspaceHandle: handle,
        workspaceRootPath: null,
        openFiles: firstFileId ? [firstFileId] : [],
        activeFileId: firstFileId,
        activeWorkspaceId: workspaceId,
        worktreeChanges: {},
        syntaxTrees: {},
        symbolsByFile: {},
        diagnosticsByFile: {},
        workspaceEnvironment,
        workspaceEnvironmentStatus: 'ready',
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
        projectSettings: null,
        workspaceHasWindToml: treeHasWindToml(newFiles),
        workspaceProblem: truncated ? TOO_MANY_FILES : null,
      })
      const project = await readProjectConfigFsa(handle).catch(() => null)
      if (project) set({ projectSettings: project })
    } catch (err) {
      console.error('loadProjectFromDirectory failed', err)
      set({ workspaceProblem: err instanceof Error ? err.message : 'Failed to load project', workspaceEnvironmentStatus: 'degraded' })
    }
  },

  loadProjectFromNativePath: async (absolutePath) => {
    if (!mayDropWorkspace(get)) return
    set({ workspaceEnvironmentStatus: 'loading' })
    try {
      const { files: newFiles, rootPath, workspaceLabel, truncated } = await nativeLoadWorkspace(absolutePath)
      setRemoteFiles(null)
      const firstFileId = (() => {
        const flat: FileNode[] = []
        const visit = (n: FileNode) => {
          if (n.type === 'file') flat.push(n)
          if (n.children) n.children.forEach(visit)
        }
        newFiles.forEach((root) => visit(root))
        return (flat.find((f) => !f.unavailable) ?? flat[0])?.id ?? null
      })()
      const workspaceId = workspaceLabel
      const overrides = await readWorkspaceOverridesFromNativeRoot(rootPath)
      const workspaceEnvironment: WorkspaceEnvironment = {
        workspaceId,
        overrides,
      }
      const runtimeEnv = get().runtimeEnvironment
      const resolved = resolveEnvironment(runtimeEnv, workspaceEnvironment)
      clearEditorSessions()
      set({
        files: newFiles,
        unsavedFiles: {},
        diskVersions: {},
        workspaceEpoch: get().workspaceEpoch + 1, ...NOWHERE_ELSE,
        fileHandles: {},
        workspaceHandle: null,
        workspaceRootPath: rootPath,
        openFiles: firstFileId ? [firstFileId] : [],
        activeFileId: firstFileId,
        activeWorkspaceId: workspaceId,
        worktreeChanges: {},
        syntaxTrees: {},
        symbolsByFile: {},
        diagnosticsByFile: {},
        workspaceEnvironment,
        workspaceEnvironmentStatus: 'ready',
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
        projectSettings: null,
        workspaceHasWindToml: treeHasWindToml(newFiles),
        workspaceProblem: truncated ? TOO_MANY_FILES : null,
      })
      const project = await readProjectConfig(rootPath).catch(() => null)
      if (project) set({ projectSettings: project })
    } catch (err) {
      console.error('loadProjectFromNativePath failed', err)
      set({
        workspaceProblem: err instanceof Error ? err.message : 'Failed to load project',
        workspaceEnvironmentStatus: 'degraded',
      })
    }
  },

  saveFileToDisk: async (fileId, { force = false } = {}) => {
    flushPendingEdits()
    const before = get()
    const node = findNode(before.files, fileId)
    if (node?.unavailable) return false
    const { activeProvider: provider, workspaceRootPath: rootPath } = before
    const handle = before.fileHandles[fileId]
    if (!rootPath && !handle) return false
    const path = fileId.replaceAll('\\', '/')
    const readNow = () => {
      if (!rootPath) return readTextNow(handle)
      return provider ? provider.readFile(rootPath, path) : nativeReadTextRelative(rootPath, path)
    }
    const write = (content: string) => {
      if (!rootPath) return writeFileContent(handle, content)
      return provider ? provider.writeFile(rootPath, path, content) : nativeWriteFileRelative(rootPath, path, content)
    }
    try {
      if (!force) {
        const onDisk = await readNow()
        if (get().workspaceEpoch !== before.workspaceEpoch) return false
        const current = get().getFileContent(fileId)
        const known = get().unsavedFiles[fileId] ?? current
        if (typeof onDisk === 'string' && onDisk !== known && onDisk !== current) {
          if (!(fileId in get().unsavedFiles)) {
            // Nothing to save, only something to load.
            set((state) => ({ files: updateFileContentInTree(state.files, fileId, onDisk) }))
            return true
          }
          const version: FileNode = { id: fileId, name: fileId, type: 'file', ...node, content: onDisk, stamp: undefined }
          set((state) => ({ diskVersions: { ...state.diskVersions, [fileId]: version } }))
          get().announce(`Not saved: "${fileId}" was changed on the disk by another program.`, 6000)
          return false
        }
      }
      flushPendingEdits()
      const content = get().getFileContent(fileId)
      await diskWork(() => write(content))
      if (get().workspaceEpoch !== before.workspaceEpoch) return true
      set((state) => ({ unsavedFiles: trackSaved(state, fileId, content), diskVersions: without(state.diskVersions, fileId) }))
      return true
    } catch (err) {
      console.error('saveFileToDisk failed', err)
      get().announce(`"${fileId}" could not be saved: ${err instanceof Error ? err.message : String(err)}`, 6000)
      return false
    }
  },

  syncWithDisk: async () => {
    const before = get()
    const place = placeOf(before)
    const undisturbed = watchDiskWork()
    if (!place || !undisturbed) return []
    const disk = await lookAtDisk(place)
    const isCurrent = () => get().workspaceEpoch === before.workspaceEpoch && undisturbed()
    if (!disk || !isCurrent()) return []
    const wanted = filesToRead(get().files, disk.listing)
    const { nodes, fileHandles } = wanted.length > 0 ? await disk.read(wanted) : { nodes: [] }
    if (!isCurrent()) return []

    flushPendingEdits()
    const state = get()
    const { reloaded, removed, ...next } = applyDiskChanges(state, disk.listing, nodes)
    if (next.files === state.files) return []
    const gone = new Set(removed)
    set((now) => ({
      ...(removed.length > 0 ? rekeyAll(now, (id) => (gone.has(id) ? null : id)) : {}),
      ...next,
      ...(fileHandles ? { fileHandles: { ...rekey(now.fileHandles, (id) => (gone.has(id) ? null : id)), ...fileHandles } } : {}),
      workspaceHasWindToml: treeHasWindToml(next.files),
    }))
    const shown = reloaded.filter((id) => state.openFiles.includes(id))
    if (shown.length > 0) {
      const more = shown.length > 3 ? ` and ${shown.length - 3} more` : ''
      get().announce(`Reloaded from the disk: ${shown.slice(0, 3).join(', ')}${more}`, 4000)
    }
    return [...nodes.map((n) => n.id), ...removed]
  },

  takeDiskVersion: (fileId) => {
    flushPendingEdits()
    const version = get().diskVersions[fileId]
    if (version === undefined) return
    if (version === null) {
      get().closeFile(fileId)
      return
    }
    set((state) => ({ ...withDiskVersion(state, fileId) }))
  },

  keepMyVersion: (fileId) => get().saveFileToDisk(fileId, { force: true }),

  saveFileAsInWorkspace: async (fileId, targetPath) => {
    flushPendingEdits()
    const normalized = targetPath.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    if (!normalized || normalized.includes('..')) return { ok: false, error: 'Invalid path' }
    const segments = normalized.split('/').filter(Boolean)
    const name = segments[segments.length - 1]
    if (!name) return { ok: false, error: 'Invalid file name' }

    if (findNode(get().files, fileId)?.unavailable) return { ok: false, error: 'This file cannot be copied from here' }
    const content = get().getFileContent(fileId)
    const nativeRoot = get().workspaceRootPath
    if (nativeRoot) {
      try {
        await diskWork(() => nativeWriteFileRelative(nativeRoot, normalized, content))
        set((state) => {
          let files = upsertFileInWorkspaceTree(state.files, normalized, content)
          if (fileId !== normalized && fileId.startsWith('Untitled-')) {
            files = removeFileNodeById(files, fileId)
          }
          const openFiles = replaceOpenFilesAfterSaveAs(state.openFiles, fileId, normalized)
          let syntaxTrees = state.syntaxTrees
          let symbolsByFile = state.symbolsByFile
          let worktreeChanges = state.worktreeChanges
          let diagnosticsByFile = state.diagnosticsByFile
          if (fileId !== normalized) {
            if (state.syntaxTrees[fileId] !== undefined) {
              syntaxTrees = { ...state.syntaxTrees }
              syntaxTrees[normalized] = syntaxTrees[fileId]
              delete syntaxTrees[fileId]
            }
            if (state.symbolsByFile[fileId] !== undefined) {
              symbolsByFile = { ...state.symbolsByFile }
              symbolsByFile[normalized] = symbolsByFile[fileId]
              delete symbolsByFile[fileId]
            }
            if (state.diagnosticsByFile[fileId] !== undefined) {
              diagnosticsByFile = { ...state.diagnosticsByFile }
              diagnosticsByFile[normalized] = diagnosticsByFile[fileId]
              delete diagnosticsByFile[fileId]
            }
            if (state.worktreeChanges[fileId] !== undefined) {
              worktreeChanges = { ...state.worktreeChanges }
              const ch = worktreeChanges[fileId]
              delete worktreeChanges[fileId]
              worktreeChanges[normalized] = { ...ch, fileId: normalized }
            }
          }
          return {
            files,
            unsavedFiles: unsavedAfterSaveAs(state, fileId, normalized),
            diskVersions: without(state.diskVersions, normalized),
            activeFileId: normalized,
            openFiles,
            syntaxTrees,
            symbolsByFile,
            diagnosticsByFile,
            worktreeChanges,
          }
        })
        return { ok: true, fileId: normalized }
      } catch (err) {
        console.error('saveFileAsInWorkspace failed', err)
        return { ok: false, error: err instanceof Error ? err.message : 'Save As failed' }
      }
    }

    const workspaceHandle = get().workspaceHandle
    if (!workspaceHandle) return { ok: false, error: 'Open Folder first' }

    try {
      let directory = workspaceHandle
      for (const folder of segments.slice(0, -1)) {
        directory = await directory.getDirectoryHandle(folder, { create: true })
      }
      const fileHandle = await directory.getFileHandle(name, { create: true })
      await diskWork(() => writeFileContent(fileHandle, content))

      set((state) => {
        let files = upsertFileInWorkspaceTree(state.files, normalized, content)
        if (fileId !== normalized && fileId.startsWith('Untitled-')) {
          files = removeFileNodeById(files, fileId)
        }

        const openFiles = replaceOpenFilesAfterSaveAs(state.openFiles, fileId, normalized)

        let syntaxTrees = state.syntaxTrees
        let symbolsByFile = state.symbolsByFile
        let worktreeChanges = state.worktreeChanges
        let diagnosticsByFile = state.diagnosticsByFile
        if (fileId !== normalized) {
          if (state.syntaxTrees[fileId] !== undefined) {
            syntaxTrees = { ...state.syntaxTrees }
            syntaxTrees[normalized] = syntaxTrees[fileId]
            delete syntaxTrees[fileId]
          }
          if (state.symbolsByFile[fileId] !== undefined) {
            symbolsByFile = { ...state.symbolsByFile }
            symbolsByFile[normalized] = symbolsByFile[fileId]
            delete symbolsByFile[fileId]
          }
          if (state.diagnosticsByFile[fileId] !== undefined) {
            diagnosticsByFile = { ...state.diagnosticsByFile }
            diagnosticsByFile[normalized] = diagnosticsByFile[fileId]
            delete diagnosticsByFile[fileId]
          }
          if (state.worktreeChanges[fileId] !== undefined) {
            worktreeChanges = { ...state.worktreeChanges }
            const ch = worktreeChanges[fileId]
            delete worktreeChanges[fileId]
            worktreeChanges[normalized] = { ...ch, fileId: normalized }
          }
        }

        return {
          files,
          unsavedFiles: unsavedAfterSaveAs(state, fileId, normalized),
            diskVersions: without(state.diskVersions, normalized),
          fileHandles: { ...state.fileHandles, [normalized]: fileHandle },
          activeFileId: normalized,
          openFiles,
          syntaxTrees,
          symbolsByFile,
          diagnosticsByFile,
          worktreeChanges,
        }
      })
      return { ok: true, fileId: normalized }
    } catch (err) {
      console.error('saveFileAsInWorkspace failed', err)
      return { ok: false, error: err instanceof Error ? err.message : 'Save As failed' }
    }
  },

  hasFileHandle: (fileId) => {
    if (get().fileHandles[fileId]) return true
    if (get().workspaceRootPath) {
      const n = findNode(get().files, fileId)
      return n?.type === 'file'
    }
    return false
  },

  createFolder: (parentId, text) => createEntry(get, set, 'folder', parentId, text),
  createFile: (parentId, text) => createEntry(get, set, 'file', parentId, text),

  renameEntry: async (id, text) => {
    if (!placeOf(get()) || id === 'root') return NO_FOLDER
    const checked = checkedName(get(), text)
    if ('error' in checked) return checked.error
    const to = id.slice(0, id.lastIndexOf('/') + 1) + checked.name
    const error = await relocate(get, set, id, to)
    if (error || to === id) return error
    const note = await updateReferences(get, [{ from: id, to }])
    if (note) get().announce(note, 6000)
    return null
  },

  moveEntries: async (ids, folderId) => {
    if (!placeOf(get())) {
      get().announce(NO_FOLDER)
      return []
    }
    const epoch = get().workspaceEpoch
    const moved: Move[] = []
    const notes: string[] = []
    for (const from of outermost(ids)) {
      const to = pathIn(folderId, from.slice(from.lastIndexOf('/') + 1))
      if (to === from || !findNode(get().files, from)) continue
      const error = isInside(folderId, from) ? 'A folder cannot be moved into itself.' : await relocate(get, set, from, to)
      if (get().workspaceEpoch !== epoch) return []
      if (error) notes.push(error)
      else moved.push({ from, to })
    }
    const note = await updateReferences(get, moved)
    if (note) notes.push(note)
    if (notes.length > 0) get().announce(notes.join(' '), 6000)
    return moved
  },

  copyEntries: async (ids, folderId) => {
    flushPendingEdits()
    const { workspaceEpoch } = get()
    const place = placeOf(get())
    if (!place) {
      get().announce(NO_FOLDER)
      return []
    }
    const copies: Move[] = []
    const notes: string[] = []
    const unsaved: string[] = []
    for (const from of outermost(ids)) {
      const node = findNode(get().files, from)
      if (!node) continue
      let to = from
      let result: Awaited<ReturnType<typeof changeEntry>>
      let count = 0
      do {
        to = pathIn(folderId, copyName(node.name, node.type === 'folder', count++))
        // The disk may hold more than the explorer shows.
        result = findNode(get().files, to)
          ? { ok: false, reason: 'exists', error: `"${to}" already exists.` }
          : await changeEntry(place, { op: 'copy', path: from, to })
        if (get().workspaceEpoch !== workspaceEpoch) return []
      } while (!result.ok && result.reason === 'exists' && count < 1000)
      if (!result.ok) {
        notes.push(result.error)
        continue
      }
      const { node: copy, fileHandles } = result
      if (!copy) continue
      if (result.truncated) notes.push(`"${to}" holds too much to show everything.`)
      copies.push({ from, to })
      unsaved.push(...Object.keys(get().unsavedFiles).filter((f) => isInside(f, from)))
      set((state) => {
        const files = insertNode(state.files, folderId, copy)
        return { files, fileHandles: { ...state.fileHandles, ...fileHandles }, workspaceHasWindToml: treeHasWindToml(files) }
      })
    }
    if (unsaved.length > 0) notes.push(`Copied without the unsaved changes of ${unsaved.join(', ')}.`)
    const note = await updateReferences(get, copies, true)
    if (note) notes.push(note)
    if (notes.length > 0) get().announce(notes.join(' '), 6000)
    return copies
  },

  importEntries: async (folderId, dropped) => {
    const { workspaceEpoch } = get()
    const place = placeOf(get())
    if (!place) {
      get().announce(NO_FOLDER)
      return []
    }
    const added: string[] = []
    const notes: string[] = []
    get().announce(`Copying ${dropped.length === 1 ? `"${dropped[0].name}"` : `${dropped.length} items`}…`, 60_000)
    for (const entry of dropped) {
      const result = await importEntry(place, folderId === 'root' ? '' : folderId, entry)
      if (get().workspaceEpoch !== workspaceEpoch) return []
      if (!result.ok) {
        notes.push(result.error)
        continue
      }
      const { node } = result
      added.push(node.id)
      if (result.truncated) notes.push(`"${node.name}" holds too much to show everything.`)
      set((state) => {
        const files = insertNode(state.files, folderId, node)
        return {
          files,
          fileHandles: { ...state.fileHandles, ...result.fileHandles },
          workspaceHasWindToml: treeHasWindToml(files),
        }
      })
    }
    if (added.length > 0) notes.push(`${added.length} item${added.length === 1 ? '' : 's'} copied.`)
    get().announce(notes.join(' '), 6000)
    return added
  },

  deleteEntries: async (chosen) => {
    flushPendingEdits()
    const before = get()
    const place = placeOf(before)
    const nodes = outermost(chosen).flatMap((id) => findNode(before.files, id) ?? [])
    if (!place || nodes.length === 0) return NO_FOLDER

    const list = (ids: string[]) => ids.slice(0, 10).join('\n') + (ids.length > 10 ? `\n… and ${ids.length - 10} more` : '')
    const isGone = (fileId: string) => nodes.some(({ id }) => isInside(fileId, id))
    const unsaved = Object.keys(before.unsavedFiles).filter(isGone)
    const count = nodes.reduce((sum, node) => sum + countFiles(node), 0)
    const what = nodes.length === 1 ? `"${nodes[0].id}"` : `these ${nodes.length} items`
    const details = [
      nodes.length > 1 && list(nodes.map((n) => n.id)),
      nodes.some((n) => n.type === 'folder') &&
        `${nodes.length === 1 ? 'It holds' : 'They hold'} ${count} file${count === 1 ? '' : 's'} shown here, and maybe others that the explorer hides, such as node_modules or dist.`,
      unsaved.length > 0 && `Unsaved changes will be lost:\n${list(unsaved)}`,
    ].filter(Boolean)
    const ask = (question: string) => window.confirm([question, ...details].join('\n\n'))
    // Neither a browser nor WSL has a trash.
    let permanent = 'handle' in place || place.distro !== undefined
    if (!ask(permanent ? `Delete ${what} permanently? This cannot be undone.` : `Move ${what} to the trash?`)) return null

    const errors: string[] = []
    for (const { id } of nodes) {
      let result = await changeEntry(place, { op: 'delete', path: id, permanent })
      if (get().workspaceEpoch !== before.workspaceEpoch) return null
      if (!result.ok && result.reason === 'noTrash') {
        // Asked once: the answer holds for what is left.
        const rest = nodes.length === 1 ? what : 'What is left of them'
        if (!ask(`${rest} cannot be moved to the trash. Delete permanently? This cannot be undone.`)) break
        permanent = true
        result = await changeEntry(place, { op: 'delete', path: id, permanent })
        if (get().workspaceEpoch !== before.workspaceEpoch) return null
      }
      if (!result.ok && result.reason !== 'missing') {
        errors.push(result.error)
        continue
      }
      const gone = get().openFiles.filter((f) => isInside(f, id))
      set((state) => {
        const files = removeFileNodeById(state.files, id)
        const records = rekeyAll(state, (fileId) => (isInside(fileId, id) ? null : fileId))
        const active = state.activeFileId
        return {
          ...records,
          files,
          activeFileId: active && isInside(active, id) ? (records.openFiles.at(-1) ?? null) : active,
          workspaceHasWindToml: treeHasWindToml(files),
        }
      })
      gone.forEach(dropEditorSessions)
    }
    return errors.length > 0 ? errors.join(' ') : null
  },

  editorCommandRunnerPrimary: null as ((cmd: EditorCommand) => boolean) | null,
  editorCommandRunnerSecondary: null as ((cmd: EditorCommand) => boolean) | null,
  setEditorCommandRunner: (pane, runner) =>
    set(
      pane === 'primary'
        ? { editorCommandRunnerPrimary: runner }
        : { editorCommandRunnerSecondary: runner }
    ),
  executeEditorCommand: (cmd) => {
    const { activeEditorPane, editorCommandRunnerPrimary, editorCommandRunnerSecondary } = get()
    const runner =
      activeEditorPane === 'secondary' ? editorCommandRunnerSecondary : editorCommandRunnerPrimary
    return runner?.(cmd) ?? false
  },
  aiQuickFixContext: null,
  setAiQuickFixContext: (ctx) => set({ aiQuickFixContext: ctx }),

  setProjectSettings: (project) => {
    set({ projectSettings: project })
    if (project) {
      const { workspaceRootPath, workspaceHandle } = get()
      if (workspaceRootPath) {
        void writeProjectConfig(workspaceRootPath, project).catch((err) =>
          console.error('writeProjectConfig failed', err)
        )
      } else if (workspaceHandle) {
        void writeProjectConfigFsa(workspaceHandle, project).catch((err) =>
          console.error('writeProjectConfigFsa failed', err)
        )
      }
    }
  },

  updateProjectSdk: (sdkPatch) => {
    const current = get().projectSettings
    if (!current) return
    const updated: AetherProject = {
      ...current,
      sdk: { ...current.sdk, ...sdkPatch },
    }
    get().setProjectSettings(updated)
  },

  initProjectIfNeeded: async () => {
    const { workspaceRootPath, workspaceHandle, projectSettings, activeWorkspaceId } = get()
    if (projectSettings) return

    let project: AetherProject | null = null
    if (workspaceRootPath) {
      project = await readProjectConfig(workspaceRootPath)
      if (!project) {
        const type = await detectProjectType(workspaceRootPath).catch(() => 'generic' as const)
        project = createDefaultProject(activeWorkspaceId ?? 'workspace', type)
        await writeProjectConfig(workspaceRootPath, project).catch(() => {})
      }
    } else if (workspaceHandle) {
      project = await readProjectConfigFsa(workspaceHandle)
      if (!project) {
        project = createDefaultProject(activeWorkspaceId ?? 'workspace', 'generic')
        await writeProjectConfigFsa(workspaceHandle, project).catch(() => {})
      }
    }

    if (project) set({ projectSettings: project })
  },

  setRemotePickerOpen: (open) => set({ remotePickerOpen: open }),
  setWslFolderPromptOpen: (open) => set({ wslFolderPromptOpen: open }),

  setRemoteConnection: (conn) => set({ remoteConnection: conn }),

  setRemoteStatus: (status, errorMessage) =>
    set((state) => {
      if (!state.remoteConnection) return state
      return { remoteConnection: { ...state.remoteConnection, status, errorMessage } }
    }),

  setActiveProvider: (provider) => set({ activeProvider: provider }),

  connectToWsl: async (distro, wslVersion) => {
    const epoch = ++_connectionEpoch
    const { WslProvider } = await import('../services/fileSystem/workspaceProvider')
    const provider = new WslProvider(distro)
    set({
      remoteConnection: { type: 'wsl', distro, wslVersion, linuxRootPath: '', status: 'connecting' },
      activeProvider: provider,
    })
    try {
      const wsl = window.aetherDesktop?.wsl
      if (!wsl) throw new Error('WSL bridge unavailable')
      const check = await wsl.checkAvailable()
      if (!check.available) throw new Error('WSL is not available')
      if (_connectionEpoch !== epoch) return
      set({
        remoteConnection: { type: 'wsl', distro, wslVersion, linuxRootPath: '', status: 'connected' },
      })
    } catch (err) {
      if (_connectionEpoch !== epoch) return
      console.error('connectToWsl failed', err)
      set({
        remoteConnection: {
          type: 'wsl', distro, wslVersion, linuxRootPath: '',
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Connection failed',
        },
        activeProvider: null,
      })
    }
  },

  openWslFolder: async (linuxPath) => {
    const epoch = _connectionEpoch
    const provider = get().activeProvider
    const conn = get().remoteConnection
    if (!provider || conn?.type !== 'wsl' || conn.status !== 'connected') {
      console.error('openWslFolder: not connected to WSL')
      return
    }
    if (!mayDropWorkspace(get)) return
    try {
      const { files: newFiles, rootPath, workspaceLabel, truncated } = await provider.loadTree(linuxPath)
      if (_connectionEpoch !== epoch) return
      setRemoteFiles(provider)
      const firstFileId = (() => {
        const flat: FileNode[] = []
        const visit = (n: FileNode) => {
          if (n.type === 'file') flat.push(n)
          if (n.children) n.children.forEach(visit)
        }
        newFiles.forEach((root) => visit(root))
        return (flat.find((f) => !f.unavailable) ?? flat[0])?.id ?? null
      })()
      const workspaceId = workspaceLabel
      const runtimeEnv = get().runtimeEnvironment
      const workspaceEnvironment: WorkspaceEnvironment = { workspaceId, overrides: {} }
      const resolved = resolveEnvironment(runtimeEnv, workspaceEnvironment)
      clearEditorSessions()
      set({
        files: newFiles,
        unsavedFiles: {},
        diskVersions: {},
        workspaceEpoch: get().workspaceEpoch + 1, ...NOWHERE_ELSE,
        fileHandles: {},
        workspaceHandle: null,
        workspaceRootPath: rootPath,
        openFiles: firstFileId ? [firstFileId] : [],
        activeFileId: firstFileId,
        activeWorkspaceId: workspaceLabel,
        worktreeChanges: {},
        syntaxTrees: {},
        symbolsByFile: {},
        diagnosticsByFile: {},
        workspaceEnvironment,
        workspaceEnvironmentStatus: 'ready',
        aiMode: resolved.aiMode,
        lspMode: resolved.lspMode,
        externalLspEndpoint: resolved.externalLspEndpoint,
        resolvedEnvironment: resolved,
        remoteConnection: { ...conn, linuxRootPath: linuxPath },
        workspaceHasWindToml: treeHasWindToml(newFiles),
        workspaceProblem: truncated ? TOO_MANY_FILES : null,
        projectSettings: null,
      })
      const project = await readProjectConfig(rootPath).catch(() => null)
      if (project) set({ projectSettings: project })
    } catch (err) {
      if (_connectionEpoch !== epoch) return
      console.error('openWslFolder failed', err)
      set({
        remoteConnection: {
          ...conn,
          linuxRootPath: linuxPath,
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Failed to open folder',
        },
      })
    }
  },

  disconnectRemote: () => {
    if (!mayDropWorkspace(get)) return
    clearEditorSessions()
    ++_connectionEpoch
    const runtimeEnv = get().runtimeEnvironment
    const resolved = resolveEnvironment(runtimeEnv, null)
    setRemoteFiles(null)
    set({
      remoteConnection: null,
      activeProvider: null,
      files: INITIAL_FILES,
      unsavedFiles: {},
      diskVersions: {},
      workspaceEpoch: get().workspaceEpoch + 1, ...NOWHERE_ELSE,
      fileHandles: {},
      workspaceHandle: null,
      workspaceRootPath: null,
      openFiles: ['App.tsx', 'main.tsx'],
      activeFileId: 'App.tsx',
      activeWorkspaceId: null,
      worktreeChanges: {},
      syntaxTrees: {},
      symbolsByFile: {},
      diagnosticsByFile: {},
      terminalPanelOpen: false,
      remotePickerOpen: false,
      wslFolderPromptOpen: false,
      workspaceProblem: null,
      workspaceEnvironment: null,
      workspaceEnvironmentStatus: 'not_loaded',
      aiMode: resolved.aiMode,
      lspMode: resolved.lspMode,
      externalLspEndpoint: resolved.externalLspEndpoint,
      resolvedEnvironment: resolved,
      projectSettings: null,
      workspaceHasWindToml: false,
    })
  },
}))

useEditorStore.subscribe(keepDisplay)

/** Places follow their line when the text changes, whoever changes it. */
useEditorStore.subscribe((now, before) => {
  if (now.files === before.files && now.outsideFiles === before.outsideFiles) return
  const { jumpsBack, jumpsForward } = now
  const texts = new Map<string, [string, string]>()
  for (const { fileId } of [...jumpsBack, ...jumpsForward]) {
    if (texts.has(fileId)) continue
    const old = (findNode(before.files, fileId) ?? before.outsideFiles[fileId])?.content
    const text = now.getFileContent(fileId)
    texts.set(fileId, [old ?? text, text])
  }
  const follow = (places: Place[]) => {
    const moved = places.map((place) => {
      const [old, text] = texts.get(place.fileId)!
      const line = old === text ? place.line : movedLine(old, text, place.line)
      return line === place.line ? place : { ...place, line }
    })
    return moved.some((place, i) => place !== places[i]) ? moved : places
  }
  const next = { jumpsBack: follow(jumpsBack), jumpsForward: follow(jumpsForward) }
  if (next.jumpsBack !== jumpsBack || next.jumpsForward !== jumpsForward) useEditorStore.setState(next)
})

const folderKey = (state: EditorState) =>
  `${remoteDistro(state) ?? ''}:${state.workspaceRootPath ?? state.workspaceHandle?.name ?? ''}`

/** Breakpoints belong to a folder, and follow their line like the places above. */
useEditorStore.subscribe((now, before) => {
  if (now.workspaceEpoch !== before.workspaceEpoch) {
    useEditorStore.setState({ breakpoints: storedBreakpoints(folderKey(now)) })
    return
  }
  if (now.breakpoints !== before.breakpoints) keepBreakpoints(folderKey(now), now.breakpoints)
  if (now.files === before.files) return
  let changed: Breakpoints | null = null
  for (const [fileId, list] of Object.entries(now.breakpoints)) {
    const old = findNode(before.files, fileId)?.content
    const text = findNode(now.files, fileId)?.content
    if (old === undefined || text === undefined || old === text) continue
    const moved = movedBreakpoints(list, (line) => movedLine(old, text, line - 1) + 1)
    if (moved !== list) changed = { ...(changed ?? now.breakpoints), [fileId]: moved }
  }
  if (changed) useEditorStore.setState({ breakpoints: changed })
})
