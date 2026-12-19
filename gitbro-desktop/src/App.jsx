import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, FileCode2, GitBranch, GitCommit, Plus, RefreshCw } from 'lucide-react'
import ChangesView from './components/ChangesView'
import CodeView from './components/CodeView'
import CommitsView from './components/CommitsView'
import HelpView from './components/HelpView'
import RemoteDialog from './components/RemoteDialog'
import Sidebar from './components/Sidebar'
import Toast from './components/Toast'
import WelcomeView from './components/WelcomeView'
import {
  buildSmartMergeDraft,
  getRepoDisplayName,
  readApiJson,
  userErrorMessage,
} from './utils/gitHelpers'

const RECENT_REPOS_KEY = 'gitbro_recent_repos'

export default function App() {
  const isMac = useMemo(
    () => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent),
    []
  )

  const [view, setView] = useState('welcome')
  const [serverPort, setServerPort] = useState(0)
  const [activeTab, setActiveTab] = useState('commits')

  const [state, setState] = useState({
    commits: [],
    branches: {},
    head: '',
    files: [],
    repoName: '',
    status: null,
  })
  const [connected, setConnected] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)

  // Detail / viewer state
  const [activeFile, setActiveFile] = useState(null)
  const [activeCommitDiff, setActiveCommitDiff] = useState(null)
  const [activeConflictBlocks, setActiveConflictBlocks] = useState(null)

  // Commit state
  const [commitMessage, setCommitMessage] = useState('')
  const [isCommitting, setIsCommitting] = useState(false)
  const commitInputRef = useRef(null)

  // Recent repos & search
  const [recentRepos, setRecentRepos] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_REPOS_KEY) || '[]')
      return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string') : []
    } catch {
      return []
    }
  })
  const [commitSearch, setCommitSearch] = useState('')
  const [fileSearch, setFileSearch] = useState('')

  // Toast state with safe timer ref
  const [toastMsg, setToastMsg] = useState(null)
  const [toastKind, setToastKind] = useState('success')
  const toastTimerRef = useRef(null)
  const lastLoadError = useRef('')

  // Blame state
  const [showBlame, setShowBlame] = useState(false)
  const [activeBlame, setActiveBlame] = useState(null)
  const [blameLoading, setBlameLoading] = useState(false)

  // Welcome & Remote dialog state
  const [welcomeError, setWelcomeError] = useState('')
  const [showRemoteDialog, setShowRemoteDialog] = useState(false)
  const [remoteName, setRemoteName] = useState('origin')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [activeRemoteAction, setActiveRemoteAction] = useState(null)

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current)
      toastTimerRef.current = null
    }
    setToastMsg(null)
  }, [])

  const showToast = useCallback((msg, kind = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current)
    }
    setToastMsg(msg)
    setToastKind(kind)
    toastTimerRef.current = setTimeout(() => {
      setToastMsg(null)
      toastTimerRef.current = null
    }, kind === 'error' ? 7000 : 3500)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  const SERVER = `http://127.0.0.1:${serverPort}`

  const persistRecentRepos = useCallback(
    (nextRecents, warnOnFailure = false) => {
      setRecentRepos(nextRecents)
      try {
        localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(nextRecents))
      } catch {
        if (warnOnFailure) {
          showToast('Repository opened. GitBro could not save the recent-repository list on this device.', 'error')
        }
      }
    },
    [showToast]
  )

  const connectToRepo = (res) => {
    setServerPort(res.port)
    setView('dashboard')
    setActiveTab('commits')
    setWelcomeError('')
    setActiveFile(null)
    setActiveCommitDiff(null)
    setActiveConflictBlocks(null)
    setShowBlame(false)
    setActiveBlame(null)
    setCommitSearch('')
    setFileSearch('')
    setCommitMessage('')
    lastLoadError.current = ''

    setState({
      commits: [],
      branches: {},
      head: '',
      files: [],
      repoName: getRepoDisplayName(res.path),
      status: null,
    })

    const newRecents = [res.path, ...recentRepos.filter((p) => p !== res.path)].slice(0, 6)
    persistRecentRepos(newRecents, true)
  }

  const handleSelectRepo = async () => {
    try {
      if (window.gitbro) {
        const res = await window.gitbro.selectRepo()
        if (res?.error) setWelcomeError(userErrorMessage(res.error))
        else if (res && !res.canceled && res.success) connectToRepo(res)
      } else {
        setWelcomeError('Open GitBro Desktop to access local folders. A browser tab cannot open a folder directly.')
      }
    } catch (error) {
      setWelcomeError(userErrorMessage(error, 'GitBro could not open the repository picker. Restart the app and try again.'))
    }
  }

  const handleOpenRecent = async (repoPath) => {
    try {
      if (window.gitbro) {
        const res = await window.gitbro.openRepo(repoPath)
        if (res?.error) setWelcomeError(userErrorMessage(res.error))
        else if (res?.success) connectToRepo(res)
      } else {
        setWelcomeError('Recent repositories can only be opened in GitBro Desktop.')
      }
    } catch (error) {
      setWelcomeError(userErrorMessage(error, 'GitBro could not reopen this repository. Check that it is still available.'))
    }
  }

  const handleRemoveRecent = (repoPath) => {
    persistRecentRepos(recentRepos.filter((item) => item !== repoPath))
  }

  const handleClearRecents = () => {
    persistRecentRepos([])
  }

  const loadData = useCallback(async (manual = false) => {
    if (serverPort === 0 || !window.gitbro) return
    if (manual) setIsRefreshing(true)
    try {
      const [infoRes, commitsRes, statusRes] = await Promise.all([
        fetch(`${SERVER}/api/info`),
        fetch(`${SERVER}/api/commits`),
        fetch(`${SERVER}/api/status`),
      ])
      const [info, commits, statusData] = await Promise.all([
        readApiJson(infoRes, 'Loading repository'),
        readApiJson(commitsRes, 'Loading history'),
        readApiJson(statusRes, 'Loading changes'),
      ])
      if (statusData.error) throw new Error(statusData.error)
      setState((current) => ({ ...current, ...info, commits, status: statusData }))
      lastLoadError.current = ''
      setConnected(true)
    } catch (error) {
      setConnected(false)
      const message = userErrorMessage(error, 'Could not refresh repository information.')
      if (message !== lastLoadError.current) showToast(message, 'error')
      lastLoadError.current = message
    } finally {
      if (manual) setIsRefreshing(false)
    }
  }, [SERVER, serverPort, showToast])

  useEffect(() => {
    if (view !== 'dashboard') return
    loadData()
    const interval = setInterval(() => loadData(false), 4000)
    return () => clearInterval(interval)
  }, [view, loadData])

  // Global Escape key navigation for modals & detail overlays
  useEffect(() => {
    if (view !== 'dashboard') return
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return
      if (showRemoteDialog) {
        if (!activeRemoteAction) setShowRemoteDialog(false)
        return
      }
      if (activeTab === 'commits' && activeCommitDiff) {
        setActiveCommitDiff(null)
        return
      }
      if (activeTab === 'code' && activeFile) {
        setActiveFile(null)
        setActiveConflictBlocks(null)
        setShowBlame(false)
        setActiveBlame(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, showRemoteDialog, activeRemoteAction, activeTab, activeCommitDiff, activeFile])

  const handleCopyText = useCallback(
    async (text, label = 'Value') => {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
          showToast(`${label} copied to clipboard`)
        } else {
          showToast('Clipboard access is unavailable in this environment.', 'error')
        }
      } catch {
        showToast(`Could not copy ${label.toLowerCase()}.`, 'error')
      }
    },
    [showToast]
  )

  const runAction = async (cmd) => {
    try {
      const res = await fetch(`${SERVER}/api/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Array.isArray(cmd) ? { args: cmd } : { cmd }),
      })
      const data = await readApiJson(res, 'GitBro command')
      if (data.exitCode !== undefined && data.exitCode !== 0) {
        return { ...data, error: userErrorMessage(data.error || data.output, 'GitBro could not complete that command.') }
      }
      return data
    } catch (error) {
      return { error: userErrorMessage(error, 'GitBro could not connect to the repository service.') }
    }
  }

  const stageFile = async (filepath) => {
    const result = await runAction(['add', filepath])
    if (result.error) showToast(result.error, 'error')
    else {
      showToast(`Staged ${filepath}`)
      await loadData()
    }
  }

  const stageAllFiles = async () => {
    const result = await runAction(['add', '.'])
    if (result.error) showToast(result.error, 'error')
    else {
      showToast('All changes staged')
      await loadData()
    }
  }

  const handleSwitchBranch = async (branch) => {
    if (branch === state.head) return
    const res = await runAction(['checkout', branch])
    if (res.error) showToast(`Could not switch branch: ${res.error}`, 'error')
    else showToast(`Switched to branch ${branch}`)
    await loadData()
    if (!res.error) setActiveTab('code')
  }

  const handleCreateBranch = async (branchName) => {
    const res = await runAction(['branch', branchName])
    if (res.error) {
      showToast(`Could not create branch: ${res.error}`, 'error')
      return false
    }
    showToast(`Created branch ${branchName}`)
    await loadData()
    return true
  }

  const runRemoteAction = async (actionKey, command, successMessage) => {
    setActiveRemoteAction(actionKey)
    try {
      const result = await runAction(command)
      if (result.error) {
        showToast(result.error, 'error')
        return false
      }
      const action = Array.isArray(command) ? command[0] : command.split(/\s+/)[0]
      if (action === 'merge' && /Auto-merging finished with \d+ conflict/i.test(result.output || '')) {
        showToast(
          'Merge stopped at conflicts. Resolve the flagged files in Changes, stage them, then commit to finish the merge.',
          'error'
        )
        await loadData()
        setActiveTab('changes')
        return true
      }
      showToast(successMessage)
      await loadData()
      return true
    } catch (error) {
      showToast(userErrorMessage(error), 'error')
      return false
    } finally {
      setActiveRemoteAction(null)
    }
  }

  const handleMergeBranch = async (branch) => {
    if (!branch) return false
    return runRemoteAction('merge', ['merge', branch], `Merged ${branch} into ${state.head}`)
  }

  const handleSaveRemote = async () => {
    const name = remoteName.trim()
    const url = remoteUrl.trim()
    if (!name || !url) {
      showToast('Enter both a remote name and URL.', 'error')
      return
    }
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      showToast('Remote names can contain letters, numbers, dots, underscores, and hyphens.', 'error')
      return
    }
    try {
      const parsedUrl = new URL(url)
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('unsupported protocol')
    } catch {
      showToast('Enter a valid HTTP or HTTPS server URL, such as http://192.168.1.50:3000.', 'error')
      return
    }
    const added = await runRemoteAction('remote', ['remote', 'add', name, url], `Remote '${name}' added`)
    if (added) {
      setShowRemoteDialog(false)
      setRemoteName('origin')
      setRemoteUrl('')
    }
  }

  const handleCreateCommit = async ({ message, stageAll }) => {
    const trimmed = String(message || '').trim()
    if (!trimmed) {
      showToast('Enter a commit message first.', 'error')
      return false
    }

    setIsCommitting(true)
    try {
      const res = await fetch(`${SERVER}/api/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, stageAll: Boolean(stageAll) }),
      })
      const data = await readApiJson(res, 'Commit')
      if (data.error) {
        showToast(`Commit failed: ${userErrorMessage(data.error)}`, 'error')
        return false
      }

      showToast(`Committed: ${trimmed}`)
      setCommitMessage('')
      await loadData()
      setActiveTab('commits')
      return true
    } catch (e) {
      showToast(userErrorMessage(e, 'Commit failed because GitBro could not reach the repository service.'), 'error')
      return false
    } finally {
      setIsCommitting(false)
    }
  }

  const handleOpenFile = async (file) => {
    try {
      const res = await fetch(`${SERVER}/api/blob/${file.sha}`)
      const data = await readApiJson(res, `Opening ${file.path}`)
      if (!data.isBinary && !data.isLarge && typeof data.content !== 'string') {
        throw new Error(`GitBro returned no content for ${file.path}.`)
      }
      setActiveFile({
        ...file,
        content: data.content || '',
        isBinary: Boolean(data.isBinary),
        isLarge: Boolean(data.isLarge),
        size: data.size || 0,
      })
      setActiveConflictBlocks(null)
      setShowBlame(false)
      setActiveBlame(null)
      setBlameLoading(false)
    } catch (e) {
      showToast(userErrorMessage(e, `Could not open ${file.path}.`), 'error')
    }
  }

  const loadBlame = async (filePath) => {
    if (!filePath) return
    setBlameLoading(true)
    try {
      const res = await fetch(`${SERVER}/api/blame/${encodeURIComponent(filePath)}`)
      const data = await readApiJson(res, `Loading history for ${filePath}`)
      setActiveBlame(Array.isArray(data.lines) ? data.lines : [])
    } catch (e) {
      setActiveBlame([])
      showToast(userErrorMessage(e, `History information is unavailable for ${filePath}.`), 'error')
    } finally {
      setBlameLoading(false)
    }
  }

  const handleToggleBlame = async () => {
    if (!activeFile || activeFile.isConflict) return
    const next = !showBlame
    setShowBlame(next)
    if (next && !activeBlame) {
      await loadBlame(activeFile.path)
    }
  }

  const handleResolveConflict = async (filename) => {
    try {
      const res = await fetch(`${SERVER}/api/worktree/${encodeURIComponent(filename)}`)
      const data = await readApiJson(res, `Opening conflict in ${filename}`)
      if (typeof data.content !== 'string') throw new Error(`GitBro returned no content for ${filename}.`)

      const lines = (data.content || '').split('\n')
      const blocks = []
      let currentBlock = { id: 0, type: 'normal', lines: [] }
      let inInc = false
      let id = 1

      lines.forEach((line) => {
        if (line.startsWith('<<<<<<< HEAD')) {
          blocks.push(currentBlock)
          currentBlock = {
            id: id++,
            type: 'conflict',
            currentLines: [],
            incomingLines: [],
            resolutionChoice: 'smart',
            draft: '',
          }
          inInc = false
        } else if (line.startsWith('=======')) {
          inInc = true
        } else if (line.startsWith('>>>>>>>')) {
          blocks.push(currentBlock)
          currentBlock = { id: id++, type: 'normal', lines: [] }
          inInc = false
        } else {
          if (currentBlock.type === 'normal') currentBlock.lines.push(line)
          else if (inInc) currentBlock.incomingLines.push(line)
          else currentBlock.currentLines.push(line)
        }
      })
      blocks.push(currentBlock)

      const conflictBlocks = blocks
        .filter((b) => b.type === 'conflict' || b.lines.length > 0)
        .map((block) => {
          if (block.type !== 'conflict') return block
          return {
            ...block,
            draft: buildSmartMergeDraft(filename, block.currentLines, block.incomingLines),
          }
        })

      setActiveConflictBlocks(conflictBlocks)
      setActiveFile({ path: filename, isConflict: true, content: data.content })
      setShowBlame(false)
      setActiveBlame(null)
      setActiveTab('code')
    } catch (e) {
      showToast(userErrorMessage(e, `Could not read conflicted file: ${filename}`), 'error')
    }
  }

  const handleAcceptBlock = (id, choice) => {
    setActiveConflictBlocks((blocks) =>
      blocks.map((b) => {
        if (b.id !== id || b.type !== 'conflict') return b
        const nextDraft =
          choice === 'current'
            ? b.currentLines.join('\n')
            : choice === 'incoming'
              ? b.incomingLines.join('\n')
              : choice === 'both'
                ? [b.currentLines.join('\n'), b.incomingLines.join('\n')].filter(Boolean).join('\n\n')
                : buildSmartMergeDraft(activeFile?.path || '', b.currentLines, b.incomingLines)
        return { ...b, resolutionChoice: choice, draft: nextDraft }
      })
    )
  }

  const handleChangeBlockDraft = (id, draft) => {
    setActiveConflictBlocks((blocks) =>
      blocks.map((b) => (b.id === id ? { ...b, draft, resolutionChoice: 'edited' } : b))
    )
  }

  const handleSaveResolution = async () => {
    if (activeConflictBlocks.some((b) => b.type === 'conflict' && !b.draft?.trim())) {
      showToast('Resolve each conflict block before saving.', 'error')
      return
    }

    const finalLines = []
    activeConflictBlocks.forEach((b) => {
      if (b.type === 'normal') finalLines.push(...b.lines)
      else if (b.type === 'conflict') {
        finalLines.push(...String(b.draft || '').split('\n'))
      }
    })

    const content = finalLines.join('\n')
    try {
      const response = await fetch(`${SERVER}/api/worktree/${encodeURIComponent(activeFile.path)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      await readApiJson(response, `Saving ${activeFile.path}`)
      const staged = await runAction(['add', activeFile.path])
      if (staged.error) throw new Error(staged.error)
    } catch (error) {
      showToast(userErrorMessage(error, `Could not save conflict resolution for ${activeFile.path}.`), 'error')
      return
    }

    showToast('Conflict resolution saved and staged.')
    setActiveFile(null)
    setActiveConflictBlocks(null)
    setShowBlame(false)
    setActiveBlame(null)
    await loadData()
    setActiveTab('changes')
  }

  const handleOpenCommitDiff = async (commit) => {
    try {
      const hres = await fetch(`${SERVER}/api/commitdiff/${commit.sha}`)
      const data = await readApiJson(hres, `Loading diff for ${commit.short}`)
      setActiveCommitDiff({ ...commit, diffData: data })
    } catch (e) {
      showToast(userErrorMessage(e, `Could not load changes for commit ${commit.short}.`), 'error')
    }
  }

  const statusSummary = useMemo(() => {
    if (!state.status) return { total: 0, conflicts: 0 }
    const conflictFiles = new Set()
    for (const item of [...state.status.toCommit, ...state.status.notStaged]) {
      if (item.isConflict) conflictFiles.add(item.file)
    }
    const total =
      state.status.toCommit.length +
      state.status.notStaged.length +
      state.status.untracked.length
    return { total, conflicts: conflictFiles.size }
  }, [state.status])

  const focusCommitFlow = () => {
    setActiveTab('changes')
    setTimeout(() => {
      if (commitInputRef.current) {
        commitInputRef.current.focus()
      }
    }, 30)
  }

  if (view === 'welcome') {
    return (
      <>
        <WelcomeView
          onSelectRepo={handleSelectRepo}
          onOpenRecent={handleOpenRecent}
          onRemoveRecent={handleRemoveRecent}
          onClearRecents={handleClearRecents}
          recentRepos={recentRepos}
          welcomeError={welcomeError}
          onDismissError={() => setWelcomeError('')}
          connected={connected}
          repoName={state.repoName}
          onReturnToRepo={() => setView('dashboard')}
          isMac={isMac}
        />
        <Toast message={toastMsg} kind={toastKind} onDismiss={dismissToast} />
      </>
    )
  }

  const tabs = [
    {
      id: 'commits',
      icon: <GitCommit size={14} />,
      label: 'Commits',
      count: state.commits.length,
      badgeTone: 'neutral',
    },
    {
      id: 'changes',
      icon: <Plus size={14} />,
      label: 'Changes',
      count: statusSummary.total,
      badgeTone: statusSummary.conflicts > 0 ? 'red' : statusSummary.total > 0 ? 'dark' : 'neutral',
    },
    {
      id: 'code',
      icon: <FileCode2 size={14} />,
      label: 'Files',
      count: state.files.length,
      badgeTone: 'neutral',
    },
    {
      id: 'help',
      icon: <BookOpen size={14} />,
      label: 'Commands',
    },
  ]

  return (
    <div className={`app-shell flex h-screen w-full flex-col text-neutral-900 ${isMac ? 'pt-7' : 'pt-0'}`}>
      <div
        className="pointer-events-none fixed left-0 top-0 z-50 h-4 w-full"
        style={{ WebkitAppRegion: 'drag' }}
      />

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          repoName={state.repoName}
          head={state.head}
          connected={connected}
          branches={state.branches}
          onSwitchRepo={() => setView('welcome')}
          onSwitchBranch={handleSwitchBranch}
          onCreateBranch={handleCreateBranch}
          onPull={() => runRemoteAction('pull', 'pull', 'Pull complete')}
          onPush={() => runRemoteAction('push', 'push', 'Push complete')}
          onMergeBranch={handleMergeBranch}
          onOpenRemoteDialog={() => setShowRemoteDialog(true)}
          activeRemoteAction={activeRemoteAction}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <header className="shrink-0 border-b border-neutral-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <h1 className="truncate text-lg font-bold tracking-tight text-neutral-950">
                  {state.repoName || 'Repository'}
                </h1>
                <span className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-xs font-medium text-neutral-800">
                  <GitBranch size={12} className="text-neutral-700" />
                  {state.head || 'HEAD'}
                </span>
                {statusSummary.conflicts > 0 ? (
                  <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800">
                    {statusSummary.conflicts} {statusSummary.conflicts === 1 ? 'conflict' : 'conflicts'}
                  </span>
                ) : statusSummary.total > 0 ? (
                  <span className="rounded border border-neutral-300 bg-neutral-100 px-2 py-0.5 text-[11px] font-semibold text-neutral-900">
                    {statusSummary.total} pending {statusSummary.total === 1 ? 'change' : 'changes'}
                  </span>
                ) : (
                  <span className="rounded border border-green-200 bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-800">
                    Clean
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  title="Refresh repository data"
                  aria-label="Refresh repository data"
                  onClick={() => loadData(true)}
                  className="btn-secondary px-2.5 py-1.5"
                >
                  <RefreshCw size={14} className={isRefreshing ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={focusCommitFlow}
                  className="btn-primary px-3 py-1.5"
                >
                  <GitCommit size={14} />
                  Commit Changes
                </button>
              </div>
            </div>

            <nav aria-label="Workspace views" className="flex gap-1 border-t border-neutral-100 px-6">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id
                const badgeClass =
                  tab.badgeTone === 'red'
                    ? 'bg-red-100 text-red-800'
                    : tab.badgeTone === 'dark'
                      ? 'bg-neutral-900 text-white'
                      : isActive
                        ? 'bg-neutral-900 text-white'
                        : 'bg-neutral-100 text-neutral-700'

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative top-[1px] flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                      isActive
                        ? 'border-neutral-900 text-neutral-950'
                        : 'border-transparent text-neutral-600 hover:border-neutral-300 hover:text-neutral-950'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${badgeClass}`}>
                        {tab.count}
                      </span>
                    )}
                  </button>
                )
              })}
            </nav>
          </header>

          <div className="flex-1 overflow-y-auto p-6">
            {activeTab === 'commits' && (
              <CommitsView
                commits={state.commits}
                branches={state.branches}
                head={state.head}
                commitSearch={commitSearch}
                onCommitSearchChange={setCommitSearch}
                activeCommitDiff={activeCommitDiff}
                onOpenCommitDiff={handleOpenCommitDiff}
                onCloseCommitDiff={() => setActiveCommitDiff(null)}
                onCopyText={handleCopyText}
              />
            )}

            {activeTab === 'changes' && (
              <ChangesView
                status={state.status}
                onStageFile={stageFile}
                onStageAll={stageAllFiles}
                onResolveConflict={handleResolveConflict}
                onCommit={handleCreateCommit}
                isCommitting={isCommitting}
                commitMessage={commitMessage}
                onCommitMessageChange={setCommitMessage}
                commitInputRef={commitInputRef}
              />
            )}

            {activeTab === 'code' && (
              <CodeView
                files={state.files}
                latestCommitShort={state.commits[0]?.short || ''}
                fileSearch={fileSearch}
                onFileSearchChange={setFileSearch}
                activeFile={activeFile}
                onOpenFile={handleOpenFile}
                onCloseFile={() => {
                  setActiveFile(null)
                  setActiveConflictBlocks(null)
                  setShowBlame(false)
                  setActiveBlame(null)
                }}
                showBlame={showBlame}
                activeBlame={activeBlame}
                blameLoading={blameLoading}
                onToggleBlame={handleToggleBlame}
                activeConflictBlocks={activeConflictBlocks}
                onAcceptBlock={handleAcceptBlock}
                onChangeBlockDraft={handleChangeBlockDraft}
                onSaveResolution={handleSaveResolution}
                onCopyText={handleCopyText}
              />
            )}

            {activeTab === 'help' && <HelpView onCopyText={handleCopyText} />}
          </div>
        </main>
      </div>

      <RemoteDialog
        open={showRemoteDialog}
        remoteName={remoteName}
        remoteUrl={remoteUrl}
        onRemoteNameChange={setRemoteName}
        onRemoteUrlChange={setRemoteUrl}
        onClose={() => setShowRemoteDialog(false)}
        onSave={handleSaveRemote}
        isWorking={activeRemoteAction === 'remote'}
      />

      <Toast message={toastMsg} kind={toastKind} onDismiss={dismissToast} />
    </div>
  )
}
