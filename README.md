# GitBro — Custom Git-Compatible VCS Engine & Desktop Client

GitBro is a distributed version control system engineered from scratch in **Node.js** with **zero Git dependencies** (only `commander` for CLI parsing). It implements Git's core internals content-addressable SHA-1/zlib object storage, recursive binary trees, multi-parent commits, an optimized Myers diff engine, line-level `diff3` three-way merging with Lowest Common Ancestor (LCA) traversal, an authenticated HTTP remote sync server, and a clean, solid-styled **Electron + React** desktop client.

---

## System Architecture

```mermaid
flowchart TB
  CLI["CLI Tool (mygit/bin/gitbro.js)<br/>18 Commands via Commander.js"] --> Engine
  Desktop["Desktop GUI (Electron + React)<br/>Modular Solid UI • Commit Graph • Split/Unified Diff • Blame • Conflict Resolver"] -->|HTTP 127.0.0.1:0| Server
  Engine["Core VCS Engine (mygit/src/)<br/>SHA-1/zlib Objects • Binary Trees • Bounded Myers Diff • diff3 + BFS LCA"] --> Store[(".gitbro/ Store<br/>objects/, refs/heads/, refs/remotes/, HEAD, index")]
  Server["HTTP Transport & API Server (webui.js)<br/>Gzip Sync • Bearer Auth • Binary/Size Guards • Non-FF 409"] --> Store
  CLI <-->|GET /info/refs • POST /receive| Server
```

---

## Core Internals & Algorithms

| Component | Implementation | Key Engineering Details |
| :--- | :--- | :--- |
| **Object Store** | [objects.js](mygit/src/utils/objects.js) | Exact Git header `<type> <size>\0<content>`, SHA-1 hashing, `zlib` DEFLATE compression, 2-char directory sharding (`objects/ab/cdef...`). |
| **Trees & Commits** | [repository.js](mygit/src/utils/repository.js) | Recursive binary trees (`<mode> <name>\0<20-byte SHA>`), multi-parent merge commits, symbolic `HEAD`, JSON delta staging index with `null` deletion tombstones. |
| **Diff Engine** | [diff.js](mygit/src/diff.js) | $O(N)$ fast paths for pure insertions/deletions, common prefix/suffix trimming, compact `Int32Array` trace slices in Myers diff, and a `MAX_D = 2500` memory-bounded fallback. |
| **3-Way Merge** | [merge.js](mygit/src/merge.js) | BFS **Lowest Common Ancestor (LCA)** over the commit DAG, fast-forward working-tree sync, line-level **`diff3`** auto-merge of non-overlapping edits, delete/modify conflict detection, and `MERGE_HEAD` resolution commits. |
| **HTTP Sync & API** | [webui.js](mygit/src/webui.js), [push.js](mygit/src/push.js), [pull.js](mygit/src/pull.js) | Gzip-compressed JSON transport, incremental DAG object collection (`stopSHA`), SHA-1 integrity checks, path-traversal protection, **non-fast-forward `409` rejection** (`--force` override), constant-time Bearer token auth (`crypto.timingSafeEqual`), NUL-byte binary detection, and size/line caps (`1 MB` diff, `2 MB` blob, `2,000` preview lines). |
| **Desktop GUI** | [main.js](gitbro-desktop/electron/main.js), [App.jsx](gitbro-desktop/src/App.jsx) | Sandboxed Electron (`contextIsolation: true`, `minWidth: 960`, `minHeight: 640`, `ELECTRON_RUN_AS_NODE=1` sidecar on ephemeral port `0`), platform-aware titlebar inset, solid-color light UI (no gradients, blur, or emojis), and modular React views. |

---

## Desktop GUI Features (`gitbro-desktop`)

- **Welcome Launcher & Recent Repositories** ([WelcomeView.jsx](gitbro-desktop/src/components/WelcomeView.jsx)): Clean folder picker with `.gitbro` repository validation, dismissible inline errors, and a recent-repositories list showing folder names, full paths, single-entry removal, and `Clear all`.
- **Sidebar Navigation & Sync** ([Sidebar.jsx](gitbro-desktop/src/components/Sidebar.jsx), [RemoteDialog.jsx](gitbro-desktop/src/components/RemoteDialog.jsx)): Live connection status indicator (`Connected` / `Offline`), current branch badge, inline branch creation with keyboard submit/cancel (`Enter` / `Escape`) and validation, per-action `Pulling...` / `Pushing...` states, a two-step **Select branch + Merge** workflow (preventing accidental merges on dropdown change), and an accessible `Add Remote` modal.
- **Commit History & Diff Viewer** ([CommitsView.jsx](gitbro-desktop/src/components/CommitsView.jsx)): Aligned SVG Bézier commit graph, search across message/author/SHA, clickable SHA copy buttons, and a full-area commit diff viewer with a **Split / Unified** view toggle, per-file `+`/`-` stats, and clear **Binary**, **Large File**, and **Preview truncated** notices.
- **Working Tree Changes & Commit Composer** ([ChangesView.jsx](gitbro-desktop/src/components/ChangesView.jsx)): Deduplicated **Merge Conflicts** section, always-visible `Stage` and `Resolve Conflict` row actions, and a sticky **Commit Changes** panel supporting `Ctrl+Enter` / `Cmd+Enter`, selective staged-only vs. `Include all unstaged & untracked changes` mode, and an accurate pending-files preview.
- **Tracked Files, Blame & Conflict Resolver** ([CodeView.jsx](gitbro-desktop/src/components/CodeView.jsx)): Interactive folder filter pills, path/SHA search, line-numbered code viewer with one-click copy and binary/large-file guards, line-by-line blame view, and a two-column (`Current Change (HEAD)` vs. `Incoming Change`) conflict resolver with **Use Current**, **Use Incoming**, **Use Both**, and syntax-aware **Smart Merge** drafts.
- **Searchable CLI Reference & Ergonomics** ([HelpView.jsx](gitbro-desktop/src/components/HelpView.jsx), [Toast.jsx](gitbro-desktop/src/components/Toast.jsx)): Filterable CLI command cheat sheet with one-click copy, global `Escape` key navigation for dialogs and detail views, and dismissible notifications.

---

## HTTP Transport & Local API Endpoints

All endpoints are served by `createWebuiServer` in [webui.js](mygit/src/webui.js) (with optional `Authorization: Bearer <token>` enforcement when `--token` or `GITBRO_TOKEN` is configured):

| Method & Endpoint | Purpose | Key Behavior |
| :--- | :--- | :--- |
| `GET /` | Health check | Returns `{ status: "gitbro api running", repo }` (exempt from auth). |
| `GET /info/refs` | Remote fetch/clone | Returns gzip-compressed `{ refs, objects }` for all heads and objects. |
| `POST /receive` | Remote push target | Validates object types and SHA-1 hashes, guards ref paths, rejects non-fast-forward updates with `409` unless `force: true`. |
| `GET /api/info` | Repository summary | Returns `{ branches, head, files, repoName }`. |
| `GET /api/commits` | Commit DAG walk | Walks reachable commits sorted newest-first (up to 150 commits). |
| `GET /api/status` | Working tree status | Returns `{ branch, toCommit, notStaged, untracked }` with conflict flags. |
| `GET /api/commitdiff/:sha` | Commit diff | Uses $O(N)$ new/deleted fast paths, binary detection (`isBinary`), size caps (`isLarge`), and `2,000`-line truncation (`isTruncated`). |
| `GET /api/blob/:sha` | Blob preview | Returns `{ content, isBinary, isLarge, size }`, skipping binary payloads and blobs over `2 MB`. |
| `GET /api/blame/:filepath` | Line-by-line blame | Traces line origins across commit history; skips binary and `> 1 MB` snapshots. |
| `GET` / `POST /api/worktree/:filepath` | Worktree read/write | Reads or saves working-tree files with repository boundary checks (used by conflict resolution). |
| `POST /api/commit` | Create commit | Optionally runs `add(['.'])` (`stageAll`) and records a commit. |
| `POST /api/run` | Execute CLI subcommand | Spawns `gitbro <args>` inside the repository directory and returns `{ output, error, exitCode }`. |

---

## Quick Start

### 1. Install CLI Tool (`mygit`)

```bash
cd mygit
npm install
npm link

gitbro --version
gitbro --help
```

### 2. Local Workflow

```bash
gitbro init my-project
cd my-project

echo "Hello GitBro" > README.md
gitbro add README.md
gitbro commit -m "Initial commit"

gitbro branch feature-auth
gitbro checkout feature-auth
# ... make edits ...
gitbro add .
gitbro commit -m "Add auth"

gitbro checkout main
gitbro merge feature-auth
gitbro log
```

### 3. Remote Server & Team Collaboration

**Start a repository server (default port `9000`, with optional Bearer token authentication):**
```bash
mkdir team-repo.gitbro && cd team-repo.gitbro
gitbro init
gitbro webui -p 3000 --token my-team-secret
# Or via environment variable:
# GITBRO_TOKEN=my-team-secret gitbro webui -p 3000
```

**Push, Clone, and Pull across any LAN, VPN, or Cloud host:**
```bash
# Configure token once globally (or pass --token / GITBRO_TOKEN)
gitbro config auth.token my-team-secret

# Push local commits
gitbro remote add origin http://192.168.1.50:3000
gitbro push origin main

# Clone on another machine
gitbro clone http://192.168.1.50:3000 my-project
cd my-project

# Pull & merge updates (fast-forward or 3-way merge)
gitbro pull origin main
```

### 4. Desktop GUI (`gitbro-desktop`)

```bash
cd gitbro-desktop
npm install
npm start                # Run Vite + Electron in development
npm run build            # Build production frontend assets
npm run electron:build   # Package Windows NSIS installer via electron-builder
```

---

## Testing

GitBro includes a zero-dependency automated test suite built with Node's built-in `node:test` runner (**28 tests across 4 suites**):

```bash
cd mygit
npm test
```

The suite verifies:
- **Object store & trees** ([objects.test.js](mygit/test/objects.test.js)): exact Git SHA-1 compatibility (`hello\n`, empty blob), zlib round-trips, recursive binary trees, multi-parent commits, local timezone offset formatting, and filenames with spaces.
- **Myers diff** ([diff.test.js](mygit/test/diff.test.js)): empty, identical, pure insert/delete, multi-hunk minimal edit scripts, `diff --cached` with staged deletions, and 15,000-line / 5,000-line large-file diff regression checks without OOM.
- **Branching & `diff3` merge** ([merge.test.js](mygit/test/merge.test.js)): `checkout` cleanup, `findLCA`, fast-forward file deletions, non-overlapping same-file auto-merge, clean deletions, modify/delete conflicts, `MERGE_HEAD` 2-parent merge commits, and `commit --amend`.
- **HTTP remote sync, API & security** ([remote.test.js](mygit/test/remote.test.js)): `push` -> `clone`, incremental push, non-fast-forward `409` rejection + `--force`, merge-aware `pull`, path-traversal/tampered-SHA rejection, constant-time Bearer auth, `/api/commitdiff` + `/api/blame`, and large initial-commit + binary PNG `/api/commitdiff` & `/api/blob` regression handling.

---

## Supported Commands (18 CLI Commands)

* **Repository & Inspection:** `init [directory]`, `clone <url> [directory] [-t|--token]`, `status`, `log`, `diff [--cached]`
* **Staging & Committing:** `add <files...>`, `rm [--cached] <files...>`, `commit -m "..." [--amend] [--author] [--email]`, `config [key] [value] [-l|--list]`
* **Branching & Merging:** `branch [name] [-d|--delete]`, `checkout <branch>`, `merge <branch>`
* **Remote Sync & Server:** `remote [add <n> <url>|remove <n>]`, `push [remote] [branch] [-f|--force] [-t|--token]`, `pull [remote] [branch] [-t|--token]`, `webui [path] [-p|--port] [--host] [-t|--token]`
* **Low-Level Plumbing:** `hash-object <file> [-w|--write]`, `cat-file <hash> [-p|-t|-s]`

---

## Capabilities & Known Trade-offs

* **What works today:** Complete local & distributed Git workflow over HTTP, exact Git-compatible loose object store, memory-bounded Myers diff with binary/size safeguards, line-level `diff3` + LCA merging, non-fast-forward protection, optional Bearer token auth, and a solid-styled cross-platform Electron + React desktop UI.
* **Intentional scope boundaries:**
  * Uses loose objects only (no `.pack`/`.idx` delta packfiles) and a JSON staging index instead of binary `DIRC`.
  * Plain HTTP transport (terminate TLS with Nginx/Caddy/tunnel in untrusted networks); single shared Bearer token rather than multi-user RBAC.

---

## Project Structure

```text
GitBro/
├── mygit/                           # Core VCS Engine & CLI (ESM Node.js)
│   ├── bin/gitbro.js                # Commander.js entry point (18 commands)
│   ├── src/                         # Command implementations & HTTP server (webui.js)
│   │   └── utils/                   # objects.js, repository.js, ignore.js, cli.js
│   └── test/                        # node:test unit & integration suites (28 tests)
├── gitbro-desktop/                  # Electron + React + Tailwind Desktop App
│   ├── electron/                    # Main process (ELECTRON_RUN_AS_NODE sidecar) & preload IPC
│   └── src/
│       ├── App.jsx                  # Top-level state, polling, keyboard shortcuts & routing
│       ├── main.jsx                 # React root & AppErrorBoundary
│       ├── index.css                # Solid-color theme tokens & reusable button/input classes
│       ├── utils/
│       │   └── gitHelpers.js        # Smart-merge scoring, error mapping, date & size formatters
│       └── components/              # Modular views & dialogs
│           ├── WelcomeView.jsx      # Repository picker & recent-repo list
│           ├── Sidebar.jsx          # Branch switcher, pull/push, two-step merge, remote trigger
│           ├── CommitsView.jsx      # SVG commit graph & split/unified diff viewer
│           ├── ChangesView.jsx      # Status groups, conflict list & inline commit panel
│           ├── CodeView.jsx         # Folder filters, file/blame viewer & 2-column conflict resolver
│           ├── HelpView.jsx         # Searchable CLI command reference with copy buttons
│           ├── RemoteDialog.jsx     # Add remote modal dialog
│           └── Toast.jsx            # Dismissible notification toast
└── README.md
```

## License

MIT
