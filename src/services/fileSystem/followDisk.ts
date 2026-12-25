/** Compares the open folder with the disk while the window is visible. */
import { aetherLanguageServer } from '../../lsp/client/aetherLanguageServer'
import { useEditorStore } from '../../state/editorStore'

/** File events do not reach us from WSL, nor in a browser; comparing works everywhere. */
const PAUSE_MS = 2000
/** A comparison may use this part of the time at most: WSL and large folders are slow. */
const SHARE = 1 / 20

/** Returns a function that stops it. */
export function followDisk(): () => void {
  let timer: number | undefined
  let running = false
  let stopped = false
  let again = false

  const compare = async () => {
    window.clearTimeout(timer)
    if (stopped || document.visibilityState === 'hidden') return
    if (running) {
      again = true
      return
    }
    running = true
    again = false
    const start = performance.now()
    try {
      const { syncWithDisk, syncOutsideFiles } = useEditorStore.getState()
      const changed = [...(await syncWithDisk()), ...(await syncOutsideFiles())]
      if (changed.some((id) => id.endsWith('.aether'))) aetherLanguageServer.recheck()
    } catch (err) {
      // The folder is out of reach, for example because WSL stopped: what is open stays.
      console.debug('The open folder cannot be read', err)
    }
    running = false
    if (stopped) return
    if (again) void compare()
    else timer = window.setTimeout(() => void compare(), Math.max(PAUSE_MS, (performance.now() - start) / SHARE))
  }

  const now = () => void compare()
  window.addEventListener('focus', now)
  document.addEventListener('visibilitychange', now)
  timer = window.setTimeout(now, PAUSE_MS)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('focus', now)
    document.removeEventListener('visibilitychange', now)
  }
}
