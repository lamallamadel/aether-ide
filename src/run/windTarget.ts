/** Finds what `wind run` must run for a given source file. */
import type { FileNode } from '../domain/fileNode'

export type WindTarget = {
  /** Folder of the package, relative to the workspace; empty for its root. */
  folder: string
  name: string
  /** Set when the package has several programs. */
  bin?: string
}

const findFile = (nodes: FileNode[], id: string): FileNode | null => {
  for (const node of nodes) {
    if (node.type === 'file' && node.id === id) return node
    const inside = node.children ? findFile(node.children, id) : null
    if (inside) return inside
  }
  return null
}

type Manifest = { packageName: string | null; bins: { name?: string; path?: string }[] }

/** Reads the few keys needed from a Wind.toml. */
export function readManifest(text: string): Manifest {
  const manifest: Manifest = { packageName: null, bins: [] }
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*(\[\[?[^\]]+\]\]?)\s*(#.*)?$/.exec(line)
    if (header) {
      section = header[1].replace(/\s/g, '')
      if (section === '[package]') manifest.packageName ??= ''
      if (section === '[[bin]]') manifest.bins.push({})
      continue
    }
    const entry = /^\s*(name|path)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line)
    if (!entry) continue
    const value = entry[2] ?? entry[3]
    if (section === '[package]' && entry[1] === 'name') manifest.packageName = value
    if (section === '[[bin]]') manifest.bins[manifest.bins.length - 1][entry[1] as 'name' | 'path'] = value
  }
  return manifest
}

/** Where `wind build` puts the program of a configuration, from the folder it runs in. */
export function windProgramOf(files: FileNode[], cwd: string, manifestPath: string, bin: string | undefined): string {
  const id = [...cwd.split('/'), ...manifestPath.split('/')].filter((part) => part && part !== '.').join('/')
  const manifest = findFile(files, id)
  if (!manifest) throw new Error(`${id} was not found in the open folder`)
  const { packageName, bins } = readManifest(manifest.content ?? '')
  const name = bin || (bins.length === 1 ? bins[0].name : undefined) || packageName
  if (!packageName || !name || (bins.length > 1 && !bin)) throw new Error(`${id} does not tell which program to debug`)
  const slash = manifestPath.lastIndexOf('/')
  return `${slash < 0 ? '.' : manifestPath.slice(0, slash)}/target/debug/${name}`
}

/** Null if the file is in no package, or if its package cannot tell which program to run. */
export function windTargetOf(files: FileNode[], fileId: string): WindTarget | null {
  const parts = fileId.split('/')
  for (let depth = parts.length - 1; depth >= 0; depth--) {
    const folder = parts.slice(0, depth).join('/')
    const manifest = findFile(files, folder ? `${folder}/Wind.toml` : 'Wind.toml')
    if (!manifest) continue
    const { packageName, bins } = readManifest(manifest.content ?? '')
    if (packageName === null) return null
    const source = parts.slice(depth).join('/')
    const bin = bins.find((b) => b.path?.replace(/^\.\//, '') === source)
    if (bins.length > 1 && !bin?.name) return null
    const name = bin?.name ?? (packageName || folder || fileId)
    return { folder, name, ...(bins.length > 1 ? { bin: bin?.name } : {}) }
  }
  return null
}
