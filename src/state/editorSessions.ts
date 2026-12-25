/**
 * What the open editors know and the store does not: text typed a moment ago,
 * and the undo history, cursor and scroll position of each open file.
 */
import type { EditorState, StateEffect } from '@codemirror/state'

type Cursor = { line: number; character: number }
type EditorSession = { state: EditorState; scroll: StateEffect<unknown> }

const sessions = new Map<string, EditorSession>()
const flushers = new Set<() => void>()
const keepers = new Set<() => void>()

/** The cursor of each file, wherever it was last moved. */
const cursors = new Map<string, Cursor>()

const keyOf = (paneId: string, fileId: string) => `${paneId}:${fileId}`

/** Editors send their text to the store after a short delay; this sends it now. */
export function flushPendingEdits() {
  for (const flush of [...flushers]) flush()
}

export function registerPendingEdits(flush: () => void): () => void {
  flushers.add(flush)
  return () => {
    flushers.delete(flush)
  }
}

export function noteCursor(fileId: string, cursor: Cursor) {
  cursors.set(fileId, cursor)
}

export const cursorIn = (fileId: string): Cursor => cursors.get(fileId) ?? { line: 0, character: 0 }

export function keepEditorSession(paneId: string, fileId: string, session: EditorSession) {
  sessions.set(keyOf(paneId, fileId), session)
}

export function getEditorSession(paneId: string, fileId: string): EditorSession | undefined {
  return sessions.get(keyOf(paneId, fileId))
}

/** `keep` stores the session of the file on screen, for `moveEditorSessions`. */
export function registerSessionKeeper(keep: () => void): () => void {
  keepers.add(keep)
  return () => {
    keepers.delete(keep)
  }
}

/** Files got another path: their editors go on with the same history and cursor. */
export function moveEditorSessions(newId: (fileId: string) => string) {
  for (const keep of [...keepers]) keep()
  for (const [key, session] of [...sessions]) {
    const pane = key.slice(0, key.indexOf(':'))
    const fileId = key.slice(pane.length + 1)
    if (newId(fileId) === fileId) continue
    sessions.delete(key)
    sessions.set(keyOf(pane, newId(fileId)), session)
  }
  for (const [fileId, cursor] of [...cursors]) {
    if (newId(fileId) === fileId) continue
    cursors.delete(fileId)
    cursors.set(newId(fileId), cursor)
  }
}

export function dropEditorSessions(fileId: string) {
  for (const pane of ['primary', 'secondary']) sessions.delete(keyOf(pane, fileId))
  cursors.delete(fileId)
}

export function clearEditorSessions() {
  sessions.clear()
  cursors.clear()
}
