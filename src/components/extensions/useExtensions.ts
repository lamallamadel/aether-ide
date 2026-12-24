import { useSyncExternalStore } from 'react'
import { extensionHost } from '../../extensions/host'

export function useExtensions() {
  return useSyncExternalStore(
    (changed) => extensionHost.onChange(changed),
    () => extensionHost.getSnapshot()
  )
}
