import fs from 'fs';
import path from 'path';
import { getGitRoot } from './utils/objects.js';
import { fatal, ExitCode } from './utils/cli.js';
import { getCommitTree, getCurrentBranch, getHeadSHA, syncWorkingTree } from './utils/repository.js';
import { getStatusData } from './status.js';

function listBranches(gitRoot) {
  const headsDir = path.join(gitRoot, 'refs', 'heads');
  if (!fs.existsSync(headsDir)) return [];
  return fs.readdirSync(headsDir);
}

export function deleteBranch(branchName) {
  const gitRoot = getGitRoot();
  const current = getCurrentBranch(gitRoot);
  const refPath = path.join(gitRoot, 'refs', 'heads', branchName);

  if (!fs.existsSync(refPath)) {
    fatal(`error: branch '${branchName}' not found.`, ExitCode.STATE);
  }

  if (branchName === current) {
    fatal(`error: cannot delete branch '${branchName}' used by HEAD`, ExitCode.STATE);
  }

  fs.unlinkSync(refPath);
  console.log(`Deleted branch '${branchName}'.`);
}

export function branch(branchName, options = {}) {
  const gitRoot = getGitRoot();

  if (options.delete) {
    deleteBranch(branchName);
    return;
  }

  if (!branchName) {
    const branches = listBranches(gitRoot);
    const current = getCurrentBranch(gitRoot);
    branches.forEach(b => {
      const prefix = b === current ? '\x1b[32m* ' : '  ';
      console.log(`${prefix}${b}\x1b[0m`);
    });
    return;
  }

  const sha = getHeadSHA(gitRoot);
  if (!sha) {
    fatal('fatal: Not a valid object name: HEAD (no commits yet)', ExitCode.STATE);
  }

  const refPath = path.join(gitRoot, 'refs', 'heads', branchName);
  if (fs.existsSync(refPath)) {
    fatal(`fatal: A branch named '${branchName}' already exists`, ExitCode.STATE);
  }

  fs.mkdirSync(path.dirname(refPath), { recursive: true });
  fs.writeFileSync(refPath, sha + '\n');
  console.log(`Created branch '${branchName}' at ${sha.slice(0, 7)}`);
}

export function checkout(branchName) {
  const gitRoot = getGitRoot();
  const repoRoot = path.dirname(gitRoot);
  const refPath = path.join(gitRoot, 'refs', 'heads', branchName);

  const status = getStatusData();
  if (status.toCommit.length || status.notStaged.length || status.untracked.length) {
    fatal('error: cannot switch branches with uncommitted changes; commit, stash, or discard them first', ExitCode.STATE);
  }

  if (!fs.existsSync(refPath)) {
    fatal(`error: pathspec '${branchName}' did not match any branch`, ExitCode.STATE);
  }

  const targetSHA = fs.readFileSync(refPath, 'utf8').trim();
  const targetTree = getCommitTree(targetSHA, gitRoot);

  const currentSHA = getHeadSHA(gitRoot);
  let currentTree = {};
  if (currentSHA) {
    try {
      currentTree = getCommitTree(currentSHA, gitRoot);
    } catch {
      currentTree = {};
    }
  }

  syncWorkingTree(currentTree, targetTree, gitRoot, repoRoot);
  fs.writeFileSync(path.join(gitRoot, 'HEAD'), `ref: refs/heads/${branchName}\n`);
  console.log(`Switched to branch '${branchName}'`);
}
