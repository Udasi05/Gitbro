import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mergeLines, findLCA } from '../src/merge.js';
import { readObject } from '../src/utils/objects.js';
import { getHeadSHA, parseCommit } from '../src/utils/repository.js';

const gitbroCli = fileURLToPath(new URL('../bin/gitbro.js', import.meta.url));

function runCli(cwd, args) {
  return spawnSync(process.execPath, [gitbroCli, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function withTempRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitbro-merge-'));
  try {
    assert.equal(runCli(dir, ['init']).status, 0);
    return fn(dir, path.join(dir, '.gitbro'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

describe('Line-level diff3 merge & DAG LCA', () => {
  it('auto-merges non-overlapping edits on different lines of the same file', () => {
    const base = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5'].join('\n');
    const ours = ['LINE ONE', 'line 2', 'line 3', 'line 4', 'line 5'].join('\n');
    const theirs = ['line 1', 'line 2', 'line 3', 'line 4', 'LINE FIVE'].join('\n');

    const result = mergeLines(base, ours, theirs, 'feature');
    assert.equal(result.conflict, false);
    assert.equal(result.content, ['LINE ONE', 'line 2', 'line 3', 'line 4', 'LINE FIVE'].join('\n'));
  });

  it('auto-merges identical changes made by both sides', () => {
    const base = 'a\nb\nc';
    const ours = 'a\nB_NEW\nc';
    const theirs = 'a\nB_NEW\nc';

    const result = mergeLines(base, ours, theirs, 'feature');
    assert.equal(result.conflict, false);
    assert.equal(result.content, 'a\nB_NEW\nc');
  });

  it('flags overlapping edits on the same lines with conflict markers', () => {
    const base = 'header\nvalue = 1\nfooter';
    const ours = 'header\nvalue = 2\nfooter';
    const theirs = 'header\nvalue = 3\nfooter';

    const result = mergeLines(base, ours, theirs, 'feature');
    assert.equal(result.conflict, true);
    assert.equal(
      result.content,
      ['header', '<<<<<<< HEAD', 'value = 2', '=======', 'value = 3', '>>>>>>> feature', 'footer'].join('\n'),
    );
  });

  it('flags concurrent insertions on an empty base', () => {
    const result = mergeLines('', 'alpha', 'beta', 'feature');
    assert.equal(result.conflict, true);
    assert.match(result.content, /<<<<<<< HEAD\nalpha\n=======\nbeta\n>>>>>>> feature/);
  });

  it('performs fast-forward merge and removes files deleted on incoming branch', () => {
    withTempRepo((dir) => {
      fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep\n');
      fs.writeFileSync(path.join(dir, 'drop.txt'), 'drop\n');
      assert.equal(runCli(dir, ['add', '.']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Base']).status, 0);

      assert.equal(runCli(dir, ['branch', 'feature']).status, 0);
      assert.equal(runCli(dir, ['checkout', 'feature']).status, 0);
      assert.equal(runCli(dir, ['rm', 'drop.txt']).status, 0);
      fs.writeFileSync(path.join(dir, 'added.txt'), 'added\n');
      assert.equal(runCli(dir, ['add', 'added.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Delete drop and add added']).status, 0);

      assert.equal(runCli(dir, ['checkout', 'main']).status, 0);
      const mergeRes = runCli(dir, ['merge', 'feature']);
      assert.equal(mergeRes.status, 0);
      assert.match(mergeRes.stdout, /Fast-forward/);
      assert.equal(fs.existsSync(path.join(dir, 'drop.txt')), false);
      assert.equal(fs.existsSync(path.join(dir, 'added.txt')), true);
    });
  });

  it('auto-merges non-overlapping same-file edits via findLCA and creates a 2-parent merge commit', () => {
    withTempRepo((dir, gitRoot) => {
      const baseLines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n');
      fs.writeFileSync(path.join(dir, 'app.js'), baseLines);
      assert.equal(runCli(dir, ['add', 'app.js']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Base']).status, 0);
      const baseSHA = getHeadSHA(gitRoot);

      assert.equal(runCli(dir, ['branch', 'feature']).status, 0);

      // Edit line 1 on main
      fs.writeFileSync(path.join(dir, 'app.js'), baseLines.replace('line 1', 'line 1 [main]'));
      assert.equal(runCli(dir, ['add', 'app.js']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Main edits top']).status, 0);
      const mainSHA = getHeadSHA(gitRoot);

      // Edit line 10 on feature
      assert.equal(runCli(dir, ['checkout', 'feature']).status, 0);
      fs.writeFileSync(path.join(dir, 'app.js'), baseLines.replace('line 10', 'line 10 [feature]'));
      assert.equal(runCli(dir, ['add', 'app.js']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Feature edits bottom']).status, 0);
      const featureSHA = getHeadSHA(gitRoot);

      assert.equal(findLCA(mainSHA, featureSHA, gitRoot), baseSHA);

      assert.equal(runCli(dir, ['checkout', 'main']).status, 0);
      const mergeRes = runCli(dir, ['merge', 'feature']);
      assert.equal(mergeRes.status, 0);
      assert.match(mergeRes.stdout, /Merge made/);

      const merged = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
      assert.match(merged, /line 1 \[main\]/);
      assert.match(merged, /line 10 \[feature\]/);

      const tipSHA = getHeadSHA(gitRoot);
      const tipCommit = parseCommit(readObject(tipSHA, gitRoot).content);
      assert.deepEqual(tipCommit.parents, [mainSHA, featureSHA]);
    });
  });

  it('handles clean deletions and modify/delete conflicts properly', () => {
    withTempRepo((dir, gitRoot) => {
      fs.writeFileSync(path.join(dir, 'obsolete.txt'), 'old\n');
      fs.writeFileSync(path.join(dir, 'shared.txt'), 'v1\n');
      assert.equal(runCli(dir, ['add', '.']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Base']).status, 0);

      assert.equal(runCli(dir, ['branch', 'cleanup']).status, 0);
      assert.equal(runCli(dir, ['branch', 'moddel']).status, 0);

      // On main, keep obsolete.txt untouched, modify shared.txt
      fs.writeFileSync(path.join(dir, 'shared.txt'), 'v1-main\n');
      assert.equal(runCli(dir, ['add', 'shared.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Main modifies shared']).status, 0);

      // On cleanup, delete obsolete.txt cleanly
      assert.equal(runCli(dir, ['checkout', 'cleanup']).status, 0);
      assert.equal(runCli(dir, ['rm', 'obsolete.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Remove obsolete']).status, 0);

      // On moddel, delete shared.txt (conflicts with main's edit)
      assert.equal(runCli(dir, ['checkout', 'moddel']).status, 0);
      assert.equal(runCli(dir, ['rm', 'shared.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Delete shared']).status, 0);

      // Merge cleanup into main -> obsolete.txt should be deleted cleanly
      assert.equal(runCli(dir, ['checkout', 'main']).status, 0);
      const cleanRes = runCli(dir, ['merge', 'cleanup']);
      assert.equal(cleanRes.status, 0);
      assert.equal(fs.existsSync(path.join(dir, 'obsolete.txt')), false);

      // Merge moddel into main -> modify/delete conflict
      const moddelRes = runCli(dir, ['merge', 'moddel']);
      assert.equal(moddelRes.status, 0);
      assert.match(moddelRes.stdout, /CONFLICT \(modify\/delete\): shared\.txt/);
      assert.equal(fs.existsSync(path.join(gitRoot, 'MERGE_HEAD')), true);
      assert.equal(fs.existsSync(path.join(dir, 'shared.txt')), true);

      // Resolve by keeping HEAD's shared.txt (empty index with MERGE_HEAD) and committing
      const commitRes = runCli(dir, ['commit', '-m', 'Keep shared.txt']);
      assert.equal(commitRes.status, 0);
      assert.equal(fs.existsSync(path.join(gitRoot, 'MERGE_HEAD')), false);

      const tipCommit = parseCommit(readObject(getHeadSHA(gitRoot), gitRoot).content);
      assert.equal(tipCommit.parents.length, 2);
    });
  });

  it('writes conflict markers and MERGE_HEAD, then completes 2-parent merge commit on resolution', () => {
    withTempRepo((dir, gitRoot) => {
      fs.writeFileSync(path.join(dir, 'config.txt'), 'port=3000\n');
      assert.equal(runCli(dir, ['add', 'config.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Base']).status, 0);

      assert.equal(runCli(dir, ['branch', 'feat']).status, 0);
      fs.writeFileSync(path.join(dir, 'config.txt'), 'port=4000\n');
      assert.equal(runCli(dir, ['add', 'config.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Main port 4000']).status, 0);

      assert.equal(runCli(dir, ['checkout', 'feat']).status, 0);
      fs.writeFileSync(path.join(dir, 'config.txt'), 'port=5000\n');
      assert.equal(runCli(dir, ['add', 'config.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Feat port 5000']).status, 0);
      const featSHA = getHeadSHA(gitRoot);

      assert.equal(runCli(dir, ['checkout', 'main']).status, 0);
      const mainSHA = getHeadSHA(gitRoot);
      const mergeRes = runCli(dir, ['merge', 'feat']);
      assert.equal(mergeRes.status, 0);
      assert.match(mergeRes.stdout, /Auto-merging finished with 1 conflict\(s\)\./);
      assert.equal(fs.readFileSync(path.join(gitRoot, 'MERGE_HEAD'), 'utf8').trim(), featSHA);

      const conflictedText = fs.readFileSync(path.join(dir, 'config.txt'), 'utf8');
      assert.match(conflictedText, /<<<<<<< HEAD/);
      assert.match(conflictedText, />>>>>>> feat/);

      fs.writeFileSync(path.join(dir, 'config.txt'), 'port=4500\n');
      assert.equal(runCli(dir, ['add', 'config.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Resolve port conflict']).status, 0);

      assert.equal(fs.existsSync(path.join(gitRoot, 'MERGE_HEAD')), false);
      const tipCommit = parseCommit(readObject(getHeadSHA(gitRoot), gitRoot).content);
      assert.deepEqual(tipCommit.parents, [mainSHA, featSHA]);
    });
  });

  it('switches branches cleanly via checkout, removing old-branch files and empty directories', () => {
    withTempRepo((dir) => {
      fs.writeFileSync(path.join(dir, 'shared.txt'), 'v1\n');
      assert.equal(runCli(dir, ['add', 'shared.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Initial']).status, 0);

      assert.equal(runCli(dir, ['branch', 'topic']).status, 0);
      assert.equal(runCli(dir, ['checkout', 'topic']).status, 0);

      fs.mkdirSync(path.join(dir, 'nested', 'deep'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'nested', 'deep', 'only-topic.txt'), 'topic\n');
      assert.equal(runCli(dir, ['add', '.']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Add nested topic file']).status, 0);

      assert.equal(runCli(dir, ['checkout', 'main']).status, 0);
      assert.equal(fs.existsSync(path.join(dir, 'nested', 'deep', 'only-topic.txt')), false);
      assert.equal(fs.existsSync(path.join(dir, 'nested')), false);
      assert.equal(fs.readFileSync(path.join(dir, 'shared.txt'), 'utf8'), 'v1\n');

      assert.equal(runCli(dir, ['checkout', 'topic']).status, 0);
      assert.equal(fs.readFileSync(path.join(dir, 'nested', 'deep', 'only-topic.txt'), 'utf8'), 'topic\n');
    });
  });

  it('supports `commit --amend` and rejects `commit` without -m or --amend', () => {
    withTempRepo((dir, gitRoot) => {
      fs.writeFileSync(path.join(dir, 'file.txt'), 'v1\n');
      assert.equal(runCli(dir, ['add', 'file.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'First']).status, 0);
      const firstSHA = getHeadSHA(gitRoot);

      fs.writeFileSync(path.join(dir, 'file.txt'), 'v2\n');
      assert.equal(runCli(dir, ['add', 'file.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Second']).status, 0);
      const secondSHA = getHeadSHA(gitRoot);

      // Missing -m without --amend fails with usage error code 2
      const badCommit = runCli(dir, ['commit']);
      assert.equal(badCommit.status, 2);

      // Amend replaces tip commit while keeping parent === firstSHA
      fs.writeFileSync(path.join(dir, 'extra.txt'), 'extra\n');
      assert.equal(runCli(dir, ['add', 'extra.txt']).status, 0);
      const amendRes = runCli(dir, ['commit', '--amend', '-m', 'Second amended']);
      assert.equal(amendRes.status, 0);

      const amendedSHA = getHeadSHA(gitRoot);
      assert.notEqual(amendedSHA, secondSHA);
      const amendedCommit = parseCommit(readObject(amendedSHA, gitRoot).content);
      assert.deepEqual(amendedCommit.parents, [firstSHA]);
      assert.equal(amendedCommit.message, 'Second amended');
    });
  });
});
