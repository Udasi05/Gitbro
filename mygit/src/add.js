import fs from 'fs';
import path from 'path';
import { writeObject, getGitRoot } from './utils/objects.js';
import { loadIgnore, isIgnored } from './utils/ignore.js';
import { fatal, ExitCode } from './utils/cli.js';
import { getHeadTree } from './utils/repository.js';

export function readIndex(gitRoot) {
  const indexPath = path.join(gitRoot, 'index');
  if (!fs.existsSync(indexPath)) return {};
  const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error('Invalid GitBro index');
  }
  return parsed;
}

export function writeIndex(gitRoot, index) {
  const indexPath = path.join(gitRoot, 'index');
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2));
}

export function add(files) {
  const gitRoot = getGitRoot();
  const index = readIndex(gitRoot);
  const committed = getHeadTree(gitRoot);
  const cwd = process.cwd();
  
  const ignoreRules = loadIgnore(gitRoot);

  const processPath = (absPath) => {
    if (!fs.existsSync(absPath)) return;
    
    const relPath = path.relative(cwd, absPath).split(path.sep).join('/');
    
    // Check if the current path is ignored
    if (isIgnored(relPath, ignoreRules)) return;

    if (fs.statSync(absPath).isDirectory()) {
      for (const child of fs.readdirSync(absPath)) {
        processPath(path.join(absPath, child));
      }
    } else {
      const content = fs.readFileSync(absPath);
      const hash = writeObject('blob', content, gitRoot);
      index[relPath] = hash;
      console.log(`add '${relPath}'`);
    }
  };

  for (const file of files) {
    const absPath = path.resolve(cwd, file);
    const relPath = path.relative(cwd, absPath).split(path.sep).join('/');

    if (!fs.existsSync(absPath)) {
      // A missing committed file is represented explicitly by `null`, so a
      // later commit can remove it from the parent tree. A missing uncommitted
      // file simply disappears from the index.
      const committedPaths = Object.keys(committed).filter((entry) => entry === relPath || entry.startsWith(`${relPath}/`));
      const stagedPaths = Object.keys(index).filter((entry) => entry === relPath || entry.startsWith(`${relPath}/`));
      if (committedPaths.length) {
        committedPaths.forEach((entry) => { index[entry] = null; });
        console.log(`remove '${relPath}'`);
      } else if (stagedPaths.length) {
        stagedPaths.forEach((entry) => { delete index[entry]; });
        console.log(`remove '${relPath}'`);
      } else {
        fatal(`fatal: pathspec '${file}' did not match any files`, ExitCode.USAGE);
      }
    } else {
      processPath(absPath);
    }
  }

  writeIndex(gitRoot, index);
}
