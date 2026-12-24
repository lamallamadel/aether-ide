import { useEffect, useState } from 'react'
import { nativeReadTextRelative } from '../services/fileSystem/electronNativeWorkspace'

const REFRESH_MS = 5000

/** The branch in the text of `.git/HEAD`, or the short commit when no branch is checked out. */
export function branchOfHead(head: string | null): string | null {
  const text = head?.trim() ?? ''
  const branch = /^ref: refs\/heads\/(.+)$/.exec(text)
  if (branch) return branch[1]
  return /^[0-9a-f]{40,64}$/.test(text) ? text.slice(0, 7) : null
}

/** Null when the open folder is not the root of a repository. */
export function useGitBranch(rootPath: string | null): string | null {
  const [found, setFound] = useState<{ rootPath: string; branch: string | null } | null>(null)

  useEffect(() => {
    if (!rootPath) return
    let stopped = false
    const read = () =>
      void nativeReadTextRelative(rootPath, '.git/HEAD')
        .catch(() => null)
        .then((head) => {
          if (!stopped) setFound({ rootPath, branch: branchOfHead(head) })
        })
    read()
    const timer = window.setInterval(read, REFRESH_MS)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [rootPath])

  return found?.rootPath === rootPath ? found.branch : null
}
