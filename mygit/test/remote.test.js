import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init } from '../src/init.js';
import { createWebuiServer } from '../src/webui.js';
import { readObject, sha1 } from '../src/utils/objects.js';
import { getHeadSHA, parseCommit } from '../src/utils/repository.js';

const gitbroCli = fileURLToPath(new URL('../bin/gitbro.js', import.meta.url));

function runCli(cwd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [gitbroCli, ...args], {
      cwd,
      env: { ...process.env, ...env },
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.on('error', reject);
    proc.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

async function startServerRepo(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitbro-srv-'));
  init(dir);
  const gitRoot = path.join(dir, '.gitbro');
  const server = createWebuiServer(gitRoot, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    dir,
    gitRoot,
    server,
    url: `http://127.0.0.1:${port}`,
    cleanup: async () => {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

describe('HTTP remote transport: push, pull, clone & security', () => {
  let rootTemp;

  before(() => {
    rootTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'gitbro-clients-'));
  });

  after(() => {
    fs.rmSync(rootTemp, { recursive: true, force: true, maxRetries: 3 });
  });

  it('supports push -> clone, incremental push, and up-to-date no-op', async () => {
    const remote = await startServerRepo();
    try {
      const clientA = path.join(rootTemp, 'clientA');
      fs.mkdirSync(clientA);
      assert.equal((await runCli(clientA, ['init'])).status, 0);
      fs.writeFileSync(path.join(clientA, 'README.md'), '# GitBro\n');
      assert.equal((await runCli(clientA, ['add', 'README.md'])).status, 0);
      assert.equal((await runCli(clientA, ['commit', '-m', 'Initial commit'])).status, 0);
      assert.equal((await runCli(clientA, ['remote', 'add', 'origin', remote.url])).status, 0);

      const push1 = await runCli(clientA, ['push', 'origin', 'main']);
      assert.equal(push1.status, 0);

      // Push again with no new commits -> Everything up-to-date
      const pushNoop = await runCli(clientA, ['push', 'origin', 'main']);
      assert.equal(pushNoop.status, 0);
      assert.match(pushNoop.stdout, /Everything up-to-date/);

      // Clone from server into clientB
      const cloneRes = await runCli(rootTemp, ['clone', remote.url, 'clientB']);
      assert.equal(cloneRes.status, 0);
      const clientB = path.join(rootTemp, 'clientB');
      assert.equal(fs.readFileSync(path.join(clientB, 'README.md'), 'utf8'), '# GitBro\n');
      assert.equal(
        getHeadSHA(path.join(clientB, '.gitbro')),
        getHeadSHA(path.join(clientA, '.gitbro')),
      );

      // Incremental push sends only newly created objects
      fs.writeFileSync(path.join(clientA, 'notes.txt'), 'v2\n');
      assert.equal((await runCli(clientA, ['add', 'notes.txt'])).status, 0);
      assert.equal((await runCli(clientA, ['commit', '-m', 'Add notes'])).status, 0);
      const push2 = await runCli(clientA, ['push', 'origin', 'main']);
      assert.equal(push2.status, 0);
      assert.match(push2.stdout, /3 object\(s\) written on remote\./); // 1 blob + 1 tree + 1 commit
    } finally {
      await remote.cleanup();
    }
  });

  it('rejects non-fast-forward push unless --force is passed', async () => {
    const remote = await startServerRepo();
    try {
      const dev1 = path.join(rootTemp, 'dev1');
      fs.mkdirSync(dev1);
      assert.equal((await runCli(dev1, ['init'])).status, 0);
      fs.writeFileSync(path.join(dev1, 'app.txt'), 'base\n');
      assert.equal((await runCli(dev1, ['add', '.'])).status, 0);
      assert.equal((await runCli(dev1, ['commit', '-m', 'Base'])).status, 0);
      assert.equal((await runCli(dev1, ['remote', 'add', 'origin', remote.url])).status, 0);
      assert.equal((await runCli(dev1, ['push', 'origin', 'main'])).status, 0);

      assert.equal((await runCli(rootTemp, ['clone', remote.url, 'dev2'])).status, 0);
      const dev2 = path.join(rootTemp, 'dev2');

      // dev2 pushes first
      fs.writeFileSync(path.join(dev2, 'app.txt'), 'from dev2\n');
      assert.equal((await runCli(dev2, ['add', '.'])).status, 0);
      assert.equal((await runCli(dev2, ['commit', '-m', 'Dev2 change'])).status, 0);
      assert.equal((await runCli(dev2, ['push', 'origin', 'main'])).status, 0);
      const dev2SHA = getHeadSHA(path.join(dev2, '.gitbro'));

      // dev1 creates a diverged commit and tries normal push -> must be rejected
      fs.writeFileSync(path.join(dev1, 'app.txt'), 'from dev1\n');
      assert.equal((await runCli(dev1, ['add', '.'])).status, 0);
      assert.equal((await runCli(dev1, ['commit', '-m', 'Dev1 diverged'])).status, 0);
      const dev1SHA = getHeadSHA(path.join(dev1, '.gitbro'));

      const rejected = await runCli(dev1, ['push', 'origin', 'main']);
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, /non-fast-forward/);
      assert.equal(fs.readFileSync(path.join(remote.gitRoot, 'refs', 'heads', 'main'), 'utf8').trim(), dev2SHA);

      // Push with --force succeeds and updates remote ref
      const forced = await runCli(dev1, ['push', 'origin', 'main', '--force']);
      assert.equal(forced.status, 0);
      assert.equal(fs.readFileSync(path.join(remote.gitRoot, 'refs', 'heads', 'main'), 'utf8').trim(), dev1SHA);
    } finally {
      await remote.cleanup();
    }
  });

  it('handles fast-forward pull (including deletions), ahead-of-remote pull, auto-merge pull, and conflict pull', async () => {
    const remote = await startServerRepo();
    try {
      const a = path.join(rootTemp, 'pullA');
      fs.mkdirSync(a);
      assert.equal((await runCli(a, ['init'])).status, 0);
      const baseText = ['L1', 'L2', 'L3', 'L4', 'L5'].join('\n');
      fs.writeFileSync(path.join(a, 'shared.txt'), baseText);
      fs.writeFileSync(path.join(a, 'old.txt'), 'remove me\n');
      assert.equal((await runCli(a, ['add', '.'])).status, 0);
      assert.equal((await runCli(a, ['commit', '-m', 'Base'])).status, 0);
      assert.equal((await runCli(a, ['remote', 'add', 'origin', remote.url])).status, 0);
      assert.equal((await runCli(a, ['push', 'origin', 'main'])).status, 0);

      assert.equal((await runCli(rootTemp, ['clone', remote.url, 'pullB'])).status, 0);
      const b = path.join(rootTemp, 'pullB');

      // 1. Fast-forward pull removing deleted file and recording tracking ref
      assert.equal((await runCli(a, ['rm', 'old.txt'])).status, 0);
      assert.equal((await runCli(a, ['commit', '-m', 'Delete old.txt'])).status, 0);
      assert.equal((await runCli(a, ['push', 'origin', 'main'])).status, 0);

      const ffPull = await runCli(b, ['pull', 'origin', 'main']);
      assert.equal(ffPull.status, 0);
      assert.match(ffPull.stdout, /Fast-forward/);
      assert.equal(fs.existsSync(path.join(b, 'old.txt')), false);
      assert.equal(
        fs.readFileSync(path.join(b, '.gitbro', 'refs', 'remotes', 'origin', 'main'), 'utf8').trim(),
        getHeadSHA(path.join(a, '.gitbro')),
      );

      // 2. Local is ahead of remote -> pull preserves local commit
      fs.writeFileSync(path.join(b, 'shared.txt'), baseText.replace('L5', 'L5 [B]'));
      assert.equal((await runCli(b, ['add', 'shared.txt'])).status, 0);
      assert.equal((await runCli(b, ['commit', '-m', 'B edits bottom'])).status, 0);
      const bAheadSHA = getHeadSHA(path.join(b, '.gitbro'));

      const aheadPull = await runCli(b, ['pull', 'origin', 'main']);
      assert.equal(aheadPull.status, 0);
      assert.match(aheadPull.stdout, /Already up to date\./);
      assert.equal(getHeadSHA(path.join(b, '.gitbro')), bAheadSHA);

      // 3. Diverged non-overlapping edit -> pull auto-merges into 2-parent merge commit
      fs.writeFileSync(path.join(a, 'shared.txt'), baseText.replace('L1', 'L1 [A]'));
      assert.equal((await runCli(a, ['add', 'shared.txt'])).status, 0);
      assert.equal((await runCli(a, ['commit', '-m', 'A edits top'])).status, 0);
      assert.equal((await runCli(a, ['push', 'origin', 'main'])).status, 0);
      const aTip = getHeadSHA(path.join(a, '.gitbro'));

      const mergePull = await runCli(b, ['pull', 'origin', 'main']);
      assert.equal(mergePull.status, 0);
      assert.match(mergePull.stdout, /Merge made/);
      const mergedContent = fs.readFileSync(path.join(b, 'shared.txt'), 'utf8');
      assert.match(mergedContent, /L1 \[A\]/);
      assert.match(mergedContent, /L5 \[B\]/);
      const bMergeCommit = parseCommit(readObject(getHeadSHA(path.join(b, '.gitbro')), path.join(b, '.gitbro')).content);
      assert.deepEqual(bMergeCommit.parents, [bAheadSHA, aTip]);

      // 4. Diverged conflicting edit -> pull writes conflict markers + MERGE_HEAD
      assert.equal((await runCli(b, ['push', 'origin', 'main'])).status, 0);
      assert.equal((await runCli(a, ['pull', 'origin', 'main'])).status, 0);

      fs.writeFileSync(path.join(a, 'shared.txt'), 'conflict-A\n');
      assert.equal((await runCli(a, ['add', 'shared.txt'])).status, 0);
      assert.equal((await runCli(a, ['commit', '-m', 'A conflict'])).status, 0);
      assert.equal((await runCli(a, ['push', 'origin', 'main'])).status, 0);

      fs.writeFileSync(path.join(b, 'shared.txt'), 'conflict-B\n');
      assert.equal((await runCli(b, ['add', 'shared.txt'])).status, 0);
      assert.equal((await runCli(b, ['commit', '-m', 'B conflict'])).status, 0);

      const conflictPull = await runCli(b, ['pull', 'origin', 'main']);
      assert.equal(conflictPull.status, 0);
      assert.match(conflictPull.stdout, /Auto-merging finished with 1 conflict\(s\)\./);
      assert.equal(fs.existsSync(path.join(b, '.gitbro', 'MERGE_HEAD')), true);
    } finally {
      await remote.cleanup();
    }
  });

  it('rejects path-traversal refs and tampered SHA-1 objects on POST /receive', async () => {
    const remote = await startServerRepo();
    try {
      const content = Buffer.from('hello');
      const validStore = Buffer.concat([Buffer.from(`blob ${content.length}\0`), content]);
      const validSha = sha1(validStore);

      // Tampered SHA-1 object
      const badObjRes = await fetch(`${remote.url}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refs: {},
          objects: { ['f'.repeat(40)]: { type: 'blob', content: content.toString('base64') } },
        }),
      });
      assert.equal(badObjRes.status, 400);

      // Path-traversal ref
      const badRefRes = await fetch(`${remote.url}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refs: { 'refs/heads/../../HEAD': validSha },
          objects: { [validSha]: { type: 'blob', content: content.toString('base64') } },
        }),
      });
      assert.equal(badRefRes.status, 400);
    } finally {
      await remote.cleanup();
    }
  });

  it('enforces optional Bearer token authentication across HTTP API and CLI sync', async () => {
    const token = 'super-secret-123';
    const remote = await startServerRepo({ token });
    try {
      const health = await fetch(`${remote.url}/`);
      assert.equal(health.status, 200);

      assert.equal((await fetch(`${remote.url}/info/refs`)).status, 401);
      assert.equal((await fetch(`${remote.url}/api/info`, {
        headers: { Authorization: 'Bearer wrong-token' },
      })).status, 401);
      assert.equal((await fetch(`${remote.url}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refs: {}, objects: {} }),
      })).status, 401);

      const authClient = path.join(rootTemp, 'authClient');
      fs.mkdirSync(authClient);
      assert.equal((await runCli(authClient, ['init'])).status, 0);
      fs.writeFileSync(path.join(authClient, 'secret.txt'), 'classified\n');
      assert.equal((await runCli(authClient, ['add', '.'])).status, 0);
      assert.equal((await runCli(authClient, ['commit', '-m', 'Auth commit'])).status, 0);
      assert.equal((await runCli(authClient, ['remote', 'add', 'origin', remote.url])).status, 0);

      const unauthPush = await runCli(authClient, ['push', 'origin', 'main']);
      assert.notEqual(unauthPush.status, 0);

      const okPush = await runCli(authClient, ['push', 'origin', 'main', '--token', token]);
      assert.equal(okPush.status, 0);

      const failClone = await runCli(rootTemp, ['clone', remote.url, 'authCloneFail']);
      assert.notEqual(failClone.status, 0);

      const okClone = await runCli(rootTemp, ['clone', remote.url, 'authCloneOk'], { GITBRO_TOKEN: token });
      assert.equal(okClone.status, 0);
      assert.equal(fs.readFileSync(path.join(rootTemp, 'authCloneOk', 'secret.txt'), 'utf8'), 'classified\n');

      fs.writeFileSync(path.join(authClient, 'secret.txt'), 'updated\n');
      assert.equal((await runCli(authClient, ['add', '.'])).status, 0);
      assert.equal((await runCli(authClient, ['commit', '-m', 'Update secret'])).status, 0);
      assert.equal((await runCli(authClient, ['push', 'origin', 'main'], { GITBRO_TOKEN: token })).status, 0);

      const failPull = await runCli(path.join(rootTemp, 'authCloneOk'), ['pull', 'origin', 'main']);
      assert.notEqual(failPull.status, 0);

      const okPull = await runCli(path.join(rootTemp, 'authCloneOk'), ['pull', 'origin', 'main', '--token', token]);
      assert.equal(okPull.status, 0);
      assert.equal(fs.readFileSync(path.join(rootTemp, 'authCloneOk', 'secret.txt'), 'utf8'), 'updated\n');
    } finally {
      await remote.cleanup();
    }
  });

  it('serves Myers-powered /api/commitdiff and /api/blame endpoints', async () => {
    const remote = await startServerRepo();
    try {
      const dev = path.join(rootTemp, 'blameDev');
      fs.mkdirSync(dev);
      assert.equal((await runCli(dev, ['init'])).status, 0);
      fs.writeFileSync(path.join(dev, 'notes.txt'), 'a\nb\nc');
      assert.equal((await runCli(dev, ['add', 'notes.txt'])).status, 0);
      assert.equal((await runCli(dev, ['commit', '-m', 'First', '--author', 'Alice'])).status, 0);
      const c1 = getHeadSHA(path.join(dev, '.gitbro'));

      fs.writeFileSync(path.join(dev, 'notes.txt'), 'a\nB2\nc\nd');
      assert.equal((await runCli(dev, ['add', 'notes.txt'])).status, 0);
      assert.equal((await runCli(dev, ['commit', '-m', 'Second', '--author', 'Bob'])).status, 0);
      const c2 = getHeadSHA(path.join(dev, '.gitbro'));

      assert.equal((await runCli(dev, ['remote', 'add', 'origin', remote.url])).status, 0);
      assert.equal((await runCli(dev, ['push', 'origin', 'main'])).status, 0);

      const diffRes = await fetch(`${remote.url}/api/commitdiff/${c2}`).then((r) => r.json());
      assert.equal(diffRes.files.length, 1);
      assert.equal(diffRes.files[0].path, 'notes.txt');
      const allHunkLines = diffRes.files[0].hunks.flatMap((h) => h.lines);
      assert.ok(allHunkLines.some((x) => x.t === 'del' && x.l === 'b'));
      assert.ok(allHunkLines.some((x) => x.t === 'add' && x.l === 'B2'));
      assert.ok(allHunkLines.some((x) => x.t === 'add' && x.l === 'd'));

      const blameRes = await fetch(`${remote.url}/api/blame/notes.txt`).then((r) => r.json());
      assert.equal(blameRes.lines.length, 4);
      assert.equal(blameRes.lines[0].sha, c1);
      assert.equal(blameRes.lines[1].sha, c2);
      assert.equal(blameRes.lines[2].sha, c1);
      assert.equal(blameRes.lines[3].sha, c2);
    } finally {
      await remote.cleanup();
    }
  });

  it('handles large initial-commit files and binary blobs in /api/commitdiff and /api/blob without crashing', async () => {
    const remote = await startServerRepo();
    try {
      const dev = path.join(rootTemp, 'largeCommitDev');
      fs.mkdirSync(dev);
      assert.equal((await runCli(dev, ['init'])).status, 0);

      const bigText = Array.from({ length: 10000 }, (_, i) => `entry ${i}`).join('\n');
      fs.writeFileSync(path.join(dev, 'dataset.txt'), bigText);
      const binaryBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]);
      fs.writeFileSync(path.join(dev, 'image.png'), binaryBytes);

      assert.equal((await runCli(dev, ['add', '.'])).status, 0);
      assert.equal((await runCli(dev, ['commit', '-m', 'Initial large and binary'])).status, 0);
      const c1 = getHeadSHA(path.join(dev, '.gitbro'));

      assert.equal((await runCli(dev, ['remote', 'add', 'origin', remote.url])).status, 0);
      assert.equal((await runCli(dev, ['push', 'origin', 'main'])).status, 0);

      const diffResp = await fetch(`${remote.url}/api/commitdiff/${c1}`);
      assert.equal(diffResp.status, 200);
      const diffBody = await diffResp.json();
      assert.equal(diffBody.files.length, 2);

      const txtFile = diffBody.files.find((f) => f.path === 'dataset.txt');
      assert.ok(txtFile);
      assert.equal(txtFile.isNew, true);
      assert.equal(txtFile.isTruncated, true);
      assert.equal(txtFile.totalLines, 10000);
      assert.equal(txtFile.hunks[0].lines.length, 2000);

      const binFile = diffBody.files.find((f) => f.path === 'image.png');
      assert.ok(binFile);
      assert.equal(binFile.isNew, true);
      assert.equal(binFile.isBinary, true);
      assert.deepEqual(binFile.hunks, []);

      const info = await fetch(`${remote.url}/api/info`).then((r) => r.json());
      const binEntry = info.files.find((f) => f.path === 'image.png');
      const blobBody = await fetch(`${remote.url}/api/blob/${binEntry.sha}`).then((r) => r.json());
      assert.equal(blobBody.isBinary, true);
      assert.equal(blobBody.size, binaryBytes.length);
    } finally {
      await remote.cleanup();
    }
  });
});
