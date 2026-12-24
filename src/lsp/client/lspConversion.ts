/** Between the types of the Language Server Protocol and those of the editor. */
import type { ExtractedSymbol, SymbolKind } from '../../services/syntax/syntaxTypes'
import type { LspDiagnostic } from '../server/aetherEmbeddedServer'

export type LspPosition = { line: number; character: number }
export type LspRange = { start: LspPosition; end: LspPosition }
export type ProtocolDiagnostic = { range: LspRange; severity?: number; message: string }
export type DocumentSymbol = { name: string; kind: number; range: LspRange; selectionRange: LspRange; children?: DocumentSymbol[] }

const normalized = (path: string) => path.replaceAll('\\', '/')

export function fileUri(rootPath: string, fileId: string): string {
  const path = `${normalized(rootPath).replace(/\/+$/, '')}/${normalized(fileId)}`
  const encoded = path
    .split('/')
    .map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)))
    .join('/')
  return path.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`
}

/** Servers may escape other characters than we do, so URIs are compared once decoded. */
export function sameUri(a: string, b: string): boolean {
  if (a === b) return true
  try {
    return decodeURIComponent(a) === decodeURIComponent(b)
  } catch {
    return false
  }
}

export const toEditorDiagnostics = (diagnostics: ProtocolDiagnostic[]): LspDiagnostic[] =>
  diagnostics.map(({ range, severity, message }) => ({
    message,
    severity: severity === undefined || severity === 1 ? 'error' : 'warning',
    line: range.start.line + 1,
    range,
  }))

const KINDS: Record<number, SymbolKind> = {
  5: 'class', 6: 'function', 8: 'variable', 10: 'class', 11: 'class', 12: 'function', 13: 'variable', 14: 'variable', 23: 'class',
}

export function toEditorSymbols(text: string, symbols: DocumentSymbol[]): ExtractedSymbol[] {
  const lineStarts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1)
  const offset = ({ line, character }: LspPosition) => Math.min((lineStarts[line] ?? text.length) + character, text.length)
  const out: ExtractedSymbol[] = []
  const visit = (list: DocumentSymbol[]) => {
    for (const s of list) {
      out.push({
        kind: KINDS[s.kind] ?? 'unknown',
        name: s.name,
        startIndex: offset(s.selectionRange.start),
        endIndex: offset(s.range.end),
      })
      if (s.children) visit(s.children)
    }
  }
  visit(symbols)
  return out
}
