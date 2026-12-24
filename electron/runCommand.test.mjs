// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { commandToSpawn, exitCodeOf } from './runCommand.mjs'

describe('commandToSpawn', () => {
  it.skipIf(process.platform === 'win32').each(['/bin/bash', undefined])('runs the command and keeps its code (%s)', (shell) => {
    const s = commandToSpawn({ command: `printf '%s' "é 'x' $V" "[$AETHER_RUN_COMMAND]"; exit 3`, env: { V: 'a "b"' } }, { platform: 'linux', shell })
    const r = spawnSync(s.file, s.args, { env: { ...process.env, ...s.env }, encoding: 'utf8' })
    expect(r.status).toBe(3)
    expect(r.stdout.endsWith(`é 'x' a "b"[]`)).toBe(true)
  })

  it('goes through WSL with its folder and variables', () => {
    const s = commandToSpawn({ command: 'wind run', cwd: '/w é', env: { A: "it's", 'B;x': '1' }, wsl: { distro: 'U' } }, { platform: 'win32' })
    expect(s.file).toBe('wsl.exe')
    expect(s.args.slice(0, 5)).toEqual(['-d', 'U', '--cd', '/w é', '--exec'])
    expect(s.args.at(-1)).toContain(`export A='it'\\''s'; wind run`)
    expect(s.args.at(-1)).not.toContain('B;x')
  })

  it('uses cmd.exe on Windows otherwise', () => {
    expect(commandToSpawn({ command: 'node "a b.js"' }, { platform: 'win32' })).toMatchObject({ file: 'cmd.exe', args: '/d /s /c "node "a b.js""' })
  })
})

it('a program ended by a signal has not succeeded', () => {
  expect(exitCodeOf({ exitCode: 0, signal: 11 })).toBe(139)
  expect(exitCodeOf({ exitCode: 4, signal: 0 })).toBe(4)
})
