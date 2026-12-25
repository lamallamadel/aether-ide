/**
 * What the application itself does on the disk. A comparison with the disk that ran
 * at the same time saw it half done, and must be dropped.
 */
let started = 0
let running = 0

export async function diskWork<T>(work: () => Promise<T>): Promise<T> {
  started++
  running++
  try {
    return await work()
  } finally {
    running--
  }
}

/** Returns a function that tells if nothing was done since; null while something is being done. */
export function watchDiskWork(): (() => boolean) | null {
  if (running > 0) return null
  const before = started
  return () => started === before
}
