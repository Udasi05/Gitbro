const syntaxAwareExtensions = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'json', 'css', 'html', 'md', 'yaml',
  'yml', 'py', 'java', 'c', 'cc', 'cpp', 'h', 'hpp', 'rs', 'go', 'rb', 'php', 'sh',
])

export function getFileExtension(filename) {
  const parts = String(filename || '').split('.')
  return parts.length > 1 ? parts.pop().toLowerCase() : ''
}

export function isBalanced(text) {
  const pairs = { '{': '}', '[': ']', '(': ')' }
  const openers = Object.keys(pairs)
  const closers = Object.values(pairs)
  const stack = []

  for (const ch of text) {
    if (openers.includes(ch)) stack.push(ch)
    else if (closers.includes(ch)) {
      const last = stack.pop()
      if (!last || pairs[last] !== ch) return false
    }
  }

  return stack.length === 0
}

export function scoreSyntaxShape(text, filename) {
  const ext = getFileExtension(filename)
  const trimmed = text.trim()
  let score = 0

  if (!trimmed) return 0
  if (syntaxAwareExtensions.has(ext)) score += 1
  if (isBalanced(trimmed)) score += 2
  if (/\b(function|class|const|let|var|export|import|return|if|for|while|switch|def|public|private|type|interface)\b/.test(trimmed)) score += 1.5
  if (/[;{}\]]$/.test(trimmed)) score += 0.5
  if (ext === 'json' && /^[{\[]/.test(trimmed)) score += 1
  if (ext === 'md' && /^#{1,6}\s/.test(trimmed)) score += 0.5

  return score + trimmed.split('\n').length * 0.05
}

export function buildSmartMergeDraft(filename, currentLines, incomingLines) {
  const currentText = currentLines.join('\n').trimEnd()
  const incomingText = incomingLines.join('\n').trimEnd()

  if (!currentText) return incomingText
  if (!incomingText) return currentText
  if (currentText === incomingText) return currentText

  const currentScore = scoreSyntaxShape(currentText, filename)
  const incomingScore = scoreSyntaxShape(incomingText, filename)

  if (Math.abs(currentScore - incomingScore) >= 1.5) {
    return currentScore >= incomingScore ? currentText : incomingText
  }

  const merged = []
  const seen = new Set()
  const appendLine = (line) => {
    const normalized = line.trim()
    if (!normalized) {
      if (merged.length && merged[merged.length - 1] !== '') merged.push('')
      return
    }
    if (!seen.has(normalized)) {
      merged.push(line)
      seen.add(normalized)
    }
  }

  currentLines.forEach(appendLine)
  if (merged.length && incomingLines.some((line) => line.trim() && !seen.has(line.trim()))) merged.push('')
  incomingLines.forEach(appendLine)

  return merged.join('\n') || currentText || incomingText
}

export function summarizeHunk(hunk) {
  return (hunk?.lines || []).reduce((acc, line) => {
    if (line.t === 'add') acc.additions++
    else if (line.t === 'del') acc.deletions++
    else acc.context++
    return acc
  }, { additions: 0, deletions: 0, context: 0 })
}

export function userErrorMessage(error, fallback = 'Something went wrong. Please try again.') {
  const raw = String(error?.message || error || '').trim()
  if (!raw) return fallback
  if (/EADDRINUSE|address already in use/i.test(raw)) return 'Another process is using this port. Close that process or retry to let GitBro choose another port.'
  if (/ENOENT|no such file or directory/i.test(raw)) return 'A required file or folder could not be found. Check that the repository still exists.'
  if (/EACCES|EPERM|permission denied|access is denied/i.test(raw)) return 'GitBro does not have permission to access this file or folder.'
  if (/ENOSPC|no space left/i.test(raw)) return 'The drive is out of space. Free some space and try again.'
  if (/ECONNREFUSED|Failed to fetch|fetch failed|connection error/i.test(raw)) return 'GitBro lost its connection to the local repository service. Reopen the repository and try again.'
  if (/ETIMEDOUT|timed out/i.test(raw)) return 'The operation took too long. Check the server or network and try again.'
  if (/ENOTFOUND|getaddrinfo/i.test(raw)) return 'The remote server address could not be found. Check the remote URL and your network.'
  if (/not a GitBro repository|not a gitbro repository/i.test(raw)) return 'This folder is not a GitBro repository. Choose a folder containing .gitbro, or initialize it with “gitbro init”.'
  if (/nothing to commit/i.test(raw)) return 'There are no staged changes to commit.'
  if (/remote .* already exists/i.test(raw)) return 'That remote name is already in use. Choose another name or remove the existing remote first.'
  if (/no such remote/i.test(raw)) return 'That remote is not configured. Add it from Remote & merge, then try again.'
  if (/branch .* already exists/i.test(raw)) return 'A branch with that name already exists. Choose a different branch name.'
  if (/branch .* not found|did not match any branch/i.test(raw)) return 'That branch could not be found. Refresh the repository and choose an existing branch.'
  if (/cannot switch branches with uncommitted changes|cannot merge with uncommitted changes|cannot pull with uncommitted changes/i.test(raw)) return 'Save your current work first. Commit or remove staged, unstaged, and untracked changes, then retry.'
  if (/conflict|CONFLICT|MERGE_HEAD/i.test(raw)) return `${raw}\nResolve the conflicted files in Changes, stage them, then create a commit to finish the merge.`
  return raw
}

export async function readApiJson(response, action) {
  let data
  try { data = await response.json() }
  catch { throw new Error(`${action} failed: the local service returned an unreadable response.`) }
  if (!response.ok || data?.error) {
    throw new Error(userErrorMessage(data?.error || `${action} failed (HTTP ${response.status}).`))
  }
  return data
}

export function formatCommitDate(isoDate) {
  if (!isoDate) return 'Unknown date'
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return 'Unknown date'
  const diffMs = Date.now() - date.getTime()
  const diffMinutes = Math.floor(diffMs / 60000)
  if (diffMinutes >= 0 && diffMinutes < 1) return 'Just now'
  if (diffMinutes >= 1 && diffMinutes < 60) return `${diffMinutes}m ago`
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours >= 1 && diffHours < 24) return `${diffHours}h ago`
  const datePart = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const timePart = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${datePart} at ${timePart}`
}

export function getRepoDisplayName(repoPath) {
  return String(repoPath || '').split(/[\\/]/).filter(Boolean).pop() || 'Repository'
}

export function splitFilePath(filePath) {
  const normalized = String(filePath || '')
  const idx = normalized.lastIndexOf('/')
  if (idx === -1) return { dir: '', name: normalized }
  return { dir: normalized.slice(0, idx + 1), name: normalized.slice(idx + 1) }
}

export function formatByteSize(bytes) {
  const n = Number(bytes || 0)
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}
