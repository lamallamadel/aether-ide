import { Puzzle } from 'lucide-react'
import { useExtensions } from './useExtensions'

export function ExtensionDetailView({ extId }: { extId: string }) {
  const entry = useExtensions().find((e) => e.module.manifest.id === extId)

  if (!entry) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-500">
        <p>Extension "{extId}" not found.</p>
      </div>
    )
  }
  const { manifest } = entry.module

  return (
    <div className="flex flex-col h-full bg-[#1a1a1a] overflow-y-auto custom-scrollbar">
      <div className="px-6 py-5 border-b border-white/5 bg-[#151515] flex items-start gap-4">
        <div className="w-14 h-14 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
          <Puzzle size={28} className="text-purple-400" />
        </div>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-white">{manifest.name}</h2>
          <p className="text-sm text-gray-400 mt-1">{manifest.description}</p>
          <p className="text-xs text-gray-500 mt-2">Part of the editor</p>
          {entry.lastError ? <p className="text-xs text-red-400 mt-2">{entry.lastError}</p> : null}
        </div>
      </div>
      {manifest.contributes?.languages?.length ? (
        <div className="p-6">
          <h3 className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-2">Files</h3>
          {manifest.contributes.languages.map((language) => (
            <div key={language.id} className="text-sm text-gray-200 font-mono">
              {language.extensions.join(', ')}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
