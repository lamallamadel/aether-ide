import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useDebugStore } from '../debug/debugStore'
import { useRunStore } from '../run/runStore'
import { useEditorStore } from '../state/editorStore'
import { CodeEditor } from './CodeEditor'
import { RunOutputPane } from './run/RunOutputPane'

vi.setConfig({ testTimeout: 20_000 })
const show = (fileId: string) =>
  render(<CodeEditor fileId={fileId} value={'one\ntwo\nthree\n'} onChange={() => {}} fontSizePx={14} fontFamily="m" theme="Aether" wordWrap={false} />)
const frame = { name: 'f', path: '/w/a.aether', fileId: 'a.aether', line: 2 }

beforeEach(() => {
  useEditorStore.setState({ breakpoints: {}, outsideFiles: {} })
  useDebugStore.setState({ instanceId: null, status: 'ended', frames: [], selected: 0, message: undefined })
})

it('marks the breakpoints and the line where the program stopped', () => {
  const { container } = show('a.aether')
  expect(container.querySelector('.cm-breakpoint')).toBeNull()
  act(() => useEditorStore.getState().toggleBreakpoint('a.aether', 3))
  expect(container.querySelectorAll('.cm-breakpoint')).toHaveLength(1)
  act(() => useDebugStore.setState({ instanceId: 'i', status: 'paused', frames: [frame] }))
  expect(container.querySelector('.cm-debug-line')?.textContent).toBe('two')
  act(() => useDebugStore.setState({ status: 'running', frames: [] }))
  expect(container.querySelector('.cm-debug-line')).toBeNull()
})

it('offers breakpoints in Aether files only', () => {
  expect(show('a.json').container.querySelector('.cm-breakpoint-gutter')).toBeNull()
  expect(show('a.aether').container.querySelector('.cm-breakpoint-gutter')).not.toBeNull()
})

it('shows the callers and the buttons of the program being debugged', () => {
  useRunStore.setState({ instances: { i: { id: 'i', configId: 'c', configName: 'a', state: 'running', startedAt: '', outputLines: [], debug: true } } })
  const next = vi.fn()
  const selectFrame = vi.fn()
  useDebugStore.setState({ instanceId: 'i', status: 'paused', message: 'SIGSEGV: Segmentation fault', frames: [frame, { ...frame, name: 'main', line: 9 }], next, selectFrame })
  render(<RunOutputPane instanceId="i" />)
  expect(screen.getByTestId('run-state')).toHaveTextContent('paused')
  expect(screen.getByText(/SIGSEGV/)).toBeInTheDocument()
  fireEvent.click(screen.getByTitle('Step Over (F10)'))
  expect(next).toHaveBeenCalled()
  fireEvent.click(screen.getByText('main'))
  expect(selectFrame).toHaveBeenCalledWith(1)
  act(() => useDebugStore.setState({ status: 'running', frames: [] }))
  expect(screen.getByTitle('Step Over (F10)')).toBeDisabled()
  expect(screen.getByTitle('Pause (F6)')).toBeEnabled()
})
