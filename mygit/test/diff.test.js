import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { myersDiff } from '../src/diff.js';

const gitbroCli = fileURLToPath(new URL('../bin/gitbro.js', import.meta.url));

function runCli(cwd, args) {
  return spawnSync(process.execPath, [gitbroCli, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function reconstructNew(edits) {
  return edits.filter((e) => e.type !== 'delete').map((e) => e.line);
}

function reconstructOld(edits) {
  return edits.filter((e) => e.type !== 'insert').map((e) => e.line);
}

describe('Myers diff algorithm & CLI diff', () => {
  it('handles empty and identical inputs', () => {
    assert.deepEqual(myersDiff([], []), []);
    const same = myersDiff(['a', 'b', 'c'], ['a', 'b', 'c']);
    assert.ok(same.every((e) => e.type === 'equal'));
    assert.deepEqual(reconstructNew(same), ['a', 'b', 'c']);
  });

  it('handles pure insertions and pure deletions', () => {
    const ins = myersDiff([], ['x', 'y']);
    assert.deepEqual(ins, [
      { type: 'insert', line: 'x' },
      { type: 'insert', line: 'y' },
    ]);

    const del = myersDiff(['x', 'y'], []);
    assert.deepEqual(del, [
      { type: 'delete', line: 'x' },
      { type: 'delete', line: 'y' },
    ]);
  });

  it('computes minimal edit scripts for multi-hunk modifications', () => {
    const oldLines = ['1', '2', '3', '4', '5', '6'];
    const newLines = ['1', 'two', '3', '4', 'five', 'six', '6'];

    const edits = myersDiff(oldLines, newLines);
    assert.deepEqual(reconstructOld(edits), oldLines);
    assert.deepEqual(reconstructNew(edits), newLines);

    const editCost = edits.filter((e) => e.type !== 'equal').length;
    assert.equal(editCost, 5); // delete 2, insert two, delete 5, insert five, insert six
  });

  it('handles staged deletions in `gitbro diff --cached` without crashing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitbro-diff-'));
    try {
      assert.equal(runCli(dir, ['init']).status, 0);
      fs.writeFileSync(path.join(dir, 'temp.txt'), 'line 1\nline 2\n');
      assert.equal(runCli(dir, ['add', 'temp.txt']).status, 0);
      assert.equal(runCli(dir, ['commit', '-m', 'Add temp']).status, 0);

      assert.equal(runCli(dir, ['rm', 'temp.txt']).status, 0);
      const cachedDiff = runCli(dir, ['diff', '--cached']);
      assert.equal(cachedDiff.status, 0);
      assert.match(cachedDiff.stdout, /-line 1/);
      assert.match(cachedDiff.stdout, /-line 2/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it('handles large pure insertions, deletions, and large modified files without OOM', () => {
    const largeLines = Array.from({ length: 15000 }, (_, i) => `line-${i}`);
    const ins = myersDiff([], largeLines);
    assert.equal(ins.length, 15000);
    assert.ok(ins.every((e) => e.type === 'insert'));

    const del = myersDiff(largeLines, []);
    assert.equal(del.length, 15000);
    assert.ok(del.every((e) => e.type === 'delete'));

    const oldLarge = Array.from({ length: 5000 }, (_, i) => `row-${i}`);
    const newLarge = [...oldLarge];
    newLarge[1200] = 'row-1200-edited';
    newLarge.splice(3500, 0, 'inserted-mid-line');
    const modEdits = myersDiff(oldLarge, newLarge);
    assert.deepEqual(reconstructOld(modEdits), oldLarge);
    assert.deepEqual(reconstructNew(modEdits), newLarge);
    assert.equal(modEdits.filter((e) => e.type !== 'equal').length, 3);
  });
});
