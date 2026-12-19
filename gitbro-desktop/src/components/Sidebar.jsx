import React, { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Download, GitBranch, GitMerge, Plus, Settings2, Upload } from 'lucide-react'

export default function Sidebar({
  repoName,
  head,
  connected,
  branches,
  onSwitchRepo,
  onSwitchBranch,
  onCreateBranch,
  onPull,
  onPush,
  onMergeBranch,
  onOpenRemoteDialog,
  activeRemoteAction,
}) {
  const [showNewBranch, setShowNewBranch] = useState(false)
  const [newBranchName, setNewBranchName] = useState('')
  const [branchError, setBranchError] = useState('')
  const [selectedMergeBranch, setSelectedMergeBranch] = useState('')
  const branchInputRef = useRef(null)

  const branchNames = Object.keys(branches || {})
  const otherBranches = branchNames.filter((b) => b !== head)
  const isRemoteBusy = Boolean(activeRemoteAction)

  useEffect(() => {
    if (showNewBranch && branchInputRef.current) {
      branchInputRef.current.focus()
    }
  }, [showNewBranch])

  useEffect(() => {
    if (selectedMergeBranch && !otherBranches.includes(selectedMergeBranch)) {
      setSelectedMergeBranch('')
    }
  }, [head, branches, selectedMergeBranch, otherBranches])

  const handleSubmitBranch = async () => {
    const trimmed = newBranchName.trim()
    if (!trimmed) {
      setBranchError('Enter a branch name.')
      return
    }
    if (/\s/.test(trimmed)) {
      setBranchError('Branch names cannot contain spaces.')
      return
    }
    setBranchError('')
    const ok = await onCreateBranch(trimmed)
    if (ok) {
      setNewBranchName('')
      setShowNewBranch(false)
    }
  }

  const handleMergeClick = async () => {
    if (!selectedMergeBranch) return
    const ok = await onMergeBranch(selectedMergeBranch)
    if (ok) {
      setSelectedMergeBranch('')
    }
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-neutral-200 bg-neutral-50">
      {/* Active Repository Summary */}
      <div className="border-b border-neutral-200 bg-white p-4">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
          <span>Repository</span>
          <span
            className="inline-flex items-center gap-1.5 text-[11px] font-medium normal-case tracking-normal"
            title={connected ? 'Connected to local GitBro service' : 'Disconnected'}
          >
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-green-600' : 'bg-red-600'}`} />
            <span className={connected ? 'text-green-700' : 'text-red-700'}>
              {connected ? 'Connected' : 'Offline'}
            </span>
          </span>
        </div>

        <div className="mt-1.5 truncate text-base font-bold text-neutral-950" title={repoName}>
          {repoName || 'Repository'}
        </div>

        <div className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded border border-neutral-200 bg-neutral-50 px-2 py-1 font-mono text-xs font-medium text-neutral-800">
          <GitBranch size={13} className="shrink-0 text-neutral-700" />
          <span className="truncate">{head || 'Detached HEAD'}</span>
        </div>

        <button
          type="button"
          onClick={onSwitchRepo}
          className="btn-secondary mt-3 w-full py-1.5 text-xs"
        >
          <ArrowRightLeft size={13} />
          Switch Repository
        </button>
      </div>

      {/* Branches List */}
      <div className="flex-1 overflow-y-auto p-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Branches
            </span>
            <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-700">
              {branchNames.length}
            </span>
          </div>
          <button
            type="button"
            title="Create new branch"
            aria-label="Create new branch"
            onClick={() => {
              setShowNewBranch((prev) => !prev)
              setBranchError('')
            }}
            className="rounded p-1 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-950"
          >
            <Plus size={14} />
          </button>
        </div>

        {showNewBranch && (
          <div className="mb-3 rounded-md border border-neutral-200 bg-white p-2.5">
            <label className="mb-1 block text-[11px] font-semibold text-neutral-700">
              New branch name
            </label>
            <input
              ref={branchInputRef}
              type="text"
              placeholder="feature/my-branch"
              value={newBranchName}
              onChange={(e) => {
                setNewBranchName(e.target.value)
                if (branchError) setBranchError('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmitBranch()
                if (e.key === 'Escape') {
                  setShowNewBranch(false)
                  setBranchError('')
                }
              }}
              className="input-field py-1 font-mono text-xs"
            />
            {branchError && (
              <p className="mt-1 text-[11px] font-medium text-red-700">{branchError}</p>
            )}
            <div className="mt-2 flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowNewBranch(false)
                  setBranchError('')
                }}
                className="btn-subtle px-2 py-1 text-[11px]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitBranch}
                className="btn-primary px-2.5 py-1 text-[11px]"
              >
                Create
              </button>
            </div>
          </div>
        )}

        <div className="space-y-0.5">
          {branchNames.map((branch) => {
            const isHead = branch === head
            return (
              <button
                key={branch}
                type="button"
                onClick={() => onSwitchBranch(branch)}
                className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                  isHead
                    ? 'border-neutral-900 bg-neutral-900 font-semibold text-white'
                    : 'border-transparent text-neutral-700 hover:bg-neutral-200/70 hover:text-neutral-950'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <GitBranch size={13} className={isHead ? 'shrink-0 text-neutral-300' : 'shrink-0 text-neutral-400'} />
                  <span className="truncate font-mono">{branch}</span>
                </span>
                {isHead && (
                  <span className="shrink-0 rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-200">
                    Current
                  </span>
                )}
              </button>
            )
          })}
          {branchNames.length === 0 && (
            <div className="px-2 py-3 text-xs text-neutral-500">No branches found.</div>
          )}
        </div>
      </div>

      {/* Sync & Merge Controls */}
      <div className="space-y-3 border-t border-neutral-200 bg-white p-3.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
          Sync & Merge
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={isRemoteBusy || !connected}
            onClick={onPull}
            className="btn-secondary py-1.5"
          >
            <Download size={13} />
            {activeRemoteAction === 'pull' ? 'Pulling...' : 'Pull'}
          </button>
          <button
            type="button"
            disabled={isRemoteBusy || !connected}
            onClick={onPush}
            className="btn-primary py-1.5"
          >
            <Upload size={13} />
            {activeRemoteAction === 'push' ? 'Pushing...' : 'Push'}
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="merge-branch-select" className="block text-[11px] font-medium text-neutral-600">
            Merge into <span className="font-mono font-semibold text-neutral-900">{head || 'HEAD'}</span>
          </label>
          <div className="flex gap-1.5">
            <select
              id="merge-branch-select"
              value={selectedMergeBranch}
              disabled={isRemoteBusy || !connected || otherBranches.length === 0}
              onChange={(e) => setSelectedMergeBranch(e.target.value)}
              className="input-field min-w-0 flex-1 py-1.5 font-mono text-xs disabled:bg-neutral-100 disabled:text-neutral-400"
            >
              <option value="">
                {otherBranches.length === 0 ? 'No other branches' : 'Select branch...'}
              </option>
              {otherBranches.map((branch) => (
                <option key={branch} value={branch}>
                  {branch}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={isRemoteBusy || !connected || !selectedMergeBranch}
              onClick={handleMergeClick}
              title={selectedMergeBranch ? `Merge ${selectedMergeBranch} into ${head}` : 'Select a branch to merge'}
              className="btn-secondary shrink-0 px-2.5 py-1.5"
            >
              <GitMerge size={13} />
              {activeRemoteAction === 'merge' ? 'Merging...' : 'Merge'}
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={isRemoteBusy || !connected}
          onClick={onOpenRemoteDialog}
          className="btn-secondary w-full py-1.5"
        >
          <Settings2 size={13} />
          Add Remote
        </button>
      </div>
    </aside>
  )
}
