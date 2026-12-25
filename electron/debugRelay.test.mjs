// @vitest-environment node
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { relayToSpawn, startRelay } from './debugRelay.mjs'

const newId = () => `test-${Math.random().toString(36).slice(2)}-${process.pid}`

describe('relayToSpawn', () => {
  it('goes through WSL on Windows only', () => {
    const here = relayToSpawn({ id: 'abcdefgh', root: '/w é' }, 'linux')
    expect(here).toMatchObject({ file: 'sh', cwd: '/w é' })
    const there = relayToSpawn({ id: 'abcdefgh', root: '/w é', distro: 'U' }, 'win32')
    expect(there.file).toBe('wsl.exe')
    expect(there.args.slice(0, 6)).toEqual(['-d', 'U', '--cd', '/w é', '--exec', 'sh'])
    expect(there.cwd).toBeUndefined()
  })

  it('refuses an id that could lead elsewhere', () => {
    expect(() => relayToSpawn({ id: '../../etc', root: '/' }, 'linux')).toThrow()
  })
})

describe.skipIf(process.platform === 'win32')('the relay', () => {
  let dir
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'aether relay é '))
    mkdirSync(path.join(dir, 'real'))
    symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const open = async (id) => {
    const lines = []
    let ended
    const end = new Promise((resolve) => { ended = resolve })
    let relay
    const ready = await new Promise((resolve, reject) => {
      relay = startRelay({ id, root: path.join(dir, 'link') }, {
        onReady: resolve, onLine: (l) => lines.push(l), onEnd: (e) => { ended(e); reject(new Error(JSON.stringify(e))) },
      })
    })
    return { relay, ready, lines, end }
  }

  it('carries whole lines both ways, tells the real folder, and leaves nothing behind', async () => {
    const { relay, ready, lines, end } = await open(newId())
    expect(ready.root).toBe(realpathSync(path.join(dir, 'real')))
    const other = spawn('sh', ['-c', 'while read -r l; do echo "got $l"; [ "$l" = bye ] && exit; done < "$1/in" > "$1/out"', 'sh', ready.folder])
    relay.send('é 1')
    relay.send('bye')
    await new Promise((resolve) => other.on('exit', resolve))
    relay.stop()
    await end
    expect(lines).toEqual(['got é 1', 'got bye'])
    expect(existsSync(ready.folder)).toBe(false)
  })

  it('ends even if no debugger ever came', async () => {
    const { relay, ready, end } = await open(newId())
    relay.stop()
    await end
    expect(existsSync(ready.folder)).toBe(false)
  })

  it('does not take a folder that exists', async () => {
    const id = newId()
    const { relay, end } = await open(id)
    await expect(open(id)).rejects.toThrow()
    relay.stop()
    await end
  })
})
