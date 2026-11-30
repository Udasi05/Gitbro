import fs from 'fs';
import path from 'path';
import { readObject, writeObject } from './objects.js';

export function getHeadSHA(gitRoot) {
  const head = fs.readFileSync(path.join(gitRoot, 'HEAD'), 'utf8').trim();
  if (!head.startsWith('ref: ')) return head || null;

  const refPath = path.join(gitRoot, head.slice(5));
  return fs.existsSync(refPath) ? fs.readFileSync(refPath, 'utf8').trim() : null;
}

export function getCurrentBranch(gitRoot) {
  const head = fs.readFileSync(path.join(gitRoot, 'HEAD'), 'utf8').trim();
  return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : null;
}

export function updateHead(gitRoot, sha) {
  const headPath = path.join(gitRoot, 'HEAD');
  const head = fs.readFileSync(headPath, 'utf8').trim();
  if (!head.startsWith('ref: ')) {
    fs.writeFileSync(headPath, `${sha}\n`);
    return;
  }

  const refPath = path.join(gitRoot, head.slice(5));
  fs.mkdirSync(path.dirname(refPath), { recursive: true });
  fs.writeFileSync(refPath, `${sha}\n`);
}

export function parseCommit(content) {
  const lines = Buffer.isBuffer(content) ? content.toString('utf8').split('\n') : String(content).split('\n');
  const headers = {};
  const parents = [];
  let i = 0;

  while (i < lines.length && lines[i] !== '') {
    const separator = lines[i].indexOf(' ');
    if (separator > 0) {
      const key = lines[i].slice(0, separator);
      const value = lines[i].slice(separator + 1);
      if (key === 'parent') parents.push(value);
      else headers[key] = value;
    }
    i++;
  }

  // `parent` remains available for first-parent history callers, while `parents`
  // retains all parents of a merge commit.
  if (parents.length) headers.parent = parents[0];
  return { headers, parents, message: lines.slice(i + 1).join('\n').trim() };
}

export function readTreeFlat(treeSHA, gitRoot, prefix = '') {
  const { content } = readObject(treeSHA, gitRoot);
  const files = {};
  let offset = 0;

  while (offset < content.length) {
    const nullIndex = content.indexOf(0, offset);
    if (nullIndex === -1 || nullIndex + 21 > content.length) throw new Error('Corrupt tree object');
    const entryHeader = content.slice(offset, nullIndex).toString('utf8');
    const spaceIndex = entryHeader.indexOf(' ');
    if (spaceIndex === -1) throw new Error('Corrupt tree object');
    const mode = entryHeader.slice(0, spaceIndex);
    const name = entryHeader.slice(spaceIndex + 1);
    const sha = content.slice(nullIndex + 1, nullIndex + 21).toString('hex');
    offset = nullIndex + 21;
    const filePath = prefix ? `${prefix}/${name}` : name;
    if (mode === '40000') Object.assign(files, readTreeFlat(sha, gitRoot, filePath));
    else files[filePath] = { sha, mode };
  }

  return files;
}

export function getCommitTree(commitSHA, gitRoot) {
  if (!commitSHA) return {};
  const { content } = readObject(commitSHA, gitRoot);
  const { headers } = parseCommit(content);
  if (!headers.tree) throw new Error(`No tree in commit ${commitSHA}`);
  return readTreeFlat(headers.tree, gitRoot);
}

export function getHeadTree(gitRoot) {
  return getCommitTree(getHeadSHA(gitRoot), gitRoot);
}

// Build a complete recursive tree from a flat path map. Values may be either
// blob SHAs or `{ sha, mode }` entries returned by readTreeFlat.
export function buildTree(files, gitRoot) {
  const directories = {};
  const blobs = {};

  for (const [filePath, value] of Object.entries(files)) {
    const sha = typeof value === 'string' ? value : value?.sha;
    const mode = typeof value === 'string' ? '100644' : value?.mode || '100644';
    if (!sha) throw new Error(`Invalid tree entry for '${filePath}'`);

    const slash = filePath.indexOf('/');
    if (slash === -1) blobs[filePath] = { sha, mode };
    else {
      const directory = filePath.slice(0, slash);
      const rest = filePath.slice(slash + 1);
      directories[directory] ||= {};
      directories[directory][rest] = { sha, mode };
    }
  }

  const entries = [
    ...Object.keys(directories).map((name) => ({ name, mode: '40000', sha: buildTree(directories[name], gitRoot) })),
    ...Object.entries(blobs).map(([name, entry]) => ({ name, ...entry })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  let content = Buffer.alloc(0);
  for (const entry of entries) {
    content = Buffer.concat([
      content,
      Buffer.from(`${entry.mode} ${entry.name}\0`),
      Buffer.from(entry.sha, 'hex'),
    ]);
  }
  return writeObject('tree', content, gitRoot);
}

export function applyIndexToTree(tree, index) {
  const result = { ...tree };
  for (const [filePath, sha] of Object.entries(index)) {
    if (sha === null) delete result[filePath];
    else result[filePath] = { sha, mode: '100644' };
  }
  return result;
}

export function getAncestors(sha, gitRoot) {
  const visited = new Set();
  const queue = [sha];
  while (queue.length) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    try {
      const { content } = readObject(cur, gitRoot);
      const { parents } = parseCommit(content);
      queue.push(...parents);
    } catch {}
  }
  return visited;
}

export function findLCA(shaA, shaB, gitRoot) {
  const ancestorsA = getAncestors(shaA, gitRoot);
  const queue = [shaB];
  const visited = new Set();
  while (queue.length) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    if (ancestorsA.has(cur)) return cur;
    try {
      const { content } = readObject(cur, gitRoot);
      const { parents } = parseCommit(content);
      queue.push(...parents);
    } catch {}
  }
  return null;
}

export function removeFileAndEmptyParents(filePath, repoRoot) {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedFile = path.resolve(filePath);
  if (resolvedFile !== resolvedRoot && !resolvedFile.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Refusing to remove path outside repository: ${filePath}`);
  }
  if (fs.existsSync(resolvedFile)) {
    fs.unlinkSync(resolvedFile);
  }
  let dir = path.dirname(resolvedFile);
  while (dir !== resolvedRoot && dir.startsWith(`${resolvedRoot}${path.sep}`)) {
    try {
      if (fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

export function syncWorkingTree(oldTree, newTree, gitRoot, repoRoot) {
  for (const file of Object.keys(oldTree || {})) {
    if (!Object.hasOwn(newTree, file)) {
      removeFileAndEmptyParents(path.join(repoRoot, file), repoRoot);
    }
  }

  for (const [file, entry] of Object.entries(newTree || {})) {
    const dest = path.join(repoRoot, file);
    const oldEntry = oldTree?.[file];
    if (oldEntry && oldEntry.sha === entry.sha && fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const { content } = readObject(entry.sha, gitRoot);
    fs.writeFileSync(dest, content);
  }
}

export function formatTimezoneOffset(date = new Date()) {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const hours = String(Math.floor(abs / 60)).padStart(2, '0');
  const mins = String(abs % 60).padStart(2, '0');
  return `${sign}${hours}${mins}`;
}
