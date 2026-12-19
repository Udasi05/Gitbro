import React, { useMemo, useState } from 'react'
import { Check, Copy, Search, X } from 'lucide-react'

const COMMAND_SECTIONS = [
  {
    title: 'Basics',
    cmds: [
      { c: 'gitbro init', d: 'Initialize a new, empty repository.' },
      { c: 'gitbro clone <url> [--token <t>]', d: 'Clone a remote GitBro repository.' },
      { c: 'gitbro status', d: 'Show the working tree status (staged and unstaged files).' },
      { c: 'gitbro config [key] [value]', d: 'Read or set global config (e.g. user.name, auth.token).' },
    ],
  },
  {
    title: 'Branching & Merging',
    cmds: [
      { c: 'gitbro branch [name] [-d]', d: 'List, create, or delete branches.' },
      { c: 'gitbro checkout <branch>', d: 'Switch working directory to a specific branch.' },
      { c: 'gitbro merge <branch>', d: 'Merge a branch (fast-forward or line-level diff3).' },
    ],
  },
  {
    title: 'Making Changes',
    cmds: [
      { c: 'gitbro add <files>', d: 'Stage files for the next commit.' },
      { c: 'gitbro rm [--cached] <files>', d: 'Remove files from working tree and/or index.' },
      { c: 'gitbro commit -m "msg"', d: 'Record staged changes permanently as a commit.' },
      { c: 'gitbro commit --amend [-m "msg"]', d: "Amend the last commit's message or staged files." },
      { c: 'gitbro diff [--cached]', d: 'Show unstaged (or staged) line-by-line file differences.' },
    ],
  },
  {
    title: 'History & Plumbing',
    cmds: [
      { c: 'gitbro log', d: 'View the entire commit history for this branch.' },
      { c: 'gitbro hash-object <file> [-w]', d: 'Compute SHA-1 hash (and optionally store blob).' },
      { c: 'gitbro cat-file <hash> [-p|-t|-s]', d: 'Inspect stored object content, type, or size.' },
    ],
  },
  {
    title: 'Remote Sync',
    cmds: [
      { c: 'gitbro remote add <name> <url>', d: 'Add a remote server connection.' },
      { c: 'gitbro push [remote] [branch] [--force] [--token <t>]', d: 'Push current branch to remote server.' },
      { c: 'gitbro pull [remote] [branch] [--token <t>]', d: 'Fetch and merge commits from the remote server.' },
      { c: 'gitbro webui [path] [-p <port>] [--token <t>]', d: 'Start HTTP sync and API server.' },
    ],
  },
]

export default function HelpView({ onCopyText }) {
  const [query, setQuery] = useState('')
  const [copiedCmd, setCopiedCmd] = useState('')

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return COMMAND_SECTIONS
    return COMMAND_SECTIONS.map((section) => ({
      ...section,
      cmds: section.cmds.filter(
        (cmd) =>
          cmd.c.toLowerCase().includes(q) ||
          cmd.d.toLowerCase().includes(q) ||
          section.title.toLowerCase().includes(q)
      ),
    })).filter((section) => section.cmds.length > 0)
  }, [query])

  const handleCopyCommand = (command) => {
    onCopyText(command, 'Command')
    setCopiedCmd(command)
    setTimeout(() => {
      setCopiedCmd((curr) => (curr === command ? '' : curr))
    }, 1500)
  }

  return (
    <div className="mx-auto max-w-5xl pb-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div>
          <h2 className="text-base font-bold text-neutral-950">CLI Command Reference</h2>
          <p className="mt-0.5 text-xs text-neutral-500">
            Quick reference for GitBro command-line workflows.
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            placeholder="Filter commands..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="input-field pl-8 pr-8 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear command filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-800"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {filteredSections.length === 0 ? (
        <div className="surface rounded-lg p-10 text-center text-sm text-neutral-500">
          No commands match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredSections.map((section) => (
            <section key={section.title} className="surface rounded-lg p-4">
              <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-neutral-500">
                {section.title}
              </h3>
              <div className="space-y-3">
                {section.cmds.map((cmd) => {
                  const isCopied = copiedCmd === cmd.c
                  return (
                    <div
                      key={cmd.c}
                      className="rounded-md border border-neutral-200 bg-neutral-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <code className="break-all font-mono text-xs font-semibold text-neutral-950 select-text">
                          {cmd.c}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyCommand(cmd.c)}
                          title="Copy command"
                          aria-label={`Copy ${cmd.c}`}
                          className="shrink-0 rounded border border-neutral-200 bg-white p-1 text-neutral-500 hover:border-neutral-300 hover:text-neutral-950"
                        >
                          {isCopied ? <Check size={12} className="text-green-700" /> : <Copy size={12} />}
                        </button>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">{cmd.d}</p>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
