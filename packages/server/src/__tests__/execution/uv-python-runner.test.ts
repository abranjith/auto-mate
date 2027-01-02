import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NonPythonEntrypointError, PythonRuntimeUnavailableError } from '@automate/core';
import { deployLauncher } from '../../execution/launcher-deploy';
import { ProcessRunner } from '../../execution/process-runner';
import { UvPythonRunner, outcomeOf } from '../../execution/uv-python-runner';
import { LOCKED_COMMANDS, PINNED_PYTHON_VERSION } from '../../execution/dependency-policy';
import { fakeSpawn, type FakeBehavior } from './fake-spawn';

const realSpawns = vi.hoisted(() => [] as string[]);
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = (command: string) => { realSpawns.push(command); throw new Error('Real process spawned in unit test'); };
  return { ...actual, default: { ...actual, spawn }, spawn };
});

let envDir: string;
beforeEach(() => { envDir = mkdtempSync(path.join(tmpdir(), 'automate-env-')); });
afterEach(() => { rmSync(envDir, { recursive: true, force: true }); expect(realSpawns).toEqual([]); });
const request = (args: readonly string[] = ['main.py']) => ({ executionId: 1, workingDir: 'C:/scripts', args, env: { AUTOMATE_INPUT_DIR: 'C:/input', AUTOMATE_OUTPUT_DIR: 'C:/output' }, timeoutMs: 1000, signal: new AbortController().signal });

function setup(behavior: (command: string, args: readonly string[]) => FakeBehavior = () => ({ exitCode: 0 }), platform: NodeJS.Platform = 'win32') {
  const fake = fakeSpawn(behavior);
  const launcher = deployLauncher(envDir);
  const provisioner = { ensureRuntime: vi.fn(async () => ({ row: {} as never, prepared: false })), getReadiness: vi.fn(() => ({ ready: true, environment: { kind: 'script' as const, status: 'ready' as const, pythonVersion: PINNED_PYTHON_VERSION, uvVersion: 'uv 0.11.32', fingerprint: 'f', lockDigest: 'a', packageCount: 0, packages: [], preparedAt: null, failureReason: null }, reason: null })), probeUv: vi.fn(async () => 'uv 0.11.32'), scriptDirectory: () => '', getLauncherDigest: () => launcher.digest };
  const runner = new UvPythonRunner({ envDir, provisioner, platform, processes: new ProcessRunner({ spawn: fake.spawn, platform, killGroup: fake.kill }), baseEnv: { FORCE_COLOR: '1', PythonPath: 'C:/theirs', PYTHONPATH: 'C:/theirs', PATH: 'C:/bin', AUTOMATE_HOME: 'C:/secret', OPENAI_API_KEY: 'secret' } });
  return { fake, runner, provisioner, launcher };
}

describe('UvPythonRunner', () => {
  it('uses the stored runtime without a new process and delegates preparation', async () => {
    const { runner, provisioner, fake } = setup();
    expect(await runner.probe()).toEqual({ pythonVersion: PINNED_PYTHON_VERSION, uvVersion: 'uv 0.11.32' });
    await runner.ensureEnvironment(new AbortController().signal);
    expect(provisioner.ensureRuntime).toHaveBeenCalledOnce();
    expect(fake.calls).toEqual([]);
  });

  it('runs a script through the absolute trusted launcher and sanitizes the child environment', async () => {
    const { runner, fake, launcher } = setup();
    expect((await runner.run(request())).outcome).toBe('passed');
    const call = fake.calls[0]!;
    expect(call.args).toEqual(LOCKED_COMMANDS.runScript(envDir, launcher.path, 'main.py'));
    expect(path.isAbsolute(call.args[call.args.length - 2]!)).toBe(true);
    expect(call.options).toMatchObject({ shell: false, windowsHide: true, detached: false });
    expect(call.options.env).toMatchObject({ PYTHONSAFEPATH: '1', AUTOMATE_INPUT_DIR: 'C:/input', AUTOMATE_OUTPUT_DIR: 'C:/output' });
    expect(call.options.env).toMatchObject({ PYTHON_COLORS: '0', NO_COLOR: '1' });
    expect(call.options.env).not.toHaveProperty('FORCE_COLOR');
    expect(call.options.env).not.toHaveProperty('AUTOMATE_HOME');
    expect(call.options.env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('puts only the map helper on the import path, for scripts and for tests', async () => {
    const { runner, fake } = setup();
    await runner.run(request());
    await runner.run(request(['-m', 'pytest', '-q']));
    for (const { options } of fake.calls) {
      const paths = Object.entries(options.env ?? {}).filter(([name]) => name.toUpperCase() === 'PYTHONPATH');
      expect(paths).toEqual([['PYTHONPATH', path.resolve(envDir, 'support')]]);
    }
  });

  it('keeps pytest locked and rejects a shell entrypoint before spawning', async () => {
    const { runner, fake } = setup();
    await runner.run(request(['-m', 'pytest', '-q']));
    expect(fake.calls[0]!.args).toEqual(LOCKED_COMMANDS.runTests(envDir));
    await expect(runner.run(request(['report.sh']))).rejects.toBeInstanceOf(NonPythonEntrypointError);
    expect(fake.calls).toHaveLength(1);
  });

  it('distinguishes script exit, memory, file size, timeout, and abort', async () => {
    for (const [code, outcome] of [[0, 'passed'], [1, 'failed'], [2, 'errored'], [93, 'failed'], [94, 'failed']] as const) {
      const { runner } = setup(() => ({ exitCode: code }));
      const result = await runner.run(request());
      expect(result.outcome).toBe(outcome);
      if (code === 93 || code === 94) {
        expect(result.limitBreached).toBeNull();
        expect(result.stderr).toBe('');
      }
    }
    expect(outcomeOf({ aborted: true, timedOut: false, exitCode: null } as never)).toBe('aborted');
    expect(outcomeOf({ aborted: false, timedOut: true, exitCode: null } as never)).toBe('timed_out');
  });

  it('throws the typed cause when uv cannot be started, instead of reporting a script result', async () => {
    const processes = new ProcessRunner();
    const failed = { exitCode: null, stdout: '', stderr: '', droppedBytes: 0, durationMs: 1, timedOut: false, aborted: false, limitBreached: null, spawnError: new Error('spawn uv ENOENT') } as Awaited<ReturnType<ProcessRunner['run']>>;
    const run = vi.spyOn(processes, 'run').mockResolvedValue(failed);
    const launcher = deployLauncher(envDir);
    const provisioner = { ensureRuntime: vi.fn(), getReadiness: () => ({ ready: true, environment: null }), probeUv: vi.fn(), scriptDirectory: () => '', getLauncherDigest: () => launcher.digest } as never;
    const runner = new UvPythonRunner({ envDir, provisioner, platform: 'win32', processes });
    const error = await runner.run(request()).catch((cause: unknown) => cause) as PythonRuntimeUnavailableError;
    expect(error).toBeInstanceOf(PythonRuntimeUnavailableError);
    expect(error).toMatchObject({ code: 'PYTHON_RUNTIME_UNAVAILABLE', tool: 'uv' });
    expect(error.message).not.toContain('ENOENT');
    run.mockResolvedValue({ ...failed, aborted: true });
    expect((await runner.run(request())).outcome).toBe('aborted');
    run.mockResolvedValue({ ...failed, spawnError: null });
    expect(await runner.run(request())).toMatchObject({ outcome: 'errored', exitCode: null });
  });

  it('recognizes a launcher-marked limit but leaves an unmarked reserved exit alone', async () => {
    const marked = setup(() => ({ exitCode: 93, stderr: 'AUTOMATE_LAUNCH_LIMIT:memory\n' }));
    const result = await marked.runner.run(request());
    expect(result.limitBreached).toBe('memory');
    expect(result.stderr).toContain('memory limit');
    const plain = setup(() => ({ exitCode: 94, stderr: 'script chose 94' }));
    expect(await plain.runner.run(request())).toMatchObject({ limitBreached: null, stderr: 'script chose 94' });
  });

  it('uses a POSIX process group outside Windows', async () => {
    const { runner, fake } = setup(() => ({ exitCode: 0 }), 'linux');
    await runner.run(request());
    expect(fake.calls[0]!.options).toMatchObject({ shell: false, detached: true });
  });
});
