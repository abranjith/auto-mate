import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { MAP_SUPPORT } from '../../execution/dependency-policy';
import { SUPPORT_FILES, SUPPORT_SOURCE, deploySupport, supportDirectory, verifySupport } from '../../execution/support-deploy';

let envDir: string;
beforeEach(() => { envDir = mkdtempSync(path.join(tmpdir(), 'automate-support-')); });
afterEach(() => { rmSync(envDir, { recursive: true, force: true }); });
const installed = (name: string) => path.join(supportDirectory(envDir), name);
const committed = (name: string) => readFileSync(path.join(SUPPORT_SOURCE, name));
const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

describe('the map helper beside the script environment', () => {
  it('copies both files, and nothing the second time', () => {
    expect(verifySupport(envDir)).toBe(false);
    expect(deploySupport(envDir)).toEqual([...SUPPORT_FILES]);
    for (const name of SUPPORT_FILES) expect(readFileSync(installed(name)).equals(committed(name)), name).toBe(true);
    const before = SUPPORT_FILES.map((name) => statSync(installed(name)).mtimeMs);
    expect(deploySupport(envDir)).toEqual([]);
    expect(SUPPORT_FILES.map((name) => statSync(installed(name)).mtimeMs)).toEqual(before);
    expect(verifySupport(envDir)).toBe(true);
  });

  it.each(SUPPORT_FILES)('restores %s when it is changed or missing, and leaves the other alone', (name) => {
    deploySupport(envDir);
    writeFileSync(installed(name), 'changed');
    expect(verifySupport(envDir)).toBe(false);
    expect(deploySupport(envDir)).toEqual([name]);
    rmSync(installed(name));
    expect(verifySupport(envDir)).toBe(false);
    expect(deploySupport(envDir)).toEqual([name]);
    expect(verifySupport(envDir)).toBe(true);
  });

  it('replaces the files of an earlier version', () => {
    const older = path.join(envDir, 'older');
    mkdirSync(older);
    for (const name of SUPPORT_FILES) writeFileSync(path.join(older, name), `older ${name}`);
    deploySupport(envDir, older);
    expect([verifySupport(envDir, older), verifySupport(envDir)]).toEqual([true, false]);
    expect(deploySupport(envDir)).toEqual([...SUPPORT_FILES]);
  });

  // Saved tasks compare this version to say that the environment changed, so new contents need a new one.
  it('has a version that stands for exactly these contents', () => {
    const contents = { version: MAP_SUPPORT.version, helper: sha256(committed('automate_map.py').toString('utf8').replaceAll('\r\n', '\n')), outline: sha256(gunzipSync(committed('basemap.json.gz'))) };
    expect(contents, 'raise MAP_SUPPORT.version').toEqual({ version: '1.0.0', helper: 'a9dae5195ef9d6868646942d455bc8a9774f3ca3aa5add75d6ad9567f993fe23', outline: '7a0587f9eb1f3d808d4d21547b837bffd5faf1e39de1572c4db0bfa62757133d' });
  });
});
