import { Lock } from 'lucide-react'
import { useEditorStore } from '../state/editorStore'

/** Says why a file such as a module of the standard library cannot be changed. */
export function OutsideFileBar({ fileId }: { fileId: string }) {
  const isOutside = useEditorStore((s) => fileId in s.outsideFiles)
  if (!isOutside) return null
  return (
    <div role="note" className="flex items-center gap-2 px-3 py-1.5 text-xs border-b border-white/10 bg-[#141a24] text-gray-300 shrink-0">
      <Lock size={14} className="text-gray-400 shrink-0" />
      <span>This file is outside the open folder: it is read-only here.</span>
    </div>
  )
}
