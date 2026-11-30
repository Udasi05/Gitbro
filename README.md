# GitBro — Custom Git-Compatible VCS Engine

GitBro is a distributed version control system engineered from scratch in **Node.js** with **zero Git dependencies** (only `commander` for CLI parsing). It implements Git's core internals—content-addressable SHA-1/zlib object storage, recursive binary trees, multi-parent commits, the Myers diff algorithm, hunk-level `diff3` three-way merging with Lowest Common Ancestor (LCA) traversal, an authenticated HTTP remote sync server, and an **Electron + React** desktop GUI.

---

## System Architecture

```mermaid
flowchart TB
  CLI["CLI Tool (mygit/bin/gitbro.js)<br/>18 Commands via Commander.js"] --> Engine
  Desktop["Desktop GUI (Electron + React)<br/>SVG Commit Graph, Diff, Blame, Conflict Resolver"] -->|HTTP 127.0.0.1:0| Server
  Engine["Core VCS Engine (mygit/src/)<br/>SHA-1/zlib Objects • Binary Trees • Myers Diff • diff3 + BFS LCA"] --> Store[(".gitbro/ Store<br/>objects/, refs/heads/, refs/remotes/, HEAD, index")]
  Server["HTTP Transport & API Server (webui.js)<br/>Gzip Sync • Bearer Auth • SHA-1 Verification • Non-FF 409"] --> Store
  CLI <-->|GET /info/refs • POST /receive| Server
```

---

## Core Internals & Algorithms

| Component | Implementation | Key Engineering Details |
| :--- | :--- | :--- |
| **Object Store** | [objects.js](mygit/src/utils/objects.js) | Exact Git header `<type> <size>\0<content>`, SHA-1 hashing, `zlib` DEFLATE compression, 2-char directory sharding (`objects/ab/cdef...`). |
| **Trees & Commits** | [repository.js](mygit/src/utils/repository.js) | Recursive binary trees (`<mode> <name>\0<20-byte SHA>`), multi-parent merge commits, symbolic `HEAD`, JSON delta staging index with `null` deletion tombstones. |
| **Diff Engine** | [diff.js](mygit/src/diff.js) | $O((N+M)D)$ **Myers diff** algorithm computing shortest edit scripts and unified context hunks (`gitbro diff`, `diff --cached`, and UI commit diff/blame). |
| **3-Way Merge** | [merge.js](mygit/src/merge.js) | BFS **Lowest Common Ancestor (LCA)** over the commit DAG, fast-forward working-tree sync, line-level **`diff3`** auto-merge of non-overlapping edits, delete/modify conflict detection, and `MERGE_HEAD` resolution commits. |
| **HTTP Sync** | [webui.js](mygit/src/webui.js), [push.js](mygit/src/push.js), [pull.js](mygit/src/pull.js) | Gzip-compressed JSON transfer, incremental DAG object collection (`stopSHA`), SHA-1 integrity checks, path-traversal protection, **non-fast-forward `409` rejection** (`--force` override), and constant-time Bearer token auth (`crypto.timingSafeEqual`). |
| **Desktop GUI** | [main.js](gitbro-desktop/electron/main.js), [App.jsx](gitbro-desktop/src/App.jsx) | Sandboxed Electron (`contextIsolation: true`, `ELECTRON_RUN_AS_NODE=1` sidecar on ephemeral port `0`), SVG Bézier commit graph, side-by-side diffs, line blame, and interactive visual conflict resolver. |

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

**Start a repository server (with optional Bearer token authentication):**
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
npm run electron:build   # Package Windows NSIS installer via electron-builder
```

---

## Testing

GitBro includes a zero-dependency automated test suite built with Node's built-in `node:test` runner:

```bash
cd mygit
npm test
```

The suite verifies:
- **Object store & trees** ([objects.test.js](mygit/test/objects.test.js)): exact Git SHA-1 compatibility (`hello\n`, empty blob), zlib round-trips, recursive binary trees, multi-parent commits.
- **Myers diff** ([diff.test.js](mygit/test/diff.test.js)): empty, identical, pure insert/delete, multi-hunk minimal edit scripts, and `diff --cached` with staged deletions.
- **Branching & `diff3` merge** ([merge.test.js](mygit/test/merge.test.js)): `checkout` cleanup, `findLCA`, fast-forward file deletions, non-overlapping same-file auto-merge, clean deletions, modify/delete conflicts, and `MERGE_HEAD` 2-parent merge commits.
- **HTTP remote sync & security** ([remote.test.js](mygit/test/remote.test.js)): `push` → `clone`, incremental push, non-fast-forward `409` rejection + `--force`, merge-aware `pull`, path-traversal/tampered-SHA rejection, constant-time Bearer auth, and `/api/commitdiff` + `/api/blame`.

---

## Supported Commands (18 CLI Commands)

* **Repository & Inspection:** `init`, `clone [--token]`, `status`, `log`, `diff [--cached]`
* **Staging & Committing:** `add <files...>`, `rm [--cached] <files...>`, `commit -m "..." [--amend]`, `config [key] [value] [-l]`
* **Branching & Merging:** `branch [name] [-d]`, `checkout <branch>`, `merge <branch>`
* **Remote Sync & Server:** `remote [add|remove]`, `push [remote] [branch] [-f|--force] [-t|--token]`, `pull [remote] [branch] [-t|--token]`, `webui [path] [-p] [--host] [-t|--token]`
* **Low-Level Plumbing:** `hash-object <file> [-w]`, `cat-file <hash> [-p|-t|-s]`

---

## Capabilities & Known Trade-offs

* **What works today:** Complete local & distributed Git workflow over HTTP, exact Git-compatible loose object store, line-level `diff3` + LCA merging, non-fast-forward protection, optional Bearer token auth, and a cross-platform Electron + React UI.
* **Intentional scope boundaries (system-design next steps):**
  * Uses loose objects only (no `.pack`/`.idx` delta packfiles) and a JSON staging index instead of binary `DIRC`.
  * Plain HTTP transport (terminate TLS with Nginx/Caddy/tunnel in untrusted networks); single shared Bearer token rather than multi-user RBAC.

---

## Project Structure

```text
GitBro/
├── mygit/                     # Core VCS Engine & CLI (ESM Node.js)
│   ├── bin/gitbro.js          # Commander.js entry point (19 commands)
│   ├── src/                   # Command implementations & HTTP server (webui.js)
│   │   └── utils/             # objects.js, repository.js, ignore.js, cli.js
│   └── test/                  # node:test unit & integration suites
├── gitbro-desktop/            # Electron + React + Tailwind Desktop App
│   ├── electron/              # Main process (ELECTRON_RUN_AS_NODE sidecar) & preload IPC
│   └── src/App.jsx            # Commit graph, diff/blame viewer, conflict resolver
└── README.md
```

## License

MIT
