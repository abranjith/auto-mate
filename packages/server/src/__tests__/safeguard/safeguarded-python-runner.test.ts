import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CheckerUnavailableError, SafeguardBlockedError, type PythonRunRequest } from '@automate/core';
import { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import { ProcessRunner } from '../../execution/process-runner';
import { UvPythonRunner } from '../../execution/uv-python-runner';
import { PYTEST_ARGS } from '../../generation/tools/run-tests-tool';
import { SAFEGUARD_SCRIPT, SafeguardChecker, SafeguardedPythonRunner, readPythonFiles } from '../../safeguard/index';
import { FakeSafeguard, blockText, type FakeSafeguardScript } from '../../safeguard/testing/fake-safeguard';
import { PROBE_SCRIPT } from '../../verification/runtime-probe';
import { fakeSpawn } from '../execution/fake-spawn';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
/** A folder holding the given files, like a materialized code version. */
function folder(files: Record<string, string | Buffer>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'automate-safeguard-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  return root;
}
const CLEAN = { 'main.py': 'x = 1\n', 'test_main.py': 'import main\n' };
const log = () => ({ info: vi.fn(), warn: vi.fn() });
const request = (workingDir: string, args: readonly string[] = PYTEST_ARGS, signal = new AbortController().signal): PythonRunRequest => ({ executionId: 9, workingDir, args, env: { A: '1' }, timeoutMs: 1000, signal });
function wrapped(script: FakeSafeguardScript = []) {
  const inner = new FakePythonRunner();
  const safeguard = new FakeSafeguard(script);
  const logger = log();
  return { inner, safeguard, logger, runner: new SafeguardedPythonRunner(inner, safeguard, logger) };
}

describe('SafeguardedPythonRunner', () => {
  it('passes clean code to the inner runner once, with the same request', async () => {
    const { inner, safeguard, runner } = wrapped();
    const sent = request(folder({ ...CLEAN, 'lib/helper.py': 'y = 2\n', 'notes.txt': 'import socket' }));
    expect(await runner.run(sent)).toMatchObject({ outcome: 'passed' });
    expect(inner.requests).toHaveLength(1);
    expect(inner.requests[0]).toBe(sent);
    expect(safeguard.calls[0]!.map((file) => file.path)).toEqual(['lib/helper.py', 'main.py', 'test_main.py']);
  });

  it.each(['conftest.py', 'lib/helper.py', 'test_extra.py', 'main.py'])('starts neither the tests nor the script when %s breaks a rule', async (name) => {
    const { inner, runner } = wrapped(blockText('BAD'));
    const root = folder({ ...CLEAN, [name]: '\nBAD\n' });
    for (const args of [PYTEST_ARGS, ['main.py']]) {
      const error = await runner.run(request(root, args)).catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(SafeguardBlockedError);
      expect((error as SafeguardBlockedError).findings).toEqual([{ path: name, line: 2, column: 1, rule: 'other_program', name: 'subprocess' }]);
    }
    expect(inner.requests).toHaveLength(0);
  });

  it('says in its log line whether tests or the script were stopped', async () => {
    const { logger, runner } = wrapped();
    const root = folder(CLEAN);
    await runner.run(request(root));
    await runner.run(request(root, ['main.py']));
    expect(logger.info.mock.calls.map(([facts]) => (facts as { stage: string }).stage)).toEqual(['tests', 'script']);
  });

  it('lets only its own runtime probe through unread', async () => {
    const { inner, safeguard, runner } = wrapped();
    const empty = folder({});
    await runner.run(request(empty, ['-c', PROBE_SCRIPT]));
    expect([inner.requests.length, safeguard.calls.length]).toEqual([1, 0]);
    for (const args of [['-c', 'print(1)'], ['-c', `${PROBE_SCRIPT}\nprint(1)`], ['-c', PROBE_SCRIPT, 'more'], ['-c'], []]) {
      await expect(runner.run(request(folder(CLEAN), args)), String(args.length)).rejects.toBeInstanceOf(CheckerUnavailableError);
    }
    expect(inner.requests).toHaveLength(1);
  });

  it('passes probe and environment preparation through', async () => {
    const { inner, runner } = wrapped();
    await runner.probe();
    await runner.ensureEnvironment(new AbortController().signal);
    expect([inner.probeCount, inner.ensureCount]).toEqual([1, 1]);
  });

  it('starts nothing when the check could not finish', async () => {
    const error = new CheckerUnavailableError('safeguard', '');
    const { inner, runner } = wrapped([{ error }]);
    await expect(runner.run(request(folder(CLEAN)))).rejects.toBe(error);
    expect(inner.requests).toHaveLength(0);
  });

  it('returns aborted when the check was stopped', async () => {
    const { inner, runner } = wrapped();
    expect(await runner.run(request(folder(CLEAN), PYTEST_ARGS, AbortSignal.abort()))).toMatchObject({ outcome: 'aborted', exitCode: null });
    expect(inner.requests).toHaveLength(0);
  });

  it.each<[string, Record<string, string | Buffer>, readonly string[]]>([
    ['no Python files', { 'data.csv': 'a\n' }, PYTEST_ARGS],
    ['a script that is not in the folder', CLEAN, ['other.py']],
    ['a script outside the folder', CLEAN, ['../main.py']],
    ['bytes that are not UTF-8', { 'main.py': Buffer.from([0x78, 0xff, 0xfe]) }, PYTEST_ARGS],
  ])('treats %s as unavailable', async (_name, files, args) => {
    const { inner, runner } = wrapped();
    await expect(runner.run(request(folder(files), args))).rejects.toBeInstanceOf(CheckerUnavailableError);
    expect(inner.requests).toHaveLength(0);
  });

  it('spawns the checker and nothing else for a script that imports requests', async () => {
    const root = folder({ 'main.py': 'import requests\n' });
    const envDir = folder({});
    const fake = fakeSpawn((_command, args) => (args.includes(SAFEGUARD_SCRIPT) ? { stdout: JSON.stringify({ findings: [{ path: 'main.py', line: 1, column: 8, rule: 'network_access', name: 'requests' }], overflow: 0, access: [] }) } : {}));
    const processes = new ProcessRunner({ spawn: fake.spawn, platform: 'linux' });
    const provisioner = { ensureRuntime: () => Promise.reject(new Error('The runtime must not be prepared for blocked code.')) };
    const inner = new UvPythonRunner({ envDir, processes, provisioner: provisioner as never, platform: 'linux' });
    const runner = new SafeguardedPythonRunner(inner, new SafeguardChecker({ envDir, processes, platform: 'linux' }), log());
    for (const args of [['main.py'], PYTEST_ARGS]) await expect(runner.run(request(root, args))).rejects.toBeInstanceOf(SafeguardBlockedError);
    expect(fake.calls.map((call) => call.args.includes(SAFEGUARD_SCRIPT))).toEqual([true, true]);
  });
});

describe('readPythonFiles', () => {
  it('reads .py and .pyw files of any case in a stable order and keeps a byte order mark', () => {
    const root = folder({ 'b.PY': 'b', 'a/z.pyw': 'z', 'c.py': '\uFEFFc', 'd.pyc': 'no', 'py': 'no' });
    expect(readPythonFiles(root)).toEqual([{ path: 'a/z.pyw', content: 'z' }, { path: 'b.PY', content: 'b' }, { path: 'c.py', content: '\uFEFFc' }]);
  });
  it('refuses a folder that does not exist', () => {
    expect(() => readPythonFiles(path.join(folder({}), 'missing'))).toThrow(CheckerUnavailableError);
  });
});
