import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { restrictKeyFolder } from '../../config/restrict-key-folder';

const temporary: string[] = [];
afterEach(() => { temporary.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })); });
const SID = 'S-1-5-21-1-2-3-1001';
const IS_WINDOWS = process.platform === 'win32';

/** A folder with a sign-in file in it. */
function folder(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'automate-restrict-'));
  temporary.push(dir);
  writeFileSync(path.join(dir, 'auth.json'), '{}');
  return dir;
}

describe('restrictKeyFolder on Windows', () => {
  const run = (calls: [string, readonly string[]][], failAt = -1) => (file: string, args: readonly string[]) => {
    calls.push([file, args]);
    return calls.length - 1 === failAt ? Promise.reject(new Error('denied')) : Promise.resolve(`"host\\user","${SID}"`);
  };
  it('uses the system tools by full path and the user id, never a name', async () => {
    const calls: [string, readonly string[]][] = [];
    await expect(restrictKeyFolder('C:\\data\\pi', { platform: 'win32', systemRoot: 'C:\\Windows', run: run(calls) })).resolves.toBe(true);
    expect(calls).toEqual([
      ['C:\\Windows\\System32\\whoami.exe', ['/user', '/fo', 'csv', '/nh']],
      ['C:\\Windows\\System32\\icacls.exe', ['C:\\data\\pi', '/inheritance:r', '/grant:r', `*${SID}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F']],
      ['C:\\Windows\\System32\\icacls.exe', ['C:\\data\\pi\\*', '/reset', '/T', '/C', '/Q']],
    ]);
  });
  it.each([0, 1, 2])('reports false when step %i fails', async (failAt) => {
    await expect(restrictKeyFolder('C:\\data\\pi', { platform: 'win32', run: run([], failAt) })).resolves.toBe(false);
  });
  it('changes nothing when the user id cannot be read', async () => {
    const calls: string[] = [];
    await expect(restrictKeyFolder('C:\\data\\pi', { platform: 'win32', run: (file) => { calls.push(file); return Promise.resolve('no id here'); } })).resolves.toBe(false);
    expect(calls).toHaveLength(1);
  });
  it.runIf(IS_WINDOWS)('leaves a real folder and its files readable to this user and the system only', async () => {
    const dir = folder();
    await expect(restrictKeyFolder(dir)).resolves.toBe(true);
    writeFileSync(path.join(dir, 'later.json'), '{}');
    for (const target of [dir, path.join(dir, 'auth.json'), path.join(dir, 'later.json')]) {
      const entries = execFileSync('icacls', [target], { encoding: 'utf8' }).split(/\r?\n/).filter((line) => /\([A-Z,()]+\)/.test(line));
      expect(entries).toHaveLength(2);
    }
    writeFileSync(path.join(dir, 'auth.json'), '{"a":1}');
    expect(readFileSync(path.join(dir, 'auth.json'), 'utf8')).toBe('{"a":1}');
  });
});

describe.skipIf(IS_WINDOWS)('restrictKeyFolder elsewhere', () => {
  it('sets 0700 on the folder and 0600 on the file', async () => {
    const dir = folder();
    await expect(restrictKeyFolder(dir)).resolves.toBe(true);
    expect([statSync(dir).mode & 0o777, statSync(path.join(dir, 'auth.json')).mode & 0o777]).toEqual([0o700, 0o600]);
  });
});
it('reports false for a folder that does not exist', async () => {
  await expect(restrictKeyFolder(path.join(tmpdir(), 'automate-no-such-folder'), { platform: 'linux' })).resolves.toBe(false);
});
