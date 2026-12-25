import { beforeEach, expect, it } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { useEditorStore } from '../state/editorStore'

const file = (id: string, content: string): FileNode => ({ id, name: id, type: 'file', content })
const store = () => useEditorStore.getState()
const lines = (id = 'a.aether') => (store().breakpoints[id] ?? []).map((b) => b.line)
const openFolder = (root: string) =>
  useEditorStore.setState((s) => ({
    workspaceEpoch: s.workspaceEpoch + 1, workspaceRootPath: root, remoteConnection: null, outsideFiles: {},
    files: [file('a.aether', 'one\ntwo\nthree\n')], openFiles: ['a.aether'], activeFileId: 'a.aether',
  }))

beforeEach(() => {
  window.localStorage.clear()
  openFolder('/w')
})

it('sets and removes a breakpoint', () => {
  store().toggleBreakpoint('a.aether', 3)
  store().toggleBreakpoint('a.aether', 1)
  expect(lines()).toEqual([1, 3])
  store().toggleBreakpoint('a.aether', 3)
  expect(lines()).toEqual([1])
})

it('follows its line when the text changes', () => {
  store().toggleBreakpoint('a.aether', 3)
  const { id } = store().breakpoints['a.aether'][0]
  store().setFileContent('a.aether', 'zero\none\ntwo\nthree\n')
  expect(store().breakpoints['a.aether']).toEqual([{ id, line: 4 }])
})

it('keeps one breakpoint when two lines become one', () => {
  store().toggleBreakpoint('a.aether', 2)
  store().toggleBreakpoint('a.aether', 3)
  store().setFileContent('a.aether', 'one\n')
  expect(lines().length).toBe(1)
})

it('comes back with its folder, and not in another one', () => {
  store().toggleBreakpoint('a.aether', 2)
  openFolder('/other')
  expect(lines()).toEqual([])
  openFolder('/w')
  expect(lines()).toEqual([2])
})

it('keeps the condition of a breakpoint, also when its line moves', () => {
  store().toggleBreakpoint('a.aether', 2)
  const { id } = store().breakpoints['a.aether'][0]
  store().setBreakpointCondition('a.aether', 2, ' n == 3 ')
  // gdb takes a new condition as a new breakpoint.
  expect(store().breakpoints['a.aether']).toEqual([{ id: expect.any(Number), line: 2, condition: 'n == 3' }])
  expect(store().breakpoints['a.aether'][0].id).not.toBe(id)
  store().setFileContent('a.aether', 'zero\none\ntwo\nthree\n')
  openFolder('/other')
  openFolder('/w')
  expect(store().breakpoints['a.aether']).toMatchObject([{ line: 3, condition: 'n == 3' }])
  store().setBreakpointCondition('a.aether', 3, '')
  expect(store().breakpoints['a.aether'][0].condition).toBeUndefined()
  store().setBreakpointCondition('a.aether', 1, 'n > 1')
  expect(lines()).toEqual([1, 3])
})

it('reads the breakpoints kept by the version before conditions', () => {
  window.localStorage.setItem('aether-ide.breakpoints', JSON.stringify({ ':/old': { 'a.aether': [2, 'x', 3] } }))
  openFolder('/old')
  expect(lines()).toEqual([2, 3])
})
