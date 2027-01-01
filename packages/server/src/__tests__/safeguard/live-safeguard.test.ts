// Opt-in proof of `automate_safeguard.py` on the pinned interpreter, with no
// package environment (FEAT-118, FEAT-123). Skipped unless
// AUTOMATE_LIVE_PYTHON=1; the CI workflow
// `.github/workflows/live-python-runtime.yml` runs it on Windows, macOS, and
// Linux. The collections in `fixtures/access/` hold whole programs with the
// answer each must get; the format is described there.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import type { AccessEntry, SafeguardFinding } from '@automate/core';
import { PINNED_PYTHON_VERSION } from '../../execution/dependency-policy';
import { SAFEGUARD_SCRIPT, type SafeguardFile } from '../../safeguard/index';

const LIVE = process.env.AUTOMATE_LIVE_PYTHON === '1';
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'access');
const DATA_FOLDER = 'D:/Auto Data';

interface Report { readonly findings: readonly SafeguardFinding[]; readonly overflow: number; readonly access: readonly AccessEntry[] }
interface Case { readonly name: string; readonly expected: readonly string[]; readonly files: readonly SafeguardFile[] }

/** Read one collection: `### case:`, then `### expect:` lines, then `### file:` blocks. */
function readCases(file: string): Case[] {
  return readFileSync(path.join(FIXTURES, file), 'utf8').replace(/\r\n/g, '\n').split(/^### case: /m).slice(1).map((block) => {
    const name = block.slice(0, block.indexOf('\n'));
    const expected = [...block.matchAll(/^### expect: (.+)$/gm)].map((match) => match[1]!);
    const files = block.split(/^### file: /m).slice(1).map((part) => ({ path: part.slice(0, part.indexOf('\n')).trim(), content: part.slice(part.indexOf('\n') + 1) }));
    return { name, expected: expected.sort(), files };
  });
}

/** A report in the words the collections use. */
function summarize(report: Report): string[] {
  return [...new Set([...report.findings.map(({ rule }) => `refused ${rule}`), ...report.access.map(({ kind, target, actions }) => `${kind} ${target} ${actions.join(',')}`)])].sort();
}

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
  function run(files: readonly SafeguardFile[], timeout = 30_000): Promise<Report & { readonly output: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(python, ['-I', '-B', SAFEGUARD_SCRIPT], { cwd: scratch, timeout });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (text: string) => { stdout += text; });
      child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr += text; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`The checker ended with ${code}: ${stderr}`));
        else resolve({ output: stdout + stderr, ...(JSON.parse(stdout) as Report) });
      });
      child.stdin.end(JSON.stringify({ files, dataFolders: [DATA_FOLDER] }));
    });
  }
  const rules = async (content: string) => (await run([{ path: 'main.py', content }])).findings.map(({ line, rule }) => `${line}:${rule}`);

  it('refuses or shows every trick, and lets every ordinary script pass', async () => {
    const collections = ['ordinary-tables.txt', 'ordinary-reports.txt', 'shown.txt', 'tricks.txt'];
    const waiting = collections.flatMap((file) => readCases(file).map((item) => ({ file, item })));
    const answers: { file: string; name: string; expected: readonly string[]; found: string[] }[] = [];
    const worker = async () => { for (let next = waiting.shift(); next; next = waiting.shift()) answers.push({ file: next.file, name: next.item.name, expected: next.item.expected, found: summarize(await run(next.item.files)) }); };
    await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, worker));
    for (const file of collections) {
      const own = answers.filter((answer) => answer.file === file);
      const refused = own.filter(({ found }) => found.some((entry) => entry.startsWith('refused '))).length;
      const passed = own.filter(({ found }) => found.length === 0).length;
      console.info(`${file}: ${own.length} programs, ${refused} refused, ${own.length - refused - passed} shown, ${passed} passed`);
    }
    expect(answers.filter(({ expected, found }) => JSON.stringify(expected) !== JSON.stringify(found))).toEqual([]);
    expect(answers.filter(({ file, found }) => file.startsWith('ordinary') && found.length === 0).length).toBeGreaterThanOrEqual(50);
    expect(answers.filter(({ file, found }) => file === 'tricks.txt' && found.length > 0).length).toBeGreaterThanOrEqual(21);
  }, 120_000);

  it.each<[string, string, string[]]>([
    ['an alias', 'import os as o\no.system("x")\n', ['2:other_program']],
    ['a renamed import', 'from os import system as go\ngo("x")\n', ['1:other_program']],
    ['a number that ends in a point', 'x = 15.\n', []],
    ['an except clause without parentheses', 'try:\n    pass\nexcept ValueError, KeyError:\n    pass\n', []],
    ['an empty file', '', []],
    ['an encoding line', '# -*- coding: latin-1 -*-\nx = "é"\n', []],
    ['an unknown encoding', '# -*- coding: nonsense -*-\n', ['null:unreadable_code']],
  ])('reads %s', async (_name, content, expected) => {
    expect(await rules(content)).toEqual(expected);
  });

  it('reports a file Python cannot read instead of calling it clean', async () => {
    for (const content of ['x = 1\0\n', `x = ${'('.repeat(5_000)}${')'.repeat(5_000)}\n`]) expect((await rules(content)).map((item) => item.split(':')[1])).toEqual(['unreadable_code']);
  });

  it('reads a 256 KiB file within its time limit', async () => {
    const line = 'total = sum(value for value in values if value > 10)\n';
    const content = `values = [1]\n${line.repeat(Math.ceil((256 * 1024) / line.length))}`;
    // The child is stopped, and the test fails, at this limit.
    expect(await run([{ path: 'main.py', content }], 5_000)).toMatchObject({ findings: [], overflow: 0, access: [] });
  });

  it('returns at most 200 findings and counts the rest', async () => {
    const { findings, overflow } = await run([{ path: 'main.py', content: 'import os\n' + 'os.system("x")\n'.repeat(250) }]);
    expect([findings.length, overflow]).toEqual([200, 50]);
  });

  it('refuses a list of places too long for a person to review', async () => {
    const content = `import requests\n${Array.from({ length: 101 }, (_, index) => `requests.get("https://site${index}.example.com/a", timeout=5)\n`).join('')}`;
    const { findings, access } = await run([{ path: 'main.py', content }]);
    expect(findings.map(({ rule }) => rule)).toEqual(['hidden_route']);
    expect(access).toHaveLength(100);
  });

  it('never runs what it reads, and repeats only the targets a person must see', async () => {
    const marker = path.join(scratch, 'marker.txt');
    const { output, findings, access } = await run([
      { path: 'main.py', content: `from pathlib import Path\nPath(${JSON.stringify(marker)}).write_text("SENTINEL")\nimport socket; SENTINEL = "SENTINEL"\n` },
      { path: 'broken.py', content: 'SENTINEL = (\n' },
    ]);
    expect(findings.map(({ rule }) => rule)).toEqual(['unreadable_code', 'network_access']);
    expect(access).toHaveLength(1);
    expect(output).not.toContain('SENTINEL');
    expect(existsSync(marker)).toBe(false);
  });
});
