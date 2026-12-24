import type { ExtensionManifest } from '../../types'

export const aetherNativeManifest: ExtensionManifest = {
  id: 'aether.native',
  name: 'Aether Native',
  description: 'Colours, completion and Wind commands. Errors, types and definitions come from aether-lsp.',
  version: '0.1.0',
  runtime: 'in-process',
  trusted: true,
  activationEvents: ['onStartup', 'onLanguage:aether'],
  permissions: ['workspace.read', 'workspace.search'],
  contributes: {
    commands: [
      { id: 'aether.openMissionControl', title: 'Aether: Open Mission Control' },
      { id: 'wind.build', title: 'Wind: build' },
      { id: 'wind.run', title: 'Wind: run' },
      { id: 'wind.check', title: 'Wind: check' },
      { id: 'wind.test', title: 'Wind: test' },
    ],
    languages: [{ id: 'aether', extensions: ['.aether'] }],
  },
}
