import { FileWarning } from 'lucide-react'
import { useEditorStore } from '../state/editorStore'

const button = 'px-2 py-0.5 rounded bg-white/10 hover:bg-white/20'

/** Asks what to do with a file that another program changed or deleted. */
export function DiskVersionBar({ fileId }: { fileId: string }) {
  const version = useEditorStore((s) => s.diskVersions[fileId])
  const isUnsaved = useEditorStore((s) => fileId in s.unsavedFiles)
  if (version === undefined) return null
  const { takeDiskVersion, keepMyVersion, requestCloseFile } = useEditorStore.getState()
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs border-b border-amber-500/30 bg-[#251d10] text-gray-200 shrink-0">
      <FileWarning size={14} className="text-amber-400 shrink-0" />
      <span>
        {version
          ? 'Another program changed this file, and you have unsaved changes.'
          : `This file was deleted from the disk.${isUnsaved ? ' You have unsaved changes.' : ''}`}
      </span>
      <div className="flex flex-wrap gap-1 ml-auto">
        {version ? (
          <button type="button" className={button} onClick={() => takeDiskVersion(fileId)}>
            Load the version on disk
          </button>
        ) : (
          <button type="button" className={button} onClick={() => requestCloseFile(fileId)}>
            Close
          </button>
        )}
        <button type="button" className={button} onClick={() => void keepMyVersion(fileId)}>
          {version ? 'Save my version' : 'Save it again'}
        </button>
      </div>
    </div>
  )
}
