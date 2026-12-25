// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMessageReader, encodeMessage, findServer, realRoot, startServer, wslArguments } from './lspProcess.mjs'

let dir
const program = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  chmodSync(file, 0o755)
  return file
}
beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'aether lsp é '))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('createMessageReader', () => {
  it('reads messages with accents, whatever the size of the pieces', () => {
    const messages = [{ id: 1, text: 'éàü 漢字 🎄' }, { id: 2 }, { id: 3, text: 'é' }]
    const bytes = Buffer.concat(messages.map(encodeMessage))
    for (const size of [1, 7, bytes.length]) {
      const got = []
      const read = createMessageReader((m) => got.push(m))
      for (let i = 0; i < bytes.length; i += size) read(bytes.subarray(i, i + size))
      expect(got).toEqual(messages)
    }
  })

  it('goes on after text that is not a message', () => {
    const got = []
    const read = createMessageReader((m) => got.push(m))
    read(Buffer.from('Welcome!\r\n\r\nhello\n'))
    read(encodeMessage({ id: 1 }))
    read(Buffer.from('Content-Length: 3\r\n\r\n{x}'))
    read(encodeMessage({ id: 2 }))
    expect(got).toEqual([{ id: 1 }, { id: 2 }])
  })
})

describe.skipIf(process.platform === 'win32')('running a server', () => {
  const run = (options) =>
    new Promise((resolve) => {
      const messages = []
      const server = startServer(options, {
        onMessage: (m) => {
          messages.push(m)
          server.stop()
        },
        onExit: (exit) => resolve({ messages, ...exit }),
      })
      server.send({ id: 1, text: 'é' })
    })
  const echo = `#!${process.execPath}\nprocess.stdin.once('data', (d) => process.stdout.write(d)); process.stdin.on('end', () => process.exit(0))\n`

  it('finds it in AETHER_HOME, in PATH and next to aether-core, and tries only the configured path', () => {
    const at = (...parts) => program(path.join(dir, ...parts, 'aether-lsp'), '#!/bin/sh\n')
    const home = path.join(dir, 'nobody')
    const find = (env, configured) => findServer(configured, { env, home, platform: 'linux' })
    expect(find({ PATH: '' })).toBeNull()
    const inPath = at('path')
    expect(find({ PATH: `relative:${path.dirname(inPath)}` })).toBe(inPath)
    const sibling = at('aether-lang', 'build')
    expect(find({ PATH: '', AETHER_HOME: path.join(dir, 'aether-core') })).toBe(sibling)
    expect(find({ PATH: path.dirname(inPath) }, '/nope/aether-lsp')).toBeNull()
    expect(find({ PATH: path.dirname(inPath) }, dir)).toBeNull()
    const own = program(path.join(home, 'x', 'lsp'), '')
    expect(find({}, '~/x/lsp')).toBe(own)
  })

  it('exchanges messages and stops when asked', async () => {
    const serverPath = program(path.join(dir, 'echo server'), echo)
    expect(await run({ serverPath })).toMatchObject({ messages: [{ id: 1, text: 'é' }], code: 0 })
  })

  it('finds the real folder behind a link, here and in a distribution', async () => {
    const real = path.join(realpathSync(dir), 'real é')
    mkdirSync(real)
    const root = path.join(dir, 'link')
    symlinkSync(real, root)
    const wslCommand = program(path.join(dir, 'wsl real'), '#!/bin/sh\nshift 3\nexec "$@"\n')
    expect(await realRoot({ root })).toBe(real)
    expect(await realRoot({ root, distro: 'Ubuntu', wslCommand })).toBe(real)
    expect(await realRoot({ root: '/nope' })).toBe('/nope')
    expect(await realRoot({ root, distro: 'Ubuntu', wslCommand: '/nope' })).toBe(root)
  })

  it('reports why a server stopped', async () => {
    const serverPath = program(path.join(dir, 'broken'), '#!/bin/sh\necho "missing library" >&2\nexit 3\n')
    expect(await run({ serverPath })).toMatchObject({ messages: [], code: 3, reason: 'missing library' })
    expect(() => startServer({ serverPath: '/nope' }, {})).toThrow('aether-lsp not found: /nope')
  })

  it('runs in a distribution, with spaces in the path', async () => {
    // Stands for wsl.exe: drops "-d NAME --exec" and runs the rest.
    const wslCommand = program(path.join(dir, 'wsl'), '#!/bin/sh\nshift 3\nexec "$@"\n')
    const serverPath = program(path.join(dir, 'echo server'), echo)
    expect(wslArguments('Ubuntu', serverPath).slice(0, 3)).toEqual(['-d', 'Ubuntu', '--exec'])
    expect(await run({ distro: 'Ubuntu', serverPath, wslCommand })).toMatchObject({ messages: [{ id: 1, text: 'é' }], code: 0 })
    expect(await run({ distro: 'Ubuntu', serverPath: '/nope', wslCommand })).toMatchObject({ code: 127, reason: 'aether-lsp not found' })
  })
})
