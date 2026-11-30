import { readObject, writeObject, getGitRoot } from './utils/objects.js';
import { readIndex, writeIndex } from './add.js';
import { getConfigValue } from './config.js';
import { fatal, ExitCode } from './utils/cli.js';
import { applyIndexToTree, buildTree, formatTimezoneOffset, getCommitTree, getHeadSHA, parseCommit, updateHead } from './utils/repository.js';

export function amend(newMessage) {
  const gitRoot    = getGitRoot();
  const index      = readIndex(gitRoot);
  const headSHA    = getHeadSHA(gitRoot);

  if (!headSHA) {
    fatal('fatal: nothing to amend -- no commits yet', ExitCode.STATE);
  }

  // Read the existing last commit
  const { content } = readObject(headSHA, gitRoot);
  const old = parseCommit(content);

  // Amend applies staged changes over the previous complete tree; it must not
  // discard unrelated files or flatten nested paths.
  const treeSHA = buildTree(applyIndexToTree(getCommitTree(headSHA, gitRoot), index), gitRoot);

  // Keep original author, update committer timestamp
  const timestamp = Math.floor(Date.now() / 1000);
  const timezone  = formatTimezoneOffset();
  const name      = getConfigValue('user.name')  || 'Developer';
  const email     = getConfigValue('user.email') || 'dev@gitbro.local';
  const message   = newMessage || old.message;

  // Preserve the parent of the OLD commit (we are REPLACING it, not adding on top)
  let commitContent = `tree ${treeSHA}\n`;
  old.parents.forEach((parent) => { commitContent += `parent ${parent}\n`; });
  commitContent += `author ${old.headers.author}\n`;
  commitContent += `committer ${name} <${email}> ${timestamp} ${timezone}\n`;
  commitContent += `\n${message}\n`;

  const newSHA = writeObject('commit', commitContent, gitRoot);
  updateHead(gitRoot, newSHA);
  writeIndex(gitRoot, {});

  console.log(`[amended ${newSHA.slice(0, 7)}] ${message}`);
  if (Object.keys(index).length > 0)
    console.log(`  ${Object.keys(index).length} file(s) added to amendment`);
}
