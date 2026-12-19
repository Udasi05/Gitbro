import React, { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileText, GitCommit } from 'lucide-react'
import { splitFilePath } from '../utils/gitHelpers'

function FileRowPath({ filePath }) {
  const { dir, name } = splitFilePath(filePath)
  return (
    <span className="truncate font-mono text-xs">
      {dir && <span className="text-neutral-500">{dir}</span>}
      <span className="font-semibold text-neutral-950">{name}</span>
    </span>
  )
}

export default function ChangesView({
  status,
  onStageFile,
  onStageAll,
  onResolveConflict,
  onCommit,
  isCommitting,
  commitMessage,
  onCommitMessageChange,
  commitInputRef,
}) {
  // 'auto' stages all automatically only when nothing is staged yet;
  // user checkbox toggles explicitly between 'always' and 'stagedOnly'.
  const [stageMode, setStageMode] = useState('auto')

  const { conflicts, staged, unstaged, untracked } = useMemo(() => {
    if (!status) {
      return { conflicts: [], staged: [], unstaged: [], untracked: [] }
    }
    const conflictMap = new Map()
    for (const item of [...status.toCommit, ...status.notStaged]) {
      if (item.isConflict && !conflictMap.has(item.file)) {
        conflictMap.set(item.file, item)
      }
    }
    return {
      conflicts: Array.from(conflictMap.values()),
      staged: status.toCommit.filter((f) => !f.isConflict),
      unstaged: status.notStaged.filter((f) => !f.isConflict),
      untracked: status.untracked || [],
    }
  }, [status])

  const hasUnstagedOrUntracked = unstaged.length > 0 || untracked.length > 0
  const totalChanges = conflicts.length + staged.length + unstaged.length + untracked.length

  const willStageAll = useMemo(() => {
    if (!hasUnstagedOrUntracked) return false
    if (stageMode === 'always') return true
    if (stageMode === 'stagedOnly') return false
    return staged.length === 0
  }, [stageMode, staged.length, hasUnstagedOrUntracked])

  const filesIncludedInCommit = useMemo(() => {
    if (willStageAll) {
      return [
        ...staged.map((f) => ({ path: f.file, badge: f.type === 'new file' ? 'added' : f.type })),
        ...unstaged.map((f) => ({ path: f.file, badge: f.type })),
        ...untracked.map((file) => ({ path: file, badge: 'new' })),
      ]
    }
    return staged.map((f) => ({ path: f.file, badge: f.type === 'new file' ? 'added' : f.type }))
  }, [willStageAll, staged, unstaged, untracked])

  const canCommit =
    !isCommitting &&
    conflicts.length === 0 &&
    filesIncludedInCommit.length > 0 &&
    commitMessage.trim().length > 0

  const handleSubmitCommit = async () => {
    if (!canCommit) return
    const ok = await onCommit({ message: commitMessage.trim(), stageAll: willStageAll })
    if (ok) {
      setStageMode('auto')
    }
  }

  if (!status) {
    return (
      <div className="mx-auto max-w-5xl">
        <div className="surface rounded-lg p-10 text-center text-sm text-neutral-500">
          Loading working tree status...
        </div>
      </div>
    )
  }

  if (totalChanges === 0) {
    return (
      <div className="mx-auto max-w-5xl">
        <div className="surface rounded-lg p-10 text-center">
          <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-green-200 bg-green-50 text-green-700">
            <CheckCircle2 size={20} />
          </div>
          <h2 className="text-base font-bold text-neutral-950">Working tree is clean</h2>
          <p className="mt-1 text-xs text-neutral-500">
            No modified, staged, or untracked files in this repository.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl pb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-neutral-950">Working Tree Changes</h2>
          <p className="text-xs text-neutral-500">
            {staged.length} staged, {unstaged.length} modified, {untracked.length} untracked
            {conflicts.length > 0 ? `, ${conflicts.length} conflicted` : ''}
          </p>
        </div>
        {hasUnstagedOrUntracked && (
          <button
            type="button"
            onClick={onStageAll}
            className="btn-secondary"
          >
            Stage All Changes
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left: Status Groups */}
        <div className="space-y-4">
          {conflicts.length > 0 && (
            <section className="overflow-hidden rounded-lg border border-red-300 bg-white">
              <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-red-800">
                  <AlertTriangle size={14} />
                  Merge Conflicts ({conflicts.length})
                </div>
                <span className="text-[11px] font-medium text-red-700">
                  Resolve before committing
                </span>
              </div>
              <div className="divide-y divide-neutral-200">
                {conflicts.map((f) => (
                  <div key={f.file} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-800">
                        Conflict
                      </span>
                      <FileRowPath filePath={f.file} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onResolveConflict(f.file)}
                      className="btn-danger-outline shrink-0 px-2.5 py-1 text-[11px]"
                    >
                      Resolve Conflict
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {staged.length > 0 && (
            <section className="surface overflow-hidden rounded-lg">
              <div className="flex items-center justify-between border-b border-neutral-200 bg-green-50 px-4 py-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-green-900">
                  Staged Changes
                </span>
                <span className="rounded bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-900">
                  {staged.length}
                </span>
              </div>
              <div className="divide-y divide-neutral-200">
                {staged.map((f) => (
                  <div key={f.file} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="w-16 shrink-0 rounded border border-green-200 bg-green-50 px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold uppercase text-green-800">
                        {f.type === 'new file' ? 'added' : f.type}
                      </span>
                      <FileRowPath filePath={f.file} />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {unstaged.length > 0 && (
            <section className="surface overflow-hidden rounded-lg">
              <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-100 px-4 py-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-900">
                  Modified (Not Staged)
                </span>
                <span className="rounded bg-neutral-200 px-2 py-0.5 text-[11px] font-semibold text-neutral-900">
                  {unstaged.length}
                </span>
              </div>
              <div className="divide-y divide-neutral-200">
                {unstaged.map((f) => (
                  <div key={f.file} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="w-16 shrink-0 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold uppercase text-neutral-800">
                        {f.type}
                      </span>
                      <FileRowPath filePath={f.file} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onStageFile(f.file)}
                      className="btn-secondary shrink-0 px-2.5 py-1 text-[11px]"
                    >
                      Stage
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {untracked.length > 0 && (
            <section className="surface overflow-hidden rounded-lg">
              <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-4 py-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                  Untracked Files
                </span>
                <span className="rounded bg-neutral-200 px-2 py-0.5 text-[11px] font-semibold text-neutral-700">
                  {untracked.length}
                </span>
              </div>
              <div className="divide-y divide-neutral-200">
                {untracked.map((file) => (
                  <div key={file} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-neutral-50">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="w-16 shrink-0 rounded border border-neutral-200 bg-neutral-100 px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold uppercase text-neutral-600">
                        new
                      </span>
                      <FileRowPath filePath={file} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onStageFile(file)}
                      className="btn-secondary shrink-0 px-2.5 py-1 text-[11px]"
                    >
                      Stage
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right: Sticky Commit Panel */}
        <aside className="surface sticky top-0 rounded-lg p-4">
          <div className="flex items-center gap-2 border-b border-neutral-200 pb-3">
            <GitCommit size={16} className="text-neutral-900" />
            <h3 className="text-sm font-bold text-neutral-950">Commit Changes</h3>
          </div>

          <div className="mt-3 space-y-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="commit-message-input" className="text-xs font-semibold text-neutral-700">
                  Commit message
                </label>
                <span className="text-[11px] text-neutral-400">Ctrl+Enter to commit</span>
              </div>
              <textarea
                id="commit-message-input"
                ref={commitInputRef}
                value={commitMessage}
                onChange={(e) => onCommitMessageChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault()
                    handleSubmitCommit()
                  }
                }}
                placeholder="Summarize your changes..."
                rows={4}
                className="input-field resize-y text-sm"
              />
            </div>

            {hasUnstagedOrUntracked && (
              <label className="flex cursor-pointer items-start gap-2 rounded-md border border-neutral-200 bg-neutral-50 p-2.5 text-xs text-neutral-700">
                <input
                  type="checkbox"
                  checked={willStageAll}
                  onChange={(e) => setStageMode(e.target.checked ? 'always' : 'stagedOnly')}
                  className="mt-0.5 h-3.5 w-3.5 rounded border-neutral-300 accent-neutral-900 focus:ring-neutral-900"
                />
                <span>
                  Include all unstaged & untracked changes ({unstaged.length + untracked.length})
                </span>
              </label>
            )}

            <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <span>Files in commit</span>
                <span>{filesIncludedInCommit.length}</span>
              </div>
              {filesIncludedInCommit.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  No staged files selected. Stage a file or check the option above to include all changes.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                  {filesIncludedInCommit.map((item) => (
                    <div
                      key={`${item.badge}-${item.path}`}
                      className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FileText size={12} className="shrink-0 text-neutral-400" />
                        <span className="truncate font-mono text-neutral-800">{item.path}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] font-semibold uppercase text-neutral-500">
                        {item.badge}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {conflicts.length > 0 && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                Resolve all merge conflicts before creating a commit.
              </div>
            )}

            <button
              type="button"
              disabled={!canCommit}
              onClick={handleSubmitCommit}
              className="btn-success w-full py-2 text-xs"
            >
              {isCommitting
                ? 'Committing...'
                : willStageAll
                  ? `Stage All & Commit (${filesIncludedInCommit.length})`
                  : `Commit ${filesIncludedInCommit.length} Staged ${filesIncludedInCommit.length === 1 ? 'File' : 'Files'}`}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
