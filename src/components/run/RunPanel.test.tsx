import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useRunStore } from '../../run/runStore'
import { useEditorStore } from '../../state/editorStore'
import type { RunInstance } from '../../run/types'
import { xtermMocks } from '../../test/setup'
import { RunPanel } from './RunPanel'

const instance: RunInstance = {
  id: 'i', configId: 'c', configName: 'Run: a.aether', state: 'running', ptyId: 'i', startedAt: '', outputLines: ['one'],
}
const store = () => useRunStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useRunStore.setState({
    instances: {}, bottomPanelOpen: false, activeBottomTabId: 'tab-terminal',
    bottomTabs: [{ id: 'tab-terminal', kind: 'terminal', label: 'Terminal', terminalSessionId: 0 }],
  })
  store().addInstance(instance)
  store().ensureRunTab(instance)
})

describe('RunPanel', () => {
  it('opens on the program that was just launched', () => {
    render(<RunPanel />)
    expect(screen.getByTestId('run-state')).toHaveTextContent('running')
    act(() => useEditorStore.setState((s) => ({ terminalSessionId: s.terminalSessionId + 1 })))
    expect(store().activeBottomTabId).toBe('tab-terminal')
  })

  it('writes each piece of output once, even when old ones are dropped', () => {
    render(<RunPanel />)
    act(() => { for (let i = 0; i < 2001; i++) store().appendOutput('i', `${i};`) })
    const text = xtermMocks.write.mock.calls.map((c: unknown[]) => c[0]).join('')
    expect(text).toBe('one' + Array.from({ length: 2001 }, (_, i) => `${i};`).join(''))
    expect(store().instances.i.outputLines).toHaveLength(2000)
  })

  it('tells how the program ended, and forgets it on Clear', () => {
    render(<RunPanel />)
    act(() => store().updateInstance('i', { state: 'stopped', exitCode: 0 }))
    expect(screen.getByTestId('run-state')).toHaveTextContent('finished')
    act(() => store().updateInstance('i', { state: 'error', exitCode: 139 }))
    expect(screen.getByText('exit 139')).toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Clear'))
    expect(store().instances).toEqual({})
    expect(store().bottomTabs).toHaveLength(1)
  })
})
