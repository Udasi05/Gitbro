import React from 'react'
import { ArrowLeft, FolderOpen, X } from 'lucide-react'
import { getRepoDisplayName } from '../utils/gitHelpers'

export default function WelcomeView({
  onSelectRepo,
  onOpenRecent,
  onRemoveRecent,
  onClearRecents,
  recentRepos,
  welcomeError,
  onDismissError,
  connected,
  repoName,
  onReturnToRepo,
  isMac,
}) {
  return (
    <div className={`app-shell relative flex h-screen w-full flex-col items-center justify-center p-6 text-neutral-900 ${isMac ? 'pt-10' : ''}`}>
      <div className="pointer-events-none absolute left-0 top-0 z-50 h-4 w-full shrink-0" style={{ WebkitAppRegion: 'drag' }} />

      <div className="w-full max-w-2xl">
        <div className="surface overflow-hidden rounded-lg shadow-sm">
          <div className="border-b border-neutral-200 bg-white px-7 py-6">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              GitBro Desktop
            </div>
            <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-neutral-950">
              Open a repository
            </h1>
            <p className="mt-1.5 text-sm text-neutral-600">
              Inspect commit history, stage and commit local edits, resolve merge conflicts, and sync with remotes.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onSelectRepo}
                className="btn-primary px-4 py-2 text-sm"
              >
                <FolderOpen size={16} />
                Open Local Repository
              </button>
              <span className="text-xs text-neutral-500">
                Requires a folder containing <code className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-800">.gitbro</code> (initialized with <code className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-[11px] text-neutral-800">gitbro init</code>).
              </span>
            </div>

            {welcomeError && (
              <div role="alert" className="mt-4 flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <span className="leading-relaxed">{welcomeError}</span>
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                  className="shrink-0 rounded p-0.5 text-red-700 hover:bg-red-100 hover:text-red-950"
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>

          <div className="bg-neutral-50 px-7 py-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Recent Repositories
              </h2>
              {recentRepos.length > 0 && (
                <button
                  type="button"
                  onClick={onClearRecents}
                  className="text-xs font-medium text-neutral-500 hover:text-neutral-900"
                >
                  Clear all
                </button>
              )}
            </div>

            {recentRepos.length === 0 ? (
              <div className="rounded-md border border-dashed border-neutral-300 bg-white px-4 py-5 text-center text-xs text-neutral-500">
                Repositories you open will appear here for quick access.
              </div>
            ) : (
              <div className="divide-y divide-neutral-200 overflow-hidden rounded-md border border-neutral-200 bg-white">
                {recentRepos.map((repoPath) => {
                  const name = getRepoDisplayName(repoPath)
                  return (
                    <div
                      key={repoPath}
                      className="flex items-center justify-between gap-2 transition-colors hover:bg-neutral-50"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenRecent(repoPath)}
                        className="flex min-w-0 flex-1 flex-col items-start px-3.5 py-2.5 text-left"
                      >
                        <span className="truncate text-sm font-semibold text-neutral-950">
                          {name}
                        </span>
                        <span className="mt-0.5 w-full truncate font-mono text-[11px] text-neutral-500">
                          {repoPath}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRemoveRecent(repoPath)
                        }}
                        title="Remove from recent list"
                        aria-label={`Remove ${name} from recent repositories`}
                        className="mr-2 shrink-0 rounded p-1.5 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-800"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {connected && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={onReturnToRepo}
              className="btn-secondary px-3.5 py-1.5 text-xs"
            >
              <ArrowLeft size={14} />
              Return to {repoName}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
