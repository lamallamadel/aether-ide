import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { aetherLanguageServer } from '../../lsp/client/aetherLanguageServer'
import { useEditorStore } from '../../state/editorStore'
import { followDisk } from './followDisk'

const sync = vi.fn(async (): Promise<string[]> => [])
const visible = vi.spyOn(document, 'visibilityState', 'get')
let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  sync.mockReset().mockResolvedValue([])
  visible.mockReturnValue('visible')
  useEditorStore.setState({ syncWithDisk: sync })
  stop = followDisk()
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})

it('compares again and again, also after a failure', async () => {
  sync.mockRejectedValueOnce(new Error('gone'))
  await vi.advanceTimersByTimeAsync(6100)
  expect(sync).toHaveBeenCalledTimes(3)
  stop()
  await vi.advanceTimersByTimeAsync(6000)
  expect(sync).toHaveBeenCalledTimes(3)
})

it('rests while the window is hidden, and compares as soon as it is back', async () => {
  visible.mockReturnValue('hidden')
  await vi.advanceTimersByTimeAsync(10_000)
  expect(sync).not.toHaveBeenCalled()
  visible.mockReturnValue('visible')
  window.dispatchEvent(new Event('focus'))
  expect(sync).toHaveBeenCalledTimes(1)
})

it('leaves time for the rest when comparing is slow', async () => {
  sync.mockImplementation(() => new Promise((done) => setTimeout(() => done([]), 1000)))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(sync).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(4000)
  expect(sync).toHaveBeenCalledTimes(2)
})

it('has open Aether files examined again when one changed', async () => {
  const recheck = vi.spyOn(aetherLanguageServer, 'recheck')
  sync.mockResolvedValueOnce(['a.md']).mockResolvedValueOnce(['lib/util.aether'])
  const outside = vi.fn(async () => [] as string[])
  useEditorStore.setState({ syncOutsideFiles: outside })
  await vi.advanceTimersByTimeAsync(2100)
  expect(recheck).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(2100)
  expect(recheck).toHaveBeenCalledTimes(1)
  outside.mockResolvedValueOnce(['/lib/std/math.aether'])
  await vi.advanceTimersByTimeAsync(2100)
  expect(recheck).toHaveBeenCalledTimes(2)
})
