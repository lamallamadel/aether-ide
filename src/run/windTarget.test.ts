import { describe, expect, it } from 'vitest'
import type { FileNode } from '../domain/fileNode'
import { readManifest, windTargetOf } from './windTarget'

const file = (id: string, content = ''): FileNode => ({ id, name: id, type: 'file', content })
const two = '[package]\nname = "p" # x\n[[bin]]\nname = "one"\npath = "src/one.aether"\n[[ bin ]]\nname = \'two\'\npath = "./src/two.aether"\n'

describe('windTargetOf', () => {
  it('takes the nearest package', () => {
    const files = [file('Wind.toml', '[workspace]\nmembers = []'), { id: 'a', name: 'a', type: 'folder', children: [file('a/Wind.toml', two)] } as FileNode]
    expect(windTargetOf(files, 'a/src/two.aether')).toEqual({ folder: 'a', name: 'two', bin: 'two' })
    expect(windTargetOf(files, 'a/src/helper.aether')).toBeNull()
    expect(windTargetOf(files, 'loose.aether')).toBeNull()
  })

  it('runs the package of a helper when there is only one program', () => {
    const files = [file('Wind.toml', '[package]\r\nname = "p"\r\n[[bin]]\r\nname = "app"\r\npath = "src/main.aether"\r\n')]
    expect(windTargetOf(files, 'src/helper.aether')).toEqual({ folder: '', name: 'p' })
    expect(windTargetOf([], 'main.aether')).toBeNull()
  })

  it('does not mix the names of sections', () => {
    expect(readManifest('[dependencies]\nname = "no"\n[package]\nversion = "1"')).toEqual({ packageName: '', bins: [] })
  })
})
