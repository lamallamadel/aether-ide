import { Server } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useEditorStore } from '../../state/editorStore'
import { ThemedSelect } from '../ThemedSelect'
import { SettingRow } from './primitives'

export function ServerSettings() {
  const { lspMode, setLspMode, externalLspEndpoint, setExternalLspEndpoint, aetherServerPath, setAetherServerPath, languageServer } = useEditorStore(
    useShallow((s) => ({
      lspMode: s.lspMode,
      setLspMode: s.setLspMode,
      externalLspEndpoint: s.externalLspEndpoint,
      setExternalLspEndpoint: s.setExternalLspEndpoint,
      aetherServerPath: s.aetherServerPath,
      setAetherServerPath: s.setAetherServerPath,
      languageServer: s.languageServer,
    }))
  )

  return (
    <div className="space-y-6">
      <h3 id="settings-panel-servers" className="text-xs font-bold text-gray-500 uppercase tracking-widest">Servers</h3>
      <SettingRow icon={<Server size={16} />} title="LSP Mode" description="Automatic runs aether-lsp for Aether files in the desktop application, and falls back to the embedded analysis.">
        <ThemedSelect
          ariaLabel="Select LSP mode"
          value={lspMode === 'wsl' ? 'auto' : lspMode}
          onChange={(value) => setLspMode(value as 'embedded' | 'external' | 'auto')}
          options={[
            { value: 'auto', label: 'Automatic' },
            { value: 'embedded', label: 'Embedded' },
            { value: 'external', label: 'External' },
          ]}
        />
      </SettingRow>
      <SettingRow
        icon={<Server size={16} />}
        title="Path of aether-lsp"
        description="Leave empty to search for it: AETHER_LSP, AETHER_HOME, PATH, ~/.local/bin, ~/work/aether-lang/build. Used on this computer only."
      >
        <div>
          <input
            key={aetherServerPath}
            aria-label="Path of aether-lsp"
            defaultValue={aetherServerPath}
            // Not on each key: a new path restarts the server.
            onBlur={(e) => {
              if (e.target.value !== aetherServerPath) setAetherServerPath(e.target.value.trim())
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            placeholder="/path/to/aether-lsp"
            className="w-full bg-[#111111] border border-white/10 rounded px-3 py-2 text-sm text-gray-200 focus:outline-none"
          />
          {languageServer.status === 'failed' ? (
            <p role="alert" className="mt-1 text-xs text-red-300">{languageServer.detail}</p>
          ) : null}
        </div>
      </SettingRow>
      <SettingRow icon={<Server size={16} />} title="External endpoint (Aether/YAML)" description="HTTP endpoint for JSON-RPC bridge.">
        <input
          aria-label="External LSP endpoint"
          value={externalLspEndpoint}
          onChange={(e) => setExternalLspEndpoint(e.target.value)}
          placeholder="http://localhost:3001/lsp"
          className="w-full bg-[#111111] border border-white/10 rounded px-3 py-2 text-sm text-gray-200 focus:outline-none"
        />
      </SettingRow>
    </div>
  )
}
