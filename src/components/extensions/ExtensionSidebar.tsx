import { Puzzle } from 'lucide-react'
import { useEditorStore } from '../../state/editorStore'
import { useExtensions } from './useExtensions'

/** The extensions that are part of the editor. There is no way to add others yet. */
export function ExtensionSidebar() {
  const openExtensionDetail = useEditorStore((s) => s.openExtensionDetail)
  const extensions = useExtensions()

  return (
    <div className="flex flex-col h-full">
      <div className="h-9 flex items-center px-4 text-xs font-bold tracking-wider text-gray-500 uppercase border-b border-white/5 shrink-0">
        Extensions
      </div>
      <div className="flex-1 overflow-y-auto custom-scrollbar py-1">
        {extensions.map(({ module: { manifest } }) => (
          <button
            key={manifest.id}
            type="button"
            className="w-full flex items-start gap-3 px-3 py-2.5 text-left hover:bg-white/5 transition-colors"
            onClick={() => openExtensionDetail(manifest.id)}
          >
            <Puzzle size={16} className="text-purple-400 shrink-0 mt-0.5" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-gray-200 truncate">{manifest.name}</span>
              <span className="block text-xs text-gray-500">{manifest.description}</span>
            </span>
          </button>
        ))}
        <p className="px-3 py-3 text-xs text-gray-600">These come with the editor. Installing others is not possible yet.</p>
      </div>
    </div>
  )
}
