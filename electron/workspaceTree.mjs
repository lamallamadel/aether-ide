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

/** Fills `file.content`, or says why it stays empty. */
async function loadText(file, full, limits, used) {
  try {
    const { size } = await fs.stat(full)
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
  } catch {
    file.unavailable = 'This file cannot be read.'
  }
}

/** @returns {Promise<{ files: object[], truncated: boolean }>} */
export async function readWorkspaceTree(rootAbs, rootName, limits = LIMITS, rootId = 'root') {
  const root = { id: rootId, name: rootName, type: 'folder', isOpen: true, children: [] }
  const found = []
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
        continue // A folder we may not read stays empty.
      }
      if (depth > 0 && entries.length > MAX_SHOWN) node.isOpen = false
      const hasBuilds = entries.some((entry) => BUILDS_IN_TARGET.includes(entry.name))
      for (const entry of entries) {
        const id = prefix + entry.name
        const parentId = prefix.slice(0, -1) || 'root'
        if (entry.isDirectory()) {
          if (EXCLUDED_DIRS.has(entry.name) || (hasBuilds && entry.name === 'target')) continue
          const folder = { id, name: entry.name, type: 'folder', isOpen: depth < 2, parentId, children: [] }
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

  const used = { total: 0, truncated: false }
  let index = 0
  const readNext = async () => {
    while (index < found.length) {
      const { file, full } = found[index++]
      await loadText(file, full, limits, used)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_READS }, readNext))
  return { files: [root], truncated: truncated || used.truncated }
}
