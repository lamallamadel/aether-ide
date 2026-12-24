/** Creates, renames, moves and deletes what the explorer shows, for local folders and WSL (UNC paths). */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { readWorkspaceEntry } from './workspaceTree.mjs'

const run = promisify(execFile)

/** The absolute path of an entry; never the open folder itself, nor anything outside it. */
export function resolveEntry(root, relative) {
  const parts = String(relative).replaceAll('\\', '/').split('/').filter(Boolean)
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) throw new Error('Invalid path')
  return path.join(path.resolve(root), ...parts)
}

const statOrNull = async (file) => {
  try {
    return await fs.lstat(file, { bigint: true })
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

const failure = (reason, error) => ({ ok: false, reason, error })
const exists = (file) => failure('exists', `"${path.basename(file)}" already exists.`)

/**
 * @param {{ op: 'createFolder' | 'createFile' | 'rename' | 'copy' | 'delete', root: string, path: string, to?: string,
 *   permanent?: boolean, distro?: string, linuxRoot?: string }} request
 * @param {{ trash: (file: string) => Promise<void>, wslCommand?: string }} system
 * @returns {Promise<{ ok: true } | { ok: false, reason: 'exists' | 'missing' | 'noTrash' | 'failed', error: string }>}
 */
export async function changeEntry(request, { trash, wslCommand = 'wsl.exe' }) {
  try {
    const full = resolveEntry(request.root, request.path)

    if (request.op === 'createFolder' || request.op === 'createFile') {
      // Neither accepts what is already there: mkdir is not recursive, `wx` needs a new file.
      try {
        if (request.op === 'createFile') await fs.writeFile(full, '', { flag: 'wx' })
        else await fs.mkdir(full)
      } catch (err) {
        if (err.code === 'EEXIST') return exists(full)
        throw err
      }
      return { ok: true }
    }

    const source = await statOrNull(full)
    if (!source) return failure('missing', `"${request.path}" is no longer on the disk.`)

    if (request.op === 'rename') {
      const target = resolveEntry(request.root, request.to)
      if (target.startsWith(full + path.sep)) return failure('failed', 'A folder cannot be moved into itself.')
      // rename() replaces a file without a word. The same entry under another
      // name is a change of case on a disk that ignores case.
      const there = await statOrNull(target)
      const onlyCase = target.toLowerCase() === full.toLowerCase()
      if (there && !(onlyCase && there.ino === source.ino && there.dev === source.dev)) return exists(target)
      await fs.rename(full, target)
      return { ok: true }
    }

    if (request.op === 'copy') {
      const inLinux = (file) => path.posix.join(request.linuxRoot, ...path.relative(request.root, file).split(path.sep))
      return await copyTo(resolveEntry(request.root, request.to), request.to, full, (from, to) =>
        // Through the UNC path, Windows does not see Linux links as links.
        request.distro ? run(wslCommand, ['-d', request.distro, '--exec', 'cp', '-aT', '--', inLinux(from), inLinux(to)], { windowsHide: true }) : copyAll(from, to)
      )
    }

    if (request.op === 'delete') {
      if (!request.permanent) {
        try {
          await trash(full)
        } catch (err) {
          return failure('noTrash', err.message)
        }
      } else if (request.distro) {
        // Through the UNC path, Windows does not see Linux links as links.
        const linuxPath = path.posix.join(request.linuxRoot, ...request.path.split('/'))
        await run(wslCommand, ['-d', request.distro, '--exec', 'rm', '-rf', '--', linuxPath], { windowsHide: true })
      } else {
        await fs.rm(full, { recursive: true })
      }
      return (await statOrNull(full)) ? failure('failed', `"${request.path}" could not be deleted.`) : { ok: true }
    }
    throw new Error('Unknown operation')
  } catch (err) {
    return failure('failed', err.message)
  }
}

const copyAll = (from, to) => fs.cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true })

/** Copies `source` to `target`, which must not exist, and returns what the explorer shows of it. */
async function copyTo(target, id, source, copy) {
  if (await statOrNull(target)) return exists(target)
  if (`${await fs.realpath(path.dirname(target))}${path.sep}`.startsWith(source + path.sep)) {
    return failure('failed', 'A folder cannot be copied into itself.')
  }
  // Under another name until all is there: a copy that fails leaves nothing behind.
  const staged = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}-${Date.now()}.copy`)
  try {
    await copy(source, staged)
    if (await statOrNull(target)) return exists(target)
    await fs.rename(staged, target)
  } finally {
    await fs.rm(staged, { recursive: true, force: true }).catch(() => undefined)
  }
  return { ok: true, ...(await readWorkspaceEntry(target, id)) }
}

/**
 * Copies a file or a folder of this computer into the folder `folder` ('' for the open folder).
 * @param {{ root: string, folder: string, source: string }} request
 */
export async function importEntry({ root, folder, source }) {
  try {
    const id = folder ? `${folder}/${path.basename(source)}` : path.basename(source)
    return await copyTo(resolveEntry(root, id), id, await fs.realpath(source), copyAll)
  } catch (err) {
    return failure('failed', err.message)
  }
}
