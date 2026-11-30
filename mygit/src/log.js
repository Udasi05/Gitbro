import { readObject, getGitRoot } from './utils/objects.js';
import { getHeadSHA, parseCommit } from './utils/repository.js';

function formatTimestamp(timestampStr, tzOffset = '+0000') {
  const match = String(tzOffset).match(/^([+-])(\d{2})(\d{2})$/);
  const sign = match && match[1] === '-' ? -1 : 1;
  const offsetHours = match ? parseInt(match[2], 10) : 0;
  const offsetMins = match ? parseInt(match[3], 10) : 0;
  const offsetMs = sign * (offsetHours * 60 + offsetMins) * 60 * 1000;

  const localDate = new Date(parseInt(timestampStr, 10) * 1000 + offsetMs);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const dayName = days[localDate.getUTCDay()];
  const monthName = months[localDate.getUTCMonth()];
  const day = localDate.getUTCDate().toString().padStart(2, '0');
  const hours = localDate.getUTCHours().toString().padStart(2, '0');
  const minutes = localDate.getUTCMinutes().toString().padStart(2, '0');
  const seconds = localDate.getUTCSeconds().toString().padStart(2, '0');
  const year = localDate.getUTCFullYear();

  return `${dayName} ${monthName} ${day} ${hours}:${minutes}:${seconds} ${year} ${tzOffset}`;
}

export function log() {
  const gitRoot = getGitRoot();
  let sha = getHeadSHA(gitRoot);

  if (!sha) {
    console.log('fatal: your current branch has no commits yet');
    process.exit(1);
  }

  while (sha) {
    const { content } = readObject(sha, gitRoot);
    const commit = parseCommit(content);
    const authorLine = commit.headers['author'] || '';
    const tsMatch = authorLine.match(/(\d+) ([+-]\d{4})$/);
    const dateStr = tsMatch
      ? formatTimestamp(tsMatch[1], tsMatch[2])
      : 'unknown date';
    const authorName = authorLine.replace(/<.*/, '').trim();

    console.log(`\x1b[33mcommit ${sha}\x1b[0m`);
    console.log(`Author: ${authorName}`);
    console.log(`Date:   ${dateStr}`);
    console.log(`\n    ${commit.message}\n`);

    sha = commit.headers['parent'] || null;
  }
}
