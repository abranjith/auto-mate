import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ACCESS_ACTIONS, ACCESS_KINDS, CheckerUnavailableError, SAFEGUARD_RULES } from '@automate/core';
import { LOCKED_COMMANDS } from '../../execution/dependency-policy';
import { ProcessRunner } from '../../execution/process-runner';
import { SAFEGUARD_SCRIPT, SafeguardChecker, checkWithLog } from '../../safeguard/index';
import { FakeSafeguard } from '../../safeguard/testing/fake-safeguard';
import { fakeSpawn, type FakeBehavior } from '../execution/fake-spawn';

const FILES = [{ path: 'main.py', content: 'import requests  # é\n' }, { path: 'lib/helper.py', content: 'x = 1\n' }];
const FINDING = { path: 'main.py', line: 1, column: 8, rule: 'network_access', name: 'requests' };
const never = () => new AbortController().signal;
const report = (value: unknown): FakeBehavior => ({ stdout: JSON.stringify(value) });
const CLEAN = report({ findings: [], overflow: 0, access: [] });
const ENTRY = { kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 1 }] };
function checker(behavior: FakeBehavior, options: { timeoutMs?: number; baseEnv?: NodeJS.ProcessEnv; maxCaptureBytes?: number } = {}) {
  const fake = fakeSpawn((command) => (command === 'taskkill' ? {} : behavior));
  const { maxCaptureBytes, ...rest } = options;
  const processes = new ProcessRunner({ spawn: fake.spawn, platform: 'linux', killGroup: fake.kill, ...(maxCaptureBytes ? { maxCaptureBytes } : {}) });
  return { fake, safeguard: new SafeguardChecker({ envDir: '/data/env', dataFolders: ['/data'], processes, platform: 'linux', baseEnv: {}, ...rest }) };
}

describe('SafeguardChecker', () => {
  it('runs the application script isolated in the environment folder and sends the files on standard input only', async () => {
    const { fake, safeguard } = checker(CLEAN);
    expect(await safeguard.check(FILES, never())).toEqual({ status: 'checked', findings: [], overflow: 0, access: [] });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ command: 'uv', args: LOCKED_COMMANDS.runSafeguard('/data/env', SAFEGUARD_SCRIPT), options: { cwd: '/data/env', shell: false } });
    expect(fake.calls[0]!.args.join(' ')).not.toMatch(/main\.py|requests/);
    expect(JSON.parse(fake.calls[0]!.input()!)).toEqual({ files: FILES, dataFolders: ['/data'] });
  });

  it('returns what the code uses', async () => {
    const { safeguard } = checker(report({ findings: [], overflow: 0, access: [ENTRY] }));
    expect(await safeguard.check(FILES, never())).toEqual({ status: 'checked', findings: [], overflow: 0, access: [ENTRY] });
  });

  it('returns findings and the overflow count', async () => {
    const { safeguard } = checker(report({ findings: [FINDING, { ...FINDING, line: null, column: null, name: null }], overflow: 7, access: [] }));
    expect(await safeguard.check(FILES, never())).toEqual({ status: 'checked', findings: [FINDING, { ...FINDING, line: null, column: null, name: null }], overflow: 7, access: [] });
  });

  it.each<[string, FakeBehavior]>([
    ['a non-zero exit', { ...CLEAN, exitCode: 1 }],
    ['no output', { stdout: '' }],
    ['text that is not JSON', { stdout: 'Traceback' }],
    ['a response without overflow', report({ findings: [], access: [] })],
    ['a response without access', report({ findings: [], overflow: 0 })],
    ['an access entry without actions', report({ findings: [], overflow: 0, access: [{ ...ENTRY, actions: [] }] })],
    ['an access entry longer than the limit', report({ findings: [], overflow: 0, access: [{ ...ENTRY, target: 'a'.repeat(201) }] })],
    ['an access entry for a file that was not sent', report({ findings: [], overflow: 0, access: [{ ...ENTRY, places: [{ path: 'other.py', line: 1 }] }] })],
    ['an unknown rule', report({ findings: [{ ...FINDING, rule: 'mystery' }], overflow: 0, access: [] })],
    ['a line of zero', report({ findings: [{ ...FINDING, line: 0 }], overflow: 0, access: [] })],
    ['a finding for a file that was not sent', report({ findings: [{ ...FINDING, path: 'other.py' }], overflow: 0, access: [] })],
  ])('throws for %s and never reports the code as clean', async (_name, behavior) => {
    await expect(checker(behavior).safeguard.check(FILES, never())).rejects.toBeInstanceOf(CheckerUnavailableError);
  });

  it('throws when uv is missing, with how to install it', async () => {
    const { safeguard } = checker({ error: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    await expect(safeguard.check(FILES, never())).rejects.toMatchObject({ code: 'CHECKER_UNAVAILABLE', message: expect.stringMatching(/uv could not be started.*Install it with: \S/) });
  });

  it('throws on a timeout and on cut-off output', async () => {
    await expect(checker({ ...CLEAN, hang: true }, { timeoutMs: 10 }).safeguard.check(FILES, never())).rejects.toBeInstanceOf(CheckerUnavailableError);
    await expect(checker({ stdout: `${JSON.stringify({ findings: [], overflow: 0, access: [] })}${' '.repeat(500)}` }, { maxCaptureBytes: 100 }).safeguard.check(FILES, never())).rejects.toBeInstanceOf(CheckerUnavailableError);
  });

  it('returns aborted when stopped before or during the check', async () => {
    const before = checker(CLEAN);
    expect(await before.safeguard.check(FILES, AbortSignal.abort())).toEqual({ status: 'aborted' });
    expect(before.fake.calls).toHaveLength(0);
    const during = checker({ hang: true });
    const controller = new AbortController();
    const running = during.safeguard.check(FILES, controller.signal);
    await vi.waitFor(() => expect(during.fake.calls).toHaveLength(1));
    controller.abort();
    expect(await running).toEqual({ status: 'aborted' });
  });

  it('keeps credentials out of the child', async () => {
    const { fake, safeguard } = checker(CLEAN, { baseEnv: { PATH: '/bin', ANTHROPIC_API_KEY: 'secret', OPENAI_API_KEY: 'secret' } });
    await safeguard.check(FILES, never());
    expect(fake.calls[0]!.options.env).toMatchObject({ PATH: '/bin' });
    expect(JSON.stringify(fake.calls[0]!.options.env)).not.toContain('secret');
  });

  it('shares its rule names with the Python checker', () => {
    const tables = readFileSync(path.join(path.dirname(SAFEGUARD_SCRIPT), 'safeguard_tables.py'), 'utf8');
    const names = (table: string) => [...new RegExp(`^${table} = \\(([^)]*)\\)`, 'm').exec(tables)![1]!.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
    expect(names('RULES')).toEqual([...SAFEGUARD_RULES]);
    expect(names('ACCESS_KINDS')).toEqual([...ACCESS_KINDS]);
    expect(names('ACTIONS')).toEqual([...ACCESS_ACTIONS]);
  });
});

describe('checkWithLog', () => {
  const context = { executionId: 5, stage: 'script' as const };
  const logger = () => ({ info: vi.fn(), warn: vi.fn() });
  const finding = { path: 'secret-name.py', line: 1, column: 1, rule: 'other_program' as const, name: 'subprocess' };

  it('logs one line with counts per rule and nothing from the code', async () => {
    const log = logger();
    await checkWithLog(new FakeSafeguard([{ findings: [finding, { ...finding, line: 2 }, { ...finding, rule: 'native_code' }], overflow: 3 }]), FILES, context, log, never());
    expect(log.info).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![0]).toEqual({ executionId: 5, stage: 'script', fileCount: 2, durationMs: expect.any(Number), outcome: 'blocked', rules: { other_program: 2, native_code: 1 }, overflow: 3 });
    expect(JSON.stringify(log.warn.mock.calls)).not.toMatch(/secret-name|main\.py|requests/);
  });

  it('logs how much the code uses, never what', async () => {
    const log = logger();
    await checkWithLog(new FakeSafeguard([{ access: [{ kind: 'website', target: 'private.example', actions: ['sends'], places: [] }] }]), FILES, context, log, never());
    expect(log.info.mock.calls[0]![0]).toMatchObject({ outcome: 'clean', accessCount: 1 });
    expect(JSON.stringify(log.info.mock.calls)).not.toContain('private');
  });

  it('logs a clean check and a stopped one as information', async () => {
    const log = logger();
    await checkWithLog(new FakeSafeguard(), FILES, context, log, never());
    await checkWithLog(new FakeSafeguard(), FILES, context, log, AbortSignal.abort());
    expect(log.info.mock.calls.map(([facts]) => (facts as { outcome: string }).outcome)).toEqual(['clean', 'aborted']);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('logs an unavailable check and rethrows it', async () => {
    const log = logger();
    const error = new CheckerUnavailableError('safeguard', '');
    await expect(checkWithLog(new FakeSafeguard([{ error }]), FILES, context, log, never())).rejects.toBe(error);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'unavailable' }), expect.any(String));
  });
});
