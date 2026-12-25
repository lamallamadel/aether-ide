import type { Listing } from '../domain/diskChanges'
import type { FileNode } from '../domain/fileNode'

/** WSL distribution info returned by `wsl.exe --list --verbose`. */
export interface WslDistro {
  name: string
  state: 'Running' | 'Stopped' | 'Installing' | 'Unknown'
  version: 1 | 2
  isDefault: boolean
}

/** Remote connection status. */
export type RemoteConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error'

/** PTY session surface exposed by preload. */
export interface PtyBridge {
  create: (options: {
    /** Chosen by the page to listen before the first output. */
    id?: string
    /** Runs this command and ends with its exit code, instead of opening a shell. */
    command?: string
    /** With `command`, on Windows: run it in WSL. */
    wsl?: { distro?: string }
    shell?: string
    args?: string[]
    cwd?: string
    env?: Record<string, string>
  }) => Promise<string>
  write: (ptyId: string, data: string) => void
  resize: (ptyId: string, cols: number, rows: number) => void
  kill: (ptyId: string) => void
  onData: (ptyId: string, handler: (data: string) => void) => () => void
  onExit: (ptyId: string, handler: (code: number) => void) => () => void
}

/** WSL-specific surface exposed by preload. */
export interface WslBridge {
  checkAvailable: () => Promise<{ available: boolean; wslVersion?: string }>
  listDistros: () => Promise<WslDistro[]>
  loadWorkspace: (distro: string, linuxPath: string) => Promise<{ files: FileNode[]; rootPath: string; workspaceLabel: string; truncated?: boolean }>
  writeFileRelative: (distro: string, rootPath: string, relativePath: string, content: string) => Promise<void>
  readTextRelative: (distro: string, rootPath: string, relativePath: string) => Promise<string | null>
  browseFolders: (distro: string, basePath: string) => Promise<string[]>
  getHomePath: (distro: string) => Promise<string>
}

export type EntryChange =
  | { ok: true; node?: FileNode; truncated?: boolean }
  | { ok: false; reason: 'exists' | 'missing' | 'noTrash' | 'failed'; error: string }

/** Pont preload Electron (voir `electron/preload.mjs`). */
export interface AetherDesktopBridge {
  kind: 'electron'
  platform: string
  versions: { electron: string; chrome: string }
  pickWorkspaceRoot: () => Promise<string | null>
  loadWorkspace: (rootPath: string) => Promise<{ files: FileNode[]; rootPath: string; workspaceLabel: string; truncated?: boolean }>
  writeFileRelative: (rootPath: string, relativePath: string, content: string) => Promise<void>
  readTextRelative: (rootPath: string, relativePath: string) => Promise<string | null>
  /** What is on the disk now, without the text (see `electron/workspaceTree.mjs`). */
  listWorkspace?: (request: { root: string; distro?: string }) => Promise<Listing>
  /** Files that cannot be read now are left out. */
  readFiles?: (request: { root: string; distro?: string; ids: string[] }) => Promise<FileNode[]>
  /** Creates, renames, moves or deletes a file or a folder (see `electron/workspaceEntries.mjs`). */
  changeEntry?: (request: {
    op: 'createFolder' | 'createFile' | 'rename' | 'copy' | 'delete'
    root: string
    path: string
    to?: string
    permanent?: boolean
    distro?: string
  }) => Promise<EntryChange>
  /** Copies a file or a folder of this computer into a folder of the workspace. */
  importEntry?: (request: { root: string; distro?: string; folder: string; source: string }) => Promise<
    { ok: true; node: FileNode; truncated: boolean } | { ok: false; error: string }
  >
  /** Where a dropped file is on this computer; empty if it is not a real file. */
  pathForFile?: (file: File) => string
  runNpmScript: (rootPath: string, script: string) => Promise<{ ok?: boolean; message?: string }>
  onTerminalStream: (handler: (data: { text: string; stream?: string; code?: number }) => void) => () => void
  pty?: PtyBridge
  wsl?: WslBridge
}

/** Raw IPC bridge exposed for LSP stdio relay. Channel-whitelisted in preload. */
export interface AetherIpcBridge {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  send: (channel: string, ...args: unknown[]) => void
  on: (channel: string, fn: (...args: unknown[]) => void) => () => void
}

declare global {
  interface DataTransferItem {
    /** Chromium only. */
    getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>
  }
  interface Window {
    aetherDesktop?: AetherDesktopBridge
    __aetherIpc?: AetherIpcBridge
  }
}

export {}
