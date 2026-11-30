import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { init } from '../src/init.js';
import { writeObject, readObject, hasObject } from '../src/utils/objects.js';
import { buildTree, formatTimezoneOffset, getHeadSHA, getHeadTree, readTreeFlat, parseCommit } from '../src/utils/repository.js';

const gitbroCli = fileURLToPath(new URL('../bin/gitbro.js', import.meta.url));

function runCli(cwd, args) {
  return spawnSync(process.execPath, [gitbroCli, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function withTempRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitbro-obj-'));
  try {
    init(dir);
    return fn(dir, path.join(dir, '.gitbro'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe('Git-compatible object store & trees', () => {
  it('produces exact Git SHA-1 hashes for blobs', () => {
    withTempRepo((_dir, gitRoot) => {
      const helloHash = writeObject('blob', 'hello\n', gitRoot);
      assert.equal(helloHash, 'ce013625030ba8dba906f756967f9e9ca394464a');

      const emptyHash = writeObject('blob', '', gitRoot);
      assert.equal(emptyHash, 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
    });
  });

  it('round-trips zlib-compressed objects and checks existence via hasObject', () => {
    withTempRepo((_dir, gitRoot) => {
      const payload = Buffer.from('const x = 42;\n', 'utf8');
      const hash = writeObject('blob', payload, gitRoot);

      assert.equal(hasObject(hash, gitRoot), true);
      assert.equal(hasObject('0'.repeat(40), gitRoot), false);
      assert.equal(hasObject('not-a-sha', gitRoot), false);

      const obj = readObject(hash, gitRoot);
      assert.equal(obj.type, 'blob');
      assert.equal(obj.size, payload.length);
      assert.deepEqual(obj.content, payload);
    });
  });

  it('serializes and deserializes recursive binary trees accurately', () => {
    withTempRepo((_dir, gitRoot) => {
      const aSha = writeObject('blob', 'root file', gitRoot);
      const bSha = writeObject('blob', 'app code', gitRoot);
      const cSha = writeObject('blob', 'math helper', gitRoot);

      const treeSha = buildTree({
        'README.md': aSha,
        'src/app.js': { sha: bSha, mode: '100644' },
        'src/utils/math.js': { sha: cSha, mode: '100644' },
      }, gitRoot);

      const treeObj = readObject(treeSha, gitRoot);
      assert.equal(treeObj.type, 'tree');

      const flat = readTreeFlat(treeSha, gitRoot);
      assert.deepEqual(flat, {
        'README.md': { sha: aSha, mode: '100644' },
        'src/app.js': { sha: bSha, mode: '100644' },
        'src/utils/math.js': { sha: cSha, mode: '100644' },
      });
    });
  });

  it('parses multi-parent merge commits cleanly', () => {
    const raw = [
      `tree ${'a'.repeat(40)}`,
      `parent ${'1'.repeat(40)}`,
      `parent ${'2'.repeat(40)}`,
      'author Anish <anish@example.com> 1732700000 +0530',
      'committer Anish <anish@example.com> 1732700000 +0530',
      '',
      'Merge feature into main',
      '',
    ].join('\n');

    const parsed = parseCommit(raw);
    assert.equal(parsed.headers.tree, 'a'.repeat(40));
    assert.equal(parsed.headers.parent, '1'.repeat(40));
    assert.deepEqual(parsed.parents, ['1'.repeat(40), '2'.repeat(40)]);
    assert.equal(parsed.message, 'Merge feature into main');
  });

  it('formats local timezone offset as [+-]HHMM', () => {
    assert.match(formatTimezoneOffset(), /^[+-]\d{4}$/);
    assert.match(formatTimezoneOffset(new Date('2026-01-01T00:00:00Z')), /^[+-]\d{4}$/);
  });

  it('preserves filenames containing spaces in trees, cat-file, status, and directory add deletions', () => {
    withTempRepo((dir, gitRoot) => {
      const file1 = 'Recovered/File Recovery by Type.log';
      const file2 = 'Recovered/Run2/File Recovery by Type.log';
      const file3 = 'Recovered/delete me.txt';

      fs.mkdirSync(path.join(dir, 'Recovered', 'Run2'), { recursive: true });
      fs.writeFileSync(path.join(dir, file1), 'log 1\n');
      fs.writeFileSync(path.join(dir, file2), 'log 2\n');
      fs.writeFileSync(path.join(dir, file3), 'bye\n');

      assert.equal(runCli(dir, ['add', '.']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Add spaced files']).status, 0);

      const statusClean = runCli(dir, ['status']);
      assert.equal(statusClean.status, 0);
      assert.match(statusClean.stdout, /working tree clean/);

      const headTree = getHeadTree(gitRoot);
      assert.ok(Object.hasOwn(headTree, file1));
      assert.ok(Object.hasOwn(headTree, file2));
      assert.ok(Object.hasOwn(headTree, file3));

      const commitParsed = parseCommit(readObject(getHeadSHA(gitRoot), gitRoot).content);
      const rootTreeEntries = readTreeFlat(commitParsed.headers.tree, gitRoot);
      assert.ok(Object.hasOwn(rootTreeEntries, file1));

      // Verify cat-file -p on the Recovered subtree prints full spaced filename
      const rootTreeObj = readObject(commitParsed.headers.tree, gitRoot);
      const nullIdx = rootTreeObj.content.indexOf(0);
      const recoveredTreeSha = rootTreeObj.content.slice(nullIdx + 1, nullIdx + 21).toString('hex');
      const catTree = runCli(dir, ['cat-file', '-p', recoveredTreeSha]);
      assert.equal(catTree.status, 0);
      assert.match(catTree.stdout, /File Recovery by Type\.log/);

      // Deleting a tracked file on disk and running `gitbro add .` stages & commits its removal cleanly
      fs.unlinkSync(path.join(dir, file3));
      assert.equal(runCli(dir, ['add', '.']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Remove deleted file']).status, 0);

      const afterDeleteStatus = runCli(dir, ['status']);
      assert.equal(afterDeleteStatus.status, 0);
      assert.match(afterDeleteStatus.stdout, /working tree clean/);
      assert.equal(Object.hasOwn(getHeadTree(gitRoot), file3), false);
    });
  });
});
