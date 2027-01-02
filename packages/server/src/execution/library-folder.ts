// Naming and last use of the folders that hold added libraries (FEAT-123).
// The time a person last needed one is the age of its project file, so it
// survives a restart and the deletion of the run that used it.

import { statSync, utimesSync } from 'node:fs';
import path from 'node:path';

/** Enough of a digest to name a folder. Windows limits how long a path can be, and libraries nest deeply. */
const FOLDER_DIGEST_CHARS = 16;
/** Folders this application built for a set of libraries. */
export const LIBRARY_FOLDER = /^[0-9a-f]{16}$/;
const MARKED_FILE = 'pyproject.toml';

/** The folder name for a set's digest. */
export const libraryFolderName = (digest: string): string => digest.slice(0, FOLDER_DIGEST_CHARS);

/** Note that an environment is being used now. A failure only means it is removed, and built again, sooner. */
export function markUsed(dir: string, at: Date = new Date()): void {
  try { utimesSync(path.join(dir, MARKED_FILE), at, at); } catch { /* See above. */ }
}

/** When an environment was last used, in milliseconds; the folder's own age when it was never completed. */
export function lastUsedAt(dir: string): number {
  return (statSync(path.join(dir, MARKED_FILE), { throwIfNoEntry: false }) ?? statSync(dir)).mtimeMs;
}
