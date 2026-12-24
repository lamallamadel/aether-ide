import type { ExtensionModule } from '../../types'
import { yamlNativeManifest } from './manifest'

export const yamlNativeExtension: ExtensionModule = {
  manifest: yamlNativeManifest,
  activate() {},
}
