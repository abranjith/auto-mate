/**
 * Closing the folder with the saved sign-in to other accounts (FEAT-116 TASK-003).
 *
 * This keeps out other people who use this computer. It does NOT keep out a
 * script Auto-Mate runs: that script runs as the same user.
 */

import { execFile } from 'node:child_process';
import { chmod, stat } from 'node:fs/promises';
import path from 'node:path';

/** Run one program without a shell. Tests inject a recorder. */
export type RunTool = (file: string, args: readonly string[]) => Promise<string>;

/** Overrides for {@link restrictKeyFolder} (tests). */
export interface RestrictKeyFolderOptions {
  readonly platform?: NodeJS.Platform;
  readonly systemRoot?: string;
  readonly run?: RunTool;
}

const TOOL_TIMEOUT_MS = 10_000;
/** Windows' own id for the SYSTEM account. */
const SYSTEM_SID = '*S-1-5-18';

const runTool: RunTool = (file, args) => new Promise((resolve, reject) => {
  execFile(file, [...args], { shell: false, windowsHide: true, timeout: TOOL_TIMEOUT_MS }, (cause, stdout) => { if (cause) reject(cause); else resolve(stdout); });
});

/**
 * Restrict on Windows by the user's id, because user names can be localized.
 * The files are reset afterwards to take the folder's list: granting on the
 * whole tree at once leaves an existing file with an empty list.
 */
async function restrictWindows(dir: string, options: RestrictKeyFolderOptions): Promise<void> {
  const run = options.run ?? runTool;
  const system32 = path.win32.join(options.systemRoot ?? process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const sid = /S-1-5-[\d-]+/.exec(await run(path.win32.join(system32, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh']))?.[0];
  if (sid === undefined) throw new Error('The user id could not be read.');
  const icacls = path.win32.join(system32, 'icacls.exe');
  await run(icacls, [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, `${SYSTEM_SID}:(OI)(CI)F`]);
  await run(icacls, [path.win32.join(dir, '*'), '/reset', '/T', '/C', '/Q']);
}

/**
 * Let only this user, and on Windows the system, open the folder and its sign-in file.
 *
 * @param dir Auto-Mate's own Pi folder. Never the person's.
 * @param options Platform and process overrides for tests.
 * @returns False when it did not work. Saving a sign-in goes on either way.
 * @example if (!(await restrictKeyFolder(paths.piDir))) logger.warn('…');
 */
export async function restrictKeyFolder(dir: string, options: RestrictKeyFolderOptions = {}): Promise<boolean> {
  try {
    if ((options.platform ?? process.platform) === 'win32') { await restrictWindows(dir, options); return true; }
    await chmod(dir, 0o700);
    const file = path.join(dir, 'auth.json');
    if (await stat(file).then(() => true, () => false)) await chmod(file, 0o600);
    return true;
  } catch { return false; }
}
