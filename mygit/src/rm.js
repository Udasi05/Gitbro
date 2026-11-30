import fs from 'fs';
import path from 'path';
import { getGitRoot } from './utils/objects.js';
import { readIndex, writeIndex } from './add.js';
import { getHeadTree } from './utils/repository.js';

export function rm(files, options = {}) {
  const gitRoot = getGitRoot();
  const index = readIndex(gitRoot);
  const committed = getHeadTree(gitRoot);
  const cwd = process.cwd();

  for (const file of files) {
    const absPath = path.resolve(cwd, file);
    const relPath = path.relative(cwd, absPath).split(path.sep).join('/');
    const targetPaths = [...new Set([...Object.keys(committed), ...Object.keys(index)])]
      .filter((entry) => entry === relPath || entry.startsWith(`${relPath}/`));

    if (!targetPaths.length) {
      console.error(`fatal: pathspec '${file}' did not match any files`);
      continue;
    }

    // 1. Remove from Disk (unless --cached is specified)
    if (!options.cached && fs.existsSync(absPath)) {
      if (fs.statSync(absPath).isDirectory()) {
        fs.rmSync(absPath, { recursive: true, force: true });
      } else {
        fs.unlinkSync(absPath);
      }
    }

    // 2. Record removal from the next tree. For a newly staged file there is
    // no parent entry to delete, so remove its staging entry entirely.
    for (const targetPath of targetPaths) {
      if (committed[targetPath]) index[targetPath] = null;
      else delete index[targetPath];
    }
    console.log(`rm '${relPath}'`);
  }

  writeIndex(gitRoot, index);
}
