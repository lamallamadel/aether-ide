import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const KEY = 'aether-ide.display'
/** The store as a window that was just opened finds it. */
const freshStore = async () => {
  vi.resetModules()
  return (await import('./editorStore')).useEditorStore
}
beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it('finds the display settings again in a new window', async () => {
  const first = (await freshStore()).getState()
  first.setEditorFontSizePx(18)
  first.setEditorFontFamily('Fira Code')
  first.setEditorTheme('Nord')
  first.setIdeThemeColor('teal')
  first.toggleEditorWordWrap()
  first.toggleEditorMinimap()
  expect((await freshStore()).getState()).toMatchObject({
    editorFontSizePx: 18, editorFontFamily: 'Fira Code', editorTheme: 'Nord', ideThemeColor: 'teal', editorWordWrap: true, editorMinimap: false,
  })
})

it('ignores what it cannot use', async () => {
  localStorage.setItem(KEY, '{"editorFontSizePx":9000,"editorTheme":3,"editorWordWrap":"yes","ideThemeColor":"teal","files":[]}')
  const state = (await freshStore()).getState()
  expect(state).toMatchObject({ editorFontSizePx: 14, editorTheme: 'Aether', editorWordWrap: false, ideThemeColor: 'teal' })
  expect(state.files).not.toEqual([])
  localStorage.setItem(KEY, 'not json')
  expect((await freshStore()).getState().editorFontSizePx).toBe(14)
})

it('writes only when a display setting changes, and works without storage', async () => {
  const store = await freshStore()
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('no storage') })
  store.getState().toggleSidebar()
  expect(write).not.toHaveBeenCalled()
  store.getState().setEditorTheme('Monokai')
  expect(write).toHaveBeenCalledOnce()
  expect(store.getState().editorTheme).toBe('Monokai')
})
