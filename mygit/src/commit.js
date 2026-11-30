import path from 'path';
import fs from 'fs';
import { writeObject, getGitRoot } from './utils/objects.js';
import { readIndex, writeIndex } from './add.js';
import { applyIndexToTree, buildTree, formatTimezoneOffset, getCurrentBranch, getHeadSHA, getHeadTree, updateHead } from './utils/repository.js';

export function commit(message, authorName = 'Developer', authorEmail = 'dev@gitbro.local') {
  const gitRoot = getGitRoot();
  const index = readIndex(gitRoot);
  const mergeHeadPath = path.join(gitRoot, 'MERGE_HEAD');
  const mergeHead = fs.existsSync(mergeHeadPath) ? fs.readFileSync(mergeHeadPath, 'utf8').trim() : null;

  if (Object.keys(index).length === 0 && !mergeHead) {
    throw new Error('nothing to commit (use "gitbro add" to stage files)');
  }

  // Apply additions, modifications, and explicit deletions to the parent tree.
  const mergedFiles = applyIndexToTree(getHeadTree(gitRoot), index);

  const treeSHA = buildTree(mergedFiles, gitRoot);
  const parentSHA = getHeadSHA(gitRoot);
  const timestamp = Math.floor(Date.now() / 1000);
  const timezone = formatTimezoneOffset();

  let commitContent = `tree ${treeSHA}\n`;
  if (parentSHA) commitContent += `parent ${parentSHA}\n`;
  if (mergeHead && mergeHead !== parentSHA) commitContent += `parent ${mergeHead}\n`;
  commitContent += `author ${authorName} <${authorEmail}> ${timestamp} ${timezone}\n`;
  commitContent += `committer ${authorName} <${authorEmail}> ${timestamp} ${timezone}\n`;
  commitContent += `\n${message}\n`;

  const commitSHA = writeObject('commit', commitContent, gitRoot);
  updateHead(gitRoot, commitSHA);
  writeIndex(gitRoot, {});
  if (mergeHead) fs.unlinkSync(mergeHeadPath);

  const shortSHA = commitSHA.slice(0, 7);
  const branch = getCurrentBranch(gitRoot) || 'HEAD';
  console.log(`[${branch} ${shortSHA}] ${message}`);
  console.log(`  ${Object.keys(index).length} file(s) committed`);
}
