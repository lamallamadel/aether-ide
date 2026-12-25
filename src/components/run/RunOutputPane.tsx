/**
 * Output pane for a RunInstance: a real terminal, so that colours show and the program can read keys.
 */
import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { RefreshCw, Square, Trash2 } from 'lucide-react'
import { useRunStore } from '../../run/runStore'
import type { RunInstance } from '../../run/types'
import { stopInstance, restartInstance } from '../../run/runEngine'
import { isDebugKey } from '../../debug/debugActions'
import { useDebugStore } from '../../debug/debugStore'
import { CallStack, DebugButtons } from './DebugControls'

interface Props {
  instanceId: string
}

const isActive = (instance: RunInstance) =>
  instance.state === 'running' || instance.state === 'starting' || instance.state === 'stopping'

function RunTerminal({ instanceId }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const terminal = new Terminal({
      theme: { background: '#0a0a0a', foreground: '#e5e5e5', cursor: '#e5e5e5', cursorAccent: '#0a0a0a' },
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: 12,
      scrollback: 10_000,
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    terminal.open(el)

    // Pieces are counted from the start of the run, since the store drops the oldest.
    let written = 0
    const writeNew = (instance: RunInstance | undefined) => {
      if (!instance) return
      const dropped = instance.droppedPieces ?? 0
      for (const piece of instance.outputLines.slice(Math.max(0, written - dropped))) terminal.write(piece)
      written = dropped + instance.outputLines.length
    }
    const runningPty = () => {
      const instance = useRunStore.getState().instances[instanceId]
      return instance?.state === 'running' && instance.ptyId ? instance.ptyId : null
    }
    const pty = window.aetherDesktop?.pty
    const input = terminal.onData((data) => {
      const id = runningPty()
      if (id) pty?.write(id, data)
    })
    // The window handles these, after the terminal let them go.
    terminal.attachCustomKeyEventHandler((e) => !isDebugKey(e))
    const resize = terminal.onResize(({ cols, rows }) => {
      const id = runningPty()
      if (id) pty?.resize(id, cols, rows)
    })
    const fit = () => {
      try { if (el.offsetWidth > 0 && el.offsetHeight > 0) fitAddon.fit() } catch { /* not laid out yet */ }
    }
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    fit()
    writeNew(useRunStore.getState().instances[instanceId])
    const unsubscribe = useRunStore.subscribe((s) => writeNew(s.instances[instanceId]))

    return () => {
      unsubscribe()
      observer.disconnect()
      input.dispose()
      resize.dispose()
      terminal.dispose()
    }
  }, [instanceId])

  return <div ref={containerRef} className="flex-1 min-w-0 min-h-0 overflow-hidden px-3 py-2" />
}

function describe(instance: RunInstance): { label: string; color: string } {
  if (instance.state === 'running') return { label: 'running', color: 'text-green-400' }
  if (instance.state === 'starting' || instance.state === 'stopping') return { label: instance.state, color: 'text-yellow-400' }
  if (instance.state === 'error') return { label: 'failed', color: 'text-red-400' }
  return { label: instance.exitCode === 0 ? 'finished' : 'stopped', color: 'text-gray-400' }
}

export function RunOutputPane({ instanceId }: Props) {
  const instance = useRunStore((s) => s.instances[instanceId])
  const removeInstance = useRunStore((s) => s.removeInstance)
  // The keys act on the program that is shown.
  useEffect(() => useDebugStore.getState().focus(instanceId), [instanceId])
  const isDebugged = useDebugStore((s) => s.instanceId === instanceId)
  const isPaused = useDebugStore((s) => s.instanceId === instanceId && s.status === 'paused')

  if (!instance) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-600 text-xs">
        Instance not found
      </div>
    )
  }

  const { label, color } = isPaused && instance.state === 'running' ? { label: 'paused', color: 'text-yellow-400' } : describe(instance)

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar */}
      <div className="h-7 flex items-center gap-2 px-3 border-b border-white/5 bg-[#111] shrink-0">
        <span data-testid="run-state" className={`text-[10px] font-mono font-bold uppercase tracking-wider ${color}`}>
          {label}
        </span>
        {instance.exitCode != null && (
          <span className="text-[10px] text-gray-500">exit {instance.exitCode}</span>
        )}
        {isDebugged && <DebugButtons />}
        <div className="flex-1" />
        {isActive(instance) && (
          <button
            type="button"
            title="Stop"
            className="p-1 text-gray-500 hover:text-red-400 transition-colors"
            onClick={() => stopInstance(instanceId)}
          >
            <Square size={11} />
          </button>
        )}
        <button
          type="button"
          title="Restart"
          className="p-1 text-gray-500 hover:text-white transition-colors"
          onClick={() => void restartInstance(instanceId)}
        >
          <RefreshCw size={11} />
        </button>
        <button
          type="button"
          title={isActive(instance) ? 'Stop and clear' : 'Clear'}
          className="p-1 text-gray-500 hover:text-white transition-colors"
          onClick={() => {
            stopInstance(instanceId)
            removeInstance(instanceId)
          }}
        >
          <Trash2 size={11} />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex">
        <RunTerminal instanceId={instanceId} />
        {isDebugged && <CallStack />}
      </div>
    </div>
  )
}
