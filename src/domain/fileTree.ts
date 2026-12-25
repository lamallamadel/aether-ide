import type { FileNode } from './fileNode'

/** Why `name` cannot name a file or a folder, or null. */
export function nameProblem(name: string, onWindows: boolean): string | null {
  if (!name) return 'Type a name.'
  if (name === '.' || name === '..' || /[/\\]/.test(name)) return 'A name cannot contain / or \\.'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(name)) return 'This name is not valid.'
  if (onWindows && (/[<>:"|?*]/.test(name) || /[ .]$/.test(name))) return 'Windows does not accept this name.'
  return null
}

export const isInside = (id: string, folder: string) => id === folder || id.startsWith(`${folder}/`)
/** `id` after `from` became `to`. */
export const movedId = (id: string, from: string, to: string) => (isInside(id, from) ? to + id.slice(from.length) : id)

/** Adds `node` before the first of its type that comes after it in the alphabet. */
export function insertSorted(children: FileNode[], node: FileNode) {
  const at = children.findIndex((c) => c.type === node.type && c.name > node.name)
  children.splice(at < 0 ? children.length : at, 0, node)
}

/** Adds `node` before the first entry of the same type that comes after it in the alphabet. */
export function insertNode(nodes: FileNode[], folderId: string, node: FileNode): FileNode[] {
  return nodes.map((n) => {
    if (n.id === folderId && n.type === 'folder') {
      const children = [...(n.children ?? [])]
      insertSorted(children, node)
      return { ...n, isOpen: true, children }
    }
    return n.children && (n.id === 'root' || isInside(folderId, n.id))
      ? { ...n, children: insertNode(n.children, folderId, node) }
      : n
  })
}

const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase()

/** `node` and all it holds, with the paths they have once it is `to`. */
export function moveNode(node: FileNode, from: string, to: string, languageOf: (name: string) => string | undefined): FileNode {
  const id = movedId(node.id, from, to)
  const name = id.slice(id.lastIndexOf('/') + 1)
  return {
    ...node,
    id,
    name,
    // Not seen there yet.
    stamp: undefined,
    parentId: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : 'root',
    ...(node.type === 'file' && extensionOf(name) !== extensionOf(node.name) ? { language: languageOf(name) } : {}),
    ...(node.children ? { children: node.children.map((c) => moveNode(c, from, to, languageOf)) } : {}),
  }
}

export function countFiles(node: FileNode): number {
  return node.type === 'file' ? 1 : (node.children ?? []).reduce((sum, c) => sum + countFiles(c), 0)
}

/** `ids` without the open folder, nor what lies in another of them. */
export const outermost = (ids: string[]) =>
  ids.filter((id) => id !== 'root' && !ids.some((other) => other !== id && isInside(id, other)))

/** `a.ts`, then `a_copy.ts`, `a_copy2.ts`…: names that an Aether or Python import accepts. */
export function copyName(name: string, folder: boolean, count: number): string {
  if (count === 0) return name
  const dot = folder ? -1 : name.lastIndexOf('.')
  const at = dot > 0 ? dot : name.length
  return `${name.slice(0, at)}_copy${count === 1 ? '' : count}${name.slice(at)}`
}

export const allNodes = (nodes: FileNode[]): FileNode[] => nodes.flatMap((n) => [n, ...allNodes(n.children ?? [])])
