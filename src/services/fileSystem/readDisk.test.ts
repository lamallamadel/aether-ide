import { expect, it } from 'vitest'
import { lookAtDisk } from './readDisk'

const file = (name: string, text: string, lastModified: number) => ({
  kind: 'file', name, getFile: async () => ({ size: text.length, lastModified, arrayBuffer: async () => new TextEncoder().encode(text).buffer }),
})
const dir = (name: string, entries: object[]) => ({ kind: 'directory', name, async *values() { yield* entries } })

it('compares and reads a folder that a browser opened', async () => {
  const gone = { kind: 'file', name: 'gone', getFile: async () => { throw new DOMException('no', 'NotFoundError') } }
  const handle = dir('w', [dir('src', [file('a.ts', 'text', 5)]), gone]) as unknown as FileSystemDirectoryHandle
  const disk = (await lookAtDisk({ handle }))!
  expect(disk.listing).toEqual({ entries: [['src', 'folder'], ['src/a.ts', '5:4'], ['gone', '']], truncated: false, unread: [] })
  const { nodes, fileHandles } = await disk.read(['src/a.ts', 'gone'])
  expect(nodes).toMatchObject([{ id: 'src/a.ts', content: 'text', stamp: '5:4', parentId: 'src', language: 'typescript' }])
  expect(fileHandles).toHaveProperty(['src/a.ts'])
})
