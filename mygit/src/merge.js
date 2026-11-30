import fs from 'fs';
import path from 'path';
import { readObject, writeObject, getGitRoot } from './utils/objects.js';
import { readIndex, writeIndex } from './add.js';
import { fatal, ExitCode } from './utils/cli.js';
import {
  buildTree,
  findLCA,
  formatTimezoneOffset,
  getAncestors,
  getCommitTree,
  getCurrentBranch,
  removeFileAndEmptyParents,
  syncWorkingTree,
} from './utils/repository.js';
import { getStatusData } from './status.js';
import { myersDiff } from './diff.js';
import { getConfigValue } from './config.js';

export { findLCA };

function getBranchSHA(gitRoot, branch) {
  const refPath = path.join(gitRoot, 'refs', 'heads', branch);
  if (!fs.existsSync(refPath)) return null;
  return fs.readFileSync(refPath, 'utf8').trim();
}

function setBranchSHA(gitRoot, branch, sha) {
  const refPath = path.join(gitRoot, 'refs', 'heads', branch);
  fs.mkdirSync(path.dirname(refPath), { recursive: true });
  fs.writeFileSync(refPath, sha + '\n');
}

function getBlobContent(sha, gitRoot) {
  const { content } = readObject(sha, gitRoot);
  return content.toString('utf8');
}

function writeBlobToWorktree(sha, dest, gitRoot) {
  const { content } = readObject(sha, gitRoot);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
}

// ── line-level diff3 merge ──────────────────────────────────────────────────

function splitLines(text) {
  return text === '' ? [] : String(text).split('\n');
}

function editsToHunks(edits) {
  const hunks = [];
  let baseIdx = 0;
  let cur = null;

  for (const edit of edits) {
    if (edit.type === 'equal') {
      if (cur) {
        hunks.push(cur);
        cur = null;
      }
      baseIdx++;
    } else {
      if (!cur) cur = { start: baseIdx, end: baseIdx, lines: [] };
      if (edit.type === 'delete') {
        cur.end++;
        baseIdx++;
      } else if (edit.type === 'insert') {
        cur.lines.push(edit.line);
      }
    }
  }

  if (cur) hunks.push(cur);
  return hunks;
}

function isBefore(a, b) {
  if (a.start === a.end && b.start === b.end) return a.start < b.start;
  return a.end <= b.start;
}

function applyHunksToRegion(baseLines, regionStart, regionEnd, hunks) {
  const out = [];
  let pos = regionStart;
  for (const h of hunks) {
    if (h.start > pos) out.push(...baseLines.slice(pos, h.start));
    out.push(...h.lines);
    pos = h.end;
  }
  if (pos < regionEnd) out.push(...baseLines.slice(pos, regionEnd));
  return out;
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function mergeLines(base, ours, theirs, incomingLabel = 'incoming') {
  if (ours === base) return { content: theirs, conflict: false };
  if (theirs === base) return { content: ours, conflict: false };
  if (ours === theirs) return { content: ours, conflict: false };

  const baseLines = splitLines(base);
  const ourLines = splitLines(ours);
  const theirLines = splitLines(theirs);

  const oursHunks = editsToHunks(myersDiff(baseLines, ourLines));
  const theirsHunks = editsToHunks(myersDiff(baseLines, theirLines));

  const output = [];
  let basePos = 0;
  let oi = 0;
  let ti = 0;
  let conflict = false;

  while (oi < oursHunks.length || ti < theirsHunks.length) {
    if (oi < oursHunks.length && (ti >= theirsHunks.length || isBefore(oursHunks[oi], theirsHunks[ti]))) {
      const h = oursHunks[oi++];
      if (h.start > basePos) output.push(...baseLines.slice(basePos, h.start));
      output.push(...h.lines);
      basePos = h.end;
    } else if (ti < theirsHunks.length && (oi >= oursHunks.length || isBefore(theirsHunks[ti], oursHunks[oi]))) {
      const h = theirsHunks[ti++];
      if (h.start > basePos) output.push(...baseLines.slice(basePos, h.start));
      output.push(...h.lines);
      basePos = h.end;
    } else {
      const oursCluster = [];
      const theirsCluster = [];
      let regionStart = Math.min(oursHunks[oi].start, theirsHunks[ti].start);
      let regionEnd = Math.max(oursHunks[oi].end, theirsHunks[ti].end);

      const overlapsRegion = (h) =>
        h.start < regionEnd || (regionStart === regionEnd && h.start === regionEnd);

      if (oursHunks[oi].start <= theirsHunks[ti].start) {
        oursCluster.push(oursHunks[oi++]);
      } else {
        theirsCluster.push(theirsHunks[ti++]);
      }

      let progressed = true;
      while (progressed) {
        progressed = false;
        while (oi < oursHunks.length && overlapsRegion(oursHunks[oi])) {
          const h = oursHunks[oi++];
          oursCluster.push(h);
          if (h.end > regionEnd) regionEnd = h.end;
          progressed = true;
        }
        while (ti < theirsHunks.length && overlapsRegion(theirsHunks[ti])) {
          const h = theirsHunks[ti++];
          theirsCluster.push(h);
          if (h.end > regionEnd) regionEnd = h.end;
          progressed = true;
        }
      }

      if (regionStart > basePos) output.push(...baseLines.slice(basePos, regionStart));

      const oursRegionLines = applyHunksToRegion(baseLines, regionStart, regionEnd, oursCluster);
      const theirsRegionLines = applyHunksToRegion(baseLines, regionStart, regionEnd, theirsCluster);

      if (arraysEqual(oursRegionLines, theirsRegionLines)) {
        output.push(...oursRegionLines);
      } else {
        conflict = true;
        output.push(
          '<<<<<<< HEAD',
          ...oursRegionLines,
          '=======',
          ...theirsRegionLines,
          `>>>>>>> ${incomingLabel}`,
        );
      }

      basePos = regionEnd;
    }
  }

  if (basePos < baseLines.length) {
    output.push(...baseLines.slice(basePos));
  }

  return { content: output.join('\n'), conflict };
}

// ── commit-level merge (shared by `merge` and `pull`) ────────────────────────

export function mergeCommit(theirSHA, targetLabel = 'incoming', options = {}) {
  const gitRoot = options.gitRoot || getGitRoot();
  const repoRoot = options.repoRoot || path.dirname(gitRoot);
  const currentBranch = options.currentBranch ?? getCurrentBranch(gitRoot);

  if (!options.skipCleanCheck) {
    const status = getStatusData();
    if (status.toCommit.length || status.notStaged.length || status.untracked.length) {
      fatal('error: cannot merge with uncommitted changes; commit, stash, or discard them first', ExitCode.STATE);
    }
  }

  if (!currentBranch) {
    fatal('fatal: not on a branch (detached HEAD)', ExitCode.STATE);
  }

  const ourSHA = getBranchSHA(gitRoot, currentBranch);

  if (!ourSHA) {
    const theirTree = getCommitTree(theirSHA, gitRoot);
    syncWorkingTree({}, theirTree, gitRoot, repoRoot);
    setBranchSHA(gitRoot, currentBranch, theirSHA);
    console.log(`Updating 0000000..${theirSHA.slice(0, 7)}`);
    console.log('Fast-forward');
    console.log('Merge made by fast-forward.');
    return { status: 'fast-forward', sha: theirSHA };
  }

  if (ourSHA === theirSHA || getAncestors(ourSHA, gitRoot).has(theirSHA)) {
    console.log('Already up to date.');
    return { status: 'up-to-date', sha: ourSHA };
  }

  // ── fast-forward? ────────────────────────────────────────────────────────
  const theirAncestors = getAncestors(theirSHA, gitRoot);
  if (theirAncestors.has(ourSHA)) {
    const ourTree = getCommitTree(ourSHA, gitRoot);
    const theirTree = getCommitTree(theirSHA, gitRoot);
    syncWorkingTree(ourTree, theirTree, gitRoot, repoRoot);

    setBranchSHA(gitRoot, currentBranch, theirSHA);
    console.log(`Updating ${ourSHA.slice(0, 7)}..${theirSHA.slice(0, 7)}`);
    console.log('Fast-forward');
    console.log('Merge made by fast-forward.');
    return { status: 'fast-forward', sha: theirSHA };
  }

  // ── three-way merge ───────────────────────────────────────────────────────
  const lcaSHA = findLCA(ourSHA, theirSHA, gitRoot);
  if (!lcaSHA) {
    fatal('fatal: no common ancestor found (unrelated histories)', ExitCode.STATE);
  }

  const baseTree = getCommitTree(lcaSHA, gitRoot);
  const ourTree = getCommitTree(ourSHA, gitRoot);
  const theirTree = getCommitTree(theirSHA, gitRoot);

  const allFiles = new Set([
    ...Object.keys(baseTree),
    ...Object.keys(ourTree),
    ...Object.keys(theirTree),
  ]);

  const mergedTree = {};
  let conflicts = 0;
  const stats = { added: [], modified: [], deleted: [], conflicted: [] };

  for (const file of allFiles) {
    const base = baseTree[file]?.sha || null;
    const ours = ourTree[file]?.sha || null;
    const theirs = theirTree[file]?.sha || null;
    const mode = ourTree[file]?.mode || theirTree[file]?.mode || '100644';
    const dest = path.join(repoRoot, file);

    // 1. Deleted on both sides (or absent on both) → keep omitted
    if (!ours && !theirs) {
      if (fs.existsSync(dest)) removeFileAndEmptyParents(dest, repoRoot);
      continue;
    }

    // 2. Missing in ours, present in theirs
    if (!ours && theirs) {
      if (!base) {
        // Added only by theirs
        mergedTree[file] = { sha: theirs, mode };
        stats.added.push(file);
        writeBlobToWorktree(theirs, dest, gitRoot);
      } else if (base === theirs) {
        // Deleted by ours, untouched by theirs → keep deleted
        stats.deleted.push(file);
        if (fs.existsSync(dest)) removeFileAndEmptyParents(dest, repoRoot);
      } else {
        // Deleted by ours, modified by theirs → delete/modify conflict
        conflicts++;
        stats.conflicted.push(file);
        mergedTree[file] = { sha: theirs, mode };
        writeBlobToWorktree(theirs, dest, gitRoot);
        console.log(`CONFLICT (delete/modify): ${file} deleted in HEAD and modified in ${targetLabel}`);
      }
      continue;
    }

    // 3. Present in ours, missing in theirs
    if (ours && !theirs) {
      if (!base) {
        // Added only by ours
        mergedTree[file] = { sha: ours, mode };
      } else if (base === ours) {
        // Untouched by ours, deleted by theirs → delete cleanly
        stats.deleted.push(file);
        if (fs.existsSync(dest)) removeFileAndEmptyParents(dest, repoRoot);
      } else {
        // Modified by ours, deleted by theirs → modify/delete conflict
        conflicts++;
        stats.conflicted.push(file);
        mergedTree[file] = { sha: ours, mode };
        console.log(`CONFLICT (modify/delete): ${file} deleted in ${targetLabel} and modified in HEAD`);
      }
      continue;
    }

    // 4. Both have identical blob SHA
    if (ours === theirs) {
      mergedTree[file] = { sha: ours, mode };
      continue;
    }

    // 5. Both present and different → line-level three-way merge
    const baseContent = base ? getBlobContent(base, gitRoot) : '';
    const ourContent = getBlobContent(ours, gitRoot);
    const theirContent = getBlobContent(theirs, gitRoot);

    const { content: merged, conflict } = mergeLines(baseContent, ourContent, theirContent, targetLabel);

    if (conflict) {
      conflicts++;
      stats.conflicted.push(file);
    } else {
      stats.modified.push(file);
    }

    const mergedSHA = writeObject('blob', merged, gitRoot);
    mergedTree[file] = { sha: mergedSHA, mode };

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, merged);
  }

  if (conflicts > 0) {
    // Stage all automatic merge results. A later resolution commit will keep
    // both parents and include files brought in by the other branch.
    const index = {};
    for (const file of allFiles) {
      const merged = mergedTree[file];
      const ours = ourTree[file];
      if (!merged && ours) index[file] = null;
      else if (merged && (!ours || merged.sha !== ours.sha)) index[file] = merged.sha;
    }
    writeIndex(gitRoot, index);
    fs.writeFileSync(path.join(gitRoot, 'MERGE_HEAD'), `${theirSHA}\n`);

    console.log(`Auto-merging finished with ${conflicts} conflict(s).`);
    stats.conflicted.forEach(f => console.log(`  CONFLICT: ${f}`));
    console.log(`\nFix conflicts then run: gitbro add <file> && gitbro commit -m "Merge '${targetLabel}'"`);
    return { status: 'conflict', conflicts, conflicted: stats.conflicted };
  }

  // Build the merge commit
  const newTreeSHA = buildTree(mergedTree, gitRoot);
  const timestamp = Math.floor(Date.now() / 1000);
  const timezone = formatTimezoneOffset();
  const authorName = getConfigValue('user.name') || 'Developer';
  const authorEmail = getConfigValue('user.email') || 'dev@gitbro.local';
  const commitContent = [
    `tree ${newTreeSHA}`,
    `parent ${ourSHA}`,
    `parent ${theirSHA}`,
    `author ${authorName} <${authorEmail}> ${timestamp} ${timezone}`,
    `committer ${authorName} <${authorEmail}> ${timestamp} ${timezone}`,
    '',
    `Merge '${targetLabel}'`,
    '',
  ].join('\n');

  const mergeCommitSHA = writeObject('commit', commitContent, gitRoot);
  setBranchSHA(gitRoot, currentBranch, mergeCommitSHA);
  writeIndex(gitRoot, {});

  console.log(`Merge made by the 'ort' strategy.`);
  if (stats.added.length) stats.added.forEach(f => console.log(` \x1b[32mnew file:  ${f}\x1b[0m`));
  if (stats.modified.length) stats.modified.forEach(f => console.log(` \x1b[33mmodified:  ${f}\x1b[0m`));
  if (stats.deleted.length) stats.deleted.forEach(f => console.log(` \x1b[31mdeleted:   ${f}\x1b[0m`));

  return { status: 'merged', sha: mergeCommitSHA, stats };
}

// ── CLI entry point ──────────────────────────────────────────────────────────

export function merge(branchName) {
  const gitRoot = getGitRoot();
  const theirSHA = getBranchSHA(gitRoot, branchName);
  if (!theirSHA) {
    fatal(`fatal: branch '${branchName}' not found`, ExitCode.STATE);
  }
  return mergeCommit(theirSHA, branchName, { gitRoot });
}
