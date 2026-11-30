import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { getGitRoot, sha1 } from './utils/objects.js';
import { getAncestors, getCommitTree, getCurrentBranch, syncWorkingTree } from './utils/repository.js';
import { getRemoteUrl } from './remote.js';
import { getStatusData } from './status.js';
import { mergeCommit } from './merge.js';
import { getConfigValue } from './config.js';
import { fatal, ExitCode } from './utils/cli.js';

function resolveAuthHeaders(options = {}) {
  const token = options.token || process.env.GITBRO_TOKEN || getConfigValue('auth.token') || '';
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function getJSON(url, options = {}) {
  const result = await fetch(url, {
    headers: resolveAuthHeaders(options),
  });
  if (!result.ok) {
    if (result.status === 401) {
      throw new Error('HTTP 401: Unauthorized (pass --token, set GITBRO_TOKEN, or configure auth.token)');
    }
    throw new Error(`HTTP ${result.status}`);
  }
  const text = await result.text();
  try { return JSON.parse(text); }
  catch { throw new Error('invalid JSON from server'); }
}

export async function pull(remoteName = 'origin', branchName, options = {}) {
  const gitRoot  = getGitRoot();
  const repoRoot = path.dirname(gitRoot);
  const baseUrl  = getRemoteUrl(remoteName);

  const status = getStatusData();
  if (status.toCommit.length || status.notStaged.length || status.untracked.length) {
    fatal('error: cannot pull with uncommitted changes; commit, stash, or discard them first', ExitCode.STATE);
  }

  let branch = branchName;
  if (!branch) {
    branch = getCurrentBranch(gitRoot) || 'main';
  }

  console.log(`Fetching from ${baseUrl}...`);

  let payload;
  try {
    payload = await getJSON(`${baseUrl}/info/refs`, options);
  } catch (e) {
    fatal(`fatal: could not connect to '${remoteName}' at ${baseUrl}\n  ${e.message}`, ExitCode.NETWORK);
  }

  const { refs, objects } = payload;
  const remoteRef = `refs/heads/${branch}`;
  const remoteSHA = refs?.[remoteRef];

  if (!remoteSHA) {
    fatal(`fatal: remote branch '${branch}' not found`, ExitCode.STATE);
  }

  // Verify SHA-1 integrity and write incoming objects into local store
  let written = 0;
  for (const [sha, { type, content }] of Object.entries(objects || {})) {
    const buf   = Buffer.from(content, 'base64');
    const store = Buffer.concat([Buffer.from(`${type} ${buf.length}\0`), buf]);
    if (sha1(store) !== sha) {
      fatal(`fatal: remote object ${sha} failed SHA-1 integrity check`, ExitCode.NETWORK);
    }
    const objDir  = path.join(gitRoot, 'objects', sha.slice(0, 2));
    const objFile = path.join(objDir, sha.slice(2));
    if (!fs.existsSync(objFile)) {
      fs.mkdirSync(objDir, { recursive: true });
      fs.writeFileSync(objFile, zlib.deflateSync(store));
      written++;
    }
  }

  // Record remote-tracking ref (refs/remotes/<remote>/<branch>)
  const trackingRefPath = path.join(gitRoot, 'refs', 'remotes', remoteName, branch);
  fs.mkdirSync(path.dirname(trackingRefPath), { recursive: true });
  fs.writeFileSync(trackingRefPath, `${remoteSHA}\n`);

  const targetBranch = getCurrentBranch(gitRoot) || branch;
  const localRefPath = path.join(gitRoot, 'refs', 'heads', targetBranch);
  const localSHA     = fs.existsSync(localRefPath)
    ? fs.readFileSync(localRefPath, 'utf8').trim()
    : null;

  if (!localSHA) {
    fs.mkdirSync(path.dirname(localRefPath), { recursive: true });
    fs.writeFileSync(localRefPath, `${remoteSHA}\n`);
    syncWorkingTree({}, getCommitTree(remoteSHA, gitRoot), gitRoot, repoRoot);

    console.log(`\x1b[32mFrom ${baseUrl}`);
    console.log(`   0000000..${remoteSHA.slice(0, 7)}  ${branch} → ${targetBranch}\x1b[0m`);
    console.log(`${written} new object(s) fetched. Working directory updated.`);
    return;
  }

  if (localSHA === remoteSHA || getAncestors(localSHA, gitRoot).has(remoteSHA)) {
    console.log('Already up to date.');
    return;
  }

  console.log(`\x1b[32mFrom ${baseUrl}`);
  console.log(`   ${localSHA.slice(0, 7)}..${remoteSHA.slice(0, 7)}  ${branch} → ${remoteName}/${branch}\x1b[0m`);
  if (written > 0) console.log(`${written} new object(s) fetched.`);

  mergeCommit(remoteSHA, `${remoteName}/${branch}`, {
    gitRoot,
    repoRoot,
    currentBranch: targetBranch,
    skipCleanCheck: true,
  });
}
