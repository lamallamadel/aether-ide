import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { INITIAL_FILES } from '../domain/fileNode'
import {
  findNode as findNodeUtil,
  toggleNode,
  updateFileContentInTree,
  insertFileIntoFolder,
  useEditorStore,
} from './editorStore'
import { SETTINGS_CATEGORY_STORAGE_KEY } from '../config/settingsCategories'

vi.mock('../config/workspaceProjectConfig', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/workspaceProjectConfig')>()
  return {
    ...actual,
    writeWorkspaceProjectConfig: vi.fn().mockResolvedValue(undefined),
  }
})

vi.mock('../services/fileSystem/electronNativeWorkspace', () => ({
  nativeLoadWorkspace: vi.fn(),
  nativeReadTextRelative: vi.fn(),
  nativeWriteFileRelative: vi.fn(),
  setRemoteFiles: vi.fn(),
}))

vi.mock('../services/fileSystem/fileSystemAccess', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/fileSystem/fileSystemAccess')>()
  const mockFiles: FileNode[] = [
    {
      id: 'root',
      name: 'test-project',
      type: 'folder',
      isOpen: true,
      children: [
        {
          id: 'src/newfile.ts',
          name: 'newfile.ts',
          type: 'file',
          language: 'typescript',
          parentId: 'src',
          content: 'export const x = 1',
        },
      ],
    },
  ]
  return {
    ...actual,
    readDirectoryRecursive: vi.fn().mockResolvedValue({
      files: mockFiles,
      fileHandles: { 'src/newfile.ts': {} as FileSystemFileHandle },
    }),
    writeFileContent: vi.fn().mockResolvedValue(undefined),
  }
})

beforeEach(() => {
  window.localStorage.removeItem(SETTINGS_CATEGORY_STORAGE_KEY)
  useEditorStore.setState({
    files: INITIAL_FILES,
    fileHandles: {},
    workspaceHandle: null,
    workspaceRootPath: null,
    unsavedFiles: {},
    activeFileId: 'App.tsx',
    openFiles: ['App.tsx', 'main.tsx'],
    sidebarVisible: true,
    aiPanelVisible: true,
    commandPaletteOpen: false,
    globalSearchOpen: false,
    goToSymbolOpen: false,
    goToSymbolFilter: 'all',
    settingsCategory: 'editor',
    sidebarView: 'explorer',
    missionControlOpen: false,
    terminalPanelOpen: false,
    terminalPanelHeight: 200,
    terminalDock: 'workspace',
    editorSplit: 'none',
    activeEditorPane: 'primary',
    editorSplitRatio: 0.5,
    aiMode: 'cloud',
    perf: { longTaskCount: 0, longTaskMaxMs: 0, slowFrameCount: 0, slowFrameMaxMs: 0 },
    worktreeChanges: {},
    editorFontSizePx: 14,
    editorWordWrap: false,
    editorMinimap: true,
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
    editorCommandRunnerPrimary: null,
    editorCommandRunnerSecondary: null,
    aiQuickFixContext: null,
  })
})

describe('editorStore', () => {
  it('openFile active et pas de doublon', () => {
    const { openFile } = useEditorStore.getState()
    openFile('main.tsx')
    openFile('main.tsx')
    const state = useEditorStore.getState()
    expect(state.activeFileId).toBe('main.tsx')
    expect(state.openFiles.filter((id) => id === 'main.tsx')).toHaveLength(1)
  })

  it('closeFile choisit le dernier onglet restant', () => {
    const { closeFile } = useEditorStore.getState()
    closeFile('App.tsx')
    const state = useEditorStore.getState()
    expect(state.openFiles).toEqual(['main.tsx'])
    expect(state.activeFileId).toBe('main.tsx')
  })

  it('toggleFolder inverse isOpen', () => {
    const { toggleFolder, findNode } = useEditorStore.getState()
    const before = findNode('utils')
    expect(before?.type).toBe('folder')
    toggleFolder('utils')
    const after = useEditorStore.getState().findNode('utils')
    expect(after?.isOpen).toBe(!before?.isOpen)
  })

  it('getFileContent retourne le contenu', () => {
    const { getFileContent } = useEditorStore.getState()
    expect(getFileContent('readme.md')).toContain('# Aether Code')
  })

  it('toggleTerminalPanel inverse terminalPanelOpen', () => {
    const { toggleTerminalPanel } = useEditorStore.getState()
    expect(useEditorStore.getState().terminalPanelOpen).toBe(false)
    toggleTerminalPanel()
    expect(useEditorStore.getState().terminalPanelOpen).toBe(true)
    toggleTerminalPanel()
    expect(useEditorStore.getState().terminalPanelOpen).toBe(false)
  })

  it('setTerminalPanelOpen et setTerminalPanelHeight', () => {
    const { setTerminalPanelOpen, setTerminalPanelHeight } = useEditorStore.getState()
    setTerminalPanelOpen(true)
    expect(useEditorStore.getState().terminalPanelOpen).toBe(true)
    setTerminalPanelHeight(300)
    expect(useEditorStore.getState().terminalPanelHeight).toBe(300)
  })

  it('hasFileHandle retourne false sans handle, true avec', () => {
    const { hasFileHandle } = useEditorStore.getState()
    expect(hasFileHandle('App.tsx')).toBe(false)
    useEditorStore.setState({
      fileHandles: { 'App.tsx': {} as FileSystemFileHandle },
    })
    expect(hasFileHandle('App.tsx')).toBe(true)
  })

  it('upsertWorktreeChange ajoute une modification', () => {
    const { upsertWorktreeChange } = useEditorStore.getState()
    upsertWorktreeChange({
      fileId: 'App.tsx',
      originalContent: 'hello',
      proposedContent: 'hi',
    })
    const state = useEditorStore.getState()
    expect(state.worktreeChanges['App.tsx']).toEqual({
      fileId: 'App.tsx',
      originalContent: 'hello',
      proposedContent: 'hi',
    })
  })

  it('rejectWorktreeChange retire une modification', () => {
    const { upsertWorktreeChange, rejectWorktreeChange } = useEditorStore.getState()
    upsertWorktreeChange({ fileId: 'App.tsx', originalContent: 'a', proposedContent: 'b' })
    rejectWorktreeChange('App.tsx')
    expect(useEditorStore.getState().worktreeChanges).toEqual({})
  })

  it('applyWorktreeChange applique le contenu et retire la modif', () => {
    const { upsertWorktreeChange, applyWorktreeChange, getFileContent } = useEditorStore.getState()
    upsertWorktreeChange({
      fileId: 'App.tsx',
      originalContent: 'Welcome to Aether Code',
      proposedContent: 'Bienvenue sur Aether Code',
    })
    applyWorktreeChange('App.tsx')
    expect(getFileContent('App.tsx')).toContain('Bienvenue')
    expect(useEditorStore.getState().worktreeChanges).toEqual({})
  })

  it('clearWorktree vide toutes les modifications', () => {
    const { upsertWorktreeChange, clearWorktree } = useEditorStore.getState()
    upsertWorktreeChange({ fileId: 'App.tsx', originalContent: 'a', proposedContent: 'b' })
    upsertWorktreeChange({ fileId: 'main.tsx', originalContent: 'x', proposedContent: 'y' })
    clearWorktree()
    expect(useEditorStore.getState().worktreeChanges).toEqual({})
  })

  it('createUntitledFile crée un fichier et l\'ouvre', () => {
    const { createUntitledFile, findNode } = useEditorStore.getState()
    createUntitledFile()
    const state = useEditorStore.getState()
    expect(state.activeFileId).toMatch(/^Untitled-\d+\.aether$/)
    expect(findNode(state.activeFileId!)).toBeTruthy()
    expect(state.openFiles).toContain(state.activeFileId)
  })

  it('setEditorFontSizePx, toggleEditorWordWrap, toggleEditorMinimap', () => {
    const { setEditorFontSizePx, toggleEditorWordWrap, toggleEditorMinimap } = useEditorStore.getState()
    setEditorFontSizePx(16)
    expect(useEditorStore.getState().editorFontSizePx).toBe(16)
    toggleEditorWordWrap()
    expect(useEditorStore.getState().editorWordWrap).toBe(true)
    toggleEditorMinimap()
    expect(useEditorStore.getState().editorMinimap).toBe(false)
  })

  it('setMissionControlOpen, setGlobalSearchOpen', () => {
    const { setMissionControlOpen, setGlobalSearchOpen } = useEditorStore.getState()
    setMissionControlOpen(true)
    expect(useEditorStore.getState().missionControlOpen).toBe(true)
    setGlobalSearchOpen(true)
    expect(useEditorStore.getState().globalSearchOpen).toBe(true)
  })

  it('setSettingsCategory persiste la catégorie', () => {
    const { setSettingsCategory } = useEditorStore.getState()
    setSettingsCategory('servers')
    expect(useEditorStore.getState().settingsCategory).toBe('servers')
    expect(window.localStorage.getItem(SETTINGS_CATEGORY_STORAGE_KEY)).toBe('servers')
  })

  it('openSettings opens settings tab with optional category', () => {
    const { openSettings } = useEditorStore.getState()
    openSettings({ open: true, category: 'environment' })
    expect(useEditorStore.getState().activeFileId).toBe('__settings__')
    expect(useEditorStore.getState().openFiles).toContain('__settings__')
    expect(useEditorStore.getState().settingsCategory).toBe('environment')
    expect(window.localStorage.getItem(SETTINGS_CATEGORY_STORAGE_KEY)).toBe('environment')
    openSettings({ open: false })
    expect(useEditorStore.getState().openFiles).not.toContain('__settings__')
    expect(useEditorStore.getState().settingsCategory).toBe('environment')
  })

  it('setSyntaxForFile met à jour syntaxTrees et symbolsByFile', () => {
    const { setSyntaxForFile } = useEditorStore.getState()
    const tree = { root: { type: 'PROGRAM' as const, children: [] } }
    const symbols = [{ kind: 'variable' as const, name: 'x', startIndex: 0, endIndex: 5 }]
    setSyntaxForFile('App.tsx', tree, symbols)
    const state = useEditorStore.getState()
    expect(state.syntaxTrees['App.tsx']).toEqual(tree)
    expect(state.symbolsByFile['App.tsx']).toEqual(symbols)
  })

  it('setActiveFile change le fichier actif', () => {
    const { setActiveFile } = useEditorStore.getState()
    setActiveFile('readme.md')
    expect(useEditorStore.getState().activeFileId).toBe('readme.md')
  })

  it('setFileContent met à jour le contenu d\'un fichier', () => {
    const { setFileContent, getFileContent } = useEditorStore.getState()
    setFileContent('App.tsx', 'const x = 42')
    expect(getFileContent('App.tsx')).toBe('const x = 42')
  })

  it('setCommandPaletteOpen, setWorkspaceProblem, setStorageQuotaExceeded, setPerf', () => {
    const { setCommandPaletteOpen, setWorkspaceProblem, setStorageQuotaExceeded, setPerf } =
      useEditorStore.getState()
    setCommandPaletteOpen(true)
    expect(useEditorStore.getState().commandPaletteOpen).toBe(true)
    setWorkspaceProblem('Index failed')
    expect(useEditorStore.getState().workspaceProblem).toBe('Index failed')
    setStorageQuotaExceeded(true)
    expect(useEditorStore.getState().storageQuotaExceeded).toBe(true)
    setPerf({ longTaskCount: 5, longTaskMaxMs: 100, slowFrameCount: 2, slowFrameMaxMs: 50 })
    expect(useEditorStore.getState().perf.longTaskCount).toBe(5)
  })

  it('setEditorTheme, setEditorFontFamily, setIdeThemeColor', () => {
    const { setEditorTheme, setEditorFontFamily, setIdeThemeColor } = useEditorStore.getState()
    setEditorTheme('Nord')
    expect(useEditorStore.getState().editorTheme).toBe('Nord')
    setEditorFontFamily('Fira Code')
    expect(useEditorStore.getState().editorFontFamily).toBe('Fira Code')
    setIdeThemeColor('cyan')
    expect(useEditorStore.getState().ideThemeColor).toBe('cyan')
  })

  it('applyWorktreeChange sans modification existante ne fait rien', () => {
    const { applyWorktreeChange, getFileContent } = useEditorStore.getState()
    const before = getFileContent('App.tsx')
    applyWorktreeChange('App.tsx')
    expect(getFileContent('App.tsx')).toBe(before)
  })

  it('closeFile avec seul onglet ouvert met activeFileId à null', () => {
    useEditorStore.setState({ openFiles: ['App.tsx'], activeFileId: 'App.tsx' })
    const { closeFile } = useEditorStore.getState()
    closeFile('App.tsx')
    const state = useEditorStore.getState()
    expect(state.openFiles).toEqual([])
    expect(state.activeFileId).toBeNull()
  })

  it('executeEditorCommand retourne false quand aucun runner enregistré', () => {
    const { executeEditorCommand } = useEditorStore.getState()
    expect(executeEditorCommand('undo')).toBe(false)
    expect(executeEditorCommand('copy')).toBe(false)
  })

  it('executeEditorCommand délègue au runner quand enregistré', () => {
    const { setEditorCommandRunner, executeEditorCommand } = useEditorStore.getState()
    const mockRunner = vi.fn().mockReturnValue(true)
    setEditorCommandRunner('primary', mockRunner)
    expect(executeEditorCommand('undo')).toBe(true)
    expect(mockRunner).toHaveBeenCalledWith('undo')
    setEditorCommandRunner('primary', null)
    expect(executeEditorCommand('redo')).toBe(false)
  })

  it('executeEditorCommand utilise le volet secondaire quand actif', () => {
    const primary = vi.fn().mockReturnValue(true)
    const secondary = vi.fn().mockReturnValue(true)
    useEditorStore.setState({ activeEditorPane: 'secondary' })
    const { setEditorCommandRunner, executeEditorCommand } = useEditorStore.getState()
    setEditorCommandRunner('primary', primary)
    setEditorCommandRunner('secondary', secondary)
    executeEditorCommand('copy')
    expect(secondary).toHaveBeenCalledWith('copy')
    expect(primary).not.toHaveBeenCalled()
    setEditorCommandRunner('primary', null)
    setEditorCommandRunner('secondary', null)
    useEditorStore.setState({ activeEditorPane: 'primary' })
  })

  it('loadProjectFromDirectory charge les fichiers et ouvre le premier', async () => {
    const { loadProjectFromDirectory } = useEditorStore.getState()
    const mockHandle = { name: 'test-project' } as FileSystemDirectoryHandle
    await loadProjectFromDirectory(mockHandle)
    const state = useEditorStore.getState()
    expect(state.files[0].name).toBe('test-project')
    expect(state.openFiles).toContain('src/newfile.ts')
    expect(state.activeFileId).toBe('src/newfile.ts')
    expect(state.worktreeChanges).toEqual({})
  })

  it('loadProjectFromDirectory met workspaceProblem en cas d\'erreur', async () => {
    const { readDirectoryRecursive } = await import('../services/fileSystem/fileSystemAccess')
    ;(readDirectoryRecursive as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Access denied'))
    const { loadProjectFromDirectory } = useEditorStore.getState()
    const mockHandle = {} as FileSystemDirectoryHandle
    await loadProjectFromDirectory(mockHandle)
    expect(useEditorStore.getState().workspaceProblem).toBe('Access denied')
  })

  it('saveFileToDisk retourne false sans handle', async () => {
    const { saveFileToDisk } = useEditorStore.getState()
    expect(await saveFileToDisk('App.tsx')).toBe(false)
  })

  it('saveFileToDisk écrit le contenu et retourne true avec handle', async () => {
    useEditorStore.setState({
      fileHandles: { 'App.tsx': {} as FileSystemFileHandle },
    })
    const { saveFileToDisk } = useEditorStore.getState()
    const ok = await saveFileToDisk('App.tsx')
    expect(ok).toBe(true)
    const { writeFileContent } = await import('../services/fileSystem/fileSystemAccess')
    expect(writeFileContent).toHaveBeenCalled()
  })

  it('saveFileAsInWorkspace retourne erreur sans workspace', async () => {
    const { saveFileAsInWorkspace } = useEditorStore.getState()
    const result = await saveFileAsInWorkspace('App.tsx', 'src/new-file.ts')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Open Folder')
  })

  it('saveFileAsInWorkspace crée et ouvre le nouveau fichier', async () => {
    const getDirectoryHandle = vi.fn(async () => ({
      getDirectoryHandle,
      getFileHandle: vi.fn(async () => ({} as FileSystemFileHandle)),
    }))
    const getFileHandle = vi.fn(async () => ({} as FileSystemFileHandle))
    const workspaceHandle = { getDirectoryHandle, getFileHandle } as unknown as FileSystemDirectoryHandle
    useEditorStore.setState({
      workspaceHandle,
      openFiles: ['App.tsx', 'main.tsx'],
      activeFileId: 'App.tsx',
    })

    const { saveFileAsInWorkspace, findNode } = useEditorStore.getState()
    const result = await saveFileAsInWorkspace('App.tsx', 'src/copied/App.copy.tsx')
    expect(result.ok).toBe(true)
    expect(result.fileId).toBe('src/copied/App.copy.tsx')
    expect(getDirectoryHandle).toHaveBeenCalledWith('src', { create: true })
    expect(findNode('src/copied/App.copy.tsx')).toBeTruthy()
    expect(useEditorStore.getState().activeFileId).toBe('src/copied/App.copy.tsx')
    const { openFiles } = useEditorStore.getState()
    expect(openFiles).toEqual(['src/copied/App.copy.tsx', 'main.tsx'])
    expect(openFiles).not.toContain('App.tsx')
  })

  it('setRuntimeEnvironment applique les valeurs runtime', () => {
    const { setRuntimeEnvironment } = useEditorStore.getState()
    setRuntimeEnvironment({
      mode: 'staging',
      aiMode: 'local',
      lspMode: 'auto',
      externalLspEndpoint: 'http://localhost:3333/lsp',
    })
    const state = useEditorStore.getState()
    expect(state.aiMode).toBe('local')
    expect(state.lspMode).toBe('auto')
    expect(state.externalLspEndpoint).toBe('http://localhost:3333/lsp')
  })

  it('loadProjectFromDirectory initialise workspaceEnvironment', async () => {
    const { loadProjectFromDirectory } = useEditorStore.getState()
    await loadProjectFromDirectory({ name: 'ws-test' } as FileSystemDirectoryHandle)
    const state = useEditorStore.getState()
    expect(state.activeWorkspaceId).toBe('ws-test')
    expect(state.workspaceEnvironmentStatus).toBe('ready')
    expect(state.workspaceEnvironment?.workspaceId).toBe('ws-test')
  })

  it('loadProjectFromDirectory applique les overrides de .aether/workspace.json', async () => {
    const wpc = await import('../config/workspaceProjectConfig')
    vi.spyOn(wpc, 'readWorkspaceOverridesFromRoot').mockResolvedValueOnce({
      aiMode: 'local',
      lspMode: 'auto',
      externalLspEndpoint: 'http://lsp.test/dev',
    })
    const { loadProjectFromDirectory } = useEditorStore.getState()
    await loadProjectFromDirectory({ name: 'proj' } as FileSystemDirectoryHandle)
    const state = useEditorStore.getState()
    expect(state.workspaceEnvironment?.overrides).toEqual({
      aiMode: 'local',
      lspMode: 'auto',
      externalLspEndpoint: 'http://lsp.test/dev',
    })
    expect(state.aiMode).toBe('local')
    expect(state.lspMode).toBe('auto')
    expect(state.externalLspEndpoint).toBe('http://lsp.test/dev')
  })

  it('setAiMode persiste les overrides quand un workspace est chargé', async () => {
    const { writeWorkspaceProjectConfig } = await import('../config/workspaceProjectConfig')
    vi.mocked(writeWorkspaceProjectConfig).mockClear()
    useEditorStore.setState({
      workspaceHandle: { name: 'w' } as FileSystemDirectoryHandle,
      workspaceEnvironment: { workspaceId: 'w', overrides: { lspMode: 'embedded' } },
    })
    const { setAiMode } = useEditorStore.getState()
    setAiMode('local')
    await Promise.resolve()
    await Promise.resolve()
    expect(writeWorkspaceProjectConfig).toHaveBeenCalledWith(expect.anything(), {
      lspMode: 'embedded',
      aiMode: 'local',
    })
  })

  it('setEditorSplit, setActiveEditorPane, setEditorSplitRatio, setTerminalDock', () => {
    const { setEditorSplit, setActiveEditorPane, setEditorSplitRatio, setTerminalDock } = useEditorStore.getState()
    setEditorSplit('columns')
    expect(useEditorStore.getState().editorSplit).toBe('columns')
    setActiveEditorPane('secondary')
    expect(useEditorStore.getState().activeEditorPane).toBe('secondary')
    setEditorSplitRatio(0.35)
    expect(useEditorStore.getState().editorSplitRatio).toBe(0.35)
    setTerminalDock('editor')
    expect(useEditorStore.getState().terminalDock).toBe('editor')
  })

  it('loadProjectFromNativePath charge le workspace et le premier fichier', async () => {
    const { nativeLoadWorkspace } = await import('../services/fileSystem/electronNativeWorkspace')
    const wpc = await import('../config/workspaceProjectConfig')
    vi.mocked(nativeLoadWorkspace).mockResolvedValueOnce({
      files: [
        {
          id: 'root',
          name: 'native',
          type: 'folder',
          isOpen: true,
          children: [
            {
              id: 'native/a.ts',
              name: 'a.ts',
              type: 'file',
              language: 'typescript',
              content: 'export const x = 1',
            },
          ],
        },
      ],
      rootPath: '/abs/native',
      workspaceLabel: 'native-ws',
    })
    vi.spyOn(wpc, 'readWorkspaceOverridesFromNativeRoot').mockResolvedValueOnce({})
    const { loadProjectFromNativePath } = useEditorStore.getState()
    await loadProjectFromNativePath('/abs/native')
    const state = useEditorStore.getState()
    expect(state.workspaceRootPath).toBe('/abs/native')
    expect(state.activeWorkspaceId).toBe('native-ws')
    expect(state.activeFileId).toBe('native/a.ts')
    expect(state.workspaceEnvironmentStatus).toBe('ready')
  })

  it('loadProjectFromNativePath dégrade en cas d’erreur', async () => {
    const { nativeLoadWorkspace } = await import('../services/fileSystem/electronNativeWorkspace')
    vi.mocked(nativeLoadWorkspace).mockRejectedValueOnce(new Error('disk'))
    const { loadProjectFromNativePath } = useEditorStore.getState()
    await loadProjectFromNativePath('/bad')
    expect(useEditorStore.getState().workspaceProblem).toBe('disk')
    expect(useEditorStore.getState().workspaceEnvironmentStatus).toBe('degraded')
  })

  it('saveFileToDisk utilise nativeWriteFileRelative quand workspaceRootPath est défini', async () => {
    const { nativeWriteFileRelative } = await import('../services/fileSystem/electronNativeWorkspace')
    vi.mocked(nativeWriteFileRelative).mockResolvedValueOnce(undefined)
    useEditorStore.setState({
      workspaceRootPath: '/proj',
      fileHandles: {},
    })
    const { saveFileToDisk } = useEditorStore.getState()
    const ok = await saveFileToDisk('App.tsx')
    expect(ok).toBe(true)
    expect(nativeWriteFileRelative).toHaveBeenCalled()
  })

  it('resetWorkspaceEnvironment avec dossier ouvert écrit des overrides vides', async () => {
    const { writeWorkspaceProjectConfig } = await import('../config/workspaceProjectConfig')
    vi.mocked(writeWorkspaceProjectConfig).mockClear()
    useEditorStore.setState({
      workspaceHandle: { name: 'w' } as FileSystemDirectoryHandle,
      activeWorkspaceId: 'w',
      workspaceEnvironment: { workspaceId: 'w', overrides: { aiMode: 'local' } },
    })
    const { resetWorkspaceEnvironment } = useEditorStore.getState()
    resetWorkspaceEnvironment()
    await Promise.resolve()
    await Promise.resolve()
    expect(writeWorkspaceProjectConfig).toHaveBeenCalledWith(expect.anything(), {})
  })

  it('setDiagnosticsForFile stores and retrieves diagnostics', () => {
    useEditorStore.getState().setDiagnosticsForFile('test.aether', [
      { message: 'Unbalanced braces', severity: 'error', line: 5 },
      { message: 'Invalid yield target', severity: 'warning', line: 10 },
    ])
    const diags = useEditorStore.getState().diagnosticsByFile['test.aether']
    expect(diags).toHaveLength(2)
    expect(diags[0].severity).toBe('error')
    expect(diags[1].message).toContain('yield')
  })

  it('setDiagnosticsForFile replaces previous diagnostics for same file', () => {
    useEditorStore.getState().setDiagnosticsForFile('x.aether', [{ message: 'a', severity: 'error', line: 1 }])
    useEditorStore.getState().setDiagnosticsForFile('x.aether', [])
    expect(useEditorStore.getState().diagnosticsByFile['x.aether']).toEqual([])
  })
})

describe('unsaved changes', () => {
  const unsaved = () => Object.keys(useEditorStore.getState().unsavedFiles)

  it('marks a file while its content differs from the disk', () => {
    const { setFileContent, getFileContent } = useEditorStore.getState()
    const original = getFileContent('App.tsx')
    setFileContent('App.tsx', 'changed')
    expect(unsaved()).toEqual(['App.tsx'])
    setFileContent('App.tsx', original)
    expect(unsaved()).toEqual([])
  })

  it('clears the mark after a save, but not if the save fails', async () => {
    const { writeFileContent } = await import('../services/fileSystem/fileSystemAccess')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    useEditorStore.setState({ fileHandles: { 'App.tsx': {} as FileSystemFileHandle } })
    const { setFileContent, saveFileToDisk } = useEditorStore.getState()
    setFileContent('App.tsx', 'changed')
    vi.mocked(writeFileContent).mockRejectedValueOnce(new Error('disk full'))
    expect(await saveFileToDisk('App.tsx')).toBe(false)
    expect(unsaved()).toEqual(['App.tsx'])
    expect(await saveFileToDisk('App.tsx')).toBe(true)
    expect(unsaved()).toEqual([])
  })

  it('keeps the mark when the user typed during the save', async () => {
    const { writeFileContent } = await import('../services/fileSystem/fileSystemAccess')
    useEditorStore.setState({ fileHandles: { 'App.tsx': {} as FileSystemFileHandle } })
    const { setFileContent, saveFileToDisk } = useEditorStore.getState()
    setFileContent('App.tsx', 'one')
    vi.mocked(writeFileContent).mockImplementationOnce(async () => setFileContent('App.tsx', 'one two'))
    await saveFileToDisk('App.tsx')
    expect(useEditorStore.getState().unsavedFiles).toEqual({ 'App.tsx': 'one' })
  })

  it('asks before closing a modified file, and restores the saved content', () => {
    const { setFileContent, requestCloseFile, getFileContent } = useEditorStore.getState()
    const original = getFileContent('App.tsx')
    setFileContent('App.tsx', 'changed')
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    expect(requestCloseFile('App.tsx')).toBe(false)
    expect(useEditorStore.getState().openFiles).toContain('App.tsx')
    expect(getFileContent('App.tsx')).toBe('changed')
    ask.mockReturnValueOnce(true)
    expect(requestCloseFile('App.tsx')).toBe(true)
    expect(useEditorStore.getState().openFiles).not.toContain('App.tsx')
    expect(getFileContent('App.tsx')).toBe(original)
    expect(unsaved()).toEqual([])
    expect(requestCloseFile('main.tsx')).toBe(true)
    expect(ask).toHaveBeenCalledTimes(2)
    ask.mockRestore()
  })

  it('asks before another folder replaces modified files', async () => {
    const { setFileContent, loadProjectFromDirectory } = useEditorStore.getState()
    setFileContent('App.tsx', 'changed')
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false)
    await loadProjectFromDirectory({ name: 'x' } as FileSystemDirectoryHandle)
    expect(useEditorStore.getState().getFileContent('App.tsx')).toBe('changed')
    ask.mockReturnValueOnce(true)
    await loadProjectFromDirectory({ name: 'x' } as FileSystemDirectoryHandle)
    expect(useEditorStore.getState().activeFileId).toBe('src/newfile.ts')
    expect(unsaved()).toEqual([])
    ask.mockRestore()
  })

  it('creates a new file in a workspace without a src folder, and never over an existing one', () => {
    const existing: FileNode = { id: 'Untitled-1.aether', name: 'Untitled-1.aether', type: 'file', parentId: 'root', content: 'mine' }
    useEditorStore.setState({
      files: [{ id: 'root', name: 'w', type: 'folder', isOpen: true, children: [existing] }],
      workspaceRootPath: '/w',
      _untitledCounter: 1,
    })
    useEditorStore.getState().createUntitledFile()
    const { activeFileId, getFileContent, findNode } = useEditorStore.getState()
    expect(activeFileId).toBe('Untitled-2.aether')
    expect(findNode('Untitled-2.aether')?.parentId).toBe('root')
    expect(getFileContent('Untitled-1.aether')).toBe('mine')
  })
})
