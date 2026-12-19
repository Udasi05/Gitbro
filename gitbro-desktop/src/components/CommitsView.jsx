import React, { useMemo, useState } from 'react'
import { AlignLeft, ArrowLeft, Columns, Copy, GitCommit, Search, X } from 'lucide-react'
import { formatByteSize, formatCommitDate, summarizeHunk } from '../utils/gitHelpers'

const BRANCH_COLORS = [
  '#171717', // neutral-900
  '#525252', // neutral-600
  '#15803d', // green-700
  '#b91c1c', // red-700
  '#737373', // neutral-500
  '#262626', // neutral-800
  '#166534', // green-800
  '#991b1b', // red-800
]

export default function CommitsView({
  commits,
  branches,
  head,
  commitSearch,
  onCommitSearchChange,
  activeCommitDiff,
  onOpenCommitDiff,
  onCloseCommitDiff,
  onCopyText,
}) {
  const [diffMode, setDiffMode] = useState('split') // 'split' | 'unified'

  const filteredCommits = useMemo(() => {
    const query = commitSearch.trim().toLowerCase()
    if (!query) return commits
    return commits.filter(
      (c) =>
        (c.message || '').toLowerCase().includes(query) ||
        (c.author || '').toLowerCase().includes(query) ||
        (c.sha || '').toLowerCase().includes(query)
    )
  }, [commits, commitSearch])

  // Build SVG commit graph topology when unfiltered
  const graph = useMemo(() => {
    const ROW_HT = 84 // 76px card + 8px vertical gap
    const ROW_CENTER = 38
    const TRACK_W = 16
    const START_X = 20

    const nodes = []
    const lines = []
    const commitTracks = {}
    const activePaths = []

    if (commitSearch.trim() === '') {
      filteredCommits.forEach((c, i) => {
        let trackIdx = activePaths.indexOf(c.sha)
        if (trackIdx === -1) {
          trackIdx = activePaths.findIndex((t) => !t)
          if (trackIdx === -1) trackIdx = activePaths.length
          activePaths[trackIdx] = c.sha
        }

        const x = START_X + trackIdx * TRACK_W
        const y = i * ROW_HT + ROW_CENTER
        const color = BRANCH_COLORS[trackIdx % BRANCH_COLORS.length]

        nodes.push({ sha: c.sha, x, y, color, trackIdx })
        commitTracks[c.sha] = { x, y, color, trackIdx }

        if (c.parents && c.parents.length > 0) {
          activePaths[trackIdx] = c.parents[0]
          for (let j = 1; j < c.parents.length; j++) {
            let emptyIdx = activePaths.findIndex((t) => !t)
            if (emptyIdx === -1) emptyIdx = activePaths.length
            activePaths[emptyIdx] = c.parents[j]
          }
        } else {
          activePaths[trackIdx] = null
        }
      })

      filteredCommits.forEach((c) => {
        const node = commitTracks[c.sha]
        ;(c.parents || []).forEach((pSha, pIdx) => {
          const pNode = commitTracks[pSha]
          if (pNode) {
            lines.push({
              x1: node.x,
              y1: node.y + 5,
              x2: pNode.x,
              y2: pNode.y - 5,
              color: pIdx === 0 ? node.color : pNode.color,
              isMerge: pIdx > 0,
            })
          }
        })
      })
    }

    const maxX = nodes.reduce((m, n) => Math.max(m, n.x), 0)
    return {
      nodes,
      lines,
      width: Math.max(44, maxX + 20),
      height: filteredCommits.length * ROW_HT,
    }
  }, [filteredCommits, commitSearch])

  // Full-area Commit Diff Detail View
  if (activeCommitDiff) {
    const diffFiles = activeCommitDiff.diffData?.files || []
    const totals = diffFiles.reduce(
      (acc, f) => {
        ;(f.hunks || []).forEach((h) => {
          const stats = summarizeHunk(h)
          acc.additions += stats.additions
          acc.deletions += stats.deletions
        })
        return acc
      },
      { additions: 0, deletions: 0 }
    )

    return (
      <div className="mx-auto max-w-5xl space-y-4 pb-8">
        <div className="surface rounded-lg p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={onCloseCommitDiff}
                className="btn-secondary mb-3 px-2.5 py-1 text-xs"
              >
                <ArrowLeft size={13} />
                Back to Commits
              </button>
              <h2 className="break-words text-lg font-bold text-neutral-950">
                {activeCommitDiff.message}
              </h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600">
                <span className="font-semibold text-neutral-900">{activeCommitDiff.author || 'Unknown'}</span>
                <span className="text-neutral-300">|</span>
                <span>{formatCommitDate(activeCommitDiff.date)}</span>
                <span className="text-neutral-300">|</span>
                <button
                  type="button"
                  onClick={() => onCopyText(activeCommitDiff.sha, 'Commit SHA')}
                  title="Copy full commit SHA"
                  className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-[11px] font-medium text-neutral-800 hover:border-neutral-300 hover:bg-neutral-100"
                >
                  <span>{activeCommitDiff.sha.slice(0, 10)}</span>
                  <Copy size={11} className="text-neutral-400" />
                </button>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end gap-2">
              <div className="flex items-center rounded-md border border-neutral-300 bg-neutral-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setDiffMode('split')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    diffMode === 'split'
                      ? 'bg-neutral-900 text-white'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <Columns size={12} />
                  Split
                </button>
                <button
                  type="button"
                  onClick={() => setDiffMode('unified')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    diffMode === 'unified'
                      ? 'bg-neutral-900 text-white'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  <AlignLeft size={12} />
                  Unified
                </button>
              </div>
              <div className="flex items-center gap-2 text-xs font-medium">
                <span className="text-neutral-600">
                  {diffFiles.length} {diffFiles.length === 1 ? 'file' : 'files'} changed
                </span>
                <span className="rounded bg-green-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-green-800">
                  +{totals.additions}
                </span>
                <span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-red-800">
                  -{totals.deletions}
                </span>
              </div>
            </div>
          </div>
        </div>

        {diffFiles.length === 0 ? (
          <div className="surface rounded-lg p-8 text-center text-sm text-neutral-500">
            No file changes detected in this commit.
          </div>
        ) : (
          <div className="space-y-4">
            {diffFiles.map((dfile, idx) => {
              const fileTotals = (dfile.hunks || []).reduce(
                (acc, hunk) => {
                  const stats = summarizeHunk(hunk)
                  acc.additions += stats.additions
                  acc.deletions += stats.deletions
                  return acc
                },
                { additions: 0, deletions: 0 }
              )

              return (
                <div key={`${dfile.path}-${idx}`} className="surface overflow-hidden rounded-lg">
                  <div className="flex items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-mono text-xs font-semibold text-neutral-900">
                        {dfile.path}
                      </span>
                      {dfile.isNew && (
                        <span className="rounded border border-green-200 bg-green-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-green-800">
                          New
                        </span>
                      )}
                      {dfile.isDeleted && (
                        <span className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-800">
                          Deleted
                        </span>
                      )}
                      {dfile.isBinary && (
                        <span className="rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-neutral-700">
                          Binary
                        </span>
                      )}
                      {dfile.isLarge && (
                        <span className="rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-neutral-800">
                          Large File
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] font-semibold">
                      {dfile.isBinary || dfile.isLarge ? (
                        <span className="text-neutral-500">{formatByteSize(dfile.size)}</span>
                      ) : (
                        <>
                          <span className="text-green-700">+{fileTotals.additions}</span>
                          <span className="text-red-700">-{fileTotals.deletions}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto bg-white font-mono text-xs leading-relaxed select-text">
                    {dfile.isBinary ? (
                      <div className="p-4 font-sans text-xs text-neutral-600">
                        Binary file not shown in text diff ({formatByteSize(dfile.size)}).
                      </div>
                    ) : dfile.isLarge ? (
                      <div className="p-4 font-sans text-xs text-neutral-600">
                        File is too large for inline diff preview ({formatByteSize(dfile.size)}).
                      </div>
                    ) : (!dfile.hunks || dfile.hunks.length === 0) ? (
                      <div className="p-4 font-sans text-xs text-neutral-500">No visible diff hunks.</div>
                    ) : null}

                    {dfile.hunks?.map((hunk, hi) => {
                      const oldCount = hunk.lines.filter((l) => l.t !== 'add').length
                      const newCount = hunk.lines.filter((l) => l.t !== 'del').length

                      return (
                        <div key={hi} className="border-t border-neutral-200 first:border-t-0">
                          <div className="border-b border-neutral-200 bg-neutral-100 px-4 py-1 text-[11px] font-semibold text-neutral-600 select-none">
                            @@ -{hunk.oldStart},{oldCount} +{hunk.newStart},{newCount} @@
                          </div>

                          {diffMode === 'split' ? (
                            <div className="grid grid-cols-[3rem_minmax(0,1fr)_3rem_minmax(0,1fr)]">
                              {(() => {
                                let oldLine = hunk.oldStart
                                let newLine = hunk.newStart
                                return hunk.lines?.map((line, li) => {
                                  const isAdd = line.t === 'add'
                                  const isDel = line.t === 'del'
                                  const rowClass = isAdd
                                    ? 'bg-green-50 text-green-950'
                                    : isDel
                                      ? 'bg-red-50 text-red-950'
                                      : 'bg-white text-neutral-800'
                                  const gutterClass = isAdd
                                    ? 'bg-green-100 text-green-800'
                                    : isDel
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-neutral-50 text-neutral-400'
                                  const oldNum = isAdd ? '' : oldLine
                                  const newNum = isDel ? '' : newLine
                                  const oldText = isAdd ? '' : line.l
                                  const newText = isDel ? '' : line.l

                                  if (!isAdd) oldLine++
                                  if (!isDel) newLine++

                                  return (
                                    <React.Fragment key={li}>
                                      <div className={`border-r border-neutral-200 px-2 py-0.5 text-right select-none ${gutterClass}`}>
                                        {oldNum}
                                      </div>
                                      <div className={`border-r border-neutral-200 px-3 py-0.5 whitespace-pre-wrap break-words ${rowClass}`}>
                                        {oldText || ' '}
                                      </div>
                                      <div className={`border-r border-neutral-200 px-2 py-0.5 text-right select-none ${gutterClass}`}>
                                        {newNum}
                                      </div>
                                      <div className={`px-3 py-0.5 whitespace-pre-wrap break-words ${rowClass}`}>
                                        {newText || ' '}
                                      </div>
                                    </React.Fragment>
                                  )
                                })
                              })()}
                            </div>
                          ) : (
                            <div className="grid grid-cols-[3rem_3rem_1.5rem_minmax(0,1fr)]">
                              {(() => {
                                let oldLine = hunk.oldStart
                                let newLine = hunk.newStart
                                return hunk.lines?.map((line, li) => {
                                  const isAdd = line.t === 'add'
                                  const isDel = line.t === 'del'
                                  const rowClass = isAdd
                                    ? 'bg-green-50 text-green-950'
                                    : isDel
                                      ? 'bg-red-50 text-red-950'
                                      : 'bg-white text-neutral-800'
                                  const gutterClass = isAdd
                                    ? 'bg-green-100 text-green-800'
                                    : isDel
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-neutral-50 text-neutral-400'
                                  const oldNum = isAdd ? '' : oldLine
                                  const newNum = isDel ? '' : newLine
                                  const marker = isAdd ? '+' : isDel ? '-' : ' '

                                  if (!isAdd) oldLine++
                                  if (!isDel) newLine++

                                  return (
                                    <React.Fragment key={li}>
                                      <div className={`border-r border-neutral-200 px-2 py-0.5 text-right select-none ${gutterClass}`}>
                                        {oldNum}
                                      </div>
                                      <div className={`border-r border-neutral-200 px-2 py-0.5 text-right select-none ${gutterClass}`}>
                                        {newNum}
                                      </div>
                                      <div className={`px-1.5 py-0.5 text-center font-bold select-none ${rowClass}`}>
                                        {marker}
                                      </div>
                                      <div className={`pr-3 py-0.5 whitespace-pre-wrap break-words ${rowClass}`}>
                                        {line.l || ' '}
                                      </div>
                                    </React.Fragment>
                                  )
                                })
                              })()}
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {dfile.isTruncated && (
                      <div className="border-t border-neutral-200 bg-neutral-50 px-4 py-2 font-sans text-xs text-neutral-600">
                        Preview truncated to the first 2,000 changed lines
                        {dfile.totalLines ? ` (out of ${dfile.totalLines.toLocaleString()} total lines)` : ''}.
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // Commit History List View
  return (
    <div className="mx-auto max-w-5xl pb-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-neutral-950">Commit History</h2>
          <p className="text-xs text-neutral-500">
            {commitSearch.trim()
              ? `Showing ${filteredCommits.length} of ${commits.length} commits`
              : `${commits.length} ${commits.length === 1 ? 'commit' : 'commits'} across repository branches`}
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            placeholder="Search message, author, or SHA..."
            value={commitSearch}
            onChange={(e) => onCommitSearchChange(e.target.value)}
            className="input-field pl-8 pr-8 text-xs"
          />
          {commitSearch && (
            <button
              type="button"
              onClick={() => onCommitSearchChange('')}
              aria-label="Clear commit search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {filteredCommits.length === 0 ? (
        <div className="surface rounded-lg p-10 text-center">
          <GitCommit size={24} className="mx-auto mb-2 text-neutral-400" />
          <div className="text-sm font-semibold text-neutral-900">
            {commits.length === 0 ? 'No commits yet' : 'No matching commits'}
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            {commits.length === 0
              ? 'Stage and commit files from the Changes tab to create your first commit.'
              : 'Try a different search term or clear the filter.'}
          </p>
        </div>
      ) : (
        <div className="relative flex items-stretch">
          {commitSearch.trim() === '' && graph.nodes.length > 0 && (
            <div className="relative shrink-0" style={{ width: `${graph.width}px` }}>
              <svg
                width={graph.width}
                height={graph.height}
                className="pointer-events-none block"
              >
                {graph.lines.map((l, i) => (
                  <path
                    key={`l-${i}`}
                    d={`M ${l.x1} ${l.y1} C ${l.x1} ${l.y1 + 20}, ${l.x2} ${l.y2 - 20}, ${l.x2} ${l.y2}`}
                    stroke={l.color}
                    strokeWidth="2.5"
                    fill="none"
                    opacity={l.isMerge ? '0.65' : '1'}
                    strokeDasharray={l.isMerge ? '4,3' : 'none'}
                  />
                ))}
                {graph.nodes.map((n) => (
                  <circle
                    key={`n-${n.sha}`}
                    cx={n.x}
                    cy={n.y}
                    r="4.5"
                    fill={n.color}
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                ))}
              </svg>
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-2">
            {filteredCommits.map((c) => {
              const branchNamesHere = Object.entries(branches || {})
                .filter(([, sha]) => sha === c.sha)
                .map(([branch]) => branch)
              const isHeadHere = branchNamesHere.includes(head)
              const initials = (c.author || '?')
                .split(/\s+/)
                .filter(Boolean)
                .map((x) => x[0])
                .join('')
                .slice(0, 2)
                .toUpperCase()

              return (
                <div
                  key={c.sha}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenCommitDiff(c)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onOpenCommitDiff(c)
                    }
                  }}
                  className="surface group flex h-[76px] cursor-pointer items-center justify-between gap-4 rounded-lg px-4 transition-colors hover:border-neutral-500 hover:bg-neutral-50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-100 text-xs font-bold text-neutral-800">
                      {initials}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-sm font-semibold text-neutral-950">
                          {c.message}
                        </h3>
                        {isHeadHere && (
                          <span className="shrink-0 rounded border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">
                            HEAD
                          </span>
                        )}
                        {branchNamesHere.map((b) => (
                          <span
                            key={b}
                            className="shrink-0 rounded border border-neutral-300 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-900"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs text-neutral-500">
                        <span className="font-medium text-neutral-700">{c.author || 'Unknown'}</span>
                        <span className="text-neutral-300">|</span>
                        <span>{formatCommitDate(c.date)}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onCopyText(c.sha, 'Commit SHA')
                    }}
                    title="Copy commit SHA"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded border border-neutral-200 bg-neutral-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-neutral-700 hover:border-neutral-400 hover:bg-white hover:text-neutral-950"
                  >
                    <span>{c.short}</span>
                    <Copy size={11} className="text-neutral-400" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
