/** Reads a folder for the explorer. Used for local folders and, through UNC paths, for WSL. */
import fs from 'node:fs/promises'
import path from 'node:path'

const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', '.aether', 'dist', 'build',
  '.next', '.nuxt', '__pycache__', '.venv', 'venv',
])

/** `target` holds what these tools build, next to their project file. */
const BUILDS_IN_TARGET = ['Wind.toml', 'Cargo.toml']

export const LIMITS = {
  files: 10_000,
  depth: 64,
  fileBytes: 2 * 1024 * 1024,
  totalBytes: 100 * 1024 * 1024,
}
const PARALLEL_READS = 32
/** A folder with more entries starts closed: showing them all is slow. */
const MAX_SHOWN = 300

const LANGUAGES = {
  aether: 'aether', tsx: 'typescript', ts: 'typescript', mts: 'typescript', cts: 'typescript',
  jsx: 'javascript', js: 'javascript', mjs: 'javascript', cjs: 'javascript', json: 'json',
  md: 'markdown', mdx: 'markdown', html: 'html', htm: 'html', css: 'css', py: 'python',
  rs: 'rust', go: 'go', yaml: 'yaml', yml: 'yaml',
}
const languageOf = (name) => LANGUAGES[path.extname(name).slice(1).toLowerCase()]

/**
 * The text of a file, or why it cannot be edited. A file that would not be written back
 * byte for byte is not shown as text: saving it would damage it.
 * @returns {{ content: string, unavailable?: string }}
 */
export function decodeText(bytes) {
  if (bytes.includes(0)) return { content: '', unavailable: 'This is a binary file.' }
  try {
    return { content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
  } catch {
    return { content: '', unavailable: 'This file is not in UTF-8.' }
  }
}

const parentOf = (id) => (id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'root')

/** One file or folder of the open folder, as `readWorkspaceTree` would show it at `id`. */
export async function readWorkspaceEntry(full, id, limits = LIMITS) {
  const name = path.basename(full)
  if ((await fs.stat(full)).isDirectory()) {
    const { files, truncated } = await readWorkspaceTree(full, name, limits, id)
    return { node: { ...files[0], isOpen: false, parentId: parentOf(id) }, truncated }
  }
  const node = { id, name, type: 'file', language: languageOf(name), parentId: parentOf(id), content: '' }
  await loadText(node, full, limits, { total: 0 })
  return { node, truncated: false }
}

/** Changes when the file changes. */
const stampOf = ({ mtimeMs, size }) => `${mtimeMs}:${size}`

/** Fills `file.content` and `file.stamp`, or says why there is no text. */
async function loadText(file, full, limits, used) {
  try {
    const stat = await fs.stat(full)
    // Taken before the text: a change in between shows up at the next comparison.
    const { size } = stat
    if (size > limits.fileBytes) {
      file.unavailable = `This file is too large to edit here (${(size / 1024 / 1024).toFixed(1)} MB).`
    } else if (used.total + size > limits.totalBytes) {
      file.unavailable = 'Not loaded: the open folder holds too much text. Open a smaller folder.'
      used.truncated = true
    } else {
      used.total += size
      Object.assign(file, decodeText(await fs.readFile(full)))
      if (file.unavailable) used.total -= size
    }
    file.stamp = stampOf(stat)
  } catch {
    file.unavailable = 'This file cannot be read.'
  }
}

/** Runs `work` on each item, some at the same time. */
async function forAll(items, work) {
  let index = 0
  const next = async () => {
    while (index < items.length) await work(items[index++])
  }
  await Promise.all(Array.from({ length: PARALLEL_READS }, next))
}

/** The files and folders to show, without the text of the files. */
async function walk(rootAbs, rootName, limits, rootId) {
  const root = { id: rootId, name: rootName, type: 'folder', isOpen: true, children: [] }
  const found = []
  const unread = []
  let truncated = false

  // Level by level, so that a limit cuts the deepest files and not whole top folders.
  let level = [{ node: root, dir: rootAbs, prefix: rootId === 'root' ? '' : `${rootId}/` }]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > limits.depth) {
      truncated = true
      break
    }
    const next = []
    for (const { node, dir, prefix } of level) {
      let entries
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch (err) {
        if (depth === 0) throw err
        // A folder we may not read stays empty.
        if (err.code !== 'ENOENT') unread.push(node.id)
        continue
      }
      if (depth > 0 && entries.length > MAX_SHOWN) node.isOpen = false
      const hasBuilds = entries.some((entry) => BUILDS_IN_TARGET.includes(entry.name))
      for (const entry of entries) {
        const id = prefix + entry.name
        const parentId = prefix.slice(0, -1) || 'root'
        if (entry.isDirectory()) {
          if (EXCLUDED_DIRS.has(entry.name) || (hasBuilds && entry.name === 'target')) continue
          const folder = { id, name: entry.name, type: 'folder', stamp: 'folder', isOpen: depth < 2, parentId, children: [] }
          node.children.push(folder)
          next.push({ node: folder, dir: path.join(dir, entry.name), prefix: `${id}/` })
        } else if (entry.isFile()) {
          if (found.length >= limits.files) {
            truncated = true
            continue
          }
          const file = { id, name: entry.name, type: 'file', language: languageOf(entry.name), parentId, content: '' }
          node.children.push(file)
          found.push({ file, full: path.join(dir, entry.name) })
        }
      }
    }
    level = found.length >= limits.files && truncated ? [] : next
  }

  return { root, found, unread, truncated }
}

/** @returns {Promise<{ files: object[], truncated: boolean }>} */
export async function readWorkspaceTree(rootAbs, rootName, limits = LIMITS, rootId = 'root') {
  const { root, found, truncated } = await walk(rootAbs, rootName, limits, rootId)
  const used = { total: 0, truncated: false }
  await forAll(found, ({ file, full }) => loadText(file, full, limits, used))
  return { files: [root], truncated: truncated || used.truncated }
}

/** What `readWorkspaceTree` would load, as `Listing` in src/domain/diskChanges.ts. */
export async function listWorkspace(rootAbs, limits = LIMITS) {
  const { root, found, unread, truncated } = await walk(rootAbs, '', limits, 'root')
  const entries = []
  const addFolders = (node) => {
    for (const child of node.children) {
      if (child.type !== 'folder') continue
      entries.push([child.id, child.stamp])
      addFolders(child)
    }
  }
  addFolders(root)
  await forAll(found, async ({ file, full }) => {
    try {
      entries.push([file.id, stampOf(await fs.stat(full))])
    } catch (err) {
      if (err.code !== 'ENOENT') entries.push([file.id, ''])
    }
  })
  return { entries, unread, truncated }
}

/** Some files of the open folder, without those that cannot be read now. */
export async function readFiles(rootAbs, ids, limits = LIMITS) {
  const used = { total: 0, truncated: false }
  const files = ids
    .filter((id) => typeof id === 'string' && !id.split(/[/\\]/).includes('..'))
    .map((id) => {
      const name = path.posix.basename(id)
      return { id, name, type: 'file', language: languageOf(name), parentId: parentOf(id), content: '' }
    })
  await forAll(files, (file) => loadText(file, path.join(rootAbs, file.id), limits, used))
  return files.filter((file) => file.stamp !== undefined)
}
