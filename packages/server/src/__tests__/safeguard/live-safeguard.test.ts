// FEAT-118: opt-in proof of `automate_safeguard.py` on the pinned interpreter,
// with no package environment. Skipped unless AUTOMATE_LIVE_PYTHON=1; the CI
// workflow `.github/workflows/live-python-runtime.yml` runs it on Windows,
// macOS, and Linux.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SafeguardFinding } from '@automate/core';
import { PINNED_PYTHON_VERSION } from '../../execution/dependency-policy';
import { SAFEGUARD_SCRIPT, type SafeguardFile } from '../../safeguard/index';

const LIVE = process.env.AUTOMATE_LIVE_PYTHON === '1';
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'safeguard');
const fixtures = (kind: 'allowed' | 'blocked'): SafeguardFile[] => readdirSync(path.join(FIXTURES, kind)).filter((name) => name.endsWith('.py')).map((name) => ({ path: name, content: readFileSync(path.join(FIXTURES, kind, name), 'utf8') }));

describe.skipIf(!LIVE)('automate_safeguard.py on real Python', () => {
  let python = '';
  let scratch = '';
  beforeAll(() => {
    const install = spawnSync('uv', ['python', 'install', PINNED_PYTHON_VERSION], { encoding: 'utf8' });
    expect(install.status, install.stderr).toBe(0);
    python = spawnSync('uv', ['python', 'find', PINNED_PYTHON_VERSION], { encoding: 'utf8' }).stdout.trim();
    scratch = mkdtempSync(path.join(tmpdir(), 'automate-live-safeguard-'));
  }, 300_000);
  afterAll(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });

  /** Send files to the checker and return its raw output with the parsed report. */
  function run(files: readonly SafeguardFile[]) {
    const result = spawnSync(python, ['-I', '-B', SAFEGUARD_SCRIPT], { input: JSON.stringify({ files }), encoding: 'utf8', cwd: scratch, timeout: 30_000 });
    expect(result.status, result.stderr).toBe(0);
    return { output: result.stdout + result.stderr, ...(JSON.parse(result.stdout) as { findings: SafeguardFinding[]; overflow: number }) };
  }
  const check = (content: string) => run([{ path: 'main.py', content }]).findings.map(({ line, rule }) => `${line}:${rule}`);

  it('finds nothing in ordinary code', () => {
    const files = fixtures('allowed');
    expect(files.length).toBeGreaterThanOrEqual(12);
    expect(run(files).findings).toEqual([]);
  });

  it('finds exactly the marked rule on each marked line of blocked code', () => {
    const files = fixtures('blocked');
    const expected = files.flatMap((file) => file.content.split('\n').flatMap((line, index) => { const rule = /# expect: (\w+)/.exec(line)?.[1]; return rule ? [`${file.path}:${index + 1}:${rule}`] : []; }));
    const counts = new Map<string, number>();
    for (const file of files) { const rule = /# expect: (\w+)/.exec(file.content)![1]!; counts.set(rule, (counts.get(rule) ?? 0) + 1); }
    expect(Math.min(...counts.values())).toBeGreaterThanOrEqual(3);
    const found = new Set(run(files).findings.map(({ path: file, line, rule }) => `${file}:${line}:${rule}`));
    expect([...found].sort()).toEqual(expected.sort());
  });

  it.each<[string, string, string[]]>([
    ['an alias', 'import os as o\no.system("x")\n', ['2:other_program']],
    ['a renamed import', 'from os import system as go\n', ['1:other_program']],
    ['dotted access', 'import urllib.request\n', ['1:network_access']],
    ['an f-string that starts with a drive', 'n = 1\np = f"C:/data/{n}"\n', ['2:outside_path']],
    ['an implicit string join', 'p = "C:" "/data"\n', ['1:outside_path']],
    ['a parenthesized import', 'from os import (\n    path,\n    system,\n)\n', ['3:other_program']],
    ['a number that ends in a point', 'x = 15.\n', []],
    ['an except clause without parentheses', 'try:\n    pass\nexcept ValueError, KeyError:\n    pass\n', []],
    ['an empty file', '', []],
    ['an encoding line', '# -*- coding: latin-1 -*-\nx = "é"\n', []],
    ['an unknown encoding', '# -*- coding: nonsense -*-\n', ['null:unreadable_code']],
  ])('reads %s', (_name, content, expected) => {
    expect(check(content)).toEqual(expected);
  });

  it('reports a file Python cannot read instead of calling it clean', () => {
    expect(check('x = 1\0\n').map((item) => item.split(':')[1])).toEqual(['unreadable_code']);
    expect(check(`x = ${'('.repeat(5_000)}${')'.repeat(5_000)}\n`).map((item) => item.split(':')[1])).toEqual(['unreadable_code']);
  });

  it('reads a 256 KiB file within its time limit', () => {
    const line = 'total = sum(value for value in values if value > 10)\n';
    const content = `values = [1]\n${line.repeat(Math.ceil((256 * 1024) / line.length))}`;
    // `run` fails the test if the child is stopped by this limit.
    const result = spawnSync(python, ['-I', '-B', SAFEGUARD_SCRIPT], { input: JSON.stringify({ files: [{ path: 'main.py', content }] }), encoding: 'utf8', timeout: 5_000 });
    expect(result.error).toBeUndefined();
    expect(JSON.parse(result.stdout)).toEqual({ findings: [], overflow: 0 });
  });

  it('returns at most 200 findings and counts the rest', () => {
    const { findings, overflow } = run([{ path: 'main.py', content: 'import os\n' + 'os.system("x")\n'.repeat(250) }]);
    expect([findings.length, overflow]).toEqual([200, 50]);
  });

  it('never runs what it reads and never repeats it', () => {
    const marker = path.join(scratch, 'marker.txt');
    const { output, findings } = run([{ path: 'main.py', content: `open(${JSON.stringify(marker)}, "w").write("ran")\nimport socket; x = "SENTINEL-VALUE"\ny = "/home/SENTINEL-VALUE"\n` }, { path: 'broken.py', content: 'SENTINEL-VALUE = (\n' }]);
    expect(findings.length).toBeGreaterThanOrEqual(3);
    expect(output).not.toContain('SENTINEL');
    expect(existsSync(marker)).toBe(false);
  });
});
