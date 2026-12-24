import { AlertTriangle, FileCode, Search, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { FileNode } from '../domain/fileNode'
import { graphragQuery } from '../services/graphrag/graphrag'
import { excerpt, searchPattern, searchText, type SearchOptions } from '../services/search/textSearch'
import { flushPendingEdits } from '../state/editorSessions'
import { useEditorStore } from '../state/editorStore'
import { ThemedSelect } from './ThemedSelect'

type SearchMode = 'content' | 'filename' | 'knowledge'
type SearchScope = 'all' | 'open'

type FlatFile = { fileId: string; name: string; folder: string; content: string }
type Result = { key: string; fileId: string; name?: string; line?: number; character?: number; text?: string; note?: string }
type Found = { request: unknown; results: Result[]; truncated?: boolean; failed?: boolean }

const DELAY_MS = 150
const MAX_RESULTS = 1000
const MAX_TYPES = 10

const MODES = [
  { value: 'content' as const, label: 'Content' },
  { value: 'filename' as const, label: 'Filename' },
  { value: 'knowledge' as const, label: 'Knowledge' },
]
const SCOPES = [
  { value: 'all' as const, label: 'All files' },
  { value: 'open' as const, label: 'Open tabs' },
]
const PLACEHOLDERS: Record<SearchMode, string> = {
  content: 'Search in file contents…',
  filename: 'Search file names…',
  knowledge: 'Search knowledge…',
}

const flattenFiles = (nodes: FileNode[], out: FlatFile[] = []): FlatFile[] => {
  for (const n of nodes) {
    if (n.type === 'file') {
      out.push({ fileId: n.id, name: n.name, folder: n.id.split('/').slice(0, -1).join('/'), content: n.content ?? '' })
    }
    if (n.children) flattenFiles(n.children, out)
  }
  return out
}

const typeOf = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')

/** The most common file types, in alphabetical order. */
const commonTypes = (files: FlatFile[]): string[] => {
  const counts = new Map<string, number>()
  for (const { name } of files) counts.set(typeOf(name), (counts.get(typeOf(name)) ?? 0) + 1)
  counts.delete('')
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_TYPES)
    .map(([type]) => type)
    .sort()
}

function Highlighted({ text, query, options }: { text: string; query: string; options: SearchOptions }) {
  const parts: React.ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(searchPattern(query, options))) {
    parts.push(text.slice(end, match.index))
    parts.push(
      <span key={match.index} className="bg-yellow-500/30 text-yellow-200 rounded">
        {match[0]}
      </span>
    )
    end = match.index + match[0].length
  }
  return (
    <>
      {parts}
      {text.slice(end)}
    </>
  )
}

function Chip({ label, title, active, onClick }: { label: string; title?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`search-chip px-2 py-1 rounded border ${active ? '' : 'bg-white/5 border-white/10 text-gray-400 hover:text-gray-300'}`}
      style={
        active
          ? {
              backgroundColor: 'rgb(var(--color-primary-600) / 0.2)',
              borderColor: 'rgb(var(--color-primary-500) / 0.3)',
              color: 'rgb(var(--color-primary-200))',
            }
          : undefined
      }
    >
      {label}
    </button>
  )
}

export function GlobalSearch() {
  const open = useEditorStore((s) => s.globalSearchOpen)
  return open ? <SearchPanel /> : null
}

function SearchPanel() {
  const { close, files, openFiles, openFile, openFileAt, aiHealth, workspaceProblem } = useEditorStore(
    useShallow((s) => ({
      close: s.setGlobalSearchOpen,
      files: s.files,
      openFiles: s.openFiles,
      openFile: s.openFile,
      openFileAt: s.openFileAt,
      aiHealth: s.aiHealth,
      workspaceProblem: s.workspaceProblem,
    }))
  )
  const [mode, setMode] = useState<SearchMode>('content')
  const [scope, setScope] = useState<SearchScope>('all')
  const [query, setQuery] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [matchWholeWord, setMatchWholeWord] = useState(false)
  /** Empty: every type. */
  const [types, setTypes] = useState<string[]>([])
  const [found, setFound] = useState<Found | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const allFiles = useMemo(() => flattenFiles(files), [files])
  const typeChoices = useMemo(() => commonTypes(allFiles), [allFiles])
  const request = useMemo(() => {
    const wanted = allFiles.filter(
      (f) => (scope === 'all' || openFiles.includes(f.fileId)) && (types.length === 0 || types.includes(typeOf(f.name)))
    )
    return { mode, query: mode === 'content' ? query : query.trim(), files: wanted, options: { matchCase, matchWholeWord } }
  }, [allFiles, openFiles, scope, types, mode, query, matchCase, matchWholeWord])

  useEffect(() => {
    // The text typed a moment ago counts too.
    flushPendingEdits()
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!request.query.trim()) return
    let cancelled = false

    const search = async (): Promise<Omit<Found, 'request'>> => {
      if (request.mode === 'knowledge') {
        const hits = await graphragQuery(request.query)
        return {
          results: hits.map(({ chunk, score }, i) => ({
            key: `${i}`,
            fileId: chunk.fileId,
            text: chunk.text,
            note: `Score: ${Math.round(score * 100)}%`,
          })),
        }
      }
      if (request.mode === 'filename') {
        const pattern = searchPattern(request.query, request.options)
        const byPath = request.query.includes('/')
        const names = request.files.filter((f) => (byPath ? f.fileId : f.name).search(pattern) !== -1)
        return {
          results: names.slice(0, MAX_RESULTS).map(({ fileId, name }) => ({ key: fileId, fileId, name })),
          truncated: names.length > MAX_RESULTS,
        }
      }
      const options = { ...request.options, limit: MAX_RESULTS }
      const { matches, truncated } = await searchText(request.files, request.query, options, () => cancelled)
      return {
        results: matches.map(({ fileId, line, character, text }) => ({
          key: `${fileId}:${line}`,
          fileId,
          line,
          character,
          text: excerpt(text, character),
        })),
        truncated,
      }
    }

    const timer = window.setTimeout(() => {
      search()
        .catch((err: unknown) => {
          console.error('Search failed', err)
          return { results: [], failed: true }
        })
        .then((result) => {
          if (!cancelled) setFound({ request, ...result })
        })
    }, DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [request])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close])

  const isEmpty = !request.query.trim()
  const isDone = found?.request === request
  // The previous results stay on screen until the new ones are ready.
  const results = isEmpty ? [] : (found?.results ?? [])
  const summary = isEmpty
    ? ''
    : !isDone
      ? 'Searching…'
      : found.failed
        ? 'Search failed'
        : `${found.truncated ? 'First ' : ''}${results.length} ${results.length === 1 ? 'result' : 'results'}`

  const choose = (result: Result) => {
    if (result.line === undefined) openFile(result.fileId)
    else openFileAt(result.fileId, { line: result.line, character: result.character ?? 0 })
    close(false)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[10vh]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Search"
        className="w-[900px] max-w-[95vw] h-[70vh] bg-[#0f0f0f] border border-white/10 rounded-xl shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="h-10 flex items-center justify-between px-4 border-b border-white/5 bg-[#111111]">
          <div className="text-xs font-bold tracking-wider text-gray-400 uppercase flex items-center gap-2">
            {mode === 'knowledge' ? <Sparkles size={14} className="text-emerald-400" /> : <Search size={14} className="text-gray-500" />}
            <span>{mode === 'knowledge' ? 'Aether Intelligence (RAG)' : 'Global Search'}</span>
            {mode === 'knowledge' && aiHealth === 'degraded' ? (
              <span className="ml-4 text-[10px] font-normal normal-case flex items-center gap-1 text-amber-400">
                <AlertTriangle size={10} />
                Keyword Mode
              </span>
            ) : null}
            {mode === 'knowledge' && aiHealth === 'offline' ? (
              <span className="ml-4 text-[10px] font-normal normal-case text-red-400">Offline</span>
            ) : null}
          </div>
          <button className="text-gray-500 hover:text-white" aria-label="Close" onClick={() => close(false)} type="button">
            <X size={14} />
          </button>
        </div>

        <div className="p-4 border-b border-white/5 bg-[#0c0c0c]">
          <div className="flex items-center gap-3">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && isDone && results[0]) choose(results[0])
              }}
              placeholder={PLACEHOLDERS[mode]}
              className="flex-1 bg-[#1a1a1a] text-white text-sm rounded-md px-3 py-2 border border-white/5 focus:outline-none"
              style={{ borderColor: 'rgb(var(--color-primary-500) / 0.5)' }}
            />
            <ThemedSelect<SearchMode> ariaLabel="Search mode" value={mode} options={MODES} onChange={setMode} className="min-w-[140px]" />
            {mode === 'knowledge' ? null : (
              <ThemedSelect<SearchScope> ariaLabel="Search scope" value={scope} options={SCOPES} onChange={setScope} className="min-w-[140px]" />
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-400">
            {mode === 'knowledge' ? null : (
              <>
                {typeChoices.map((type) => (
                  <Chip
                    key={type}
                    label={`.${type}`}
                    active={types.includes(type)}
                    onClick={() => setTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]))}
                  />
                ))}
                <div className="h-4 w-px bg-white/10 mx-2" />
                <Chip label="Cc" title="Match Case" active={matchCase} onClick={() => setMatchCase(!matchCase)} />
                <Chip label="W" title="Match Whole Word" active={matchWholeWord} onClick={() => setMatchWholeWord(!matchWholeWord)} />
              </>
            )}
            <div className="ml-auto text-gray-500" role="status">
              {summary}
            </div>
          </div>
          {workspaceProblem ? <div className="mt-2 text-xs text-amber-400">{workspaceProblem}</div> : null}
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar">
          {results.length === 0 ? (
            <div className="px-6 py-10 text-center text-gray-500 text-sm">
              {isEmpty ? 'Type a query to search' : isDone ? 'No results found' : 'Searching…'}
            </div>
          ) : (
            <div className="divide-y divide-white/5">
              {results.map((result) => {
                const slash = result.fileId.lastIndexOf('/')
                return (
                  <button
                    key={result.key}
                    type="button"
                    className="search-result-item w-full text-left px-6 py-2 hover:bg-white/5 transition-colors group"
                    onClick={() => choose(result)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode size={14} className="text-cyan-400 shrink-0" />
                      <span className="text-sm text-white font-medium shrink-0">{result.name ?? result.fileId.slice(slash + 1)}</span>
                      {result.line === undefined ? null : <span className="text-xs text-gray-500 shrink-0">line {result.line + 1}</span>}
                      <span className="text-xs text-gray-600 truncate">{result.fileId.slice(0, Math.max(0, slash))}</span>
                      {result.note ? <span className="ml-auto text-xs text-emerald-400 font-mono shrink-0">{result.note}</span> : null}
                    </div>
                    {result.text === undefined ? null : (
                      <pre className="mt-1 text-xs text-slate-300 font-mono pl-4 border-l-2 border-slate-700 group-hover:border-emerald-500 whitespace-pre-wrap break-words">
                        <Highlighted text={result.text} query={request.query} options={request.options} />
                      </pre>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
