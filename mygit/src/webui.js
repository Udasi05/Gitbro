import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { readObject, getGitRoot, sha1 } from './utils/objects.js';
import { getAncestors, getCurrentBranch, getHeadSHA, parseCommit, readTreeFlat } from './utils/repository.js';
import { myersDiff } from './diff.js';
import { getStatusData } from './status.js';
import { add } from './add.js';
import { commit } from './commit.js';

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

function getAllObjects(gitRoot) {
  const objectsDir = path.join(gitRoot, 'objects');
  const objects = {};
  if (!fs.existsSync(objectsDir)) return objects;

  for (const prefix of fs.readdirSync(objectsDir)) {
    const prefixDir = path.join(objectsDir, prefix);
    if (!fs.statSync(prefixDir).isDirectory()) continue;
    for (const suffix of fs.readdirSync(prefixDir)) {
      const sha = prefix + suffix;
      try {
        const { type, content } = readObject(sha, gitRoot);
        objects[sha] = { type, content: content.toString('base64') };
      } catch {}
    }
  }

  return objects;
}

function getAllRefs(gitRoot) {
  const refs = {};
  const heads = path.join(gitRoot, 'refs', 'heads');
  if (fs.existsSync(heads)) {
    for (const branch of fs.readdirSync(heads)) {
      refs[`refs/heads/${branch}`] = fs.readFileSync(path.join(heads, branch), 'utf8').trim();
    }
  }
  const headPath = path.join(gitRoot, 'HEAD');
  if (fs.existsSync(headPath)) refs.HEAD = fs.readFileSync(headPath, 'utf8').trim();
  return refs;
}

function getBranches(gitRoot) {
  const dir = path.join(gitRoot, 'refs', 'heads');
  if (!fs.existsSync(dir)) return {};
  const out = {};
  for (const branch of fs.readdirSync(dir)) {
    out[branch] = fs.readFileSync(path.join(dir, branch), 'utf8').trim();
  }
  return out;
}

function walkAllCommits(branchMap, gitRoot, limit = 150) {
  const list = [];
  const seen = new Set();
  const queue = Object.values(branchMap).filter(Boolean);

  while (queue.length && list.length < limit) {
    const sha = queue.shift();
    if (!sha || seen.has(sha)) continue;
    seen.add(sha);
    try {
      const { content } = readObject(sha, gitRoot);
      const commit = parseCommit(content);
      const ts = commit.headers.author?.match(/(\d+) [+-]/)?.[1];
      list.push({
        sha,
        short: sha.slice(0, 7),
        message: commit.message,
        author: (commit.headers.author || '').replace(/<.*/, '').trim(),
        email: (commit.headers.author || '').match(/<(.+)>/)?.[1] || '',
        date: ts ? new Date(+ts * 1000).toISOString() : '',
        parents: commit.parents,
        tree: commit.headers.tree || '',
      });
      queue.push(...commit.parents);
    } catch {}
  }

  return list.sort((a, b) => new Date(b.date) - new Date(a.date));
}

function flattenTree(treeSHA, gitRoot) {
  return Object.entries(readTreeFlat(treeSHA, gitRoot)).map(([filePath, entry]) => ({
    path: filePath,
    sha: entry.sha,
    mode: entry.mode,
  }));
}

const MAX_DIFF_BYTES = 1024 * 1024; // 1 MB per blob for line diffing
const MAX_BLOB_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MB per blob for file viewer
const MAX_DIFF_PREVIEW_LINES = 2000;

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 8000);
  return buf.subarray(0, sampleLen).includes(0);
}

function readBlobInfo(sha, gitRoot) {
  try {
    const { content } = readObject(sha, gitRoot);
    return {
      buffer: content,
      size: content.length,
      isBinary: isBinaryBuffer(content),
    };
  } catch {
    return null;
  }
}

function getBlobContent(sha, gitRoot) {
  const info = readBlobInfo(sha, gitRoot);
  return info ? info.buffer.toString('utf8') : null;
}

function diffLines(oldLines, newLines) {
  return myersDiff(oldLines, newLines).map((edit) => ({
    t: edit.type === 'equal' ? 'eq' : edit.type === 'insert' ? 'add' : 'del',
    l: edit.line,
  }));
}

function buildSingleSideHunk(lines, editType) {
  const totalLines = lines.length;
  const isTruncated = totalLines > MAX_DIFF_PREVIEW_LINES;
  const preview = isTruncated ? lines.slice(0, MAX_DIFF_PREVIEW_LINES) : lines;
  return {
    isTruncated,
    totalLines,
    hunks: preview.length
      ? [{ oldStart: 1, newStart: 1, lines: preview.map((l) => ({ t: editType, l })) }]
      : [],
  };
}

function getCommitDiff(commitSHA, gitRoot) {
  const out = [];
  try {
    const { content: commitContent } = readObject(commitSHA, gitRoot);
    const commit = parseCommit(commitContent);
    const files = commit.headers.tree ? flattenTree(commit.headers.tree, gitRoot) : [];
    let parentFiles = {};
    if (commit.headers.parent) {
      try {
        const { content: parentContent } = readObject(commit.headers.parent, gitRoot);
        const parentCommit = parseCommit(parentContent);
        if (parentCommit.headers.tree) {
          flattenTree(parentCommit.headers.tree, gitRoot).forEach((file) => {
            parentFiles[file.path] = file.sha;
          });
        }
      } catch {}
    }

    const allPaths = new Set([...files.map((file) => file.path), ...Object.keys(parentFiles)]);
    allPaths.forEach((filepath) => {
      const newEntry = files.find((file) => file.path === filepath);
      const oldSHA = parentFiles[filepath];
      if (oldSHA && newEntry && oldSHA === newEntry.sha) return;

      const newInfo = newEntry ? readBlobInfo(newEntry.sha, gitRoot) : null;
      const oldInfo = oldSHA ? readBlobInfo(oldSHA, gitRoot) : null;

      if (newInfo?.isBinary || oldInfo?.isBinary) {
        out.push({
          path: filepath,
          isNew: !oldSHA,
          isDeleted: !newEntry,
          isBinary: true,
          size: newInfo?.size ?? oldInfo?.size ?? 0,
          hunks: [],
        });
        return;
      }

      if (!oldSHA) {
        if (!newInfo || newInfo.size === 0) return;
        if (newInfo.size > MAX_DIFF_BYTES) {
          out.push({
            path: filepath,
            isNew: true,
            isDeleted: false,
            isLarge: true,
            size: newInfo.size,
            hunks: [],
          });
          return;
        }
        const { hunks, isTruncated, totalLines } = buildSingleSideHunk(
          newInfo.buffer.toString('utf8').split('\n'),
          'add',
        );
        out.push({
          path: filepath,
          isNew: true,
          isDeleted: false,
          isTruncated,
          totalLines,
          hunks,
        });
        return;
      }

      if (!newEntry) {
        if (!oldInfo || oldInfo.size === 0) return;
        if (oldInfo.size > MAX_DIFF_BYTES) {
          out.push({
            path: filepath,
            isNew: false,
            isDeleted: true,
            isLarge: true,
            size: oldInfo.size,
            hunks: [],
          });
          return;
        }
        const { hunks, isTruncated, totalLines } = buildSingleSideHunk(
          oldInfo.buffer.toString('utf8').split('\n'),
          'del',
        );
        out.push({
          path: filepath,
          isNew: false,
          isDeleted: true,
          isTruncated,
          totalLines,
          hunks,
        });
        return;
      }

      if ((oldInfo?.size || 0) > MAX_DIFF_BYTES || (newInfo?.size || 0) > MAX_DIFF_BYTES) {
        out.push({
          path: filepath,
          isNew: false,
          isDeleted: false,
          isLarge: true,
          size: newInfo?.size ?? oldInfo?.size ?? 0,
          hunks: [],
        });
        return;
      }

      const oldContent = oldInfo ? oldInfo.buffer.toString('utf8') : '';
      const newContent = newInfo ? newInfo.buffer.toString('utf8') : '';
      if (newContent === oldContent) return;

      const edits = diffLines(oldContent.split('\n'), newContent.split('\n'));
      const hunks = [];
      let hunk = null;
      let oi = 1;
      let ni = 1;
      let emittedLines = 0;
      let isTruncated = false;

      for (const edit of edits) {
        if (edit.t !== 'eq') {
          if (emittedLines >= MAX_DIFF_PREVIEW_LINES) {
            isTruncated = true;
            break;
          }
          if (!hunk) hunk = { oldStart: oi, newStart: ni, lines: [] };
          hunk.lines.push(edit);
          emittedLines++;
        } else if (hunk) {
          hunks.push(hunk);
          hunk = null;
        }
        if (edit.t !== 'add') oi++;
        if (edit.t !== 'del') ni++;
      }
      if (hunk) hunks.push(hunk);
      out.push({
        path: filepath,
        isNew: false,
        isDeleted: false,
        isTruncated,
        totalLines: isTruncated ? edits.filter((e) => e.t !== 'eq').length : undefined,
        hunks,
      });
    });
  } catch {}
  return out;
}

function getCommitHistory(commitSHA, gitRoot) {
  const history = [];
  const seen = new Set();
  let current = commitSHA;
  while (current && !seen.has(current)) {
    seen.add(current);
    history.push(current);
    try {
      const { content } = readObject(current, gitRoot);
      const commit = parseCommit(content);
      current = commit.headers.parent || null;
    } catch {
      break;
    }
  }
  return history.reverse();
}

function getFileSnapshotAtCommit(commitSHA, filePath, gitRoot) {
  try {
    const { content } = readObject(commitSHA, gitRoot);
    const commit = parseCommit(content);
    if (!commit.headers.tree) return null;
    const entry = flattenTree(commit.headers.tree, gitRoot).find((item) => item.path === filePath);
    if (!entry) return null;
    const info = readBlobInfo(entry.sha, gitRoot);
    if (!info || info.isBinary || info.size > MAX_DIFF_BYTES) return null;
    return { sha: entry.sha, content: info.buffer.toString('utf8') };
  } catch {
    return null;
  }
}

function buildBlame(filePath, gitRoot) {
  const headSHA = getHeadSHA(gitRoot);
  if (!headSHA) return [];

  const history = getCommitHistory(headSHA, gitRoot);
  const snapshots = history
    .map((sha) => ({ sha, snapshot: getFileSnapshotAtCommit(sha, filePath, gitRoot) }))
    .filter(({ snapshot }) => snapshot && typeof snapshot.content === 'string');

  if (!snapshots.length) return [];

  let lines = snapshots[0].snapshot.content.split('\n');
  let origins = new Array(lines.length).fill(snapshots[0].sha);

  for (let i = 1; i < snapshots.length; i++) {
    const { sha, snapshot } = snapshots[i];
    const nextLines = snapshot.content.split('\n');
    const edits = diffLines(lines, nextLines);
    const mergedLines = [];
    const mergedOrigins = [];
    let oldIndex = 0;

    for (const edit of edits) {
      if (edit.t === 'eq') {
        mergedLines.push(edit.l);
        mergedOrigins.push(origins[oldIndex]);
        oldIndex++;
      } else if (edit.t === 'del') {
        oldIndex++;
      } else if (edit.t === 'add') {
        mergedLines.push(edit.l);
        mergedOrigins.push(sha);
      }
    }

    lines = mergedLines;
    origins = mergedOrigins;
  }

  return lines.map((line, index) => {
    const originSHA = origins[index];
    let author = '';
    let message = '';
    try {
      const { content } = readObject(originSHA, gitRoot);
      const commit = parseCommit(content);
      author = (commit.headers.author || '').replace(/<.*/, '').trim();
      message = commit.message || '';
    } catch {}
    return { line, sha: originSHA, short: originSHA.slice(0, 7), author, message };
  });
}

function isAuthorized(req, expectedToken) {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return false;
  const expected = `Bearer ${expectedToken}`;
  const actualBuf = Buffer.from(auth, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function createWebuiServer(gitRoot, options = {}) {
  const repoName = gitRoot ? path.basename(path.dirname(gitRoot)) : 'None';
  const authToken = options.token ?? process.env.GITBRO_TOKEN ?? '';

  return http.createServer(async (req, res) => {
    try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const url = parsedUrl.pathname;

    if (authToken && !(req.method === 'GET' && url === '/') && !isAuthorized(req, authToken)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized: missing or invalid bearer token' }));
      return;
    }

    if (req.method === 'GET' && url === '/info/refs') {
      if (!gitRoot) { res.writeHead(404); res.end(JSON.stringify({ error: 'Not a repo' })); return; }
      const payload = { refs: getAllRefs(gitRoot), objects: getAllObjects(gitRoot) };
      const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(gzipped);
      return;
    }

    if (req.method === 'POST' && url === '/receive') {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        try {
          let bodyBuf = Buffer.concat(chunks);
          if (req.headers['content-encoding'] === 'gzip') bodyBuf = zlib.gunzipSync(bodyBuf);
          const parsed = JSON.parse(bodyBuf.toString('utf8'));
          const refs = parsed?.refs || {};
          const objects = parsed?.objects || {};
          const force = Boolean(parsed?.force);

          const VALID_TYPES = new Set(['blob', 'tree', 'commit', 'tag']);
          const SHA_RE = /^[a-f0-9]{40}$/;

          const preparedObjects = [];
          for (const [sha, obj] of Object.entries(objects)) {
            if (!SHA_RE.test(sha) || !obj || !VALID_TYPES.has(obj.type) || typeof obj.content !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `Invalid object payload for ${sha}` }));
              return;
            }
            const buf = Buffer.from(obj.content, 'base64');
            const store = Buffer.concat([Buffer.from(`${obj.type} ${buf.length}\0`), buf]);
            if (sha1(store) !== sha) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `SHA-1 integrity mismatch for object ${sha}` }));
              return;
            }
            preparedObjects.push({ sha, store });
          }

          let written = 0;
          for (const { sha, store } of preparedObjects) {
            const objectDir = path.join(gitRoot, 'objects', sha.slice(0, 2));
            const objectFile = path.join(objectDir, sha.slice(2));
            if (!fs.existsSync(objectFile)) {
              fs.mkdirSync(objectDir, { recursive: true });
              fs.writeFileSync(objectFile, zlib.deflateSync(store));
              written++;
            }
          }

          const REF_RE = /^refs\/heads\/[A-Za-z0-9._/-]+$/;
          const resolvedHeads = path.resolve(path.join(gitRoot, 'refs', 'heads'));
          const validatedRefs = [];

          for (const [ref, sha] of Object.entries(refs)) {
            if (ref === 'HEAD') continue;
            if (!REF_RE.test(ref) || ref.includes('..') || ref.includes('//') || ref.endsWith('/')) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `Invalid ref name: ${ref}` }));
              return;
            }
            if (!SHA_RE.test(sha)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `Invalid target SHA for ${ref}: ${sha}` }));
              return;
            }
            const targetObjPath = path.join(gitRoot, 'objects', sha.slice(0, 2), sha.slice(2));
            if (!fs.existsSync(targetObjPath)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `Missing target object ${sha} for ${ref}` }));
              return;
            }

            const resolvedRef = path.resolve(path.join(gitRoot, ref));
            if (!resolvedRef.startsWith(`${resolvedHeads}${path.sep}`)) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, error: `Invalid ref path: ${ref}` }));
              return;
            }

            const oldSHA = fs.existsSync(resolvedRef) ? fs.readFileSync(resolvedRef, 'utf8').trim() : null;
            if (oldSHA && oldSHA !== sha && !force) {
              const ancestors = getAncestors(sha, gitRoot);
              if (!ancestors.has(oldSHA)) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                  ok: false,
                  code: 'NON_FAST_FORWARD',
                  error: `rejected (non-fast-forward): ${ref} has commits not present locally. Pull and merge first, or push with --force.`,
                }));
                return;
              }
            }

            validatedRefs.push({ resolvedRef, sha });
          }

          for (const { resolvedRef, sha } of validatedRefs) {
            fs.mkdirSync(path.dirname(resolvedRef), { recursive: true });
            fs.writeFileSync(resolvedRef, `${sha}\n`);
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, written }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }

    if (url === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'gitbro api running', repo: gitRoot ? repoName : 'none' }));
      return;
    }

    if (url === '/api/info') {
      if (!gitRoot) {
        try { gitRoot = getGitRoot(); } catch {}
      }
      if (!gitRoot) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ branches: {}, head: '', files: [], repoName: 'Not a Repository' }));
        return;
      }
      const branches = getBranches(gitRoot);
      const head = getCurrentBranch(gitRoot) || '';
      const headSHA = head ? branches[head] : getHeadSHA(gitRoot);
      let files = [];
      if (headSHA) {
        const { content } = readObject(headSHA, gitRoot);
        const commit = parseCommit(content);
        if (commit.headers.tree) files = flattenTree(commit.headers.tree, gitRoot);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ branches, head, files, repoName }));
      return;
    }

    if (url === '/api/status') {
      if (!gitRoot) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ toCommit: [], notStaged: [], untracked: [] }));
        return;
      }
      try {
        const stats = getStatusData();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(stats));
      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ toCommit: [], notStaged: [], untracked: [], error: error.message }));
      }
      return;
    }

    if (url === '/api/commits') {
      const commits = walkAllCommits(getBranches(gitRoot), gitRoot);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(commits));
      return;
    }

    if (url.startsWith('/api/worktree/')) {
      let filepath;
      try { filepath = decodeURIComponent(url.slice('/api/worktree/'.length)); }
      catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'The file path is invalid.' }));
        return;
      }
      const repoPath = path.resolve(path.dirname(gitRoot));
      const absPath = path.resolve(repoPath, filepath);
      if (absPath !== repoPath && !absPath.startsWith(`${repoPath}${path.sep}`)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'The requested file is outside this repository.' }));
        return;
      }
      if (req.method === 'GET') {
        try {
          const content = fs.readFileSync(absPath, 'utf8');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ content }));
        } catch (error) {
          const missing = error.code === 'ENOENT';
          res.writeHead(missing ? 404 : 500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: missing ? `File not found: ${filepath}` : `Could not read ${filepath}: ${error.message}` }));
        }
      } else if (req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => body += chunk);
        req.on('end', () => {
          try {
            fs.writeFileSync(absPath, JSON.parse(body).content, 'utf8');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: true }));
          } catch (error) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `Could not save ${filepath}: ${error.message}` }));
          }
        });
      }
      return;
    }

    if (url.startsWith('/api/blob/')) {
      const sha = url.slice('/api/blob/'.length);
      try {
        const info = readBlobInfo(sha, gitRoot);
        if (!info) throw new Error('File content is missing from the object database.');
        if (info.isBinary) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ content: '', isBinary: true, isLarge: false, size: info.size }));
          return;
        }
        if (info.size > MAX_BLOB_PREVIEW_BYTES) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ content: '', isBinary: false, isLarge: true, size: info.size }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: info.buffer.toString('utf8'), isBinary: false, isLarge: false, size: info.size }));
      } catch (error) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Could not load file content: ${error.message}` }));
      }
      return;
    }

    if (url.startsWith('/api/commitdiff/')) {
      const sha = url.slice('/api/commitdiff/'.length);
      try {
        readObject(sha, gitRoot);
        const diff = getCommitDiff(sha, gitRoot);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ files: diff }));
      } catch (error) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Could not load commit diff: ${error.message}` }));
      }
      return;
    }

    if (url.startsWith('/api/blame/')) {
      const filePath = decodeURIComponent(url.slice('/api/blame/'.length));
      const blame = buildBlame(filePath, gitRoot);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ file: filePath, lines: blame }));
      return;
    }

    if (url === '/api/run' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => body += chunk);
      req.on('end', async () => {
        try {
          const { cmd, args } = JSON.parse(body || '{}');
          let sub;
          if (Array.isArray(args)) {
            if (args.some((arg) => typeof arg !== 'string')) throw new Error('Command arguments must be text.');
            sub = args;
          } else {
            sub = String(cmd || '').trim().split(/\s+/).filter(Boolean);
          }
          if (sub[0] === 'gitbro') sub = sub.slice(1);
          if (!sub.length) throw new Error('Choose a GitBro action to run.');
          const gitbroJs = fileURLToPath(new URL('../bin/gitbro.js', import.meta.url));
          const repoPath = gitRoot ? path.dirname(gitRoot) : process.cwd();
          const proc = spawn(process.execPath, [gitbroJs, ...sub], { cwd: repoPath, env: process.env });
          let out = '';
          let err = '';
          let responded = false;
          proc.stdout.on('data', (chunk) => out += chunk);
          proc.stderr.on('data', (chunk) => err += chunk);
          proc.on('error', (error) => {
            if (responded) return;
            responded = true;
            if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
            if (!res.writableEnded) res.end(JSON.stringify({ error: `Could not run GitBro command: ${error.message}` }));
          });
          proc.on('close', (code) => {
            if (responded) return;
            responded = true;
            res.writeHead(code === 0 ? 200 : 400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ output: out.trim(), error: err.trim(), exitCode: code ?? 1 }));
          });
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }

    if (url === '/api/commit' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => body += chunk);
      req.on('end', () => {
        try {
          const { message, stageAll = true } = JSON.parse(body || '{}');
          if (!message || !String(message).trim()) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Commit message is required' }));
            return;
          }
          if (stageAll) add(['.']);
          commit(String(message).trim());
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `No GitBro endpoint matches ${req.method} ${req.url}.` }));
    } catch (error) {
      console.error(`GitBro API request failed: ${error.message}`);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      if (!res.writableEnded) res.end(JSON.stringify({ error: `GitBro could not complete this request: ${error.message}` }));
    }
  });
}

export function webui(repoPath = '.', port = 5005, host = '0.0.0.0', options = {}) {
  const abs = path.resolve(repoPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    console.error(`error: repository folder does not exist or is not a directory: ${abs}`);
    process.exit(2);
  }
  process.chdir(abs);
  let gitRoot = null;
  try {
    gitRoot = getGitRoot();
  } catch (error) {
    console.error(`error: not a GitBro repository: ${error.message}`);
    process.exit(2);
  }

  const authToken = options.token ?? process.env.GITBRO_TOKEN ?? '';
  const server = createWebuiServer(gitRoot, { token: authToken });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Error: Port ${port} is already in use. Try a different port.`);
      process.exit(1);
    }
    console.error(`GitBro server error: ${error.message}`);
  });

  server.listen(port, host, () => {
    const address = server.address();
    const activePort = typeof address === 'object' && address ? address.port : port;
    console.log(`GITBRO_SERVER_READY ${host}:${activePort}`);
    console.log(`GitBro API is listening on ${host}:${activePort}. Press Ctrl+C to stop.`);
    if (authToken) console.log('Authentication: Bearer token enabled');
  });

  return server;
}
