import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** How to refresh a clone made before the LF rule. The first command must print nothing. */
export const REFRESH_HELP = [
  'Every text file must use LF line endings. To refresh an existing clone once:',
  '  1. git status --short           (must print nothing: commit or stash your work first,',
  '                                   because the last step discards uncommitted edits)',
  '  2. git rm --cached -r -q .',
  '  3. git reset --hard',
].join('\n');

/**
 * Find text files that are not LF. Pure, so it is tested without Git.
 * @param listing NUL-separated output of `git ls-files --eol -z`.
 * @returns One message per CRLF or mixed file, naming its path.
 */
export function findLineEndingViolations(listing) {
  return listing.split('\0').filter(Boolean).flatMap((entry) => {
    const tab = entry.indexOf('\t');
    const [index, workingTree] = entry.slice(0, tab).split(/\s+/);
    const wrong = [index, workingTree].filter((state) => /^[iw]\/(?:crlf|mixed)$/.test(state ?? ''));
    return wrong.length ? [`${entry.slice(tab + 1)}: ${wrong.join(', ')}`] : [];
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const listing = execFileSync('git', ['ls-files', '--eol', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const violations = findLineEndingViolations(listing);
  if (violations.length) {
    console.error(`${violations.join('\n')}\n\n${REFRESH_HELP}`);
    process.exitCode = 1;
  } else console.log('All text files use LF line endings.');
}
