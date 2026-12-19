import React, { useMemo, useState } from 'react'
import { AlertCircle, ArrowLeft, Copy, FileCode2, Folder, Search, X } from 'lucide-react'
import { formatByteSize, getFileExtension, splitFilePath } from '../utils/gitHelpers'

export default function CodeView({
  files,
  latestCommitShort,
  fileSearch,
  onFileSearchChange,
  activeFile,
  onOpenFile,
  onCloseFile,
  showBlame,
  activeBlame,
  blameLoading,
  onToggleBlame,
  activeConflictBlocks,
  onAcceptBlock,
  onChangeBlockDraft,
  onSaveResolution,
  onCopyText,
}) {
  const [selectedFolder, setSelectedFolder] = useState('')

  const treeData = useMemo(() => {
    const folders = new Set()
    const sortedFiles = [...(files || [])].sort((a, b) => a.path.localeCompare(b.path))
    sortedFiles.forEach((file) => {
      const parts = file.path.split('/')
      for (let i = 1; i < parts.length; i++) {
        folders.add(parts.slice(0, i).join('/'))
      }
    })
    return { folders: Array.from(folders).sort(), files: sortedFiles }
  }, [files])

  const visibleFiles = useMemo(() => {
    const query = fileSearch.trim().toLowerCase()
    return treeData.files.filter((file) => {
      if (selectedFolder && !file.path.startsWith(`${selectedFolder}/`)) return false
      if (!query) return true
      return file.path.toLowerCase().includes(query) || file.sha.toLowerCase().includes(query)
    })
  }, [treeData.files, selectedFolder, fileSearch])

  // Full-area File Viewer or Conflict Resolver
  if (activeFile) {
    const unresolvedCount = activeConflictBlocks
      ? activeConflictBlocks.filter((b) => b.type === 'conflict' && !b.draft?.trim()).length
      : 0

    return (
      <div className="mx-auto max-w-5xl pb-8">
        <div className="surface overflow-hidden rounded-lg">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={onCloseFile}
                className="btn-secondary px-2.5 py-1 text-xs"
              >
                <ArrowLeft size={13} />
                Back to Files
              </button>
              <FileCode2 size={15} className={activeFile.isConflict ? 'shrink-0 text-red-600' : 'shrink-0 text-neutral-500'} />
              <span className="truncate font-mono text-xs font-bold text-neutral-950">
                {activeFile.path}
              </span>
              {activeFile.isConflict && (
                <span className="shrink-0 rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-red-800">
                  Merge Conflict
                </span>
              )}
            </div>

            {!activeFile.isConflict && !activeFile.isBinary && !activeFile.isLarge && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onCopyText(activeFile.content || '', 'File content')}
                  className="btn-secondary px-2.5 py-1 text-xs"
                >
                  <Copy size={12} />
                  Copy Content
                </button>
                <button
                  type="button"
                  onClick={onToggleBlame}
                  className={showBlame ? 'btn-primary px-2.5 py-1 text-xs' : 'btn-secondary px-2.5 py-1 text-xs'}
                >
                  {showBlame ? 'Hide Blame' : 'Show Blame'}
                </button>
              </div>
            )}
          </div>

          {activeFile.isConflict && activeConflictBlocks ? (
            <div className="space-y-4 bg-neutral-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-900">
                <div className="flex items-center gap-2.5">
                  <AlertCircle size={18} className="shrink-0 text-red-700" />
                  <span className="text-xs font-semibold">
                    {unresolvedCount === 0
                      ? 'All conflict blocks have a draft. Review and save to stage the resolved file.'
                      : `${unresolvedCount} conflict ${unresolvedCount === 1 ? 'block needs' : 'blocks need'} resolution below.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onSaveResolution}
                  className="btn-success shrink-0"
                >
                  Save & Stage Resolution
                </button>
              </div>

              <div className="space-y-4">
                {activeConflictBlocks.map((b, blockIdx) => {
                  if (b.type === 'normal' && b.lines.length > 0) {
                    return (
                      <div
                        key={b.id}
                        className="overflow-x-auto rounded-lg border border-neutral-200 bg-white px-4 py-3 font-mono text-xs leading-relaxed text-neutral-800 whitespace-pre select-text"
                      >
                        {b.lines.join('\n')}
                      </div>
                    )
                  }

                  if (b.type !== 'conflict') return null

                  return (
                    <div key={b.id} className="overflow-hidden rounded-lg border border-neutral-300 bg-white">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-100 px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-neutral-900">
                            Conflict Block #{blockIdx + 1}
                          </span>
                          {b.resolutionChoice && (
                            <span className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase text-neutral-800">
                              {b.resolutionChoice}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onAcceptBlock(b.id, 'current')}
                            className="btn border border-green-200 bg-green-50 px-2.5 py-1 text-[11px] text-green-900 hover:bg-green-100"
                          >
                            Use Current
                          </button>
                          <button
                            type="button"
                            onClick={() => onAcceptBlock(b.id, 'incoming')}
                            className="btn border border-neutral-300 bg-white px-2.5 py-1 text-[11px] text-neutral-900 hover:bg-neutral-100"
                          >
                            Use Incoming
                          </button>
                          <button
                            type="button"
                            onClick={() => onAcceptBlock(b.id, 'both')}
                            className="btn-secondary px-2.5 py-1 text-[11px]"
                          >
                            Use Both
                          </button>
                          <button
                            type="button"
                            onClick={() => onAcceptBlock(b.id, 'smart')}
                            className="btn-primary px-2.5 py-1 text-[11px]"
                          >
                            Smart Merge
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 border-b border-neutral-200 md:grid-cols-2">
                        <div className="border-b border-neutral-200 md:border-b-0 md:border-r">
                          <div className="border-b border-green-200 bg-green-50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-green-900">
                            Current Change (HEAD)
                          </div>
                          <pre className="max-h-60 overflow-auto bg-white p-3 font-mono text-xs leading-relaxed text-neutral-900 select-text">
                            {b.currentLines.join('\n') || ' '}
                          </pre>
                        </div>

                        <div>
                          <div className="border-b border-neutral-200 bg-neutral-100 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-neutral-800">
                            Incoming Change
                          </div>
                          <pre className="max-h-60 overflow-auto bg-white p-3 font-mono text-xs leading-relaxed text-neutral-900 select-text">
                            {b.incomingLines.join('\n') || ' '}
                          </pre>
                        </div>
                      </div>

                      <div className="bg-neutral-50 p-3">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600">
                            Resolved Result ({getFileExtension(activeFile.path) || 'text'})
                          </span>
                          <span className="text-[11px] text-neutral-500">
                            Edit directly or pick a side above
                          </span>
                        </div>
                        <textarea
                          value={b.draft || ''}
                          onChange={(e) => onChangeBlockDraft(b.id, e.target.value)}
                          rows={Math.max(4, Math.min(12, Math.max((b.draft || '').split('\n').length, 4)))}
                          className="input-field resize-y font-mono text-xs leading-relaxed"
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : activeFile.isBinary ? (
            <div className="bg-white p-10 text-center">
              <div className="text-sm font-semibold text-neutral-950">Binary file</div>
              <p className="mt-1 text-xs text-neutral-500">
                This file cannot be displayed as text ({formatByteSize(activeFile.size)}).
              </p>
            </div>
          ) : activeFile.isLarge ? (
            <div className="bg-white p-10 text-center">
              <div className="text-sm font-semibold text-neutral-950">File too large to preview</div>
              <p className="mt-1 text-xs text-neutral-500">
                Files larger than 2 MB are skipped in the inline viewer ({formatByteSize(activeFile.size)}).
              </p>
            </div>
          ) : (
            <div className="max-h-[72vh] overflow-auto bg-white">
              {showBlame ? (
                <div className="font-mono text-xs leading-6 select-text">
                  {blameLoading && (
                    <div className="p-8 text-center font-sans text-sm text-neutral-500">
                      Loading blame information...
                    </div>
                  )}
                  {!blameLoading && activeBlame && activeBlame.length > 0 && activeBlame.map((entry, i) => (
                    <div
                      key={`${entry.sha}-${i}`}
                      className="grid grid-cols-[3.25rem_12rem_minmax(0,1fr)] border-b border-neutral-100 hover:bg-neutral-50"
                    >
                      <div className="border-r border-neutral-200 bg-neutral-50 px-2.5 py-1 text-right text-neutral-400 select-none">
                        {i + 1}
                      </div>
                      <div
                        className="truncate border-r border-neutral-200 bg-neutral-50/50 px-3 py-1 text-[11px] text-neutral-600"
                        title={`${entry.short} — ${entry.author || 'Unknown'}: ${entry.message}`}
                      >
                        <span className="font-semibold text-neutral-900">{entry.short}</span>{' '}
                        <span>{entry.author || 'Unknown'}</span>
                      </div>
                      <div className="px-4 py-1 whitespace-pre-wrap break-words text-neutral-900">
                        {entry.line || ' '}
                      </div>
                    </div>
                  ))}
                  {!blameLoading && (!activeBlame || activeBlame.length === 0) && (
                    <div className="p-8 text-center font-sans text-sm text-neutral-500">
                      No blame data available for this file.
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex font-mono text-xs leading-6 select-text">
                  <div className="w-12 shrink-0 border-r border-neutral-200 bg-neutral-50 py-3 pr-3 text-right text-neutral-400 select-none">
                    {(activeFile.content || '').split('\n').map((_, i) => (
                      <div key={i}>{i + 1}</div>
                    ))}
                  </div>
                  <pre className="min-w-0 flex-1 overflow-x-auto py-3 px-4 text-neutral-900">
                    {activeFile.content}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    )
  }

  // Tracked File List View
  return (
    <div className="mx-auto max-w-5xl pb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-neutral-950">Tracked Files</h2>
            {latestCommitShort && (
              <span className="rounded border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-neutral-700">
                {latestCommitShort}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-500">
            {visibleFiles.length} of {treeData.files.length} tracked {treeData.files.length === 1 ? 'file' : 'files'}
            {selectedFolder ? ` in ${selectedFolder}` : ''}
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            placeholder="Filter by file path or SHA..."
            value={fileSearch}
            onChange={(e) => onFileSearchChange(e.target.value)}
            className="input-field pl-8 pr-8 text-xs"
          />
          {fileSearch && (
            <button
              type="button"
              onClick={() => onFileSearchChange('')}
              aria-label="Clear file filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="surface overflow-hidden rounded-lg">
        {treeData.folders.length > 0 && (
          <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Folders
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedFolder('')}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedFolder === ''
                    ? 'border-neutral-900 bg-neutral-900 font-semibold text-white'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                All files
              </button>
              {treeData.folders.map((folder) => {
                const isActive = selectedFolder === folder
                return (
                  <button
                    key={folder}
                    type="button"
                    onClick={() => setSelectedFolder(isActive ? '' : folder)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                      isActive
                        ? 'border-neutral-900 bg-neutral-900 font-semibold text-white'
                        : 'border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    <Folder size={12} className={isActive ? 'text-neutral-300' : 'text-neutral-400'} />
                    {folder}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {visibleFiles.length === 0 ? (
          <div className="p-10 text-center text-sm text-neutral-500">
            {treeData.files.length === 0
              ? 'No tracked files in the current branch snapshot.'
              : 'No tracked files match your filter.'}
          </div>
        ) : (
          <div className="divide-y divide-neutral-200">
            {visibleFiles.map((file) => {
              const { dir, name } = splitFilePath(file.path)
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => onOpenFile(file)}
                  className="flex w-full items-center justify-between gap-4 px-4 py-2.5 text-left transition-colors hover:bg-neutral-50"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <FileCode2 size={15} className="shrink-0 text-neutral-400" />
                    <span className="truncate font-mono text-xs">
                      {dir && <span className="text-neutral-500">{dir}</span>}
                      <span className="font-semibold text-neutral-950">{name}</span>
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-neutral-500">
                    {file.sha.slice(0, 7)}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
