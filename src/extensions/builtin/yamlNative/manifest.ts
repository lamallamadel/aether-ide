import type { ExtensionManifest } from '../../types'

export const yamlNativeManifest: ExtensionManifest = {
  id: 'yaml.native',
  name: 'YAML Native',
  description: 'Colours and basic syntax checks for YAML files.',
  version: '0.1.0',
  runtime: 'in-process',
  trusted: true,
  activationEvents: ['onStartup', 'onLanguage:yaml'],
  permissions: ['workspace.read', 'workspace.search'],
  contributes: {
    languages: [{ id: 'yaml', extensions: ['.yaml', '.yml'] }],
  },
}
