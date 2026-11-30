import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { sha1 } from './utils/objects.js';
import { getCommitTree, syncWorkingTree } from './utils/repository.js';
import { init } from './init.js';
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

export async function clone(remoteUrl, targetDir, options = {}) {
  // Derive folder name from URL if not given
  if (!targetDir) {
    targetDir = remoteUrl.split('/').pop().replace(/\.git$/, '') || 'repo';
  }

  const absTarget = path.resolve(process.cwd(), targetDir);

  if (fs.existsSync(absTarget)) {
    fatal(`fatal: destination '${targetDir}' already exists`, ExitCode.USAGE);
  }

  console.log(`Cloning from ${remoteUrl} into '${targetDir}'...`);

  // Fetch all refs + objects from remote
  let payload;
  try {
    payload = await getJSON(`${remoteUrl}/info/refs`, options);
  } catch (e) {
    fatal(`fatal: could not reach '${remoteUrl}'\n  ${e.message}`, ExitCode.NETWORK);
  }

  const { refs, objects } = payload;

  // Determine default branch
  const headRef = refs['HEAD'];
  const branch  = headRef?.startsWith('ref: refs/heads/')
    ? headRef.slice(16)
    : 'main';
  const tipSHA  = refs[`refs/heads/${branch}`];

  if (!tipSHA) {
    fatal(`fatal: remote has no commits on '${branch}'`, ExitCode.STATE);
  }

  // Create the target directory and init
  fs.mkdirSync(absTarget, { recursive: true });
  process.chdir(absTarget);
  init(absTarget);

  const gitRoot = path.join(absTarget, '.gitbro');

  // Verify SHA-1 integrity and write all objects
  let written = 0;
  for (const [sha, { type, content }] of Object.entries(objects || {})) {
    const buf     = Buffer.from(content, 'base64');
    const store   = Buffer.concat([Buffer.from(`${type} ${buf.length}\0`), buf]);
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

  // Write branch ref, remote-tracking ref, and HEAD
  const refPath = path.join(gitRoot, 'refs', 'heads', branch);
  fs.mkdirSync(path.dirname(refPath), { recursive: true });
  fs.writeFileSync(refPath, tipSHA + '\n');

  const trackingRefPath = path.join(gitRoot, 'refs', 'remotes', 'origin', branch);
  fs.mkdirSync(path.dirname(trackingRefPath), { recursive: true });
  fs.writeFileSync(trackingRefPath, tipSHA + '\n');

  fs.writeFileSync(path.join(gitRoot, 'HEAD'), `ref: refs/heads/${branch}\n`);

  // Store remote origin in config
  const configPath = path.join(gitRoot, 'config');
  fs.appendFileSync(configPath,
    `\n[remote "origin"]\n  url = ${remoteUrl}\n  fetch = +refs/heads/*:refs/remotes/origin/*\n`
  );

  // Restore working directory
  syncWorkingTree({}, getCommitTree(tipSHA, gitRoot), gitRoot, absTarget);

  console.log(`\x1b[32mDone! ${written} objects received.\x1b[0m`);
  console.log(`Branch: ${branch}  HEAD: ${tipSHA.slice(0,7)}`);
  console.log(`\ncd ${targetDir}`);
}
